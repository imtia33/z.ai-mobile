/**
 * Markdown block/inline parser for the React Native message renderer.
 *
 * [FORM] This is the RN substitution for Amplify's react-markdown pipeline
 * (Markdown.tsx): same feature surface — ATX headings, paragraphs, GFM
 * tables, ordered/unordered lists (with task-list checkboxes and indentation
 * levels), blockquotes (recursive), fenced code with language tag (with the
 * Amplify "open fence during streaming" guard), horizontal rules, images,
 * links, autolinks, bold/italic/strikethrough, inline code. Artifacts and
 * quick-actions remain descoped per review-4c Part 2 (z.ai has no artifacts);
 * KaTeX math (inline spans + display blocks) and Mermaid/Chart.js fences ARE
 * parsed here (task 29-b) and handed to RichContentWebView by the renderer.
 *
 * Rich-content surface (29-b):
 *   - `code` blocks gain `special?: 'mermaid' | 'chart'` (lang mermaid /
 *     chart / chartjs) — the renderer swaps CodeBlock for the WebView.
 *   - `math-display` block for `$$...$$` / `\[...\]` (detected BEFORE
 *     paragraphs; `closed: false` while the stream has an unclosed opener).
 *   - `math` inline span for `$...$` and `\(...\)` (manual O(n) scans — no
 *     regex backtracking; escaped \$ never opens; `$ 5`-style currency with
 *     a space after the opening $ and "$5 and $10" pairs stay literal).
 *   - Blocks (paragraph/heading/list item) whose spans contain inline math
 *     carry `raw` (their original markdown source) so the renderer can pass
 *     the full text to KaTeX auto-render inside the WebView.
 *
 * Pure functions, no JSX — keeps the renderer component thin and the parse
 * trivially testable. Parsing the full string per stream flush is the
 * documented DIY cost (review-4c plan B); message-level React.memo is what
 * keeps it off the other rows.
 *
 * Streaming safety: an unclosed fence yields `closed: false` (renderer shows
 * the height-stable mono fallback, mirroring Amplify's CodeBlock <pre>
 * fallback); unclosed emphasis/links stay literal text. While `isStreaming`
 * the renderer pipes content through remend first (fence-context-aware
 * repair, same lib the web Streamdown uses) so partial `**`/`[text](` never
 * flash as raw syntax.
 */

// ─── Inline spans ────────────────────────────────────────────────────────

export type Span =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: Span[] }
  | { type: 'em'; children: Span[] }
  | { type: 'del'; children: Span[] }
  | { type: 'codespan'; text: string }
  | { type: 'link'; href: string; children: Span[] }
  /** Inline math: raw LaTeX between the delimiters. Text-mode contexts
   *  (table cells, spans nested in emphasis) fall back to italic raw LaTeX;
   *  whole blocks containing math carry `raw` for the KaTeX WebView. */
  | { type: 'math'; text: string };

export interface ListItem {
  /** 0-based indentation level (2 spaces per level) */
  level: number;
  /** GFM task item: true = [x], false = [ ], null = not a task item */
  task: boolean | null;
  spans: Span[];
  /** Present ONLY when the item contains inline math: the item's raw
   *  markdown source (marker/task checkbox stripped) for the math-inline
   *  WebView fallback. */
  raw?: string;
}

// ─── Blocks ──────────────────────────────────────────────────────────────

export type Block =
  | { type: 'heading'; level: number; spans: Span[]; raw?: string; sig?: string }
  | { type: 'paragraph'; spans: Span[]; raw?: string; sig?: string }
  | { type: 'code'; lang: string; code: string; closed: boolean; special?: 'mermaid' | 'chart' }
  | {
      /** Display math from `$$...$$` / `\[...\]`. `raw` = the full source
       *  INCLUDING delimiters (KaTeX auto-render consumes them); `closed`
       *  mirrors the code-fence flag for streaming. */
      type: 'math-display';
      raw: string;
      closed: boolean;
    }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[]; sig?: string }
  | { type: 'blockquote'; blocks: Block[]; sig?: string }
  | { type: 'table'; aligns: TableAlign[]; header: Span[][]; rows: Span[][][]; sig?: string }
  | { type: 'hr' }
  | { type: 'image'; url: string; alt: string };

