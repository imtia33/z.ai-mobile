/**
 * NativeMarkdown — the native (Fabric) markdown body renderer for chat answer
 * segments. This is the "no JS on the hot path" pipeline:
 *
 *   remend (streaming repair) → react-native-worklets BACKGROUND RUNTIME
 *   markdown → view mapping   → md4c C parser inside react-native-enriched
 *                               -markdown, rendered as NATIVE TextKit/views
 *                               (no WebView, no JS view-tree construction)
 *
 * Software Mansion stack (already in package.json, previously unwired):
 *   react-native-streamdown  → StreamdownText: remend-on-worklet + render
 *   react-native-enriched-markdown → EnrichedMarkdownText (Fabric component)
 *   remend → same streaming-repair lib the web Streamdown uses (the app's
 *   legacy JS pipeline already ran it on the JS thread — this moves it OFF)
 *
 * Scope: ANSWER bodies AND the thinking chain (variant="thought" — the
 * ThinkingPanel steps now render through the same native pipeline; user
 * directive: "thinking block why is it not native yet?"). Status chips and
 * tiny inline surfaces keep the JS MarkdownRenderer. The thought variant
 * mirrors MarkdownRenderer's thought values (14/24 base, foreground66 muted,
 * blockMargin 2, HEADING_SCALE_THOUGHT) mapped onto native MarkdownStyle
 * fields with the same documented native-API divergences as the answer map.
 *
 * NO JS fallback (user directive: "remove the fallback else we would not
 * know what we are using js or native thread"): there is no error boundary
 * and no JS-renderer detour. If a device's dev build predates the
 * enriched-markdown native module, the render fails LOUDLY (redbox naming
 * the missing Fabric component) — the fix is rebuilding the dev build, so
 * what you see on screen is always the thread that actually rendered it.
 *
 * Splitting: mermaid/chart fenced blocks are extracted BEFORE the native
 * renderer (md4c has no diagram/Chart.js support) and keep rendering through
 * the deferred RichContentWebView — same behavior as the legacy pipeline's
 * parser.ts `special` fences. Unclosed rich fences (still streaming) stay in
 * the markdown segment: the native renderer shows them as progressive code
 * blocks until the closing fence arrives.
 *
 * Styling: markdownStyle mirrors the legacy makeStyles() answer typography
 * (MarkdownRenderer.tsx — HEADING_SCALE_ANSWER, 18/28 body, 14 block margin,
 * HeroUI tokens). Divergences by native-API limits, documented inline:
 * blockquote draws the web-prose left bar (borderWidth = LEFT bar width in
 * the native API) but not the web's italic (no italic field);
 * h6 loses uppercase/letter-spacing (no such style fields); strong uses the
 * 'bold' step (no 600).
 */
import { memo, useCallback, useMemo } from 'react';
import { Linking, useColorScheme, View } from 'react-native';
import { StreamdownText } from 'react-native-streamdown';
import type { MarkdownStyle, Md4cFlags } from 'react-native-enriched-markdown';

import { theme, resolveScheme, fonts, type ColorPalette } from '@/constants/tokens';
import { markdownFontFace } from '@/lib/font-prefs';
import { RichContentWebView } from './RichContentWebView';
import { isTableOpener, parseBlocks, tableEndIndex, type Block } from './parser';
import { MarkdownTableView } from './MarkdownRenderer';

// ─── Per-flush render cost guards (render-performance round) ─────────────
// The streaming row re-runs NativeMarkdownImpl on every coalesced flush.
// Completed segments receive IDENTICAL props across flushes, but neither
// StreamdownText nor MarkdownTableView is memoized upstream — every flush
// re-rendered every completed segment's subtree (hook re-gating, native
// prop churn). Wrap both; the table's `block` identity is stabilized by
// the parse cache below, so a completed table's whole View tree is skipped.
const MemoStreamdownText = memo(StreamdownText);
const MemoTableView = memo(
  MarkdownTableView,
  (a, b) => a.block === b.block && a.variant === b.variant,
);

