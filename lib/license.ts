/**
 * lib/license.ts — Zai mobile device licensing (FX-5).
 *
 * RN port of the desktop licensing state machine (Zynx, electron/license.cjs —
 * commits #207-#219, final architecture). The desktop file is the reference;
 * every protocol constant, crypto formula and gate decision below mirrors it
 * line-for-line, with the mobile adaptations required by P-14 §D:
 *
 *   · ENDPOINTS: POST /api/license/verify (startup ping + heartbeat) and
 *     POST /api/license/mobile-bind (activation — the pre-designed phone-seat
 *     endpoint named in LICENSING-SERVER-URL.md; backend contract: 1 license
 *     = 1 Windows PC + 1 phone).
 *   · REQUEST SIGNING (verify): x-req-timestamp / x-req-nonce / x-req-signature
 *     = HMAC-SHA256(deviceSecret, `${ts}\n${nonce}\n${sha256hex(body)}`) —
 *     byte-identical to license.cjs:236-247.
 *   · LEASE TOKEN: base64url(JSON) + "." + base64url(Ed25519 sig over the
 *     exact body bytes); payload requires numeric iat + exp (license.cjs:198-213).
 *   · SIGNED RESPONSES: every /api/license/* response carries x-ls-sig =
 *     Ed25519 over the EXACT raw response bytes. Deny decisions (REVOKED /
 *     DEVICE_REPLACED / LAPSED) are ONLY acted on when that signature
 *     verifies against a pinned key — an unsigned or forged deny degrades to
 *     offline-grace rules (network noise). A MITM cannot brick a paying
 *     customer (desktop commit c3b3603).
 *   · KEY PINNING (final model, commit 927c54a): release builds pin exactly
 *     ONE production Ed25519 key; only dev builds may add one extra runtime
 *     pin (sandbox key) via EXPO_PUBLIC_ZAI_LICENSE_EXTRA_PUBKEY_HEX — the
 *     mobile analog of ZAI_LICENSE_EXTRA_PUBKEY_HEX behind app.isPackaged.
 *   · 24H NO-CONTACT WINDOW (commit 64a0bbf): the lease exp IS the tolerance
 *     (exp = last successful contact + 24h; grace is server-controlled, 0
 *     today). Heartbeat verify every 6h, failed retry after 10min, 60s
 *     expiry watchdog. Clock-rollback guard: 300s tolerance against
 *     maxSeenEpoch, which is bumped from every SIGNED serverTime — server
 *     timestamps are the truth, never the device clock.
 *   · BRICK MODES: REVOKED / DEVICE_REPLACED → wipe the stored license state
 *     (hard brick; key re-entry needed). LAPSED → park, "Check again" revives
 *     in place after admin renewal. OFFLINE_EXPIRED → park with a re-connect
 *     path (state kept — a reconnect revives).
 *   · LOCAL STATE: HMAC-SHA256-tagged JSON in SecureStore (the tag key is a
 *     per-install random secret in its own SecureStore slot). Tampered state
 *     is treated as absent → NEEDS_ACTIVATION. SecureStore protects at rest;
 *     the tag protects against logic-level tampering from any other JS in the
 *     bundle (desktop: userData/license.json + .license-local.key, 0600).
 *   · SERVER URL: the PRODUCTION backend is baked in byte-exact
 *     (https://glm-workspace.amplytic.dev — license.cjs:60); only dev builds
 *     honor an override (EXPO_PUBLIC_ZAI_LICENSE_SERVER). Only http(s) URLs,
 *     trailing slashes trimmed, resolved once per session.
 *
 * RN ADAPTATIONS (documented deviations from desktop):
 *   · Crypto: tweetnacl sign.detached.verify (raw 32-byte key — desktop wraps
 *     the same key in an SPKI prefix for node crypto) + js-sha256 HMAC +
 *     js-base64 (base64url) — all pure JS, Expo Go-safe, Hermes-safe.
 *   · Heartbeat cadence: JS timers are suspended by the OS when the app is
 *     backgrounded, so the 6h cadence is driven by AppState — every
 *     foreground transition (a) runs the expiry check immediately and
 *     (b) fires a verify when the last successful contact is ≥6h ago. While
 *     foregrounded, the 6h interval + 60s watchdog run as real timers. This
 *     means a revoked phone stays usable in the app-switcher until its next
 *     foreground — the same visibility gap the desktop accepts while offline
 *     inside the 24h window (P-14 §D7).
 *   · Device identity: phones have no TPM/SMBIOS — the composite anchors on
 *     ANDROID_ID (Android) / IDFV + Keychain-stabilized install UUID (iOS)
 *     via lib/device-id.ts (§D2). Values are sent RAW over TLS; the server
 *     pepper-hashes + fuzzy-matches. Every sensor failure degrades to null —
 *     a flaky sensor never bricks a licensed phone.
 *   · Web builds bypass the gate (the licensed product is the native app).
 *
 * SECURITY: never log the license key, deviceSecret or lease tokens. The only
 * user-visible key material is the lease's lk4 tail (Settings display).
 */

import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, type NativeEventSubscription } from 'react-native';

import { Base64 } from 'js-base64';
import nacl from 'tweetnacl';
import { sha256 } from 'js-sha256';
import Constants from 'expo-constants';

import { SecureStore, getItemDetailed, isPersistentStorageAvailable } from '@/lib/secure-store-weak';
import { getAndroidId, getIosIdfv, getStableInstallId } from '@/lib/device-id';

// ─── §1 Key pinning (FINAL: prod-only, single pin — license.cjs:28-45) ───────

/** The ONE production Ed25519 public key this build trusts (raw 32-byte hex).
 * Copied byte-exact from electron/license.cjs:37 (rotated 2026-10-10). */
