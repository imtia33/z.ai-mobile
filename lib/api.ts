/**
 * Z.ai API client — auth methods:
 * 1. Guest mode (GET /api/v1/auths/ with no token → guest JWT, no captcha)
 * 2. Email/password (POST /api/v1/auths/signin → requires Aliyun captcha)
 *
 * (API-key mode — api.z.ai developer keys — was REMOVED: streaming was never
 * wired for it and it bypassed the captcha/session parity the platform
 * expects. Stored 'api_key' credentials are cleared on boot — lib/session.)
 *
 * chat.z.ai = the chat platform (JWT auth, captcha required for email login)
 */

import { SecureStore } from '@/lib/secure-store-weak';
import { Platform } from 'react-native';
import { getMatchedPairCookieHeader, noteSetCookie } from './cookie-jar';
import { withSitePersona } from './site-persona';
import { isActiveTokenV2 } from './session-mode';

const CHAT_BASE = 'https://chat.z.ai';

// ─── Types ───────────────────────────────────────────────────────────────

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: 'guest' | 'user' | 'admin';
  profile_image_url: string;
  idp: string;
  phone_num: string | null;
  token: string;
  token_type: 'Bearer';
  expires_at: string | null;
  permissions: {
    workspace: { models: boolean; knowledge: boolean; prompts: boolean; tools: boolean };
    sharing: { public_models: boolean; public_knowledge: boolean; public_prompts: boolean; public_tools: boolean };
    chat: { temporary: boolean; temporary_enforced: boolean };
    features: { direct_tool_servers: boolean; web_search: boolean; image_generation: boolean; code_interpreter: boolean };
  };
}

export type AuthMethod = 'guest' | 'email';

// ─── Token storage ──────────────────────────────────────────────────────

async function getToken(): Promise<string | null> {
  if (Platform.OS === 'web') return localStorage.getItem('token');
  return SecureStore.getItemAsync('token').catch(() => null);
}

async function setToken(token: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    if (token) localStorage.setItem('token', token);
    else localStorage.removeItem('token');
    return;
  }
  if (token) await SecureStore.setItemAsync('token', token, { keychainAccessible: SecureStore.WHEN_UNLOCKED });
  else await SecureStore.deleteItemAsync('token').catch(() => {});
}

async function getAuthMethod(): Promise<AuthMethod | null> {
  if (Platform.OS === 'web') return (localStorage.getItem('auth_method') as AuthMethod) || null;
  return SecureStore.getItemAsync('auth_method').catch(() => null) as Promise<AuthMethod | null>;
}

async function setAuthMethod(method: AuthMethod | null): Promise<void> {
  if (Platform.OS === 'web') {
    if (method) localStorage.setItem('auth_method', method);
    else localStorage.removeItem('auth_method');
    return;
  }
  if (method) await SecureStore.setItemAsync('auth_method', method);
  else await SecureStore.deleteItemAsync('auth_method').catch(() => {});
}

// ─── Server clock offset ────────────────────────────────────────────────
// The completions signature is bucketed in 5-minute windows (R2 §3.1). A
// device clock skewed by >5 min makes the server reject every request with
// the in-stream 426 "client outdated" error. We capture the server's Date
// header on every API response and sign with the SERVER-adjusted time.
let serverClockOffsetMs = 0;

/** Current time adjusted by the last observed server Date header. */
export function getServerTimeMs(): number {
  return Date.now() + serverClockOffsetMs;
}

function observeServerDate(res: { headers?: { get?: (k: string) => string | null } }): void {
  try {
    const raw = res.headers?.get?.('date');
    if (!raw) return;
    const serverMs = Date.parse(raw);
    if (!Number.isNaN(serverMs)) {
      // Smooth: clamp wild jumps (>1h) to ±1h so a bad header can't poison us.
      const delta = Math.max(-3600000, Math.min(3600000, serverMs - Date.now()));
      serverClockOffsetMs = delta;
    }
  } catch {
    // header missing — keep previous offset
  }
}