/** parseBlocks result per table source — the JS-fallback table source never
 *  changes after the fence closes, yet parseBlocks re-ran on it every flush
 *  (per table per flush). Bounded content-keyed LRU. */
type TableBlock = Extract<Block, { type: 'table' }>;
const TABLE_BLOCK_CACHE = new Map<string, TableBlock | null>();
const TABLE_BLOCK_CACHE_MAX = 60;
function parseTableBlockCached(source: string): TableBlock | null {
  const hit = TABLE_BLOCK_CACHE.get(source);
  if (hit !== undefined) return hit;
  const blocks = parseBlocks(source);
  const table = blocks.find((b: Block): b is TableBlock => b.type === 'table') ?? null;
  if (TABLE_BLOCK_CACHE.size >= TABLE_BLOCK_CACHE_MAX) {
    const oldest = TABLE_BLOCK_CACHE.keys().next().value;
    if (oldest !== undefined) TABLE_BLOCK_CACHE.delete(oldest);
  }
  TABLE_BLOCK_CACHE.set(source, table);
  return table;
}

// ─── Rich-fence splitting (mermaid / chart keep the WebView pipeline) ────

/** ```lang / ~~~lang fence marker — capture marker chars + language. */
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)\s*$/;

// ─── Inline-code horizontal padding (Round 46, user: "the inline code needs
// a tiny bit horizontal padding") ──────────────────────────────────────
// The native CodeStyle exposes ONLY fontFamily/fontSize/color/backgroundColor
// /borderColor (EnrichedMarkdownNativeComponent.ts CodeStyleInternal) — there
// is NO padding field, so the chip's background hugs the glyphs edge-to-edge.
// The JS pipeline already solves the same problem on Android the SAME way
// (MarkdownRenderer codespan case: `\u00A0${span.text}\u00A0` — a nested-Text
// background paints over the NBSPs and they read as padding). This applies
// that trick to the native pipeline: ONE non-breaking space inside every
// CLOSED inline code span, injected in the markdown source BEFORE remend/
// md4c. Fenced code bodies are skipped (fence state tracked line-wise); a
// still-streaming UNCLOSED backtick pair never matches, so mid-stream rows
// are untouched until their span closes.
const NBSP = '\u00A0';

function padInlineCodeSpans(md: string): string {
  const lines = md.split('\n');
  let inFence = false;
  let fenceChar = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = FENCE_OPEN_RE.exec(line);
    if (inFence) {
      // A closing fence: same marker char, no info string. Anything else
      // (including an opening-looking line WITH a language) stays inside.
      if (fence && !fence[2] && fence[1][0] === fenceChar) inFence = false;
      continue;
    }
    if (fence) {
      inFence = true;
      fenceChar = fence[1][0];
      continue;
    }
    // Double-backtick spans first (they may contain single backticks), then
    // single-backtick spans. The replacement keeps the same fence of
    // backticks with NBSP padding INSIDE the span. The startsWith/endsWith
    // guard makes the transform idempotent (a padded span never pads again —
    // only relevant if a future edit feeds padded output back in; the cache
    // below already guarantees single application per source string).
    lines[i] = line
      .replace(/``([^`]+)``/g, (m: string, inner: string) =>
        inner.startsWith(NBSP) && inner.endsWith(NBSP) ? m : `\`\`${NBSP}${inner}${NBSP}\`\``)
      .replace(/`([^`\n]+)`/g, (m: string, inner: string) =>
        inner.startsWith(NBSP) && inner.endsWith(NBSP) ? m : `\`${NBSP}${inner}${NBSP}\``);
  }
  return lines.join('\n');
}

/** Bounded content-keyed cache — the streaming row re-runs the segment map
 * per coalesced flush, but every COMPLETED md segment is a stable string
 * (the split is prefix-stable while content grows), so the regex pass runs
 * once per segment string, not once per flush. */
