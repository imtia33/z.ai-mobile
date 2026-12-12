/**
 * lib/site-persona.ts — [W97 mobile] the site's own request persona.
 *
 * THE "SERVER MIGHT REJECT" SURFACE (the Windows twin, RN-adapted):
 * z.ai's risk engine reads the request shape — Origin/Referer (the CSRF
 * gate 403s a missing/foreign origin on the refresh endpoint, and the
 * gateway's same-origin surface expects the site's), the User-Agent (RN's
 * default transports identify as okhttp/CFNetwork — no real chat.z.ai
 * client ever did), Accept-Language, and x-region. The refresh channel has
 * carried the persona since W80/W86 (`X-WebUI-CSRF` + Origin/Referer);
 * the general request() and the chat XHR transports did NOT: every
 * validation resolve, session call, and streaming completion went out as
 * a bare Bearer with an RN-native UA and no origin context — a request
 * shape the website never produces.
 *
 * RN CAN set all of these (fetch/XHR permit Origin, Referer, User-Agent,
 * Cookie — the forbidden-header list is a BROWSER rule; the W80 refresh
 * has set Origin/Referer since its first ship). So the mobile fix is the
 * header set itself, applied uniformly — no session-level rewrite layer
 * needed (that is the Windows answer; RN has no session.webRequest).
 *
 * The UA matches the Windows persona (auth.cjs ZAI_USER_AGENT) exactly —
 * one identity across both clients, the desktop Chrome build the site's
 * own risk engine sees from real web users.
 */

/** The site origin (the CSRF gate's expected value — live-verified W80). */
export const CHAT_ORIGIN = 'https://chat.z.ai';

/** The Chrome persona UA (Windows electron/auth.cjs parity, one identity). */
export const SITE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/**
 * The site's own header set for chat.z.ai requests — applied to every
 * request()/XHR call (auth'd or not; the web sends Origin + Referer +
 * Accept-Language on ALL same-origin requests, x-region on every
 * interceptor-passing call). Merged UNDER caller headers: a caller's
 * explicit value always wins (the refresh channel's X-WebUI-CSRF flow
 * composes on top, and per-endpoint overrides stay possible).
 */
export function sitePersonaHeaders(): Record<string, string> {
  return {
    Origin: CHAT_ORIGIN,
    Referer: `${CHAT_ORIGIN}/`,
    'Accept-Language': 'en-US',
    'User-Agent': SITE_USER_AGENT,
    // [W90 parity] the web's fetch interceptor sends x-region on every
    // same-origin call (the risk-engine region hint; the Windows session
    // channel + streaming transport both send it).
    'x-region': 'overseas',
  };
}

/**
 * Merge the persona into a header bag (caller wins per key).
 * Pure; never throws; returns a NEW object.
 */
export function withSitePersona<T extends Record<string, string>>(headers: T): T & Record<string, string> {
  return { ...sitePersonaHeaders(), ...headers };
}
