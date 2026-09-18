/**
 * Z.ai API client — supports 3 auth methods:
 * 1. Guest mode (GET /api/v1/auths/ with no token → guest JWT, no captcha)
 * 2. API key (user's z.ai developer API key → direct LLM access, no captcha)
 * 3. Email/password (POST /api/v1/auths/signin → requires Aliyun captcha)
 *
 * chat.z.ai = the chat platform (JWT auth, captcha required for email login)
 * api.z.ai = the developer LLM API (API key auth, no captcha)
 */

import { SecureStore } from '@/lib/secure-store-weak';
import { Platform } from 'react-native';
import { noteSetCookie } from './cookie-jar';

const CHAT_BASE = 'https://chat.z.ai';
const API_BASE = 'https://api.z.ai/api/paas/v4';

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

export type AuthMethod = 'guest' | 'api_key' | 'email';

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

  const finalHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...headers,
  };

  if (auth) {
    const token = await getToken();
    if (token) finalHeaders['Authorization'] = `Bearer ${token}`;
  }

  // Add timeout — prevents the app from hanging forever if z.ai is slow
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: finalHeaders,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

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
  const translations: Array<[RegExp, string]> = [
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

  /** GET /api/v1/auths/signout — clears the session. */
  signout: () => request<{ status: boolean }>('/api/v1/auths/signout', { auth: true }),

  /**
   * Verify an API key against z.ai's developer LLM API.
   * No captcha, no OAuth — just the key.
   * Returns true if the key is valid.
   */
  verifyApiKey: async (apiKey: string): Promise<boolean> => {
    try {
      const res = await fetch(`${API_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'glm-4-flash',
          messages: [{ role: 'user', content: 'hi' }],
          max_tokens: 1,
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  },

  /** Token storage */
  storeToken: setToken,
  getToken,
  storeAuthMethod: setAuthMethod,
  getAuthMethod,

  /** The z.ai developer API base URL (for API key mode) */
  apiBaseUrl: API_BASE,
  chatBaseUrl: CHAT_BASE,

  /** Generic request method (for chat-api.ts to use) */
  request,
};
