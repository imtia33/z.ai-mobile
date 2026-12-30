/**
 * Session provider — manages auth state + token persistence (single account).
 * Comprehensive debug logging for every step.
 *
 *   - `sessionEpoch` increments on every login/logout so per-account UI
 *     state (chat transcript, drafts, …) can reset itself.
 *
 * 12-G9 logic sweep:
 *   - ERA GUARD: every identity transition (signOut / signInWithToken)
 *     bumps `eraRef`. Async boot/refresh resolutions capture the era at
 *     start and gate ALL state/storage writes on it — a session resolution
 *     that was in flight when the user signed out can no longer resurrect
 *     a half-authed state.
 *   - SINGLE-FLIGHT: concurrent boot() calls share one in-flight promise —
 *     one network validation, one epoch bump.
 *   - TRANSIENT vs DEAD: only 401/403 (definitive rejection) clear
 *     credentials; transient failures keep the stored token for the next
 *     boot/refresh and surface `sessionError`.
 *   - signInWithToken validated the session BEFORE applying it and starts
 *     a clean identity era (clearJar + invalidateCaptchaTokenCache).
 *   - signOut() clears the cookie jar + captcha cache too.
 *   - Context value is memoized (useCallback methods + useMemo value).
 *
 * W77 (token_v2 rotating sessions — the "sessions not persisting" fix):
 *   - The web issues SHORT-LIVED rotating JWTs; a stored-once JWT expires
 *     while the app is closed. Fix: boot() and refresh() FIRST attempt a
 *     best-effort POST /api/v1/auths/refresh and store the rotated token
 *     BEFORE validation. ANY refresh failure is non-fatal — the UNCHANGED
 *     getSession() validation stays the sole life/death authority.
 */

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { api, set401Recovery, type AuthMethod, type SessionUser } from './api';
import { classifyAuthFailure } from './auth-failure';
import {
  clearActiveMode,
  clearUpgradeDeclined,
  isUpgradeDeclined,
  markUpgradeDeclined,
  noteSlotMode,
  readActiveMode,
  readSlotMode,
  writeActiveMode,
} from './session-mode';
import { invalidateCaptchaTokenCache } from './captcha-session';
import { clearJar } from './cookie-jar';
import { extractUserIdFromToken } from './signature';
import { sessionKeepalive } from './session-keepalive';
import { resetIdentityScopedWorkspaceState } from '@/components/workbench/workspace-store';

function log(...args: unknown[]) {
}

