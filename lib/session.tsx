/**
 * Session provider — manages auth state + token persistence.
 * Comprehensive debug logging for every step.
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

function log(msg: string, data?: unknown) {
  console.log(`[session] ${msg}`, data !== undefined ? data : '');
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
  signInWithToken: (token: string, method?: AuthMethod) => Promise<void>;
  signInWithApiKey: (apiKey: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [authMethod, setAuthMethodState] = useState<AuthMethod | null>(null);
  const [isLoading, setIsLoading] = useState(true);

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
        setUser({
          id: 'api_key_user', email: '', name: 'API Key User',
          role: 'user', profile_image_url: '/user.png', idp: 'api_key',
          phone_num: null, token: storedToken, token_type: 'Bearer', expires_at: null,
          permissions: {
            workspace: { models: true, knowledge: true, prompts: true, tools: true },
            sharing: { public_models: false, public_knowledge: false, public_prompts: false, public_tools: false },
            chat: { temporary: false, temporary_enforced: false },
            features: { direct_tool_servers: true, web_search: true, image_generation: true, code_interpreter: true },
          },
        });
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
            log(`boot() DONE — authenticated as ${method} (role=${session.role})`);
            return;
          } else {
            log('getSession() returned no token — falling through');
          }
        } catch (err) {
          log('getSession() FAILED:', err instanceof Error ? err.message : String(err));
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
    setUser({
      id: 'api_key_user', email: '', name: 'API Key User',
      role: 'user', profile_image_url: '/user.png', idp: 'api_key',
      phone_num: null, token: key, token_type: 'Bearer', expires_at: null,
      permissions: {
        workspace: { models: true, knowledge: true, prompts: true, tools: true },
        sharing: { public_models: false, public_knowledge: false, public_prompts: false, public_tools: false },
        chat: { temporary: false, temporary_enforced: false },
        features: { direct_tool_servers: true, web_search: true, image_generation: true, code_interpreter: true },
      },
    });
    log('signInWithApiKey() DONE');
    return true;
  };

  const signOut = async () => {
    log('signOut()');
    if (authMethod !== 'api_key') {
      try { await api.signout(); } catch { log('signout() API call failed (ignored)'); }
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
        setAuthMethodState(session.role === 'guest' ? 'guest' : 'email');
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
    signInWithToken,
    signInWithApiKey,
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