const INLINE_PAD_CACHE = new Map<string, string>();
const INLINE_PAD_CACHE_MAX = 200;
function padInlineCodeCached(text: string): string {
  if (!text.includes('`')) return text; // fast bail — most paragraphs
  const hit = INLINE_PAD_CACHE.get(text);
  if (hit !== undefined) return hit;
  const padded = padInlineCodeSpans(text);
  if (INLINE_PAD_CACHE.size >= INLINE_PAD_CACHE_MAX) {
    const oldest = INLINE_PAD_CACHE.keys().next().value;
    if (oldest !== undefined) INLINE_PAD_CACHE.delete(oldest);
  }
  INLINE_PAD_CACHE.set(text, padded);
  return padded;
}

type NativeSegment =
  | { kind: 'md'; text: string }
  | { kind: 'table'; source: string }
  | { kind: 'rich'; rich: 'mermaid' | 'chart'; source: string };

function isRichLang(lang: string): 'mermaid' | 'chart' | null {
  const l = lang.toLowerCase();
  if (l === 'mermaid') return 'mermaid';
  if (l === 'chart' || l === 'chartjs') return 'chart';
  return null;
}

/** Split CLOSED mermaid/chart fences into RichContentWebView segments and
 *  GFM tables into JS-fallback table segments; all other lines flow to the
 *  native renderer (parser.ts 29-b parity).
 *
 * Tables (user directive: "the table in markdown should be the old table —
 * the JS fallback one — not the current native one"): the native md4c table
 * renderer is REPLACED by the legacy JS pipeline (parseBlocks →
 * MarkdownTableView → the HeroUI-replica MarkdownTable with column
 * water-filling). The same opener predicate parseBlocks uses decides where
 * a table starts, so the split can never disagree with the parser. */
function splitRichFences(content: string): NativeSegment[] {
  const lines = content.split('\n');
  const segments: NativeSegment[] = [];
  let mdBuffer: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const open = FENCE_OPEN_RE.exec(lines[i]);
    if (open) {
      const marker = open[1];
      const rich = isRichLang(open[2] ?? '');
      if (rich) {
        // find a closing fence of the same char, at least as long
        let j = i + 1;
        while (j < lines.length) {
          const close = FENCE_OPEN_RE.exec(lines[j]);
          if (close && close[1][0] === marker[0] && close[1].length >= marker.length) break;
          j++;
        }
        if (j < lines.length) {
          // closed rich fence — emit buffered md + the rich segment
          if (mdBuffer.length) {
            segments.push({ kind: 'md', text: mdBuffer.join('\n') });
            mdBuffer = [];
          }
          segments.push({ kind: 'rich', rich, source: lines.slice(i + 1, j).join('\n') });
          i = j + 1;
          continue;
        }
      }
      // Plain (or unclosed rich) fence — keep fence + body verbatim in the
      // md buffer, and SKIP table detection until the fence closes: a
      // pipe-looking line inside a code fence is CODE, not a table
      // (parseBlocks parity: its fence branch consumes the body first).
      mdBuffer.push(lines[i]);
      i += 1;
      while (i < lines.length) {
        mdBuffer.push(lines[i]);
        const close = FENCE_OPEN_RE.exec(lines[i]);
        const closed = close && close[1][0] === marker[0] && close[1].length >= marker.length;
        i += 1;
        if (closed) break;
      }
      continue;
    }
    // GFM table opener → extract the WHOLE table as a JS-fallback segment.
    if (isTableOpener(lines, i)) {
      const end = tableEndIndex(lines, i);
      if (mdBuffer.length) {
        segments.push({ kind: 'md', text: mdBuffer.join('\n') });
        mdBuffer = [];
      }
      segments.push({ kind: 'table', source: lines.slice(i, end).join('\n') });
      i = end;
      continue;
    }
    mdBuffer.push(lines[i]);
    i++;
  }
  if (mdBuffer.length) segments.push({ kind: 'md', text: mdBuffer.join('\n') });
  return segments;
}

