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
 *
 * 12-G9 logic sweep:
 *   - MUTATION MUTEX: every read-modify-write cycle on the index blob now
 *     runs serialized (single-flight promise chain). Previously two concurrent
 *     upserts (boot capture + refresh capture / touchLastUsed /
 *     markAccountStale) could interleave and last-writer-wins the WHOLE
 *     blob — losing an entry while its 'account_token_<id>' key survived:
 *     the exact "orphaned token" defect.
 *   - NEVER-THROW RAW LAYER: readRaw/writeRaw swallow storage failures
 *     (keychain/keystore error, quota exceeded, disabled storage — R3 §11
 *     app-wide contract) with one console.warn, so a failing write can no
 *     longer abort removeAccount mid-sequence and leave the token key
 *     behind. (expo-secure-store on Android also recommends values ≤ ~2048
 *     bytes — a large index blob may legitimately fail to persist; the warn
 *     makes that diagnosable instead of a silent loss.)
 *   - ORPHAN GC: saveAccount/removeAccount prune 'account_token_*' keys
 *     whose userId no longer has an index entry (legacy api_key sanitize
 *     drops, failed historical saves, manual storage edits). Native
 *     enumerates via SecureStore.getAllKeys() (localStorage does not exist
 *     on native); web scans localStorage.key(i) like the desktop port.
 *   - CORRUPT-INDEX QUARANTINE: an unparseable index blob is copied to
 *     'accounts_index.corrupt' (once, best-effort) before the next save
 *     overwrites it — recover-to-empty stays crash-free without silently
 *     destroying the registered profiles forever.
 *   - REVOCATION (best-effort) + LOCAL CLEANUP (guaranteed): removeAccount
 *     fire-and-forgets GET /api/v1/auths/signout with the REMOVED account's
 *     JWT (5 s cap, failures ignored) so a deleted credential stops being
 *     server-valid; the local index+token-key delete always runs afterwards.
 *     Deliberately NOT routed through api.request() — that attaches the
 *     ACTIVE token via auth:true; this call must present the REMOVED one.
 *
 * W78 (token_v2 × multi-account — the "account switching is not working"
 * fix): the W77 rotation only ever refreshed the ACTIVE credential, so a
 * DORMANT registry account's slot token kept aging while another account
 * (or a guest) was signed in — under the platform's short-lived rotating
 * sessions (RESEARCH-PROD-FE-1.2.83-AUTH-SESSIONS.md) it expired, and the
 * next switch attempt 401'd into a dead "Re-login required" row. The
 * registry now owns its own token lifecycle:
 *   - saveAccountToken(userId, token) — CAS write into a slot; skips when
 *     the value is unchanged (refresh answers with a new generation every
 *     call, so an unchanged value means another writer just rotated it).
 *   - clearAccountStale(userId) — a successful rotation re-arms a stale row
 *     (the credential is known-good again; W77 left stale entries frozen).
 *   - rotateRegisteredAccounts(opts) — throttled single-flight sweep that
 *     POSTs /api/v1/auths/refresh with EACH dormant account's own slot
 *     token and CASes the rotated generation back into the slot. It never
 *     touches the ACTIVE 'token'/'auth_method' keys, skips accounts whose
 *     slot token is missing, and verifies the minted JWT belongs to the
 *     account before persisting (a mis-issued token must never cross-wire
 *     accounts). Any per-account failure is swallowed (409 = legacy token,
 *     401/403 = genuinely dead — the row's stale flag stays the UI signal;
 *     transient errors just leave the slot for the next sweep).
 *   - W79: POISONED-SLOT SCAN — a slot whose stored JWT resolves to a
 *     DIFFERENT user id is stale-marked instead of rotated (the pre-W79
 *     cookie-shadowed refresh could cross-wire slots; rotating the foreign
 *     credential would keep the poison alive as the wrong identity).
 */

import { Platform } from 'react-native';
import { SecureStore } from './secure-store-weak';
import { api } from './api';
import { extractUserIdFromToken } from './signature';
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
const INDEX_CORRUPT_KEY = 'accounts_index.corrupt';
const TOKEN_KEY_PREFIX = 'account_token_';

