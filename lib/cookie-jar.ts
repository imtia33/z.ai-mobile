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
 *   - `getCookieHeader()` — a "Cookie:" header value for chat requests
 *     (RN's native XHR permits setting the Cookie header directly, unlike
 *     browsers — chat-api.ts / avatar.ts consume it on every request).
 *
 * Only z.ai session/WAF cookie names are tracked — analytics junk is filtered.
 *
 * ─── 12-G9 SWEEP (per-cookie semantics) ──────────────────────────────────
 * The jar previously stored bare name→value pairs and ignored every
 * Set-Cookie attribute. It now carries the RFC 6265 subset that matters
 * for a single-site (chat.z.ai) store:
 *   - EXPIRY: `Max-Age` (wins over `Expires` when both present, per RFC
 *     6265 §4.1.2.2) and `Expires` are parsed into an epoch-ms deadline;
 *     expired entries are purged lazily on every access (getCookieHeader /
 *     hasCookies / jarSnapshot), and a Set-Cookie whose lifetime is already
 *     past (or Max-Age ≤ 0) DELETES the stored cookie instead of storing a
 *     corpse. Session cookies (no lifetime attribute) live for the app
 *     session, like a browser's session jar. (Motivating defect: a
 *     server-side `Max-Age=0` deletion was previously stored as a live
 *     cookie and replayed on every chat request — a session-incoherence
 *     risk signal.)
 *   - DOMAIN: the jar is the chat.z.ai jar — every consumer (api.ts,
 *     chat-api.ts, avatar.ts) targets https://chat.z.ai exclusively. A
 *     Set-Cookie with an explicit Domain attribute that is neither z.ai
 *     nor a parent of it is rejected, so a foreign response can never
 *     plant a tracked name into this jar.
 *   - PATH: single-site jar with a single effective path scope ("/" — all
 *     z.ai endpoints that set/consume these cookies are root-scoped), so
 *     path matching degenerates to a no-op; the attribute is accepted and
 *     ignored deliberately (documented here rather than half-implemented).
 *   - SECURE: the flag is stored and surfaced in jarSnapshot(); sending is
 *     unconditional because every consumer URL is https (CHAT_BASE is a
 *     const https URL).
 *   - BOUNDS: hard cap of 32 entries with LRU eviction (Map insertion order
 *     = recency order; a merge re-inserts). TRACKED already bounds the jar
 *     to 6 names — the cap is the invariant backstop if TRACKED ever widens.
 */

/** Names that participate in z.ai session identity / Aliyun WAF bot checks. */
const TRACKED = /^(acw_tc|cdn_sec_tc|acw_sc__v2|ssxmod_itna2?|token)$/i;

/** The one site this jar serves — every consumer targets https://chat.z.ai. */
const JAR_DOMAIN = 'z.ai';

/** Hard jar bound (LRU eviction beyond it). See the sweep notes above. */
const JAR_CAP = 32;

interface CookieEntry {
  value: string;
  /** Epoch ms deadline, or null for a session cookie (no lifetime attrs). */
  expiresAt: number | null;
  /** RFC 6265 Secure flag (diagnostics; all consumers are https). */
  secure: boolean;
}

const jar = new Map<string, CookieEntry>();

/** Parsed lifetime/security attributes of one Set-Cookie segment. */
interface ParsedAttrs {
  expiresAt: number | null;
  /** True when the cookie's lifetime is already past (→ delete on store). */
  expired: boolean;
  secure: boolean;
  /** False when an explicit Domain attribute names a foreign site. */
  domainOk: boolean;
}

/** Parse the attribute tail of one Set-Cookie segment (after the first ';').
 * Max-Age takes precedence over Expires (RFC 6265 §4.1.2.2). */
