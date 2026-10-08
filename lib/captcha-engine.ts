/**
 * Captcha engine bridge — BN()-parity silent token pre-fetch (R1 §19.17).
 *
 * The web runs `oc = await BN()` before EVERY chat completion when
 * features.enable_captcha is true, attaching a fresh Aliyun captcha_verify_param
 * to each request. Low-risk browser sessions pass Aliyun's smart verification
 * with NO visible UI; the slider only appears for suspicious sessions.
 *
 * This module + CaptchaEngineView reproduce that on mobile:
 *   - a MINIMAL local page (origin chat.z.ai via baseUrl, NO site SPA) runs
 *     the Aliyun SDK only — the full chat.z.ai web app is never loaded, so
 *     the engine no longer renders the site's own markdown/React tree (the
 *     old double-rendering memory hog);
 *   - the engine is LAZY: it mounts only when a token is actually needed
 *     (ensureEngineActive) and tears back down after an idle window —
 *     never always-open;
 *   - the chat completion itself is sent NATIVELY (lib/chat-api.ts XHR)
 *     with the harvested cookie jar + device id; the page exists only to
 *     mint tokens (user directive: token via page, request via API);
 *   - `requestCaptchaToken()` is awaited in handleSend (parallel with chat
 *     creation). Cache hit → resolves instantly. Miss → boot engine + on-
 *     demand mint; null after the timeout means the send goes out WITHOUT a
 *     token and the server's FRONTEND_CAPTCHA_REQUIRED drives the visible
 *     CaptchaModal path (R2 §6.3);
 *   - CHALLENGE MODE: when the risk engine answers a mint with a visible
 *     slider (popup probe reports a visible panel) instead of an auto-pass,
 *     the engine stops stalling sends for 5 minutes — requestCaptchaToken
 *     resolves null immediately and only retries a real mint every 5 min to
 *     test whether the risk score recovered (cookies aging helps).
 *
 * Tokens are SINGLE-USE server-side: the cache holds at most one and is
 * drained on use. The mint ladder lives in the page (lib/captcha-web.ts);
 * a wedge (no popup after trigger) surfaces as captcha_error → engine reload.
 */

import { notePageCookies } from './cookie-jar';
import { setWebviewDeviceId } from './device-id';

export interface EngineEvent {
  type:
    | 'log'
    | /** Bridge installed (cookie harvest + SDK boot run independently). */
    'bridge_ready'
    | 'captcha_ready'
    | 'captcha_success'
    | 'captcha_error'
    | 'popup_state'
    /** A REAL interactive challenge just rendered in the (hidden) engine
     * page (MutationObserver on the SDK's popup DOM, captcha-web.ts). The
     * chat screen surfaces the engine WebView fullscreen for in-place
     * solving (silent-solve UX, Task 16). */
    | 'challenge_visible'
    | 'cookies'
    /** The page's own ARMS _arms_uid (R1 §15.3) — native requests adopt it. */
    | 'device_id'
    /** Legacy page-context completion events — transport REMOVED (native
     * sends). Kept in the type for tolerance; handleEngineEvent ignores them. */
    | 'send_debug'
    | 'send_status'
    | 'send_chunk'
    | 'send_done'
    | 'send_error'
    /** X-FE-Version scraped from the live page's root HTML (FE-VERSION parity). */
    | 'fe_version';
  level?: string;
  text?: string;
  captchaVerifyParam?: string;
  message?: string;
  panelFound?: boolean;
  popupVisible?: boolean;
  width?: number;
  height?: number;
  detail?: string;
  /** JS-visible session/WAF cookies harvested from the page (session parity). */
  cookie?: string;
  /** device_id value. */
  value?: string;
  /** Completion transport correlation id. */
  reqId?: string;
  /** HTTP status of the page-context fetch. */
  status?: number;
  /** X-FE-Version scraped from the live page's root HTML (fe_version). */
  version?: string;
}

interface PendingRequest {
  resolve: (token: string | null) => void;
  timer: ReturnType<typeof setTimeout>;
  kicked: boolean;
}

const CHALLENGE_RETRY_MS = 300_000; // re-test the risk engine every 5 min
/** FRESH-TOKEN GUARD — the operative cache-drain bound: Aliyun verify params
 * are SINGLE-USE ("each token can only be verified once — reuse returns
 * F008"). A cached token older than this is discarded and re-minted instead
 * of replayed; mints are cheap and a stale/over-age param is a guaranteed
 * server reject. Replaces the legacy 100s cache TTL as the drain threshold. */