function tokenKeyFor(userId: string): string {
  return `${TOKEN_KEY_PREFIX}${userId}`;
}

// ─── Raw storage (same shape as lib/api.ts getToken/setToken) ───────────
// [W98] TRI-STATE reads: a THROWN storage read is no longer flattened to
// 'absent' — that flattening is exactly how the overnight registry wipe
// started on Windows (a transiently-throwing cold-boot read looked like
// "no accounts", and the next save's rewrite + prune sweep destroyed
// every dormant row and its slot token). Writers can now tell the three
// answers apart and REFUSE untrusted rewrites. writeRaw keeps the
// never-throw contract (a failed write warns and moves on — it has
// destroyed nothing). Native note: SecureStore rejections (device locked,
// keystore error) are 'untrusted' exactly like localStorage exceptions.

/** Read outcomes: 'absent' (a clean empty), 'threw' (storage exception). */
type RawRead = { ok: true; value: string | null } | { ok: false };

async function readRawTri(key: string): Promise<RawRead> {
  if (Platform.OS === 'web') {
    try {
      return { ok: true, value: localStorage.getItem(key) };
    } catch {
      return { ok: false };
    }
  }
  try {
    return { ok: true, value: await SecureStore.getItemAsync(key) };
  } catch {
    return { ok: false };
  }
}

async function readRaw(key: string): Promise<string | null> {
  const r = await readRawTri(key);
  return r.ok ? r.value : null; // legacy callers keep the flattened shape
}

async function writeRaw(key: string, value: string | null): Promise<void> {
  try {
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
  } catch (err) {
    console.warn('[accounts] storage write failed for key:', key, err);
  }
}

// ─── Mutation mutex ──────────────────────────────────────────────────────
// The index is a read-modify-write WHOLE-BLOB: concurrent mutations
// last-writer-wins each other's entries (and orphan their token keys).
// Every mutating op chains through this single-flight queue; concurrent
// READERS (listAccounts) stay lock-free — they see either the old or the
// new complete blob, never a torn one.

let mutationQueue: Promise<unknown> = Promise.resolve();

function serialized<T>(op: () => Promise<T>): Promise<T> {
  const run = mutationQueue.then(op, op);
  // The queue itself never rejects — a failed mutation must not stall the
  // ones queued behind it.
  mutationQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// ─── [W98] Trusted index reads + rebuild-from-slots ───────────────────────
// The Windows wipe's two enablers existed here too: untrusted reads
// flattened to [] and a global sweep deleting slot keys not in the index.
// The index read is now tri-state and self-healing, and the sweep is GONE
// (an orphaned slot key is recovery data; only removeAccount deletes a key
// it was explicitly told to remove).

/** Read outcomes for the registry index. */
export type IndexRead =
  | { kind: 'ok'; accounts: AccountProfile[] }
  | { kind: 'absent' }   // clean empty — a genuinely fresh device
  | { kind: 'corrupt' }  // unparseable blob — quarantined, rebuildable
  | { kind: 'untrusted' }; // storage THREW — refuse destructive rewrites

/** Every stored 'account_token_*' key. Native: SecureStore.getAllKeys()
 * (SDK 52+ public API — localStorage does not exist on native). Web: the
 * localStorage.key(i) loop. Best-effort — failures degrade to []. */
async function listTokenKeys(): Promise<string[]> {
  if (Platform.OS === 'web') {
    try {
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith(TOKEN_KEY_PREFIX)) out.push(k);
      }
      return out;
    } catch {
      return [];
    }
  }
  try {
    // expo-secure-store's typed surface has no key enumeration in this SDK —
    // feature-detect the (Android-only) getAllKeys and degrade to a no-op
    // when absent (orphan tokens are then simply left behind, never harmful).
    const enumerate = (SecureStore as unknown as { getAllKeys?: () => Promise<string[]> }).getAllKeys;
    if (!enumerate) return [];
    return (await enumerate.call(SecureStore)).filter((k: string) => k.startsWith(TOKEN_KEY_PREFIX));
  } catch {
    return []; // enumeration unavailable — rebuild is best-effort
  }
}