// ─── markdownStyle (legacy makeStyles() answer mapping) ──────────────────

/** HEADING_SCALE_ANSWER (MarkdownRenderer.tsx) — h1..h6 pt. */
const HEADING_SCALE_ANSWER = [27, 23, 21, 18, 16, 15];
const BLOCK_MARGIN = 14; // round-36 answer tightening (16→14)
const HEADING_TOP = 22;

/** Shiki dark-plus leaves (lib/highlight.ts parity) — codeBlock chrome is a
 *  documented leaf class in this repo (same hexes as the JS CodeBlock). */
const CODE_BLOCK_LEAVES = {
  bg: '#1e1e1e',
  border: '#2a2a2a',
  fg: '#d4d4d4',
  syntax: {
    keyword: '#c586c0',
    operator: '#d4d4d4',
    punctuation: '#d4d4d4',
    string: '#ce9178',
    number: '#b5cea8',
    constant: '#4fc1ff',
    comment: '#6a9955',
    function: '#dcdcaa',
    type: '#4ec9b0',
    variable: '#9cdcfe',
    property: '#9cdcfe',
    tag: '#569cd6',
    attribute: '#9cdcfe',
    embedded: '#d4d4d4',
  },
} as const;

// ─── Thought variant (MarkdownRenderer thought values → native map) ──────

const HEADING_SCALE_THOUGHT = [18, 17, 15, 14, 13, 12]; // MarkdownRenderer.tsx parity
const THOUGHT_TOP = 12; // :is(h1..h6) margin-block-start (thought)

