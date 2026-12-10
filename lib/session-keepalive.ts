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

/** The safety margin before expiry at which a rotation fires (ms). */
const SAFETY_MS = 120 * 1000;
/** Floor for every scheduled delay — never spin faster than this (ms). */
const FLOOR_MS = 30 * 1000;
/** Unavailable-retry cadence (ms). */
const RETRY_MS = 30 * 1000;
/** setTimeout cap on every platform (2^31 − 1 ms). */
const MAX_DELAY_MS = 2 ** 31 - 1;

/** Detail codes that mean "nothing to rotate" — legacy/guest credentials.
 * [W82] LEGACY_TOKEN_INVALID added: a STALE legacy/guest generation (the
 * one a cold boot presents after the server GC'd it — live-probed 24h
 * after mint) answers 409 with THIS code, not SESSION_MODE_UNSUPPORTED.
 * It is still "nothing to rotate" (disarm — the credential is guest/legacy,
 * and the boot/refresh flows own the cold-revival fallback), but the W81
 * regex missed it, so a cold-booted app's first keepalive check fell into
 * the unavailable-branch and retried every 30 s against a credential that
 * would never rotate. */
const MODE_CODES = /^(SESSION_MODE_UNSUPPORTED|SESSION_MODE_CONFLICT|AUTH_CREDENTIAL_CONFLICT|SESSION_PROTOCOL_INVALID|LEGACY_TOKEN_INVALID)$/;
/** Detail codes that mean "this session is definitively dead". */
const DEATH_CODES = /^(SESSION_MISSING|SESSION_INVALID|SESSION_REVOKED|SESSION_EXPIRED|SESSION_PROTOCOL_UNSUPPORTED|USER_BLOCKED)$/;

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

class SessionKeepalive {
  private delegate: KeepaliveDelegate | null = null;
  private state: RotationState | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight = false;
  private destroyed = false;
  /** One-shot latch so a dead session routes to re-login exactly once. */
  private expiredSignaled = false;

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
   * shortcut is bypassed. Resolves the new token, or null when recovery
   * failed (the caller rethrows the original 401; boot classification
   * stays the sole life/death authority for the ORIGINAL request).
   */
  async recoverFor401(): Promise<string | null> {
    if (!this.delegate || this.destroyed) return null;
    const tok = await this.delegate.getToken().catch(() => null);
    if (!tok) return null;
    if (this.inflight) return null; // a rotation is already in flight
    this.inflight = true;
    try {
      const r = await this.delegate.refresh(tok);
      if (this.destroyed) return null;
      const accepted = await this.delegate.onRotated(r.token, r.expiresIn, tok).catch(() => false);
      this.note(accepted ? r.token : '', accepted ? r.expiresIn : null);
      return accepted ? r.token : null;
    } catch (err) {
      this.classifyFailure(err, tok);
      return null;
    } finally {
      this.inflight = false;
    }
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

  /** The scheduled check — the web's `p()`. */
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
    this.inflight = true;
    log('keepalive: rotating (' + reason + ')');
    try {
      const r = await this.delegate.refresh(tok);
      if (this.destroyed) return;
      const accepted = await this.delegate.onRotated(r.token, r.expiresIn, tok).catch(() => false);
      this.note(accepted ? r.token : '', accepted ? r.expiresIn : null);
      log('keepalive: rotated, expiresIn=', r.expiresIn, 'accepted=', accepted);
    } catch (err) {
      this.classifyFailure(err, tok);
    } finally {
      this.inflight = false;
    }
  }

  /** Map a refresh failure to the web's status classes. */
  private classifyFailure(err: unknown, presentedToken: string): void {
    const status = (err as { status?: number } | null)?.status ?? 0;
    const body = (err as { body?: unknown } | null)?.body;
    const detail = (body as { detail?: { code?: string } } | null)?.detail;
    const code = typeof detail?.code === 'string' ? detail.code : '';
    if (code && DEATH_CODES.test(code)) {
      this.state = null;
      this.cancel();
      if (!this.expiredSignaled) {
        this.expiredSignaled = true;
        log('keepalive: session dead (', code, ') — routing to re-login');
        this.delegate?.onExpired(code === 'USER_BLOCKED' ? 'blocked' : 'expired');
      }
      return;
    }
    if (code && MODE_CODES.test(code)) {
      // Legacy/guest credential — nothing rotates. Disarm until the next
      // validation/sign-in re-learns the mode (guest JWTs carry no exp).
      log('keepalive: mode unsupported — disarming');
      this.state = null;
      this.cancel();
      return;
    }
    if (status === 401 || (status === 403 && code === '')) {
      // No parsed code: 401 = definitively rejected; 403 on the app channel
      // (Origin-spoofed RN fetch / Electron bridge) is not a CSRF artifact —
      // treat as rejection. The browser fallback's 403 CSRF_ORIGIN_REJECTED
      // carries its code and lands in the unavailable branch below.
      this.state = null;
      this.cancel();
      if (!this.expiredSignaled) {
        this.expiredSignaled = true;
        log('keepalive: refresh rejected (HTTP ' + status + ') — routing to re-login');
        this.delegate?.onExpired('expired');
      }
      return;
    }
    // Unavailable (transport / 5xx / 429 / CSRF-fallback): retry while the
    // credential is still inside its TTL; past the deadline the 401
    // recovery owns the rest (the web's `min(30s, time-left)` branch).
    const left = this.state && this.state.expiresIn !== null
      ? this.state.receivedAt + this.state.expiresIn * 1000 - Date.now()
      : 0;
    if (left > 0) {
      log('keepalive: refresh unavailable (HTTP ' + status + ') — retry in', Math.min(RETRY_MS, left), 'ms');
      this.cancel();
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.fire('retry');
      }, Math.min(Math.max(Math.min(RETRY_MS, left), 0), MAX_DELAY_MS));
    } else {
      this.cancel();
    }
    void presentedToken;
  }
}

/** The singleton keepalive (module lifetime = app lifetime). */
export const sessionKeepalive = new SessionKeepalive();