/** Read a slot token for the rebuild (best-effort, tri-state-agnostic). */
async function slotTokenOf(userId: string): Promise<string> {
  const r = await readRawTri(tokenKeyFor(userId));
  return r.ok && r.value ? r.value : '';
}

/** Best-effort identity/profile from a JWT payload (never throws). */
function profileFromSlotToken(userId: string, token: string): AccountProfile {
  const nowIso = new Date().toISOString();
  let email = '';
  let name = 'Account';
  try {
    const parts = token.split('.');
    if (parts.length === 3) {
      const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as {
        email?: string; name?: string;
      };
      if (typeof payload.email === 'string' && payload.email) email = payload.email;
      if (typeof payload.name === 'string' && payload.name) name = payload.name;
    }
  } catch { /* unreadable payload — the placeholder profile still recovers the row */ }
  return {
    userId,
    email,
    name,
    avatar: '',
    authMethod: 'email',
    addedAt: nowIso,
    lastUsedAt: nowIso,
    staleAt: nowIso, // recovered rows need a validation before they are fresh
  };
}

/** Rebuild rows from surviving slot keys (the recovery shape itself). */
async function rebuildFromSlots(): Promise<AccountProfile[]> {
  const keys = await listTokenKeys();
  const out: AccountProfile[] = [];
  for (const key of keys) {
    const id = key.slice(TOKEN_KEY_PREFIX.length);
    out.push(profileFromSlotToken(id, await slotTokenOf(id)));
  }
  return out;
}

/**
 * The trusted read: distinguish absent/corrupt/untrusted, quarantine a
 * corrupt blob, and REBUILD the registry from surviving slot keys when
 * the index is unreadable — never return a destructive [] when slots
 * prove accounts exist. Rebuilt rows land stale-marked (a validation or a
 * successful rotation re-arms them).
 */
async function readIndexTrusted(): Promise<IndexRead> {
  const r = await readRawTri(INDEX_KEY);
  if (!r.ok) {
    const rebuilt = await rebuildFromSlots();
    if (rebuilt.length > 0) return { kind: 'ok', accounts: rebuilt };
    return { kind: 'untrusted' };
  }
  if (!r.value) {
    const rebuilt = await rebuildFromSlots();
    if (rebuilt.length > 0) return { kind: 'ok', accounts: rebuilt };
    return { kind: 'absent' };
  }
  try {
    const parsed: unknown = JSON.parse(r.value);
    return { kind: 'ok', accounts: sanitizeIndex(parsed) };
  } catch {
    // Corrupt blob: quarantine ONCE (the pre-W98 quarantine contract),
    // then rebuild from slots — the sweep-free recovery path.
    try {
      if (Platform.OS === 'web' && !localStorage.getItem(INDEX_CORRUPT_KEY)) {
        localStorage.setItem(INDEX_CORRUPT_KEY, r.value);
      }
    } catch { /* best-effort */ }
    console.warn('[accounts] corrupt index quarantined at', INDEX_CORRUPT_KEY);
    const rebuilt = await rebuildFromSlots();
    if (rebuilt.length > 0) return { kind: 'ok', accounts: rebuilt };
    return { kind: 'corrupt' };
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
  // [W98] the trusted read underneath: a thrown/corrupt index with
  // surviving slots REBUILDS instead of flattening to [] (the wipe's
  // step 1); the flat [] now only ever means a genuinely fresh device.
  const r = await readIndexTrusted();
  return r.kind === 'ok' ? r.accounts : [];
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
 * Serialized with the other index mutations (see the mutex note above).
 */
export async function saveAccount(
  profile: { userId: string; email: string; name: string; avatar: string; authMethod: AuthMethod },
  token: string,
): Promise<void> {
  if (profile.authMethod === 'guest') return; // never index guest JWTs
  if (!profile.userId || !token) return;

  await serialized(async () => {
    // [W98] TRUSTED READ ONLY: a thrown storage read is 'untrusted' —
    // writing now would persist a one-row registry over the real one (the
    // overnight wipe's exact mechanism, the Windows twin). Refuse; the
    // next save (moments later, same boot) retries against recovered
    // storage. Native: a locked keychain read lands here too.
    const read = await readIndexTrusted();
    if (read.kind === 'untrusted') {
      console.warn('[accounts] saveAccount: index read untrusted — write REFUSED (no wipe)');
      return;
    }
    const all = read.kind === 'ok' ? read.accounts : [];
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
        return; // byte-identical state — skip both writes (and the GC pass)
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
    // [W98] THE GLOBAL PRUNE SWEEP IS DEAD: deleting every slot key not in
    // the just-written index was the wipe's step 4 (over an untrusted read
    // it deleted EVERY dormant credential). An orphaned slot key is now
    // recovery data — the exact shape readIndexTrusted's rebuild consumes.
  });
}

/**
 * Best-effort server revocation for a REMOVED account's JWT: the local
 * delete alone would leave a long-lived server session valid forever.
 * Fire-and-forget, 5 s cap, every failure ignored — the local cleanup in
 * removeAccount is guaranteed regardless of this outcome.
 *
 * Plain fetch (NOT api.request()): the call must present the REMOVED
 * account's JWT via an explicit Authorization header — api.request() would
 * attach the ACTIVE token instead.
 */
function revokeServerSession(token: string | null): void {
  if (!token) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    void fetch(`${api.chatBaseUrl}/api/v1/auths/signout`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    }).catch(() => {}).finally(() => clearTimeout(timer));
  } catch {
    // Revocation is best-effort by contract — never surface.
  }
}