const FRESH_TOKEN_MAX_AGE_MS = 60_000;

let engineReady = false;
/** True once the page's bridge reports installed (cookie harvest live, the
 * page can take mint kicks). With native-only completions this no longer
 * gates a send transport — it only signals the page booted far enough to
 * accept `__rnCaptchaRequestToken` injections. */
let pageBridgeReady = false;
let pending: PendingRequest | null = null;
/** The in-flight mint promise (F3 dedupe): concurrent callers await THIS
 * instead of getting an instant null while a mint is already running. */
let pendingPromise: Promise<string | null> | null = null;
let kickHandler: (() => void) | null = null;
let reloadHandler: (() => void) | null = null;
/** Invoked on 'challenge_visible' — CaptchaEngineView forwards it to the
 * chat screen, which flips the engine WebView fullscreen (in-place solve). */
let challengeVisibleHandler: (() => void) | null = null;
/** Invoked on a captcha_success with NO waiter (late auto-pass after the
 * park timeout — the T4-stall class: token landed but nobody retried).
 * Registered by the chat screen so the parked turn retries silently. */
let silentTokenHandler: ((captchaVerifyParam: string) => void) | null = null;
let cachedToken: string | null = null;
let cachedAt = 0;
let challengeMode = false;
let challengeSince = 0;
/** Task 20 FIX 1: captcha_ready now ALSO fires at idle boot (captcha-web.ts
 * engine branch) AND from every mint's getInstance re-init. The boot-time
 * pre-warm must therefore be scheduled ONCE per page generation — without
 * this guard each mint's own captcha_ready would schedule another mint →
 * infinite background mint loop (previously dead code: engineReady was never
 * true). Reset in markEngineRestarted so a fresh page pre-warms again. */
let prewarmed = false;
/** Latest X-FE-Version scraped from the live z.ai page's root HTML. Null
 * until the first scrape lands; callers fall back to the bundled ZAI_FE_VERSION.
 * Survives engine restarts — the site version does not change per reload. */
let zaiFeVersion: string | null = null;

/** Live X-FE-Version from the engine page (null until scraped once). */
export function getFeVersion(): string | null {
  return zaiFeVersion;
}

// ─── Native FE-version boot scrape (R2 §9.3) ─────────────────────────────
//
// The lazy engine WebView may still be DOWN when the first completions XHR
// needs X-FE-Version (the version gate is validated BEFORE the signature,
// R2 §9.2 — a stale constant yields in-stream 426). The engine page's
// same-origin scrape (fe_version events) is the primary source, but it only
// runs once a page exists; this boot scrape covers the gap NATIVELY: RN
// fetch rides the OS network stack and is NOT CORS-restricted, so unlike a
// plain browser the cross-origin root-HTML read succeeds even before any
// WebView has booted (simpler than the Electron case, which needs
// webSecurity off). One shared in-flight promise, idempotent, never throws.
// Cost: one ~100-300 KB HTML fetch per app run, only while zaiFeVersion
// is still null — both writers (this + the page's fe_version events)
// converge on the same field, first writer wins, no conflict.

let feScrapePromise: Promise<string | null> | null = null;

/** Scrape X-FE-Version from the live chat.z.ai root HTML (native fetch).
 *  Resolves the stored version; null when unavailable. Idempotent — a
 *  successful scrape short-circuits future calls. */
export function scrapeFeVersionFromRoot(): Promise<string | null> {
  if (zaiFeVersion) return Promise.resolve(zaiFeVersion);
  if (feScrapePromise) return feScrapePromise;
  // RN analog of the web's SSR guard: Hermes always has fetch, but stay
  // safe if this module ever evaluates in a fetch-less context.
  if (typeof fetch !== 'function') return Promise.resolve(null);
  feScrapePromise = (async () => {
    let found: string | null = null;
    try {
      // credentials:'omit' — cookies are irrelevant to reading the markup,
      // and RN/iOS would otherwise attach the OS cookie store (R2 §7.5).
      const res = await fetch('https://chat.z.ai/', { credentials: 'omit' });
      if (res.ok) {
        const html = await res.text();
        const m = html.match(/prod-fe-[0-9][0-9.]*/);
        if (m) found = m[0];
      }
    } catch {
      // Offline / network error — the engine WebView's fe_version events
      // remain the authoritative source once a page exists.
    }
    feScrapePromise = null;
    if (found && found !== zaiFeVersion) zaiFeVersion = found;
    return zaiFeVersion;
  })();
  return feScrapePromise;
}

