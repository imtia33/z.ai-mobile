/**
 * lib/chat-api.ts — exact endpoints from R2/R3 research.
 * All shapes match the verified API. No assumptions.
 */

import { api, getServerTimeMs } from './api';
import { uuidv4 } from './uuid';
import { buildCompletionsQuery } from './fingerprint';
import { getCookieHeader } from './cookie-jar';
import { CHAT_ORIGIN as SITE_ORIGIN, SITE_USER_AGENT } from './site-persona';
import { getDeviceId } from './device-id';
import { getFeVersion } from './captcha-engine';
import {
  RESUME_PROTOCOL,
  RESUME_WATCHDOG_MS,
  advanceCursor,
  cursorFromSnapshot,
  extractResumeErrorCode,
  getResumeClientId,
  isMessageDoneEvent,
  resumeErrorDecision,
  type ResumeCursor,
  type ResumeStepResult,
} from './chat-resume';
import {
  buildSortedPayload,
  computeXSignature,
  extractUserIdFromToken,
  ZAI_FE_VERSION,
} from './signature';
import type {
  Chat,
  ChatData,
  ChatSummary,
  ChatCompletionRequest,
  ContentBlock,
  SSEEvent,
  Model,
  ChatCompletionData,
  Message,
  MessageStatusHistory,
  MessageSource,
} from './types';

const BASE = 'https://chat.z.ai';

// ─── Limit-class error classification (R2 §6.3 — web `dr()` handler) ─────
//
// The web bundle's error handler (dr(), byte 2 847 800) maps limit-class
// failures to distinct UX:
//   code 429                     → rate-limit toast
//   MODEL_CONCURRENCY_LIMIT      → RESTORE USER INPUT to the chat box
//   USER_CONCURRENCY_LIMIT / SYSTEM_CONCURRENCY_LIMIT /
//   LONG_TERM_TASK_CONCURRENCY_LIMIT / FEATURE_QUOTA_EXCEEDED /
//   CODING_PLAN_USAGE_LIMIT / FREE_AGENT_MODE_COOLDOWN /
//   RISK_CONTROL_BLOCKED         → limit/upgrade toast with the localized
//                                  server message
// For the whole family the model never ran — the message was NOT sent — so
// the app rolls the turn back (removes the bubbles, restores the composer
// text). Text fallbacks cover numeric-only codes and localized server
// messages that arrive without a machine code (e.g. "wait an hour" phrasing).
export type LimitKind = 'concurrency' | 'rate' | 'quota';

const CONCURRENCY_CODES = new Set([
  'MODEL_CONCURRENCY_LIMIT',
  'USER_CONCURRENCY_LIMIT',
  'SYSTEM_CONCURRENCY_LIMIT',
  'LONG_TERM_TASK_CONCURRENCY_LIMIT',
]);

const QUOTA_CODES = new Set([
  'FEATURE_QUOTA_EXCEEDED',
  'CODING_PLAN_USAGE_LIMIT',
  'FREE_AGENT_MODE_COOLDOWN',
  'RISK_CONTROL_BLOCKED',
]);

/** Map a (code, message) pair to the limit family, or null when the error is
 * NOT a limit-class failure (falls through to the generic error path). */
export function classifyLimitError(code: unknown, message: string): LimitKind | null {
  const codeStr = code == null ? '' : String(code).toUpperCase();
  if (codeStr === '429') return 'rate';
  if (CONCURRENCY_CODES.has(codeStr)) return 'concurrency';
  if (QUOTA_CODES.has(codeStr)) return 'quota';

  // Text fallbacks — the server sometimes ships a human message only.
  const text = `${codeStr} ${message ?? ''}`;
  if (/concurren|并发/i.test(text)) return 'concurrency';
  if (/rate limit|too many requests|请求过于频繁/i.test(text)) return 'rate';
  if (
    /quota|usage limit|cooldown|额度|次数.*上限/i.test(text) ||
    (/limit/i.test(text) && /(wait|reset|expire|hour|小时)/i.test(text))
  ) {
    return 'quota';
  }
  return null;
}

// ─── "Message ongoing" rejection (2026-09-26 — the double-send poison) ──────
//
// DEVICE EVIDENCE (user, Windows port): "if a stream is ongoing or a message
// is ongoing, if another message is sent in that chat, it will fail as
// message ongoing, but will brick up the chat as well … the retry mechanism
// is not perfect enough and even though chat started and unable to detect
// it, it resends again — which bricked it up."
//
// The z.ai server holds a PER-CHAT generation lock: while any message is
// running in a chat, a new completions POST for that chat is REJECTED with
// an ongoing-class error (machine codes like MESSAGE_IS_ONGOING variants
// and/or human text like "a message is ongoing in this chat" / "正在生成").
// The web never sees this rejection because its composer is disabled while
// a turn runs — but an app whose send guard misses (transport death,
// re-open race, another device's turn) WILL see it. The rejection itself is
// harmless — the poison was the AUTO-RETRY: the busy classifier could match
// the same text ("concurrent…" → concurrency → busy, or "busy/capacity"
// phrasing) and schedule a 7 s resend of the SAME ids, again and again, while
// the server-side turn ran — each resend carrying the same
// current_user_message_id anchor into a chat whose agent session was
// mid-run. That feedback loop is what bricked the chat.
//
// This classifier recognizes the rejection family across machine codes,
// English phrasings and localized (zh) server text. It MUST be consulted
// BEFORE any limit/busy classification everywhere a failure is triaged.
const ONGOING_CODE_RE =
  /(?:MESSAGE|CHAT|SESSION|TASK|COMPLETION|REQUEST)[_-]?(?:IS[_-])?(?:ONGOING|IN_PROGRESS|INPROGRESS|PROCESSING)|(?:ONGOING|IN_PROGRESS)[_-]?(?:MESSAGE|TASK|CHAT|REQUEST)/i;
const ONGOING_TEXT_RE =
  /(?:message|response|reply|task|generation|completion|request)[^\n.。]{0,40}(?:is|are|was|being)[^\n.。]{0,20}(?:ongoing|in progress|running|processing|being processed|being generated)|(?:another|a|one|current|previous|pending)[^\n.。]{0,20}(?:message|response|reply|task|generation)[^\n.。]{0,30}(?:running|processing|progress|ongoing)|still[^\n.。]{0,15}(?:generating|processing|responding|running)|wait[^\n.。]{0,30}(?:for the|until the|till the)?[^\n.。]{0,15}(?:current|previous|ongoing|existing)[^\n.。]{0,15}(?:message|response|reply|task|generation)\s+(?:to\s+)?(?:finish|complete|ends?)|(?:chat|session|conversation)[^\n.。]{0,15}(?:is|has)[^\n.。]{0,15}(?:ongoing|busy|processing|generating)|正在(?:生成|处理|回复|输出|运行)|有[^\n。]{0,8}正在(?:生成|处理|回复)的?(?:消息|回复|内容|任务)|请等待[^\n。]{0,12}(?:完成|结束|生成)|稍候[^\n。]{0,10}(?:当前|上一)(?:条)?(?:消息|回复)/i;

/** Is this failure the server's per-chat generation-lock rejection ("a
 *  message is ongoing in this chat")? Such a rejection proves the CHAT has
 *  a live server-side turn — the caller must NEVER auto-resend the same ids
 *  (the double-send poison) and should instead recover by listening to the
 *  ongoing turn. */
export function isMessageOngoingRejection(code: unknown, message: string): boolean {
  const codeStr = code == null ? '' : String(code);
  const text = `${codeStr} ${message ?? ''}`;
  if (ONGOING_CODE_RE.test(codeStr)) return true;
  return ONGOING_TEXT_RE.test(text);
}