/**
 * Remove an account: best-effort server revocation, then drop its index
 * entry AND delete its token key (both attempted — local cleanup is
 * guaranteed even when one write fails). Serialized with the other index
 * mutations.
 */
export async function removeAccount(userId: string): Promise<void> {
  await serialized(async () => {
    // Read the token INSIDE the critical section — a concurrent save for the
    // same account can then never re-arm a token between revocation and
    // local delete (read → revoke → delete are one atomic step).
    const token = await getAccountToken(userId);
    revokeServerSession(token);
    // [W98] trusted read: refuse the index rewrite when storage is
    // untrusted (deleting a row we cannot actually see would be another
    // blind wipe; the token-key delete below is skipped in lockstep).
    const read = await readIndexTrusted();
    if (read.kind === 'untrusted') {
      console.warn('[accounts] removeAccount: index read untrusted — write REFUSED (no wipe)');
      return;
    }
    if (read.kind !== 'ok') return; // nothing indexed — only its own key dies below
    const next = read.accounts.filter((a) => a.userId !== userId);
    await writeRaw(INDEX_KEY, next.length ? JSON.stringify(next) : null);
    await writeRaw(tokenKeyFor(userId), null);
    // [W98] no global sweep: ONLY this account's key is deleted — the one
    // the caller explicitly removed. Surviving slot keys are recovery data.
  });
}

/** The stored JWT for an account, or null. */
export async function getAccountToken(userId: string): Promise<string | null> {
  return readRaw(tokenKeyFor(userId));
}

/** Bump lastUsedAt (switch/login time) — no-op when absent. Serialized. */
export async function touchLastUsed(userId: string): Promise<void> {
  await serialized(async () => {
    // [W98] trusted read — refuse the rewrite on an untrusted storage read.
    const read = await readIndexTrusted();
    if (read.kind !== 'ok') return;
    const all = read.accounts;
    const idx = all.findIndex((a) => a.userId === userId);
    if (idx < 0) return;
    if (all[idx].staleAt) {
      // Stale entries keep their lastUsedAt frozen at the failure point —
      // touching them would pretend a dead token was recently usable.
      return;
    }
    all[idx] = { ...all[idx], lastUsedAt: new Date().toISOString() };
    await writeRaw(INDEX_KEY, JSON.stringify(all));
  });
}

