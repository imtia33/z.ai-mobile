/**
 * z.ai chat types — exact shapes from R2/R3 research.
 * No assumptions, all verified against the live API + bundle.
 */

// ─── Chat record (from GET /api/v1/chats/{id}) ──────────────────────────

export interface ChatMeta {
  auto_web_search: boolean;
  flags: string[];
  mcp_servers: string[];
  models: string[];
  workspace_id: string;
  /** Intern-mode bot id — the web sends it as `workspace_id` to the R8
   *  workspace endpoints (bundle T0e/QC parity). */
  bot_id?: string;
  tags?: string[];
}

export interface ChatParams {
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  [key: string]: unknown;
}

export interface MessageFile {
  type: string;
  url: string;
  name?: string;
  [key: string]: unknown;
}

export interface MessageSource {
  id: string;
  type: string;
  url: string;
  title: string;
  text?: string;
  favicon?: string;
  refId?: string;
  [key: string]: unknown;
}

export interface MessageStatusHistory {
  action: string;
  [key: string]: unknown;
}

/** Server-stored assistant message content block (live-bundle verified):
 * {type:"text",content:string} | {type:"reasoning",content:string} |
 * {type:"tool_calls",content:[...],results?}. The web renders text blocks
 * as the markdown body and reasoning blocks as the thinking panel. */
export interface ContentBlock {
  type: string;
  content?: unknown;
  [key: string]: unknown;
}

export interface Message {
  id: string;
  parentId: string | null;
  childrenIds: string[];
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  files?: MessageFile[];
  models?: string[];
  model?: string;
  modelName?: string;
  modelIdx?: number;
  done?: boolean;
  // R3 §2.6 wire contract: error is an OBJECT (or absent), never a boolean —
  // a boolean here 500s the Go unmarshaler on updateChat (review 4-a A1).
  // R3 §2.6 types the error object as { code?: string | number; content: string }
  // — content is REQUIRED (set on failed assistant messages).
  error?: { code?: string | number; content: string } | null;
  info?: unknown;
  sources?: MessageSource[];
  statusHistory?: MessageStatusHistory[];
  code_executions?: MessageSource[];
  content_blocks?: ContentBlock[];
  extra?: {
    im_context?: unknown;
    interrupt_resume?: unknown;
  };
  originalContent?: string;
  /**
   * Reasoning-channel accumulation — R2 §5.3 `chat:completion` deltas with
   * `phase === 'thinking'`. Rendered by the collapsible "Thinking" panel
   * (Amplify ReasoningMarkdown / ai-elements/reasoning form) instead of being
   * concatenated into `content`. Wiring the phase-buffer in
   * app/(chat)/index.tsx `onToken` is a documented follow-up (review 4-c
   * Part 3 — today the deltas are parsed but dropped).
   */
  thinkingContent?: string;
}

export interface ChatData {
  id: string;
  title?: string;
  models: string[];
  params: ChatParams;
  messages: Message[];
  currentId: string | null;
  history: {
    currentId: string | null;
    messages: Record<string, Message>;
  };
  files: MessageFile[];
  originalChatId?: string;
  branchPointMessageId?: string;
  // ── Create-time-only fields (R3 §2.2 + §7.9) ────────────────────────────
  // The web's create payload (tse) carries these; the server stores `type`
  // on the outer Chat record (Chat.type: 'default' | 'intern' |
  // 'general_agent') and the list endpoint's `type=agent` filter matches it.
  // WITHOUT `type: 'general_agent'` at create time an agent-mode chat is
  // filed as `default` and NEVER shows up in the agent history listing —
  // exactly the "agent chat history fetch is missing" symptom.
  /** Chat type: 'general_agent' for agent-mode chats (R3 §7.9:
   * `type: o() === "intern" ? "intern" : o() === "agent" ? "general_agent" : "default"`). */
  type?: string;
  /** Capability flags (R5 §2.3): agent scene flags, e.g. ['general_agent']. */
  flags?: string[];
  /** Create timestamp (web sends Date.now() — ms). */
  timestamp?: number;
  /** V2 PROTOCOL PARITY (web `rr` create payload, worklog R10): the web
   * always rides `message_version: 1` (from the st=Ce(1) default) on
   * /api/v1/chats/new — the server-side storage-row version marker. */
  message_version?: number;
}

export interface Chat {
  id: string;
  user_id: string;
  title: string;
  chat: ChatData;
  updated_at: number;
  created_at: number;
  share_id: string | null;
  archived: boolean;
  pinned: boolean;
  meta: ChatMeta;
  folder_id: string | null;
  message_version: number;
  // V2 COMPLETION PROTOCOL (2026-09-27 research, worklog R3/R4/R10): the
  // server rolled out a global `completion_version` flag (GET /api/config →
  // "2" live). The web forks its WRITE path on it: for "2" chats the SERVER
  // is the sole content owner (client full-replaces are off-contract — the
  // "updateChat 401 / bricked chat" root cause). The web reads the GLOBAL
  // config value, but records may also carry a per-chat field — read it
  // defensively and fall back to the global flag.
  completion_version?: string;
  type: 'default' | 'intern' | 'general_agent';
  im_context: unknown | null;
}

