/**
 * lib/session-keepalive.ts — [W81] the web-parity token_v2 session keepalive.
 *
 * WHY THIS MODULE EXISTS (the "long-term persistence" root cause):
 * z.ai's token_v2 sessions are SHORT-LIVED (~1 h TTL — the server's own boot
 * script says "access expires in about 1 hour"). The web client keeps them
 * alive with a keepalive the apps never ported (decoded from the live
 * prod-fe-1.2.84 bundle, `WV` + `bv`/`BV` + `YV`):
 *   - a TIMER that fires at `expiry − 120 s` (floor 30 s) and re-arms after
 *     EVERY rotation (the token store notifies the keepalive);
 *   - visibilitychange→visible and window-online force a check;
 *   - single-flight refresh; skip everything unless the session is token_v2;
 *   - refresh is IDEMPOTENT ("when still fresh, the server hands back the
 *     SAME token without re-issuing" — the server's own boot-script comment),
 *     so checking aggressively is harmless;
 *   - failure mapping: "unavailable" (transport/5xx/429) → re-check at
 *     min(30 s, time-left); "expired" → a VISIBLE re-login path, never a
 *     silent wipe.
 * The apps only rotated at boot/switch: any session that outlived the TTL
 * died mid-run ("works for a minute or two, then the session is invalid
 * while the web keeps working").
 *
 * PROTOCOL DETAILS (bundle-verified):
 *   - refresh 200 → {data:{token, expires_in}} — expires_in is the SERVER's
 *     remaining-seconds and is the ONLY expiry authority (the web removed its
 *     local estimate; we do the same: receivedAt + expiresIn*1000).
 *   - 409 SESSION_MODE_UNSUPPORTED (and the other SESSION_MODE / PROTOCOL
 *     wildcard codes) = legacy/guest credential — nothing to rotate: DISARM
 *     (guest JWTs carry no exp claim; live-verified).
 *   - 401 / SESSION_{MISSING,INVALID,REVOKED,EXPIRED,PROTOCOL_UNSUPPORTED} =
 *     the session is definitively dead → onExpired (re-login routing).
 *   - 403 USER_BLOCKED → onExpired('blocked') (credential kept, like the
 *     web's blocked page); other 403s on the RN/bridge channel are treated
 *     as unavailable (the dev-browser fallback legitimately 403s CSRF).
 *   - 5xx/429/transport → unavailable → retry min(30 s, time-left).
 *
 * The refresh itself goes through the caller's delegate (api.refreshSession —
 * the W80 matched-pair channel). This module owns ONLY the lifecycle: state,
 * timer, single-flight, classification. Identity/era guards stay with the
 * session provider (the delegate's onRotated enforces the W79 ownership
 * check; returning false makes this keepalive drop its state — the next
 * validation re-notes it).
 */

import { classifyAuthFailure } from './auth-failure';

/** The safety margin before expiry at which a rotation fires (ms). */
const SAFETY_MS = 120 * 1000;
/** Floor for every scheduled delay — never spin faster than this (ms). */
const FLOOR_MS = 30 * 1000;
/** Unavailable-retry cadence (ms). */
const RETRY_MS = 30 * 1000;
/** setTimeout cap on every platform (2^31 − 1 ms). */
const MAX_DELAY_MS = 2 ** 31 - 1;

// [W86] The W81-era MODE_CODES / DEATH_CODES regexes are retired: failure
// classification now goes through lib/auth-failure.ts — the production
// web's EXACT code sets (AS / p$ / I8 / cf), including the W82-discovered
// LEGACY_TOKEN_INVALID conflict and the USER_BLOCKED "credential is NOT
// dead" case the old regex wrongly folded into death.

/** What the delegate must provide (wired by lib/session.tsx). */
export interface KeepaliveDelegate {
  /** Rotate a credential via POST /api/v1/auths/refresh (matched-pair
   *  channel). Resolves {token, expiresIn}; throws with `status`/`body`. */
  refresh: (token: string | null) => Promise<{ token: string; expiresIn: number | null }>;
  /** The CURRENT stored credential (re-read per call — other flows mutate it). */
  getToken: () => Promise<string | null>;
  /** Persist a successful rotation. [W82] receives the credential the
   *  rotation was INITIATED with (`presentedToken`) — the provider's
   *  transition guard compares it against the CURRENT stored credential
   *  (a mismatch means an identity transition superseded the rotation mid-
   *  flight). Return false to DISCARD it; the keepalive then drops its
   *  state and idles. */
  onRotated: (token: string, expiresIn: number | null, presentedToken: string) => Promise<boolean>;
  /** The session is definitively dead mid-run — route to re-login visibly. */
  onExpired: (reason: string) => void;
}

/** Rotation state — null when unknown/guest/legacy (keepalive idles). */
interface RotationState {
  token: string;
  expiresIn: number | null;
  receivedAt: number;
}

function log(...args: unknown[]): void {
  // Ships quiet; flip to console.log for device-side lifecycle tracing.
}

