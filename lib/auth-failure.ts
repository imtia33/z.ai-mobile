/**
 * lib/auth-failure.ts — [W86 mobile] the web's EXACT auth-failure decision table.
 *
 * Ported 1:1 from the Windows W86 implementation (which was decoded from
 * the production bundle prod-fe-1.2.85, index-DfXFZJj0.js):
 *   vv  — code extraction: detail.code ?? code ?? biz_code
 *   g$  — status extraction: status ?? statusCode ?? httpStatus
 *   v$  — retryable flag: detail.retryable|retriable ?? top-level same
 *   AS  — definitive-death set:  SESSION_MISSING, SESSION_INVALID,
 *                               SESSION_REVOKED, SESSION_EXPIRED,
 *                               SESSION_PROTOCOL_UNSUPPORTED
 *   p$  — mode/protocol conflicts: SESSION_MODE_CONFLICT,
 *         AUTH_CREDENTIAL_CONFLICT, SESSION_MODE_UNSUPPORTED,
 *         SESSION_PROTOCOL_INVALID
 *   I8  — transient test: z3(e) ? false : retryable-flag ?? (429|503 → true)
 *         ?? (no status && no code → true, i.e. network error)
 *   U$  — retryable STATUS: status >= 500 || status === 429
 *   cf  — USER_BLOCKED (403): banned ≠ credential-dead
 *   b$  — retry delay: detail.retry_after_seconds|retry_after ?? [2s, 6s, 18s]
 *
 * [W82] LEGACY_TOKEN_INVALID stays in the conflicts class (live-probed: a
 * stale legacy/guest generation answers 409 with THIS code).
 *
 * The mobile port previously classified by HTTP status alone; every
 * non-401/403 failure fell into a default branch that either wiped a live
 * credential or kept a dead one. This module is the single classification
 * authority — boot, keepalive, switch and refresh all map their failures
 * through it. Pure logic, no storage, no platform branches.
 */

/** AS — the session is definitively dead. Clear + visible re-auth. */
const DEFINITIVE_DEAD = new Set([
  'SESSION_MISSING',
  'SESSION_INVALID',
  'SESSION_REVOKED',
  'SESSION_EXPIRED',
  'SESSION_PROTOCOL_UNSUPPORTED',
]);

/** p$ — mode/protocol conflicts. Surface; NEVER mutate identity or clear. */
const MODE_CONFLICT = new Set([
  'SESSION_MODE_CONFLICT',
  'AUTH_CREDENTIAL_CONFLICT',
  'SESSION_MODE_UNSUPPORTED',
  'SESSION_PROTOCOL_INVALID',
  // App-channel addition (W82 live-probe): a stale legacy/guest generation's
  // 409 code. Same handling class as the web's conflicts.
  'LEGACY_TOKEN_INVALID',
]);

/** The web's b$ backoff ladder (ms). */
const RETRY_LADDER_MS = [2_000, 6_000, 18_000];

/** Extract the gateway's error code (vv: detail.code ?? code ?? biz_code). */
export function extractAuthErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as {
    detail?: unknown;
    code?: unknown;
    biz_code?: unknown;
    body?: { detail?: { code?: unknown } | string } | null;
  };
  // The app's request() throws Error{status, body} — unwrap our own shape
  // first, then fall through the web's generic shapes.
  if (e.body && typeof e.body === 'object') {
    const d = e.body.detail;
    if (d && typeof d === 'object' && typeof (d as { code?: unknown }).code === 'string') {
      return (d as { code: string }).code;
    }
    if (typeof d === 'string') {
      // gateway detail strings like '{"code":"..."}' or plain codes
      try {
        const parsed = JSON.parse(d) as { code?: unknown };
        if (typeof parsed.code === 'string') return parsed.code;
      } catch {
        /* plain string detail — fall through */
      }
    }
  }
  const detail = e.detail;
  if (detail && typeof detail === 'object' && typeof (detail as { code?: unknown }).code === 'string') {
    return (detail as { code: string }).code;
  }
  if (typeof e.code === 'string') return e.code;
  if (typeof e.biz_code === 'string') return e.biz_code;
  return undefined;
}

/** Extract the HTTP status (g$: status ?? statusCode ?? httpStatus). */
export function extractAuthErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { status?: unknown; statusCode?: unknown; httpStatus?: unknown };
  for (const v of [e.status, e.statusCode, e.httpStatus]) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

/** cf — USER_BLOCKED: the account is banned; the credential is NOT dead. */
export function isUserBlocked(err: unknown): boolean {
  return extractAuthErrorCode(err) === 'USER_BLOCKED' ||
    extractAuthErrorStatus(err) === 403 && extractAuthErrorCode(err) === 'USER_BLOCKED';
}

/** v$ — the server's explicit retryable flag, when present. */
function extractRetryableFlag(err: unknown): boolean | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as {
    retryable?: unknown; retriable?: unknown;
    detail?: { retryable?: unknown; retriable?: unknown };
    body?: { detail?: { retryable?: unknown; retriable?: unknown } };
  };
  const pools = [e.body?.detail, e.detail, e];
  for (const p of pools) {
    if (!p || typeof p !== 'object') continue;
    const v = (p as { retryable?: unknown; retriable?: unknown }).retryable ??
      (p as { retriable?: unknown }).retriable;
    if (typeof v === 'boolean') return v;
  }
  return undefined;
}