function buildMarkdownStyle(c: ColorPalette, variant: 'answer' | 'thought'): MarkdownStyle {
  // [round 45] MARKDOWN FONT knob (lib/font-prefs.tsx): face per weight
  // tier, or null when the user kept the default (native md then uses the
  // system font — the pre-round-45 look). When a face is set it CARRIES the
  // weight, so the numeric fontWeight is neutralized ('normal') — the
  // public API's documented pattern (StrongStyle.fontWeight: "Set to
  // 'normal' to use the font face as-is without adding bold"). Code spans /
  // code blocks keep the mono face on purpose (VS Code parity).
  const mdRegular = markdownFontFace();
  const mdMedium = markdownFontFace('500');
  const mdSemibold = markdownFontFace('600');
  const mdBold = markdownFontFace('700');

  if (variant === 'thought') {
    // z.ai web thinking-chain step (thoughtblockidea.txt): blockquote
    // text-sm(14) leading-6(24) text-black/40 dark:text-white/40 → 40% ink.
    const muted = `${c.foreground}66`;
    const heading = (level: number) => ({
      fontSize: HEADING_SCALE_THOUGHT[level - 1],
      lineHeight: Math.round(HEADING_SCALE_THOUGHT[level - 1] * 1.3),
      ...(mdSemibold
        ? { fontFamily: mdSemibold, fontWeight: 'normal' as const }
        : { fontWeight: '600' as const }),
      color: muted,
      marginTop: level === 1 ? 0 : THOUGHT_TOP,
      marginBottom: 2,
    });
    return {
      paragraph: {
        fontSize: 14,
        lineHeight: 24,
        ...(mdRegular ? { fontFamily: mdRegular } : {}),
        color: muted,
        marginTop: 0,
        marginBottom: 2,
      },
      h1: heading(1),
      h2: heading(2),
      h3: heading(3),
      h4: heading(4),
      h5: heading(5),
      h6: heading(6),
      // Native blockquote = full-box border only → transparent borderless
      // (the chain rail already supplies the visual indent).
      blockquote: {
        fontSize: 14,
        lineHeight: 24,
        ...(mdRegular ? { fontFamily: mdRegular } : {}),
        color: muted,
        borderWidth: 0,
        padding: 0,
        marginBottom: 2,
      },
      list: {
        fontSize: 14,
        lineHeight: 24,
        ...(mdRegular ? { fontFamily: mdRegular } : {}),
        color: muted,
        bulletColor: muted,
        markerColor: muted,
        markerMinWidth: 18,
        marginLeft: 22, // thought ul padding-left 1.5em
        itemSpacing: 4,
      },
      code: {
        fontFamily: fonts.mono,
        fontSize: 12,
        color: c.elements.messagesInlineCodeText,
        backgroundColor: c.elements.messagesInlineCodeBackground,
        // User directive: "the inline code has border — remove it". The
        // enriched-markdown default paints inline code with a #F8D7DA
        // border — transparent kills it.
        borderColor: 'transparent',
      },
      // ==mark== — user: library default #FEF08A is too bright; the muted
      // token (translucent yellow on dark) keeps the mark readable.
      highlight: { backgroundColor: c.elements.messagesHighlightBackground },
      codeBlock: {
        fontSize: 12,
        color: CODE_BLOCK_LEAVES.fg,
        backgroundColor: CODE_BLOCK_LEAVES.bg,
        borderColor: CODE_BLOCK_LEAVES.border,
        borderWidth: 1,
        borderRadius: 8,
        padding: 10,
        marginBottom: 2,
        syntaxColors: { ...CODE_BLOCK_LEAVES.syntax },
      },
      link: {
        color: c.elements.messagesLinkColor,
        underline: false,
      },
      strong: {
        color: muted,
        ...(mdBold ? { fontFamily: mdBold, fontWeight: 'normal' as const } : {}),
      },
      table: {
        fontSize: 12,
        ...(mdRegular ? { fontFamily: mdRegular } : {}),
        color: muted,
        headerFontFamily: mdMedium ?? fonts.sans,
        headerBackgroundColor: c.elements.bgDepth2,
        headerTextColor: c.muted,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 8,
        cellPaddingHorizontal: 8,
        cellPaddingVertical: 5,
        marginBottom: 2,
      },
      taskList: {
        checkedColor: c.successSoft,
        checkmarkColor: c.success,
        borderColor: c.border,
        checkedTextColor: muted,
        checkedStrikethrough: false,
      },
      math: {
        fontSize: 14,
        color: muted,
        textAlign: 'center',
        marginTop: 4,
        marginBottom: 2,
        // User directive: block math had a near-white box (the enriched
        // default #F3F4F6 background) making the content unreadable on the
        // dark theme — transparent matches the web KaTeX rendering.
        backgroundColor: 'transparent',
      },
      inlineMath: { color: muted },
      thematicBreak: { color: c.border, height: 1, marginTop: 12, marginBottom: 12 },
    };
  }

  const heading = (level: number) => ({
    fontSize: HEADING_SCALE_ANSWER[level - 1],
    lineHeight: Math.round(HEADING_SCALE_ANSWER[level - 1] * 1.3),
    ...(mdSemibold
      ? { fontFamily: mdSemibold, fontWeight: 'normal' as const }
      : { fontWeight: '600' as const }),
    color:
      level === 5
        ? c.elements.textSecondary
        : level === 6
          ? c.elements.textTertiary
          : c.elements.textPrimary,
    marginTop: level === 1 ? 0 : HEADING_TOP,
    marginBottom: BLOCK_MARGIN,
  });

  return {
    paragraph: {
      fontSize: 18,
      lineHeight: 28,
      ...(mdRegular ? { fontFamily: mdRegular } : {}),
      color: c.elements.textPrimary,
      marginTop: 0,
      marginBottom: BLOCK_MARGIN,
    },
    h1: heading(1),
    h2: heading(2),
    h3: heading(3),
    h4: heading(4),
    h5: heading(5),
    h6: heading(6),
    // Native blockquote's borderWidth/borderColor ARE a LEFT BAR (docs:
    // "borderColor — Left border color", "borderWidth — Left border width"),
    // so the web prose look is directly expressible: 0.25rem bar + transparent
    // bg + weight 500 (the web also italicizes — no italic field natively).
    blockquote: {
      fontSize: 18,
      lineHeight: 28,
      ...(mdMedium ? { fontFamily: mdMedium, fontWeight: 'normal' as const } : { fontWeight: '500' as const }),
      color: c.elements.textPrimary,
      backgroundColor: 'transparent',
      borderColor: c.border,
      borderWidth: 4,
      gapWidth: 12,
      borderRadius: 0,
      padding: 0,
      marginBottom: BLOCK_MARGIN,
    },
    list: {
      fontSize: 18,
      lineHeight: 28,
      ...(mdRegular ? { fontFamily: mdRegular } : {}),
      color: c.elements.textPrimary,
      bulletColor: c.elements.textSecondary,
      markerColor: c.elements.textSecondary,
      markerMinWidth: 20,
      marginLeft: 29, // ul padding-left 1.6em answer
      itemSpacing: 3, // li + li margin-block-start (round-36)
    },
    code: {
      fontFamily: fonts.mono,
      fontSize: 14, // round-40 inline-code answer size
      color: c.elements.messagesInlineCodeText,
      backgroundColor: c.elements.messagesInlineCodeBackground,
      // User directive: "the inline code has border — remove it". The
      // enriched-markdown default paints inline code with a #F8D7DA
      // border — transparent kills it.
      borderColor: 'transparent',
    },
    codeBlock: {
      fontSize: 14,
      color: CODE_BLOCK_LEAVES.fg,
      backgroundColor: CODE_BLOCK_LEAVES.bg,
      borderColor: CODE_BLOCK_LEAVES.border,
      borderWidth: 1,
      borderRadius: 10,
      padding: 12,
      marginBottom: BLOCK_MARGIN,
      syntaxColors: { ...CODE_BLOCK_LEAVES.syntax },
    },
    link: {
      color: c.elements.messagesLinkColor,
      underline: false, // a { text-decoration: none }
    },
    strong: {
      color: c.elements.textPrimary, // fontWeight 'bold' — no 600 step
      ...(mdBold ? { fontFamily: mdBold, fontWeight: 'normal' as const } : {}),
    },
    // ==mark== — user: library default #FEF08A is too bright; the muted
    // token (pastel amber on light / translucent yellow on dark) keeps the
    // mark readable.
    highlight: { backgroundColor: c.elements.messagesHighlightBackground },
    table: {
      fontSize: 14, // td text-sm
      ...(mdRegular ? { fontFamily: mdRegular } : {}),
      color: c.foreground,
      headerFontFamily: mdMedium ?? fonts.sans,
      headerBackgroundColor: c.elements.bgDepth2,
      headerTextColor: c.muted, // th text-xs font-medium muted
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: 8,
      cellPaddingHorizontal: 10,
      cellPaddingVertical: 6,
      marginBottom: BLOCK_MARGIN,
    },
    taskList: {
      checkedColor: c.successSoft,
      checkmarkColor: c.success,
      borderColor: c.border,
      checkedTextColor: c.elements.textSecondary,
      checkedStrikethrough: false,
    },
    math: {
      fontSize: 16,
      color: c.elements.textPrimary,
      textAlign: 'center',
      marginTop: 6,
      marginBottom: BLOCK_MARGIN,
      // User directive: block math had a near-white box (the enriched
      // default #F3F4F6 background) making the content unreadable on the
      // dark theme — transparent matches the web KaTeX rendering.
      backgroundColor: 'transparent',
    },
    inlineMath: { color: c.elements.textPrimary },
    thematicBreak: { color: c.border, height: 1, marginTop: 22, marginBottom: 22 },
  };
}