// ─── Chat summary (from GET /api/v1/chats/?page=1) ──────────────────────

export interface ChatSummary {
  id: string;
  title: string;
  updated_at: number;
  created_at: number;
  type: string;
  im_context: unknown | null;
  time_range?: string; // client-added for UI grouping
}

// ─── Chat completions request body (from R2 §2) ─────────────────────────

export interface ChatCompletionFeatures {
  image_generation: boolean;
  web_search: boolean;
  auto_web_search: boolean;
  // R10 §4 (server-verified 400 fix): preview_mode is a BOOLEAN per-model
  // capability switch ("true when model supports it AND user enabled it"),
  // NOT a string mode name — R2 §2's "default"|"web"|... comment was a
  // bundle misreading. The Go server rejects a string here with 400
  // "Mismatch type bool with value string".
  preview_mode: boolean;
  flags: string[];
  enable_thinking: boolean;
  // R2 §2: "max" | "low" | "medium" | "high" (only when model supports it
  // AND thinking enabled) — "medium" was missing from this union before.
  reasoning_effort?: 'low' | 'medium' | 'high' | 'max';
  vlm_tools_enable?: boolean;
  vlm_web_search_enable?: boolean;
  vlm_website_mode?: boolean;
}

// ─── Top-level completions `extra` object (bundle Ke()/Ft()) ─────────────
//
// The web call site spreads a caller-provided object into Tn and conditionally
// adds (index-BjHUnlhR.js, send flow):
//  · Tn.ppt = {template_id, template_type?}  — ppt_composer/ppt_agent flags
//  · Tn.long_term_task = true                — scheduled runs
//  · Tn.scene_option = {scene, options}      — scene sub-option picks
//    (options entries: {option_id, item_id, on_finish}, built from the
//    scene-options store `Object.values(s(yn)).map(...)`)
//  · Tn.interrupt_resume                     — AskUserQuestion resume
// Item ids are SERVER-GENERATED (scene-cfg) — resolved by label at send time
// in lib/scene-cfg.ts (live capture 2026-09-23).
export interface SceneOptionEntry {
  option_id: string;
  item_id: string;
  on_finish: string | null;
}

export interface SceneOption {
  /** scene-cfg scene id: 'ai-writing' (write), 'data-insight' (analysis). */
  scene: string;
  options: SceneOptionEntry[];
}

export interface ChatCompletionExtra {
  scene_option?: SceneOption;
  ppt?: { template_id?: string; template_type?: number };
  long_term_task?: boolean;
  /** [WAVE64-askUser] the AskUserQuestion interrupt-resume body (web
   *  composer contract — message_id/tool_call_id/resume_type/payload/skip).
   *  Typed loose on the wire side; blocks.ts exports the strict shape. */
  interrupt_resume?: AskUserResumeWire;
}

/** Wire shape of extra.interrupt_resume (structural mirror of blocks.ts's
 *  AskUserResume, held loose so the request body stays JSON-clean). */
export interface AskUserResumeWire {
  message_id: string;
  tool_call_id: string;
  resume_type: string;
  payload: { answers?: unknown[] };
  skip: boolean;
  [key: string]: unknown;
}

