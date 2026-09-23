/**
 * lib/accounts.ts — multi-account registry (round 39-2).
 *
 * WHY
 * ---
 * Auth in this app is purely a Bearer JWT read fresh from storage on EVERY
 * request (lib/api.ts request() → getToken()), and all chat data is
 * server-side per account. "Switching account" is therefore just a rewrite of
 * the ACTIVE 'token' / 'auth_method' storage keys plus a session-context
 * state swap — no re-login needed as long as each account's long-lived JWT is
 * kept on the device.
 *
 * STORAGE SCHEMA (SecureStore on native / localStorage on web — mirrors the
 * lib/api.ts:43-71 pattern, including the SSR-safe lazy proxy):
 *   'accounts_index'        → JSON array of AccountProfile (NO tokens inside —
 *                             the index blob stays out of the token chain)
 *   'account_token_<userId>'→ that account's long-lived JWT
 *
 * The ACTIVE credentials remain the existing 'token' / 'auth_method' keys
 * owned by lib/api.ts — they are NOT renamed or moved, so every existing
 * reader (request(), captcha-session, fingerprint, …) stays untouched.
 *
 * RULES
 * -----
 *   - Guest sessions are NEVER registered (authMethod 'guest' is rejected on
 *     save and filtered when reading).
 *   - saveAccount() is an idempotent upsert: it skips all writes when the
 *     stored profile AND token already match (refresh() runs often — this
 *     keeps drawer-present refreshes write-free).
 *   - A successful save/validation clears the entry's staleAt flag; a failed
 *     validation marks it (markAccountStale) WITHOUT deleting the entry, so
 *     the profile survives and the UI can offer re-login.
 */

import { Platform } from 'react-native';
import { SecureStore } from './secure-store-weak';
import type { AuthMethod } from './api';

export interface AccountProfile {
  /** Stable account id — SessionUser.id (guests excluded). */
  userId: string;
  email: string;
  name: string;
  /** profile_image_url as-is (may be the relative "/user.png"). */
  avatar: string;
  /** Always 'email' — API-key mode was REMOVED; legacy 'api_key' index
   * entries are dropped on read by sanitizeIndex. Guests never enter. */
  authMethod: AuthMethod;
  addedAt: string;
  lastUsedAt: string;
  /** Set when the stored token failed server validation — the entry (and its
   * profile) is kept so the UI can show "Re-login required" and re-auth. */
  staleAt?: string;
}

const INDEX_KEY = 'accounts_index';

function tokenKeyFor(userId: string): string {
  return `account_token_${userId}`;
}

// ─── Raw storage (same shape as lib/api.ts getToken/setToken) ───────────

async function readRaw(key: string): Promise<string | null> {
  if (Platform.OS === 'web') return localStorage.getItem(key);
  return SecureStore.getItemAsync(key).catch(() => null);
}

async function writeRaw(key: string, value: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    return;
  }
  if (value) {
    await SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED });
  } else {
    await SecureStore.deleteItemAsync(key).catch(() => {});
  }
}

// ─── Index parsing (defensive — storage may hold anything) ──────────────

function sanitizeIndex(raw: unknown): AccountProfile[] {
  if (!Array.isArray(raw)) return [];
  const out: AccountProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<AccountProfile>;
    // Raw auth method — the index may still hold legacy 'api_key' entries
    // from before the mode was removed, so read it loosely.
    const rawMethod = (p as { authMethod?: string }).authMethod;
    if (typeof p.userId !== 'string' || !p.userId) continue;
    if (rawMethod === 'guest') continue; // safety: guests never persist
    if (rawMethod === 'api_key') continue; // API-key mode REMOVED — drop legacy entries
    const nowIso = new Date().toISOString();
    out.push({
      userId: p.userId,
      email: typeof p.email === 'string' ? p.email : '',
      name: typeof p.name === 'string' && p.name ? p.name : 'Account',
      avatar: typeof p.avatar === 'string' ? p.avatar : '',
      authMethod: 'email',
      addedAt: typeof p.addedAt === 'string' ? p.addedAt : nowIso,
      lastUsedAt: typeof p.lastUsedAt === 'string' ? p.lastUsedAt : p.addedAt ?? nowIso,
      ...(typeof p.staleAt === 'string' ? { staleAt: p.staleAt } : {}),
    });
  }
  return out;
}

