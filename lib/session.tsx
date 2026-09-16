/**
 * Session provider — manages auth state + token persistence.
 * On boot: check for stored token → validate via GET /api/v1/auths/.
 * If valid: isAuthenticated = true.
 * If not: try guest session (GET /api/v1/auths/ without Bearer).
 *
 * Per R1 research: guest tokens are ES256 JWTs with no expiry.
 * Real user tokens are stored in expo-secure-store.
 */

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { api, type SessionUser } from './api';

type SessionContextValue = {
  user: SessionUser | null;
  token: string | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isGuest: boolean;
  signInWithToken: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const boot = async () => {
    try {
      // Check for a stored token first
      const storedToken = await api.getToken();
      if (storedToken) {
        // Validate the stored token
        const session = await api.getSession();
        if (session && session.token) {
          setUser(session);
          setToken(session.token);
          return;
        }
      }
      // No valid stored token — try guest session
      const guest = await api.getSession();
      if (guest && guest.token) {
        await api.storeToken(guest.token);
        setUser(guest);
        setToken(guest.token);
      }
    } catch (err) {
      console.error('[session] boot failed:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    boot();
  }, []);

  const signInWithToken = async (newToken: string) => {
    await api.storeToken(newToken);
    const session = await api.getSession();
    setUser(session);
    setToken(session.token);
  };

  const signOut = async () => {
    try {
      await api.signout();
    } catch {
      // ignore — token may already be invalid
    }
    await api.storeToken(null);
    // Re-boot to get a fresh guest session
    setUser(null);
    setToken(null);
    setIsLoading(true);
    await boot();
  };

  const refresh = async () => {
    const session = await api.getSession();
    setUser(session);
    setToken(session.token);
  };

  const value: SessionContextValue = {
    user,
    token,
    isLoading,
    isAuthenticated: !!user && user.role !== 'guest',
    isGuest: !!user && user.role === 'guest',
    signInWithToken,
    signOut,
    refresh,
  };

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