// Boot scrape: deferred so importing this module never blocks. RN evaluates
// this module only inside the app runtime (no SSR/prerender to guard) and
// the guard above covers fetch-less contexts.
setTimeout(() => {
  void scrapeFeVersionFromRoot();
}, 0);

/** True while the visible CaptchaModal owns token minting — the engine stands
 * down (no pre-warm, no background mints, instant nulls) so only ONE captcha
 * session runs at a time, exactly like the web (one BN() at a time). */
let modalActive = false;

/** Registered by CaptchaEngineView on mount; nulled on unmount. */
export function setEngineHandlers(
  handlers: { kick: () => void; reload: () => void; onChallengeVisible?: () => void } | null,
) {
  kickHandler = handlers ? handlers.kick : null;
  reloadHandler = handlers ? handlers.reload : null;
  challengeVisibleHandler = handlers ? (handlers.onChallengeVisible ?? null) : null;
}

/** Registered by the chat screen (silent-solve UX): a token minted with NO
 * pending waiter (the mint outlived the caller's timeout — the turn parked)
 * is forwarded here so the parked turn can retry without any UI. */
export function setSilentTokenHandler(handler: ((captchaVerifyParam: string) => void) | null): void {
  silentTokenHandler = handler;
}

/** True while the engine's risk session is stuck on a REAL (visible)
 * challenge — the chat screen surfaces the engine fullscreen immediately
 * when parking a turn in this state (the popup is already up). */
export function isChallengeMode(): boolean {
  return challengeMode;
}

/** Task 20 FIX 5: true while a mint request is outstanding (a waiter
 * exists). Cheap flag read — the chat screen uses it so a challenge_visible
 * surfaces the engine fullscreen when a mint is in flight even with no
 * parked turn (the challenge belongs to that mint and needs a solver). */
export function isMintPending(): boolean {
  return pending !== null;
}

// ─── Native-only completions (perf round) ────────────────────────────────
//
// The page-context completion transport (window.__rnSendChat + send_chunk
// bridging) is REMOVED: the chat completion is sent NATIVELY from RN
// (lib/chat-api.ts XHR) with the harvested cookie jar + device id. The
// engine page exists ONLY to mint Aliyun captcha tokens. This also lets the
// engine run a minimal local page (no chat.z.ai SPA = no double markdown
// rendering, no full web app in memory).

/** Called by the chat screen around the visible challenge modal lifecycle. */
export function setModalActive(active: boolean): void {
  modalActive = active;
}

export function isEngineReady(): boolean {
  return engineReady;
}

function resolvePending(token: string | null) {
  const p = pending;
  pending = null;
  if (p) {
    clearTimeout(p.timer);
    p.resolve(token);
  }
}

function kickPage() {
  try {
    kickHandler?.();
  } catch (e) {
  }
}

// ─── Engine lifecycle (lazy + idle, perf round) ─────────────────────────
//
// PERF CONTRACT (user directive): the engine WebView is NOT always open.
// It is a memory hog (a full browser context) and is only needed to mint
// captcha tokens. Lifecycle:
//   - DOWN (default): no WebView mounted at all.
//   - A token request that cannot be served from the fresh-token cache
//     calls ensureEngineActive() → the view mounts the (minimal, SPA-free)
//     page → bridge/SDK boot → mint → deliver/cache.
//   - After a mint settles (success or error) an idle teardown is scheduled:
//     ENGINE_IDLE_TEARDOWN_MS with zero in-flight work tears the WebView
//     back down (dropping page-scoped state — bridge flag, prewarm latch,
//     any cached token, which belongs to the dead page's context).
//   - Teardown never fires while a mint is pending, a challenge is up, or
//     the visible modal owns minting.

const ENGINE_IDLE_TEARDOWN_MS = 90_000;

/** RN-side desire: the engine WebView should exist. Flipped by
 * ensureEngineActive() (up) and the idle teardown (down). */
let engineWanted = false;
let idleTeardownTimer: ReturnType<typeof setTimeout> | null = null;
/** Registered by CaptchaEngineView — mounts/unmounts the WebView. */
let engineActivityListener: ((active: boolean) => void) | null = null;

/** CaptchaEngineView subscribes here; immediately called back with the
 * current desire so a re-mounting view syncs to it. */
export function setEngineActivityListener(
  fn: ((active: boolean) => void) | null,
): void {
  engineActivityListener = fn;
  fn?.(engineWanted);
}