// ─── API ────────────────────────────────────────────────────────────────

/** Every registered account (guests never appear), unsorted. */
export async function listAccounts(): Promise<AccountProfile[]> {
  try {
    const raw = await readRaw(INDEX_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return sanitizeIndex(parsed);
  } catch {
    return [];
  }
}

export async function getAccount(userId: string): Promise<AccountProfile | null> {
  const all = await listAccounts();
  return all.find((a) => a.userId === userId) ?? null;
}

/**
 * Upsert an account profile + store its token under 'account_token_<userId>'.
 * Guests are rejected. Write-free when nothing changed (idempotent — safe to
 * call from refresh()/boot() on every successful session validation).
 * A successful upsert clears any staleAt flag (the token is known-good).
 */
export async function saveAccount(
  profile: { userId: string; email: string; name: string; avatar: string; authMethod: AuthMethod },
  token: string,
): Promise<void> {
  if (profile.authMethod === 'guest') return; // never index guest JWTs
  if (!profile.userId || !token) return;

  const all = await listAccounts();
  const idx = all.findIndex((a) => a.userId === profile.userId);
  const nowIso = new Date().toISOString();

  if (idx >= 0) {
    const prev = all[idx];
    const nextProfile: AccountProfile = {
      ...prev,
      email: profile.email || prev.email,
      name: profile.name || prev.name,
      avatar: profile.avatar || prev.avatar,
      authMethod: profile.authMethod,
      staleAt: undefined, // known-good token — no longer stale
    };
    const prevToken = await readRaw(tokenKeyFor(profile.userId));
    if (
      prevToken === token &&
      prev.email === nextProfile.email &&
      prev.name === nextProfile.name &&
      prev.avatar === nextProfile.avatar &&
      prev.authMethod === nextProfile.authMethod &&
      prev.staleAt === undefined
    ) {
      return; // byte-identical state — skip both writes
    }
    all[idx] = nextProfile;
  } else {
    all.push({
      userId: profile.userId,
      email: profile.email,
      name: profile.name || 'Account',
      avatar: profile.avatar,
      authMethod: profile.authMethod,
      addedAt: nowIso,
      lastUsedAt: nowIso,
    });
  }

  await writeRaw(INDEX_KEY, JSON.stringify(all));
  await writeRaw(tokenKeyFor(profile.userId), token);
}

/** Remove an account: drop its index entry AND delete its token key. */
export async function removeAccount(userId: string): Promise<void> {
  const all = await listAccounts();
  const next = all.filter((a) => a.userId !== userId);
  await writeRaw(INDEX_KEY, next.length ? JSON.stringify(next) : null);
  await writeRaw(tokenKeyFor(userId), null);
}

/** The stored JWT for an account, or null. */
export async function getAccountToken(userId: string): Promise<string | null> {
  return readRaw(tokenKeyFor(userId));
}

/** Bump lastUsedAt (switch/login time) — no-op when absent. */
export async function touchLastUsed(userId: string): Promise<void> {
  const all = await listAccounts();
  const idx = all.findIndex((a) => a.userId === userId);
  if (idx < 0) return;
  if (all[idx].staleAt) {
    // Stale entries keep their lastUsedAt frozen at the failure point —
    // touching them would pretend a dead token was recently usable.
    return;
  }
  all[idx] = { ...all[idx], lastUsedAt: new Date().toISOString() };
  await writeRaw(INDEX_KEY, JSON.stringify(all));
}

/** Flag an account as needing re-login (keep the entry + profile). */
export async function markAccountStale(userId: string): Promise<void> {
  const all = await listAccounts();
  const idx = all.findIndex((a) => a.userId === userId);
  if (idx < 0) return;
  if (all[idx].staleAt) return; // already marked
  all[idx] = { ...all[idx], staleAt: new Date().toISOString() };
  await writeRaw(INDEX_KEY, JSON.stringify(all));
}
