/**
 * Content-block model for assistant messages — live-bundle forensics
 * (z.ai web bundle index-BjHUnlhR.js, research task 27-a).
 *
 * THREE structured block types exist in `message.content_blocks`
 * (messageVersion≥2 storage — the shape our server records and the batch
 * endpoint return):
 *
 *   {type:"text",      content:string}                      — full markdown
 *   {type:"reasoning", content:string}                      — thinking text
 *   {type:"tool_calls",content:ToolCall[], results?:ToolResult[]}
 *
 * `glm_block` and `mcp` are NOT content_blocks — they are legacy HTML
 * wrapper tags inside a text block's / message.content's markdown:
 *
 *   <glm_block attr="…">{"type":"tool_call"|"tool_result"|"mcp","data":…}</glm_block>
 *   <details type="reasoning" done="false"><summary>…</summary>> quote lines</details>
 *
 * This module provides:
 *   - the typed shapes (ToolCallItem / ToolResultItem / block unions),
 *   - per-tool display metadata (icon + human label — web maps B6e/Oo),
 *   - parseLegacySegments(): the marked-extension-equivalent scanner that
 *     splits a markdown string into md / reasoning / glm_block segments,
 *   - createBlockAccumulator(): the live SSE block builder — a port of the
 *     web's `jr` stream reducer (phase machine + content_blocks full-replace)
 *     so a streaming turn renders the same reasoning → tool_calls → text
 *     sequence the web renders.
 */
import type { ChatCompletionData, ContentBlock, Message } from '@/lib/types';
import { theme } from '@/constants/tokens';
import {
  AgentIcon,
  BookIcon,
  BrainIcon,
  ChatBubbleIcon,
  GlobeIcon,
  PencilIcon,
  PlanIcon,
  SearchIcon,
  TerminalIcon,
  ZapIcon,
  type AmplifyIconProps,
} from '@/components/icons/amplify-icons';
import React from 'react';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

// ─── Block shapes (verbatim from the bundle) ─────────────────────────────

/** OpenAI-style call object — content[] items of a tool_calls block. */
export interface ToolCallItem {
  id?: string;
  type?: string; // "function"
  function: {
    name: string;
    /** Raw JSON string, accumulated from SSE argument deltas. */
    arguments: string;
    /** Client-side JSON.parse of arguments (web: parsed_arguments). */
    parsed_arguments?: unknown;
    [key: string]: unknown;
  };
  /** Raw wire metadata of the call (tool_call_id / id / …). */
  metadata?: Record<string, unknown>;
  /** Round 38-b: the SUB-AGENT record(s) captured for this DELEGATE call
   *  (web: sub_agent_messages keyed by the Task call's id). Injected by
   *  BlockAccumulator.getBlocks() — see the subagent store below. */
  sub_agents?: SubAgentRecord[];
}

/** results[] entries of a tool_calls block — paired with content[] BY INDEX. */
export interface ToolResultItem {
  /** Web writes "completed"; renderer also accepts "error". */
  status?: string;
  /** Raw result payload (often stringified JSON). */
  content?: string;
  /** Parsed content (web: content_items = JSON.parse(content)). */
  content_items?: unknown;
  /** Echoes the paired call's id. */
  tool_call_id?: string;
  /** Metadata spread from the SSE tool_response event (browser?, ppt?,
   *  mcp_server?, duration?, …). */
  [key: string]: unknown;
}

export interface ToolCallsBlock {
  type: 'tool_calls';
  content: ToolCallItem[];
  results?: ToolResultItem[];
  [key: string]: unknown;
}

export interface TextBlock {
  type: 'text';
  content: string;
  [key: string]: unknown;
}

export interface ReasoningBlock {
  type: 'reasoning';
  content: string;
  [key: string]: unknown;
}

export type ChatBlock = TextBlock | ReasoningBlock | ToolCallsBlock | ContentBlock;

export function isToolCallsBlock(b: ContentBlock | undefined | null): b is ToolCallsBlock {
  return !!b && b.type === 'tool_calls' && Array.isArray((b as ToolCallsBlock).content);
}

// ─── Parsed-arguments accessors ──────────────────────────────────────────

// Render-performance round (audit fix): blocks are re-cloned per stream
// flush (BlockAccumulator.getBlocks → snapshot()), so parsed_arguments is
// absent on every clone and parseArgs re-ran JSON.parse of the FULL
// argument string for EVERY tool row on EVERY flush (3.5Hz × rows ×
// multi-KB args for file writes). Cache the parse per call id + raw string
// — bounded, content-checked (a growing args delta stream misses until the
// call completes, then hits forever).
const PARSE_ARGS_CACHE = new Map<string, { raw: string; parsed: Record<string, unknown> }>();
const PARSE_ARGS_CACHE_MAX = 300;

export function parseArgs(item: ToolCallItem | undefined | null): Record<string, unknown> {
  if (!item) return {};
  if (
    item.function.parsed_arguments &&
    typeof item.function.parsed_arguments === 'object' &&
    // [WAVE64-askUser] UN-STICK the empty object: a snapshot mid-stream can
    // carry parsed_arguments = {} (safeJsonParse of a partial args string
    // defaults to {}), and the early return then pinned that stale {} for
    // the rest of the turn even after the raw string completed — the
    // "blank questions forever" defect. An EMPTY object always falls
    // through to a fresh raw re-parse (hit or miss — never a stale miss).
    Object.keys(item.function.parsed_arguments as Record<string, unknown>).length > 0
  ) {
    return item.function.parsed_arguments as Record<string, unknown>;
  }
  const raw = item.function.arguments;
  if (typeof raw !== 'string' || raw.length === 0) return {};
  const key = item.id ?? raw;
  const hit = PARSE_ARGS_CACHE.get(key);
  if (hit && hit.raw === raw) return hit.parsed;
  const parsed = safeJsonParse<Record<string, unknown>>(raw, {});
  if (PARSE_ARGS_CACHE.size >= PARSE_ARGS_CACHE_MAX) {
    const oldest = PARSE_ARGS_CACHE.keys().next().value;
    if (oldest !== undefined) PARSE_ARGS_CACHE.delete(oldest);
  }
  PARSE_ARGS_CACHE.set(key, { raw, parsed });
  return parsed;
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Result of a call at index i (results are paired BY INDEX — bundle p4:
 *  `const O = i().results[s(L)]`). */
export function resultAt(block: ToolCallsBlock, index: number): ToolResultItem | undefined {
  const r = block.results;
  if (!Array.isArray(r)) return undefined;
  const entry = r[index];
  return entry && typeof entry === 'object' ? (entry as ToolResultItem) : undefined;
}

/** Web KO loading rule: `!messageDone && status!=='completed' && !=='error'`. */
export function isCallLoading(block: ToolCallsBlock, index: number, messageDone: boolean): boolean {
  if (messageDone) return false;
  const status = resultAt(block, index)?.status;
  return status !== 'completed' && status !== 'error';
}

/** Round 46 (user: the success/failure indicator rides the TOOL ICON itself —
 * no separate status glyph): maps a call's loading/status onto the icon-chip
 * TONE — loading → accent (the old spinner's signal), error → danger (red),
 * completed → success (green), anything else → the caller's idle fallback.
 * The chain steps already colored their bare glyphs this way (SubagentChain
 * isError→iconError / isComplete→success); this brings rows and cards to the
 * SAME semantics. */
export function statusTone(status: string | undefined, loading: boolean, idle: ToolTone = 'default'): ToolTone {
  if (loading) return 'accent';
  if (status === 'error') return 'danger';
  if (status === 'completed') return 'success';
  return idle;
}

/** Round 39 display helper — the RESULT PAYLOAD for the detail modal:
 *  content_items when it carries parsed data, else the raw content string.
 *  (content_items falls back to [] whenever content fails JSON.parse, so an
 *  empty array paired with a non-empty content string means "unparseable
 *  string" — the string renders better than "[]".) */
export function resultPayload(result: ToolResultItem | undefined | null): unknown {
  if (!result) return undefined;
  const items = result.content_items;
  if (
    Array.isArray(items) &&
    items.length === 0 &&
    typeof result.content === 'string' &&
    result.content.trim().length > 0
  ) {
    return result.content;
  }
  return items ?? result.content;
}

// ─── Per-tool display metadata (bundle icon map B6e + label map Oo) ──────

export type ToolTone = 'accent' | 'default' | 'success' | 'warning' | 'danger' | 'neutral';

/** Round 39 (user: "Check the icons choosed in amplify repo. Download those
 *  icon svgs and use those. Specially the agent icon."): the per-tool glyph
 *  is now an Amplify/Phosphor-style SVG component (components/icons/
 *  amplify-icons) instead of a MaterialCommunityIcons glyph-name string.
 *  MaterialCommunityIcons survives only behind the mciIcon adapter for the
 *  few tools with no clean Amplify glyph (presentation / image tools). */
export type ToolIconComponent = React.ComponentType<AmplifyIconProps>;

/** Adapter: MaterialCommunityIcons glyph name → ToolIconComponent. */
function mciIcon(name: string): ToolIconComponent {
  return function MaterialGlyph({ size = 16, color = theme('dark').foreground }) {
    return React.createElement(MaterialCommunityIcons, { name, size, color });
  };
}

export interface ToolMeta {
  icon: ToolIconComponent;
  tone: ToolTone;
}

const TOOL_META: Record<string, ToolMeta> = {
  // search family → SearchIcon
  search: { icon: SearchIcon, tone: 'accent' },
  search_images: { icon: SearchIcon, tone: 'accent' },
  msearch: { icon: SearchIcon, tone: 'accent' },
  zai_search_web_text: { icon: SearchIcon, tone: 'accent' },
  zai_search_web_scholar: { icon: SearchIcon, tone: 'accent' },
  zai_dr_search: { icon: SearchIcon, tone: 'accent' },
  retrieve: { icon: SearchIcon, tone: 'accent' },
  Glob: { icon: SearchIcon, tone: 'default' },
  Grep: { icon: SearchIcon, tone: 'default' },
  // web / fetch family → GlobeIcon
  visit_page: { icon: GlobeIcon, tone: 'accent' },
  open: { icon: GlobeIcon, tone: 'accent' },
  open_url: { icon: GlobeIcon, tone: 'accent' },
  click: { icon: GlobeIcon, tone: 'accent' },
  open_img_url: { icon: GlobeIcon, tone: 'accent' },
  WebFetch: { icon: GlobeIcon, tone: 'accent' },
  // read family → BookIcon
  Read: { icon: BookIcon, tone: 'default' },
  read_file: { icon: BookIcon, tone: 'default' },
  readFile: { icon: BookIcon, tone: 'default' },
  LS: { icon: BookIcon, tone: 'default' },
  // write / edit family → PencilIcon
  Write: { icon: PencilIcon, tone: 'default' },
  write_file: { icon: PencilIcon, tone: 'default' },
  writeFile: { icon: PencilIcon, tone: 'default' },
  Edit: { icon: PencilIcon, tone: 'default' },
  MultiEdit: { icon: PencilIcon, tone: 'default' },
  multi_edit: { icon: PencilIcon, tone: 'default' },
  apply_edits: { icon: PencilIcon, tone: 'default' },
  zai_generate_web_html: { icon: PencilIcon, tone: 'default' },
  zai_generate_slide_html: { icon: PencilIcon, tone: 'default' },
  // run / command family → TerminalIcon
  Bash: { icon: TerminalIcon, tone: 'neutral' },
  zai_dr_python: { icon: TerminalIcon, tone: 'neutral' },
  // delegate → THE agent icon (fluent:agents-16-filled)
  Task: { icon: AgentIcon, tone: 'success' },
  // plan / todo → PlanIcon
  TodoWrite: { icon: PlanIcon, tone: 'default' },
  TodoRead: { icon: PlanIcon, tone: 'default' },
  AskUserQuestion: { icon: ChatBubbleIcon, tone: 'warning' },
};

const PPT_TOOL_RE = /(^|_)(slides?|pages?|ppt)/i;
const IMAGE_TOOL_RE = /(image|img|paint|draw|picture)/i;
const THINK_TOOL_RE = /think|memory|reflect/i;

export function getToolMeta(name: string): ToolMeta {
  const exact = TOOL_META[name];
  if (exact) return exact;
  if (PPT_TOOL_RE.test(name)) return { icon: mciIcon('presentation'), tone: 'warning' };
  if (IMAGE_TOOL_RE.test(name)) return { icon: mciIcon('image-plus-outline'), tone: 'accent' };
  // Generic write/edit-family names (write_file / str_replace / mcp__*__write)
  // stay in the PencilIcon category (same matchers describeToolCall uses).
  if (WRITE_TOOL_RE.test(name) || EDIT_TOOL_RE.test(name)) return { icon: PencilIcon, tone: 'default' };
  if (/search|grep|query|find/i.test(name)) return { icon: SearchIcon, tone: 'accent' };
  if (/bash|shell|exec|command|python|script|run/i.test(name)) return { icon: TerminalIcon, tone: 'neutral' };
  if (THINK_TOOL_RE.test(name)) return { icon: BrainIcon, tone: 'default' };
  // MCP / unknown tools — user directive: the generic tool glyph is the
  // zap/bolt (replaces the wrench).
  return { icon: ZapIcon, tone: 'neutral' };
}

function basename(path: string): string {
  const parts = String(path).split('/');
  return parts[parts.length - 1] || path;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.slice(0, 40);
  }
}