export type TableAlign = 'left' | 'center' | 'right';

// [WAVE66-CPU] `sig` — per-block SOURCE SIGNATURE (the block's exact source
// lines), populated by parseBlocks for every structural block type (Windows
// parity). The parse is deterministic in the source, so same type + same sig
// means identical parse output — MarkdownRenderer's blockEq memo comparator
// skips the deep span walk for stable-prefix blocks. SEPARATE from `raw`
// (raw presence is the inline-math routing signal and stays math-only).

// [WAVE67-CPU] Exported for the frozen-prefix incremental parser
// (incremental.ts) — its line scanner must mirror parseBlocks' fence/list/
// blank semantics byte-for-byte. Single source of truth.
export const FENCE_RE = /^\s{0,3}```\s*([A-Za-z0-9_+#.\-]*)\s*$/;
export const FENCE_CLOSE_RE = /^\s{0,3}```\s*$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;
export const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEP_RE = /^\s{0,3}\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const IMAGE_ONLY_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;
export const BLANK_RE = /^\s*$/;
// Display math openers (checked BEFORE paragraph parsing; the paragraph
// accumulator also breaks on them). `\[` only opens display math when it
// sits alone on its line (or the whole `\[...\]` is one line) so escaped
// brackets inside ordinary text ("see \[1\]") never hijack a paragraph.
const MATH_DOLLAR_OPEN_RE = /^\s{0,3}\$\$/;
const MATH_DOLLAR_SINGLE_RE = /^\s{0,3}\$\$(.+)\$\$\s*$/;
export const MATH_BRACKET_OPEN_RE = /^\s{0,3}\\\[\s*$/;
export const MATH_BRACKET_SINGLE_RE = /^\s{0,3}\\\[(?!\]).*\\\]\s*$/;

/**
 * True when the span tree contains inline math (used to decide whether a
 * block must be rendered through the math-inline WebView).
 */
export function hasInlineMath(spans: Span[]): boolean {
  for (const span of spans) {
    if (span.type === 'math') return true;
    if (
      (span.type === 'strong' || span.type === 'em' || span.type === 'del' || span.type === 'link') &&
      hasInlineMath(span.children)
    ) {
      return true;
    }
  }
  return false;
}