export interface ChatCompletionRequest {
  stream: true;
  model: string;
  messages: Array<{
    role: 'user' | 'assistant' | 'system';
    content: string;
  }>;
  signature_prompt: string;
  // [WAVE69/70-PORT — fe-1.2.38 research §3] selected plugins (the composer's
  // plugin chips; web ChatPage ha[2] + user record extra.plugin_refs).
  // Omitted from the wire body when nothing is selected.
  plugin_refs?: string[];
  // R2 §2 params: settings.params spread (temperature/top_p/top_k numbers) +
  // format string, keep_alive NUMBER (seconds — R2 §2 recommended interface
  // `keep_alive?: number`; R3 §2.3 `keep_alive?: number | null` "keep-alive
  // seconds"; R7 §7.1), stop string[]. Go unmarshals keep_alive as a number —
  // a string here would 400 "Mismatch type number with value string", the
  // same class of bug as the Task-5 preview_mode string/bool rejection.
  params: {
    format?: string;
    keep_alive?: number;
    stop?: string[];
    temperature?: number;
    top_p?: number;
    top_k?: number;
    [key: string]: unknown; // R2 §2: settings.params passthrough
  };
  // Top-level `extra` OBJECT (bundle index-BjHUnlhR.js Ke()/Ft(): the web
  // call site builds Tn = {...extra} and Ft() destructures it back —
  // `extra: xr` in the body). R2 §2's `extra: <string[]>` reading was the
  // v1/MCP shape; the v2 completions body carries the object below. The app
  // previously sent neither; scene picks now ride it (lib/scene-cfg.ts).
  extra?: ChatCompletionExtra;
  // R2 §2: uploaded file refs (id, type, name, …) — same MessageFile shape
  // as ChatData.files (R3 §2.2 enforces []MessageFile server-side).
  files?: MessageFile[];
  mcp_servers?: string[];
  features: ChatCompletionFeatures;
  variables: Record<string, string>;
  session_id: string;
  chat_id: string;
  id: string;
  current_user_message_id?: string;
  current_user_message_parent_id?: string | null;
  // V1 fork (web `za` map, worklog R1/R4): for completion_version "1" chats
  // the web sends `model_item` (the full Model record) instead of the
  // current_user_* id pair. Only ever sent on the v1 endpoint
  // (/api/chat/completions, no /v2).
  model_item?: unknown;
  background_tasks?: {
    title_generation: boolean;
    tags_generation: boolean;
  };
  // R2 §2 conditional fields (documented, not currently sent by the app):
  // stream_options only when stream AND model.capabilities.usage;
  // captcha_verify_param only when settings.features.enable_captcha.
  // Raw web parity: the SDK's success payload is forwarded UNCHANGED (the web
  // resolves BN() straight into the body) — usually a string, but never
  // String()-coerced, so an object payload survives verbatim.
  stream_options?: { include_usage: boolean };
  captcha_verify_param?: string | Record<string, unknown>;
}

// ─── SSE event types (from R2 §3.7) ─────────────────────────────────────

export type SSEEventType =
  | 'status'
  | 'source'
  | 'citation'
  | 'chat:completion'
  | 'chat:title'
  | 'chat:tags'
  | 'chat:message:delta'
  | 'message'
  | 'chat:message'
  | 'replace'
  | 'notification'
  | 'conn:heartbeat'
  | 'ppt:control'
  | 'writing:stage'
  | 'subagent:record';

export interface SSEEvent {
  type: SSEEventType;
  data: unknown;
}

// chat:completion data payload
export interface ChatCompletionData {
  delta_content?: string;
  delta_name?: string;
  delta_arguments?: string;
  phase: 'answer' | 'thinking' | 'tool_call' | 'tool_response' | 'done';
  chatPhase?: string;
  // [WAVE70-PORT — fe-1.2.38 research §5/§7] the server's authoritative
  // per-turn model: with enable_switch_model_in_session the model rides
  // EVERY completions body per turn, and the server echoes the model that
  // ACTUALLY served the turn here (covers mid-chat switches AND
  // server-side fallback). The screen stamps it on the assistant row.
  selected_model_id?: string;
  // [WAVE71] additive SSE fields (fe-1.2.38 §8): per-turn token usage and
  // server-side content REWRITES (edit_content replaces the streamed answer
  // when present). (task_id already exists above.)
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; [k: string]: unknown };
  edit_content?: string;
  // R2 §9.2: in-stream error object (HTTP 200 + error inside SSE payload).
  // Wire field for the human-readable reason is `detail` (R2 §9.2 shape).
  error?: { code?: string | number; message?: string; content?: string; detail?: string } | null;
  metadata?: {
    tool_call_id?: string;
    [key: string]: unknown;
  };
  message?: { id: string };
  content_blocks?: unknown[];
  content?: string;
  agent_id?: string;
  subagent_type?: string;
  task_id?: string;
  tool_name?: string;
  status?: string;
  /** Stream scope: "legacy" (main message) | "subagent" (per-task store,
   *  bundle fi destructure @2818xxx — subagent events build separate block
   *  lists keyed by task_id, never the main message). */
  scope?: string;
}

// ─── Model (from R4 research) ────────────────────────────────────────────

export interface ModelCapabilities {
  agent_mode?: boolean | null;
  vision?: boolean | null;
  think?: boolean | null;
  web_search?: boolean | null;
  reasoning_effort?: boolean | null;
  preview_mode?: boolean | null;
  file_qa?: boolean | null;
  [key: string]: unknown;
}

export interface Model {
  id: string;
  name: string;
  object: string;
  created: number;
  owned_by: string;
  urlIdx: number;
  info: {
    id: string;
    user_id: string;
    base_model_id: string | null;
    name: string;
    params: {
      max_tokens?: number;
      temperature?: number;
      top_p?: number;
    };
    meta: {
      capabilities: ModelCapabilities;
      description: string;
      mcpServerIds: string[] | null;
      profile_image_url: string;
      [key: string]: unknown;
    };
  };
}