export const LICENSE_PUBKEY_HEX = '16efff28141a4865fca88d16a8f92d62f21557fce96ba744276ceddcf777a1c4';

/** Keys used to verify lease tokens AND server response signatures.
 * Release builds: exactly [LICENSE_PUBKEY_HEX] — no second pin, and the
 * dev-only extra below is IGNORED (mirrors app.isPackaged guard, 927c54a).
 * Dev builds: may add ONE extra runtime pin (e.g. the sandbox key) via
 * EXPO_PUBLIC_ZAI_LICENSE_EXTRA_PUBKEY_HEX. */
export const LICENSE_PUBKEYS_HEX: string[] = (() => {
  const prod = [LICENSE_PUBKEY_HEX];
  if (!__DEV__) return prod;
  const extra = (process.env.EXPO_PUBLIC_ZAI_LICENSE_EXTRA_PUBKEY_HEX || '').toLowerCase();
  return [LICENSE_PUBKEY_HEX, extra].filter((k) => /^[0-9a-f]{64}$/.test(k));
})();

// ─── §2 Server URL (license.cjs:47-111 + LICENSING-SERVER-URL.md) ────────────

/** PRODUCTION license backend (baked default, byte-exact from license.cjs:60).
 * Dev override: EXPO_PUBLIC_ZAI_LICENSE_SERVER (dev builds only — the shipped
 * binary always talks to the baked production URL). */
export const DEFAULT_SERVER_URL = 'https://glm-workspace.amplytic.dev';

let serverUrlCache: string | null = null;

/** Normalize: only http(s), trailing slashes trimmed (license.cjs:86-92). */
function normalizeServerUrl(v: string | undefined | null): string | null {
  if (!v || !/^https?:\/\//i.test(v)) return null;
  return v.replace(/\/+$/, '');
}

/** Resolved license-server base URL (dev env override → baked prod default).
 * Cached for the session lifetime. */
export function resolveServerUrl(): string {
  if (serverUrlCache) return serverUrlCache;
  let url: string | null = null;
  if (__DEV__) {
    url = normalizeServerUrl(process.env.EXPO_PUBLIC_ZAI_LICENSE_SERVER);
  }
  serverUrlCache = url || DEFAULT_SERVER_URL;
  return serverUrlCache;
}

/** Public alias (license.cjs:524) — shown in the activation footer + Settings. */
export function getServerUrl(): string {
  return resolveServerUrl();
}

// ─── §3 Cadence constants (license.cjs:113-118 — identical values) ───────────

export const HEARTBEAT_MS = 6 * 3600 * 1000; // 6h — 4 chances/day inside the 24h window
export const HEARTBEAT_RETRY_MS = 10 * 60 * 1000; // failed heartbeat → retry in 10min
export const EXPIRY_WATCHDOG_MS = 60 * 1000; // 1/min: brick the moment the lease dies
export const VERIFY_TIMEOUT_MS = 8000;
export const ACTIVATE_TIMEOUT_MS = 12000;
export const CLOCK_ROLLBACK_TOLERANCE_S = 300; // 5 min

// ─── §4 Types (declared here — lib/types.ts is read-only for FX-5) ───────────

export type GateMode = 'ACTIVATED' | 'NEEDS_ACTIVATION' | 'BRICKED';

export type GateReason =
  | 'NOT_ACTIVATED'
  | 'INVALID_LEASE'
  | 'CLOCK_ROLLBACK'
  | 'OFFLINE_EXPIRED'
  | 'REVOKED'
  | 'DEVICE_REPLACED'
  | 'LAPSED';

/** Result of the startup gate / recheck ("Check again"). mode !== ACTIVATED
 * means the product UI must not boot (license.cjs:298-302). */
export interface GateDecision {
  mode: GateMode;
  reason?: GateReason;
  message?: string;
  degraded?: boolean;
  /** { activeUntil } from the server when the last verify succeeded. */
  license?: { activeUntil?: string | null };
}

/** Lease payload (observed shape per desktop qa-license.cjs:99 — numeric
 * iat/exp mandatory; the rest are informational). */
export interface LeasePayload {
  v?: number;
  lid?: string;
  lk4?: string;
  dev?: string;
  plt?: string;
  iat: number;
  exp: number;
  grace?: number;
  au?: string | number | null;
  [k: string]: unknown;
}

/** Persisted activation state (SecureStore, HMAC-tagged — license.cjs:389-397). */
export interface LicenseState {
  v: 1;
  licenseKey: string;
  deviceId: string;
  deviceSecret: string;
  lease: string;
  maxSeenEpoch: number;
  savedAt: number;
  tag: string;
}

/** Mobile composite device fingerprint (raw values — the SERVER pepper-hashes
 * and fuzzy-matches; desktop analog: license-fingerprint.cjs RawFingerprint). */
export interface MobileLicenseFingerprint {
  platform: 'android' | 'ios' | 'web';
  androidId: string | null;
  idfv: string | null;
  installId: string | null;
  model: string | null;
  manufacturer: string | null;
  osVersion: string | null;
  /** True when every OS-level sensor failed (identity is install-scoped only). */
  _synthetic?: boolean;
}

export interface ActivateResult {
  ok: boolean;
  code?: string;
  message?: string;
  license?: { activeUntil?: string | null };
  device?: { id?: string };
}

/** Signed-response envelope for every /api/license/* call (license.cjs:236-266). */
interface LicensedResponse {
  status: number;
  data: any | null;
  raw: string | null;
  sig: string | null;
  network: boolean;
  /** True when the x-ls-sig header verifies against a pinned key. */
  serverAuthentic: boolean;
}

/** Settings / manage-mode summary derived from the stored state. */
export interface LicenseSummary {
  mode: GateMode | 'UNKNOWN';
  reason?: GateReason;
  degraded?: boolean;
  message?: string;
  /** Lease lk4 tail (e.g. "AB12") — safe for display, never the full key. */
  licenseKeyTail?: string;
  /** Lease exp (epoch seconds, signed server truth). */
  exp?: number;
  grace?: number;
  serverUrl: string;
}

// ─── §5 Crypto primitives (license.cjs:184-229 analogs) ──────────────────────

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** UTF-8 bytes of a JS string, Hermes-safe (no TextEncoder global — the
 * Base64 encode→toUint8Array roundtrip yields exactly the UTF-8 bytes). */
function utf8Bytes(s: string): Uint8Array {
  return Base64.toUint8Array(Base64.encode(s));
}

/** True if `sig` verifies `body` under ANY pinned server key
 * (license.cjs:188-197 — desktop wraps the hex in an SPKI prefix for node
 * crypto; tweetnacl takes the raw 32-byte key directly). */
function verifyWithAnyPinnedKey(body: Uint8Array, sig: Uint8Array): boolean {
  if (!sig || sig.length !== 64) return false;
  for (const hex of LICENSE_PUBKEYS_HEX) {
    try {
      const pub = hexToBytes(hex);
      if (pub.length !== 32) continue;
      if (nacl.sign.detached.verify(body, sig, pub)) return true;
    } catch {
      // try the next pin
    }
  }
  return false;
}

export interface LeaseVerifyOkShape {
  ok: true;
  payload: LeasePayload;
}
export interface LeaseVerifyFailShape {
  ok: false;
  reason: 'malformed' | 'bad_signature' | 'malformed_payload';
}
/** Discriminated so a successful verify narrows the payload to non-null
 * (mirrors the desktop's runtime shape). */
export type LeaseVerifyResult = LeaseVerifyOkShape | LeaseVerifyFailShape;

/** Offline lease verification (license.cjs:198-213). */
export function verifyLeaseToken(token: string | null | undefined): LeaseVerifyResult {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 2) return { ok: false, reason: 'malformed' };
    const body = Base64.toUint8Array(parts[0]); // handles URL-safe + padding
    const sig = Base64.toUint8Array(parts[1]);
    if (!verifyWithAnyPinnedKey(body, sig)) return { ok: false, reason: 'bad_signature' };
    const payload = JSON.parse(Base64.decode(parts[0])) as LeasePayload;
    if (!payload || typeof payload.exp !== 'number' || typeof payload.iat !== 'number') {
      return { ok: false, reason: 'malformed_payload' };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, reason: 'malformed' };
  }
}

