/**
 * lib/fingerprint.ts — the 33 browser-fingerprint query params z.ai's
 * completions endpoint expects (R2 §4, built by the web bundle's `ane()`
 * at byte 189 608).
 *
 * R2 §4 classifies these as SOFT risk signals — the server primarily needs
 * the 3 base params (timestamp / requestId / user_id — also the signature
 * payload) plus a coherent, plausible fingerprint. We populate real-device
 * values where RN can provide them (locale, timezone, screen metrics) and
 * stable mobile-plausible values elsewhere (review-4b §2.1 "mobile
 * guidance"). Nothing here is invented API surface: the param NAMES and the
 * 3 base values are the documented contract.
 *
 * The URL is `${BASE}/api/v2/chat/completions?${fingerprint}&signature_timestamp=${ts}`
 * where signature_timestamp MUST equal the `timestamp` param and the HMAC
 * input (R2 §3.4).
 */

import { Platform, Dimensions, PixelRatio } from 'react-native';
import { NativeModules } from 'react-native';
import { CAPTCHA_USER_AGENT } from './captcha-web';
import { hasCookies } from './cookie-jar';

export interface FingerprintInput {
  /** ONE timestamp shared by query `timestamp`, sortedPayload and signature_timestamp. */
  ts: number;
  /** Fresh uuid v4 per request (bundle's Fo()). */
  requestId: string;
  /** user.id from the session JWT — "" for guests (R2 §4). */
  userId: string;
  /** The same JWT as the Authorization header (web sends it as `token`). */
  token: string;
}

/** IANA timezone — Hermes (SDK 52+) ships Intl on Android/iOS; guarded anyway. */
function getTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** Locale tag like "en-US" (device language, e.g. from os locale). */
function getLocale(): string {
  try {
    // expo-localization is not a dependency; read the os locale via RN.
    const I18n = (NativeModules as Record<string, { autoCurrentLocale?: string } | undefined>)
      .I18nManager?.autoCurrentLocale;
    if (I18n) return I18n;
    if (NativeModules.I18nManager?.localeIdentifier) {
      const raw = (NativeModules.I18nManager as { localeIdentifier: string }).localeIdentifier;
      // "en_US" → "en-US"
      return raw.replace('_', '-');
    }
  } catch {
    // fall through
  }
  return 'en-US';
}

/** Mobile Chrome UA — plausible real-device value (R2 §4 guidance).
 * SESSION PARITY: deliberately the SAME string the captcha WebViews run under
 * (CAPTCHA_USER_AGENT) — the token is minted in a context whose UA is this,
 * and the server can cross-check the consuming request's user_agent against
 * it. Chrome/130 Android Pixel 8 (no "; wv)" bot marker). */
function getUserAgent(): string {
  return CAPTCHA_USER_AGENT;
}

/** "Wed, 17 Sep 2026 11:44:11 GMT"-style local stamp (R2 sample: local_time). */
function formatLocalTime(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Build the 33 fingerprint params + 3 base params in the bundle's key set.
 * Returns them as a URLSearchParams-ready record (caller appends
 * signature_timestamp).
 */
export function buildFingerprintParams(input: FingerprintInput): Record<string, string> {
  const { ts, requestId, userId, token } = input;

  const locale = getLocale();
  const now = new Date(ts);
  const win = Dimensions.get('window');
  const screen = Dimensions.get('screen');
  const pixelRatio = PixelRatio.get();
  const width = Math.round(win.width);
  const height = Math.round(win.height);
  const screenW = Math.round(screen.width);
  const screenH = Math.round(screen.height);

  // R2 §4 base params — the SAME values feed the sortedPayload/signature.
  const base: Record<string, string> = {
    timestamp: String(ts),
    requestId,
    user_id: userId,
  };

  const fingerprint: Record<string, string> = {
    // Fixed values — do not change (R2 §4)
    version: '0.0.1',
    platform: 'web',
    // The JWT travels as the token query param (web behavior, R2 §4)
    token,
    user_agent: getUserAgent(),
    language: locale,
    languages: locale,
    timezone: getTimezone(),
    // V2 PARITY (worklog R1): the web sends the RAW getTimezoneOffset() value
    // (e.g. "-480" at UTC+8). The previous negation produced "+480", which
    // contradicts the `timezone` name (Asia/Shanghai) — a risk-signal
    // inconsistency the server can flag.
    timezone_offset: String(now.getTimezoneOffset()),
    local_time: formatLocalTime(now),
    utc_time: now.toUTCString(),
    // Parity (working clients): the web reports navigator.cookieEnabled —
    // truthful true only when a cookie jar actually exists. We have one
    // (lib/cookie-jar.ts) once any z.ai session/WAF cookie was captured from
    // the app's responses or the captcha WebViews; a fresh install keeps
    // 'false'. Claiming cookies we cannot send is a risk signal mismatch.
    cookie_enabled: hasCookies() ? 'true' : 'false',
    screen_width: String(screenW),
    screen_height: String(screenH),
    screen_resolution: `${screenW}x${screenH}`,
    viewport_width: String(width),
    viewport_height: String(height),
    viewport_size: `${width}x${height}`,
    color_depth: '24',
    pixel_ratio: String(pixelRatio),
    current_url: 'https://chat.z.ai/',
    pathname: '/',
    search: '',
    hash: '',
    host: 'chat.z.ai',
    hostname: 'chat.z.ai',
    protocol: 'https:',
    referrer: '',
    title: 'Z',
    is_mobile: 'true',
    is_touch: 'true',
    max_touch_points: '5',
    browser_name: 'Chrome',
    os_name: Platform.OS === 'android' ? 'Android' : 'iOS',
  };

  return { ...base, ...fingerprint };
}

/** Serialize fingerprint params + signature_timestamp into a query string.
 *  Manual encoding — Hermes/expo-winter URLSearchParams availability is not
 *  assumed (review-4b §1 audit standard). */
export function buildCompletionsQuery(input: FingerprintInput): string {
  const params = buildFingerprintParams(input);
  params.signature_timestamp = String(input.ts); // MUST equal `timestamp` (R2 §3.4)
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}