function parseSetCookieAttrs(attrs: string[]): ParsedAttrs {
  const out: ParsedAttrs = { expiresAt: null, expired: false, secure: false, domainOk: true };
  let sawMaxAge = false;
  const now = Date.now();
  for (const attr of attrs) {
    const eq = attr.indexOf('=');
    const name = (eq === -1 ? attr : attr.slice(0, eq)).trim().toLowerCase();
    const value = eq === -1 ? '' : attr.slice(eq + 1).trim();
    if (name === 'max-age') {
      const secs = parseInt(value, 10);
      if (Number.isFinite(secs)) {
        sawMaxAge = true;
        if (secs <= 0) {
          out.expired = true;
          out.expiresAt = null;
        } else {
          // A valid Max-Age is AUTHORITATIVE (RFC 6265 §4.1.2.2): clear the
          // expired latch a preceding past-`Expires` set, or "Expires=<past>;
          // Max-Age=3600" would delete a cookie whose real lifetime is live.
          out.expired = false;
          out.expiresAt = now + secs * 1000;
        }
      }
    } else if (name === 'expires') {
      if (sawMaxAge) continue; // Max-Age wins when both are present
      const at = Date.parse(value);
      if (!Number.isNaN(at)) {
        if (at <= now) {
          out.expired = true;
          out.expiresAt = null;
        } else {
          out.expiresAt = at;
        }
      }
    } else if (name === 'secure') {
      out.secure = true;
    } else if (name === 'domain') {
      const domain = value.replace(/^\./, '').toLowerCase();
      // Accept z.ai and any superdomain/subdomain form of it (chat.z.ai,
      // .z.ai); reject everything else — this jar never serves another site.
      if (domain && domain !== JAR_DOMAIN && !domain.endsWith(`.${JAR_DOMAIN}`)) {
        out.domainOk = false;
      }
    }
    // path / httponly / samesite / priority: no-ops for this jar (see
    // header notes: single-site, single-path, always-https consumers).
  }
  return out;
}

/** Store a cookie with LRU refresh (delete+set re-inserts at the recency
 * tail) and enforce the hard cap (evict the least-recently-used head). */
function putCookie(name: string, entry: CookieEntry): void {
  jar.delete(name);
  jar.set(name, entry);
  while (jar.size > JAR_CAP) {
    const oldest = jar.keys().next().value;
    if (oldest === undefined) break;
    jar.delete(oldest);
  }
}

/** Bare `name=value` pair — document.cookie input and RN joined first
 * pairs (no attributes are ever present on these shapes). */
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
  putCookie(name, { value, expiresAt: null, secure: false });
  return true;
}

/** One full Set-Cookie segment: `name=value; Attr=…; …`. */
function mergeSetCookie(segment: string): boolean {
  const semi = segment.indexOf(';');
  const pair = semi === -1 ? segment : segment.slice(0, semi);
  const attrs = semi === -1 ? [] : segment.slice(semi + 1).split(';');
  const eq = pair.indexOf('=');
  if (eq <= 0) return false;
  const name = pair.slice(0, eq).trim();
  const value = pair.slice(eq + 1).trim();
  if (!name || !TRACKED.test(name)) return false;
  const meta = parseSetCookieAttrs(attrs);
  if (!meta.domainOk) return false; // foreign site — not ours to store
  if (meta.expired || !value) {
    // RFC 6265: an expired-lifetime (or empty-value) Set-Cookie deletes.
    jar.delete(name);
    return true;
  }
  putCookie(name, { value, expiresAt: meta.expiresAt, secure: meta.secure });
  return true;
}

/** Purge expired entries — called on every read access, so consumers can
 * never observe (or send) a dead cookie. */
function sweepExpired(): void {
  const now = Date.now();
  for (const [name, entry] of jar) {
    if (entry.expiresAt !== null && entry.expiresAt <= now) {
      jar.delete(name);
    }
  }
}

/**
 * Capture response Set-Cookie header value(s).
 *
 * Accepts BOTH input shapes:
 *   - a joined `string` (RN's `res.headers.get('set-cookie')` — RN may join
 *     multiple headers with ", "; cookie values never contain ';', so the
 *     first "name=value" segment is always parseable; extra segments are
 *     attempted too when they look like plain pairs);
 *   - an `array` of raw Set-Cookie strings — the Fetch API's
 *     `Headers.getSetCookie()` (un-joined where the runtime provides it).
 *     Each element is parsed with the same splitting rule, which is
 *     date-safe ("Expires=Wed, 21 Oct…" never splits because the lookahead
 *     requires a `name=` before any `;`).
 */