/** [W96] exported for the QA suites (deterministic instances with captured
 *  timers; the app always uses the singleton below). */
export class SessionKeepalive {
  private delegate: KeepaliveDelegate | null = null;
  private state: RotationState | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<string | null> | null = null;
  private destroyed = false;
  /** One-shot latch so a dead session routes to re-login exactly once. */
  private expiredSignaled = false;
  /** [W96 mobile port] Consecutive past-TTL transient-refresh attempts
   *  (the overnight cold-boot retry ladder's backoff exponent). Reset on
   *  any successful rotation or identity transition. */
  private transientPastTtlAttempts = 0;

  /** Wire (or rewire) the delegate. Safe to call once at provider mount. */
  register(delegate: KeepaliveDelegate): void {
    this.delegate = delegate;
    this.expiredSignaled = false;
  }

  /**
   * Note a rotation: re-arm the timer from the SERVER's expires_in.
   * expiresIn null/unknown → state cleared → the keepalive idles (guest /
   * legacy) until the next poke/validation re-learns it.
   */
  note(token: string, expiresIn: number | null): void {
    this.state = expiresIn !== null && Number.isFinite(expiresIn) && expiresIn >= 0
      ? { token, expiresIn, receivedAt: Date.now() }
      : null;
    // [W96 mobile port] a successful rotation ends any past-TTL ladder.
    this.transientPastTtlAttempts = 0;
    this.rearm();
  }

  /** Drop all state + timer (sign-out / identity transition). [W82] also
   * clears the expired latch: sign-in is a NEW lifecycle, and the W81
   * latch leaked across it (a keepalive that routed one dead session to
   * re-login never routed the NEXT one — after a re-login the user got
   * no mid-run protection until an app restart). */
  clearSession(): void {
    this.state = null;
    this.expiredSignaled = false;
    // [W96 mobile port] a new identity starts the retry ladder from zero.
    this.transientPastTtlAttempts = 0;
    this.cancel();
  }

  /** Full teardown (tests). */
  destroy(): void {
    this.destroyed = true;
    this.clearSession();
  }

  /**
   * External trigger (foreground / network-online / post-validation
   * bootstrap): fires the check immediately. The fresh-window gate below
   * makes this a no-op (just a re-arm) when the credential is still fresh —
   * exactly the web's visibilitychange/online handlers.
   */
  poke(reason: string): void {
    void this.fire(reason);
  }

  /**
   * 401 recovery (the web's YV interceptor hook): force a rotation NOW —
   * a 401 means the presented credential just died, so the fresh-window
   * shortcut is bypassed. [W86] B$-ENTRY PARITY: (a) if storage already
   * holds a NEWER token than the one the failing request presented, adopt
   * it immediately without a network call (the web's adopt-newer-token
   * branch — another flow already rotated); (b) if a rotation is already
   * in flight, AWAIT it and return its result instead of giving up (the
   * web's shared in-process promise `Jd`). Resolves the new token, or
   * null when recovery failed (the caller rethrows the original 401).
   */
  async recoverFor401(presentedToken?: string | null): Promise<string | null> {
    if (!this.delegate || this.destroyed) return null;
    // (a) adopt-newer: storage moved past the presented credential.
    const tok = await this.delegate.getToken().catch(() => null);
    if (!tok) return null;
    if (presentedToken && tok !== presentedToken && !this.inflight) {
      // A different credential is stored now. If it is the SAME identity
      // (same user id), it is a newer generation — adopt. (A different
      // identity means a transition superseded the failing request —
      // return the current credential anyway; the caller's retry will
      // present whatever is active, which is exactly what the web does.)
      return tok;
    }
    // (b) in-flight: join it rather than lose the recovery.
    if (this.inflight) return this.inflight;
    const p = this.rotate(tok, 'recover-401').finally(() => {
      if (this.inflight === p) this.inflight = null;
    });
    this.inflight = p;
    return p;
  }

  // ─── internals ────────────────────────────────────────────────────────