/** Parse a single line's inline content. */
export function parseInline(text: string): Span[] {
  const spans: Span[] = [];
  let buf = '';
  let i = 0;
  const n = text.length;

  const flush = () => {
    if (buf) {
      spans.push({ type: 'text', text: buf });
      buf = '';
    }
  };

  while (i < n) {
    const rest = text.slice(i);

    // \( ... \) inline math — before the generic escape branch so the paren
    // escape can't swallow the delimiter. Manual indexOf = linear.
    if (rest.startsWith('\\(')) {
      const close = text.indexOf('\\)', i + 2);
      if (close !== -1) {
        flush();
        spans.push({ type: 'math', text: text.slice(i + 2, close) });
        i = close + 2;
        continue;
      }
    }

    // Backslash escapes for punctuation that would otherwise become markup
    // ($ added in 29-b: escaped \$ renders as a literal $, never math)
    if (rest[0] === '\\' && i + 1 < n && '*_`[]~\\$'.includes(text[i + 1])) {
      buf += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code: 1+ backticks, closed by the same run (spec behavior)
    const codeTick = /^(`+)([\s\S]*?)\1/.exec(rest);
    if (codeTick) {
      flush();
      spans.push({ type: 'codespan', text: codeTick[2].trim() });
      i += codeTick[0].length;
      continue;
    }

    // Image — parsed but only promoted to a block when the whole paragraph
    // is an image (see parseBlocks); inline images degrade to their alt text
    // (documented descope).
    const img = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest);
    if (img) {
      buf += img[1];
      i += img[0].length;
      continue;
    }

    // Link [text](url)
    const link = /^\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest);
    if (link) {
      flush();
      spans.push({ type: 'link', href: link[2], children: parseInline(link[1]) });
      i += link[0].length;
      continue;
    }

    // Autolink <https://…>
    const auto = /^<(https?:\/\/[^>\s]+)>/.exec(rest);
    if (auto) {
      flush();
      spans.push({ type: 'link', href: auto[1], children: [{ type: 'text', text: auto[1] }] });
      i += auto[0].length;
      continue;
    }

    // Bare URL — only after whitespace/string start so mid-word hits don't link
    if ((i === 0 || /\s/.test(text[i - 1])) && /^https?:\/\/[^\s<>()]+/.test(rest)) {
      const url = /^https?:\/\/[^\s<>()]+/.exec(rest)![0];
      flush();
      spans.push({ type: 'link', href: url, children: [{ type: 'text', text: url }] });
      i += url.length;
      continue;
    }

    // Inline math $...$ — manual O(n) scan (no regex backtracking). The
    // opening $ must not be followed by whitespace (kills "$ 5" currency),
    // the closing $ must not be PRECEDED by whitespace (kills "$5 and $10"
    // currency pairs), and the span cannot cross a newline. $$ is left for
    // display math; \$ escapes were already consumed above.
    if (rest[0] === '$' && rest[1] !== undefined && rest[1] !== '$' && !/\s/.test(rest[1])) {
      const cand = text.indexOf('$', i + 1);
      if (cand !== -1 && cand > i + 1 && text[cand - 1] !== '\n' && !/\s/.test(text[cand - 1])) {
        flush();
        spans.push({ type: 'math', text: text.slice(i + 1, cand) });
        i = cand + 1;
        continue;
      }
    }

    // Strikethrough ~~text~~
    if (rest.startsWith('~~')) {
      const del = /^~~(?=\S)([\s\S]*?\S)~~/.exec(rest);
      if (del) {
        flush();
        spans.push({ type: 'del', children: parseInline(del[1]) });
        i += del[0].length;
        continue;
      }
    }

    // Bold **text** / __text__
    const bold = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(rest);
    if (bold) {
      flush();
      spans.push({ type: 'strong', children: parseInline(bold[2]) });
      i += bold[0].length;
      continue;
    }

    // Italic *text* / _text_
    const em = /^(\*|_)(?=\S)([^*_]*\S)\1/.exec(rest);
    if (em) {
      flush();
      spans.push({ type: 'em', children: parseInline(em[2]) });
      i += em[0].length;
      continue;
    }

    buf += text[i];
    i += 1;
  }

  flush();
  return spans;
}

function splitTableRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  // Split on unescaped pipes — manual scan instead of a lookbehind regex
  // (Hermes did not support lookbehind assertions for a long time; a literal
  // without them is guaranteed-safe in the RN JS runtime).
  const cells: string[] = [];
  let cur = '';
  for (let c = 0; c < t.length; c++) {
    const ch = t[c];
    if (ch === '\\' && t[c + 1] === '|') {
      cur += '|';
      c += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * True when `lines[i]` opens a GFM table (pipe line whose next line is a
 * delimiter row) — the SAME predicate parseBlocks uses, exported so the
 * native pipeline (NativeMarkdown) can extract tables BEFORE the markdown
 * hits the native renderer (the table renders through the JS HeroUI
 * fallback per user directive, not the native TableStyle path).
 */
export function isTableOpener(lines: string[], i: number): boolean {
  const line = lines[i];
  return line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]);
}

/**
 * Consume a table's rows starting at its opener (index i) — returns the
 * index of the FIRST line that is NOT part of the table (mirrors
 * parseBlocks' row loop: pipe lines, blank line terminates).
 */
export function tableEndIndex(lines: string[], i: number): number {
  let j = i + 2; // opener + separator
  while (j < lines.length && lines[j].includes('|') && !BLANK_RE.test(lines[j])) j += 1;
  return j;
}

function parseAligns(sepLine: string): TableAlign[] {
  return splitTableRow(sepLine).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

/**
 * Parse markdown into blocks. Streaming-tolerant: unclosed fences/tables
 * simply produce their partial form.
 */
export function parseBlocks(src: string): Block[] {
  const lines = src.split('\n');
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (BLANK_RE.test(line)) {
      i += 1;
      continue;
    }

    // Display math $$...$$ / \[...\] — BEFORE paragraphs so a math block is
    // never swallowed into paragraph text (the paragraph accumulator below
    // also breaks on these openers).
    if (MATH_DOLLAR_OPEN_RE.test(line)) {
      const rawLines: string[] = [line];
      // Closing $$ may already be on the opening line ("$$x$$ more").
      const firstDollar = line.indexOf('$$');
      let closed = line.indexOf('$$', firstDollar + 2) !== -1;
      i += 1;
      while (!closed && i < lines.length) {
        rawLines.push(lines[i]);
        if (lines[i].indexOf('$$') !== -1) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      blocks.push({ type: 'math-display', raw: rawLines.join('\n'), closed });
      continue;
    }
    const bracketSingle = MATH_BRACKET_SINGLE_RE.exec(line);
    if (bracketSingle) {
      blocks.push({ type: 'math-display', raw: line, closed: true });
      i += 1;
      continue;
    }
    if (MATH_BRACKET_OPEN_RE.test(line)) {
      const rawLines: string[] = [line];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        rawLines.push(lines[i]);
        if (lines[i].indexOf('\\]') !== -1) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      blocks.push({ type: 'math-display', raw: rawLines.join('\n'), closed });
      continue;
    }

    // Fenced code
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const lang = fence[1] || 'plaintext';
      const codeLines: string[] = [];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        if (FENCE_CLOSE_RE.test(lines[i])) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      // 29-b: rich fences bypass CodeBlock — mermaid diagrams and Chart.js
      // configs render in the auto-height WebView (RichContentWebView).
      const langLower = lang.toLowerCase();
      const special =
        langLower === 'mermaid'
          ? ('mermaid' as const)
          : langLower === 'chart' || langLower === 'chartjs'
            ? ('chart' as const)
            : undefined;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n'), closed, ...(special ? { special } : {}) });
      continue;
    }

    // ATX heading
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const spans = parseInline(heading[2]);
      blocks.push(
        hasInlineMath(spans)
          ? { type: 'heading', level: heading[1].length, spans, raw: heading[2], sig: heading[2] }
          : { type: 'heading', level: heading[1].length, spans, sig: heading[2] },
      );
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Blockquote (recursive)
    const quote = QUOTE_RE.exec(line);
    if (quote) {
      const quoted: string[] = [quote[1]];
      i += 1;
      while (i < lines.length) {
        const q = QUOTE_RE.exec(lines[i]);
        if (q) {
          quoted.push(q[1]);
          i += 1;
        } else if (!BLANK_RE.test(lines[i])) {
          // Lazy continuation (rare in LLM output) — keep the quote simple
          break;
        } else {
          break;
        }
      }
      const quotedInner = quoted.join('\n');
      blocks.push({ type: 'blockquote', blocks: parseBlocks(quotedInner), sig: quotedInner });
      continue;
    }

    // Table: current line has a pipe AND the next line is a separator row
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const tableStart = i;
      const header = splitTableRow(line);
      const aligns = parseAligns(lines[i + 1]);
      i += 2;
      const rows: Span[][][] = [];
      while (i < lines.length && lines[i].includes('|') && !BLANK_RE.test(lines[i])) {
        const cells = splitTableRow(lines[i]);
        rows.push(cells.slice(0, header.length).map((c) => parseInline(c)));
        i += 1;
      }
      blocks.push({ type: 'table', aligns, header: header.map((c) => parseInline(c)), rows, sig: lines.slice(tableStart, i).join('\n') });
      continue;
    }

    // List
    const listMatch = LIST_RE.exec(line);
    if (listMatch) {
      const listStart = i;
      const ordered = /\d/.test(listMatch[2]);
      const start = ordered ? parseInt(listMatch[2], 10) : 1;
      const items: ListItem[] = [];
      let currentItem: ListItem | null = null;

      while (i < lines.length) {
        const cur = lines[i];
        if (BLANK_RE.test(cur)) {
          // Blank line — lookahead: a following indented/list line continues
          // the list, anything else ends it.
          const next = lines[i + 1];
          if (next !== undefined && (LIST_RE.test(next) || /^\s{2,}\S/.test(next))) {
            i += 1;
            continue;
          }
          break;
        }
        const m = LIST_RE.exec(cur);
        if (m) {
          const level = Math.min(3, Math.floor(m[1].length / 2));
          let itemText = m[3];
          let task: boolean | null = null;
          const t = TASK_RE.exec(itemText);
          if (t) {
            task = t[1].toLowerCase() === 'x';
            itemText = t[2];
          }
          currentItem = { level, task, spans: parseInline(itemText) };
          if (hasInlineMath(currentItem.spans)) currentItem.raw = itemText;
          items.push(currentItem);
          i += 1;
          continue;
        }
        // Continuation line — belongs to the current item if indented
        if (currentItem && /^\s{2,}\S/.test(cur)) {
          const cont = cur.trim();
          currentItem.spans = [...currentItem.spans, { type: 'text', text: ' ' + cont }];
          i += 1;
          continue;
        }
        break;
      }

      if (items.length > 0) {
        blocks.push({ type: 'list', ordered, start, items, sig: lines.slice(listStart, i).join('\n') });
      }
      continue;
    }

    // Standalone image (whole line)
    const imgOnly = IMAGE_ONLY_RE.exec(line.trim());
    if (imgOnly) {
      blocks.push({ type: 'image', url: imgOnly[2], alt: imgOnly[1] });
      i += 1;
      continue;
    }

    // Paragraph — accumulate until a blank line or a block starter. GFM
    // tables CAN interrupt a paragraph: a line with a pipe whose NEXT line
    // is a delimiter row ends the paragraph ("**label**\n| a | b |
    // |---|---|" must render the table, not raw pipes). The table branch at
    // the top of the loop then owns those lines on the next iteration.
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const cur = lines[i];
      if (
        BLANK_RE.test(cur) ||
        FENCE_RE.test(cur) ||
        MATH_DOLLAR_OPEN_RE.test(cur) ||
        MATH_BRACKET_OPEN_RE.test(cur) ||
        MATH_BRACKET_SINGLE_RE.test(cur) ||
        HEADING_RE.test(cur) ||
        HR_RE.test(cur) ||
        QUOTE_RE.test(cur) ||
        LIST_RE.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    const paraText = paraLines.join('\n').trim();
    if (paraText) {
      const imgOnlyPara = IMAGE_ONLY_RE.exec(paraText);
      if (imgOnlyPara) {
        blocks.push({ type: 'image', url: imgOnlyPara[2], alt: imgOnlyPara[1] });
      } else {
        const spans = parseInline(paraText);
        // 29-b: paragraphs containing inline math keep their raw markdown so
        // the renderer can hand the whole text to KaTeX auto-render.
        blocks.push(
          hasInlineMath(spans)
            ? { type: 'paragraph', spans, raw: paraText, sig: paraText }
            : { type: 'paragraph', spans, sig: paraText },
        );
      }
    }
  }

  return blocks;
}

/**
 * Streaming helper (29-b): count `$$` outside code fences and, when the
 * count is odd, append the missing closing `$$` so a still-open display-math
 * block renders its partial content live instead of swallowing the rest of
 * the stream. Fence-aware (mirrors parseBlocks fence semantics); escaped
 * `\$\$` is skipped.
 */
export function closeDisplayMath(src: string): string {
  const lines = src.split('\n');
  let inFence = false;
  let count = 0;
  for (const line of lines) {
    if (!inFence) {
      if (FENCE_RE.test(line)) {
        inFence = true;
        continue;
      }
      for (let c = line.indexOf('$$'); c !== -1; c = line.indexOf('$$', c + 2)) {
        if (line[c - 1] !== '\\') count += 1;
      }
    } else if (FENCE_CLOSE_RE.test(line)) {
      inFence = false;
    }
  }
  return count % 2 === 1 ? src + '\n$$' : src;
}

/**
 * Map a fence language tag onto one of the Shiki grammars statically loaded
 * in lib/highlight.ts (typescript, javascript, jsx, tsx, json, html, css,
 * python, bash, markdown). Anything else falls back to plaintext inside
 * highlightCode() — Amplify parity (CodeBlock.tsx:40-43 unsupported-language
 * fallback), never a crash.
 */
const LANG_ALIASES: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  ts: 'typescript',
  py: 'python',
  python3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  md: 'markdown',
  htm: 'html',
  xml: 'html',
  yml: 'json',
  jsonc: 'json',
  json5: 'json',
  jsx: 'jsx',
  tsx: 'tsx',
};

export function normalizeLang(lang: string): string {
  const l = (lang || '').toLowerCase().trim();
  if (!l) return 'plaintext';
  return LANG_ALIASES[l] ?? l;
}