function trunc(s: string, n: number): string {
  const v = s.replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
}

function firstStringArg(args: Record<string, unknown>): string {
  for (const v of Object.values(args)) {
    if (typeof v === 'string' && v.length > 0) return v;
    if (v && typeof v === 'object') {
      const nested = Object.values(v as Record<string, unknown>).find(x => typeof x === 'string');
      if (typeof nested === 'string') return nested;
    }
  }
  return '';
}

/** File-path argument keys seen across Claude-Code-style tools, z.ai native
 *  tools and MCP wrappers — round 37 (user: "instead of showing write file
 *  show the file name as well as the tool usage contains it"): file labels
 *  must name the FILE, never fall back to the first string arg (which for
 *  write-family calls is the CONTENT). Checked in order, first hit wins. */
const PATH_ARG_KEYS = [
  'file_path', 'filePath', 'path', 'notebook_path', 'target_file',
  'filename', 'file_name', 'file', 'abs_path', 'absolute_path', 'filepath',
] as const;

function pathArg(args: Record<string, unknown>): string {
  for (const k of PATH_ARG_KEYS) {
    const v = args[k];
    if (typeof v === 'string' && v.length > 0) return v;
  }
  return '';
}

/** Generic (non-exact) write / edit tool-name matchers for the default
 *  branch — covers write_file / save_file / mcp__*__write / str_replace*
 *  style names that TOOL_META has no explicit case for. TodoWrite/TodoRead
 *  are matched earlier by their switch cases, so 'todo' can't leak in here. */
const WRITE_TOOL_RE = /(^|_)(write|save|create)_?file|^write$|writefile/i;
const EDIT_TOOL_RE = /(^|_)(edit|patch|str_replace)/i;

/**
 * Round 38 — is this tool call a SUBAGENT DELEGATE dispatch? (user: "Agent
 * is more like tool.usage but has delegate or some word in it. You can
 * research in the raw files.")
 *
 * Web evidence (zipdocs/z.ai/index-BjHUnlhR.js): the subagent card reads
 * `metadata.parsed_arguments.subagent_type` off the main agent's tool call,
 * and the live stream tags subagent activity with scope:"subagent" +
 * `subagent_type` / `task_id` / `delta_name`. So the marker lives in the
 * tool USAGE: a Task-style NAME, or a `subagent_type` argument (the raw
 * dispatch shape the user pasted: {description, prompt, subagent_type}).
 */
export function isDelegateCall(name: string, args?: Record<string, unknown>): boolean {
  if (/task|delegate|dispatch|agent/i.test(name)) return true;
  const t = args?.subagent_type;
  return typeof t === 'string' && t.length > 0;
}

// ─── Subagent records (round 38-b — "make them special case of tools.
//     Each delegate is a subagent. Under a subagent multiple tools work.
//     Figure that out how and what data is returned") ─────────────────────
//
// WEB EVIDENCE (zipdocs/z.ai/index-BjHUnlhR.js), the complete data model:
//
//  HOW SUB TOOLS LINK TO A DELEGATE:
//    * The DELEGATE call's own id IS the task_id. The subagent card (u4e)
//      reads `sub_agent_messages[data.metadata.id]` where data() IS the
//      Task tool call — and `subagent:record` events store
//      `sub_agent_messages[er.task_id]` (@2806138). One id, two views.
//    * Every sub-agent activity arrives as a chat:completion event with
//      `scope:"subagent"` (web Qr @2825485):
//        { phase:'answer'|'thinking'|'tool_call'|'tool_response'|'done',
//          task_id, agent_id, subagent_type, delta_name, delta_arguments,
//          delta_content, status, metadata:{ sub_tool_call_id } }
//      reduced PER TASK with a last-phase gate: phase change opens a new
//      block/call, same phase appends to the last one (web's m()[task_id]
//      block list + _()[sub_tool_call_id] call map).
//
//  WHAT DATA IS RETURNED:
//    * Sub tool calls: their OWN id (metadata.sub_tool_call_id), name
//      (delta_name), JSON arguments streamed via delta_arguments, and the
//      result streamed via tool_response deltas (delta_content) with a
//      final status — i.e. the sub's tools stream EXACTLY like main-stream
//      tools, just on the subagent scope.
//    * The sub's transcript: answer deltas → text blocks, thinking deltas
//      → think blocks. The web card renders ONLY the tool_calls of that
//      list (TodoWrite/TodoRead filtered out) + stats (y5e/MW classifier:
//      writeFile/readFile/webSearch/command → "Explored N files · N
//      searches · Wrote N files · Ran N commands"), and shows a live
//      last-call row with a spinner while the sub runs (D5e).
//    * The DELEGATE call's own tool_response (main stream) result.content
//      is the sub-agent's FINAL REPORT.
//    * History/socket payload `subagent:record`: an OpenAI-style mini
//      transcript { task_id, subagent_type, parent_message_id,
//      session:{id,task_id,phase,messages:[assistant(think|text|tool_calls)
//      + tool results]} } — web uz() @2535584 converts it to the same
//      {sub_agent_messages, tool_call_map} shape.

export interface SubAgentToolCall {
  /** metadata.sub_tool_call_id from the stream (own id, distinct from the
   *  delegate's id). */
  id: string;
  name: string;
  /** Accumulated delta_arguments JSON string. */
  arguments: string;
  parsed_arguments: Record<string, unknown>;
  /** Accumulated tool_response delta_content (the tool's output). */
  result: string;
  /** Final status from the closing tool_response event. */
  status?: string;
  metadata?: Record<string, unknown>;
}

export type SubAgentBlock =
  | { type: 'think'; think: string }
  | { type: 'text'; content: string }
  | { type: 'tool_call'; id: string; name: string };

export interface SubAgentRecord {
  /** == the DELEGATE tool call's id (web keys sub_agent_messages by it). */
  taskId: string;
  agentId?: string;
  subagentType?: string;
  /** The sub's transcript blocks in arrival order (web Qr per-task list). */
  blocks: SubAgentBlock[];
  /** Resolved sub tool calls (web tool_call_map). */
  toolCalls: SubAgentToolCall[];
  /** The stream sent phase:'done' for this task. */
  done: boolean;
}

/** y5e/MW classifier (web x5e map @1229xxx) — sub tool name → stat bucket.
 *  Unknown names fall to 'command' (web MW: `CW.get(t) ?? "command"`). */
const SUB_TOOL_CLASS: Record<'writeFile' | 'readFile' | 'webSearch', string[]> = {
  writeFile: ['apply_edits', 'Edit', 'MultiEdit', 'Write', 'TodoWrite', 'create_slide', 'add_slide', 'update_slide', 'remove_slides', 'update_page', 'insert_page', 'remove_page', 'remove_pages', 'zai_generate_web_html', 'zai_generate_slide_html', 'zai_generate_web_outline', 'zai_generate_outline_ppt'],
  readFile: ['Read', 'TodoRead', 'Glob', 'Grep', 'LS', 'visit_page', 'find_on_page_ctrl_f', 'find', 'find_next', 'page_up', 'page_down', 'click', 'go_back', 'open_url', 'open', 'WebFetch', 'zai_read_webpage', 'zai_load_image_from_url', 'zai_dr_open_url_mm', 'zai_dr_visit_img'],
  webSearch: ['search', 'web_search', 'search_images', 'search_image', 'image_search_with_image', 'image_zoom_in_search_tool', 'text_search_with_image', 'search_products_with_image', 'compare_price', 'zai_search_web_text', 'zai_search_web_by_image', 'zai_search_similar_images', 'zai_search_web_images', 'zai_search_scholar', 'zai_dr_search', 'zai_dr_images_search', 'zai_dr_images_lens'],
};

