/**
 * Session provider — manages auth state + token persistence.
 * Comprehensive debug logging for every step.
 *
 * Round 39-2 (multi-account):
 *   - `switchAccount(userId)` swaps the ACTIVE 'token'/'auth_method' storage
 *     keys to a registered account's saved JWT (no server signout — the other
 *     account's server session stays alive so switching back is free), then
 *     re-validates via GET /api/v1/auths/ and swaps the context state.
 *   - `sessionEpoch` increments on every login/logout/account-switch so
 *     per-account UI state (chat transcript, drafts, …) can reset itself.
 *   - Every successful non-guest session resolution (boot/refresh/signIn*)
 *     registers the account in lib/accounts.ts; failed validations mark it
 *     stale instead of deleting it (profile survives for re-login).
 */

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { Platform } from 'react-native';
import { api, type SessionUser, type AuthMethod } from './api';
import {
  saveAccount,
  getAccount,
  getAccountToken,
  touchLastUsed,
  markAccountStale,
} from './accounts';
import { clearJar } from './cookie-jar';
import { invalidateCaptchaTokenCache } from './captcha-session';
import { extractUserIdFromToken } from './signature';

function log(...args: unknown[]) {
  console.log('[session]', ...args);
}

type SessionContextValue = {
  user: SessionUser | null;
  token: string | null;
  apiKey: string | null;
  authMethod: AuthMethod | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isGuest: boolean;
  isApiKey: boolean;
  /** Bumped on every login/logout/account-switch — per-account UI state
   * (chat messages, drafts, model prefs shown per account) resets on change. */
  sessionEpoch: number;
  signInWithToken: (token: string, method?: AuthMethod) => Promise<void>;
  signInWithApiKey: (apiKey: string) => Promise<boolean>;
  /** Switch the ACTIVE session to a registered account (lib/accounts.ts).
   * Resolves with the new SessionUser, or null when validation failed (the
   * previous credentials are restored; the target is marked stale). */
  switchAccount: (userId: string) => Promise<SessionUser | null>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

/** Synthetic SessionUser for API-key mode (boot/signInWithApiKey/switchAccount). */
function makeApiKeyUser(key: string): SessionUser {
  return {
    id: 'api_key_user', email: '', name: 'API Key User',
    role: 'user', profile_image_url: '/user.png', idp: 'api_key',
    phone_num: null, token: key, token_type: 'Bearer', expires_at: null,
    permissions: {
      workspace: { models: true, knowledge: true, prompts: true, tools: true },
      sharing: { public_models: false, public_knowledge: false, public_prompts: false, public_tools: false },
      chat: { temporary: false, temporary_enforced: false },
      features: { direct_tool_servers: true, web_search: true, image_generation: true, code_interpreter: true },
    },
  };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [authMethod, setAuthMethodState] = useState<AuthMethod | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionEpoch, setSessionEpoch] = useState(0);

  const bumpEpoch = () => setSessionEpoch((e) => e + 1);

  /**
   * 39-2: register a validated session in the accounts index (idempotent —
   * lib/accounts.ts skips writes when nothing changed). Guests are excluded;
   * failures are logged and swallowed (index bookkeeping must never break
   * the session flow).
   */
  const captureAccount = async (session: SessionUser, method: AuthMethod) => {
    try {
      if (method === 'guest' || session.role === 'guest') return;
      await saveAccount(
        {
          userId: session.id,
          email: session.email,
          name: session.name,
          avatar: session.profile_image_url,
          authMethod: method,
        },
        session.token,
      );
    } catch (err) {
      log('captureAccount() failed (non-fatal):', err instanceof Error ? err.message : String(err));
    }
  };

  const boot = async () => {
    log('boot() START');

    try {
      // Step 1: Check stored auth method
      const storedMethod = await api.getAuthMethod();
      log('storedMethod:', storedMethod);

      // Step 2: Get stored token
      const storedToken = await api.getToken();
      log('storedToken:', storedToken ? `${storedToken.substring(0, 30)}... (len=${storedToken.length})` : 'null');

      if (storedMethod === 'api_key' && storedToken) {
        log('API key mode — skipping server validation');
        setApiKey(storedToken);
        setToken(storedToken);
        setAuthMethodState('api_key');
        setUser(makeApiKeyUser(storedToken));
        log('boot() DONE — API key user');
        return;
      }

      // Step 3: If we have a stored token, validate it
      if (storedToken) {
        log('Validating stored token via GET /api/v1/auths/ ...');
        try {
          const session = await api.getSession();
          log('getSession() response:', session ? `role=${session.role} name=${session.name} token=${session.token?.substring(0, 20)}...` : 'null');

          if (session && session.token) {
            setUser(session);
            setToken(session.token);
            const method = session.role === 'guest' ? 'guest' : 'email';
            setAuthMethodState(method);
            // 39-2: keep the accounts index in sync (upsert is write-free
            // when unchanged; guests are never registered).
            await captureAccount(session, method);
            log(`boot() DONE — authenticated as ${method} (role=${session.role})`);
            return;
          } else {
            log('getSession() returned no token — falling through');
          }
        } catch (err) {
          log('getSession() FAILED:', err instanceof Error ? err.message : String(err));
          // 39-2: the stored token is dead — mark its accounts-index entry
          // stale (profile is kept for "Re-login required"), then clear.
          const failedUserId = extractUserIdFromToken(storedToken);
          if (failedUserId) {
            await markAccountStale(failedUserId).catch(() => {});
          }
          log('Clearing stored token + auth_method...');
          await api.storeToken(null);
          await api.storeAuthMethod(null);
        }
      } else {
        log('No stored token — skipping validation');
      }

      // Step 4: Fall back to guest session
      log('Falling back to guest session...');
      try {
        const guest = await api.getSession();
        log('Guest session:', guest ? `role=${guest.role} token=${guest.token?.substring(0, 20)}...` : 'null');

        if (guest && guest.token) {
          await api.storeToken(guest.token);
          await api.storeAuthMethod('guest');
          setUser(guest);
          setToken(guest.token);
          setAuthMethodState('guest');
          log('boot() DONE — guest session');
        } else {
          log('boot() DONE — no session (guest failed)');
        }
      } catch (err) {
        log('Guest session FAILED:', err instanceof Error ? err.message : String(err));
        log('boot() DONE — no session (network error?)');
      }
    } catch (err) {
      log('boot() ERROR:', err instanceof Error ? err.message : String(err));
    } finally {
      // 39-2: every boot resolves the session state (initial load, post-
      // signout re-boot, expired-token recovery) — per-account UI state
      // must reset. Exactly one bump per boot() call.
      bumpEpoch();
      log('Setting isLoading = false');
      setIsLoading(false);
    }
  };

  useEffect(() => {
    log('SessionProvider mounted — calling boot()');
    boot();
  }, []);

  const signInWithToken = async (newToken: string, method: AuthMethod = 'email') => {
    log('signInWithToken() — method:', method, 'token len:', newToken.length);
    await api.storeToken(newToken);
    await api.storeAuthMethod(method);
    log('Token + method stored, calling getSession()...');
    const session = await api.getSession();
    log('getSession() response:', session ? `role=${session.role}` : 'null');
    setUser(session);
    setToken(session.token);
    setAuthMethodState(method);
    // 39-2: register non-guest logins in the accounts index.
    await captureAccount(session, method);
    if (method !== 'guest') {
      await touchLastUsed(session.id).catch(() => {});
    }
    bumpEpoch();
    log('signInWithToken() DONE');
  };

  const signInWithApiKey = async (key: string): Promise<boolean> => {
    log('signInWithApiKey()');
    const valid = await api.verifyApiKey(key);
    if (!valid) { log('API key invalid'); return false; }
    await api.storeToken(key);
    await api.storeAuthMethod('api_key');
    setApiKey(key);
    setToken(key);
    setAuthMethodState('api_key');
    setUser(makeApiKeyUser(key));
    // 39-2: register the API-key account (synthetic 'api_key_user' slot —
    // upserting a different key replaces the stored one).
    await captureAccount(makeApiKeyUser(key), 'api_key');
    await touchLastUsed('api_key_user').catch(() => {});
    bumpEpoch();
    log('signInWithApiKey() DONE');
    return true;
  };

  /**
   * 39-2: switch the ACTIVE session to a registered account without any
   * login interaction. Sequence (email accounts):
   *   1. load the account profile + saved JWT from lib/accounts
   *   2. save the current ACTIVE credentials (restore-on-failure)
   *   3. overwrite 'token' / 'auth_method' with the target account's
   *   4. clearJar() + invalidateCaptchaTokenCache() — the previous account's
   *      session cookies and cached captcha JWT must not leak
   *   5. GET /api/v1/auths/ validates the new credentials server-side
   *   6. swap context state + bump sessionEpoch
   * NO server signout is called — the previous account's server session
   * stays alive so switching back needs no re-login. On validation failure
   * the target is marked stale and the previous credentials are restored.
   */
  const switchAccount = async (targetUserId: string): Promise<SessionUser | null> => {
    log('switchAccount() — target:', targetUserId);

    const account = await getAccount(targetUserId);
    if (!account) {
      log('switchAccount() — account not found in index');
      throw new Error('Account not found on this device.');
    }

    // Already active — nothing to do (idempotent for double-taps).
    if (user && user.id === targetUserId && token) {
      log('switchAccount() — target already active');
      return user;
    }

    // Remember the ACTIVE credentials so a failed switch can restore them.
    const prevToken = await api.getToken();
    const prevMethod = await api.getAuthMethod();

    // ── API-key accounts: stateless (no server session) — direct swap. ──
    if (account.authMethod === 'api_key') {
      const storedKey = await getAccountToken(targetUserId);
      if (!storedKey) {
        log('switchAccount() — API key missing for account');
        await markAccountStale(targetUserId).catch(() => {});
        throw new Error('Saved API key is missing — re-add the account.');
      }
      await api.storeToken(storedKey);
      await api.storeAuthMethod('api_key');
      clearJar();
      invalidateCaptchaTokenCache();
      await touchLastUsed(targetUserId).catch(() => {});
      const synthetic = makeApiKeyUser(storedKey);
      setApiKey(storedKey);
      setToken(storedKey);
      setAuthMethodState('api_key');
      setUser(synthetic);
      bumpEpoch();
      log('switchAccount() DONE — api_key account');
      return synthetic;
    }

    // ── Email accounts: swap keys, then validate server-side. ──
    const storedToken = await getAccountToken(targetUserId);
    if (!storedToken) {
      log('switchAccount() — no stored token for account');
      await markAccountStale(targetUserId).catch(() => {});
      throw new Error('Saved sign-in is missing — re-login required.');
    }

    // Overwrite the ACTIVE storage keys ('token' / 'auth_method') — every
    // existing reader picks the new account up automatically.
    await api.storeToken(storedToken);
    await api.storeAuthMethod(account.authMethod);
    clearJar();                    // drop previous account's session/WAF cookies
    invalidateCaptchaTokenCache(); // captcha WebViews must inject the NEW JWT

    try {
      const session = await api.getSession();
      if (!session || !session.token || session.role === 'guest') {
        throw new Error('This account needs to sign in again.');
      }
      await touchLastUsed(targetUserId).catch(() => {});
      setUser(session);
      setToken(session.token);
      setAuthMethodState(account.authMethod);
      setApiKey(null);
      // Persist any rotated token + clear the stale flag (no-op when fresh).
      await captureAccount(session, account.authMethod);
      bumpEpoch();
      log('switchAccount() DONE — now:', session.name);
      return session;
    } catch (err) {
      log('switchAccount() FAILED:', err instanceof Error ? err.message : String(err));
      // Mark the target stale (entry kept for re-login) and restore the
      // previous ACTIVE credentials so the app stays on its working session.
      await markAccountStale(targetUserId).catch(() => {});
      if (prevToken) {
        await api.storeToken(prevToken);
        await api.storeAuthMethod(prevMethod);
      } else {
        await api.storeToken(null);
        await api.storeAuthMethod(null);
      }
      invalidateCaptchaTokenCache(); // lazily re-resolves to the restored token
      throw err;
    }
  };

  const signOut = async () => {
    log('signOut()');
    if (authMethod !== 'api_key') {
      try { await api.signout(); } catch { log('signout() API call failed (ignored)'); }
    }
    // 39-2: the server session was just destroyed — the accounts-index entry
    // for this account now holds a dead token. Mark it stale (entry kept) so
    // the Accounts pane shows "Re-login required" instead of failing later.
    if (user && user.role !== 'guest') {
      await markAccountStale(user.id).catch(() => {});
    }
    await api.storeToken(null);
    await api.storeAuthMethod(null);
    setUser(null);
    setToken(null);
    setApiKey(null);
    setAuthMethodState(null);
    log('signOut() — cleared, re-booting...');
    setIsLoading(true);
    await boot();
  };

  const refresh = async () => {
    log('refresh() START');
    try {
      if (authMethod === 'api_key') {
        log('refresh() — API key mode, skipping');
        return;
      }
      log('refresh() — calling getSession()...');
      const session = await api.getSession();
      log('refresh() — getSession() response:', session ? `role=${session.role} token=${session.token?.substring(0, 20)}...` : 'null');
      if (session && session.token) {
        setUser(session);
        setToken(session.token);
        const method = session.role === 'guest' ? 'guest' : 'email';
        setAuthMethodState(method);
        // 39-2: this is where the AuthBottomSheet flow (login/signup →
        // onClose → refresh) lands — capture the freshly-validated account
        // into the index. Idempotent; no-op for guests and unchanged state.
        await captureAccount(session, method);
        log('refresh() DONE — session updated');
      } else {
        log('refresh() — no session in response, re-booting...');
        await boot();
      }
    } catch (err) {
      log('refresh() FAILED:', err instanceof Error ? err.message : String(err));
      log('refresh() — re-booting...');
      await boot();
    }
  };

  const value: SessionContextValue = {
    user, token, apiKey, authMethod,
    isLoading,
    isAuthenticated: !!user && user.role !== 'guest',
    isGuest: !!user && user.role === 'guest',
    isApiKey: authMethod === 'api_key',
    sessionEpoch,
    signInWithToken,
    signInWithApiKey,
    switchAccount,
    signOut,
    refresh,
  };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