// ─── Chat list ──────────────────────────────────────────────────────────

// R3 L1 `type` param — LIVE-BUNDLE CORRECTION (worklog Task 24): the web's
// agent-mode sidebar query is `wc(token, page, "general_agent", channel)`
// (bundle: queryFn of the ["agentChatList"] useInfiniteQuery) — the value
// "agent" from the R3 doc's L1 row is an inference error and returns [] on
// the live API. The server matches the param against the record's Chat.type
// value exactly ("default" | "intern" | "general_agent").
export async function fetchChats(page = 1, type = 'default'): Promise<ChatSummary[]> {
  return api.request<ChatSummary[]>(`/api/v1/chats/?page=${page}&type=${type}`, { auth: true });
}

export async function fetchPinnedChats(): Promise<Chat[]> {
  // R3 L2 returns FULL Chat records (not ChatSummary) — review 4-e F1.
  return api.request<Chat[]>(`/api/v1/chats/pinned`, { auth: true });
}

// ─── Chat CRUD ──────────────────────────────────────────────────────────

// NOTE (review 3-f): the wire payload is the inner ChatData shape
// (title/models/messages/params/history/files), NOT the outer Chat record.
// Partial<Chat> made the nested ChatData fully required and broke TS + risked
// sending unknown top-level fields on a full-replace endpoint.
export async function createChat(chat: Partial<ChatData>, botId?: string): Promise<Chat> {
  return api.request<Chat>('/api/v1/chats/new', {
    method: 'POST',
    auth: true,
    body: { chat, bot_id: botId },
  });
}

export async function fetchChat(id: string): Promise<Chat> {
  return api.request<Chat>(`/api/v1/chats/${id}`, { auth: true });
}

/**
 * POST /api/v1/chats/{id}/messages/batch (R3 M1) — the ONLY way message
 * CONTENT reaches the client for message_version ≥ 2 chats (everything the
 * web saved since the v2 storage migration). GET /chats/{id} returns only
 * id-stubs in `chat.history.messages` (id/parentId/childrenIds, no content)
 * and an empty `chat.messages` array — exactly the "opened chat: messages: 0"
 * device symptom. The web hydrates by batching Object.keys(history.messages)
 * (bundle Kr → Hr → hse) and merging the `{[id]: Message}` response over the
 * stub map. For v1 (inline) chats the server answers `data: {}` — harmless.
 */
export async function fetchChatMessages(
  id: string,
  ids: string[],
): Promise<Record<string, Message>> {
  if (ids.length === 0) return {}; // server 400s on empty ids — skip (web: In walk yields [])
  const res = await api.request<{ data?: Record<string, Message> }>(
    `/api/v1/chats/${id}/messages/batch`,
    { method: 'POST', auth: true, body: { ids } },
  );
  return res?.data ?? {};
}

/**
 * Server assistant messages keep the answer in `content_blocks` with
 * `content: ""` (live bundle: the web renders text blocks as the body and
 * copies via content_blocks.filter(b=>b.type==='text').map(b=>b.content)
 * .join('\n'); reasoning blocks feed the thinking panel). Normalize so the
 * content-based renderer shows them. content_blocks is KEPT so a later
 * updateChat full-replace writes the server shape back (idempotent).
 * Text blocks join with '\n\n' (paragraph break) — the web renders each
 * block as a separate markdown segment; a blank line is the safe
 * equivalent for one flattened string.
 */
export function normalizeServerMessage(m: Message): Message {
  if (m.role !== 'assistant') return m;
  const hasText = typeof m.content === 'string' && m.content.length > 0;
  if (hasText) return m;
  const blocks = Array.isArray(m.content_blocks) ? m.content_blocks : [];
  const text = blocks
    .filter((b): b is ContentBlock & { content: string } => b?.type === 'text' && typeof b.content === 'string' && b.content.length > 0)
    .map(b => b.content)
    .join('\n\n');
  const thinking = blocks
    .filter((b): b is ContentBlock & { content: string } => b?.type === 'reasoning' && typeof b.content === 'string' && b.content.length > 0)
    .map(b => b.content)
    .join('\n\n');
  // Server records can carry content: null (tool-only / aborted assistant
  // turns). Every consumer assumes a string — m.content.trim() on null threw
  // "Cannot read property 'trim' of null" and aborted the whole chat open.
  // Coerce the normalized shape to a string, always.
  return {
    ...m,
    content: text || '',
    ...(thinking && !m.thinkingContent ? { thinkingContent: thinking } : {}),
  };
}

export async function updateChat(id: string, chat: Partial<ChatData>): Promise<Chat> {
  return api.request<Chat>(`/api/v1/chats/${id}`, {
    method: 'POST',
    auth: true,
    body: { chat },
  });
}

/**
 * renameChat — title-only partial update. This is the web's exact rename
 * contract (verified against the live web bundle, prod-fe-1.1.103: the
 * rename handler calls `V1(token, id, {title})` → `POST /api/v1/chats/{id}`
 * with body `{"chat":{"title":…}}` — NO GET, NO full-replace), so renaming
 * from a SUMMARY-ONLY row is safe: the server merges the provided fields,
 * messages/history are untouched. The old "no title-only endpoint → would
 * wipe history (LWW)" assumption was wrong. Empty titles are rejected by
 * the caller (the web toasts "Title cannot be an empty string.").
 */
export async function renameChat(id: string, title: string): Promise<Chat> {
  return updateChat(id, { title });
}

export async function deleteChat(id: string): Promise<boolean> {
  return api.request<boolean>(`/api/v1/chats/${id}`, { method: 'DELETE', auth: true });
}

export async function pinChat(id: string, pinned?: boolean): Promise<unknown> {
  return api.request(`/api/v1/chats/${id}/pin`, {
    method: 'POST',
    auth: true,
    body: pinned !== undefined ? { pinned } : undefined,
  });
}

// ─── Models ─────────────────────────────────────────────────────────────

export async function fetchModels(): Promise<{ data: Model[] }> {
  return api.request<{ data: Model[] }>('/api/models', { auth: true });
}

/**
 * R5 §10 — `GET /api/v1/chats/subagents?chat_id={id}`: the chat's sub-agent
 * session index (one record per delegate task — parent_message_id,
 * subagent_type, task_id, messages[] in OpenAI format). The web uses it to
 * map subagent activity back onto messages after a reload (the live stream
 * carries the same transcripts as `subagent:record` events — R5 §9).
 * History rehydration (round 40, user: "we know what delegation to the
 * subagent was but not what subagent did"): the screen fetches this on chat
 * open and the accumulator decorates the delegate calls with the sub's tool
 * traces (call.sub_agents).
 */
export async function fetchChatSubagents(chatId: string): Promise<unknown[]> {
  try {
    const res = await api.request<unknown[] | { [k: string]: unknown }>(
      `/api/v1/chats/subagents?chat_id=${encodeURIComponent(chatId)}`,
      { auth: true },
    );
    if (Array.isArray(res)) return res;
    // Defensive: some builds return {} on error (web mse returns {}).
    return [];
  } catch {
    // The index is display-enrichment only — an absence or failure must
    // never block the chat open.
    return [];
  }
}

