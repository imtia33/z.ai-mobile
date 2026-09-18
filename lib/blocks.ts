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

export function parseArgs(item: ToolCallItem | undefined | null): Record<string, unknown> {
  if (!item) return {};
  if (item.function.parsed_arguments && typeof item.function.parsed_arguments === 'object') {
    return item.function.parsed_arguments as Record<string, unknown>;
  }
  return safeJsonParse<Record<string, unknown>>(item.function.arguments, {});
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

// ─── Per-tool display metadata (bundle icon map B6e + label map Oo) ──────

export type ToolTone = 'accent' | 'default' | 'success' | 'warning' | 'danger' | 'neutral';

export interface ToolMeta {
  icon: string; // MaterialCommunityIcons glyph name
  tone: ToolTone;
}

const TOOL_META: Record<string, ToolMeta> = {
  search: { icon: 'magnify', tone: 'accent' },
  search_images: { icon: 'image-search', tone: 'accent' },
  msearch: { icon: 'text-search', tone: 'accent' },
  zai_search_web_text: { icon: 'magnify', tone: 'accent' },
  zai_search_web_scholar: { icon: 'magnify', tone: 'accent' },
  zai_dr_search: { icon: 'magnify', tone: 'accent' },
  visit_page: { icon: 'web', tone: 'accent' },
  open: { icon: 'web', tone: 'accent' },
  open_url: { icon: 'web', tone: 'accent' },
  click: { icon: 'cursor-default-click-outline', tone: 'accent' },
  open_img_url: { icon: 'web', tone: 'accent' },
  WebFetch: { icon: 'cloud-download-outline', tone: 'accent' },
  retrieve: { icon: 'database-search-outline', tone: 'accent' },
  Read: { icon: 'file-document-outline', tone: 'default' },
  LS: { icon: 'file-tree-outline', tone: 'default' },
  Glob: { icon: 'file-search-outline', tone: 'default' },
  Grep: { icon: 'file-search-outline', tone: 'default' },
  Write: { icon: 'pencil-outline', tone: 'default' },
  Edit: { icon: 'pencil-outline', tone: 'default' },
  MultiEdit: { icon: 'pencil-outline', tone: 'default' },
  apply_edits: { icon: 'pencil-outline', tone: 'default' },
  Bash: { icon: 'console', tone: 'neutral' },
  zai_dr_python: { icon: 'language-python', tone: 'neutral' },
  zai_generate_web_html: { icon: 'code-tags', tone: 'default' },
  zai_generate_slide_html: { icon: 'code-tags', tone: 'default' },
  Task: { icon: 'account-tree-outline', tone: 'success' },
  TodoWrite: { icon: 'format-list-checks', tone: 'default' },
  TodoRead: { icon: 'format-list-checks', tone: 'default' },
  AskUserQuestion: { icon: 'help-circle-outline', tone: 'warning' },
};

const PPT_TOOL_RE = /(^|_)(slides?|pages?|ppt)/i;
const IMAGE_TOOL_RE = /(image|img|paint|draw|picture)/i;

export function getToolMeta(name: string): ToolMeta {
  const exact = TOOL_META[name];
  if (exact) return exact;
  if (PPT_TOOL_RE.test(name)) return { icon: 'presentation', tone: 'warning' };
  if (IMAGE_TOOL_RE.test(name)) return { icon: 'image-plus-outline', tone: 'accent' };
  return { icon: 'puzzle-outline', tone: 'neutral' }; // MCP / unknown tools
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
  'filename', 'file_name', 'file', 'abs_path',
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
    case 'Read':
      return `Read ${basename(pathArg(args) || String(args.file ?? '') || 'file')}`;
    // Round 37: write/edit labels show the file NAME from the tool usage
    // args (pathArg over every known path key) — never the content.
    case 'Write':
      return `Write ${basename(pathArg(args)) || 'file'}`;
    case 'Edit':
    case 'MultiEdit':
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

  while (i < content.length) {
    const glmAt = content.indexOf('<glm_block', i);
    const detAt = content.indexOf('<details', i);
    const next = glmAt === -1 ? detAt : detAt === -1 ? glmAt : Math.min(glmAt, detAt);
    if (next === -1) {
      md += content.slice(i);
      break;
    }
    md += content.slice(i, next);

    if (next === glmAt) {
      const openEnd = content.indexOf('>', glmAt);
      const closeAt = content.indexOf('</glm_block>', openEnd);
      if (openEnd === -1 || closeAt === -1) {
        md += content.slice(next, next + 10);
        i = next + 10;
        continue;
      }
      const attrs = parseAttrs(content.slice(glmAt, openEnd));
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
      md += content.slice(next, next + 8);
      i = next + 8;
      continue;
    }
    const openTag = content.slice(next, openEnd);
    const attrs = parseAttrs(openTag);
    const isReasoning = attrs.type === 'reasoning' || attrs.type === 'code_interpreter';
    const closeAt = isReasoning ? content.indexOf('</details>', openEnd) : -1;
    if (!isReasoning || closeAt === -1) {
      md += content.slice(next, next + 8);
      i = next + 8;
      continue;
    }
    flushMd();
    segments.push({
      kind: 'reasoning',
      text: extractDetailsBody(content.slice(openEnd + 1, closeAt)),
      done: attrs.done === 'true',
      label: attrs.type === 'code_interpreter' ? 'code_interpreter' : undefined,
    });
    i = closeAt + '</details>'.length;
  }

  flushMd();
  return segments;
}

// ─── Live stream accumulator (port of the web's `jr` reducer) ────────────

export interface BlockAccumulator {
  /** Apply one chat:completion payload (subagent-scoped events must be
   *  filtered by the caller — they build per-task stores on the web). */
  push(data: ChatCompletionData): void;
  /** Migration for a mid-stream blocks-mode engage: existing plain-string
   *  answer/thinking deltas become blocks so nothing is lost. */
  seedLegacy(text: string, thinking: string): void;
  getBlocks(): ContentBlock[];
  getText(): string;
  getThinking(): string;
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

  function lastToolCalls(): ToolCallsBlock | undefined {
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      if (isToolCallsBlock(blocks[i])) return blocks[i] as ToolCallsBlock;
    }
    return undefined;
  }

  function push(data: ChatCompletionData): void {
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
        tb.results.push({
          status: typeof meta.status === 'string' ? meta.status : 'completed',
          content,
          content_items: safeJsonParse<unknown>(content, []),
          tool_call_id: typeof meta.tool_call_id === 'string' ? meta.tool_call_id : undefined,
          ...meta,
        });
      }
      phase = p;
      return;
    }

    if (phaseChanged) {
      if (p === 'answer') {
        blocks.push({ type: 'text', content: '' } as TextBlock);
      } else if (p === 'thinking') {
        blocks.push({ type: 'reasoning', content: '' } as ReasoningBlock);
      } else if (p === 'tool_call') {
        const meta = (data.metadata ?? {}) as Record<string, unknown>;
        blocks.push({
          type: 'tool_calls',
          content: [
            {
              id: typeof meta.tool_call_id === 'string' ? meta.tool_call_id : undefined,
              type: 'function',
              function: {
                name: data.delta_name ?? '',
                arguments: data.delta_arguments ?? '',
                parsed_arguments: safeJsonParse(data.delta_arguments, {}),
              },
            },
          ],
          results: [],
        } as ToolCallsBlock);
      }
      phase = p;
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
    seedLegacy(text: string, thinking: string) {
      if (seeded || blocks.length > 0) return;
      seeded = true;
      if (thinking) blocks.push({ type: 'reasoning', content: thinking } as ReasoningBlock);
      if (text) blocks.push({ type: 'text', content: text } as TextBlock);
    },
    getBlocks: () => snapshot(blocks),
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

// ─── Chain grouping (round-38 DELEGATE model — user: "we got the subagent
//     detection completely wrong. Subagent is not reasoning+tool usage. I
//     think we can merge them now. And use the other implementation before
//     this where we separated thinking. Agent is more like tool.usage but
//     has delegate or some word in it") ──────────────────────────────────
//
// Merge-everything-consecutive is RESTORED (the Task 32 Amplify parity, and
// the "other implementation before" round 36's per-agent split):
//
//   [R1,T,T,R2,T] → chain[R1,T,T,R2,T]   ONE merged chain again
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
// → a chain is a SUBAGENT chain iff it contains a DELEGATE tool call
//   (isDelegateCall: Task-style name or a `subagent_type` argument) —
//   header "Subagent N working" / "Subagent N". Chains without one render
//   the same accordion with their live tool label ("Searching the web" /
//   "Used N tools"); reasoning steps ride along inside the accordion.
//
// Serialization (user's consecutiveness rule, round 33 — see the serial
// pass at the end of groupChainSegments): N is the chain's 1-based serial
// within its CONSECUTIVE agent swarm. Normal response text (or any visible
// non-chain block) is a break point → the next swarm RESTARTS at Subagent 1
// instead of continuing the old swarm's count. Each message starts fresh
// (no cross-message counter).

export interface ChainGroup {
  kind: 'chain';
  parts: ContentBlock[];
  hasReasoning: boolean;
  hasTools: boolean;
  /** Round 38: the run contains at least one DELEGATE tool call (Task-style
   *  name or a `subagent_type` argument — the web's subagent marker). Only
   *  delegate chains get a subagentSerial / "Subagent N" header. */
  hasDelegate: boolean;
  /** 1-based serial within the chain's consecutive agent swarm (round 38:
   *  a swarm = consecutive delegate-containing chains; the count restarts
   *  after every visible break (response text etc.), per message — null for
   *  chains without a delegate call). */
  subagentSerial: number | null;
}

export type RenderGroup =
  | { kind: 'text'; block: ContentBlock; index: number }
  | { kind: 'chain'; chain: ChainGroup; index: number }
  | { kind: 'other'; block: ContentBlock; index: number };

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
    // Round 38: subagent marker = a delegate call inside the run (web
    // parity: Task call with parsed_arguments.subagent_type).
    const hasDelegate = run.some(
      (b) =>
        isToolCallsBlock(b) &&
        Array.isArray(b.content) &&
        b.content.some((c) => isDelegateCall(c?.function?.name ?? '', parseArgs(c))),
    );
    out.push({
      kind: 'chain',
      chain: { kind: 'chain', parts: run, hasReasoning, hasTools, hasDelegate, subagentSerial: null },
      index: runStart,
    });
    run = [];
    runStart = -1;
  };

  blocks.forEach((b, i) => {
    if (isChainPart(b)) {
      // Round-38 merge restored: every consecutive reasoning + tool_calls
      // block joins ONE run (the round-36 reasoning-after-tools split is
      // reverted — the user: "I think we can merge them now").
      if (run.length === 0) runStart = i;
      run.push(b);
      return;
    }
    flushRun();
    if (b.type === 'text' && typeof b.content === 'string' && b.content) {
      out.push({ kind: 'text', block: b, index: i });
    } else {
      out.push({ kind: 'other', block: b, index: i });
    }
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
  // consecutive DELEGATE chains share one incrementing count, and any
  // VISIBLE non-chain content breaks consecutiveness so the next swarm
  // RESTARTS at 1. Breaks: real response text (non-whitespace), a
  // reasoning-only ThoughtProcess panel, a non-delegate tool chain. NOT
  // breaks: blank/whitespace text blocks and unknown blocks that render
  // nothing (groupChainSegments → 'other' → null) — invisible residue
  // between two agent runs keeps them in the same swarm.
  let serial = 0;
  for (const g of out) {
    if (g.kind === 'chain') {
      // Round 38: delegate-containing chains ARE the agents (web parity);
      // reasoning+tools alone no longer makes a "Subagent".
      if (g.chain.hasDelegate) {
        g.chain.subagentSerial = ++serial;
      } else {
        // Reasoning-only (ThoughtProcess panel) or a plain tool chain —
        // visible separator → next swarm restarts.
        serial = 0;
      }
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
