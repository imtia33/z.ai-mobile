/**
 * Markdown block/inline parser for the React Native message renderer.
 *
 * [FORM] This is the RN substitution for Amplify's react-markdown pipeline
 * (Markdown.tsx): same feature surface — ATX headings, paragraphs, GFM
 * tables, ordered/unordered lists (with task-list checkboxes and indentation
 * levels), blockquotes (recursive), fenced code with language tag (with the
 * Amplify "open fence during streaming" guard), horizontal rules, images,
 * links, autolinks, bold/italic/strikethrough, inline code. Artifacts,
 * quick-actions and Mermaid/Chart fences are Amplify-backend features and
 * are descoped per review-4c Part 2 (z.ai has no artifacts).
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
  | { type: 'link'; href: string; children: Span[] };

export interface ListItem {
  /** 0-based indentation level (2 spaces per level) */
  level: number;
  /** GFM task item: true = [x], false = [ ], null = not a task item */
  task: boolean | null;
  spans: Span[];
}

// ─── Blocks ──────────────────────────────────────────────────────────────

export type Block =
  | { type: 'heading'; level: number; spans: Span[] }
  | { type: 'paragraph'; spans: Span[] }
  | { type: 'code'; lang: string; code: string; closed: boolean }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'blockquote'; blocks: Block[] }
  | { type: 'table'; aligns: TableAlign[]; header: Span[][]; rows: Span[][][] }
  | { type: 'hr' }
  | { type: 'image'; url: string; alt: string };

export type TableAlign = 'left' | 'center' | 'right';

const FENCE_RE = /^\s{0,3}```\s*([A-Za-z0-9_+#.\-]*)\s*$/;
const FENCE_CLOSE_RE = /^\s{0,3}```\s*$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s{0,3}([-*_])\s*(?:\1\s*){2,}$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEP_RE = /^\s{0,3}\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const IMAGE_ONLY_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$/;
const BLANK_RE = /^\s*$/;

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

    // Backslash escapes for punctuation that would otherwise become markup
    if (rest[0] === '\\' && i + 1 < n && '*_`[]~\\'.includes(text[i + 1])) {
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
      blocks.push({ type: 'code', lang, code: codeLines.join('\n'), closed });
      continue;
    }

    // ATX heading
    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, spans: parseInline(heading[2]) });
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
      blocks.push({ type: 'blockquote', blocks: parseBlocks(quoted.join('\n')) });
      continue;
    }

    // Table: current line has a pipe AND the next line is a separator row
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const header = splitTableRow(line);
      const aligns = parseAligns(lines[i + 1]);
      i += 2;
      const rows: Span[][][] = [];
      while (i < lines.length && lines[i].includes('|') && !BLANK_RE.test(lines[i])) {
        const cells = splitTableRow(lines[i]);
        rows.push(cells.slice(0, header.length).map((c) => parseInline(c)));
        i += 1;
      }
      blocks.push({ type: 'table', aligns, header: header.map((c) => parseInline(c)), rows });
      continue;
    }

    // List
    const listMatch = LIST_RE.exec(line);
    if (listMatch) {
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
        blocks.push({ type: 'list', ordered, start, items });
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

    // Paragraph — accumulate until a blank line or a block starter
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const cur = lines[i];
      if (
        BLANK_RE.test(cur) ||
        FENCE_RE.test(cur) ||
        HEADING_RE.test(cur) ||
        HR_RE.test(cur) ||
        QUOTE_RE.test(cur) ||
        LIST_RE.test(cur)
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
        blocks.push({ type: 'paragraph', spans: parseInline(paraText) });
      }
    }
  }

  return blocks;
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
