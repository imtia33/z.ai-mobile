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

export interface EngineEvent {
  type: 'log' | 'captcha_ready' | 'captcha_success' | 'captcha_error' | 'popup_state';
  level?: string;
  text?: string;
  captchaVerifyParam?: string;
  message?: string;
  panelFound?: boolean;
  popupVisible?: boolean;
  width?: number;
  height?: number;
  detail?: string;
}

interface PendingRequest {
  resolve: (token: string | null) => void;
  timer: ReturnType<typeof setTimeout>;
  kicked: boolean;
}

const CACHE_TTL_MS = 100_000; // single-use token stays fresh ~100s
const CHALLENGE_RETRY_MS = 300_000; // re-test the risk engine every 5 min

let engineReady = false;
let pending: PendingRequest | null = null;
let kickHandler: (() => void) | null = null;
let reloadHandler: (() => void) | null = null;
let cachedToken: string | null = null;
let cachedAt = 0;
let challengeMode = false;
let challengeSince = 0;
/** True while the visible CaptchaModal owns token minting — the engine stands
 * down (no pre-warm, no background mints, instant nulls) so only ONE captcha
 * session runs at a time, exactly like the web (one BN() at a time). */
let modalActive = false;

/** Registered by CaptchaEngineView on mount; nulled on unmount. */
export function setEngineHandlers(handlers: { kick: () => void; reload: () => void } | null) {
  kickHandler = handlers ? handlers.kick : null;
  reloadHandler = handlers ? handlers.reload : null;
}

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
    case 'captcha_ready':
      if (!engineReady) {
        engineReady = true;
        console.log('[captcha-engine] ready — silent token mints available');
      }
      // A request may have arrived while the page was still booting.
      if (pending && !pending.kicked) {
        pending.kicked = true;
        kickPage();
      } else if (!pending && !challengeMode && !modalActive) {
        // Pre-warm: mint one token now so the first send is instant.
        scheduleBackgroundMint(600);
      }
      return;
    case 'captcha_success':
      if (msg.captchaVerifyParam) {
        cachedToken = msg.captchaVerifyParam;
        cachedAt = Date.now();
        console.log('[captcha-engine] token minted (cached for next send)');
        resolvePending(msg.captchaVerifyParam);
      }
      return;
    case 'captcha_error':
      console.log('[captcha-engine][error]', msg.message ?? '');
      if (pending) {
        resolvePending(null);
        // A wedged page (no popup after trigger) can't mint — fresh page next time.
        try {
          reloadHandler?.();
        } catch {}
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
  }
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
 * Deduped: concurrent callers share the in-flight mint.
 */
export function requestCaptchaToken(timeoutMs = 3500): Promise<string | null> {
  if (pending) return Promise.resolve(null);
  // The visible modal owns minting while it is open — don't double-run.
  if (modalActive) return Promise.resolve(null);
  // 1. Single-use cache hit — drain and immediately re-mint in background.
  if (cachedToken && Date.now() - cachedAt < CACHE_TTL_MS) {
    const token = cachedToken;
    cachedToken = null;
    cachedAt = 0;
    scheduleBackgroundMint(250);
    return Promise.resolve(token);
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
  return new Promise<string | null>((resolve) => {
    pending = { resolve, timer: setTimeout(() => resolvePending(null), timeoutMs), kicked: false };
    if (engineReady) {
      pending.kicked = true;
      kickPage();
    }
    // else: the captcha_ready handler kicks when the page finishes booting.
  });
}

/** Engine page restarted (crash/reload) — ready state and cached risk context
 * are stale until the new page reports captcha_ready. */
export function markEngineRestarted(): void {
  engineReady = false;
  cachedToken = null;
  cachedAt = 0;
  challengeMode = false;
  if (pending) resolvePending(null);
}