const SUB_TOOL_CLASS_MAP = new Map<string, 'writeFile' | 'readFile' | 'webSearch'>();
for (const [bucket, names] of Object.entries(SUB_TOOL_CLASS)) {
  for (const n of names) SUB_TOOL_CLASS_MAP.set(n, bucket as 'writeFile' | 'readFile' | 'webSearch');
}

export type SubToolStatBucket = 'writeFile' | 'readFile' | 'webSearch' | 'command';

export function classifySubTool(name: string): SubToolStatBucket {
  return SUB_TOOL_CLASS_MAP.get(name) ?? 'command';
}

export interface SubToolStats {
  writeFile: number;
  readFile: number;
  webSearch: number;
  command: number;
}

/** Web y5e: per-bucket counts over the sub's tool names. */
export function subAgentStats(names: string[]): SubToolStats {
  const stats: SubToolStats = { writeFile: 0, readFile: 0, webSearch: 0, command: 0 };
  for (const n of names) stats[classifySubTool(n)] += 1;
  return stats;
}

/** Web D5e header — "Explored N files · N searches · Wrote N files ·
 *  Ran N commands" (buckets with 0 are omitted). */
export function formatSubAgentStats(stats: SubToolStats): string {
  const parts: string[] = [];
  if (stats.readFile > 0) parts.push(`Explored ${stats.readFile} file${stats.readFile === 1 ? '' : 's'}`);
  if (stats.webSearch > 0) parts.push(`${stats.webSearch} search${stats.webSearch === 1 ? '' : 'es'}`);
  if (stats.writeFile > 0) parts.push(`Wrote ${stats.writeFile} file${stats.writeFile === 1 ? '' : 's'}`);
  if (stats.command > 0) parts.push(`Ran ${stats.command} command${stats.command === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

/** The sub tool list the web renders (u4e filter: tool_call entries only,
 *  TodoWrite/TodoRead excluded). */
export function displayableSubToolCalls(rec: SubAgentRecord | undefined | null): SubAgentToolCall[] {
  if (!rec) return [];
  return rec.toolCalls.filter((c) => c.name !== 'TodoWrite' && c.name !== 'TodoRead');
}

/** `subagent:record` payload shape (history + socket — web uz() input). */
export interface SubagentRecordPayload {
  task_id?: string;
  id?: string;
  subagent_type?: string;
  parent_message_id?: string;
  messages?: Array<Record<string, unknown>>;
  session?: {
    id?: string;
    task_id?: string;
    phase?: string;
    messages?: Array<Record<string, unknown>>;
  } | null;
  [key: string]: unknown;
}

/** Port of the web's uz(@2535584): an OpenAI-style mini transcript →
 *  SubAgentRecord. assistant messages: tool_calls first (each becomes a
 *  call + block), then content (<think… → think block, else text).
 *  tool messages: the result lands on the matching call by tool_call_id. */
export function parseSubagentRecord(record: SubagentRecordPayload): SubAgentRecord | null {
  const taskId = typeof record?.task_id === 'string' ? record.task_id : '';
  if (!taskId) return null;
  const rec: SubAgentRecord = {
    taskId,
    subagentType: typeof record.subagent_type === 'string' ? record.subagent_type : undefined,
    blocks: [],
    toolCalls: [],
    done: true, // a record is a finished transcript
  };
  const msgs = Array.isArray(record.messages)
    ? record.messages
    : Array.isArray(record.session?.messages)
      ? (record.session?.messages as Array<Record<string, unknown>>)
      : [];
  for (const u of msgs) {
    if (!u || typeof u !== 'object') continue;
    const role = u.role;
    if (role === 'assistant') {
      const calls = u.tool_calls;
      if (Array.isArray(calls)) {
        for (const c of calls) {
          const id = String((c as { id?: unknown })?.id ?? '');
          const fn = (c as { function?: { name?: unknown; arguments?: unknown } })?.function;
          const name = String(fn?.name ?? '');
          const args = typeof fn?.arguments === 'string' ? fn.arguments : '';
          if (!id || !name) continue;
          rec.toolCalls.push({ id, name, arguments: args, parsed_arguments: safeJsonParse(args, {}), result: '' });
          rec.blocks.push({ type: 'tool_call', id, name });
        }
      }
      const content = u.content;
      if (typeof content === 'string' && content) {
        if (content.startsWith('<think')) {
          rec.blocks.push({ type: 'think', think: content.replace(/^<think>|<\/think>$/g, '') });
        } else {
          rec.blocks.push({ type: 'text', content });
        }
      }
    } else if (role === 'tool') {
      const id = String(u.tool_call_id ?? '');
      const call = rec.toolCalls.find((c) => c.id === id);
      if (call) {
        if (typeof u.content === 'string') call.result = u.content;
        if (u.metadata && typeof u.metadata === 'object') call.metadata = u.metadata as Record<string, unknown>;
      }
    }
  }
  return rec;
}

/**
 * Round 40 — history rehydration of sub-agent activity (user: "we know what
 * delegation to the subagent was but not what subagent did"): run the R5 §10
 * index (`GET /chats/subagents`) through parseSubagentRecord and attach each
 * parsed record onto its delegate call (`call.sub_agents`) — the SAME shape
 * the live scope:'subagent' stream produces, keyed by the Task call's id
 * (web: sub_agent_messages[task_id]). DelegateBody then renders the sub's
 * tool trace exactly like it does live.
 */
export function decorateWithSubagentRecords(
  messages: Array<{ content_blocks?: ContentBlock[] }>,
  records: unknown[],
): number {
  let attached = 0;
  if (!Array.isArray(records) || records.length === 0) return attached;
  for (const raw of records) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = parseSubagentRecord(raw as SubagentRecordPayload);
    if (!rec) continue;
    for (const msg of messages) {
      const blocks = msg.content_blocks;
      if (!Array.isArray(blocks)) continue;
      for (const b of blocks) {
        if (!isToolCallsBlock(b)) continue;
        for (const call of b.content) {
          if (call && call.id === rec.taskId) {
            call.sub_agents = [rec, ...(Array.isArray(call.sub_agents) ? call.sub_agents : [])];
            attached += 1;
          }
        }
      }
    }
  }
  return attached;
}

/** Human label for a call — mirrors the web's getDisplayValue chain
 *  (Oo[name].getDisplayValue → `k(name) + firstArg`). */
export function describeToolCall(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case 'search':
      return trunc(String(args.query ?? 'the web'), 48);
    case 'msearch': {
      const q = args.queries;
      const n = Array.isArray(q) ? q.length : 1;
      return `Search ${n} keyword${n === 1 ? '' : 's'}`;
    }
    case 'visit_page':
    case 'open':
    case 'open_url': {
      const url = firstStringArg(args) || String(args.url ?? '');
      return `Open ${hostOf(url) || 'page'}`;
    }
    case 'click':
      return `Click ${hostOf(String(args.url ?? args.current_url ?? '')) || 'link'}`;
    // Round 40: the agent's file tools arrive in BOTH spellings — the
    // Claude-Code-style exact names ('Read'/'Write'/'MultiEdit') and the
    // snake_case aliases ('read_file'/'write_file'/'multi_edit'). Same
    // label contract for both: ALWAYS the file name (pathArg over every
    // known path key — round 37), never a bare "read file".
    case 'Read':
    case 'read_file':
    case 'readFile':
      return `Read ${basename(pathArg(args) || String(args.file ?? '') || 'file')}`;
    // Round 37: write/edit labels show the file NAME from the tool usage
    // args (pathArg over every known path key) — never the content.
    case 'Write':
    case 'write_file':
    case 'writeFile':
      return `Write ${basename(pathArg(args)) || 'file'}`;
    case 'Edit':
    case 'MultiEdit':
    case 'multi_edit':
    case 'apply_edits':
      return `Edit ${basename(pathArg(args)) || 'file'}`;
    case 'Bash':
      return trunc(String(args.description ?? args.command ?? 'command'), 56);
    case 'WebFetch':
      return `Fetch ${hostOf(String(args.url ?? '')) || 'url'}`;
    case 'Task': {
      // Round 38: show WHAT the delegate does, from the usage args (same
      // spirit as round-37 file names) — "Delegate → Explore · Map cells".
      const type = String(args.subagent_type ?? 'subagent');
      const desc = typeof args.description === 'string' ? args.description.trim() : '';
      return desc ? `Delegate → ${type} · ${trunc(desc, 48)}` : `Delegate → ${type}`;
    }
    case 'TodoWrite':
      return 'Update plan';
    case 'TodoRead':
      return 'Read plan';
    case 'AskUserQuestion':
      return 'Asks for your input';
    case 'zai_dr_python':
      return 'Run Python';
    case 'zai_generate_web_html':
      return 'Generate web page';
    case 'zai_generate_slide_html':
      return 'Generate slide';
    default: {
      // Round 37: generic write/edit-family tools surface the file name too
      // (exact-name cases above handle the Claude-Code spellings).
      if (WRITE_TOOL_RE.test(name)) return `Write ${basename(pathArg(args)) || 'file'}`;
      if (EDIT_TOOL_RE.test(name)) return `Edit ${basename(pathArg(args)) || 'file'}`;
      // File-ish default: prefer a path-shaped arg over firstStringArg (for
      // read/copy/mv-style calls the first string can be the CONTENT).
      const arg = pathArg(args) || firstStringArg(args);
      const human = name.replace(/_/g, ' ');
      return arg ? `${human} · ${trunc(arg, 36)}` : human;
    }
  }
}

/** Category stats for a group header (web w5e/x5e: Explored N files /
 *  N searches / Ran N commands). */
export function toolGroupStats(calls: ToolCallItem[]): Array<{ label: string }> {
  const stats = { searches: 0, files: 0, commands: 0, delegate: 0 };
  for (const c of calls) {
    const n = c?.function?.name ?? '';
    if (/search|fetch|visit|open|click|retrieve/i.test(n)) stats.searches += 1;
    else if (/read|write|edit|glob|grep|ls|generate|apply/i.test(n)) stats.files += 1;
    else if (/bash|python|command|exec/i.test(n)) stats.commands += 1;
    else if (/task|agent/i.test(n)) stats.delegate += 1;
  }
  const out: Array<{ label: string }> = [];
  if (stats.searches) out.push({ label: `Searches ${stats.searches}` });
  if (stats.files) out.push({ label: `Files ${stats.files}` });
  if (stats.commands) out.push({ label: `Commands ${stats.commands}` });
  if (stats.delegate) out.push({ label: `Subagents ${stats.delegate}` });
  return out;
}

// ─── Legacy markdown scanner (glm_block / details-reasoning tokens) ──────

export type LegacySegment =
  | { kind: 'md'; text: string }
  | { kind: 'reasoning'; text: string; done: boolean; label?: string }
  | { kind: 'tool_call'; name: string; args: Record<string, unknown>; loading: boolean }
  | { kind: 'tool_result'; name: string; result: unknown }
  | { kind: 'mcp'; data: Record<string, unknown> };

interface TagAttrs {
  [key: string]: string;
}

function parseAttrs(tag: string): TagAttrs {
  const attrs: TagAttrs = {};
  const re = /([a-zA-Z_][\w:-]*)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) attrs[m[1]] = m[2];
  return attrs;
}

/** Strip the `<summary>` line and unquote the `> ` blockquote lines the
 *  server streams reasoning content in (web marked extension K3e). */
function extractDetailsBody(inner: string): string {
  let body = inner;
  const summaryEnd = body.indexOf('</summary>');
  if (body.trimStart().startsWith('<summary') && summaryEnd !== -1) {
    body = body.slice(summaryEnd + '</summary>'.length);
  }
  return body
    .split('\n')
    .map(line => line.replace(/^\s*>\s?/, ''))
    .join('\n')
    .trim();
}

const GLM_DATA_LABEL: Record<string, string | undefined> = {
  search: 'query',
  msearch: undefined,
  open: 'url',
  click: 'url',
};

/** Split markdown content into renderable segments. Verbatim token grammar
 *  from the bundle's marked extensions (glm_block i_e @1086414, details
 *  K3e @1083727): tags are scanned left-to-right, unknown text passes
 *  through as markdown, unparsable glm_block JSON is dropped (the web
 *  renders a parse-error dot — we skip silently).
 *
 *  Task 31 memoization: FlatList windowing re-parses rows on remount.
 *  Completed content (allowCache=true) parses once per string in a bounded
 *  LRU-ish map; streaming content (grows every flush) skips the cache. */
const legacySegmentsCache = new Map<string, LegacySegment[]>();
const LEGACY_CACHE_MAX = 300;

// ─── Fenced-code-region safety (nested-fence edge) ────────────────────────
// The token walkers must never extract <glm_block> / <details type=…>
// tokens that live INSIDE a fenced code block (``` / ~~~): a message that
// QUOTES or documents these tokens (CLI sources, markdown guides — the
// bridge-instructions block itself ships a fenced CLI listing) had its code
// samples hijacked into ThinkingPanels / tool cards. One line pass records
// every fence region; both walkers (segments + reasoning strip) consult it
// and pass fenced spans through as verbatim markdown.

/** Half-open fence region [start, end) in content coordinates. */
interface FenceSpan {
  start: number;
  end: number;
}

const FENCE_LINE_RE = /^ {0,3}(```+|~~~+)/;
const FENCE_CLOSE_RE = /^ {0,3}(```+|~~~+) *$/;

/** All fenced-code regions of `content` (CommonMark: ≤3-space indent; the
 *  closing fence is the same char with a run ≥ the opener's; info strings
 *  tolerated). Streaming-safe: an UNCLOSED fence runs to end-of-string, so
 *  a half-delivered sample also guards its token-shaped text until the
 *  closing fence arrives. */
function collectFenceSpans(content: string): FenceSpan[] {
  const spans: FenceSpan[] = [];
  let open: { start: number; ch: string; len: number } | null = null;
  let pos = 0;
  while (pos <= content.length) {
    let nl = content.indexOf('\n', pos);
    if (nl === -1) nl = content.length;
    const line = content.slice(pos, nl);
    if (open === null) {
      const m = FENCE_LINE_RE.exec(line);
      if (m) open = { start: pos, ch: m[1][0], len: m[1].length };
    } else {
      const m = FENCE_CLOSE_RE.exec(line);
      if (m && m[1][0] === open.ch && m[1].length >= open.len) {
        spans.push({ start: open.start, end: nl === content.length ? content.length : nl + 1 });
        open = null;
      }
    }
    if (nl >= content.length) break;
    pos = nl + 1;
  }
  if (open !== null) spans.push({ start: open.start, end: content.length });
  return spans;
}

/** The fence span containing `idx`, if any (spans are few and disjoint —
 *  a linear scan beats a binary search at this scale). */
function fenceSpanAt(spans: FenceSpan[], idx: number): FenceSpan | null {
  for (const s of spans) {
    if (idx >= s.start && idx < s.end) return s;
  }
  return null;
}

export function parseLegacySegments(content: string, allowCache = false): LegacySegment[] {
  if (allowCache) {
    const hit = legacySegmentsCache.get(content);
    if (hit) {
      legacySegmentsCache.delete(content);
      legacySegmentsCache.set(content, hit); // refresh recency
      return hit;
    }
  }
  const parsed = parseLegacySegmentsUncached(content);
  if (allowCache) {
    legacySegmentsCache.set(content, parsed);
    if (legacySegmentsCache.size > LEGACY_CACHE_MAX) {
      const oldest = legacySegmentsCache.keys().next().value;
      if (oldest !== undefined) legacySegmentsCache.delete(oldest);
    }
  }
  return parsed;
}

function parseLegacySegmentsUncached(content: string): LegacySegment[] {
  if (!content || (!content.includes('<glm_block') && !content.includes('<details'))) {
    return [{ kind: 'md', text: content }];
  }
  const segments: LegacySegment[] = [];
  let md = '';
  let i = 0;
  const flushMd = () => {
    if (md.trim().length > 0) segments.push({ kind: 'md', text: md });
    md = '';
  };

  // Fence regions for the nested-fence guard (see collectFenceSpans).
  const fences = collectFenceSpans(content);

  while (i < content.length) {
    const glmAt = content.indexOf('<glm_block', i);
    const detAt = content.indexOf('<details', i);
    const next = glmAt === -1 ? detAt : detAt === -1 ? glmAt : Math.min(glmAt, detAt);
    if (next === -1) {
      md += content.slice(i);
      break;
    }
    // FENCE GUARD: a token candidate inside a fenced code block is NOT a
    // token — pass the whole span through as verbatim markdown.
    const span = fenceSpanAt(fences, next);
    if (span) {
      md += content.slice(i, span.end);
      i = span.end;
      continue;
    }
    md += content.slice(i, next);

    if (next === glmAt) {
      const openEnd = content.indexOf('>', glmAt);
      const closeAt = openEnd === -1 ? -1 : content.indexOf('</glm_block>', openEnd);
      if (openEnd === -1 || closeAt === -1) {
        // STREAMING PARTIAL (web marked-extension parity — the renderer
        // buffers an incomplete token): hold the tail back instead of
        // leaking the raw `<glm_block …` text + half-JSON into the bubble.
        // The next flush re-parses the grown string; a malformed COMPLETED
        // token is dropped silently like every unparsable glm_block.
        break;
      }
      const inner = content.slice(openEnd + 1, closeAt).trim();
      const payload = safeJsonParse<{ type?: string; data?: Record<string, unknown> } | null>(inner, null);
      if (payload && typeof payload === 'object' && payload.data) {
        flushMd();
        const data = payload.data;
        if (payload.type === 'tool_call') {
          const name = String(data.name ?? '');
          const args = (data.arguments && typeof data.arguments === 'object' ? data.arguments : safeJsonParse(data.arguments, {})) as Record<string, unknown>;
          const loading = data.loading === true;
          segments.push({ kind: 'tool_call', name, args, loading });
        } else if (payload.type === 'tool_result') {
          segments.push({ kind: 'tool_result', name: String(data.name ?? ''), result: data.result });
        } else if (payload.type === 'mcp') {
          segments.push({ kind: 'mcp', data });
        } else {
          // Unknown payload type — drop (web shows a parse-error dot).
        }
      }
      i = closeAt + '</glm_block>'.length;
      continue;
    }

    // <details ...> — only the reasoning / code_interpreter variants are
    // thinking cards; any other details tag passes through as markdown.
    const openEnd = content.indexOf('>', next);
    if (openEnd === -1) {
      // STREAMING PARTIAL: the open tag hasn't closed, so the type attribute
      // isn't decidable yet — hold the tail back (placeholder) instead of
      // rendering the raw `<details …` text mid-stream.
      break;
    }
    const openTag = content.slice(next, openEnd);
    const attrs = parseAttrs(openTag);
    const isReasoning = attrs.type === 'reasoning' || attrs.type === 'code_interpreter';
    if (!isReasoning) {
      md += content.slice(next, next + 8);
      i = next + 8;
      continue;
    }
    const closeAt = content.indexOf('</details>', openEnd);
    flushMd();
    segments.push({
      kind: 'reasoning',
      // STREAMING PARTIAL placeholder: without the closing tag the body
      // read so far renders as the ThinkingPanel streaming state (the
      // consumer maps done:false + messageDone:false → its live variant)
      // instead of raw tag/quote text leaking into the markdown bubble.
      text: extractDetailsBody(
        closeAt === -1 ? content.slice(openEnd + 1) : content.slice(openEnd + 1, closeAt),
      ),
      done: closeAt === -1 ? false : attrs.done === 'true',
      label: attrs.type === 'code_interpreter' ? 'code_interpreter' : undefined,
    });
    if (closeAt === -1) break; // partial — the tail IS the in-flight block
    i = closeAt + '</details>'.length;
  }

  flushMd();
  return segments;
}

// ─── Render-side reasoning strip ("Render Reasoning Contents" toggle) ─────
//
// User spec (2026-09-23): reasoning content can be "a damn big thing which
// takes so much render performance", so the config sheet gets a UNIVERSAL
// (mode/model-independent) "Render Reasoning Contents" switch. When OFF the
// reasoning content must NOT BE SENT TO THE RENDERER — removed from the DATA,
// not hidden by the components ("I think removing reasoning content from the
// data we are sending to render is better").
//
// Three channels carry reasoning into the renderer; ALL are stripped here,
// BEFORE the message reaches any component:
//   1. message.thinkingContent — the legacy standalone ThinkingPanel string
//   2. message.content_blocks[].type === 'reasoning' — feeds BOTH the
//      standalone ThoughtProcess panel AND the SubagentChain reasoning steps
//      (chained reasoning: groupChainSegments keys off the block type, so
//      the steps simply never exist once the block is gone; tool-only chains
//      and delegate accordions keep rendering with their tool trace).
//   3. <details type="reasoning|code_interpreter"> tokens embedded in the
//      legacy content string (rehydrated messages without blocks).
//
// The STORE (messages/messagesRef in app/(chat)/index.tsx) keeps FULL
// fidelity — persistence, request history and re-attach still see the
// unstripped message. The strip is applied ONLY at the FlatList provider
// (visibleMessages), so the render tree structurally cannot receive
// reasoning data while the toggle is off.

/** Remove `<details type="reasoning|code_interpreter">…</details>` spans from
 *  a legacy content string, leaving everything else verbatim. Mirrors the
 *  parseLegacySegmentsUncached token walk (SAME fence guard + streaming
 *  partial handling) so EXACTLY the spans the renderer would have turned
 *  into ThinkingPanels are excised; unrelated `<details>` tags (collapsible
 *  sections etc.), glm_block tokens and fenced code samples pass through. */
function stripLegacyReasoningTokens(content: string): string {
  if (!content) return content;
  const fences = collectFenceSpans(content);
  let out = '';
  let i = 0;
  while (i < content.length) {
    const detAt = content.indexOf('<details', i);
    if (detAt === -1) {
      out += content.slice(i);
      break;
    }
    // FENCE GUARD (mirrors the segment scanner): `<details` inside a fenced
    // code sample is literal text — never stripped.
    const span = fenceSpanAt(fences, detAt);
    if (span) {
      out += content.slice(i, span.end);
      i = span.end;
      continue;
    }
    out += content.slice(i, detAt);
    const openEnd = content.indexOf('>', detAt);
    if (openEnd === -1) {
      // Streaming partial — the type isn't decidable yet; hold the tail
      // back so the forming tag never reaches the renderer (the segment
      // scanner parks the same tail as the in-flight block placeholder).
      break;
    }
    const attrs = parseAttrs(content.slice(detAt, openEnd));
    const isThinking = attrs.type === 'reasoning' || attrs.type === 'code_interpreter';
    if (!isThinking) {
      // Unrelated <details — the tag start passes through as markdown,
      // exactly like the segment scanner's recovery path.
      out += content.slice(detAt, detAt + 8);
      i = detAt + 8;
      continue;
    }
    const closeAt = content.indexOf('</details>', openEnd);
    if (closeAt === -1) {
      // Streaming partial — the renderer turns this tail into the live
      // ThinkingPanel placeholder, so the strip removes it as reasoning.
      i = content.length;
      break;
    }
    i = closeAt + '</details>'.length;
  }
  return out;
}

function messageHasReasoning(m: Message): boolean {
  if (typeof m.thinkingContent === 'string' && m.thinkingContent.length > 0) return true;
  if (m.content_blocks?.some((b) => b.type === 'reasoning')) return true;
  // Conservative pre-filter: includes('<details') — stripLegacy… then decides
  // per-tag; non-thinking details tags survive verbatim.
  return typeof m.content === 'string' && m.content.includes('<details');
}

/** Strip cache: keyed by the SOURCE message object (immutable in this
 *  codebase — the single writer replaces, never mutates). The stripped
 *  result does not depend on the toggle (it is always "fully stripped"), so
 *  the cache is toggle-independent; the provider only READS it while the
 *  toggle is off. Identity preservation: messages without reasoning return
 *  the SAME object, and stripped results are stable per source, so the
 *  bubble's `a.message === b.message` memo comparator is unaffected. */
const REASONING_STRIP_CACHE = new WeakMap<Message, Message>();

/** Data-level reasoning removal for the render provider (see block comment).
 *  Pure; never mutates the input. */
export function stripReasoningFromMessage(m: Message): Message {
  if (!messageHasReasoning(m)) return m;
  const hit = REASONING_STRIP_CACHE.get(m);
  if (hit) return hit;
  const next: Message = { ...m };
  if (typeof next.thinkingContent === 'string' && next.thinkingContent.length > 0) {
    next.thinkingContent = undefined;
  }
  if (next.content_blocks?.some((b) => b.type === 'reasoning')) {
    next.content_blocks = next.content_blocks.filter((b) => b.type !== 'reasoning');
  }
  if (typeof next.content === 'string' && next.content.includes('<details')) {
    next.content = stripLegacyReasoningTokens(next.content);
  }
  REASONING_STRIP_CACHE.set(m, next);
  return next;
}

// ─── Live stream accumulator (port of the web's `jr` reducer) ────────────

export interface BlockAccumulator {
  /** Apply one chat:completion payload. Subagent-scoped events (scope:
   *  'subagent') are routed to the per-task store internally — they never
   *  touch the main-stream block list (round 38-b). */
  push(data: ChatCompletionData): void;
  /** Apply one `subagent:record` payload (history/socket mini transcript
   *  — web uz()). Merges into the per-task store; live captures win. */
  pushRecord(record: SubagentRecordPayload | unknown): void;
  /** Migration for a mid-stream blocks-mode engage: existing plain-string
   *  answer/thinking deltas become blocks so nothing is lost. */
  seedLegacy(text: string, thinking: string): void;
  /** [WAVE64-askUser] Seed from an existing message's content_blocks (the
   *  interrupt-resume continuation streams into the same assistant row). */
  seedBlocks(source: ContentBlock[]): void;
  /** Snapshot with delegate calls decorated (call.sub_agents). */
  getBlocks(): ContentBlock[];
  /** The per-task subagent store (web sub_agent_messages). */
  getSubAgents(): SubAgentRecord[];
  getText(): string;
  getThinking(): string;
  /** [WAVE68] Cheap O(blocks) byte count (text + reasoning) for the
   *  size-aware stream-flush cadence — getText() builds strings via join,
   *  too costly to call per flush window (app/(chat)/index.tsx
   *  currentStreamFlushMs). */
  getTextLength(): number;
  getPhase(): string;
  isSeeded(): boolean;
}

function lastOf<T>(arr: T[]): T | undefined {
  return arr.length > 0 ? arr[arr.length - 1] : undefined;
}

function normalizeToolBlock(block: ToolCallsBlock): ToolCallsBlock {
  // History-load normalization (bundle nH @210961): results array exists,
  // parsed_arguments / content_items are parsed.
  const content = (Array.isArray(block.content) ? block.content : []).map(c => ({
    ...c,
    function: {
      ...c.function,
      arguments: typeof c.function?.arguments === 'string' ? c.function.arguments : '',
      parsed_arguments: parseArgs(c),
    },
  }));
  const results = (Array.isArray(block.results) ? block.results : []).map(r => ({
    ...r,
    content_items: r.content_items ?? safeJsonParse<unknown>(r.content, []),
  }));
  return { ...block, content, results };
}

function normalizeBlock(b: ContentBlock): ContentBlock {
  if (isToolCallsBlock(b)) return normalizeToolBlock(b);
  return { ...b, content: typeof b.content === 'string' ? b.content : '' };
}

/** Cloned snapshot for React state (the accumulator mutates internally). */
function snapshot(blocks: ContentBlock[]): ContentBlock[] {
  return blocks.map(b => {
    if (isToolCallsBlock(b)) {
      return {
        ...b,
        content: b.content.map(c => ({ ...c, function: { ...c.function } })),
        results: b.results?.map(r => ({ ...r })),
      } as ContentBlock;
    }
    return { ...b };
  });
}

export function createBlockAccumulator(): BlockAccumulator {
  let blocks: ContentBlock[] = [];
  let phase = ''; // client-tracked chatPhase (web module var Re)
  let seeded = false;
  // Round 38-b: the per-task subagent store (web m()/_()/dc stores).
  const subAgents = new Map<string, SubAgentRecord>();
  const subPhase = new Map<string, string>();

  function lastToolCalls(): ToolCallsBlock | undefined {
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (isToolCallsBlock(blocks[i])) return blocks[i] as ToolCallsBlock;
    }
    return undefined;
  }

  // The web Qr reducer (@2825485) — per-task, last-phase-gated.
  function pushSubagent(data: ChatCompletionData): void {
    const taskId = typeof data?.task_id === 'string' ? data.task_id : '';
    const p = (data?.phase ?? '') as string;
    if (!taskId || !p) return;
    let rec = subAgents.get(taskId);
    if (!rec) {
      rec = {
        taskId,
        agentId: typeof data.agent_id === 'string' ? data.agent_id : undefined,
        subagentType: typeof data.subagent_type === 'string' ? data.subagent_type : undefined,
        blocks: [],
        toolCalls: [],
        done: false,
      };
      // Seed the type from the DELEGATE call's parsed arguments when the
      // envelope omits it (web u4e reads metadata.parsed_arguments
      // .subagent_type off the call) — exact id match only.
      if (rec.subagentType === undefined) {
        for (let i = blocks.length - 1; i >= 0; i -= 1) {
          const b = blocks[i];
          if (!isToolCallsBlock(b)) continue;
          const call = b.content.find((c) => c?.id === taskId);
          if (call) {
            const t = parseArgs(call).subagent_type;
            if (typeof t === 'string' && t) rec.subagentType = t;
            break;
          }
        }
      }
      subAgents.set(taskId, rec);
    }
    if (rec.subagentType === undefined && typeof data.subagent_type === 'string') {
      rec.subagentType = data.subagent_type;
    }
    const meta = (data.metadata ?? {}) as Record<string, unknown>;
    const subCallId = typeof meta.sub_tool_call_id === 'string' ? meta.sub_tool_call_id : '';
    const delta = typeof data.delta_content === 'string' ? data.delta_content : '';
    const findCall = (id: string) => rec!.toolCalls.find((c) => c.id === id);
    const startCall = (id: string, name: string) => {
      const args = typeof data.delta_arguments === 'string' ? data.delta_arguments : '';
      rec!.toolCalls.push({
        id,
        name,
        arguments: args,
        parsed_arguments: safeJsonParse<Record<string, unknown>>(args, {}),
        result: '',
      });
      rec!.blocks.push({ type: 'tool_call', id, name });
    };
    const applyResponse = (call: SubAgentToolCall | undefined) => {
      if (!call) return;
      if (delta) call.result += delta;
      if (typeof data.status === 'string') call.status = data.status;
      call.metadata = meta;
    };
    const lastBlock = lastOf(rec.blocks);

    if (subPhase.get(taskId) !== p) {
      // Phase CHANGE → open a new block / call (web if-branch).
      subPhase.set(taskId, p);
      if (p === 'answer') {
        rec.blocks.push({ type: 'text', content: delta });
      } else if (p === 'thinking') {
        rec.blocks.push({ type: 'think', think: delta });
      } else if (p === 'tool_call') {
        if (data.delta_name && subCallId) startCall(subCallId, data.delta_name);
      } else if (p === 'tool_response') {
        applyResponse(subCallId ? findCall(subCallId) : undefined);
      } else if (p === 'done') {
        rec.done = true;
      }
      return;
    }

    // SAME phase → append to the last block / call (web else-branch).
    if (p === 'answer' && lastBlock?.type === 'text') {
      lastBlock.content += delta;
    } else if (p === 'thinking' && lastBlock?.type === 'think') {
      lastBlock.think += delta;
    } else if (p === 'tool_call') {
      if (data.delta_name && subCallId && !findCall(subCallId)) {
        startCall(subCallId, data.delta_name); // sibling call, same span
      } else if (lastBlock?.type === 'tool_call') {
        const call = findCall(lastBlock.id);
        if (call && typeof data.delta_arguments === 'string' && data.delta_arguments) {
          call.arguments += data.delta_arguments;
          call.parsed_arguments = safeJsonParse<Record<string, unknown>>(call.arguments, {});
        }
      }
    } else if (p === 'tool_response') {
      const call = subCallId
        ? findCall(subCallId)
        : lastBlock?.type === 'tool_call'
          ? findCall(lastBlock.id)
          : undefined;
      applyResponse(call);
    }
  }

  function pushRecord(record: SubagentRecordPayload | unknown): void {
    const rec = parseSubagentRecord(record as SubagentRecordPayload);
    if (!rec) return;
    const existing = subAgents.get(rec.taskId);
    if (!existing) {
      subAgents.set(rec.taskId, rec);
      return;
    }
    // Live capture wins; the record fills results the live stream missed.
    for (const c of rec.toolCalls) {
      const live = existing.toolCalls.find((x) => x.id === c.id);
      if (live && !live.result && c.result) {
        live.result = c.result;
        live.status = live.status ?? 'completed';
      }
    }
  }

  /** getBlocks decoration: attach the per-task record(s) to their DELEGATE
   *  call (sub_agents). Matching: call.id / metadata.tool_call_id /
   *  metadata.id === task_id (web card key: data.metadata.id); if NO call
   *  matched and the message has exactly one delegate, attach there — the
   *  common single-Task turn. The web card reads subagent_type from the
   *  CALL's parsed_arguments (u4e: metadata.parsed_arguments.subagent_type)
   *  — records captured without an envelope type get filled from it. */
  function decorateSubAgents(out: ContentBlock[]): ContentBlock[] {
    if (subAgents.size === 0) return out;
    let fallback: ToolCallItem | null = null;
    let delegateCount = 0;
    let matched = false;
    for (const b of out) {
      if (!isToolCallsBlock(b)) continue;
      for (const c of b.content) {
        if (!isDelegateCall(c?.function?.name ?? '', parseArgs(c))) continue;
        delegateCount += 1;
        const meta = c.metadata ?? {};
        const ids = [c.id, meta.tool_call_id, meta.id]
          .filter((v): v is string => typeof v === 'string' && v.length > 0);
        const recs = [...subAgents.values()].filter((r) => ids.includes(r.taskId));
        if (recs.length > 0) {
          const argType = parseArgs(c).subagent_type;
          if (typeof argType === 'string' && argType) {
            for (const r of recs) r.subagentType ??= argType;
          }
          c.sub_agents = recs;
          matched = true;
        } else if (!fallback) {
          fallback = c;
        }
      }
    }
    if (!matched && delegateCount === 1 && fallback) {
      const argType = parseArgs(fallback).subagent_type;
      const recs = [...subAgents.values()];
      if (typeof argType === 'string' && argType) {
        for (const r of recs) r.subagentType ??= argType;
      }
      fallback.sub_agents = recs;
    }
    return out;
  }

  function push(data: ChatCompletionData): void {
    // Round 38-b: subagent-scoped events build the per-task store (web Qr)
    // — they NEVER touch the main-stream block list.
    if (data?.scope === 'subagent') {
      pushSubagent(data);
      return;
    }
    const p = (data?.phase ?? '') as string;

    // Full replace — the server periodically sends the authoritative
    // content_blocks array (bundle jr: `at.content_blocks = xr`).
    if (Array.isArray(data?.content_blocks) && data.content_blocks.length > 0) {
      blocks = (data.content_blocks as ContentBlock[]).map(normalizeBlock);
      if (p && p !== 'other') phase = p;
      return;
    }

    if (p !== 'answer' && p !== 'thinking' && p !== 'tool_call' && p !== 'tool_response') return;
    const phaseChanged = p !== phase;

    if (p === 'tool_response') {
      const tb = lastToolCalls();
      if (tb) {
        const meta = (data.metadata ?? {}) as Record<string, unknown>;
        const content =
          typeof data.delta_content === 'string'
            ? data.delta_content
            : typeof data.content === 'string'
              ? data.content
              : '';
        tb.results = Array.isArray(tb.results) ? tb.results : [];
        const response: ToolResultItem = {
          status: typeof meta.status === 'string' ? meta.status : 'completed',
          content,
          content_items: safeJsonParse<unknown>(content, []),
          tool_call_id: typeof meta.tool_call_id === 'string' ? meta.tool_call_id : undefined,
          ...meta,
        };
        // W3-SHIM (per-agent status fix — results keyed by call id): the old
        // arrival-order push() paired results BY INDEX, so with PARALLEL
        // calls (4 delegate dispatches = Subagent 1..4) finishing out of
        // dispatch order, results[i] landed on the WRONG call — a
        // still-running subagent inherited another agent's 'completed'
        // status (and vice versa), corrupting every row's terminal state.
        // The response envelope carries metadata.tool_call_id (the call id
        // recorded on every content[] item above) — pair by ID (searched
        // across blocks: a response can land after the stream opened a NEW
        // block, so lastToolCalls() alone is not enough); keep the
        // arrival-order push on the last block only as the fallback for
        // responses without a resolvable id (legacy shapes).
        const callId = typeof meta.tool_call_id === 'string' ? meta.tool_call_id : '';
        let target: ToolCallsBlock | undefined;
        let idx = -1;
        if (callId) {
          for (const b of blocks) {
            if (!isToolCallsBlock(b)) continue;
            const i = b.content.findIndex((c) => c?.id === callId);
            if (i >= 0) {
              target = b;
              idx = i;
              break;
            }
          }
        }
        if (target && idx >= 0) {
          target.results = Array.isArray(target.results) ? target.results : [];
          target.results[idx] = response;
        } else tb.results.push(response);
      }
      phase = p;
      return;
    }

    if (phaseChanged) {
      // Web jr is EXCLUSIVE: the phase-change event CREATES the block with
      // its first content and never falls through to the append branch.
      // (Our old fall-through DUPLICATED the first tool call of every block
      // — found by the round-38-b decoration tests: the same delegate call
      // appeared twice, inflating delegateCount and killing the fallback.)
      if (p === 'answer') {
        blocks.push({ type: 'text', content: data.delta_content ?? '' } as TextBlock);
      } else if (p === 'thinking') {
        blocks.push({ type: 'reasoning', content: data.delta_content ?? '' } as ReasoningBlock);
      } else if (p === 'tool_call') {
        const meta = (data.metadata ?? {}) as Record<string, unknown>;
        blocks.push({
          type: 'tool_calls',
          // A phase-change event WITHOUT delta_name creates an EMPTY block —
          // the named call arrives on a same-phase event (prevents a nameless
          // "Working…" stub row from rendering).
          content: data.delta_name
            ? [
                {
                  id: typeof meta.tool_call_id === 'string' ? meta.tool_call_id : undefined,
                  type: 'function',
                  function: {
                    name: data.delta_name,
                    arguments: data.delta_arguments ?? '',
                    parsed_arguments: safeJsonParse(data.delta_arguments, {}),
                  },
                  ...(Object.keys(meta).length > 0 ? { metadata: meta } : {}),
                },
              ]
            : [],
          results: [],
        } as ToolCallsBlock);
      }
      phase = p;
      return;
    }

    const last = lastOf(blocks);
    if (p === 'answer' && last?.type === 'text') {
      (last as TextBlock).content += data.delta_content ?? '';
    } else if (p === 'thinking' && last?.type === 'reasoning') {
      (last as ReasoningBlock).content += data.delta_content ?? '';
    } else if (p === 'tool_call' && isToolCallsBlock(last)) {
      const meta = (data.metadata ?? {}) as Record<string, unknown>;
      if (data.delta_name) {
        last.content.push({
          id: typeof meta.tool_call_id === 'string' ? meta.tool_call_id : undefined,
          type: 'function',
          function: {
            name: data.delta_name,
            arguments: data.delta_arguments ?? '',
            parsed_arguments: safeJsonParse(data.delta_arguments, {}),
          },
          ...(Object.keys(meta).length > 0 ? { metadata: meta } : {}),
        });
      } else {
        const item = lastOf(last.content);
        if (item) {
          item.function.arguments += data.delta_arguments ?? '';
          item.function.parsed_arguments = safeJsonParse(item.function.arguments, {});
        }
      }
    }
  }

  return {
    push,
    pushRecord,
    seedLegacy(text: string, thinking: string) {
      if (seeded || blocks.length > 0) return;
      seeded = true;
      if (thinking) blocks.push({ type: 'reasoning', content: thinking } as ReasoningBlock);
      if (text) blocks.push({ type: 'text', content: text } as TextBlock);
    },
    /** [WAVE64-askUser] Seed from an EXISTING message's content_blocks — the
     *  AskUserQuestion resume path streams the continuation into the SAME
     *  assistant row, so the accumulator must start from the parked
     *  message's blocks (the question card stays put; the continuation's
     *  tool/answer blocks append after it). A deep-ish copy: block objects
     *  are cloned (later pushes mutate the tail), call objects are shared
     *  read-only. Only honored on a FRESH accumulator, exactly like
     *  seedLegacy. */
    seedBlocks(source: ContentBlock[]) {
      if (seeded || blocks.length > 0 || !Array.isArray(source) || source.length === 0) return;
      seeded = true;
      for (const b of source) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'tool_calls') {
          const tb = b as ToolCallsBlock;
          blocks.push({
            ...tb,
            content: [...tb.content],
            results: Array.isArray(tb.results) ? [...tb.results] : [],
          } as ToolCallsBlock);
        } else {
          blocks.push({ ...(b as object) } as ContentBlock);
        }
      }
    },
    getBlocks: () => decorateSubAgents(snapshot(blocks)),
    getSubAgents: () =>
      [...subAgents.values()].map((r) => ({
        ...r,
        blocks: [...r.blocks],
        toolCalls: r.toolCalls.map((c) => ({ ...c })),
      })),
    getText: () =>
      blocks
        .filter((b): b is TextBlock => b.type === 'text' && typeof b.content === 'string')
        .map(b => b.content)
        .join('\n\n'),
    getThinking: () =>
      blocks
        .filter((b): b is ReasoningBlock => b.type === 'reasoning' && typeof b.content === 'string')
        .map(b => b.content)
        .join('\n\n'),
    // [WAVE68] length-only twin of getText()+getThinking() — no string
    // building, just content-length arithmetic per block.
    getTextLength: () => {
      let n = 0;
      for (const b of blocks) {
        if ((b.type === 'text' || b.type === 'reasoning') && typeof b.content === 'string') {
          n += b.content.length;
        }
      }
      return n;
    },
    getPhase: () => phase,
    isSeeded: () => seeded,
  };
}

