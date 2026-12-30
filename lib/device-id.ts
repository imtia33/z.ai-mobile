/**
 * lib/device-id.ts — persistent X-Device-ID for z.ai API requests.
 *
 * Contract (R1 §15): the web bundle sends `X-Device-ID` on signin, signup,
 * finish_signup AND chat-completions requests. The value is produced by the
 * Aliyun RUM SDK on first launch, format:
 *
 *     uid_[A-Za-z0-9]{7,}
 *
 * and persists for the device lifetime (web: localStorage._arms_uid). The
 * completions endpoint's risk engine sees a request WITHOUT this header as
 * anomalous — a plausible contributor to the FRONTEND_CAPTCHA_REQUIRED
 * challenge observed on every send (P0, msg-6 device log). Sending a stable,
 * format-correct header matches the documented contract.
 *
 * Storage: SecureStore on native / localStorage on web (via the
 * secure-store-weak shim). Module-level cache so storage is hit at most once
 * per app session.
 *
 * 12-G9 sweep — stability across restarts (the storage ladder):
 *   1. probe persistence ONCE (isPersistentStorageAvailable — cached);
 *   2. read: a stored id is used only when it matches the CONTRACT regex
 *      (previously `startsWith('uid_') && len>4` accepted corrupted values
 *      like 'uid_@@@@' straight into the risk-engine header); the read goes
 *      through getItemDetailed so a FAILED read (ok:false) is distinguishable
 *      from "key absent";
 *   3. corrupt/absent → mint a fresh id and OVERWRITE the key (regeneration
 *      on corruption, per contract);
 *   4. storage unavailable OR read failed → memory-only id for the session,
 *      NO write attempted — the disk state is unknown/unwritable, and
 *      overwriting it would regenerate the device identity on a transient
 *      failure (when storage comes back, the next launch reads the LAST
 *      PERSISTED id instead of the ephemeral one);
 *   5. write-then-read verification after every persist — a write that
 *      "succeeds" but doesn't stick is treated as memory-only (warned), so
 *      the next launch re-mints knowingly instead of trusting a lost write.
 * Randomness comes from crypto.getRandomValues when present (Math.random
 * fallback) — the id is a stable risk-identity, not a secret.
 */

import { Platform } from 'react-native';

import { SecureStore, getItemDetailed, isPersistentStorageAvailable } from '@/lib/secure-store-weak';

const STORAGE_KEY = 'zai_device_id';
const DEVICE_ID_PREFIX = 'uid_';
const RANDOM_LENGTH = 20;

const ALPHANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** The documented wire contract (R1 §15) — used for BOTH validation of the
 *  stored value and the webview-bridged value. */
const DEVICE_ID_PATTERN = /^uid_[A-Za-z0-9]{7,}$/;

/** Module-level cache — SecureStore read happens at most once per session. */
let cachedDeviceId: string | null = null;
let inflight: Promise<string> | null = null;

/**
 * The engine WebView's own ARMS device id (R1 §15.3: the web's X-Device-ID
 * IS localStorage._arms_uid of the chat.z.ai page). Bridged out by the
 * captcha bootstrap (captcha-web.ts device_id event). When present it wins
 * over the self-minted id: requests then present the SAME device identity
 * as the page that minted the captcha and that z.ai's ARMS telemetry knows.
 */
let webviewDeviceId: string | null = null;

export function setWebviewDeviceId(value: string | null): void {
  if (value && DEVICE_ID_PATTERN.test(value)) {
    webviewDeviceId = value;
  }
}

/** crypto.getRandomValues when a polyfill/global is present (expo-crypto
 * installs one on native when imported); Math.random otherwise. Accessed
 * through a cast because the Hermes global shape is runtime-dependent. */
function randomAlphanumeric(length: number): string {
  try {
    const c = (globalThis as { crypto?: { getRandomValues?: (buf: Uint8Array) => Uint8Array } }).crypto;
    if (typeof c?.getRandomValues === 'function') {
      const buf = new Uint8Array(length);
      c.getRandomValues(buf);
      let out = '';
      for (let i = 0; i < length; i++) out += ALPHANUM[buf[i] % ALPHANUM.length];
      return out;
    }
  } catch {
    // Runtime quirks — fall through to Math.random.
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHANUM[Math.floor(Math.random() * ALPHANUM.length)];
  }
  return out;
}

function generateDeviceId(): string {
  return `${DEVICE_ID_PREFIX}${randomAlphanumeric(RANDOM_LENGTH)}`;
}

/**
 * Get (or lazily mint + persist) this device's stable X-Device-ID value.
 * Never throws — falls back to an ephemeral in-memory id if storage is
 * unavailable, so callers can always obtain a header value.
 */
export async function getDeviceId(): Promise<string> {
  // The WebView page's own _arms_uid is the authoritative device identity
  // (same context as the captcha mint — msg-13 session-parity fix).
  if (webviewDeviceId) return webviewDeviceId;
  if (cachedDeviceId) return cachedDeviceId;
  if (inflight) return inflight;

  inflight = (async () => {
    // Ladder rungs 1-2: probe persistence once, then read DETAILED —
    // ok:false (storage error / unavailable) must never look like "absent".
    const persistent = isPersistentStorageAvailable();
    let readUncertain = false;
    if (persistent) {
      try {
        const read = await getItemDetailed(STORAGE_KEY);
        if (read.ok && read.value && DEVICE_ID_PATTERN.test(read.value)) {
          cachedDeviceId = read.value;
          return cachedDeviceId;
        }
        if (!read.ok) {
          // Transient READ failure: the disk state is UNKNOWN — it may hold
          // a perfectly valid id we just failed to read. Mint memory-only
          // and do NOT write: overwriting here would regenerate the device
          // identity on a transient failure (the exact churn the ladder
          // forbids). The on-disk id, if any, wins again on the next launch.
          readUncertain = true;
        }
        // ok && (absent || format-corrupt) → mint fresh and overwrite below
        // (regeneration on corruption — the invalid value must not reach
        // the risk engine and must not survive on disk).
      } catch {
        // Defensive only (getItemDetailed is never-throw by contract).
        readUncertain = true;
      }
    }

    const minted = generateDeviceId();
    cachedDeviceId = minted;
    if (persistent && !readUncertain) {
      try {
        await SecureStore.setItemAsync(STORAGE_KEY, minted);
        // Write-then-read verification (rung 3): a write that reported
        // success but did not stick must not masquerade as persistence.
        const readBack = await SecureStore.getItemAsync(STORAGE_KEY);
        if (readBack !== minted) {
          console.warn('[device-id] persistence verify failed — device id is memory-only this session');
        }
      } catch {
        // Memory-only fallback is acceptable (header still present this session).
      }
    }
    return minted;
  })();

  try {
    return await inflight;
  } catch {
    // Never-throw contract: an unexpected failure mints an ephemeral id so
    // callers always get a header value.
    cachedDeviceId = cachedDeviceId ?? generateDeviceId();
    return cachedDeviceId;
  } finally {
    inflight = null;
  }
}