// ─── Chat completions (SSE stream) ──────────────────────────────────────
//
// Per R2 §1: the live endpoint is POST /api/v2/chat/completions (not v1)
// and it REQUIRES the full request contract — X-Signature, X-FE-Version
// (validated BEFORE the signature AND before auth, R2 §9.2), and the
// fingerprint query params + signature_timestamp. When the server does not
// see a parseable X-FE-Version it responds HTTP 200 + SSE with an in-stream
// 426 "Your client version (unknown) is outdated" — exactly what the device
// reported. CRUD requests never send X- headers, which is why only the
// stream broke.
//
// Transport (msg-13 auth-parity): the completion is issued BY the engine
// WebView page — the same browser identity (shared per-origin cookie jar +
// localStorage) that minted the captcha token — so the request carries the
// web's exact context (session cookies incl. HttpOnly, the ARMS _arms_uid
// device identity per R1 §15.3, Chrome UA, browser-set Origin/Referer).
// Live-forensic chain: Aliyun passed our minted token (T001/true) yet z.ai
// rejected the NATIVELY-sent request with "Captcha verification failed" —
// mint/consume context mismatch. The auth captcha works because mint+consume
// share the auth page; this restores the same property for chat. The gate is
// BRIDGE readiness, not captcha-SDK readiness (a page whose SDK boot flaked
// can still issue the request — the old engineReady gate forced every such
// send onto the native fallback, which the server rejects). Native XHR
// remains as a fallback for when the page cannot take the request BEFORE a
// response starts (bridge not installed, injection lost, 12s watchdog).
// Never after — a request that already reached the server is never duplicated.

export interface SSECallbacks {
  onToken: (deltaContent: string, phase: string) => void;
  /**
   * Liveness hook (100%-detection invariant): fires on EVERY raw byte the
   * transport delivers — tokens, status, and crucially `conn:heartbeat`
   * keep-alives (~30s cadence, R5 Ute=3e4) that the event dispatcher
   * otherwise swallows. The web shows a pause button during long silent
   * tool executions precisely because it still receives these heartbeats;
   * without this hook the app cannot tell "alive but silent" from "dead
   * connection" and a hung transport sticks isStreaming forever. The
   * screen feeds it into a watchdog that aborts + re-attaches on silence.
   */
  onActivity?: () => void;
  /**
   * Raw chat:completion payload hook (task 27-a forensics). Fires for EVERY
   * non-error chat:completion event AFTER error routing — the screen uses it
   * to feed the content-blocks accumulator (tool_call/tool_response phases,
   * content_blocks full-replace) so tool executions render live. Subagent-
   * scoped events (scope:'subagent') flow through too — the accumulator
   * routes them to its per-task subagent store (round 38-b).
   */
  onCompletion?: (data: ChatCompletionData) => void;
  /**
   * Round 38-b: `subagent:record` payloads (web socket event / history — an
   * OpenAI-style mini transcript {task_id, subagent_type, session:{messages}}
   * per sub-agent task, web uz()). Fired for the raw event data; the screen
   * feeds it to the accumulator's per-task subagent store.
   */
  onSubagentRecord?: (data: unknown) => void;
  onStatus: (status: MessageStatusHistory) => void;
  onSource: (source: MessageSource) => void;
  onTitle: (title: string) => void;
  onNotification: (type: string, content: string) => void;
  /**
   * Terminal stream settle (idempotent — exactly one fire per transport).
   * `completed` is true ONLY when the server delivered a `phase: "done"`
   * chat:completion event. A transport that closes WITHOUT it (z.ai does
   * this while a long tool execution runs with no stream data — the SSE
   * response just ends) settles with completed:false: the turn is NOT
   * finished, the server-side agent keeps running (R2 §6.5) and the
   * web-parity response is to keep the streaming state and re-attach via
   * /api/chat/continue — NOT to mark the message done.
   */
  onDone: (info: { completed: boolean }) => void;
  onError: (error: Error) => void;
  /**
   * R2 §6.3 + R1 §14.1: the server can demand an Aliyun CAPTCHA challenge
   * INSIDE the stream (in-stream error object, code FRONTEND_CAPTCHA_REQUIRED
   * — also CAPTCHA_VERIFICATION_FAILED / CAPTCHA_UNAVAILABLE when a solved
   * token is rejected). The web routes these to the captcha flow and RETRIES
   * the completion with `captcha_verify_param` in the body (R1 §19.16:
   * `const c = oc ? { ...payload, captcha_verify_param: oc } : payload`).
   * When provided, captcha errors route here INSTEAD of onError so the screen
   * can open the challenge modal and retry instead of surfacing a dead error.
   */
  onCaptchaRequired?: (code: string, message: string) => void;
  /**
   * R2 §6.3 limit family (MODEL_CONCURRENCY_LIMIT / 429 / usage-limit codes):
   * the model never ran — the message was NOT sent. When wired, limit-class
   * errors route here INSTEAD of onError so the screen can roll the turn
   * back (remove the optimistic bubbles) and restore the composer text for
   * a retry, exactly like the web's "restore user input to chat box".
   */
  onLimitHit?: (kind: LimitKind, code: string, message: string) => void;
  /**
   * "Message ongoing" rejection (2026-09-26): the server's per-chat
   * generation lock refused this send because ANOTHER message is already
   * running in the chat. This is NOT a limit-class failure and NEVER a
   * retry-class one — the turn did not start, but the CHAT is busy with a
   * live server-side turn. When wired, ongoing-class errors route here
   * INSTEAD of onLimitHit/onError (checked BEFORE the limit classifier —
   * "concurrent message…" text would otherwise classify as busy and
   * auto-resend the same ids: the double-send poison that bricked chats).
   * The consumer must roll THIS turn back (it never started) and recover
   * by listening to the ongoing turn — never by resending.
   */
  onMessageOngoing?: (code: string, message: string) => void;
}

// ─── V2 completion protocol detection (2026-09-27 research, worklog R3/R4/R10) ──
//
// The server rolled out a GLOBAL `completion_version` flag (GET /api/config,
// anonymous, live value "2"). The web's send flow forks on it (bundle A5/za
// maps):  v1 → POST /api/chat/completions + `model_item` + full history +
// client-owned persistence;  v2 → POST /api/v2/chat/completions +
// current_user_message_id/_parent_id + TRIMMED messages ([system?, current
// user]) + SERVER-owned persistence (the client NEVER full-replaces content
// — the "updateChat 401 / bricked chats / history loss" root cause).
// Cached at module level: one config fetch per app session (the web fetches
// it once in index.html too).
export type CompletionProtocol = '1' | '2';

let serverCompletionVersion: CompletionProtocol | null = null;

export async function fetchServerCompletionProtocol(): Promise<CompletionProtocol> {
  if (serverCompletionVersion) return serverCompletionVersion;
  try {
    const res = await api.getConfig() as { completion_version?: string } | null;
    const v = res?.completion_version === '1' ? '1' : res?.completion_version === '2' ? '2' : null;
    if (v) {
      serverCompletionVersion = v;
      return v;
    }
  } catch {
    // config unreachable — fall through to the live default
  }
  // Default: '2' — the live server value (rolling out since 2026-09-24).
  // A wrong guess toward '2' only means we skip legacy client persists
  // (the server writes anyway); a wrong guess toward '1' would keep writing
  // the off-contract full-replaces that brick v2 records. '2' is the safe
  // side of the asymmetry.
  serverCompletionVersion = '2';
  return '2';
}

/** Synchronous read of the cached protocol (pre-resolved by the chat screen
 *  at mount/open/create; falls back to the '2' default before the first
 *  resolve — matching the live server). */
export function getCachedCompletionProtocol(): CompletionProtocol {
  return serverCompletionVersion ?? '2';
}