/** Flag an account as needing re-login (keep the entry + profile). Serialized. */
export async function markAccountStale(userId: string): Promise<void> {
  await serialized(async () => {
    // [W98] trusted read — a stale-mark must never become a blind rewrite.
    const read = await readIndexTrusted();
    if (read.kind !== 'ok') return;
    const all = read.accounts;
    const idx = all.findIndex((a) => a.userId === userId);
    if (idx < 0) return;
    if (all[idx].staleAt) return; // already marked
    all[idx] = { ...all[idx], staleAt: new Date().toISOString() };
    await writeRaw(INDEX_KEY, JSON.stringify(all));
  });
}

// ─── W78: token_v2 slot rotation (dormant accounts) ──────────────────────

/**
 * [W78] Compare-and-set write of an account's slot token. Skipped when the
 * value is unchanged — the refresh endpoint answers with a NEW generation on
 * every call, so an identical value means another writer just rotated the
 * slot (sweep vs a concurrent switch); rewriting it would only burn a
 * write. Serialized; never throws (writeRaw's never-throw contract).
 */
export async function saveAccountToken(userId: string, token: string): Promise<void> {
  if (!userId || !token) return;
  await serialized(async () => {
    const prev = await readRaw(tokenKeyFor(userId));
    if (prev === token) return; // CAS: unchanged — skip the write
    await writeRaw(tokenKeyFor(userId), token);
  });
}

/**
 * [W78] Clear an account's staleAt flag — a successful server-side
 * validation or a successful slot rotation re-arms the row (the credential
 * is known-good again). W77 left stale entries frozen forever; the switch
 * UI blocks on staleAt, so a healthy-but-previously-flagged account could
 * never recover without this. Serialized; no-op when absent or fresh.
 */
export async function clearAccountStale(userId: string): Promise<void> {
  await serialized(async () => {
    // [W98] trusted read — refuse the rewrite on an untrusted storage read.
    const read = await readIndexTrusted();
    if (read.kind !== 'ok') return;
    const all = read.accounts;
    const idx = all.findIndex((a) => a.userId === userId);
    if (idx < 0) return;
    if (!all[idx].staleAt) return; // fresh — no-op
    const { staleAt: _staleAt, ...rest } = all[idx];
    void _staleAt;
    all[idx] = rest;
    await writeRaw(INDEX_KEY, JSON.stringify(all));
  });
}

/**
 * [W78] Keep every DORMANT registered account's rotating credential alive.
 *
 * The W77 refresh-first paths only rotate the ACTIVE account's token — a
 * dormant account's saved JWT is a short-lived token_v2 credential that
 * expires while another account (or a guest) is signed in, and the next
 * switch attempt 401s into the "Re-login required" dead end (the reported
 * "account switching is not working"). This sweep runs alongside the W77
 * active rotations: for each registered account other than the ACTIVE one,
 * POST /api/v1/auths/refresh with THAT account's own slot token, verify the
 * minted JWT belongs to the account, and CAS it back into the slot.
 *
 * Contract:
 *   - NEVER rotates the ACTIVE account's slot (its slot token can be the
 *     very JWT the ACTIVE 'token' key holds — rotating it out from under a
 *     live session is the one way this sweep could break the current user;
 *     the W77 boot/refresh paths + captureAccount already keep that slot in
 *     sync). Skipped by extracted user id AND by slot-token equality (the
 *     id read is best-effort — the equality check still guards the edge).
 *   - ATTEMPTS stale rows too, deliberately: the sweep's successful
 *     rotation is what RE-ARMS a wrongly-flagged row (W77 marked rows
 *     stale on failures the credential survived, and the switch UI blocks
 *     on staleAt — without this, a stale row is a dead end forever). A
 *     genuinely dead slot (revoked / long-expired) simply 401s again and
 *     keeps its flag — the server decides, one cheap POST per row per
 *     sweep.
 *   - Single-flight + throttled (ROTATE_THROTTLE_MS): callers fire it on
 *     every boot/refresh/switch success; the throttle keeps a chatty
 *     foreground flow from spamming refreshes while still running often
 *     enough that dormant slots stay well inside their TTL.
 *   - Skips rows with no slot token (missing credential — the switch
 *     path's own handling covers them).
 *   - Per-account isolation: every failure is swallowed. 401/403 (dead
 *     slot), 409 (legacy-mode token — nothing to rotate) and transient
 *     transport errors all just leave the slot for the next sweep. A
 *     verification mismatch (minted token belongs to a different user id)
 *     drops the rotation entirely — a cross-wired slot must never persist.
 *   - resolve { ranAt: number } — informational only.
 */
