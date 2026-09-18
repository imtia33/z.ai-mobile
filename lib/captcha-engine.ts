/**
 * Captcha engine bridge — BN()-parity silent token pre-fetch (R1 §19.17).
 *
 * The web runs `oc = await BN()` before EVERY chat completion when
 * features.enable_captcha is true, attaching a fresh Aliyun captcha_verify_param
 * to each request. Low-risk browser sessions pass Aliyun's smart verification
 * with NO visible UI; the slider only appears for suspicious sessions.
 *
 * This module + CaptchaEngineView reproduce that on mobile:
 *   - a hidden (off-screen, real-viewport) WebView permanently runs the real
 *     chat.z.ai page + Aliyun SDK — the SDK's risk signal collection sees a
 *     genuine chat.z.ai browser context, and its cookies/storage persist;
 *   - the engine PRE-WARMS one token as soon as the page reports captcha_ready
 *     (minted = silently auto-passed) and re-mints in the background after each
 *     cache hit, so sends are instant — the web's per-send BN() latency hidden;
 *   - `requestCaptchaToken()` is awaited in handleSend (parallel with chat
 *     creation). Cache hit → resolves instantly. Miss → on-demand mint; null
 *     after the timeout means the send goes out WITHOUT a token and the
 *     server's FRONTEND_CAPTCHA_REQUIRED drives the visible CaptchaModal
 *     path (R2 §6.3);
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
    | /** Bridge + send transport installed (independent of the captcha SDK). */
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
    /** Page-context completion transport (auth-parity, msg-13). */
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
/** True once the page's bridge (+ __rnSendChat transport) reports installed.
 * Deliberately INDEPENDENT of engineReady: a page whose AliyunCaptcha.js
 * never boots can still ISSUE the chat completion in page context — which is
 * the auth-parity property that stops "Captcha verification failed" on
 * tokens minted by the (separate) visible modal webview, because the shared
 * per-origin cookie jar + localStorage make both webviews one browser
 * identity. Gating the transport on captcha SDK readiness (the old bug) sent
 * every request natively whenever the SDK boot flaked — native context ≠
 * mint context → server reject. */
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

// ─── Page-context completion transport (auth-parity, msg-13) ────────────
//
// The completion is issued BY the engine page (the same document that minted
// the captcha token), so the request carries the web's exact context:
// HttpOnly+session cookies, the ARMS _arms_uid device identity, Chrome UA and
// browser-set Origin/Referer. The SSE body is streamed back as send_chunk
// events and fed into chat-api's shared parser. Native XHR remains the
// fallback ONLY when the page cannot take the request before anything was
// injected (engine not ready, bridge down, injection returned ok:false) —
// every post-injection timeout/error settles as 'fail' (surface the error,
// no native resend): the request may already be in flight server-side and a
// page-minted captcha_verify_param is SINGLE-USE — a native duplicate would
// consume it in the wrong context and poison the session.

interface ActiveSend {
  reqId: string;
  gotStatus: boolean;
  settled: boolean;
  aborted: boolean;
  /** Per-send stream stats (Task 16): chunk count + total chunk-text size,
   * logged once when the stream settles 'done' (one line per stream). */
  chunks: number;
  bytes: number;
  startedAt: number;
  onChunk: (text: string) => void;
  onDone: () => void;
  onFail: (err: Error) => void;
  resolve: (outcome: 'completed' | 'preflight-failed') => void;
  watchdog?: ReturnType<typeof setTimeout>;
  detach: () => void;
}

let activeSend: ActiveSend | null = null;
let injectHandler: ((js: string) => void) | null = null;

/** Registered by CaptchaEngineView on mount; nulled on unmount. */
export function setSendHandlers(handlers: { inject: (js: string) => void } | null): void {
  injectHandler = handlers ? handlers.inject : null;
}

function inject(js: string): boolean {
  try {
    if (!injectHandler) return false;
    injectHandler(js);
    return true;
  } catch {
    return false;
  }
}