/** Boot the engine on demand: cancels any pending idle teardown and mounts
 * the WebView if it is down. Cheap/idempotent — call before every mint. */
export function ensureEngineActive(): void {
  if (idleTeardownTimer) {
    clearTimeout(idleTeardownTimer);
    idleTeardownTimer = null;
  }
  if (!engineWanted) {
    engineWanted = true;
    engineActivityListener?.(true);
  }
}

/** Idle teardown — fires only when NOTHING is in flight (mint, challenge,
 * modal). Page-scoped state dies with the WebView; the next mint cold-boots
 * a fresh page that pre-warms itself again. */
function scheduleEngineIdleTeardown(delayMs = ENGINE_IDLE_TEARDOWN_MS): void {
  if (idleTeardownTimer) clearTimeout(idleTeardownTimer);
  idleTeardownTimer = setTimeout(() => {
    idleTeardownTimer = null;
    if (pending || pendingPromise || challengeMode || modalActive) {
      // Something is in flight after all — retry on the next settle.
      scheduleEngineIdleTeardown();
      return;
    }
    if (!engineWanted) return;
    engineWanted = false;
    engineReady = false;
    pageBridgeReady = false;
    prewarmed = false;
    // A cached token belongs to the torn-down mint context — drop it (same
    // hygiene as markEngineRestarted: never drain across page generations).
    cachedToken = null;
    cachedAt = 0;
    engineActivityListener?.(false);
  }, delayMs);
}

/** The chat screen (or any owner) unmounted the engine view — reset the
 * desire so a later re-mount starts DOWN instead of inheriting a stale UP. */
export function noteEngineViewGone(): void {
  if (idleTeardownTimer) {
    clearTimeout(idleTeardownTimer);
    idleTeardownTimer = null;
  }
  engineWanted = false;
  engineReady = false;
  pageBridgeReady = false;
  prewarmed = false;
}

/** Background re-mint so the next send finds a fresh cached token — BUT
 * only while the engine is already up (within its idle window). Under the
 * lazy lifecycle we never BOOT the engine just to pre-warm a cache nobody
 * is reading: an idle-down engine stays down, and the next send boots it
 * on demand (ensureEngineActive in requestCaptchaToken). */
function scheduleBackgroundMint(delayMs: number) {
  setTimeout(() => {
    if (pending || pendingPromise || challengeMode || modalActive) return;
    if (!engineWanted) return; // idle-down — no pre-warm boot
    // OVER-MINT GUARD (live forensics): one send used to chain TWO refills —
    // the post-delivery 250ms refill PLUS the 600ms boot-prewarm (the boot
    // prewarm is skipped when a send's pending already exists, so the
    // latch armed at the mint's own getInstance captcha_ready instead) —
    // and each refill minted a SINGLE-USE token that was either overwritten
    // by the next mint or left to go stale past FRESH_TOKEN_MAX_AGE. Real
    // Aliyun round-trips for tokens nobody consumes (LimitFlow risk). A
    // staged fresh token means the next send is ALREADY instant — minting
    // another only burns it.
    if (cachedToken) return;
    if (engineReady) kickPage();
  }, delayMs);
}

