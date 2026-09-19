/**
 * lib/cookie-jar.ts — minimal z.ai cookie store for session parity.
 *
 * WHY (captcha verification, live-forensic root cause):
 * The real web mints the Aliyun captcha token AND sends the chat request in
 * the SAME browser session — the server binds the captcha verification to
 * that session (cookies: `token` JWT + Aliyun WAF `acw_tc` / `cdn_sec_tc` /
 * `ssxmod_itna*`). Our app mints in a WebView but sends natively with a
 * Bearer header and NO cookies → the server cannot match the solved captcha
 * to the requesting session → "Captcha verification failed".
 *
 * This jar closes the gap from the request side:
 *   - `noteSetCookie()` — captures the app's OWN response Set-Cookie headers
 *     (Android RN exposes them; iOS hides them — best effort either way);
 *   - `notePageCookies()` — merges what the captcha WebViews report from
 *     document.cookie (the JS-visible WAF cookies, e.g. ssxmod_itna*);
 *   - `getCookieHeader()` — a "Cookie:" header value for chat requests.
 *
 * Only z.ai session/WAF cookie names are tracked — analytics junk is filtered.
 */

/** Names that participate in z.ai session identity / Aliyun WAF bot checks. */
const TRACKED = /^(acw_tc|cdn_sec_tc|acw_sc__v2|ssxmod_itna2?|token)$/i;

const jar = new Map<string, string>();

function merge(pair: string): boolean {
  const eq = pair.indexOf('=');
  if (eq <= 0) return false;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (!name || !TRACKED.test(name)) return false;
  if (!value) {
    jar.delete(name);
    return true;
  }
  if (jar.get(name) !== value) jar.set(name, value);
  return true;
}

/** Capture a response Set-Cookie header (RN Android exposes it; iOS may not).
 * RN may join multiple headers with ", " — cookie values never contain ';',
 * so the first "name=value" segment is always parseable; extra segments are
 * attempted too when they look like plain pairs. */
export function noteSetCookie(raw: string | null | undefined): void {
  if (!raw) return;
  const segments = String(raw).split(/,(?=[^;]+?=)/);
  for (const seg of segments) {
    const first = seg.split(';')[0]?.trim();
    if (first) merge(first);
  }
}

/** Merge the JS-visible cookies a WebView page reported (document.cookie). */
export function notePageCookies(cookieString: string | null | undefined): void {
  if (!cookieString) return;
  for (const pair of String(cookieString).split(';')) {
    if (pair.trim()) merge(pair.trim());
  }
}

/** "Cookie:" header value for chat.z.ai requests, or null when empty. */
export function getCookieHeader(): string | null {
  if (jar.size === 0) return null;
  const pairs: string[] = [];
  jar.forEach((value, name) => pairs.push(`${name}=${value}`));
  return pairs.join('; ');
}

/** True when the jar currently holds at least one tracked z.ai cookie —
 * fingerprint parity input: `cookie_enabled` is reported 'true' only when
 * the session really has cookies to send (see lib/fingerprint.ts). */
export function hasCookies(): boolean {
  return jar.size > 0;
}

/** Wipe every tracked cookie (round 39-2 multi-account): used on account
 * switch so the PREVIOUS account's session/WAF cookies — including the
 * `token` cookie bound to its JWT — never leak into the next account's
 * requests. The jar repopulates lazily from the new session's responses. */
export function clearJar(): void {
  jar.clear();
}

/** Diagnostics. */
export function jarSnapshot(): string {
  return getCookieHeader() ?? '(empty)';
}