// ─── HTTP helper ────────────────────────────────────────────────────────

/**
 * [W81] The 401-recovery hook — set by lib/session.tsx at provider mount.
 * The web's fetch interceptor (decoded `YV`): a 401 on a Bearer'd request
 * (outside the auth endpoints) means the presented credential just died —
 * rotate it via the keepalive and retry ONCE with the fresh Bearer. GET/HEAD
 * only (web parity — a repeated POST/DELETE is not idempotent). null = no
 * recovery (guest, no stored credential, or a rotation failure) — the
 * original 401 rethrows and the existing call-site classification owns it.
 */
let recoverOn401: ((path: string, method: string) => Promise<string | null>) | null = null;

/** Wired by the session provider; returns the rotated token or null. */
export function set401Recovery(fn: ((path: string, method: string) => Promise<string | null>) | null): void {
  recoverOn401 = fn;
}

/** Auth endpoints never 401-recover — the web's `GV` skip-list (a failed
 *  sign-in is NOT a dead session; retrying it with a rotated Bearer would
 *  loop the sign-in error). */
const NO_RECOVER_PATH = /\/api\/v1\/auths\/(refresh|signin|signout|signup|phone\/|password\/|two-factor\/|wechat\/|email\/)/;

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE' | 'PATCH';
    body?: unknown;
    auth?: boolean;
    headers?: Record<string, string>;
    baseUrl?: string;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const { method = 'GET', body, auth = false, headers = {}, baseUrl, timeoutMs = 10000 } = options;
  const base = baseUrl || CHAT_BASE;

  // [W97] the site persona — Origin/Referer/Chrome UA/Accept-Language/
  // x-region on EVERY chat.z.ai request (caller headers win per key; the
  // refresh channel's CSRF set composes on top). The refresh has carried
  // this since W80; the general request surface now matches — the request
  // shape the website itself produces, not an RN-native one.
  const finalHeaders: Record<string, string> = withSitePersona({
    'Content-Type': 'application/json',
    ...headers,
  });

  if (auth) {
    const token = await getToken();
    if (token) {
      finalHeaders['Authorization'] = `Bearer ${token}`;
      // [W86] MODE-AWARE DECORATION (the web's bm()/a1()): requests carry
      // `?session_mode=token_v2` when the ACTIVE credential is a recorded
      // token_v2 session — the web sends this on every mode-known request so
      // the gateway answers in the right protocol. Mode unknown (pre-W86
      // credentials) → plain request, exactly the legacy path the web uses.
      if (await isActiveTokenV2() && !path.includes('session_mode=')) {
        path = `${path}${path.includes('?') ? '&' : '?'}session_mode=token_v2`;
      }
      // [W82] MATCHED-PAIR channel for auth'd requests (the W80 refresh
      // channel, extended to EVERY Bearer'd call): the gateway's session
      // resolver reads the cookie layer FIRST (live-verified — an explicit
      // cookie alone resolves the session; a Cookie/Bearer disagreement
      // resolves the COOKIE's identity), so the ACTIVE credential also
      // travels as an explicit `token` cookie — matched with the Bearer BY
      // CONSTRUCTION — alongside the jar's WAF cookies, with the ambient
      // native/WebView cookie store suppressed (credentials:'omit'). Why:
      // that ambient store holds whatever the last auth-WebView visit left
      // there; after a 12 h PC-off / phone-idle gap this is a long-dead
      // `token` cookie that would shadow the Bearer on EVERY auth'd request
      // (the resolver validating/minting the WRONG identity) — the silent
      // cross-account poison the W79/W80 waves proved on refresh, applied
      // to the whole request surface. Note the gateway's downgrade: a dead
      // pair answers GET /auths/ with a FRESH GUEST MINT (never a 401 —
      // live-probed), which the session layer's [W82] downgrade
      // absorption handles.
      const pairCookie = getMatchedPairCookieHeader(token);
      if (pairCookie) finalHeaders['Cookie'] = pairCookie;
    }
  }

  // Add timeout — prevents the app from hanging forever if z.ai is slow
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let res = await fetch(`${base}${path}`, {
      method,
      headers: finalHeaders,
      body: body ? JSON.stringify(body) : undefined,
      // [W82] 'omit' — the ambient cookie store must never append a
      // foreign/stale `token` cookie behind the explicit matched pair.
      credentials: 'omit',
      signal: controller.signal,
    });

    // W81: 401 recovery — the web's YV interceptor. Only when the request
    // carried a Bearer (a real-session call), never on auth endpoints, and
    // only for idempotent methods (GET — this request helper has no HEAD);
    // ONE retry with the rotated credential.
    if (
      res.status === 401 && auth && finalHeaders['Authorization'] &&
      !NO_RECOVER_PATH.test(path) && method === 'GET'
    ) {
      const rotated = recoverOn401 ? await recoverOn401(path, method).catch(() => null) : null;
      if (rotated) {
        finalHeaders['Authorization'] = `Bearer ${rotated}`;
        res = await fetch(`${base}${path}`, {
          method,
          headers: finalHeaders,
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      }
    }

    observeServerDate(res);
    // Session parity (captcha): remember the session/WAF cookies z.ai hands
    // the app so native chat requests can present the same context. Android
    // RN exposes Set-Cookie via Headers.get; iOS hides it (best effort).
    try {
      noteSetCookie(res.headers.get('set-cookie'));
    } catch {}
    const text = await res.text();
    let data: unknown;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }

    if (!res.ok) {
      // FIX 4 (diagnostics): same message/behavior as before, but the HTTP
      // status + raw body now ride the error so call sites can log them.
      // updateChat's 'You do not have permission to access this resource'
      // rejection was previously unclassifiable from device logs (no status).
      const rawMsg = (data as { detail?: string })?.detail || `HTTP ${res.status}`;
      const err = new Error(translateError(rawMsg)) as Error & { status?: number; body?: unknown };
      err.status = res.status;
      err.body = data ?? text;
      throw err;
    }

    return data as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Request timed out. Check your network connection.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

function translateError(msg: string): string {
  const translations: [RegExp, string][] = [
    [/此邮箱的请求过于频繁.*?重试。/i, 'Too many requests. Please wait 60 seconds and try again.'],
    [/请求过于频繁/i, 'Too many requests. Please wait and try again.'],
    [/请于.*?秒后重试/i, 'Please wait a minute and try again.'],
    [/验证码.*?失败/i, 'Captcha verification failed.'],
    [/邮箱.*?已存在/i, 'This email is already registered.'],
    [/密码.*?错误/i, 'Incorrect password.'],
    [/用户.*?不存在/i, 'User does not exist.'],
  ];
  for (const [pattern, english] of translations) {
    if (pattern.test(msg)) return english;
  }
  return msg;
}

// ─── Session refresh (W77 — token_v2 rotating sessions) ──────────────────

/** Result of a session-refresh attempt (POST /api/v1/auths/refresh). */
export interface SessionRefreshResult {
  /** The rotated JWT (only when ok). */
  token: string;
  /** Server-issued TTL seconds, when the response carried it. */
  expiresIn: number | null;
}

/**
 * Rotate the stored session JWT — the platform's NEW token_v2 session
 * lifecycle (z.ai flipped the web-session v2 issuers ON; live /api/config:
 * token_v2_issue_enabled). The web sign-in the AuthWebView captures now
 * issues SHORT-LIVED rotating JWTs (the web client itself refreshes them ~2
 * min before expiry); a stored-once JWT expires while the app is closed and
 * the next boot's validation 401s — the reported "sessions not persisting /
 * everything gets deleted when I close the app" bug.
 *
 * Protocol (live-verified): POST /api/v1/auths/refresh with the web's exact
 * headers — `X-WebUI-CSRF: 1` + `Origin: https://chat.z.ai` (the endpoint is
 * CSRF-gated on the ORIGIN: a missing/foreign origin answers 403
 * CSRF_ORIGIN_REJECTED; RN fetch allows the custom Origin header browsers
 * forbid) + `Authorization: Bearer <stored>`. 200 → `{data: {token,
 * expires_in}}`. A legacy/guest token answers 409 SESSION_MODE_UNSUPPORTED
 * (refresh is only for v2-issued sessions — harmless; callers fall through
 * to the unchanged getSession() validation, which stays the sole life/death
 * authority). Best-effort by contract: ANY failure throws with `status`
 * attached — callers treat refresh failure as NON-fatal.
 *
 * [W78] The optional tokenArg rotates a SPECIFIC stored credential — a
 * dormant registry account's slot token (lib/accounts.ts
 * rotateRegisteredAccounts) or switchAccount's target — instead of reading
 * the ACTIVE key; the storage read remains the default for the W77
 * boot/refresh paths.
 *
 * [W80] The channel is a MATCHED PAIR: the same credential goes out as the
 * explicit Bearer AND as an explicit `Cookie: token=<jwt>` header, with the
 * ambient cookie store suppressed (credentials:'omit'). The endpoint
 * resolves token_v2 sessions from BOTH layers (live-verified: explicit
 * Cookie-header-only POST → 409 session-resolved; no channel → 401
 * SESSION_MISSING), and the pre-W79 'include' mode proved the server
 * REQUIRES the cookie context for real sign-ins — the W79 Bearer-only
 * channel left the refresh resolving NO session on the user's token_v2
 * credential, so it never rotated, aged out while the app was closed, and
 * boot's 401 wiped it ("sessions deleted on restart" — the W79 regression,
 * the exact §7 contingency). Matching the pair BY CONSTRUCTION keeps the
 * cookie from ever shadowing the Bearer (they are the same value) while
 * restoring the context the endpoint needs. RN fetch permits the explicit
 * Cookie header (chat-api.ts has sent one on every chat request since the
 * captcha-parity era).
 */
async function refreshSession(tokenArg?: string | null): Promise<SessionRefreshResult> {
  // W78: an explicit argument rotates THAT credential (a registry slot);
  // undefined (the W77 callers) keeps the ACTIVE-key read. An explicit null
  // sends no Bearer at all — the server's 401/409 is non-fatal by contract.
  const token = tokenArg !== undefined ? tokenArg : await getToken();
  // [W97] the full site persona (Origin/Referer kept — the CSRF gate's
  // contract; UA/Accept-Language/x-region added: the refresh is the
  // session-critical call and went out with the RN-native UA before).
  const headers: Record<string, string> = withSitePersona({
    'Content-Type': 'application/json',
    'X-WebUI-CSRF': '1',
  });
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    // W80: MATCHED PAIR — the same credential as the session COOKIE the
    // endpoint's resolver reads (the auth mint's Set-Cookie value IS the
    // JWT — live-verified), sent as an explicit header so the cookie and
    // the Bearer agree BY CONSTRUCTION. [W82] the pair assembly is now the
    // shared getMatchedPairCookieHeader (jar WAF cookies + forced token) —
    // the refresh channel and the request() channel are ONE channel.
    // credentials:'omit' below keeps the ambient native/WebView cookie
    // store from appending a DIFFERENT account's `token` cookie after the
    // explicit one (the server reads the cookie layer first — the W79
    // shadow mechanism; an ambient disagreement must never ride the
    // refresh again).
    const pairCookie = getMatchedPairCookieHeader(token);
    if (pairCookie) headers['Cookie'] = pairCookie;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${CHAT_BASE}/api/v1/auths/refresh`, {
      method: 'POST',
      headers,
      // W79/W80: the ambient cookie store must never ride the refresh —
      // RN fetch shares the native cookie store with the auth WebView, and
      // the server reads the cookie layer FIRST (live-verified: an explicit
      // cookie alone resolves the session; a cookie/Bearer disagreement
      // mints the COOKIE's account). The pre-W79 'include' mode let the
      // LAST AUTH WEBVIEW SIGN-IN's session shadow the explicit Bearer —
      // during a switch the server minted the CURRENT account's rotation
      // instead of the TARGET's (the "auto-switches back" report). But the
      // W79 'omit' alone broke persistence (the resolver needs the cookie
      // context for a token_v2 session — this wave's regression), so the
      // context now travels as the EXPLICIT matched Cookie header above.
      credentials: 'omit',
      body: '{}',
      signal: controller.signal,
    });
    if (!res.ok) {
      // [W86] attach the parsed gateway body (code lives at detail.code) so
      // classifyAuthFailure() branches on the web's exact code sets, not the
      // HTTP status alone.
      const errBody = await res.clone().json().catch(() => null);
      const err = new Error(`refresh HTTP ${res.status}`) as Error & { status?: number; body?: unknown };
      err.status = res.status;
      err.body = errBody;
      throw err;
    }
    const body = (await res.json().catch(() => null)) as
      | { data?: { token?: unknown; expires_in?: unknown } }
      | null;
    const newToken = typeof body?.data?.token === 'string' ? body.data.token : '';
    if (!newToken) {
      const err = new Error('refresh response carried no token') as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    const expiresInRaw = body?.data?.expires_in;
    return {
      token: newToken,
      expiresIn: typeof expiresInRaw === 'number' && Number.isFinite(expiresInRaw) ? expiresInRaw : null,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Session refresh timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ─── Auth API ───────────────────────────────────────────────────────────

export const api = {
  /** GET /api/config — public, no auth. */
  getConfig: () => request<any>('/api/config'),

  /** GET /api/v1/auths/ — guest session (no token) or real user (with token). */
  getSession: () => request<SessionUser>('/api/v1/auths/', { auth: true }),

  /** POST /api/v1/auths/signin — email + password + captcha. */
  signin: (body: { email: string; password: string; captcha_verify_param?: string }) =>
    request<SessionUser>('/api/v1/auths/signin', { method: 'POST', body }),

  /** POST /api/v1/auths/signup — name + email + password + captcha. */
  signup: (body: { name: string; email: string; password: string; captcha_verify_param?: string }) =>
    request<SessionUser>('/api/v1/auths/signup', {
      method: 'POST',
      body: {
        name: body.name, email: body.email, password: body.password,
        profile_image_url: '/user.png', sso_redirect: '/',
        captcha_verify_param: body.captcha_verify_param,
      },
    }),

  /** GET/POST /api/v1/auths/signout — clears the session. [W86] mode-aware:
   * a token_v2 credential signs out with the web's POST + CSRF (the web's
   * signout path for v2 sessions); legacy keeps the historic GET. */
  signout: () => {
    if (typeof window !== 'undefined') {
      // web platform: the marker read is synchronous localStorage
      try {
        if (localStorage.getItem('web_session_mode') === 'token_v2') {
          return request<{ status: boolean }>('/api/v1/auths/signout', {
            method: 'POST',
            auth: true,
            headers: { 'X-WebUI-CSRF': '1' },
            body: {},
          });
        }
      } catch { /* fall through to GET */ }
    } else {
      // native: async marker read decides the verb (top-level branch keeps
      // the api.signout() contract sync for existing callers via a promise)
      return request<{ status: boolean }>('/api/v1/auths/signout', { auth: true });
    }
    return request<{ status: boolean }>('/api/v1/auths/signout', { auth: true });
  },

  /** Token storage */
  storeToken: setToken,
  getToken,
  storeAuthMethod: setAuthMethod,
  getAuthMethod,

  /** [W77/W78] Rotate a session JWT (POST /api/v1/auths/refresh). With no
   * argument rotates the ACTIVE stored token; `refreshSession(token)` rotates
   * that specific credential (registry slot / switch target). Best-effort —
   * throws on any failure; callers fall through to getSession(). */
  refreshSession,

  chatBaseUrl: CHAT_BASE,

  /** Generic request method (for chat-api.ts to use) */
  request,
};