// ─── AskUserQuestion (the interactive questionnaire tool call) ───────────

export interface AskUserQuestionOption {
  label: string;
  recommended?: boolean;
  [key: string]: unknown;
}

export interface AskUserQuestionItem {
  header?: string;
  question?: string;
  /** Web _W renders `type:"input"` questions as a text field. */
  type?: string;
  options?: AskUserOptionLike[];
  [key: string]: unknown;
}

interface AskUserOptionLike {
  label?: string;
  recommended?: boolean;
  [key: string]: unknown;
}

export function extractAskUserQuestions(args: Record<string, unknown>): AskUserQuestionItem[] {
  const q = args.questions;
  return Array.isArray(q) ? (q as AskUserQuestionItem[]) : [];
}

export interface AskUserAnswer {
  header?: string;
  question?: string;
  selected?: string[];
  text?: string;
  /** [WAVE64-askUser] the wire echo carries the question type through the
   *  resume payload; kept optional so historical answers without it still
   *  restore. */
  type?: string;
}

/** Result content of an AskUserQuestion round: {"answers":[…]} or "skipped". */
export function extractAskUserAnswers(result: ToolResultItem | undefined): AskUserAnswer[] | 'skipped' | undefined {
  if (!result) return undefined;
  if (result.content === 'skipped') return 'skipped';
  const parsed = (result.content_items ?? safeJsonParse(result.content, null)) as
    | { answers?: AskUserAnswer[] }
    | null;
  return parsed?.answers ?? undefined;
}