export async function streamChatCompletion(
  body: ChatCompletionRequest,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
  captchaVerifyParam?: string | Record<string, unknown>,
  /** V1/V2 endpoint fork (web A5 map): '1' → /api/chat/completions with
   *  model_item in the body; '2' (default) → /api/v2/chat/completions with
   *  the current_user_* id pair. The caller owns the messages-array trim. */
  completionProtocol: CompletionProtocol = '2',
): Promise<void> {
  const token = await api.getToken();
  if (!token) throw new Error('No auth token');

  // ── R2 §3.4 request contract ──────────────────────────────────────────
  // ONE timestamp shared by: query `timestamp`, the sortedPayload, the HMAC
  // message and `signature_timestamp` (review-4b §2.3). Uses the
  // server-adjusted clock (lib/api.ts) so a skewed device clock cannot
  // break the 5-minute signature bucket.
  const ts = getServerTimeMs();
  const requestId = uuidv4();
  const userId = extractUserIdFromToken(token);

  // signature_prompt MUST be the same trimmed string that is signed
  // (R2 §2: signature_prompt == Qt.trim()).
  const prompt = (body.signature_prompt ?? '').trim();
  const signedBody: ChatCompletionRequest = { ...body, signature_prompt: prompt };

  // R1 §19.16: captcha-verified retry merges the Aliyun token into the body
  // exactly as the bundle does (`{ ...payload, captcha_verify_param: oc }`).
  // F7: build from signedBody, not body — the signature is computed over the
  // TRIMMED signature_prompt, so the wire body must carry the same trimmed
  // string (a divergence here is a signature-mismatch reject waiting to
  // happen on captcha retries).
  const finalBody: ChatCompletionRequest = captchaVerifyParam
    ? { ...signedBody, captcha_verify_param: captchaVerifyParam }
    : signedBody;

  const sortedPayload = buildSortedPayload(ts, requestId, userId);
  const signature = computeXSignature(sortedPayload, prompt, ts);

  const query = buildCompletionsQuery({ ts, requestId, userId, token });
  // A5 map parity (worklog R1): v1 → /api/chat/completions, v2 →
  // /api/v2/chat/completions.
  const completionsPath =
    completionProtocol === '1' ? '/api/chat/completions' : '/api/v2/chat/completions';
  const url = `${BASE}${completionsPath}?${query}`;

  // Single idempotent termination (review-4b W5): multiple fire paths —
  // stream end, phase:"done", abort — must fire onDone once.
  //
  // FIX 1 (device crash 2/2 on d7ae764: 'TypeError: undefined is not a
  // function' at cleanup() inside finish): finish()/fail() are reachable
  // from EVERY settle path — the SSE parser (feed → handleSSEEvent →
  // finish, or an in-stream captcha demand whose handler calls
  // controller.abort() SYNCHRONOUSLY, re-entering this module's abort
  // listener mid-parse) and the native XHR handlers — and any of them can
  // fire before the abort wiring below. `cleanup` is declared FIRST,
  // initialized to a safe no-op (any early settle is a no-op by
  // construction), and both settles are fully idempotent (a second settle
  // is a no-op).
  let finished = false;
  let cleanup: () => void = () => {}; // safe no-op until wired below
  // Set when the server delivers `phase: "done"` — the ONLY real completion
  // signal. A transport that ends without it settles completed:false (the
  // long-task quiet close — see SSECallbacks.onDone).
  let sawPhaseDone = false;
  // The one live request — aborts route through it (xhr.onabort → finish).
  let activeXhr: XMLHttpRequest | null = null;
  const finish = (viaPhaseDone = false) => {
    if (viaPhaseDone) sawPhaseDone = true;
    if (finished) return;
    finished = true;
    cleanup?.();
    callbacks.onDone({ completed: sawPhaseDone });
  };
  const fail = (err: unknown) => {
    if (finished) return;
    finished = true;
    cleanup?.();
    const error = err instanceof Error ? err : new Error(String(err));
    // "Message ongoing" rejection (transport-level: HTTP 4xx body carrying
    // the per-chat generation-lock text, e.g. "HTTP 400 {…message is
    // ongoing…}"). Checked BEFORE the 429/limit routing — an ongoing-class
    // body that also says "concurrent"/"busy" must never reach the
    // busy-retry path (the double-send poison).
    if (callbacks.onMessageOngoing && isMessageOngoingRejection('', error.message)) {
      callbacks.onMessageOngoing('', error.message);
      return;
    }
    // Limit-family routing for transport-level failures: a native non-200
    // surfaces as "HTTP <status> <body>" — a 429 there is the same
    // rate-limit rollback family as the in-stream codes (R2 §6.3). In-stream
    // limit codes are handled in
    // handleSSEEvent; this only catches the transport-level 429.
    if (callbacks.onLimitHit && /^HTTP 429\b/.test(error.message)) {
      const kind = classifyLimitError('429', error.message);
      if (kind) {
        callbacks.onLimitHit(kind, '429', error.message.slice(0, 200));
        return;
      }
    }
    callbacks.onError(error);
  };
  // Abort wiring — registered BEFORE any transport runs. While the page
  // transport owns the request, `activeXhr` is still null so this listener
  // no-ops (the engine settles the send itself); it goes live once the
  // native XHR exists. Covers aborts that fire before the request is even
  // injected/sent and re-entrant aborts from onCaptchaRequired handlers.
  const onAbort = () => {
    try { activeXhr?.abort(); } catch { /* already done / never sent */ }
  };
  cleanup = () => {
    signal?.removeEventListener?.('abort', onAbort);
  };
  signal?.addEventListener?.('abort', onAbort);

  // ── SSE parser (persistent across progress events) ───────────────────
  // W1 (review-4b): normalize CRLF. W4: tolerate `data:` ± space. W3:
  // [DONE] is advisory — never return mid-flush.
  let pending = '';
  const feed = (chunk: string) => {
    if (!chunk || finished) return;
    // ANY byte is liveness — including bare keep-alive bytes that never
    // parse into an event (the watchdog's heartbeat signal).
    callbacks.onActivity?.();
    pending += chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const events = pending.split('\n\n');
    pending = events.pop() || '';
    for (const eventStr of events) {
      if (!eventStr.trim() || finished) continue;
      for (const line of eventStr.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        try {
          handleSSEEvent(JSON.parse(jsonStr) as SSEEvent, callbacks, feedFinish);
        } catch {
          // Not JSON — skip (heartbeat / partial line)
        }
      }
    }
  };

  // feed() must observe the phase:"done" flag BEFORE the (idempotent)
  // finish fires — feedFinish is finish with the flag-raise folded in.
  const feedFinish = (viaPhaseDone = false) => finish(viaPhaseDone);

  // ── Single transport: native XHR (perf round) ──────────────────────
  // The page-context completion transport was REMOVED (user directive:
  // "send the request via api directly"). The engine WebView exists only
  // to mint captcha tokens; the POST goes out natively with the harvested
  // session/WAF cookies (lib/cookie-jar.ts), the adopted device id
  // (lib/device-id.ts) and the scraped X-FE-Version. If the server still
  // rejects the captcha binding (FRONTEND_CAPTCHA_REQUIRED in-stream), the
  // existing captcha modal/retry flow covers it.

  // FIX 1/2: an abort that pre-dated this call must NEVER reach the wire —
  // settle via finish() (mirrors xhr.onabort → finish) and stop.
  if (signal?.aborted) {
    finish();
    return;
  }

  // ── The transport: native XHR ────────────────────────────────
  const xhr = new XMLHttpRequest();
  xhr.open('POST', url, true);
  xhr.responseType = 'text';
  // [W97] the site persona — Origin/Referer/Chrome UA. RN's XHR permits
  // all three (browser-forbidden headers are settable here); every real
  // chat.z.ai completion carries them, and the RN-native UA was the loudest
  // tell on this surface. setRequestHeader order mirrors the web bundle:
  // auth first, then the version gate, then the signature.
  xhr.setRequestHeader('Authorization', `Bearer ${token}`);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.setRequestHeader('Accept-Language', 'en-US');
  xhr.setRequestHeader('Origin', SITE_ORIGIN);
  xhr.setRequestHeader('Referer', `${SITE_ORIGIN}/`);
  xhr.setRequestHeader('User-Agent', SITE_USER_AGENT);
  // Parity header observed on working web clients (risk-engine region hint).
  xhr.setRequestHeader('x-region', 'overseas');
  // FE-VERSION parity: prefer the value scraped from the live page (see
  // lib/captcha-engine.ts getFeVersion) — a stale constant gets 426-class
  // rejections. Falls back to the bundled constant until the first scrape.
  xhr.setRequestHeader('X-FE-Version', getFeVersion() ?? ZAI_FE_VERSION);
  xhr.setRequestHeader('X-Signature', signature);
  xhr.setRequestHeader('Accept', 'text/event-stream');
  // R1 §15: X-Device-ID rides every chat-completions request (bundle's wy()
  // injector). Its absence is a risk signal — send a stable format-correct id.
  xhr.setRequestHeader('X-Device-ID', await getDeviceId());
  // Session parity (captcha): the web sends its session/WAF cookies with the
  // completion — the captcha verification is bound to that session. Carry
  // everything captured from the app's own responses + the captcha WebViews
  // (lib/cookie-jar.ts). RN's native XHR permits the Cookie header.
  const cookieHeader = getCookieHeader();
  if (cookieHeader) {
    try {
      xhr.setRequestHeader('Cookie', cookieHeader);
    } catch {}
  }

  let processedOffset = 0;
  xhr.onprogress = () => {
    try {
      const full = xhr.responseText;
      if (full.length > processedOffset) {
        const chunk = full.slice(processedOffset);
        processedOffset = full.length;
        feed(chunk);
      }
    } catch {
      // responseText not ready — next progress event will cover it
    }
  };

  xhr.onload = () => {
    // Flush whatever arrived after the last progress event.
    try {
      const full = xhr.responseText;
      if (full.length > processedOffset) {
        const chunk = full.slice(processedOffset);
        processedOffset = full.length;
        feed(chunk);
      }
    } catch { /* ignore */ }

    if (finished) return;
    if (xhr.status !== 200) {
      // R2 §9.3: 500 is plain text (not JSON) — treat as opaque.
      const text = typeof xhr.response === 'string' ? xhr.response : '';
      // HTTP 429 = rate-limit family (R2 §6.3) — same rollback treatment as
      // the in-stream limit codes when the screen wired onLimitHit.
      if (xhr.status === 429 && callbacks.onLimitHit) {
        const kind = classifyLimitError('429', text);
        if (kind) {
          finished = true;
          cleanup?.();
          callbacks.onLimitHit(kind, '429', text.slice(0, 200));
          return;
        }
      }
      fail(new Error(`Chat completion failed: HTTP ${xhr.status} ${text.slice(0, 120)}`));
      return;
    }
    finish(); // real termination = phase:"done" (via finish) ∨ stream end
  };
  xhr.onerror = () => {
    fail(new Error(`Network error during stream (status ${xhr.status})`));
  };
  xhr.onabort = () => finish();
  xhr.ontimeout = () => fail(new Error('Stream request timed out'));

  // FIX 1: abort wiring + cleanup live up front (see the termination block
  // above) so every settle path can run at any moment — including before
  // this point and multiple times. Publish the XHR for onAbort, then never
  // send into an already-aborted signal (covers the awaits above, e.g.
  // getDeviceId()): settle as finish() instead of sending.
  activeXhr = xhr;
  if (signal?.aborted) {
    finish();
    return;
  }
  xhr.send(JSON.stringify(finalBody));
}