/** md4c parser flags — the z.ai web renders these extended spans and the
 *  native parser supports all of them; every one defaulted OFF:
 *   - ==highlight==  (HighlightStyle — soft token, no marker yellow)
 *   - _underline_ / __underline__  (MD_FLAG_UNDERLINE turns underscore runs
 *                    into underline spans — asterisks keep bold/em, so
 *                    **bold** and *em* are unaffected; intraword underscores
 *                    like snake_case stay literal, same as CommonMark)
 *   - ^superscript^ / ~subscript~
 *  (latexMath stays at its default true — inline/block KaTeX already work.) */
const MD4C_FLAGS: Md4cFlags = {
  highlight: true,
  underline: true,
  superscript: true,
  subscript: true,
};

/** remend config for the streamdown worklet — singleTilde DISABLED (user:
 *  "subscript does not work"). remend's singleTilde handler escapes
 *  INTRAWORD single tildes (H~2~O → H\~2\~O) to protect comparison text
 *  like "a ~ b" — but with md4c subscript ON, intraword tildes are exactly
 *  how subscripts are written, so the escaping destroyed them. Disabled:
 *  the parser itself only pairs tildes that form valid ~sub~ spans.
 *  Module-level const: a fresh inline object would re-run the worklet job
 *  every render (useStreamdownMarkdown gates on its JSON key). */