/** Entry point for every postMessage from the engine WebView. */
export function handleEngineEvent(raw: string): void {
  let msg: EngineEvent;
  try {
    msg = JSON.parse(raw) as EngineEvent;
  } catch {
    return;
  }
  switch (msg.type) {
    case 'log':
      return;
    case 'bridge_ready':
      if (!pageBridgeReady) {
      }
      pageBridgeReady = true;
      return;
    case 'captcha_ready':
      if (!engineReady) {
        engineReady = true;
      }
      // The bridge installs before content load — captcha_ready implies it.
      pageBridgeReady = true;
      // A request may have arrived while the page was still booting.
      if (pending && !pending.kicked) {
        pending.kicked = true;
        kickPage();
      } else if (!pending && !challengeMode && !modalActive && !prewarmed) {
        // Pre-warm: mint one token now so a send within the idle window is
        // instant. Task 20: ONCE per page generation (see `prewarmed`) —
        // captcha_ready also fires from every mint's getInstance re-init,
        // and without the guard each mint would schedule the next → infinite
        // mint loop.
        prewarmed = true;
        scheduleBackgroundMint(600);
      }
      return;
    case 'captcha_success':
      if (msg.captchaVerifyParam) {
        // Task 20 FIX 2: a solve just completed — the challenge is OVER.
        // challengeMode was a 5-minute one-way latch (reset only by the 5-min
        // elapse or a render-crash), so one challenge — or one observer false
        // positive — locked sends out of mints for 5 minutes even after a
        // clean auto-pass.
        challengeMode = false;
        if (pending) {
          // Task 20 FIX 4 (single-use hygiene): the token is delivered to the
          // waiter and consumed by its (native) send. Do NOT also cache a
          // delivered token — caching it invited replaying a spent param
          // (Aliyun F008).
          resolvePending(msg.captchaVerifyParam);
          // The cache is now empty; while the engine stays up (idle window)
          // re-mint in the background so the next send is instant.
          scheduleBackgroundMint(250);
        } else {
          // No waiter: cache it (the 60s fresh guard bounds its reuse) and
          // hand it to the silent handler so a parked turn retries with
          // zero UI (T4-stall class).
          cachedToken = msg.captchaVerifyParam;
          cachedAt = Date.now();
          // LATE AUTO-PASS (silent-solve UX, Task 16): nobody is waiting —
          // the caller's mint timeout already resolved null and parked the
          // turn (T4 stall: token landed but nobody retried).
          try {
            silentTokenHandler?.(msg.captchaVerifyParam);
          } catch {}
        }
      }
      // The mint settled — arm the idle teardown (no-op re-arm if work is
      // still in flight; the teardown reschedules itself in that case).
      scheduleEngineIdleTeardown();
      return;
    case 'captcha_error':
      if (pending) {
        resolvePending(null);
        // A wedged page (no popup after trigger) can't mint — fresh page next
        // time. Reload is safe now: nothing streams through the page anymore
        // (native-only completions).
        pageBridgeReady = false; // the page about to be replaced loses the bridge
        // The cached token belongs to the OLD document — draining it into
        // the reload's fresh context would replay a foreign-context param.
        // Mirror markEngineRestarted so the fresh page re-mints from scratch.
        cachedToken = null;
        cachedAt = 0;
        engineReady = false;
        try {
          reloadHandler?.();
        } catch {}
      }
      // The mint attempt failed — arm the idle teardown so a persistently
      // failing engine still goes idle instead of squatting in memory.
      scheduleEngineIdleTeardown();
      return;
    case 'popup_state':
      if (msg.panelFound && msg.popupVisible && !challengeMode) {
        // The risk engine answered the mint with a real slider. Nobody can
        // solve it inside the hidden engine — stop stalling sends.
        challengeMode = true;
        challengeSince = Date.now();
      }
      return;
    case 'challenge_visible':
      // A REAL interactive challenge just rendered in the hidden engine page
      // (MutationObserver, beats the interval probes by seconds). Same
      // terminal signal as the popup_state panelFound path: challenge mode
      // on — AND the chat screen surfaces THIS webview fullscreen so the
      // user solves it in-place (no second mint context).
      if (!challengeMode) {
        challengeMode = true;
        challengeSince = Date.now();
      }
      try {
        challengeVisibleHandler?.();
      } catch {}
      return;
    case 'cookies':
      // Session parity: merge the page's JS-visible WAF/session cookies so
      // native chat requests carry the same context (lib/cookie-jar.ts).
      if (msg.cookie) {
        notePageCookies(msg.cookie);
      }
      return;
    case 'device_id':
      // R1 §15.3: the page's ARMS _arms_uid IS the web's X-Device-ID. Adopt it
      // so native fallback requests present the WebView session's identity.
      if (msg.value) {
        setWebviewDeviceId(msg.value);
      }
      return;
    case 'send_debug':
      // Legacy page-context transport events — the transport was removed
      // (native-only completions). Tolerate and ignore.
      return;
    case 'send_status':
    case 'send_chunk':
    case 'send_done':
    case 'send_error':
      return;
    case 'fe_version':
      // FE-VERSION parity: the live site's deployed bundle version, scraped
      // by the minimal engine page's one-shot root-HTML fetch (buildBridgeJS
      // scrapeFe). Consumed via getFeVersion() by the native transport in
      // lib/chat-api.ts so a stale bundled constant can never trip the
      // server's version gate (426-class responses).
      if (msg.version && msg.version !== zaiFeVersion) {
        zaiFeVersion = msg.version;
      }
      return;
  }
}

/** F3: await an in-flight mint started by another caller. Each caller's own
 * timeout still applies — if it elapses first the caller gets null (the
 * shared mint keeps running; its result still lands in the cache). If the
 * shared mint resolves null/fails, every waiter gets null. */