export function noteSetCookie(raw: string | string[] | null | undefined): void {
  if (!raw) return;
  const values = Array.isArray(raw) ? raw : [String(raw)];
  for (const value of values) {
    if (!value) continue;
    const segments = value.split(/,(?=[^;]+?=)/);
    for (const seg of segments) {
      const trimmed = seg.trim();
      // mergeSetCookie validates the pair itself (name=… shape + TRACKED)
      // and now also parses the attributes after the first ';'.
      if (trimmed) mergeSetCookie(trimmed);
    }
  }
}

/** Merge the JS-visible cookies a WebView page reported (document.cookie).
 * document.cookie never carries attributes — bare pairs only. */
export function notePageCookies(cookieString: string | null | undefined): void {
  if (!cookieString) return;
  for (const pair of String(cookieString).split(';')) {
    if (pair.trim()) merge(pair.trim());
  }
}

/**
 * "Cookie:" header value for chat.z.ai requests, or null when empty.
 * Expired entries are purged before serialization.
 */
export function getCookieHeader(): string | null {
  sweepExpired();
  if (jar.size === 0) return null;
  const pairs: string[] = [];
  jar.forEach((entry, name) => pairs.push(`${name}=${entry.value}`));
  return pairs.join('; ');
}

/** [W82] Matched-pair assembly: the WAF/session cookies this jar captured,
 *  with the `token` entry FORCED to the ACTIVE credential — the exact cookie
 *  context the gateway's session resolver reads (it reads the cookie layer
 *  FIRST: a Cookie/Bearer disagreement resolves the COOKIE's identity —
 *  live-verified), guaranteed to agree with the Bearer the caller sends.
 *  The jar's own `token` entry may be a stale generation (it is whatever the
 *  last Set-Cookie left); riding it would shadow the Bearer — the W80
 *  refresh-channel lesson, now applied to every auth'd request. Returns
 *  null when the jar is empty and there is no token to present (the mint
 *  path). */
export function getMatchedPairCookieHeader(activeToken: string | null): string | null {
  sweepExpired();
  const pairs: string[] = [];
  jar.forEach((entry, name) => {
    if (name.toLowerCase() === 'token') return; // replaced by the active value below
    pairs.push(`${name}=${entry.value}`);
  });
  if (activeToken) pairs.push(`token=${activeToken}`);
  return pairs.length > 0 ? pairs.join('; ') : null;
}

/** True when the jar currently holds at least one tracked z.ai cookie —
 * fingerprint parity input: `cookie_enabled` is reported 'true' only when
 * the session really has cookies to send (see lib/fingerprint.ts). Expired
 * entries do not count (purged on access). */
export function hasCookies(): boolean {
  sweepExpired();
  return jar.size > 0;
}

/** Wipe every tracked cookie (round 39-2 multi-account): used on account
 * switch so the PREVIOUS account's session/WAF cookies — including the
 * `token` cookie bound to its JWT — never leak into the next account's
 * requests. The jar repopulates lazily from the new session's responses. */
export function clearJar(): void {
  jar.clear();
}

/** Diagnostics (expired entries purged first; Secure/Max-Age shown). */
export function jarSnapshot(): string {
  sweepExpired();
  if (jar.size === 0) return '(empty)';
  const now = Date.now();
  const pairs: string[] = [];
  jar.forEach((entry, name) => {
    const flags = [entry.secure ? 'Secure' : null, entry.expiresAt !== null ? `MaxAge=${Math.round((entry.expiresAt - now) / 1000)}s` : 'Session']
      .filter(Boolean)
      .join(',');
    pairs.push(`${name}=${entry.value}${flags ? ` <${flags}>` : ''}`);
  });
  return pairs.join('; ');
}
