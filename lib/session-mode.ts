/**
 * lib/session-mode.ts — [W86 mobile] the web's session-protocol mode store.
 *
 * Ported from the Windows W86 implementation (decoded from prod-fe-1.2.85:
 * SS() writes token + web_session_mode together; qi() reads the marker;
 * vm() clears them together). The web's single-session localStorage contract
 * is extended here the same way Windows did, plus the MOBILE storage ladder:
 *   - web platform → localStorage (the web's own backend);
 *   - native → SecureStore (the app's credential store — the marker travels
 *     with the credential, so both live in the same security domain).
 *
 * Multi-account: the ACTIVE key (`web_session_mode`) mirrors the web exactly
 * on web; on native the same key rides SecureStore. Every accounts-registry
 * slot carries its own mode (+ the server's expires_in observed at its last
 * mint) so a dormant slot's refresh classifies with the same authority.
 *
 * Migration (upgrade from v1.4.8/W83): credentials that predate the mode
 * store read as `unknown` — boot/refresh upgrade the marker on the first
 * definitive server answer and never lose the existing token.
 */

import { Platform } from 'react-native';
import { SecureStore } from '@/lib/secure-store-weak';

/** The three session protocols the production web speaks. */
export type SessionMode = 'token_v2' | 'cookie_v2' | 'legacy';

const ACTIVE_KEY = 'web_session_mode';
const DECLINED_PREFIX = 'web_session_upgrade_declined_';
const SLOT_PREFIX = 'account_mode_';

// ─── Platform storage (web = the web's localStorage; native = SecureStore) ──

async function storageGet(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web') return localStorage.getItem(key);
    return await SecureStore.getItemAsync(key).catch(() => null);
  } catch {
    return null;
  }
}

async function storageSet(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED }).catch(() => {});
  } catch {
    /* storage unavailable — mode stays unknown; classification falls back */
  }
}

async function storageRemove(key: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      localStorage.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key).catch(() => {});
  } catch {
    /* ignore */
  }
}

// ─── Active-key store (mirrors the web's web_session_mode) ────────────────

export async function readActiveMode(): Promise<SessionMode | 'unknown'> {
  const v = await storageGet(ACTIVE_KEY);
  if (v === 'token_v2' || v === 'cookie_v2' || v === 'legacy') return v;
  return 'unknown';
}

/** The web's `qi()`: the active session is a token_v2 rotating session. */
export async function isActiveTokenV2(): Promise<boolean> {
  return (await readActiveMode()) === 'token_v2';
}

/**
 * The web's `SS()` marker write — call whenever a token is stored. Records
 * the mode we KNOW the credential to be; never write 'unknown' (an
 * unrecognized marker is worse than none).
 */
export async function writeActiveMode(mode: SessionMode): Promise<void> {
  await storageSet(ACTIVE_KEY, mode);
}

/** The web's `vm()` — clear the token AND the marker together. */
export async function clearActiveMode(): Promise<void> {
  await storageRemove(ACTIVE_KEY);
}

// ─── Per-slot mode bookkeeping (multi-account extension) ──────────────────
//
// Stored as a small JSON blob under `account_mode_<userId>`:
//   { mode, observedAt, expiresIn } — the expiresIn is the web's
//   TOKEN_SESSION_EXPIRY seed for a slot credential that wakes up dormant
//   (switch-back): the keepalive arms from the SERVER's word, not a guess.

interface SlotModeRecord {
  mode: SessionMode | 'unknown';
  observedAt: number;
  expiresIn: number | null;
}

export async function readSlotMode(userId: string): Promise<SlotModeRecord> {
  const fallback: SlotModeRecord = { mode: 'unknown', observedAt: 0, expiresIn: null };
  try {
    const raw = await storageGet(SLOT_PREFIX + userId);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<SlotModeRecord>;
    return {
      mode: p.mode === 'token_v2' || p.mode === 'cookie_v2' || p.mode === 'legacy' ? p.mode : 'unknown',
      observedAt: typeof p.observedAt === 'number' ? p.observedAt : 0,
      expiresIn: typeof p.expiresIn === 'number' && Number.isFinite(p.expiresIn) ? p.expiresIn : null,
    };
  } catch {
    return fallback;
  }
}

/**
 * Record what the server just PROVED about a slot credential. A successful
 * rotation with expires_in → token_v2 (+TTL); a 409 conflict family →
 * legacy (the web's upgrade-declined semantics: stop rotating it blindly).
 */
export async function noteSlotMode(
  userId: string,
  mode: SessionMode | 'unknown',
  expiresIn: number | null = null,
): Promise<void> {
  try {
    const rec: SlotModeRecord = { mode, observedAt: Date.now(), expiresIn };
    await storageSet(SLOT_PREFIX + userId, JSON.stringify(rec));
  } catch {
    /* best-effort bookkeeping */
  }
}

/** Drop a slot's mode record (account removed / full sign-out). */
export async function clearSlotMode(userId: string): Promise<void> {
  await storageRemove(SLOT_PREFIX + userId);
}

// ─── Upgrade-declined marker (the web's 24h backoff for 409 refresh) ──────

export async function markUpgradeDeclined(ownerKey: string): Promise<void> {
  await storageSet(DECLINED_PREFIX + ownerKey, String(Date.now()));
}

/** Is this credential's upgrade currently declined (within 24h)? */
export async function isUpgradeDeclined(ownerKey: string): Promise<boolean> {
  const at = Number(await storageGet(DECLINED_PREFIX + ownerKey)) || 0;
  return Date.now() - at < 86_400_000;
}

/** Clear a declined marker (successful rotation / sign-in). */
export async function clearUpgradeDeclined(ownerKey: string): Promise<void> {
  await storageRemove(DECLINED_PREFIX + ownerKey);
}
