/**
 * Captcha engine bridge — BN()-parity silent token pre-fetch (R1 §19.17).
 *
 * The web runs `oc = await BN()` before EVERY chat completion when
 * features.enable_captcha is true, attaching a fresh Aliyun captcha_verify_param
 * to each request. Low-risk browser sessions pass Aliyun's smart verification
 * with NO visible UI; the slider only appears for suspicious sessions.
 *
 * This module + CaptchaEngineView reproduce that on mobile:
 *   - a hidden WebView permanently runs the real chat.z.ai page + Aliyun SDK
 *     (the SDK's signal collection sees a genuine chat.z.ai browser context,
 *     and its cookies/storage persist — risk score improves over time);
 *   - `requestCaptchaToken()` is awaited in handleSend (parallel with chat
 *     creation) and its token — when the risk engine auto-passes — is attached
 *     to the outgoing request, so the visible challenge modal mostly never
 *     shows;
 *   - if the risk engine demands the slider (or the engine is still
 *     booting), the promise resolves null after the timeout and the send
 *     proceeds WITHOUT a token — the server's FRONTEND_CAPTCHA_REQUIRED
 *     response then drives the visible CaptchaModal path (R2 §6.3).
 *
 * Tokens are single-use and mint on demand (instance.show()); a timed-out
 * mint may have left a slider stuck in the hidden page, so the engine reloads
 * itself to stay healthy for the next request.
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
}

interface PendingRequest {
  resolve: (token: string | null) => void;
  timer: ReturnType<typeof setTimeout>;
  kicked: boolean;
}

let engineReady = false;
let pending: PendingRequest | null = null;
let kickHandler: (() => void) | null = null;
let reloadHandler: (() => void) | null = null;

/** Registered by CaptchaEngineView on mount; nulled on unmount. */
export function setEngineHandlers(handlers: { kick: () => void; reload: () => void } | null) {
  kickHandler = handlers ? handlers.kick : null;
  reloadHandler = handlers ? handlers.reload : null;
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
      }
      return;
    case 'captcha_success':
      if (msg.captchaVerifyParam) {
        console.log('[captcha-engine] token minted (auto-pass)');
        resolvePending(msg.captchaVerifyParam);
      }
      return;
    case 'captcha_error':
      console.log('[captcha-engine][error]', msg.message ?? '');
      if (pending) {
        resolvePending(null);
        // init/show failures can leave the SDK wedged — fresh page next time.
        try {
          reloadHandler?.();
        } catch {}
      }
      return;
    case 'popup_state':
      console.log(
        `[captcha-engine][popup] panelFound=${msg.panelFound} visible=${msg.popupVisible} ${msg.width ?? 0}x${msg.height ?? 0}`,
      );
      return;
  }
}

/**
 * BN()-parity: mint a captcha token from the hidden engine. Resolves null
 * quickly when the engine cannot serve one (still booting, slider demanded,
 * SDK error) — callers send without a token and rely on the reactive modal
 * path if the server demands one.
 *
 * Deduped: concurrent callers share the in-flight mint.
 */
export function requestCaptchaToken(timeoutMs = 3500): Promise<string | null> {
  if (pending) return Promise.resolve(null);
  return new Promise<string | null>((resolve) => {
    pending = { resolve, timer: setTimeout(() => resolvePending(null), timeoutMs), kicked: false };
    if (engineReady) {
      pending.kicked = true;
      kickPage();
    }
    // else: the captcha_ready handler kicks when the page finishes booting.
  });
}

/** Engine page restarted (crash/reload) — ready state is stale until the new
 * page reports captcha_ready. */
export function markEngineRestarted(): void {
  engineReady = false;
  if (pending) resolvePending(null);
}