const REMEND_CONFIG = { singleTilde: false };

function NativeMarkdownImpl({
  content,
  streaming,
  variant = 'answer',
}: {
  content: string;
  streaming?: boolean;
  variant?: 'answer' | 'thought';
}) {
  const colorScheme = useColorScheme();
  const scheme = resolveScheme(colorScheme);
  const c = theme(scheme);

  const mdStyle = useMemo(() => buildMarkdownStyle(c, variant), [c, variant]);
  const segments = useMemo(() => splitRichFences(content), [content]);

  const handleLinkPress = useCallback(({ url }: { url: string }) => {
    Linking.openURL(url).catch(() => {
      /* no app for the scheme — same silent swallow as the legacy openLink */
    });
  }, []);

  return (
    <View>
      {segments.map((seg, i) => {
        if (seg.kind === 'rich') {
          return (
            <RichContentWebView
              key={`rich-${i}`}
              kind={seg.rich}
              source={seg.source}
              isDark={scheme === 'dark'}
              textColor={c.elements.textPrimary}
              mutedColor={c.muted}
            />
          );
        }
        if (seg.kind === 'table') {
          // JS-fallback table (HeroUI replica) — the native table renderer
          // is bypassed entirely (user directive). parseBlocks on the table
          // source yields exactly one table block (the opener predicate
          // guarantees the delimiter row; a degenerate parse renders null).
          // Cached: a closed table's source never changes, so the parse AND
          // the block identity are stable across flushes → MemoTableView
          // skips the whole subtree.
          const table = parseTableBlockCached(seg.source);
          if (!table) return null;
          return <MemoTableView key={`table-${i}`} block={table} variant={variant === 'thought' ? 'thought' : 'answer'} />;
        }
        // [WAVE71] selectable REMOVED — native selection in the inverted
        // list is the long-press scroll-jump bug source; long-press the
        // bubble to open the SelectTextSheet instead.
        return (
          <MemoStreamdownText
            key={`md-${i}`}
            markdown={padInlineCodeCached(seg.text)}
            flavor="github"
            streamingAnimation={streaming ?? false}
            markdownStyle={mdStyle}
            md4cFlags={MD4C_FLAGS}
            remendConfig={REMEND_CONFIG}
            onLinkPress={handleLinkPress}
          />
        );
      })}
    </View>
  );
}

export const NativeMarkdown = memo(
  NativeMarkdownImpl,
  (a, b) =>
    // content grows per flush; everything else stays referentially stable —
    // completed rows never re-render (same contract as MarkdownRenderer).
    a.content === b.content && a.streaming === b.streaming && a.variant === b.variant,
);