/**
 * Server-response authentication (license.cjs:222-229). The server signs the
 * EXACT raw JSON bytes of every /api/license/* response (x-ls-sig header).
 * Brick decisions are only acted on when this returns true — an unsigned or
 * forged deny is treated like network noise (offline grace rules).
 */
export function verifyServerSig(rawText: string | null | undefined, sigB64: string | null | undefined): boolean {
  try {
    if (!rawText || !sigB64) return false;
    return verifyWithAnyPinnedKey(utf8Bytes(rawText), Base64.toUint8Array(sigB64));
  } catch {
    return false;
  }
}

/** Crypto-grade random bytes with layered fallbacks (expo-crypto → WebCrypto
 * global → Math.random). Used for the per-install HMAC key. */
function cryptoRandomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-crypto') as { getRandomBytes?: (b: number) => Uint8Array };
    if (typeof mod?.getRandomBytes === 'function') return mod.getRandomBytes(n);
  } catch {
    // fall through
  }
  try {
    const c = (globalThis as { crypto?: { getRandomValues?: (b: Uint8Array) => Uint8Array } }).crypto;
    if (typeof c?.getRandomValues === 'function') {
      c.getRandomValues(out);
      return out;
    }
  } catch {
    // fall through
  }
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

function randomHex64(): string {
  let s = '';
  const bytes = cryptoRandomBytes(32);
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

/** UUID v4 nonce for request signing (desktop: crypto.randomUUID()). */
function requestNonce(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-crypto') as { randomUUID?: () => string };
    if (typeof mod?.randomUUID === 'function') return mod.randomUUID();
  } catch {
    // fall through
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// ─── §6 HMAC-tagged state store (license.cjs:120-182 analog) ─────────────────

const STATE_STORAGE_KEY = 'zai.license.state.v1';
const LOCAL_KEY_STORAGE = 'zai.license.local.key';
const FP_CACHE_STORAGE_KEY = 'zai.license.fp-cache.v1';

let localKeyCache: string | null = null;

/** Per-install random HMAC key (desktop: userData/.license-local.key, 0600 —
 * here: its own SecureStore slot, never in plain storage). */
async function localKey(): Promise<string> {
  if (localKeyCache) return localKeyCache;
  try {
    const read = await getItemDetailed(LOCAL_KEY_STORAGE);
    if (read.ok && read.value && /^[0-9a-f]{64}$/.test(read.value)) {
      localKeyCache = read.value;
      return localKeyCache;
    }
  } catch {
    // unreadable → mint fresh below
  }
  const k = randomHex64();
  try {
    await SecureStore.setItemAsync(LOCAL_KEY_STORAGE, k);
  } catch {
    // memory-only this session — the tag degrades, the server stays the anchor
  }
  localKeyCache = k;
  return k;
}

/** HMAC-SHA256 tag over the state JSON — byte-identical formula to the
 * desktop (license.cjs:156-158): hmac(key, JSON.stringify(stateWithoutTag)). */
async function hmacTag(stateWithoutTag: unknown): Promise<string> {
  return sha256.hmac(await localKey(), JSON.stringify(stateWithoutTag));
}

/** Load the persisted state. Tampered/absent/unreadable → null (treated as
 * NOT_ACTIVATED — license.cjs:160-169). */
export async function loadLicenseState(): Promise<LicenseState | null> {
  try {
    if (!isPersistentStorageAvailable()) return null;
    const raw = await SecureStore.getItemAsync(STATE_STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as LicenseState & { tag?: string };
    const { tag, ...rest } = s;
    if (!tag || tag !== (await hmacTag(rest))) return null; // tampered → absent
    return s;
  } catch {
    return null;
  }
}

/** Persist the state with a fresh HMAC tag (license.cjs:171-176). */
export async function saveLicenseState(state: Omit<LicenseState, 'tag'>): Promise<LicenseState> {
  const { tag: _ignored, ...rest } = state as LicenseState; // defensive: never trust a caller-supplied tag
  const withTag: LicenseState = { ...(rest as Omit<LicenseState, 'tag'>), tag: await hmacTag(rest) };
  await SecureStore.setItemAsync(STATE_STORAGE_KEY, JSON.stringify(withTag));
  return withTag;
}

/** Wipe the license state (hard brick path — license.cjs:178-182). Keeps the
 * fingerprint cache (desktop wipes only license.json). */
export async function wipeLicenseState(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(STATE_STORAGE_KEY);
  } catch {
    // best effort — a failed delete still leaves a state the next server
    // contact will re-judge
  }
}

// ─── §7 Mobile device fingerprint (§D2; desktop: license-fingerprint.cjs) ────

const FP_CACHE_TTL_MS = 24 * 3600 * 1000;

/** expo-device info, lazily required (keeps the module evaluation SSR-safe —
 * see lib/secure-store-weak.ts for why route-graph imports must be careful). */
function deviceInfo(): {
  modelName?: string | null;
  manufacturer?: string | null;
  osVersion?: string | null;
} {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-device');
    return {
      modelName: mod?.modelName ?? null,
      manufacturer: mod?.manufacturer ?? null,
      osVersion: mod?.osVersion ?? null,
    };
  } catch {
    return {};
  }
}

/** Human-readable device name for the server (≤64 — desktop sends
 * os.hostname(); phones have no hostname, the marketing model is the analog). */
export function getDeviceName(): string {
  const d = deviceInfo();
  const name = `${d.manufacturer ?? ''} ${d.modelName ?? ''}`.trim() || d.modelName || Platform.OS;
  return name.slice(0, 64);
}

/** App version for the activate payload (desktop: app.getVersion()). */
export function getAppVersion(): string {
  try {
    return Constants.expoConfig?.version ?? 'dev';
  } catch {
    return 'dev';
  }
}

function platformCode(): 'ANDROID' | 'IOS' {
  return Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
}

/**
 * Collect the composite mobile fingerprint (cached 24h, HMAC-tagged — the
 * desktop collector's cache contract). NEVER throws: every component degrades
 * to null; `_synthetic: true` marks a fully-degraded sweep.
 */
export async function collectMobileFingerprint(force = false): Promise<MobileLicenseFingerprint> {
  // cache rung (license-fingerprint.cjs:152-162)
  if (!force) {
    try {
      if (isPersistentStorageAvailable()) {
        const raw = await SecureStore.getItemAsync(FP_CACHE_STORAGE_KEY);
        if (raw) {
          const c = JSON.parse(raw) as { collectedAt: number; fp: MobileLicenseFingerprint; tag: string };
          const { collectedAt, fp } = c;
          if (
            fp &&
            c.tag === (await hmacTag({ collectedAt, fp })) &&
            Date.now() - collectedAt < FP_CACHE_TTL_MS
          ) {
            return fp;
          }
        }
      }
    } catch {
      // unreadable cache → recollect
    }
  }

  const [androidId, idfv, installId] = await Promise.all([
    getAndroidId(),
    getIosIdfv(),
    getStableInstallId().catch(() => null),
  ]);
  const d = deviceInfo();
  const fp: MobileLicenseFingerprint = {
    platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
    androidId,
    idfv,
    installId: installId ?? null,
    model: d.modelName ?? null,
    manufacturer: d.manufacturer ?? null,
    osVersion: d.osVersion ?? null,
  };
  if (!androidId && !idfv) fp._synthetic = true;

  try {
    if (isPersistentStorageAvailable()) {
      const collectedAt = Date.now();
      const tag = await hmacTag({ collectedAt, fp });
      await SecureStore.setItemAsync(
        FP_CACHE_STORAGE_KEY,
        JSON.stringify({ collectedAt, fp, tag }),
      );
    }
  } catch {
    // cache write failure is non-fatal
  }
  return fp;
}

// ─── §8 Server client (license.cjs:231-275 analog) ───────────────────────────

function epochNow(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * POST JSON with HMAC request signing (when a deviceSecret is given) and
 * response-authenticity capture (x-ls-sig). Signature formula is
 * byte-identical to license.cjs:236-247:
 *   HMAC-SHA256(deviceSecret, `${ts}\n${nonce}\n${sha256hex(body)}`)
 */
async function postJson(
  urlPath: string,
  body: unknown,
  secret: string | null,
  timeoutMs: number,
): Promise<LicensedResponse> {
  const rawBody = JSON.stringify(body);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (secret) {
    const ts = Math.floor(Date.now() / 1000);
    const nonce = requestNonce();
    const bodyHash = sha256(rawBody);
    headers['x-req-timestamp'] = String(ts);
    headers['x-req-nonce'] = nonce;
    headers['x-req-signature'] = sha256.hmac(secret, `${ts}\n${nonce}\n${bodyHash}`);
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(resolveServerUrl() + urlPath, {
      method: 'POST',
      headers,
      body: rawBody,
      signal: ctrl.signal,
    });
    const raw = await res.text();
    const sig = res.headers.get('x-ls-sig');
    let data: any = null;
    try {
      data = JSON.parse(raw);
    } catch {
      // non-JSON body — data stays null; status + sig still usable
    }
    return { status: res.status, data, raw, sig, network: true, serverAuthentic: verifyServerSig(raw, sig) };
  } catch {
    return { status: 0, data: null, raw: null, sig: null, network: false, serverAuthentic: false };
  } finally {
    clearTimeout(t);
  }
}

/** Track the max plausible epoch — server timestamps (from SIGNED payloads)
 * win over the local clock (license.cjs:268-275). */
function bumpMaxSeen(state: Pick<LicenseState, 'maxSeenEpoch'>, serverTimeIso?: unknown): void {
  let t = epochNow();
  if (typeof serverTimeIso === 'string' && serverTimeIso) {
    const st = Math.floor(new Date(serverTimeIso).getTime() / 1000);
    if (Number.isFinite(st) && st > t) t = st;
  }
  state.maxSeenEpoch = Math.max(state.maxSeenEpoch || 0, t);
}

// ─── §9 Gate decisions (license.cjs:277-357 analog) ──────────────────────────

/**
 * Offline grace math + clock-rollback guard (license.cjs:277-296).
 * 24h model: the lease window IS the no-contact tolerance; grace is
 * server-controlled (0 today).
 */
export function offlineDecision(state: LicenseState, lease: LeaseVerifyOkShape): GateDecision {
  const now = epochNow();
  const p = lease.payload;
  // clock rollback while offline = cannot trust local time → must phone home
  if (now < (state.maxSeenEpoch || 0) - CLOCK_ROLLBACK_TOLERANCE_S) {
    return {
      mode: 'NEEDS_ACTIVATION',
      reason: 'CLOCK_ROLLBACK',
      message:
        'The clock on this phone appears to have been rolled back. Connect to the internet and try again.',
    };
  }
  if (now <= p.exp + (p.grace || 0)) {
    if (now <= p.exp) return { mode: 'ACTIVATED' };
    return {
      mode: 'ACTIVATED',
      degraded: true,
      message: 'Reconnect to the internet before the license window closes.',
    };
  }
  return {
    mode: 'BRICKED',
    reason: 'OFFLINE_EXPIRED',
    message:
      'This phone has not been able to verify the license for more than 24 hours. Reconnect to the internet and tap Check again.',
  };
}

/**
 * Startup gate. Resolves { mode, reason?, message?, degraded?, license? } —
 * mode !== ACTIVATED means the product UI must not boot (license.cjs:303-352).
 */
export async function startupCheck(): Promise<GateDecision> {
  const state = await loadLicenseState();
  if (!state || !state.lease) {
    return {
      mode: 'NEEDS_ACTIVATION',
      reason: 'NOT_ACTIVATED',
      message: 'Enter your license key to activate Zai on this phone.',
    };
  }
  const lease = verifyLeaseToken(state.lease);
  if (!lease.ok) {
    // forged/expired-format local lease → force a server round-trip via activate
    return {
      mode: 'NEEDS_ACTIVATION',
      reason: 'INVALID_LEASE',
      message: 'Activation data is not valid. Re-enter your license key.',
    };
  }

  // startup ping — the server re-issues a fresh lease and enforces intent
  const body = {
    licenseKey: state.licenseKey,
    platform: platformCode(),
    deviceId: state.deviceId,
    deviceSecret: state.deviceSecret,
  };
  const r = await postJson('/api/license/verify', body, state.deviceSecret, VERIFY_TIMEOUT_MS);

  if (!r.network) return offlineDecision(state, lease); // offline → grace rules

  if (r.status === 200 && r.data && r.data.lease && verifyLeaseToken(r.data.lease).ok) {
    bumpMaxSeen(state, r.data.serverTime);
    await saveLicenseState({ ...state, lease: r.data.lease });
    return {
      mode: 'ACTIVATED',
      license: { activeUntil: r.data.license && r.data.license.activeUntil },
    };
  }

  const code = (r.data && r.data.code) || 'SERVER_ERROR';
  // ONLY trust deny decisions that are signed by a pinned key (c3b3603) —
  // an unsigned/forged deny is possible MITM noise.
  if (r.serverAuthentic) {
    if (code === 'REVOKED') {
      await wipeLicenseState(); // hard brick — re-activation requires the key again
      return { mode: 'BRICKED', reason: 'REVOKED', message: 'This license has been revoked. Contact support.' };
    }
    if (code === 'DEVICE_REPLACED') {
      await wipeLicenseState(); // seat was rebound to another device
      return {
        mode: 'BRICKED',
        reason: 'DEVICE_REPLACED',
        message:
          'This device seat was moved to another phone. Enter a rebind code from the administrator to activate here.',
      };
    }
    if (code === 'LAPSED') {
      // keep state — after the admin renews, "Check again" revives in place
      return {
        mode: 'BRICKED',
        reason: 'LAPSED',
        message: 'Subscription expired. Ask the administrator to renew, then tap Check again.',
      };
    }
  }
  if (code === 'RATE_LIMITED') {
    // conservative: allow the lease to decide (it is still signed truth)
    return offlineDecision(state, lease);
  }
  // Unsigned/unknown deny (possible MITM) → do NOT brick; lease decides.
  return offlineDecision(state, lease);
}

/** License screen "Check again": re-run the gate after renewal/repair
 * (license.cjs:354-357). */
export async function recheck(): Promise<GateDecision> {
  return startupCheck();
}

// ─── §10 Activation (license.cjs:363-414 analog; mobile-bind endpoint) ───────

/**
 * Activation from the license screen. licenseKey required; rebindToken
 * optional (needed only when the seat is held by a DIFFERENT device).
 *
 * Mobile uses the pre-designed phone-seat endpoint POST /api/license/mobile-bind
 * (LICENSING-SERVER-URL.md:8; backend contract "1 license = 1 PC + 1 phone").
 * Request mirrors the desktop activate body with phone identity; the response
 * is expected in the same shape as activate ({ lease, device: { id },
 * deviceSecret, license?, serverTime? }).
 */
export async function activate(licenseKeyInput: string, rebindToken?: string | null): Promise<ActivateResult> {
  const rawKey = String(licenseKeyInput || '').trim();
  if (rawKey.length < 8) return { ok: false, code: 'BAD_INPUT', message: 'Enter a valid license key.' };

  const fingerprint = await collectMobileFingerprint();
  const body = {
    licenseKey: rawKey,
    platform: platformCode(),
    deviceName: getDeviceName(),
    appVersion: getAppVersion(),
    fingerprint,
    rebindToken: rebindToken ? String(rebindToken).trim() : null,
  };

  const r = await postJson('/api/license/mobile-bind', body, null, ACTIVATE_TIMEOUT_MS);
  if (!r.network) {
    return {
      ok: false,
      code: 'NETWORK',
      message: 'Cannot reach the license server. Check your internet connection and retry.',
    };
  }
  const data = r.data || {};
  // Tolerant device id read: the primary contract is data.device.id (desktop
  // shape); data.deviceId accepted as a fallback for the mobile-bind variant.
  const deviceId = data.device && typeof data.device.id === 'string' ? data.device.id : data.deviceId;
  if (r.status === 200 && data.lease && typeof deviceId === 'string' && typeof data.deviceSecret === 'string' && verifyLeaseToken(data.lease).ok) {
    const state: Omit<LicenseState, 'tag'> = {
      v: 1,
      licenseKey: rawKey.toUpperCase(),
      deviceId,
      deviceSecret: data.deviceSecret,
      lease: data.lease,
      maxSeenEpoch: 0,
      savedAt: Date.now(),
    };
    bumpMaxSeen(state, data.serverTime);
    await saveLicenseState(state);
    return { ok: true, license: data.license, device: data.device };
  }

  const code = data.code || 'SERVER_ERROR';
  const messages: Record<string, string> = {
    INVALID_KEY: 'That license key was not recognized. Check it and try again.',
    REVOKED: 'This license has been revoked. Contact support.',
    LAPSED: 'This subscription has expired. Ask the administrator to renew it.',
    DENY_NEW_DEVICE: 'This license is already activated on another phone. Paste the rebind code from the administrator below.',
    // SEAT_TAKEN = the backend mobile-bind vocabulary for the same situation
    // (the ONE mobile seat is held by another phone) — same rebind remedy.
    SEAT_TAKEN: 'This license is already activated on another phone. Paste the rebind code from the administrator below.',
    INVALID_REBIND_TOKEN: 'That rebind code is invalid, already used, or expired. Ask the administrator for a new one.',
    RATE_LIMITED: 'Too many attempts. Wait a few minutes and try again.',
    BAD_REQUEST: 'The server rejected the request payload.',
  };
  return { ok: false, code, message: messages[code] || data.message || 'Activation failed.' };
}

// ─── §11 Heartbeat + mid-session enforcement (license.cjs:416-512 analog) ────
// Cadence inside the 24h no-contact window: verify every 6h; a FAILED attempt
// retries every 10 minutes; an independent 60s watchdog bricks the session the
// moment the lease window expires (server down ≠ license extension — the
// window is measured from the LAST successful contact).
//
// RN adaptation: the OS suspends JS timers in the background, so every
// AppState→active transition (a) runs the expiry check immediately and (b)
// fires a verify when the last successful contact is ≥6h ago; while
// foregrounded the 6h interval + 60s watchdog are real timers.

type BrickReasonCode = 'REVOKED' | 'DEVICE_REPLACED' | 'LAPSED' | 'OFFLINE_EXPIRED';
type BrickListener = (reason: BrickReasonCode) => void;

let brickListener: BrickListener | null = null;
let appStateSub: NativeEventSubscription | null = null;
let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeatRetryTimer: ReturnType<typeof setTimeout> | null = null;
let expiryWatchdog: ReturnType<typeof setInterval> | null = null;
let lastDenyValue: string | null = null;
let lastContactEpochS: number | null = null;
let enforcementInFlight: Promise<void> | null = null;

function scheduleHeartbeat(delayMs: number): void {
  stopHeartbeatTimers();
  heartbeatTimer = setTimeout(() => {
    void heartbeatOnce();
  }, delayMs);
}

function stopHeartbeatTimers(): void {
  if (heartbeatTimer) {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (heartbeatRetryTimer) {
    clearTimeout(heartbeatRetryTimer);
    heartbeatRetryTimer = null;
  }
}

/** Last successful server contact (epoch s) — the SIGNED lease iat is the
 * boot-time truth; every successful verify refreshes it. */
async function contactEpochS(state: LicenseState | null): Promise<number> {
  if (lastContactEpochS) return lastContactEpochS;
  if (state?.lease) {
    const lease = verifyLeaseToken(state.lease);
    if (lease.ok && lease.payload) return lease.payload.iat;
  }
  return 0;
}

async function heartbeatOnce(): Promise<void> {
  const state = await loadLicenseState();
  if (!state || !state.deviceSecret) return; // nothing bound; the gate owns UX
  const body = {
    licenseKey: state.licenseKey,
    platform: platformCode(),
    deviceId: state.deviceId,
    deviceSecret: state.deviceSecret,
  };
  const r = await postJson('/api/license/verify', body, state.deviceSecret, VERIFY_TIMEOUT_MS);
  if (r.network && r.status === 200 && r.data && r.data.lease && verifyLeaseToken(r.data.lease).ok) {
    bumpMaxSeen(state, r.data.serverTime);
    await saveLicenseState({ ...state, lease: r.data.lease });
    lastContactEpochS = epochNow();
    scheduleHeartbeat(HEARTBEAT_MS); // success → back to the 6h cadence
    return;
  }
  if (r.network && r.status === 403) {
    const code = (r.data && r.data.code) || 'DENIED';
    if (r.serverAuthentic) {
      // Trustworthy deny — act on it.
      if (code === 'REVOKED' || code === 'DEVICE_REPLACED') await wipeLicenseState();
      lastDenyValue = code;
      if (brickListener) brickListener(code as BrickReasonCode);
      return;
    }
    // Unsigned deny — possible MITM. Ignore it; retry inside the window.
  }
  // network fail / 5xx / 429 → retry inside the 24h window; the expiry
  // watchdog below is the hard wall.
  heartbeatRetryTimer = setTimeout(() => {
    heartbeatRetryTimer = null;
    void heartbeatOnce();
  }, HEARTBEAT_RETRY_MS);
}

/** 60s watchdog: the lease window is measured from the last successful
 * server contact — the moment it expires mid-session, brick (24h rule).
 * Also runs immediately on every foreground transition. */
async function checkExpiryNow(): Promise<void> {
  const state = await loadLicenseState();
  if (!state || !state.lease) return;
  const lease = verifyLeaseToken(state.lease);
  if (!lease.ok) return; // gate flow owns malformed leases
  if (epochNow() > lease.payload.exp + (lease.payload.grace || 0)) {
    lastDenyValue = 'OFFLINE_EXPIRED';
    if (brickListener) brickListener('OFFLINE_EXPIRED');
  }
}

/** AppState→active hook: immediate expiry check + due verify (the RN analog
 * of desktop's always-on timers). Single-flight. */
async function onForegroundEnforcement(): Promise<void> {
  if (enforcementInFlight) return enforcementInFlight;
  enforcementInFlight = (async () => {
    try {
      await checkExpiryNow();
      const state = await loadLicenseState();
      if (state && state.deviceSecret) {
        const last = await contactEpochS(state);
        if (epochNow() - last >= Math.floor(HEARTBEAT_MS / 1000)) {
          await heartbeatOnce();
        }
      }
    } finally {
      enforcementInFlight = null;
    }
  })();
  return enforcementInFlight;
}

/**
 * Start mid-session enforcement. Call when the gate reaches ACTIVATED (the
 * desktop rides heartbeats on bootLicensedApp — main.cjs:882-886). The brick
 * listener flips the root gate: the whole product tree unmounts and the
 * license screen takes over (desktop: destroy every window, main.cjs:893-900).
 */
export function startHeartbeats(onBrick: BrickListener): void {
  // ORDER MATTERS: stopHeartbeats() clears the previous listener, so it must
  // run BEFORE the new one is installed — assigning first (desktop order,
  // where stopHeartbeats does NOT touch brickHandler) would leave
  // brickListener null here and a trustworthy deny could never brick the
  // session. stopHeartbeats() still clears the listener on unmount/stop.
  stopHeartbeats();
  brickListener = onBrick;
  appStateSub = AppState.addEventListener('change', (s) => {
    if (s === 'active') void onForegroundEnforcement();
  });
  if (AppState.currentState === 'active') void onForegroundEnforcement();
  scheduleHeartbeat(HEARTBEAT_MS);
  expiryWatchdog = setInterval(() => {
    void checkExpiryNow();
  }, EXPIRY_WATCHDOG_MS);
}

export function stopHeartbeats(): void {
  stopHeartbeatTimers();
  if (expiryWatchdog) {
    clearInterval(expiryWatchdog);
    expiryWatchdog = null;
  }
  if (appStateSub) {
    appStateSub.remove();
    appStateSub = null;
  }
  brickListener = null;
}

/** Last deny code seen by the heartbeat/watchdog (license.cjs:510-512). */
export function lastDenyReason(): string | null {
  return lastDenyValue;
}

// ─── §12 Enforcement switch + React glue ─────────────────────────────────────

/**
 * Gate enforcement (desktop: packaged always; dev only with
 * ZAI_LICENSE_ENFORCE=1 — main.cjs:1045). Mobile: release builds always
 * enforce; dev builds only with EXPO_PUBLIC_ZAI_LICENSE_ENFORCE=1; web
 * builds never enforce (the licensed product is the native app).
 */
export function isLicenseEnforced(): boolean {
  if (Platform.OS === 'web') return false;
  if (!__DEV__) return true;
  return process.env.EXPO_PUBLIC_ZAI_LICENSE_ENFORCE === '1';
}

/** Gate status for the root LicenseGate component. */
export type GateStatus =
  | { phase: 'checking' }
  /** Product UI may boot: dev-bypass or a verified lease. */
  | { phase: 'open'; bypassed: boolean; gate: GateDecision | null }
  /** NEEDS_ACTIVATION | BRICKED — only the license screen may render. */
  | { phase: 'locked'; gate: GateDecision };

/** Desktop brick message table (license-window.js BRICK_COPY companion). */
export function gateForDeny(reason: string): GateDecision {
  switch (reason) {
    case 'REVOKED':
      return { mode: 'BRICKED', reason: 'REVOKED', message: 'This license has been revoked. Contact support.' };
    case 'DEVICE_REPLACED':
      return {
        mode: 'BRICKED',
        reason: 'DEVICE_REPLACED',
        message:
          'This device seat was moved to another phone. Enter a rebind code from the administrator to activate here.',
      };
    case 'LAPSED':
      return {
        mode: 'BRICKED',
        reason: 'LAPSED',
        message: 'Subscription expired. Ask the administrator to renew, then tap Check again.',
      };
    default: {
      // Unknown deny code — generic brick copy (license-window.js falls back
      // to ['LICENSE PROBLEM', message] the same way).
      return {
        mode: 'BRICKED',
        message: 'This installation cannot be used right now. Tap Check again, or contact support.',
      };
    }
  }
}

/**
 * Root license gate hook (app/_layout.tsx). Runs the startup check once,
 * exposes the gate status, "Check again" (recheck) and activate. While the
 * gate is open it runs the mid-session enforcement (heartbeat + watchdog) and
 * flips to `locked` on a trustworthy deny — the RN analog of the desktop
 * brick handler (open the license window FIRST, then destroy every product
 * window, main.cjs:893-900).
 */
export function useLicenseGate(): {
  status: GateStatus;
  recheck: () => Promise<GateDecision | null>;
  activate: (licenseKey: string, rebindToken?: string | null) => Promise<ActivateResult>;
} {
  const [status, setStatus] = useState<GateStatus>({ phase: 'checking' });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopHeartbeats();
    };
  }, []);

  const applyGate = (gate: GateDecision) => {
    if (gate.mode === 'ACTIVATED') {
      setStatus({ phase: 'open', bypassed: false, gate });
      lastContactEpochS = epochNow();
      startHeartbeats((reason) => {
        if (!mounted.current) return;
        // Mid-session brick: park the app on the license screen. The product
        // tree unmounts with this status flip (destroy-sweep analog).
        setStatus((prev) =>
          prev.phase === 'locked' ? prev : { phase: 'locked', gate: gateForDeny(reason) },
        );
      });
    } else {
      stopHeartbeats();
      setStatus({ phase: 'locked', gate });
    }
  };

  const boot = async () => {
    if (!isLicenseEnforced()) {
      setStatus({ phase: 'open', bypassed: true, gate: null });
      return;
    }
    const gate = await startupCheck();
    if (mounted.current) applyGate(gate);
  };

  useEffect(() => {
    void boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recheck = async (): Promise<GateDecision | null> => {
    if (!isLicenseEnforced()) {
      setStatus({ phase: 'open', bypassed: true, gate: null });
      return null;
    }
    const gate = await startupCheck();
    if (mounted.current) {
      if (gate.mode === 'ACTIVATED' && status.phase === 'locked') {
        // Desktop main.cjs:952-963 — a revived "Check again" hands over to
        // the product after the same 600ms the activate path uses: the
        // license screen shows "License verified. Opening Zai…" while the
        // gate flips (the returned decision drives the handover view).
        setTimeout(
          () => {
            if (mounted.current) applyGate(gate);
          },
          600,
        );
      } else {
        applyGate(gate);
      }
    }
    return gate;
  };

  const activateViaGate = async (licenseKey: string, rebindToken?: string | null): Promise<ActivateResult> => {
    const r = await activate(licenseKey, rebindToken);
    if (r.ok) {
      // Hand over to the product after the 600ms UX handover (desktop
      // main.cjs:938-948: on a successful activate the license window shows
      // "Activated on this device. Starting…" for 600ms, THEN closes and
      // boots the app — no second ping; the activation round-trip WAS the
      // server contact).
      setTimeout(
        () => {
          if (mounted.current) applyGate({ mode: 'ACTIVATED', license: r.license });
        },
        600,
      );
    }
    return r;
  };

  return { status, recheck, activate: activateViaGate };
}

/** Summary of the stored license for Settings / the manage screen. */
export async function getLicenseSummary(): Promise<LicenseSummary> {
  const serverUrl = resolveServerUrl();
  const state = await loadLicenseState();
  if (!state || !state.lease) {
    return {
      mode: 'NEEDS_ACTIVATION',
      reason: 'NOT_ACTIVATED',
      message: 'Not activated on this phone.',
      serverUrl,
    };
  }
  const lease = verifyLeaseToken(state.lease);
  if (!lease.ok) {
    return {
      mode: 'NEEDS_ACTIVATION',
      reason: 'INVALID_LEASE',
      message: 'Activation data is not valid. Re-enter your license key.',
      licenseKeyTail: state.licenseKey.slice(-4),
      serverUrl,
    };
  }
  const now = epochNow();
  const p = lease.payload;
  const mode: GateMode = now <= p.exp + (p.grace || 0) ? 'ACTIVATED' : 'BRICKED';
  return {
    mode,
    reason: mode === 'BRICKED' ? 'OFFLINE_EXPIRED' : undefined,
    degraded: mode === 'ACTIVATED' && now > p.exp,
    message:
      mode === 'BRICKED'
        ? 'The 24-hour verification window has closed. Reconnect and check again.'
        : now > p.exp
          ? 'Reconnect to the internet before the license window closes.'
          : undefined,
    licenseKeyTail: typeof p.lk4 === 'string' && p.lk4 ? p.lk4 : state.licenseKey.slice(-4),
    exp: p.exp,
    grace: p.grace || 0,
    serverUrl,
  };
}