// ─── R2 §7: POST /api/chat/continue — re-attach to an unfinished turn ───────
//
// The server-side agent task keeps running even when the HTTP response is
// aborted (R2 §6.5) — a turn started from the web (or another device) can be
// LISTENED to from here: POST {message_id} → the server REPLAYS the buffered
// events for the unfinished message and continues streaming new ones, in the
// exact same SSE framing as /chat/completions.
//
// R2 §7 contract: NO X-Signature, NO fingerprint query params, NO X-Device-ID
// — plain Bearer. Runs on the NATIVE XHR directly (no signature computation)
// with the same parser + event
// dispatcher as streamChatCompletion (feed → handleSSEEvent).
export async function streamChatContinue(
  messageId: string,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const token = await api.getToken();
  if (!token) throw new Error('No auth token');

  let finished = false;
  let cleanup: () => void = () => {};
  let sawPhaseDone = false;
  const finish = (viaPhaseDone = false) => {
    if (viaPhaseDone) sawPhaseDone = true;
    if (finished) return;
    finished = true;
    cleanup();
    callbacks.onDone({ completed: sawPhaseDone });
  };
  const fail = (err: unknown) => {
    if (finished) return;
    finished = true;
    cleanup();
    callbacks.onError(err instanceof Error ? err : new Error(String(err)));
  };

  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${BASE}/api/chat/continue`, true);
  xhr.responseType = 'text';
  xhr.setRequestHeader('Authorization', `Bearer ${token}`);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.setRequestHeader('Accept', 'text/event-stream');
  xhr.setRequestHeader('Accept-Language', 'en-US');
  // [W97] the site persona (the completions XHR matches — see streamChatCompletion).
  xhr.setRequestHeader('Origin', SITE_ORIGIN);
  xhr.setRequestHeader('Referer', `${SITE_ORIGIN}/`);
  xhr.setRequestHeader('User-Agent', SITE_USER_AGENT);
  // Session parity (harmless): carry the app's captured z.ai cookies like the
  // completions XHR does — Bearer is sufficient per R2 §7, cookies add parity.
  const cookieHeader = getCookieHeader();
  if (cookieHeader) {
    try {
      xhr.setRequestHeader('Cookie', cookieHeader);
    } catch { /* header restrictions — ignore */ }
  }

  const onAbort = () => {
    try { xhr.abort(); } catch { /* settle */ }
  };
  signal?.addEventListener?.('abort', onAbort);
  cleanup = () => signal?.removeEventListener?.('abort', onAbort);

  // Same SSE parser as streamChatCompletion: CRLF-normalize, split on blank
  // lines, `data:` ± space, [DONE] advisory (never returns mid-flush).
  let pending = '';
  let processedOffset = 0;
  const feed = (chunk: string) => {
    if (!chunk || finished) return;
    // ANY byte is liveness — replay bytes, deltas and keep-alives alike
    // (the watchdog's heartbeat signal for the re-attach listener).
    callbacks.onActivity?.();
    pending += chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const events = pending.split('\n\n');
    pending = events.pop() || '';
    for (const eventStr of events) {
      if (!eventStr.trim() || finished) continue;
      for (const line of eventStr.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        try {
          handleSSEEvent(JSON.parse(jsonStr) as SSEEvent, callbacks, finish);
        } catch {
          // Not JSON — heartbeat / partial line
        }
      }
    }
  };

  const flushXhr = () => {
    try {
      const full = xhr.responseText;
      if (full.length > processedOffset) {
        const chunk = full.slice(processedOffset);
        processedOffset = full.length;
        feed(chunk);
      }
    } catch { /* responseText not ready yet */ }
  };
  xhr.onprogress = flushXhr;
  xhr.onload = () => {
    flushXhr();
    if (finished) return;
    // R2 §7 live probe: a dead/unknown message answers HTTP 200 + in-stream
    // 404 JSON (routed to onError by handleSSEEvent) — a non-200 here is a
    // transport-level reject (auth/network) → terminal error.
    if (xhr.status !== 200) {
      fail(new Error(`Chat continue failed: HTTP ${xhr.status}`));
      return;
    }
    finish(); // real termination = phase:"done" (via finish) ∨ stream end
  };
  xhr.onerror = () => fail(new Error(`Network error during continue stream (status ${xhr.status})`));
  xhr.onabort = () => finish();
  xhr.ontimeout = () => fail(new Error('Continue stream request timed out'));

  if (signal?.aborted) {
    finish();
    return;
  }
  xhr.send(JSON.stringify({ message_id: messageId }));
}

// ─── [W87 mobile, W95 shape] Resume protocol v2 — POST /api/chat/continue with a cursor ──
//
// The production web's resumable streaming protocol (prod-fe-1.2.85 Dne +
// the ChatPage resume loop; Windows port: src/lib/chat-api.ts @ 3ed9b8c —
// this is the 1:1 mobile port of THAT shape, the W95-fixed semantics baked
// in). v1 (above) RE-DELIVERS the whole message; v2 SNAPSHOTS the
// server-side state and resumes from a cursor {run_id, seq, offset} —
// long answers recover without multi-MB replays, and the snapshot carries
// the PRE-ATTACH prefix (the parts streamed before the app was opened).
//
// Transport: the RN native XHR (the correct mobile idiom — RN's XHR
// delivers incremental responseText through its own native network stack;
// the O(n²) full-body re-slice cost that forced the W95 web/browser switch
// to fetch+getReader does not exist on this platform). The SSE framing,
// watchdog, abort channel, snapshot window and settle table are the W95
// contracts:
//   · chat:resume mode:snapshot OPENS the window; while open EVERY event is
//     buffered to the sink via onResumeWindowEvent (the web's im route —
//     INCLUDING chat:resume_blocks, the indexed pre-attach batches the
//     Windows pre-W95 parser DROPPED: empty apply → gap → cursor wipe →
//     "the parts before I opened the app are missing").
//   · snapshot_end applies via the sink; a FAILED apply (gap) settles
//     {kind:'retry', have:null} and STOPS READING (web parity).
//   · watchdog: 30 s no-data abort (pm); caller abort classifies cancelled.
//
//   attempt result (ResumeStepResult) drives the screen's retry policy
//   (watchdog 30 s, max 10, backoff 1 s→30 s ×jitter, max_duration free).

export interface ContinueV2Options {
  chatId?: string;
  have?: ResumeCursor | null;
}

export interface ContinueV2Callbacks extends SSECallbacks {
  /**
   * chat:resume handshake events. For mode:'snapshot_end' the sink applies
   * the snapshot and may return false = apply FAILED (gap) — the transport
   * then stops reading and settles a retry with have:null, exactly the
   * web's `if(!pe)return{kind:"retry",sawSnapshot:M,have:null}`.
   */
  onResumeEvent?: (data: Record<string, unknown>) => boolean | void;
  /**
   * [W95] EVERY event observed while the snapshot window is open (the
   * web's `if(_){im(_,se);continue}`): the head completion (metadata.
   * resume_snapshot), chat:resume_blocks batches, subagent:record
   * payloads, status/source frames — all buffered into the accumulator
   * instead of dispatching live; the screen replays them after the apply.
   */
  onResumeWindowEvent?: (ev: { type?: unknown; data?: unknown }) => void;
  /** A numbered event advanced the cursor (the screen stores the new one). */
  onCursorAdvance?: (cursor: ResumeCursor) => void;
}

/**
 * One v2 continue attempt (the web's inner `f`): POST /api/chat/continue
 * {message_id, resume_protocol: 2, chat_id, resume_client_id, have} and
 * run the resume-aware SSE loop until the stream ends, aborts, or the
 * watchdog trips. Resolves the step outcome — the CALLER owns retries.
 */
export async function streamChatContinueV2(
  messageId: string,
  callbacks: ContinueV2Callbacks,
  signal?: AbortSignal,
  options: ContinueV2Options = {},
): Promise<ResumeStepResult> {
  const token = await api.getToken();
  if (!token) throw new Error('No auth token');

  const { chatId, have } = options;
  let haveCursor: ResumeCursor | null = have ?? null;

  // The web's Dne body: message_id always; the v2 fields only when
  // resumeProtocol is set (we always speak v2 here — v1 is the fallback fn).
  const body: Record<string, unknown> = { message_id: messageId };
  body.resume_protocol = RESUME_PROTOCOL;
  if (chatId) body.chat_id = chatId;
  body.resume_client_id = getResumeClientId();
  if (haveCursor) body.have = haveCursor;

  let settled = false;
  let sawSnapshot = false;
  let sawDone = false;
  let protocolDetected: 1 | 2 | null = null;
  let stepResult: ResumeStepResult | null = null;
  // The snapshot window flag (the web's `_ != null`): opened by
  // chat:resume mode:snapshot, closed by snapshot_end (or the sink's
  // failed-apply settle). While OPEN every event buffers via
  // onResumeWindowEvent — nothing dispatches live.
  let snapshotWindowOpen = false;
  // pm(): the 30 s data watchdog — kicked on EVERY chunk; a live stream of
  // heartbeats never trips it, silence does (abort → the handlers below
  // return the retry classification). The watchdog aborts the SAME XHR
  // the caller's signal aborts — one abort channel, the flags decide the
  // classification.
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdogFired = false;
  const kickWatchdog = () => {
    if (watchdogTimer) clearTimeout(watchdogTimer);
    watchdogTimer = setTimeout(() => {
      watchdogFired = true;
      try { xhr.abort(); } catch { /* settled */ }
    }, RESUME_WATCHDOG_MS);
  };
  const stopWatchdog = () => { if (watchdogTimer) clearTimeout(watchdogTimer); watchdogTimer = null; };

  // Single-settle (idempotent, mirrors finish/fail above).
  const settle = (r: ResumeStepResult) => {
    if (settled) return;
    settled = true;
    stopWatchdog();
    stepResult = r;
  };

  const xhr = new XMLHttpRequest();
  xhr.open('POST', `${BASE}/api/chat/continue`, true);
  xhr.responseType = 'text';
  // Dne header parity: Authorization, Content-Type, Accept-Language,
  // X-FE-Version. NO Cookie, NO X-Signature (the web's continue carries no
  // signature — R2 §7's contract, confirmed in the 1.2.85 bundle). The FE
  // version uses the CURRENT scraped value where available (a stale
  // constant can 426), falling back to the bundled version.
  xhr.setRequestHeader('Authorization', `Bearer ${token}`);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.setRequestHeader('Accept', 'text/event-stream');
  xhr.setRequestHeader('Accept-Language', 'en-US');
  // [W97] the site persona (all three chat transports match).
  xhr.setRequestHeader('Origin', SITE_ORIGIN);
  xhr.setRequestHeader('Referer', `${SITE_ORIGIN}/`);
  xhr.setRequestHeader('User-Agent', SITE_USER_AGENT);
  xhr.setRequestHeader('X-FE-Version', getFeVersion() ?? ZAI_FE_VERSION);

  const onAbort = () => { try { xhr.abort(); } catch { /* settle via handlers */ } };
  signal?.addEventListener?.('abort', onAbort);
  const dropAbortListener = () => signal?.removeEventListener?.('abort', onAbort);

  // The v2 event router (the web's inner loop body): snapshot window, cursor
  // advance, done-detect, ordinary dispatch. `return` = stop routing this
  // feed chunk (settled).
  const routeEvent = (ev: { type?: unknown; data?: unknown; seq?: unknown; run_id?: unknown }) => {
    if (settled) return;
    if (protocolDetected === null) {
      protocolDetected = ev.type === 'chat:resume' ? 2 : 1;
      if (protocolDetected === 2) kickWatchdog(); // arm the watchdog for v2
    }
    if (ev.type === 'heartbeat') return;
    // ── resume handshake ──
    if (ev.type === 'chat:resume') {
      const data = (ev.data ?? {}) as Record<string, unknown>;
      if (data.status === 'reconnect') {
        settle({ kind: 'retry', reason: String(data.reason ?? ''), sawSnapshot, have: haveCursor });
        return;
      }
      // Window open/close mirror the web's `_` accumulator lifecycle.
      if (data.mode === 'snapshot') snapshotWindowOpen = true;
      // mode:snapshot opens the window in the screen; snapshot_end applies
      // it. The web on a FAILED apply (gap) stops reading and retries with
      // have=null IMMEDIATELY (no half-applied stream state).
      const applied = callbacks.onResumeEvent?.(data);
      if (data.mode === 'snapshot_end') {
        snapshotWindowOpen = false;
        const seeded = cursorFromSnapshot(data);
        if (seeded) { haveCursor = seeded; sawSnapshot = true; }
        if (applied === false) {
          // Apply failed (snapshot gap): fresh cursor, no half-applied state.
          settle({ kind: 'retry', sawSnapshot, have: null });
          return;
        }
      }
      return;
    }
    // ── [W95] snapshot window: while OPEN, every event is buffered into
    // the accumulator via onResumeWindowEvent (the web's
    // `if(_){im(_,se);continue}`) — including chat:resume_blocks, which
    // a naive port drops (the Windows pre-W95 bug: empty apply → gap →
    // cursor wipe → the pre-attach prefix NEVER rendered). Nothing
    // dispatches live inside the window; the screen replays the buffered
    // events after the apply.
    if (snapshotWindowOpen) {
      callbacks.onResumeWindowEvent?.(ev as { type?: unknown; data?: unknown });
      return;
    }
    // ── RESUME_* error codes (chat:completion data.error.code) ──
    const resumeCode = extractResumeErrorCode(ev as { type?: unknown; data?: unknown });
    if (resumeCode) {
      settle({ kind: 'error', action: resumeErrorDecision(resumeCode), have: haveCursor });
      return;
    }
    // ── numbered events advance the cursor (active run, newer seq) ──
    if (haveCursor) {
      const advanced = advanceCursor(haveCursor, ev as { run_id?: unknown; seq?: unknown });
      if (advanced !== haveCursor) {
        haveCursor = advanced;
        callbacks.onCursorAdvance?.(advanced as ResumeCursor);
      }
    }
    // ── done-detection (nm): data.done===true && scope!=="subagent" ──
    if (isMessageDoneEvent(ev as { type?: unknown; data?: unknown })) sawDone = true;
    // ── ordinary events flow to the standard dispatcher ──
    try {
      // finish() is wired to done-flagging only: the loop (not the
      // dispatcher) owns settling — an in-stream error routes to
      // callbacks.onError by handleSSEEvent and the loop classifies.
      handleSSEEvent(ev as SSEEvent, callbacks, (viaDone) => { if (viaDone) sawDone = true; });
    } catch { /* in-stream error shapes already routed */ }
  };

  // Same incremental SSE parser shape as v1 above (RN XHR responseText).
  let pending = '';
  let processedOffset = 0;
  const feed = (chunk: string) => {
    if (!chunk || settled) return;
    callbacks.onActivity?.();
    kickWatchdog();
    pending += chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const events = pending.split('\n\n');
    pending = events.pop() || '';
    for (const eventStr of events) {
      if (!eventStr.trim() || settled) continue;
      for (const line of eventStr.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        let ev: { type?: unknown; data?: unknown; seq?: unknown; run_id?: unknown };
        try {
          ev = JSON.parse(jsonStr) as typeof ev;
        } catch { continue; } // heartbeat / partial line
        routeEvent(ev);
        if (settled) return;
      }
    }
  };

  const flushXhr = () => {
    try {
      const full = xhr.responseText;
      if (full.length > processedOffset) {
        const chunk = full.slice(processedOffset);
        processedOffset = full.length;
        feed(chunk);
      }
    } catch { /* responseText not ready yet */ }
  };
  xhr.onprogress = flushXhr;
  xhr.onload = () => {
    flushXhr();
    dropAbortListener();
    if (settled) return;
    // Transport-level reject (auth/network) — the web's Dne throws the
    // parsed JSON here; classify as retry for v2 (the screen decides give-up).
    if (xhr.status !== 200) {
      settle({ kind: 'retry', sawSnapshot, have: haveCursor });
      return;
    }
    // Normal stream end: v1-mode streams are terminal for the message
    // (the web's v1_ended); v2 streams end without done → retry with the
    // cursor (the server will snapshot the delta).
    if (protocolDetected !== 2) settle({ kind: 'v1_ended', have: haveCursor });
    else if (sawDone) settle({ kind: 'done', have: haveCursor });
    else settle({ kind: 'retry', sawSnapshot, have: haveCursor });
  };
  xhr.onerror = () => {
    dropAbortListener();
    if (!settled) settle({ kind: 'retry', sawSnapshot, have: haveCursor });
  };
  xhr.onabort = () => {
    dropAbortListener();
    if (settled) return;
    // watchdog trip or caller abort: the caller's signal decides which.
    if (signal?.aborted) settle({ kind: 'cancelled', have: haveCursor });
    else if (watchdogFired) settle({ kind: 'retry', sawSnapshot, have: haveCursor }); // 30 s silence
    else settle({ kind: 'retry', sawSnapshot, have: haveCursor }); // defensive
  };
  xhr.ontimeout = () => { dropAbortListener(); if (!settled) settle({ kind: 'retry', sawSnapshot, have: haveCursor }); };

  if (signal?.aborted) {
    dropAbortListener();
    return { kind: 'cancelled', have: haveCursor };
  }
  stopWatchdog();
  kickWatchdog(); // armed until first byte; every chunk re-kicks
  xhr.send(JSON.stringify(body));

  // Resolve once settled (XHR events drive everything; the promise resolves once).
  return await new Promise<ResumeStepResult>(resolve => {
    const poll = () => { if (stepResult) resolve(stepResult); else setTimeout(poll, 25); };
    poll();
  });
}

function handleSSEEvent(event: SSEEvent, callbacks: SSECallbacks, finish: (viaPhaseDone?: boolean) => void) {
  switch (event.type) {
    case 'status':
      callbacks.onStatus(event.data as MessageStatusHistory);
      break;

    case 'source':
    case 'citation': {
      const source = event.data as MessageSource;
      if (source) callbacks.onSource(source);
      break;
    }

    case 'chat:completion': {
      const data = event.data as ChatCompletionData;
      // R2 §9.2: the server can return HTTP 200 and deliver the real failure
      // INSIDE the stream (426 signature/version / 404 / 429). The error lives
      // at `data.error` AND nested `data.data.error`; the human message field
      // is `detail` (R2 wire shape) — message/content are fallbacks. Without
      // this branch the error fell through the parser, onDone fired, and an
      // EMPTY assistant bubble was persisted server-side (review 4-a B1).
      const errObj =
        data?.error ??
        (data as unknown as { data?: { error?: ChatCompletionData['error'] } })?.data?.error;
      if (errObj) {
        const code = errObj.code ?? 'unknown';
        const msg = errObj.detail ?? errObj.message ?? errObj.content ?? 'in-stream error';
        // FIX C: capture the RAW error payload BEFORE collapsing to
        // `[code] message` — providerCode/extra/trace fields ride the raw
        // JSON and were previously lost to the logs (the INTERNAL_ERROR
        // forensics gap, Task 10 4d).
        try {
          console.warn(`[chat-api] sse error raw: ${JSON.stringify(errObj).slice(0, 600)}`);
        } catch {
          // non-serializable payload — the collapsed log below still fires
        }
        // R2 §6.3 error routing: CAPTCHA codes go to the captcha flow (open
        // challenge → retry with captcha_verify_param), everything else is a
        // terminal error. Falls back to onError when no handler is wired.
        if (
          callbacks.onCaptchaRequired &&
          (code === 'FRONTEND_CAPTCHA_REQUIRED' ||
            code === 'CAPTCHA_VERIFICATION_FAILED' ||
            code === 'CAPTCHA_UNAVAILABLE')
        ) {
          callbacks.onCaptchaRequired(code, msg);
          return;
        }
        // "Message ongoing" rejection — BEFORE the limit classifier (an
        // ongoing-class text like "a concurrent message is being processed"
        // would classify as concurrency → busy → 7 s resend of the same ids
        // while the server turn runs: the double-send poison that bricked
        // chats). The turn never started; the CHAT is busy — the consumer
        // rolls this turn back and listens to the ongoing one instead.
        if (callbacks.onMessageOngoing && isMessageOngoingRejection(code, msg)) {
          callbacks.onMessageOngoing(String(code), msg);
          return;
        }
        // R2 §6.3 limit family: route BEFORE the generic onError so the
        // screen can roll the turn back (bubbles removed + composer text
        // restored) instead of leaving a dead [Error: …] bubble.
        if (callbacks.onLimitHit) {
          const kind = classifyLimitError(code, msg);
          if (kind) {
            callbacks.onLimitHit(kind, String(code), msg);
            return;
          }
        }
        callbacks.onError(new Error(`[${code}] ${msg}`));
        return;
      }
      // Raw payload hook (block accumulator) — before the legacy delta
      // routing so consumers see tool_call/tool_response events that have
      // no delta_content.
      callbacks.onCompletion?.(data);
      // Gate onToken on non-subagent scope: subagent-scoped answer/thinking
      // deltas are routed to the per-task subagent store via onCompletion →
      // pushSubagent. Calling onToken here too would leak them into the
      // parent message accumulator as top-level text/reasoning blocks
      // (Windows: spawns many heavy iframes via RichContent → crash;
      // mobile: leaks but tolerates due to lighter NativeMarkdown renderer).
      if (data?.delta_content && data?.scope !== 'subagent') {
        callbacks.onToken(data.delta_content, data.phase || 'answer');
      }
      if (data?.phase === 'done') {
        // Real completion — raise the flag INSIDE finish so the settle
        // carries completed:true even if a queued settle races (fix: the
        // quiet-close detection must never fire after a real done).
        finish(true);
      }
      break;
    }

    case 'chat:title': {
      const title = event.data as string;
      if (title) callbacks.onTitle(title);
      break;
    }

    case 'subagent:record': {
      // Round 38-b: per-task sub-agent transcript (web uz() input) → the
      // accumulator's subagent store via the screen's callback.
      if (event.data != null) callbacks.onSubagentRecord?.(event.data);
      break;
    }

    case 'chat:message:delta':
    case 'message': {
      const data = event.data as { content?: string };
      if (data?.content) {
        callbacks.onToken(data.content, 'answer');
      }
      break;
    }

    case 'chat:message':
    case 'replace': {
      // Full content replace — we don't handle this yet
      break;
    }

    case 'notification': {
      const data = event.data as { type?: string; content?: string };
      if (data?.type && data?.content) {
        callbacks.onNotification(data.type, data.content);
      }
      break;
    }

    case 'conn:heartbeat':
      // Silently ignore
      break;

    default:
      // Unknown event — ignore
      break;
  }
}

// ─── R5 §2: GET /api/tasks/running — server-side running-task discovery ────
//
// The web polls this every 30 s + on window focus + on network reconnect
// (TanStack `refetchInterval: 30 * 1e3`, R5 §2.2) and ties tasks to chats
// via `chat_id` — the SAME relay key the completions body carries (R5 §1.3).
// This is the server's authoritative "a message is ongoing in this chat"
// signal: it stays listed while the worker runs, no matter how many
// devices/transports disconnected. Guest tokens receive 403 — return null
// and let the caller fall back to the local done:false heuristic.
//
// Response shape (R5 §2.4): { summary, tasks_by_kind: { normal, cron,
// long_term_task } } — we flatten to the only field the app needs.
export interface RunningTask {
  task_kind: 'normal' | 'cron' | 'long_term_task';
  chat_id: string;
  /** The task's own id — the ASSISTANT MESSAGE UUID (R5 §16 invariant 1:
   *  task_id == the completions body's `id`). Used by the
   *  LOST-BUBBLE RECOVERY in probeRunningTasks to fabricate the optimistic
   *  assistant message a mid-stream chat switch threw away before
   *  persistTurn could write it to the server. Some relay builds name it
   *  `id` or `assistant_id` — all three read defensively. */
  task_id?: string;
  id?: string;
  assistant_id?: string;
  title?: string;
  flags?: string[];
}

export async function fetchRunningTasks(): Promise<RunningTask[] | null> {
  try {
    const res = await api.request<{
      summary?: unknown;
      tasks_by_kind?: Record<string, RunningTask[]>;
    }>('/api/tasks/running', { auth: true, timeoutMs: 8000 });
    const kinds = res?.tasks_by_kind;
    if (!kinds || typeof kinds !== 'object') return [];
    const flat: RunningTask[] = [];
    for (const list of Object.values(kinds)) {
      if (!Array.isArray(list)) continue;
      for (const t of list) {
        if (t && typeof t === 'object' && typeof (t as RunningTask).chat_id === 'string') {
          // Normalize the task id across the field names relay builds use
          // (task_id / id / assistant_id) into `task_id` so the
          // lost-bubble-recovery has ONE canonical field to read.
          const raw = t as RunningTask & { task_id?: unknown; id?: unknown; assistant_id?: unknown };
          const normalized: RunningTask = { ...(t as RunningTask) };
          const tid =
            typeof raw.task_id === 'string' ? raw.task_id :
            typeof raw.id === 'string' ? raw.id :
            typeof raw.assistant_id === 'string' ? raw.assistant_id : undefined;
          if (tid) normalized.task_id = tid;
          flat.push(normalized);
        }
      }
    }
    return flat;
  } catch (e) {
    // Guest tokens are DENIED this endpoint (403, R5 header note) — for them
    // "cannot see tasks" is the PERMANENT truth, so return a definitive
    // empty answer (the callers' settle logic may run). Any other failure
    // (network / timeout / 401-expired) returns null = truth UNKNOWN: the
    // callers then stay on the safe side and never settle a possibly-live
    // turn on missing data. (401 is NOT definitive: the token may be
    // mid-refresh / recoverable — a definitive empty there could settle a
    // live turn and unblock a double-send.)
    const status = (e as { status?: unknown } | null)?.status;
    if (status === 403) return [];
    return null;
  }
}

// ─── R5 §14 #4: POST /api/tasks/stop/{task_id} — stop a server-side task ───
//
// task_id == the assistant message UUID (R5 §16 invariant 1). Aborting the
// local SSE listener does NOT stop the server worker (R2 §6.5) — the web
// hits this endpoint on stop so the task disappears from /tasks/running.
// For the app this is what keeps an explicit stop EXPLICIT: without it the
// running-task poller would see the task still listed and re-attach to a
// turn the user killed. Best-effort — the local state settles either way.
export async function stopTask(taskId: string, reason = 'user_stop'): Promise<boolean> {
  try {
    await api.request(`/api/tasks/stop/${taskId}`, {
      method: 'POST',
      body: { reason },
      auth: true,
      timeoutMs: 8000,
    });
    return true;
  } catch (e) {
    console.warn('[chat-api] server task stop failed (continuing):', e instanceof Error ? e.message : e);
    return false;
  }
}