// ─── [WAVE64-askUser] Live partial-args scan (web s4 `$.questions.*` port) ──
//
// The web's streaming tool-args parser (bundle class s4, per-tool config
// Do["AskUserQuestion"] = { paths: ["$.questions.*"], getInitialValue:
// () => ({questions: []}) }) surfaces each COMPLETED question object the
// moment its JSON closes — questions render LIVE while arguments stream.
// The ports stored parsed_arguments = safeJsonParse(delta, {}) = {} for the
// ENTIRE question phase, so the pending card showed Skip/Submit with ZERO
// questions (proven by analysis/chatzai/sim_port_askuser.js).

interface AskUserScan {
  questions: AskUserQuestionItem[];
  /** The raw arguments string parses as complete JSON (the "done" gate for
   *  appending the synthetic Remarks input — web parity). */
  complete: boolean;
}

const ASKUSER_SCAN_CACHE = new Map<string, { raw: string; scan: AskUserScan }>();
const ASKUSER_SCAN_CACHE_MAX = 120;

/** Structural scan of a PARTIAL arguments string: finds the "questions"
 *  array and extracts every balanced top-level object inside it. String/
 *  escape aware — escaped quotes inside question text never break the
 *  brace matching. Never throws; unparsable objects are skipped. */
export function scanAskUserQuestionsFromPartial(raw: string): AskUserQuestionItem[] {
  const out: AskUserQuestionItem[] = [];
  if (typeof raw !== 'string' || raw.length === 0) return out;
  const m = /"questions"\s*:\s*\[/.exec(raw);
  if (!m) return out;
  let i = m.index + m[0].length;
  let depth = 0;
  let inStr = false;
  let objStart = -1;
  for (; i < raw.length; i++) {
    const c = raw[i];
    if (inStr) {
      if (c === '\\') { i++; continue; } // skip the escaped char
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') {
      if (depth === 0) objStart = i;
      depth++;
      continue;
    }
    if (c === '}') {
      depth--;
      if (depth === 0 && objStart >= 0) {
        const objRaw = raw.slice(objStart, i + 1);
        try {
          const obj = JSON.parse(objRaw) as AskUserQuestionItem;
          if (obj && typeof obj === 'object' && (obj.question != null || obj.header != null)) {
            out.push(obj);
          }
        } catch {
          // unparseable complete object (should not happen — braces
          // balanced) — skip rather than fail the scan
        }
        objStart = -1;
      }
      continue;
    }
    if (depth === 0 && c === ']') break; // array closed
  }
  return out;
}

function askUserScanOf(call: ToolCallItem | undefined | null): AskUserScan {
  const raw = call?.function?.arguments;
  if (typeof raw !== 'string' || raw.length === 0) return { questions: [], complete: false };
  const key = call?.id ?? raw.slice(0, 64);
  const hit = ASKUSER_SCAN_CACHE.get(key);
  if (hit && hit.raw === raw) return hit.scan;
  const complete = safeJsonParse<unknown>(raw, null) !== null;
  const direct = extractAskUserQuestions(safeJsonParse<Record<string, unknown>>(raw, {}));
  const questions = direct.length > 0 ? direct : scanAskUserQuestionsFromPartial(raw);
  const scan: AskUserScan = { questions, complete };
  if (ASKUSER_SCAN_CACHE.size >= ASKUSER_SCAN_CACHE_MAX) {
    const oldest = ASKUSER_SCAN_CACHE.keys().next().value;
    if (oldest !== undefined) ASKUSER_SCAN_CACHE.delete(oldest);
  }
  ASKUSER_SCAN_CACHE.set(key, { raw, scan });
  return scan;
}

/** The renderer-facing questions accessor — LIVE during argument streaming
 *  (partial scan), exact once the args complete. */
export function askUserQuestionsOf(call: ToolCallItem | undefined | null): AskUserQuestionItem[] {
  return askUserScanOf(call).questions;
}

/** True when the AskUserQuestion call's arguments parse as complete JSON —
 *  the gate for appending the synthetic Remarks input (web appends it once
 *  the tool call's arguments are done). */
export function askUserArgsComplete(call: ToolCallItem | undefined | null): boolean {
  return askUserScanOf(call).complete;
}

/** [WAVE64-askUser] Wedged-task guard: does this message END with a
 *  PARKED AskUserQuestion (call present, no answers yet)? The quiet-close
 *  attach loop's WEDGED-TASK RECOVERY (stopTask after 12 silent attaches)
 *  must NEVER kill a turn the server parked for the user to answer — the
 *  60 s pending-question window is silent by design. */
export function hasPendingAskUserQuestion(m: Message | undefined | null): boolean {
  if (!m || m.role !== 'assistant' || !Array.isArray(m.content_blocks)) return false;
  for (let i = m.content_blocks.length - 1; i >= 0; i--) {
    const b = m.content_blocks[i];
    if (!isToolCallsBlock(b)) continue;
    const calls = b.content;
    for (let j = calls.length - 1; j >= 0; j--) {
      const call = calls[j];
      if (call?.function?.name === 'AskUserQuestion') {
        return extractAskUserAnswers(resultAt(b, j)) === undefined;
      }
      return false; // a non-AskUser tool call after the last block start
    }
  }
  return false;
}

/** [WAVE64-askUser] The interrupt-resume body riding extra.interrupt_resume
 *  on the answer/skip send (web composer contract: submitPrompt →
 *  {type:"input:prompt:submit", text:"_", extra:{interrupt_resume}}). */
export interface AskUserResume {
  message_id: string;
  tool_call_id: string;
  resume_type: 'AskUserQuestion';
  payload: { answers?: AskUserAnswer[] };
  skip: boolean;
  /** Wire-friendly: lets the object ride ChatCompletionExtra.interrupt_resume
   *  (types.ts's loose mirror) without a structural cast. */
  [key: string]: unknown;
}

/** Human-readable prompt text for the follow-up user message (v1 contract:
 *  the web resumes via extra.interrupt_resume on a new user message; we send
 *  the answers as the message text). */
export function formatAskUserAnswerText(answers: AskUserAnswer[] | 'skipped'): string {
  if (answers === 'skipped') return '(skipped the questions — continue with your best judgment)';
  const lines = answers.map(a => {
    const header = a.header ? `${a.header}: ` : '';
    const value =
      a.text && a.text.length > 0
        ? a.text
        : a.selected && a.selected.length > 0
          ? a.selected.join(', ')
          : '(no answer)';
    return `- ${header}${value}`;
  });
  return ['(answers to your questions)', ...lines].join('\n');
}

/** Convenience: does this message carry any renderable blocks? */
export function hasRenderableBlocks(m: Message): boolean {
  return !!m.content_blocks && m.content_blocks.length > 0;
}

// ─── Chain grouping (round-38-c DELEGATE model — user: "From this image
//     you will see that there is 4 delegation so there should be 4 sub
//     agents. But you are combining all into one subagent.") ─────────────
//
// Merge-everything-consecutive (the Task 32 Amplify parity, and the "other
// implementation before" round 36's per-agent split):
//
//   [R1,T,T,R2,T] → chain[R1,T,T,R2,T]   ONE merged chain
//   [R1,R2,T]     → chain[R1,R2,T]       one chain, two reasoning steps
//   [T1,T2]       → chain[T1,T2]         tools-only run
//   [R]           → chain[R]             reasoning-only → ThoughtProcess
//                                        panel downstream
//
// A non-empty text block breaks the run (renders as markdown).
//
// WHAT A SUBAGENT ACTUALLY IS (round 38, researched in the captured web
// bundle zipdocs/z.ai/index-BjHUnlhR.js): the WEB detects subagents from the
// TOOL USAGE, not from reasoning —
//   * the main message's Task tool call carries `parsed_arguments
//     .subagent_type` (the web subagent card reads exactly that field), and
//   * the live stream marks subagent activity with `scope:"subagent"`
//     deltas (`task_id` / `agent_id` / `delta_name` / `subagent_type` /
//     `sub_tool_call_id`) and SUBAGENT_TOOL_CALL_START/UPDATE/COMPLETE
//     phases.
//
// ROUND 38-c — EACH DELEGATE CALL IS ITS OWN SUBAGENT: the round-38-a pass
// gave the WHOLE chain one "Subagent N" header, so a swarm of 4 dispatches
// inside one run collapsed into a SINGLE accordion (the user's screenshot:
// "Subagent 1" holding 4 Delegate rows). Now the run is SPLIT at every
// delegate call — each delegate becomes its OWN group (kind 'delegate',
// synthetic single-call block) rendered as its own "Subagent N" accordion
// with the DelegateBody row inside; the reasoning / normal-tool segments
// BETWEEN delegates stay merged chains (the main agent's own activity —
// web parity: the subagent card renders ONLY the dispatch + sub tools,
// never the surrounding main-agent reasoning).
//
//   [R1,D1,D2,D3,D4,R2] → chain[R1], sub 1, sub 2, sub 3, sub 4, chain[R2]
//   [R,Bash,D]          → chain[R,Bash], sub 1
//   [D,T]               → sub 1, chain[T]
//
// Serialization (the user's consecutiveness rule, round 33): N is the
// delegate's 1-based serial within its CONSECUTIVE agent swarm. Normal
// response text (or any visible non-chain block) is a break point → the
// next swarm RESTARTS at Subagent 1. A non-delegate chain (plain tool run /
// reasoning-only ThoughtProcess panel) is also a visible separator. Each
// message starts fresh (no cross-message counter).

export interface ChainGroup {
  kind: 'chain';
  parts: ContentBlock[];
  hasReasoning: boolean;
  hasTools: boolean;
}

export type RenderGroup =
  | { kind: 'text'; block: ContentBlock; index: number }
  | { kind: 'chain'; chain: ChainGroup; index: number }
  /** Round 38-c: ONE delegate call = ONE subagent. `block` is a synthetic
   *  single-call view of the original tool_calls block (results re-paired
   *  by index); rendered as its own "Subagent N" accordion. */
  | { kind: 'delegate'; block: ToolCallsBlock; index: number; subagentSerial: number | null }
  /** Web parity (bundle tool-block builder): TodoWrite/TodoRead NEVER ride
   *  the tool accordion — `filter(A.name!=="TodoWrite"&&A.name!=="TodoRead")`
   *  — each one renders as its own ALWAYS-OPEN plan card at its own message
   *  position (the user: todo must sit "open on plain sight", not inside a
   *  collapsible). Original block + callIndex so results pair by index. */
  | { kind: 'todo'; block: ToolCallsBlock; callIndex: number; index: number }
  | { kind: 'other'; block: ContentBlock; index: number };

/** Web parity: these two tools are plan cards, never accordion rows. */
export function isTodoToolName(name: string): boolean {
  return name === 'TodoWrite' || name === 'TodoRead';
}

/** Shallow single-call view of a tool_calls block: content trimmed to one
 *  call and results[] re-paired BY INDEX (bundle p4: `const O = i().results
 *  [s(L)]`) so resultAt/isCallLoading keep working on the copy. The call
 *  object itself is SHARED (sub_agents decoration rides along); the
 *  original block is never mutated. */
function singleCallBlock(block: ToolCallsBlock, callIndex: number): ToolCallsBlock {
  const results = Array.isArray(block.results) ? [block.results[callIndex]] : undefined;
  return { ...block, content: [block.content[callIndex]], ...(results ? { results } : {}) };
}

export function groupChainSegments(blocks: ContentBlock[]): RenderGroup[] {
  const out: RenderGroup[] = [];
  let run: ContentBlock[] = [];
  let runStart = -1;

  const isChainPart = (b: ContentBlock) =>
    b.type === 'reasoning' || isToolCallsBlock(b);

  const flushRun = () => {
    if (run.length === 0) return;
    const hasReasoning = run.some((b) => b.type === 'reasoning');
    const hasTools = run.some((b) => isToolCallsBlock(b));
    out.push({
      kind: 'chain',
      chain: { kind: 'chain', parts: run, hasReasoning, hasTools },
      index: runStart,
    });
    run = [];
    runStart = -1;
  };

  blocks.forEach((b, i) => {
    if (!isChainPart(b)) {
      flushRun();
      if (b.type === 'text' && typeof b.content === 'string' && b.content) {
        out.push({ kind: 'text', block: b, index: i });
      } else {
        out.push({ kind: 'other', block: b, index: i });
      }
      return;
    }
    // Round 38-c: a tool_calls block is split PER CALL — delegate calls are
    // pulled OUT of the run and become their own subagent groups; TodoWrite/
    // TodoRead calls are pulled OUT as their own always-open plan cards (web
    // parity — the plan must never hide inside a collapsible); the remaining
    // calls stay merged in the chain, order preserved (multi-call blocks are
    // sliced per contiguous normal stretch).
    if (isToolCallsBlock(b) && Array.isArray(b.content) && b.content.some((c) => {
      const name = c?.function?.name ?? '';
      return isDelegateCall(name, parseArgs(c)) || isTodoToolName(name);
    })) {
      let pending: number[] = [];
      const pushPending = () => {
        if (pending.length === 0) return;
        const calls = pending.map((ci) => b.content[ci]);
        const results = Array.isArray(b.results) ? pending.map((ci) => b.results![ci]) : undefined;
        if (run.length === 0) runStart = i;
        run.push({ ...b, content: calls, ...(results ? { results } : {}) });
        pending = [];
      };
      b.content.forEach((call, ci) => {
        const name = call?.function?.name ?? '';
        if (isDelegateCall(name, parseArgs(call))) {
          pushPending();
          flushRun();
          out.push({ kind: 'delegate', block: singleCallBlock(b, ci), index: i, subagentSerial: null });
        } else if (isTodoToolName(name)) {
          pushPending();
          flushRun();
          out.push({ kind: 'todo', block: b, callIndex: ci, index: i });
        } else {
          pending.push(ci);
        }
      });
      pushPending();
      return;
    }
    // Round-38 merge restored: every consecutive reasoning + tool_calls
    // block joins ONE run (the round-36 reasoning-after-tools split is
    // reverted — the user: "I think we can merge them now").
    if (run.length === 0) runStart = i;
    run.push(b);
  });
  flushRun();

  // Subagent serials — the user's consecutiveness rule (round 33):
  //
  //   "we serialize agents by consecutiveness connection … the normal text
  //    is our break point — as we find something to separate
  //    consecutiveness, we assume it as a different agent swarm, so we
  //    restart the count instead of continuing from the old agent swarm"
  //
  // → the count is PER SWARM, not per message and not global: each message
  // starts at Subagent 1 (fresh counter below — no cross-message state),
  // consecutive DELEGATE groups share one incrementing count (round 38-c:
  // the count is per DELEGATE CALL — 4 dispatches = Subagent 1..4), and any
  // VISIBLE non-delegate content breaks consecutiveness so the next swarm
  // RESTARTS at 1. Breaks: real response text (non-whitespace), a
  // reasoning-only ThoughtProcess panel, a non-delegate tool chain. NOT
  // breaks: blank/whitespace text blocks and unknown blocks that render
  // nothing (groupChainSegments → 'other' → null) — invisible residue
  // between two agent runs keeps them in the same swarm.
  let serial = 0;
  for (const g of out) {
    if (g.kind === 'delegate') {
      // Round 38-c: each delegate call IS one subagent.
      g.subagentSerial = ++serial;
      continue;
    }
    if (g.kind === 'chain') {
      // Plain tool chain / reasoning-only ThoughtProcess panel — the main
      // agent's own activity, a visible separator → next swarm restarts.
      serial = 0;
      continue;
    }
    if (g.kind === 'text') {
      const content = String(g.block.content ?? '');
      if (content.trim().length > 0) serial = 0; // normal response text = break point
    }
    // 'other' groups render null → no visible separation → count continues.
  }
  return out;
}

// ─── TodoWrite snapshots (Task 32 todo UI) ───────────────────────────────
//
// The user: "the plan — I can't see the plan — or the plan old state at a
// specific place of the message and the new state at another new specific
// place". Each TodoWrite call carries its own todos snapshot in its
// arguments, so every TodoWrite row renders ITS OWN list card at its own
// position in the message (old snapshots stay where they happened; the new
// state appears where the new call is).

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export interface TodoItem {
  content: string;
  status: TodoStatus;
  /** In-progress display form ("Running tests…"), z.ai/claude convention. */
  activeForm?: string;
}

export function extractTodoSnapshot(args: Record<string, unknown>): TodoItem[] | null {
  const raw = args.todos;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const items: TodoItem[] = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') return null;
    const rec = it as Record<string, unknown>;
    if (typeof rec.content !== 'string' || !rec.content) return null;
    const status = rec.status === 'completed' ? 'completed' : rec.status === 'in_progress' ? 'in_progress' : 'pending';
    items.push({
      content: rec.content,
      status,
      activeForm: typeof rec.activeForm === 'string' ? rec.activeForm : undefined,
    });
  }
  return items;
}