function settleSend(mode: 'done' | 'fail' | 'preflight', err?: Error): void {
  const s = activeSend;
  if (!s || s.settled) return;
  s.settled = true;
  if (s.watchdog) clearTimeout(s.watchdog);
  activeSend = null;
  s.detach();
  if (mode === 'done') {
    if (s.chunks > 0) {
      console.log(
        `[captcha-engine] stream stats: ${s.chunks} chunks, ${s.bytes} bytes, ${Date.now() - s.startedAt}ms`,
      );
    }
    s.resolve('completed');
    s.onDone();
  } else if (mode === 'fail') {
    s.resolve('completed'); // request already happened — caller must NOT resend natively
    s.onFail(err ?? new Error('page-context stream failed'));
  } else {
    s.resolve('preflight-failed'); // nothing sent — caller falls back to native XHR
  }
}

export interface WebViewSendOptions {
  url: string;
  bodyJson: string;
  signature: string;
  token: string;
  feVersion: string;
  acceptLanguage: string;
  signal?: AbortSignal;
  onChunk: (text: string) => void;
  onDone: () => void;
  onFail: (err: Error) => void;
}

/**
 * Run one chat completion inside the engine page's context. Resolves
 * 'completed' once the transport settled (onDone/onFail already invoked) or
 * 'preflight-failed' when the request never left (caller may retry natively).
 */
export function webviewSendStream(opts: WebViewSendOptions): Promise<'completed' | 'preflight-failed'> {
  return new Promise((resolve) => {
    if (!pageBridgeReady || !injectHandler || activeSend) {
      resolve('preflight-failed');
      return;
    }
    if (opts.signal?.aborted) {
      opts.onDone(); // mirror native onabort → finish()
      resolve('completed');
      return;
    }
    const reqId = `snd_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e9).toString(36)}`;
    const signal = opts.signal;
    const onAbort = () => {
      const s = activeSend;
      if (!s || s.reqId !== reqId) return;
      s.aborted = true;
      inject('window.__rnAbortChat && window.__rnAbortChat(); true;');
      // Native parity: xhr.onabort → finish(). The page's AbortError report
      // (if any) is ignored via the settled flag.
      settleSend('done');
    };
    const detach = () => signal?.removeEventListener?.('abort', onAbort);

    activeSend = {
      reqId,
      gotStatus: false,
      settled: false,
      aborted: false,
      chunks: 0,
      bytes: 0,
      startedAt: Date.now(),
      onChunk: opts.onChunk,
      onDone: opts.onDone,
      onFail: opts.onFail,
      resolve,
      detach,
    };
    // F2: no HTTP status within 12s of the send = page wedged/reloaded. The
    // injections DID depart (an injection failure already settled 'preflight'
    // below), so the fetch may still be in flight server-side → settle 'fail'
    // (surface the error, NO native resend). A native duplicate here would
    // double-spend the same single-use captcha_verify_param (Aliyun F008) and
    // consume it in the wrong browser context (server: "Captcha verification
    // failed") — web parity: a dead page fetch surfaces an error.
    activeSend.watchdog = setTimeout(() => {
      const s = activeSend;
      if (s && s.reqId === reqId && !s.gotStatus) {
        console.log('[captcha-engine] send watchdog — no page response after injection; failing (no native resend)');
        settleSend('fail', new Error('Page send timed out before any response — it may still be in flight; please retry.'));
      }
    }, 12_000);
    signal?.addEventListener?.('abort', onAbort);

    // Chunked body injection (injectJavaScript = one IPC call per string).
    const CHUNK = 30_000;
    for (let i = 0; i < opts.bodyJson.length; i += CHUNK) {
      inject(`window.__rnChatBodyAppend(${JSON.stringify(opts.bodyJson.slice(i, i + CHUNK))}); true;`);
    }
    const meta = {
      reqId,
      url: opts.url,
      token: opts.token,
      sig: opts.signature,
      feVersion: opts.feVersion,
      acceptLanguage: opts.acceptLanguage,
    };
    const ok = inject(`window.__rnSendChat(${JSON.stringify(meta)}); true;`);
    if (!ok) {
      console.log('[captcha-engine] send injection failed — preflight fail');
      settleSend('preflight');
    }
  });
}

/** Called by the chat screen around the visible challenge modal lifecycle. */
export function setModalActive(active: boolean): void {
  modalActive = active;
}

export function isEngineReady(): boolean {
  return engineReady;
}

/** The page can take page-context completion requests (bridge installed). */
export function isPageBridgeReady(): boolean {
  return pageBridgeReady;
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
    console.log('[captcha-engine] kick failed:', e);
  }
}