  /** Schedule the next rotation at deadline − SAFETY (floor 30 s). */
  private rearm(): void {
    this.cancel();
    if (this.destroyed || !this.state || this.state.expiresIn === null) return;
    const deadline = this.state.receivedAt + this.state.expiresIn * 1000;
    const delay = Math.max(deadline - SAFETY_MS - Date.now(), FLOOR_MS);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.fire('timer');
    }, Math.min(delay, MAX_DELAY_MS));
  }

  private cancel(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** The scheduled check — the web's `p()`. [W86] single-flight is now a
   * shared PROMISE (the web's Jd): the 401-recovery path can join an
   * in-flight rotation instead of failing; exactly one network rotation
   * per credential at any moment. */
  private async fire(reason: string): Promise<void> {
    if (!this.delegate || this.destroyed || this.inflight) return;
    const tok = await this.delegate.getToken().catch(() => null);
    if (!tok) return; // signed out / guest mint pending
    // Fresh-window shortcut: the stored credential is still the one we know
    // about and inside its safety margin → re-arm, no network (the web's
    // `x===t.token && Date.now()<S-Ug` branch — also self-heals after other
    // flows rotated it: a mismatched token falls through to a real refresh).
    if (this.state && this.state.expiresIn !== null && tok === this.state.token) {
      const deadline = this.state.receivedAt + this.state.expiresIn * 1000;
      if (Date.now() < deadline - SAFETY_MS) {
        this.rearm();
        return;
      }
    }
    const p = this.rotate(tok, reason).finally(() => {
      if (this.inflight === p) this.inflight = null;
    });
    this.inflight = p;
    await p;
  }

  /** One rotation run — refresh, ownership-checked persist, re-arm. */
  private async rotate(tok: string, reason: string): Promise<string | null> {
    if (!this.delegate || this.destroyed) return null;
    log('keepalive: rotating (' + reason + ')');
    try {
      const r = await this.delegate.refresh(tok);
      if (this.destroyed) return null;
      const accepted = await this.delegate.onRotated(r.token, r.expiresIn, tok).catch(() => false);
      this.note(accepted ? r.token : '', accepted ? r.expiresIn : null);
      log('keepalive: rotated, expiresIn=', r.expiresIn, 'accepted=', accepted);
      return accepted ? r.token : null;
    } catch (err) {
      this.classifyFailure(err, tok);
      return null;
    }
  }

  /** Map a refresh failure through the web's EXACT decision table
   * (lib/auth-failure.ts — the shared classifier, W86). The W81-era
   * status-only mapping is retired: every class now lands where the
   * production web puts it. */
  private classifyFailure(err: unknown, presentedToken: string): void {
    const cls = classifyAuthFailure(err);
    if (cls.kind === 'dead' || cls.kind === 'rejected') {
      this.state = null;
      this.cancel();
      if (!this.expiredSignaled) {
        this.expiredSignaled = true;
        log('keepalive: session dead (', cls.kind === 'dead' ? cls.code : 'HTTP-rejected', ') — routing to re-login');
        this.delegate?.onExpired('expired');
      }
      return;
    }
    if (cls.kind === 'blocked') {
      // cf/USER_BLOCKED: the account is banned — the CREDENTIAL IS NOT DEAD
      // (the web keeps it and shows a block page). Disarm the timer (no
      // point rotating), route the blocked state ONCE; never a guest mint.
      this.state = null;
      this.cancel();
      if (!this.expiredSignaled) {
        this.expiredSignaled = true;
        log('keepalive: USER_BLOCKED — credential kept, blocked state routed');
        this.delegate?.onExpired('blocked');
      }
      return;
    }
    if (cls.kind === 'conflict') {
      // p$ conflicts + LEGACY_TOKEN_INVALID: nothing rotates for THIS
      // credential. Disarm; the boot path owns the upgrade-declined marker
      // (24 h backoff) and the next validation re-learns the mode.
      log('keepalive: mode/protocol conflict (', cls.code, ') — disarming');
      this.state = null;
      this.cancel();
      return;
    }
    // transient (I8): retry while the credential is still inside its TTL
    // (the web's min(30s, time-left) branch; server Retry-After is
    // respected by the classifier when present — the 30 s floor keeps the
    // app responsive on a busy gateway).
    void presentedToken;
    const left = this.state && this.state.expiresIn !== null
      ? this.state.receivedAt + this.state.expiresIn * 1000 - Date.now()
      : 0;
    const delay = Math.min(Math.max(Math.min(RETRY_MS, cls.retryMs ? Math.min(cls.retryMs, RETRY_MS) : RETRY_MS), left > 0 ? FLOOR_MS : 0), MAX_DELAY_MS);
    if (left > 0) {
      log('keepalive: refresh transient — retry in', delay, 'ms');
      this.cancel();
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.fire('retry');
      }, Math.min(delay, Math.max(left, FLOOR_MS)));
    } else {
      // [W96 mobile port] PAST-TTL TRANSIENT — the overnight cold-boot
      // strand (the Windows fix, same architecture). The learned TTL is
      // gone (a long-dead start: state is empty at boot, left=0) and the
      // refresh failed TRANSIENTLY — the server was never asked, so the
      // session record may still be alive (the JWT's ~1h life is NOT the
      // session's life; the server record outlives it by days). The
      // pre-W96 code cancelled here and NEVER retried: a kept-but-unusable
      // credential with no recovery until a manual restart. Bounded
      // ladder (30 s → 5 min cap) keeps trying until the network returns
      // or a definitive answer lands.
      this.transientPastTtlAttempts = (this.transientPastTtlAttempts ?? 0) + 1;
      const pastTtlDelay = Math.min(30_000 * 2 ** Math.min(this.transientPastTtlAttempts - 1, 4), 300_000);
      log('keepalive: refresh transient PAST TTL — retry in', pastTtlDelay, 'ms (attempt', this.transientPastTtlAttempts, ')');
      this.cancel();
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.fire('retry-past-ttl');
      }, pastTtlDelay);
    }
  }
}

/** The singleton keepalive (module lifetime = app lifetime). */
export const sessionKeepalive = new SessionKeepalive();
