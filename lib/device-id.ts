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
 * Storage: expo-secure-store (already a dependency — no native rebuild).
 * Module-level cache so the keychain is hit once per app session.
 */

import { SecureStore } from '@/lib/secure-store-weak';

const STORAGE_KEY = 'zai_device_id';
const DEVICE_ID_PREFIX = 'uid_';
const RANDOM_LENGTH = 20;

const ALPHANUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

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
  if (value && /^uid_[A-Za-z0-9]{7,}$/.test(value)) {
    webviewDeviceId = value;
  }
}

function generateDeviceId(): string {
  let random = '';
  for (let i = 0; i < RANDOM_LENGTH; i++) {
    random += ALPHANUM[Math.floor(Math.random() * ALPHANUM.length)];
  }
  return `${DEVICE_ID_PREFIX}${random}`;
}

/**
 * Get (or lazily mint + persist) this device's stable X-Device-ID value.
 * Never throws — falls back to an ephemeral in-memory id if SecureStore is
 * unavailable, so callers can always obtain a header value.
 */
export async function getDeviceId(): Promise<string> {
  // The WebView page's own _arms_uid is the authoritative device identity
  // (same context as the captcha mint — msg-13 session-parity fix).
  if (webviewDeviceId) return webviewDeviceId;
  if (cachedDeviceId) return cachedDeviceId;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const existing = await SecureStore.getItemAsync(STORAGE_KEY);
      if (existing && existing.startsWith(DEVICE_ID_PREFIX) && existing.length > DEVICE_ID_PREFIX.length) {
        cachedDeviceId = existing;
        return cachedDeviceId;
      }
    } catch {
      // SecureStore unavailable — fall through to mint + memory-only.
    }

    const minted = generateDeviceId();
    cachedDeviceId = minted;
    try {
      await SecureStore.setItemAsync(STORAGE_KEY, minted);
    } catch {
      // Memory-only fallback is acceptable (header still present this session).
    }
    return minted;
  })();

  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}