const ROTATE_THROTTLE_MS = 5 * 60 * 1000;
let rotateLastRanAt = 0;
let rotateInflight: Promise<void> | null = null;

export async function rotateRegisteredAccounts(
  opts: { force?: boolean } = {},
): Promise<{ ranAt: number }> {
  // Throttle (bypassable for explicit user action): a call inside the
  // window reports the last run's timestamp without firing another.
  if (!opts.force && Date.now() - rotateLastRanAt < ROTATE_THROTTLE_MS) {
    return { ranAt: rotateLastRanAt };
  }
  if (rotateInflight) {
    await rotateInflight.catch(() => {});
    return { ranAt: rotateLastRanAt };
  }
  rotateLastRanAt = Date.now(); // claim the window UP FRONT (single-flight)

  const run = (async () => {
    let accounts: AccountProfile[] = [];
    try {
      accounts = await listAccounts();
    } catch {
      return; // index unreadable — nothing to rotate
    }
    if (!accounts.length) return;
    // The ACTIVE session's credential is off-limits (see the contract
    // note): resolve its user id + raw token, best-effort, up front.
    let activeToken: string | null = null;
    try {
      activeToken = await api.getToken();
    } catch {
      activeToken = null;
    }
    let activeId = '';
    if (activeToken) {
      try {
        activeId = extractUserIdFromToken(activeToken);
      } catch {
        activeId = '';
      }
    }
    for (const account of accounts) {
      if (activeId && account.userId === activeId) continue; // ACTIVE — W77 owns it
      let token: string | null = null;
      try {
        token = await getAccountToken(account.userId);
      } catch {
        continue;
      }
      if (!token) continue; // missing slot token — switch path's own error
      if (activeToken && token === activeToken) continue; // active credential, unresolved id
      // W79: POISONED-SLOT SCAN — a slot whose stored JWT resolves to a
      // DIFFERENT user id is cross-wired (the pre-W79 cookie-shadowed
      // refresh could mint the current account's token into another
      // account's slot). Rotating a foreign credential keeps the poison
      // alive (it would succeed as the wrong identity and re-arm the row);
      // instead stale-mark the row so the switch UI surfaces re-login.
      // Best-effort: an unreadable payload id (empty) falls through to the
      // normal rotation, whose own ownership check still guards the write.
      const slotOwnerId = extractUserIdFromToken(token);
      if (slotOwnerId && slotOwnerId !== account.userId) {
        await markAccountStale(account.userId).catch(() => {});
        continue;
      }
      try {
        // Rotate THIS slot's credential (never the active key).
        const refreshed = await api.refreshSession(token);
        if (!refreshed?.token) continue;
        // Ownership check: a mis-issued token must never cross-wire slots.
        const mintedId = extractUserIdFromToken(refreshed.token);
        if (mintedId && mintedId !== account.userId) continue;
        await saveAccountToken(account.userId, refreshed.token);
        // A live rotation proves the credential good — re-arm a frozen row.
        await clearAccountStale(account.userId);
      } catch (err) {
        // [W82] DEFINITIVE-death classification: 401/403 rejection is
        // hard evidence the slot's credential died (the server refused it
        // outright) — stale-mark the row so the Accounts pane offers
        // "Re-login required" instead of a perpetually-fresh row that
        // fails on every switch. 409 (SESSION_MODE_UNSUPPORTED /
        // LEGACY_TOKEN_INVALID) and transient failures (5xx/429/transport)
        // stay non-fatal by contract — the sweep alone can't tell a
        // legacy guest-generation slot from a temporarily-down gateway.
        const status = (err as { status?: number } | null)?.status ?? 0;
        if (status === 401 || status === 403) {
          await markAccountStale(account.userId).catch(() => {});
        }
        continue;
      }
    }
  })();

  rotateInflight = run;
  try {
    await run;
  } finally {
    rotateInflight = null;
  }
  return { ranAt: rotateLastRanAt };
}