function awaitSharedMint(shared: Promise<string | null>, timeoutMs: number): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve(null);
      }
    }, timeoutMs);
    shared.then(
      (token) => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(token);
        }
      },
      () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(null);
        }
      },
    );
  });
}

/** Cold-start mint budget: the lazy engine may boot from zero (WebView
 * mount → local page → bridge → AliyunCaptcha.js CDN load → SDK init →
 * mint). A cold mint therefore gets a longer budget than the legacy warm
 * default — the send waits instead of going out token-less. */
const COLD_START_MINT_TIMEOUT_MS = 20_000;
const WARM_MINT_TIMEOUT_MS = 8_000;

/**
 * BN()-parity: a captcha token for the outgoing request.
 *
 * Order of preference:
 *   1. fresh cached token (pre-warmed / background-minted) — instant;
 *   2. on-demand mint from the hidden engine — boots the engine first when
 *      it is idle-down (lazy lifecycle) and resolves within the timeout;
 *   3. null — send without a token; the reactive modal path covers it.
 *
 * Deduped: concurrent callers share the in-flight mint (each wrapped with
 * its own timeout; a null/failing shared mint yields null to all).
 */
export function requestCaptchaToken(timeoutMs?: number): Promise<string | null> {
  // F3: honor the dedupe contract — join the in-flight mint instead of
  // answering null while someone else's mint is already running.
  if (pendingPromise) return awaitSharedMint(pendingPromise, timeoutMs ?? WARM_MINT_TIMEOUT_MS);
  // The visible modal owns minting while it is open — don't double-run.
  if (modalActive) return Promise.resolve(null);
  // 1. Single-use cache hit — drain and, while the engine is up, re-mint in
  // the background. With native-only completions the drain no longer depends
  // on the page bridge: the token rides the native request.
  if (cachedToken) {
    const ageMs = Date.now() - cachedAt;
    if (ageMs <= FRESH_TOKEN_MAX_AGE_MS) {
      const token = cachedToken;
      cachedToken = null;
      cachedAt = 0;
      scheduleBackgroundMint(250);
      return Promise.resolve(token);
    }
    // FRESH-TOKEN GUARD: single-use param older than 60s — discard and
    // re-mint instead of replaying a stale token the server would reject.
    cachedToken = null;
    cachedAt = 0;
  }
  // 2b. Challenge mode: the engine's risk session is being asked to slide.
  // Don't stall the send — but periodically test whether the score recovered.
  if (challengeMode && Date.now() - challengeSince < CHALLENGE_RETRY_MS) {
    return Promise.resolve(null);
  }
  if (challengeMode) {
    challengeMode = false;
  }
  // 2a. On-demand mint. LAZY LIFECYCLE: boot the engine if it is down; a
  // cold boot eats into the mint budget, so cold starts get a longer default
  // timeout unless the caller pinned one explicitly.
  const coldStart = !engineWanted;
  ensureEngineActive();
  const budget = timeoutMs ?? (coldStart ? COLD_START_MINT_TIMEOUT_MS : WARM_MINT_TIMEOUT_MS);
  const mint = new Promise<string | null>((resolve) => {
    pending = { resolve, timer: setTimeout(() => resolvePending(null), budget), kicked: false };
    if (pageBridgeReady) {
      // Task 20 FIX 1: kick on pageBridgeReady, NOT engineReady — the old
      // engineReady-only gate joined the boot deadlock (engineReady is set
      // only by captcha_ready, which the idle page never posted). With the
      // bridge up, kicking is safe even pre-SDK: the page's own
      // __rnCaptchaRequestToken defers the actual init via ensureSDK.
      pending.kicked = true;
      kickPage();
    }
    // else: the captcha_ready handler kicks when the page finishes booting.
  });
  pendingPromise = mint;
  void mint.then(
    () => {
      if (pendingPromise === mint) pendingPromise = null;
    },
    () => {
      if (pendingPromise === mint) pendingPromise = null;
    },
  );
  return mint;
}

/** Engine page restarted (crash/reload) — ready state and cached risk context
 * are stale until the new page reports captcha_ready. The engine stays UP
 * (the view re-renders a fresh page via its epoch key); only page-scoped
 * state is dropped. */
export function markEngineRestarted(): void {
  engineReady = false;
  pageBridgeReady = false;
  cachedToken = null;
  cachedAt = 0;
  challengeMode = false;
  prewarmed = false; // fresh page → fresh idle-boot captcha_ready → one pre-warm
  if (pending) resolvePending(null);
  ensureEngineActive(); // the fresh page must not be immediately torn down
}