type SessionContextValue = {
  user: SessionUser | null;
  token: string | null;
  authMethod: AuthMethod | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isGuest: boolean;
  /** Bumped on every login/logout/account-switch — per-account UI state
   * (chat messages, drafts, model prefs shown per account) resets on change. */
  sessionEpoch: number;
  /** Last session-resolution failure that was NOT a definitive auth
   * rejection (offline/timeout/5xx during boot) — the stored token is kept
   * and the next boot/refresh revalidates. Null otherwise. Additive field;
   * existing consumers are unaffected. */
  sessionError: string | null;
  signInWithToken: (token: string, method?: AuthMethod) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [authMethod, setAuthMethodState] = useState<AuthMethod | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [sessionEpoch, setSessionEpoch] = useState(0);
  const [sessionError, setSessionError] = useState<string | null>(null);

  /**
   * Identity-era generation. Bumped by signOut/signInWithToken
   * BEFORE they mutate anything; every async resolution captures the era at
   * start and refuses to apply once it moved on. This is what makes a
   * concurrent 401-refresh + signOut race resolve to a CLEAN signed-out
   * state instead of a resurrected dead session.
   */
  const eraRef = useRef(0);
  /** Single-flight handles — concurrent boot/refresh calls share one run. */
  const bootInflight = useRef<Promise<void> | null>(null);
  const refreshInflight = useRef<Promise<void> | null>(null);

  const bumpEpoch = useCallback(() => {
    // Identity-era change — reset the workspace store's identity-scoped
    // singletons BEFORE the epoch lands (mobile's equivalent of the Windows
    // appStore.bumpSessionEpoch() residue reset, desktop commit 22c26b7:
    // activeChatId/activeChatType/chatStarted/firstAnswerChatId nulled in
    // the same set() that bumps the epoch). Mobile's workspace-store holds
    // this store's share of that list (active workspace binding,
    // manualChatId, firstAnswer signal); the chat screen's own epoch-keyed
    // state covers the rest. Without this, an A→B account switch leaves the
    // workbench resolving A's chatId under B's token (cross-account 403
    // race) and A's stale firstAnswer signal blocks B's workbench gate.
    resetIdentityScopedWorkspaceState();
    setSessionEpoch((e) => e + 1);
  }, []);

  // ── W81: the web-parity session keepalive ──────────────────────────────
  // The web keeps its token_v2 credential alive with a timer the apps never
  // had: rotate at expiry−120s (floor 30s), re-arm after every rotation,
  // force a check on foreground/online, single-flight, and route a
  // definitively-dead session to a VISIBLE re-login instead of a silent
  // mid-run wipe ("works for a minute or two, then invalid — while the web
  // keeps working"). See lib/session-keepalive.ts for the full contract.
  useEffect(() => {
    // [W82] The W81 guard here captured the era ONCE at mount and rejected
    // every rotation once it moved — but signInWithToken/
    // signOut ALL bump the era (they are identity transitions, not
    // anomalies), so after the FIRST sign-in the keepalive silently
    // discarded EVERY rotation while the server superseded the stored
    // generation at each mint. The app then refreshed a superseded
    // credential forever: the "long-term persistence" chain was dead from
    // the first discarded rotation, and a cold boot hours later validated
    // a doomed token (the 12h-PC-off report — the chain was already
    // broken at mint, not at boot). The guard is now CREDENTIAL identity:
    // onRotated receives the credential the rotation was INITIATED with
    // and compares it to the CURRENT stored credential — a mismatch means
    // an identity transition superseded the rotation mid-flight (discard);
    // a match is live regardless of how many era bumps happened around it
    // (sign-out clears the stored credential → mismatch → discard).
    sessionKeepalive.register({
      refresh: (tok) => api.refreshSession(tok),
      getToken: () => api.getToken(),
      onRotated: async (newToken, expiresIn, presentedToken) => {
        // Transition guard: the rotation was initiated for the credential
        // that was stored when it fired; if storage has moved on (sign-out
        // cleared it, a switch replaced it), the rotation is void.
        const active = await api.getToken();
        if (!active || active !== presentedToken) {
          log('keepalive: rotation DISCARDED — credential moved on mid-flight');
          return false;
        }
        // W79 ownership check (defense-in-depth — the W80 channel cannot
        // disagree, but a mint for another user id is still discarded).
        const mintedId = extractUserIdFromToken(newToken);
        const activeId = extractUserIdFromToken(active);
        if (mintedId && activeId && mintedId !== activeId) {
          log(`keepalive: rotation DISCARDED — minted for ${mintedId}, active is ${activeId}`);
          return false;
        }
        if (active && newToken === active) {
          // Idempotent server (still-fresh refresh hands back the same JWT):
          // nothing to write — accept and just re-arm the timer.
          return true;
        }
        await api.storeToken(newToken);
        // Mirror the session provider's state so in-flight readers see the
        // rotated credential without waiting for the next validation.
        setToken(newToken);
        void expiresIn;
        return true;
      },
      onExpired: (reason) => {
        // The credential died MID-RUN. Route to re-login VISIBLY — never a
        // silent logout (the web shows its expired-session modal; the app's
        // equivalent is boot(), whose dead-token branch clears cleanly and
        // lands the user on the auth screen). Guests are never routed here.
        if (reason === 'blocked') {
          log('keepalive: USER_BLOCKED — credential kept, re-booting');
          void runBootRef.current?.();
          return;
        }
        log('keepalive: session expired mid-run — clean re-login routing');
        // Era transition invalidates any in-flight boot/refresh for the dead
        // identity, then boot() classifies the (now-dead) stored credential
        // exactly as the W77 contract defines: definitive rejection → clean
        // sign-out; transient → token kept. Either way the user SEES it.
        eraRef.current += 1;
        bootInflight.current = null;
        void runBootRef.current?.();
      },
    });
    // Foreground trigger — the web's visibilitychange→visible handler. The
    // keepalive's fresh-window gate makes this a pure re-arm while fresh.
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'active') sessionKeepalive.poke('foreground');
    });
    // W81: the api layer's 401 hook routes through the keepalive's forced
    // rotation (recoverFor401 bypasses the fresh-window gate — the request
    // just PROVED the credential dead). onRotated's era/ownership guards
    // still gate the write; null rethrows the original 401.
    set401Recovery(() => sessionKeepalive.recoverFor401());
    return () => {
      sub.remove();
      set401Recovery(null);
    };
  }, []);

  /**
   * Raw boot pass — reads storage, validates the stored token, applies the
   * resolved session. Era-gated: every await is followed by a staleness
   * check, and the finally-clause (epoch bump + loading off) is skipped when
   * the era moved on (the transition that superseded this boot owns the
   * loading flag and its own epoch bump).
   */
  const runBoot = useCallback(async () => {
    log('boot() START');
    const era = eraRef.current;
    const stale = () => eraRef.current !== era;

    try {
      // [W86] the blocked notice is only cleared at the END of a successful
      // (non-blocked) resolution — a mid-boot read (the blocked fence below)
      // must survive this reset, so track it locally.
      let bootBlockedNotice = false;
      setSessionError(null);

      // Step 1: Check stored auth method — read loosely: storage may hold a
      // legacy 'api_key' value from before that mode was removed.
      const storedMethod = (await api.getAuthMethod()) as string | null;
      if (stale()) return;
      log('storedMethod:', storedMethod);

      // Step 2: Get stored token
      let storedToken = await api.getToken();
      if (stale()) return;
      log('storedToken:', storedToken ? `${storedToken.substring(0, 30)}... (len=${storedToken.length})` : 'null');

      // API-key mode was REMOVED: stale stored credentials of the dead mode
      // are cleared here so the app lands on the sign-in/guest choice.
      if (storedMethod === 'api_key') {
        log('API-key mode removed — clearing stale stored credentials');
        await api.storeToken(null);
        await api.storeAuthMethod(null);
        storedToken = null;
      }

      // [W86] REFRESH-FIRST BOOT (web parity): the production web refreshes
      // EVERY token_v2 session at startup BEFORE any other call — the server
      // decides freshness (a still-fresh refresh hands back the SAME token).
      // The app previously refreshed only as a best-effort pre-step and
      // swallowed every failure class the same way. Now:
      //   - token_v2-marked credential → refresh is REQUIRED (an unknown-mode
      //     legacy credential upgrades only when not upgrade-declined);
      //   - failure classes land in the web's exact branches (the shared
      //     classifier): dead/rejected → validation below decides; blocked →
      //     KEEP the credential and surface the block (never a guest mint);
      //     conflict (409 family) → mark upgrade-declined (24 h backoff, the
      //     web's marker) and fall to validation; transient → keep, fall to
      //     validation (the token may still be inside its TTL).
      if (storedToken) {
        const storedId = extractUserIdFromToken(storedToken);
        const mode = await readActiveMode();
        const refreshRequired = mode === 'token_v2';
        const upgradeEligible = mode === 'unknown' && !(await isUpgradeDeclined(storedId || 'active'));
        if (refreshRequired || upgradeEligible) {
          try {
            const refreshed = await api.refreshSession();
            if (stale()) return;
            if (refreshed?.token) {
              // W79: OWNERSHIP CHECK — a rotation minted for a different user
              // (cookie-shadowed refresh) must never overwrite the stored
              // credential; discard and let validation decide with the
              // unchanged stored token.
              const mintedId = extractUserIdFromToken(refreshed.token);
              if (mintedId && storedId && mintedId !== storedId) {
                log(`boot: rotation DISCARDED — minted for ${mintedId}, stored is ${storedId}`);
              } else {
                log(`boot: session token rotated (expiresIn=${refreshed.expiresIn ?? 'unknown'})`);
                await api.storeToken(refreshed.token);
                if (stale()) return;
                storedToken = refreshed.token;
                // [W86] the server just PROVED the protocol: a refresh that
                // returns a token (with or without expires_in) is a token_v2
                // rotation — record it beside the credential and for the
                // account slot, and clear any upgrade-declined marker (the
                // web's SS() does exactly this).
                await writeActiveMode('token_v2');
                await clearUpgradeDeclined(storedId || 'active');
                if (storedId) await noteSlotMode(storedId, 'token_v2', refreshed.expiresIn);
                // W81: arm the keepalive from the SERVER's expires_in (the
                // web's TOKEN_SESSION_EXPIRY seed — the only expiry authority).
                sessionKeepalive.note(refreshed.token, refreshed.expiresIn);
              }
            }
          } catch (refreshErr) {
            if (stale()) return;
            // [W86] classify with the web's exact table (NOT blanket-non-fatal):
            const cls = classifyAuthFailure(refreshErr);
            if (cls.kind === 'conflict' && !refreshRequired) {
              // 409 family on an UNKNOWN-mode credential: the legacy/guest
              // upgrade was declined — the web marks 24 h and stops trying.
              await markUpgradeDeclined(storedId || 'active');
              if (storedId) await noteSlotMode(storedId, 'legacy');
              log('boot: refresh conflict — upgrade declined for 24h');
            } else if (cls.kind === 'blocked') {
              // USER_BLOCKED: credential KEPT (the web's block page keeps
              // it); validation below still runs — its guest-absorption is
              // fenced OFF for blocked accounts (the notice carries the
              // block instead of a silent guest mint).
              bootBlockedNotice = true;
              log('boot: USER_BLOCKED — credential kept');
              setSessionError('This account is blocked. Sign-in is preserved; contact z.ai support.');
            } else {
              // All other classes fall through to the UNCHANGED validation,
              // which stays the sole life/death authority — a refresh
              // failure must never itself log the user out.
              log('boot: refresh attempt failed (falling to validation):', refreshErr instanceof Error ? refreshErr.message : String(refreshErr));
            }
          }
        } else {
          // legacy/known-legacy or upgrade-declined: skip the doomed refresh
          // (the web's declined marker exists precisely to stop this noise).
          log('boot: refresh skipped — mode:', mode, 'declined:', !refreshRequired && (await isUpgradeDeclined(storedId || 'active')));
        }
      }

      // Step 3: If we have a stored token, validate it
      if (storedToken) {
        log('Validating stored token via GET /api/v1/auths/ ...');
        try {
          const session = await api.getSession();
          if (stale()) return;
          log('getSession() response:', session ? `role=${session.role} name=${session.name} token=${session.token?.substring(0, 20)}...` : 'null');

          if (session && session.token) {
            // [W82] GUEST-DOWNGRADE ABSORPTION (the cold-revival chain):
            // the gateway NEVER 401s GET /auths/ on a dead/garbage/stale
            // credential — it silently mints a FRESH GUEST session in the
            // response (live-probed: 24h-old JWT, garbage Bearer, and dead
            // Cookie all answer 200 with a new guest id). The W81 boot
            // took the mint as-is: context got the guest mint while storage
            // KEPT the dead real-user token and authMethod='email' — every
            // subsequent request presented the dead credential, 401'd, and
            // the app became unusable (the "12 hours, PC off, cannot even
            // use the app" report — the user's real account token was
            // long-superseded, the mint was the ONLY live credential, and
            // storage never got it). Absorb the downgrade EXPLICITLY:
            //   - the mint becomes the ACTIVE credential (storage follows
            //     context — requests present the live credential);
            //   - the dead real account's row is stale-marked (re-login
            //     offered in the Accounts pane, not silently forgotten);
            //   - the user lands in the app USABLE (guest chat works) with
            //     a session notice instead of a hard wall.
            const storedUserId = extractUserIdFromToken(storedToken);
            let downgrade = session.role === 'guest' && storedMethod !== 'guest' && !!storedUserId;
            // [W86] BLOCKED FENCE: a USER_BLOCKED classification from the
            // boot refresh must never turn into a guest mint (the web routes
            // a blocked account to a block page and KEEPS its credential —
            // the guest-downgrade absorption is only for a genuinely DEAD
            // credential). If the refresh said blocked, a guest role in the
            // resolve is the BLOCK shadow, not a death: keep the stored
            // credential, keep the notice, and do NOT absorb the mint.
            if (downgrade && bootBlockedNotice) {
              log('boot: blocked account resolved as guest — NOT absorbing (credential kept)');
              setSessionError('This account is blocked. Sign-in is preserved; contact z.ai support.');
              log('boot() DONE — blocked account (credential + identity kept)');
              return;
            }
            if (downgrade) {
              log('boot: stored real-user credential DOWNGRADED to guest — absorbing mint');
              await api.storeToken(session.token);
              if (stale()) return;
              clearJar(); // the dead account's cookies must not ride the guest mint
              invalidateCaptchaTokenCache();
              setSessionError(
                'Your sign-in expired — you are using a guest session. Sign in again from the account menu to restore your account.',
              );
            }
            setUser(session);
            setToken(session.token);
            // [W86] a validated REAL-USER resolve proves the credential is a
            // live, server-recognized session — keep the protocol marker in
            // sync (rotation above already wrote token_v2; a skipped/failed
            // rotation leaves it as-is so decoration stays truthful).
            if (!downgrade && session.role !== 'guest') {
              const resolveUserId = extractUserIdFromToken(session.token) || storedUserId;
              if ((await readActiveMode()) === 'unknown' && resolveUserId) {
                // Reaching here unknown-mode means refresh was skipped or
                // 409'd — the credential behaves legacy. Record that.
                if (await isUpgradeDeclined(resolveUserId)) await noteSlotMode(resolveUserId, 'legacy');
              }
            }
            // W81: boot validation is the keepalive's expiry-LEARNING point —
            // the app just performed requests with this credential, so it is
            // alive; poke so the keepalive re-learns mode/expiry (a no-op
            // re-arm while fresh; a real refresh when boot's rotation was
            // unavailable e.g. offline). Guests self-disarm inside (409).
            sessionKeepalive.poke('boot-validated');
            const method = downgrade ? 'guest' : session.role === 'guest' ? 'guest' : 'email';
            setAuthMethodState(method);
            log(`boot() DONE — authenticated as ${method} (role=${session.role}${downgrade ? ', downgraded' : ''})`);
            return;
          } else {
            log('getSession() returned no token — falling through');
          }
        } catch (err) {
          if (stale()) return;
          // [W86] classify the validation failure with the web's table.
          // 401/403 (rejected) stays the definitive path (clear + stale-
          // mark); gateway-coded deaths land the same way; conflicts and
          // transients keep the credential (the web never destroys a
          // session on a mode/protocol conflict or a 429/5xx/transport).
          const cls = classifyAuthFailure(err);
          if (cls.kind === 'rejected' || cls.kind === 'dead') {
            // [W93 mobile port] ROTATE-THEN-RETRY — the web's 401
            // interceptor (oP(): single-flight refresh + ONE retry) NEVER
            // destroys a credential on the first 401. Mobile previously
            // wiped IMMEDIATELY here (never got the Windows W93 fix): an
            // expired JWT (ACCESS_TOKEN_EXPIRED) killed the whole stored
            // credential even though the server-side session record
            // outlives the JWT by days (the W82/W87 research). One rotation
            // attempt with the ownership fence, then re-validate ONCE.
            //
            // [W96 mobile port] THE CHANNEL-VERDICT SPLIT (the Windows
            // overnight cold-boot wipe, same architecture): the rotation's
            // OWN failure class decides —
            //   · rejected/dead (the SERVER refused the rotation) → wipe below
            //   · transient/conflict/channel (the server was NEVER asked:
            //     the refresh died in ~30ms racing the just-woken network
            //     stack) → KEEP the credential: surface a retryable error,
            //     poke the keepalive (its past-TTL ladder retries until the
            //     network returns), and let the next boot/refresh rotate the
            //     still-live session record. No data loss over a race.
            log('getSession() REJECTED — attempting rotation before any wipe:', err instanceof Error ? err.message : String(err));
            let retried = false;
            let rotClass: ReturnType<typeof classifyAuthFailure> | null = null;
            try {
              const rotated = await api.refreshSession();
              if (!stale() && rotated?.token) {
                const rotId = extractUserIdFromToken(rotated.token);
                const storedId = extractUserIdFromToken(storedToken);
                if (!rotId || !storedId || rotId === storedId) {
                  log('boot: rotation succeeded — re-validating with fresh credential');
                  await api.storeToken(rotated.token);
                  storedToken = rotated.token;
                  await writeActiveMode('token_v2');
                  if (storedId) await clearUpgradeDeclined(storedId);
                  if (storedId) await noteSlotMode(storedId, 'token_v2', rotated.expiresIn);
                  sessionKeepalive.note(rotated.token, rotated.expiresIn);
                  retried = true;
                } else {
                  // Cross-account mint: a server answer, but not THIS
                  // credential's death — the fence discarded the wrong
                  // mint. Keep the credential (the web never destroys one
                  // because a DIFFERENT session answered).
                  rotClass = { kind: 'conflict', code: 'OWNERSHIP_FENCE' };
                }
              } else if (!stale()) {
                log('boot: rotation attempt returned no token');
              }
            } catch (rotErr) {
              if (!stale()) {
                log('boot: rotation attempt failed (recover):', rotErr instanceof Error ? rotErr.message : String(rotErr));
                // [W96] classify HOW it failed. A channel failure (no
                // status/code — the transport died before the wire) never
                // reaches the wipe; only a server verdict may.
                rotClass = classifyAuthFailure(rotErr);
              }
            }
            // [W96] the channel-verdict gate: no server verdict + no
            // successful retry ⇒ death was never proven ⇒ KEEP.
            if (!retried && rotClass && rotClass.kind !== 'rejected' && rotClass.kind !== 'dead') {
              log('boot: rotation failed WITHOUT a server verdict — credential KEPT');
              setSessionError(
                'Could not reach z.ai to refresh your sign-in. Your session is kept — it will retry automatically, or restart the app once you are back online.',
              );
              sessionKeepalive.poke('boot-recover-kept');
              return;
            }
            if (!retried && !rotClass) {
              // Rotation returned no token and never threw: the refresh
              // channel answered without a verdict — same gate, keep it.
              log('boot: rotation produced no verdict — credential KEPT (no server evidence)');
              setSessionError(
                'Could not refresh your sign-in. Your session is kept — it will retry automatically, or restart the app once you are back online.',
              );
              sessionKeepalive.poke('boot-recover-kept');
              return;
            }
            if (retried) {
              // Re-validate ONCE with the fresh credential; a retry that
              // ALSO rejects is the server's own definitive death sentence.
              try {
                const retrySession = await api.getSession();
                if (stale()) return;
                const retryGuest = retrySession && retrySession.token &&
                  retrySession.role === 'guest' && storedMethod !== 'guest';
                if (retrySession && retrySession.token && !retryGuest) {
                  log('boot() DONE — recovered via rotate-then-retry (role=' + retrySession.role + ')');
                  setUser(retrySession);
                  setToken(retrySession.token);
                  sessionKeepalive.poke('boot-validated');
                  const method = retrySession.role === 'guest' ? 'guest' : 'email';
                  setAuthMethodState(method);
                  return;
                }
                log('boot: re-validation returned no token');
              } catch (retryErr) {
                if (stale()) return;
                const retryCls = classifyAuthFailure(retryErr);
                log('boot: re-validation failed after rotation (class=' + retryCls.kind + ')');
                if (retryCls.kind !== 'rejected' && retryCls.kind !== 'dead') {
                  // Transient/conflict on the retry: KEEP the credential
                  // (the web leaves it for the next boot; a wipe is data
                  // loss on a network blip mid-recovery).
                  setSessionError(retryErr instanceof Error ? retryErr.message : String(retryErr));
                  sessionKeepalive.poke('boot-recover-kept');
                  return;
                }
              }
            }
            log('getSession() REJECTED (server verdict — wiping):', err instanceof Error ? err.message : String(err));
            log('Clearing stored token + auth_method...');
            await api.storeToken(null);
            if (stale()) return;
            await api.storeAuthMethod(null);
            // [W86] clear the mode marker WITH the credential (the web's
            // vm(): token and marker go together).
            await clearActiveMode();
            // Same hygiene as signOut: the dead session's `token`/WAF cookies
            // (and cached captcha JWT) must not keep flowing on the guest/
            // sign-in requests that follow (repro: expired JWT → boot 401 →
            // jar still answered getCookieHeader with the dead token cookie).
            clearJar();
            invalidateCaptchaTokenCache();
            // [W99] THE SILENT WIPE (mobile twin of the Windows fix): a
            // definitive server rejection wiped the credential but left
            // sessionError null — the app landed on the auth stack with zero
            // indication why. The wipe now always carries user copy so the
            // gate's screens can surface it.
            setSessionError('Your sign-in expired on the server — please sign in again.');
            return;
          }
          if (cls.kind === 'blocked') {
            // Blocked: keep EVERYTHING (credential, marker, context); show
            // the notice. Never a guest mint, never a wipe.
            log('getSession() USER_BLOCKED — credential kept');
            setSessionError('This account is blocked. Sign-in is preserved; contact z.ai support.');
            return;
          }
          // TRANSIENT (offline / timeout / 5xx / DNS / 429) and CONFLICT
          // classes: do NOT clear the stored credentials — a network blip
          // or a protocol conflict on boot must never log the user out.
          // The token stays; the next boot/refresh revalidates.
          log('getSession() FAILED (transient/conflict):', err instanceof Error ? err.message : String(err));
          setSessionError(err instanceof Error ? err.message : String(err));
          return;
        }
      } else {
        log('No stored token — skipping validation');
      }

      // No stored credentials: leave the user unauthenticated so the router
      // can show the sign-in/guest choice instead of silently creating a guest.
      log('boot() DONE — no stored session');
    } catch (err) {
      // Storage layer itself exploded — stay unauthenticated, surface the
      // error, never swallow it into a silent "no session" state.
      log('boot() ERROR:', err instanceof Error ? err.message : String(err));
      if (!stale()) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      // 39-2: every boot resolves the session state (initial load, post-
      // signout re-boot, expired-token recovery) — per-account UI state
      // must reset. Exactly one bump per ACTUAL boot run (single-flight
      // dedupes concurrent callers); a superseded boot leaves both alone.
      if (!stale()) {
        bumpEpoch();
        log('Setting isLoading = false');
        setIsLoading(false);
      }
    }
  }, [bumpEpoch]);

  /** Single-flight boot — re-effect double-mounts, refresh→boot delegation
   * and any concurrent callers share one validation run. */
  const boot = useCallback(() => {
    if (bootInflight.current) return bootInflight.current;
    const p = runBoot().finally(() => {
      if (bootInflight.current === p) bootInflight.current = null;
    });
    bootInflight.current = p;
    return p;
  }, [runBoot]);

  // W81: the keepalive's onExpired routes through THIS provider's boot (the
  // dead-token classification + clean re-login routing live there). Captured
  // once: boot is a STABLE useCallback (its whole dep chain — runBoot →
  // [bumpEpoch] — is stable), so the mount-time closure
  // remains the current boot for the provider's lifetime.
  const runBootRef = useRef(boot);

  const runSignInWithToken = useCallback(async (newToken: string, method: AuthMethod = 'email') => {
    log('signInWithToken() — method:', method, 'token len:', newToken.length);
    // New identity era — any in-flight boot/refresh from the previous one is
    // obsolete and will refuse to apply.
    eraRef.current += 1;
    const era = eraRef.current;
    const stale = () => eraRef.current !== era;
    setSessionError(null);

    await api.storeToken(newToken);
    await api.storeAuthMethod(method);
    log('Token + method stored, calling getSession()...');
    const session = await api.getSession();
    if (stale()) return;
    log('getSession() response:', session ? `role=${session.role}` : 'null');
    // Validate BEFORE applying — a null/empty response previously crashed on
    // `session.token` and left half-applied context state.
    if (!session || !session.token) {
      throw new Error('Sign-in could not be validated — try again.');
    }
    setUser(session);
    setToken(session.token);
    setAuthMethodState(method);
    // Clean identity era: the previous account's session/WAF cookies and
    // cached captcha JWT must not leak into the new session's requests.
    clearJar();
    invalidateCaptchaTokenCache();
    // W81: fresh sign-in — the keepalive learns its credential at the first
    // poke (sign-in responses are FLAT legacy shape: no expires_in — the
    // keepalive's timer arms from the first rotation after validation).
    sessionKeepalive.clearSession();
    sessionKeepalive.poke('sign-in');
    bumpEpoch();
    log('signInWithToken() DONE');
  }, [bumpEpoch]);

  const signInWithToken = useCallback(
    (newToken: string, method?: AuthMethod) => runSignInWithToken(newToken, method),
    [runSignInWithToken],
  );



  const runSignOut = useCallback(async () => {
    log('signOut()');
    // The identity era ends HERE — any boot/refresh/switch resolution that
    // was in flight is void and can no longer resurrect this session.
    eraRef.current += 1;
    const era = eraRef.current;
    const stale = () => eraRef.current !== era;
    try { await api.signout(); } catch { log('signout() API call failed (ignored)'); }
    if (stale()) return; // a sign-in began while signout was on the wire — it owns storage now
    await api.storeToken(null);
    await api.storeAuthMethod(null);
    // [W86] the web's vm(): the mode marker goes WITH the credential (never
    // leave a marker without its credential — a stale marker would decorate
    // the next session's requests with the dead protocol).
    await clearActiveMode();
    // The signed-out account's `token` cookie + WAF cookies (and its cached
    // captcha JWT) must not leak into the next session's requests.
    clearJar();
    invalidateCaptchaTokenCache();
    // W81: the keepalive dies with the identity — no rotation, no timer,
    // no mid-run re-login routing from a session that no longer exists.
    sessionKeepalive.clearSession();
    setUser(null);
    setToken(null);
    setAuthMethodState(null);
    setSessionError(null);
    log('signOut() — cleared, re-booting...');
    setIsLoading(true);
    // Drop any in-flight pre-signout boot — the re-boot must re-read the
    // cleared storage, not join the stale run's promise.
    bootInflight.current = null;
    await boot();
  }, [user, boot]);

  const signOut = useCallback(() => runSignOut(), [runSignOut]);

  const runRefresh = useCallback(async () => {
    log('refresh() START');
    const era = eraRef.current;
    const stale = () => eraRef.current !== era;
    try {
      // W77: refresh-first — this is the AuthWebView onClose / foreground
      // pull path; rotating the token here keeps a still-valid-but-aging
      // credential fresh. Non-fatal by contract (boot owns classification).
      try {
        const refreshed = await api.refreshSession();
        if (!stale() && refreshed?.token) {
          // W79: OWNERSHIP CHECK — same guard as boot: a mint for another
          // user id is discarded; the stored credential stays untouched.
          const active = await api.getToken();
          const mintedId = extractUserIdFromToken(refreshed.token);
          const activeId = active ? extractUserIdFromToken(active) : '';
          if (mintedId && activeId && mintedId !== activeId) {
            log(`refresh: rotation DISCARDED — minted for ${mintedId}, active is ${activeId}`);
          } else {
            log(`refresh: session token rotated (expiresIn=${refreshed.expiresIn ?? 'unknown'})`);
            await api.storeToken(refreshed.token);
            // [W86] SS()-parity: record the proven protocol beside the
            // credential + slot; clear any declined marker.
            await writeActiveMode('token_v2');
            const rotatedId = extractUserIdFromToken(refreshed.token) || activeId;
            if (rotatedId) {
              await clearUpgradeDeclined(rotatedId);
              await noteSlotMode(rotatedId, 'token_v2', refreshed.expiresIn);
            }
            // W81: keep the keepalive armed from the server's TTL.
            sessionKeepalive.note(refreshed.token, refreshed.expiresIn);
          }
        }
      } catch (refreshErr) {
        if (!stale()) log('refresh: rotation attempt failed (non-fatal):', refreshErr instanceof Error ? refreshErr.message : String(refreshErr));
      }

      log('refresh() — calling getSession()...');
      const session = await api.getSession();
      if (stale()) return;
      log('refresh() — getSession() response:', session ? `role=${session.role} token=${session.token?.substring(0, 20)}...` : 'null');
      if (session && session.token) {
        // [W82] Guest-downgrade absorption on the refresh path too (same
        // semantics as boot): a real-user session that the gateway answers
        // with a guest mint is a dead stored credential — absorb the mint
        // into storage (requests must present the LIVE credential) and
        // stale-mark the real account's row for re-login. The W81 code
        // applied the guest mint to context while storage kept the dead
        // real-user token — every subsequent request 401'd.
        const prevMethod = await api.getAuthMethod();
        const prevToken = await api.getToken();
        const prevUserId = prevToken ? extractUserIdFromToken(prevToken) : '';
        const downgrade = session.role === 'guest' && prevMethod !== 'guest' && !!prevUserId;
        if (downgrade) {
          log('refresh: real-user credential DOWNGRADED to guest — absorbing mint');
          await api.storeToken(session.token);
          if (stale()) return;
          clearJar();
          invalidateCaptchaTokenCache();
        }
        setUser(session);
        setToken(session.token);
        const method = downgrade ? 'guest' : session.role === 'guest' ? 'guest' : 'email';
        setAuthMethodState(method);
        setSessionError(downgrade
          ? 'Your sign-in expired — you are using a guest session. Sign in again from the account menu to restore your account.'
          : null);
        // W81: expiry-learning on the auth-sheet close path too.
        sessionKeepalive.poke('refresh-validated');
        log('refresh() DONE — session updated');
      } else {
        log('refresh() — no session in response, re-booting...');
        await boot();
      }
    } catch (err) {
      if (stale()) return;
      log('refresh() FAILED:', err instanceof Error ? err.message : String(err));
      // boot() classifies 401/403 (clean logout) vs transient (token kept,
      // sessionError surfaced) — no half-authed state in either branch.
      log('refresh() — re-booting...');
      await boot();
    }
  }, [boot]);

  /** Single-flight refresh — concurrent 401-driven/AuthBottomSheet-onClose
   * refreshes share one validation; an in-flight boot subsumes it. */
  const refresh = useCallback(() => {
    if (bootInflight.current) return bootInflight.current;
    if (refreshInflight.current) return refreshInflight.current;
    const p = runRefresh().finally(() => {
      if (refreshInflight.current === p) refreshInflight.current = null;
    });
    refreshInflight.current = p;
    return p;
  }, [runRefresh]);

  useEffect(() => {
    log('SessionProvider mounted — calling boot()');
    boot();
  }, [boot]);

  const value = useMemo<SessionContextValue>(() => ({
    user, token, authMethod,
    isLoading,
    isAuthenticated: !!user && user.role !== 'guest',
    isGuest: !!user && user.role === 'guest',
    sessionEpoch,
    sessionError,
    signInWithToken,
    signOut,
    refresh,
  }), [user, token, authMethod, isLoading, sessionEpoch, sessionError, signInWithToken, signOut, refresh]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
