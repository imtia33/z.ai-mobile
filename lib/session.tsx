/**
 * Session provider — manages auth state + token persistence.
 * Supports 3 auth methods:
 * 1. Guest (no login, temporary chats)
 * 2. API key (z.ai developer key, persistent, no captcha)
 * 3. Email/password (requires captcha)
 */

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { api, type SessionUser, type AuthMethod } from './api';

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
    try {
      const storedMethod = await api.getAuthMethod();

      if (storedMethod === 'api_key') {
        const storedKey = await api.getToken();
        if (storedKey) {
          setApiKey(storedKey);
          setToken(storedKey);
          setAuthMethodState('api_key');
          setUser({
            id: 'api_key_user', email: '', name: 'API Key User',
            role: 'user', profile_image_url: '/user.png', idp: 'api_key',
            phone_num: null, token: storedKey, token_type: 'Bearer', expires_at: null,
            permissions: {
              workspace: { models: true, knowledge: true, prompts: true, tools: true },
              sharing: { public_models: false, public_knowledge: false, public_prompts: false, public_tools: false },
              chat: { temporary: false, temporary_enforced: false },
              features: { direct_tool_servers: true, web_search: true, image_generation: true, code_interpreter: true },
            },
          });
          return;
        }
      }

      // Email mode — validate the stored token via chat.z.ai
      const storedToken = await api.getToken();
      if (storedToken) {
        try {
          const session = await api.getSession();
          if (session && session.token) {
            setUser(session);
            setToken(session.token);
            setAuthMethodState(session.role === 'guest' ? 'guest' : 'email');
            return;
          }
        } catch (err) {
          // Token is invalid/expired — clear it and fall through to guest
          console.log('[session] stored token invalid, falling back to guest:', err instanceof Error ? err.message : err);
          await api.storeToken(null);
          await api.storeAuthMethod(null);
        }
      }

      // Fall back to guest session (with timeout — won't hang)
      try {
        const guest = await api.getSession();
        if (guest && guest.token) {
          await api.storeToken(guest.token);
          await api.storeAuthMethod('guest');
          setUser(guest);
          setToken(guest.token);
          setAuthMethodState('guest');
        }
      } catch (err) {
        // Even guest failed — show error state, don't hang forever
        console.error('[session] guest session failed:', err);
      }
    } catch (err) {
      console.error('[session] boot failed:', err);
    } finally {
      // ALWAYS set isLoading to false — never hang
      setIsLoading(false);
    }
  };

  useEffect(() => { boot(); }, []);

  const signInWithToken = async (newToken: string, method: AuthMethod = 'email') => {
    await api.storeToken(newToken);
    await api.storeAuthMethod(method);
    const session = await api.getSession();
    setUser(session);
    setToken(session.token);
    setAuthMethodState(method);
  };

  const signInWithApiKey = async (key: string): Promise<boolean> => {
    const valid = await api.verifyApiKey(key);
    if (!valid) return false;
    await api.storeToken(key);
    await api.storeAuthMethod('api_key');
    setApiKey(key);
    setToken(key);
    setAuthMethodState('api_key');
    setUser({
      id: 'api_key_user',
      email: '',
      name: 'API Key User',
      role: 'user',
      profile_image_url: '/user.png',
      idp: 'api_key',
      phone_num: null,
      token: key,
      token_type: 'Bearer',
      expires_at: null,
      permissions: {
        workspace: { models: true, knowledge: true, prompts: true, tools: true },
        sharing: { public_models: false, public_knowledge: false, public_prompts: false, public_tools: false },
        chat: { temporary: false, temporary_enforced: false },
        features: { direct_tool_servers: true, web_search: true, image_generation: true, code_interpreter: true },
      },
    });
    return true;
  };

  const signOut = async () => {
    if (authMethod !== 'api_key') {
      try { await api.signout(); } catch {}
    }
    await api.storeToken(null);
    await api.storeAuthMethod(null);
    setUser(null);
    setToken(null);
    setApiKey(null);
    setAuthMethodState(null);
    setIsLoading(true);
    await boot();
  };

  const refresh = async () => {
    try {
      if (authMethod === 'api_key') return;
      const session = await api.getSession();
      if (session && session.token) {
        setUser(session);
        setToken(session.token);
        setAuthMethodState(session.role === 'guest' ? 'guest' : 'email');
      }
    } catch (err) {
      // If refresh fails (token invalid), fall back to re-boot
      console.error('[session] refresh failed, re-booting:', err);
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
