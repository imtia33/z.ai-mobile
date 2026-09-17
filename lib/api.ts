/**
 * Z.ai API client — based on R1 research (verified endpoints + shapes).
 * All endpoints are on https://chat.z.ai (NOT api.z.ai).
 *
 * Auth: Bearer token from /api/v1/auths/ (guest or real).
 * Token stored in expo-secure-store, sent as `Authorization: Bearer <token>`.
 */

import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const BASE_URL = 'https://chat.z.ai';

// ─── Types (from R1 research — verified against live API) ───────────────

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

export interface SigninRequest {
  email: string;
  password: string;
  captcha_verify_param?: string;
}

export interface SignupRequest {
  name: string;
  email: string;
  password: string;
  captcha_verify_param?: string;
}

export interface AppConfig {
  status: boolean;
  name: string;
  version: string;
  default_locale: string;
  oauth: { providers: Record<string, string> };
  completion_version: string;
  default_ppt_model: string;
  features: {
    auth: boolean;
    auth_trusted_header: boolean;
    enable_ldap: boolean;
    enable_api_key: boolean;
    enable_signup: boolean;
    enable_login_form: boolean;
    enable_websocket: boolean;
    enable_upload_image: boolean;
    enable_artifacts_mode: boolean;
    enable_mcp: boolean;
    enable_captcha: boolean;
  };
  values: Record<string, unknown>;
  default_models: string;
  mcp_servers: Array<{
    name: string;
    title: string;
    title_zh: string;
    title_en: string;
    description: string;
    icon_name: string;
  }>;
}

// ─── HTTP helpers ───────────────────────────────────────────────────────

async function getToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    return localStorage.getItem('token');
  }
  return SecureStore.getItemAsync('token').catch(() => null);
}

async function setToken(token: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    if (token) localStorage.setItem('token', token);
    else localStorage.removeItem('token');
    return;
  }
  if (token) {
    await SecureStore.setItemAsync('token', token, { keychainAccessible: SecureStore.WHEN_UNLOCKED });
  } else {
    await SecureStore.deleteItemAsync('token').catch(() => {});
  }
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'DELETE' | 'PATCH';
    body?: unknown;
    auth?: boolean;
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  const { method = 'GET', body, auth = false, headers = {} } = options;

  const finalHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...headers,
  };

  if (auth) {
    const token = await getToken();
    if (token) finalHeaders['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: finalHeaders,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const rawMsg = (data as { detail?: string })?.detail || `HTTP ${res.status}`;
    // z.ai returns some error messages in Chinese — translate to English
    throw new Error(translateError(rawMsg));
  }

  return data as T;
}

/**
 * Translate Chinese error messages from z.ai to English.
 * z.ai's backend returns rate-limit and some validation errors in Chinese.
 */
function translateError(msg: string): string {
  const translations: Array<[RegExp, string]> = [
    [/此邮箱的请求过于频繁.*?重试。/i, 'Too many requests for this email. Please wait 60 seconds and try again.'],
    [/请求过于频繁/i, 'Too many requests. Please wait a minute and try again.'],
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

// ─── Auth API (R1 research) ─────────────────────────────────────────────

export const api = {
  /** GET /api/config — public, no auth. Boot config. */
  getConfig: () => request<AppConfig>('/api/config'),

  /** GET /api/v1/auths/ — returns guest session if no Bearer, or real user if Bearer. */
  getSession: () => request<SessionUser>('/api/v1/auths/', { auth: true }),

  /** POST /api/v1/auths/signin — email + password + optional captcha. */
  signin: (body: SigninRequest) =>
    request<SessionUser>('/api/v1/auths/signin', { method: 'POST', body }),

  /** POST /api/v1/auths/signup — name + email + password + captcha.
   *  Per R1: z.ai expects {name, email, password, profile_image_url, sso_redirect, captcha_verify_param}.
   *  On success: returns {token, ...} — auto-creates a session (no separate signin needed).
   */
  signup: (body: SignupRequest) =>
    request<SessionUser>('/api/v1/auths/signup', {
      method: 'POST',
      body: {
        name: body.name,
        email: body.email,
        password: body.password,
        profile_image_url: '/user.png',
        sso_redirect: '/',
        captcha_verify_param: body.captcha_verify_param,
      },
    }),

  /** GET /api/v1/auths/signout — clears the session. */
  signout: () => request<{ status: boolean }>('/api/v1/auths/signout', { auth: true }),

  /** GET /api/oauth/{provider}/login — returns the OAuth redirect URL. */
  getOAuthUrl: (provider: 'google' | 'github' | 'maas') =>
    `${BASE_URL}/oauth/${provider}/login`,

  /** Store the token after login/signup/OAuth. */
  storeToken: setToken,
  getToken,
};

// ─── SSO (OAuth) — per R1 + R-Dev1 research ─────────────────────────────
//
// z.ai OAuth Flow B (verified live in R1):
//   1. App opens https://chat.z.ai/oauth/{provider}/login?redirect_uri=zcode://oauth-callback
//   2. z.ai redirects to Google/GitHub/MaaS
//   3. User authenticates at the provider
//   4. Provider redirects back to z.ai's /oauth/{provider}/callback
//   5. z.ai mints a session JWT and redirects to zcode://oauth-callback#token=<jwt>
//
// The `zcode://` scheme is in z.ai's server-side redirect_uri whitelist
// (R1 §13.2 — confirmed via bundle grep + live probe).
// In a dev build (not Expo Go), the custom scheme is registered at prebuild
// time so the OS opens our app when zcode:// is hit.

const OAUTH_REDIRECT_URI = 'zcode://oauth-callback';

export const oauth = {
  /**
   * Open the z.ai OAuth flow for the given provider.
   * Uses expo-web-browser's openAuthSessionAsync with the zcode:// scheme.
   * Returns the session token from the redirect URL hash (#token=<jwt>),
   * or null if the user cancelled / it failed.
   */
  signInWithProvider: async (
    provider: 'google' | 'github' | 'maas',
  ): Promise<string | null> => {
    const WebBrowser = await import('expo-web-browser');
    WebBrowser.maybeCompleteAuthSession();

    // Build the z.ai OAuth login URL with our redirect_uri
    const loginUrl = `${BASE_URL}/oauth/${provider}/login?redirect_uri=${encodeURIComponent(OAUTH_REDIRECT_URI)}`;

    // openAuthSessionAsync waits for the redirect to our scheme
    const result = await WebBrowser.openAuthSessionAsync(
      loginUrl,
      OAUTH_REDIRECT_URI,
    );

    if (result.type !== 'success') return null;

    // z.ai redirects with #token=<jwt> in the URL hash
    const url = result.url;
    const hashMatch = url.match(/[#&]token=([^&]+)/);
    if (hashMatch) return decodeURIComponent(hashMatch[1]);

    // Some flows use ?token= in the query string
    const queryMatch = url.match(/[?&]token=([^&]+)/);
    if (queryMatch) return decodeURIComponent(queryMatch[1]);

    return null;
  },
};