/** Background re-mint so the next send always finds a fresh cached token. */
function scheduleBackgroundMint(delayMs: number) {
  setTimeout(() => {
    if (!pending && engineReady && !challengeMode && !modalActive) kickPage();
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
      console.log(`[captcha-engine][${msg.level ?? 'log'}] ${msg.text ?? ''}`);
      return;
    case 'bridge_ready':
      if (!pageBridgeReady) {
        console.log('[captcha-engine] page bridge ready — page-context sends available');
      }
      pageBridgeReady = true;
      return;
    case 'captcha_ready':
      if (!engineReady) {
        engineReady = true;
        console.log('[captcha-engine] ready — silent token mints available');
      }
      // The bridge installs before content load — captcha_ready implies it.
      pageBridgeReady = true;
      // A request may have arrived while the page was still booting.
      if (pending && !pending.kicked) {
        pending.kicked = true;
        kickPage();
      } else if (!pending && !challengeMode && !modalActive && !prewarmed) {
        // Pre-warm: mint one token now so the first send is instant.
        // Task 20: ONCE per page generation (see `prewarmed`) — captcha_ready
        // also fires from every mint's getInstance re-init, and without the
        // guard each mint would schedule the next → infinite mint loop.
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
          // waiter and consumed by its send. Do NOT also cache a delivered
          // token — caching it invited replaying a spent param (Aliyun F008).
          console.log('[captcha-engine] token minted — delivered to pending waiter');
          resolvePending(msg.captchaVerifyParam);
          // The cache is now empty; keep the next send instant by re-minting
          // in the background (same contract as the cache-hit drain path).
          scheduleBackgroundMint(250);
        } else {
          // No waiter: cache it (the 60s fresh guard bounds its reuse) and,
          // when no page-context send is active, hand it to the silent
          // handler so a parked turn retries with zero UI (T4-stall class).
          cachedToken = msg.captchaVerifyParam;
          cachedAt = Date.now();
          console.log('[captcha-engine] token minted (cached for next send)');
          if (!activeSend) {
            // LATE AUTO-PASS (silent-solve UX, Task 16): nobody is waiting —
            // the caller's mint timeout already resolved null and parked the
            // turn (T4 stall: token landed but nobody retried).
            console.log('[captcha-engine] late token with no waiter — silent retry path');
            try {
              silentTokenHandler?.(msg.captchaVerifyParam);
            } catch {}
          }
        }
      }
      return;
    case 'captcha_error':
      console.log('[captcha-engine][error]', msg.message ?? '');
      if (pending) {
        resolvePending(null);
        // A wedged page (no popup after trigger) can't mint — fresh page next
        // time. NEVER reload mid-stream: the page is the completion transport
        // and a remount would kill an active SSE request.
        if (!activeSend) {
          pageBridgeReady = false; // the page about to be replaced loses the bridge
          // F4: the cached token belongs to the OLD document — draining it
          // into the reload's dead bridge would push the next send onto the
          // native fallback WITH the param (forbidden). Mirror
          // markEngineRestarted so the fresh page re-mints from scratch.
          cachedToken = null;
          cachedAt = 0;
          engineReady = false;
          try {
            reloadHandler?.();
          } catch {}
        }
      }
      return;
    case 'popup_state':
      console.log(
        `[captcha-engine][popup] panelFound=${msg.panelFound} visible=${msg.popupVisible}` +
          (msg.detail ? ` — ${msg.detail}` : ''),
      );
      if (msg.panelFound && msg.popupVisible && !challengeMode) {
        // The risk engine answered the mint with a real slider. Nobody can
        // solve it inside the hidden engine — stop stalling sends.
        challengeMode = true;
        challengeSince = Date.now();
        console.log('[captcha-engine] slider demanded — challenge mode on (retry in 5 min)');
      }
      return;
    case 'challenge_visible':
      // A REAL interactive challenge just rendered in the hidden engine page
      // (MutationObserver, beats the interval probes by seconds). Same
      // terminal signal as the popup_state panelFound path: challenge mode
      // on — AND the chat screen surfaces THIS webview fullscreen so the
      // user solves it in-place (no second mint context).
      console.log('[captcha-engine] challenge visible — surfacing engine fullscreen');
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
        console.log('[captcha-engine] device id adopted from page (R1 §15.3)');
      }
      return;
    case 'send_debug':
      console.log(`[captcha-engine][send] ${msg.text ?? ''}`);
      return;
    case 'send_status':
      if (activeSend && activeSend.reqId === msg.reqId) {
        activeSend.gotStatus = true;
        if (activeSend.watchdog) {
          clearTimeout(activeSend.watchdog);
          activeSend.watchdog = undefined;
        }
        console.log(`[captcha-engine] page-context fetch status ${msg.status}`);
      }
      return;
    case 'send_chunk':
      if (activeSend && activeSend.reqId === msg.reqId && !activeSend.settled) {
        activeSend.chunks += 1;
        activeSend.bytes += (msg.text ?? '').length;
        activeSend.onChunk(msg.text ?? '');
      }
      return;
    case 'send_done':
      if (activeSend && activeSend.reqId === msg.reqId) {
        settleSend('done');
      }
      return;
    case 'fe_version':
      // FE-VERSION parity: the live page's deployed bundle version, scraped
      // once per page load (buildBridgeJS). Consumed via getFeVersion() by
      // BOTH transports in lib/chat-api.ts so a stale bundled constant can
      // never trip the server's version gate (426-class responses).
      if (msg.version && msg.version !== zaiFeVersion) {
        zaiFeVersion = msg.version;
        console.log('[captcha-engine] X-FE-Version scraped from live page:', zaiFeVersion);
      }
      return;
    case 'send_error': {
      const s = activeSend;
      if (s && s.reqId === msg.reqId && !s.settled) {
        const m = msg.message ?? 'page fetch failed';
        if (s.aborted || m === '__ABORTED__') {
          settleSend('done');
        } else {
          // F2: post-injection page error (any status) — the fetch was issued
          // by the page (or died with it) and may have reached the server.
          // Settle 'fail' to surface the error; NEVER route the caller to a
          // native resend with the same single-use captcha param.
          console.log('[captcha-engine] page send failed — surfacing error (no native resend):', m);
          settleSend('fail', new Error(m));
        }
      }
      return;
    }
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

/**
 * BN()-parity: a captcha token for the outgoing request.
 *
 * Order of preference:
 *   1. fresh cached token (pre-warmed / background-minted) — instant;
 *   2. on-demand mint from the hidden engine — resolves within timeoutMs
 *      when Aliyun auto-passes the risk check;
 *   3. null — send without a token; the reactive modal path covers it.
 *
 * Deduped: concurrent callers share the in-flight mint (each wrapped with
 * its own timeout; a null/failing shared mint yields null to all).
 */
export function requestCaptchaToken(timeoutMs = 3500): Promise<string | null> {
  // F3: honor the dedupe contract — join the in-flight mint instead of
  // answering null while someone else's mint is already running.
  if (pendingPromise) return awaitSharedMint(pendingPromise, timeoutMs);
  // The visible modal owns minting while it is open — don't double-run.
  if (modalActive) return Promise.resolve(null);
  // 1. Single-use cache hit — drain and immediately re-mint in background.
  // F4 gate: never drain when the page bridge is down — the token's consume
  // context IS the page; a dead bridge would push the send to the (now
  // forbidden) native fallback with the param attached.
  if (cachedToken && isPageBridgeReady()) {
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
    console.log(`[captcha-engine] cached token stale (${Math.round(ageMs / 1000)}s) — discarding, re-minting`);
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
    console.log('[captcha-engine] challenge retry window elapsed — attempting mint');
  }
  // 2a. On-demand mint.
  const mint = new Promise<string | null>((resolve) => {
    pending = { resolve, timer: setTimeout(() => resolvePending(null), timeoutMs), kicked: false };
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
 * are stale until the new page reports captcha_ready. An active page-context
 * stream dies with the page: fail it (the request MAY have reached the server,
 * so no native resend — the user retries manually). */
export function markEngineRestarted(): void {
  engineReady = false;
  pageBridgeReady = false;
  cachedToken = null;
  cachedAt = 0;
  challengeMode = false;
  prewarmed = false; // fresh page → fresh idle-boot captcha_ready → one pre-warm
  if (pending) resolvePending(null);
  if (activeSend) {
    settleSend('fail', new Error('Captcha engine restarted mid-stream — please retry'));
  }
}