/** z3 — definitive OR conflict: never retry, never rotate. */
export function isDefinitiveOrConflict(err: unknown): boolean {
  const code = extractAuthErrorCode(err);
  return typeof code === 'string' && (DEFINITIVE_DEAD.has(code) || MODE_CONFLICT.has(code));
}

/** y$ — definitive death only (the web clears credentials for these). */
export function isDefinitiveDead(err: unknown): boolean {
  const code = extractAuthErrorCode(err);
  return typeof code === 'string' && DEFINITIVE_DEAD.has(code);
}

/** The conflict class alone (surface, keep credential, no identity games). */
export function isModeConflict(err: unknown): boolean {
  const code = extractAuthErrorCode(err);
  return typeof code === 'string' && MODE_CONFLICT.has(code);
}

/**
 * I8 — is this failure TRANSIENT (retry without touching credentials)?
 * Web order: z3 → false; retryable flag; 429|503; no-status-no-code (network).
 */
export function isTransientAuthFailure(err: unknown): boolean {
  if (isDefinitiveOrConflict(err)) return false;
  if (isUserBlocked(err)) return false;
  const flag = extractRetryableFlag(err);
  if (flag !== undefined) return flag;
  const status = extractAuthErrorStatus(err);
  const code = extractAuthErrorCode(err);
  if (status === 429 || status === 503) return true;
  if (status !== undefined && status >= 500) return true;
  if (status === undefined && code === undefined) return true; // network/transport
  return false;
}

/**
 * b$ — the retry delay for a transient failure. Server hint first
 * (retry_after_seconds / retry_after / Retry-After header), then the ladder.
 * `attempt` is 0-based.
 */
export function transientRetryDelayMs(
  err: unknown,
  attempt = 0,
  retryAfterHeaderMs?: number | null,
): number {
  if (retryAfterHeaderMs && retryAfterHeaderMs > 0) return retryAfterHeaderMs;
  if (!err || typeof err !== 'object') return RETRY_LADDER_MS[Math.min(attempt, 2)];
  const pools = [
    (err as { body?: { detail?: unknown } }).body?.detail,
    (err as { detail?: unknown }).detail,
    err,
  ];
  for (const p of pools) {
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    for (const k of ['retry_after_seconds', 'retry_after_seconds_'] as const) {
      const v = Number(o[k]);
      if (Number.isFinite(v) && v > 0) return v * 1000;
    }
    for (const k of ['retry_after', 'retryAfter'] as const) {
      const v = Number(o[k]);
      if (Number.isFinite(v) && v > 0) return v * 1000;
    }
  }
  return RETRY_LADDER_MS[Math.min(Math.max(attempt, 0), 2)];
}

/** The decision-table outcome every caller branches on. */
export type AuthFailureClass =
  | { kind: 'dead'; code: string }          // AS: clear + visible re-auth
  | { kind: 'conflict'; code: string }       // p$: surface, keep credential
  | { kind: 'blocked' }                      // cf: keep credential, blocked state
  | { kind: 'transient'; retryMs: number }    // I8: keep, retry after retryMs
  | { kind: 'rejected' };                     // bare 401/403 w/o code — dead

/**
 * The single classification entry point (the web's y$/z3/I8/cf/U$ rolled
 * into one branchable result). `attempt` feeds the transient ladder.
 */
export function classifyAuthFailure(
  err: unknown,
  opts: { attempt?: number; retryAfterHeaderMs?: number | null } = {},
): AuthFailureClass {
  const code = extractAuthErrorCode(err);
  const status = extractAuthErrorStatus(err);
  if (code && DEFINITIVE_DEAD.has(code)) return { kind: 'dead', code };
  if (isUserBlocked(err)) return { kind: 'blocked' };
  if (code && MODE_CONFLICT.has(code)) return { kind: 'conflict', code };
  // Bare 401/403 without a gateway code: on the app's channel this is a
  // definitive rejection of the credential (the W82 live probes: the gateway
  // answers a dead pair with 200-guest on GET /auths/, but the REFRESH
  // endpoint itself 401s/403s a dead credential outright).
  if (status === 401) return { kind: 'rejected' };
  if (status === 403 && !code) return { kind: 'rejected' };
  if (isTransientAuthFailure(err)) {
    return { kind: 'transient', retryMs: transientRetryDelayMs(err, opts.attempt ?? 0, opts.retryAfterHeaderMs) };
  }
  // Unknown object with a 4xx code we don't recognize: NOT transient by the
  // web's rule (I8 returns false), but also not in the death set — the web's
  // refresh treats it as "unavailable" (keep credential, no timer). Mirror
  // that as a conflict-class keep (no identity mutation), the safest branch.
  return { kind: 'conflict', code: code ?? `HTTP_${status ?? 'unknown'}` };
}
