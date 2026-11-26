/**
 * MarkdownRenderer — React Native port of Amplify's chat markdown stack.
 *
 * [FORM] Structure mirror (PORT CHARTER §1):
 *   Amplify Markdown.tsx (react-markdown)  → MarkdownRenderer.tsx (this file)
 *   Amplify Markdown.module.scss           → makeStyles() below — every value
 *     is the scss value (17px base, 16px block spacing, 650-weight headings
 *     with 22/16 top margins, 5px inline-code radius, 3px-left blockquotes,
 *     1px/zebra tables, …). Reasoning variant = ReasoningMarkdown.module.scss
 *     (16px muted base, 10px spacing, h1/h2 bottom rules, 4px quote bar).
 *   Amplify CodeBlock.tsx                  → ./CodeBlock.tsx (Shiki dark-plus)
 *
 * Markdown surface (review-4c Part 2 checklist): GFM tables + task lists +
 * strikethrough, headings, lists (nested by indent), blockquotes (recursive),
 * fenced code with language tag, hr, images (block-level), links/autolinks
 * (http/https only), inline code, bold/italic. Still descoped: raw HTML
 * (md4c-style escape = render as text), file FilePill inline code, footnote
 * supers, kbd. Task 29-b adds KaTeX math, Mermaid and Chart.js blocks via
 * ./RichContentWebView (auto-height transparent WebView per rich block).
 *
 * Streaming: while `streaming`, content passes through remend (Vercel's
 * fence-context-aware repair lib — the same one the web Streamdown uses;
 * installed at exactly the version streamdown pins) so unclosed `**`,
 * `[text](`, `` ` `` never flash raw syntax. Static/histories render raw.
 *
 * Memoization contract: React.memo on (content, streaming, variant) —
 * content grows per flush, everything else stays referentially stable, so
 * completed rows never re-render. Block keys are parse indexes (stable for
 * append-only stream growth), so code blocks keep their highlight state.
 */
import React, { memo, useMemo, useRef } from 'react';
import {
  Image,
  Linking,
  Platform,
  Text,
  View,
  useColorScheme,
  type ImageStyle,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import remend from 'remend';

import { theme, resolveScheme, fonts, type ColorPalette } from '@/constants/tokens';
import { markdownFontFace } from '@/lib/font-prefs';

import { CodeBlock } from './CodeBlock';
import { MarkdownTable } from './MarkdownTable';
import { RichContentWebView } from './RichContentWebView';
import { parseStreamingIncremental, type IncrementalParseState } from './incremental';
import { closeDisplayMath, parseBlocks, type Block, type Span, type ListItem, type TableAlign } from './parser';

// ─── Parse memoization (module-level, bounded) ───────────────────────────
// FlatList windowing unmounts rows on scroll and re-parses them on remount
// (useMemo does not survive unmount). The cache stores the FULL pipeline
// result per content string — {repaired, blocks} — so a cache hit also
// skips the streaming remend pass. Streaming strings are cached too (Task
// 32: "are you sparing ram? I dont think we will be consuming much ram
// anyway"): each flush adds an entry, the LRU bound trims it, and the
// payoff is that closing/reopening a thought panel mid-stream re-parses
// NOTHING (the collapsed-open-again cycle used to cost seconds).

interface ParsedEntry {
  repaired: string;
  blocks: Block[];
}

const parseCache = new Map<string, ParsedEntry>();
const PARSE_CACHE_MAX = 800;

function runPipeline(content: string, streaming: boolean): ParsedEntry {
  let repaired = content;
  if (streaming && content) {
    try {
      repaired = closeDisplayMath(remend(content, { linkMode: 'text-only' }));
    } catch {
      repaired = content;
    }
  }
  return { repaired, blocks: parseBlocks(repaired) };
}

function parsePipelineCached(content: string, streaming: boolean): ParsedEntry {
  const hit = parseCache.get(content);
  if (hit) {
    parseCache.delete(content);
    parseCache.set(content, hit); // refresh recency
    return hit;
  }
  const parsed = runPipeline(content, streaming);
  parseCache.set(content, parsed);
  if (parseCache.size > PARSE_CACHE_MAX) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  return parsed;
}

/**
 * Background pre-parse for COLLAPSED streaming thought panels (Task 32:
 * "when I open a thought block I need to wait 2-3 seconds — make it like
 * flash"). While the panel is closed its content is not rendered (zero
 * render cost), but each flush runs remend+parse HERE, after interactions
 * settle — so the moment the user taps, the parse cache already holds the
 * current content and the open mounts parsed blocks instantly.
 */
export function prewarmMarkdownPipeline(content: string, streaming: boolean): void {
  if (!content || parseCache.has(content)) return;
  parsePipelineCached(content, streaming);
}

export type MarkdownVariant = 'answer' | 'reasoning' | 'thought';

export interface MarkdownRendererProps {
  content: string;
  streaming?: boolean;
  variant?: MarkdownVariant;
}

// ─── Links (Amplify `a` handler: target=_blank; mobile: http/https only) ──

function openLink(href: string) {
  if (/^https?:\/\//i.test(href)) {
    Linking.openURL(href).catch(() => {
      // No handler for the scheme — non-fatal.
    });
  }
}

// ─── Inline span renderer ────────────────────────────────────────────────

interface InlineCtx {
  /** The resolved theme palette (theme(scheme)) — colors read via c.elements.*. */
  tokens: ColorPalette;
  variant: MarkdownVariant;
  inlineCode: TextStyle;
  /** Android paragraph-flow pill pieces (rounded inline code — see below). */
  pillWrap: ViewStyle;
  pillText: TextStyle;
  paraFlow: ViewStyle;
  /** [round 45] markdown-font faces for this render (null = default). */
  mdRegular: string | null;
  mdSemibold: string | null;
  selectable: boolean;
  isDark: boolean;
}

function renderSpans(spans: Span[], ctx: InlineCtx, keyPrefix: string): React.ReactNode[] {
  return spans.map((span, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (span.type) {
      case 'text':
        return <Text key={key}>{span.text}</Text>;
      case 'strong':
        // strong { font-weight: 650; color: textPrimary } — RN has no 650
        // [round 45] markdown-font knob: the semibold FACE carries the
        // weight (numeric 600 would double-match on iOS custom families).
        return (
          <Text
            key={key}
            style={{
              ...(ctx.mdSemibold
                ? { fontFamily: ctx.mdSemibold, fontWeight: 'normal' as const }
                : { fontWeight: '600' as const }),
              color: ctx.tokens.elements.textPrimary,
            }}
          >
            {renderSpans(span.children, ctx, key)}
          </Text>
        );
      case 'em':
        return (
          <Text key={key} style={{ fontStyle: 'italic' }}>
            {renderSpans(span.children, ctx, key)}
          </Text>
        );
      case 'del':
        return (
          <Text key={key} style={{ textDecorationLine: 'line-through' }}>
            {renderSpans(span.children, ctx, key)}
          </Text>
        );
      case 'codespan':
        // :not(pre) > code — muted pill, $code-font-size 13px (answer) / 16px (reasoning)
        // Android: nested-<Text> padding AND borderRadius are both ignored
        // by the platform span renderer (verified in RN 0.86 source —
        // TextLayoutManager paints fragment backgrounds with the STOCK
        // square BackgroundColorSpan; no radius span exists). The paragraph
        // flow renderer below gives Android a REAL rounded pill View; this
        // nested path only survives in contexts a View cannot join (headings,
        // table cells, spans nested in emphasis) — padding there is
        // synthesized with ONE non-breaking space per side (user: "reduce
        // the padding a bit"). iOS keeps real padding + radius.
        return (
          <Text key={key} style={ctx.inlineCode}>
            {Platform.OS === 'android' ? `\u00A0${span.text}\u00A0` : span.text}
          </Text>
        );
      case 'math':
        // Text-mode fallback for contexts that cannot host a WebView (table
        // cells, math nested inside emphasis/links): raw LaTeX in italic.
        // Blocks that CONTAIN math carry `raw` and go through the KaTeX
        // WebView instead — this branch only covers the leftovers.
        return (
          <Text key={key} style={{ fontStyle: 'italic' }}>
            {span.text}
          </Text>
        );
      case 'link':
        // a { color: --messages-linkColor; text-decoration: none }
        return (
          <Text key={key} style={{ color: ctx.tokens.elements.messagesLinkColor }} onPress={() => openLink(span.href)}>
            {renderSpans(span.children, ctx, key)}
          </Text>
        );
      default:
        return null;
    }
  });
}

// ─── Style factories (values from Markdown.module.scss / ReasoningMarkdown.module.scss)

// 2026-09-23 (user: "reduce the font size of the response content") supersedes
// the round-40 bump: answer base back 18→16, reasoning 17→16, everything that
// derived from the base rescaled with it.
const HEADING_SCALE_ANSWER = [24, 21, 19, 16, 15, 14]; // was [27,23,21,18,16,15] @ 18px base
const HEADING_SCALE_REASONING = [22, 20, 18, 16, 15, 14]; // was [23,21,19,17,15,14] @ 17px base
const HEADING_SCALE_THOUGHT = [18, 17, 15, 14, 13, 12]; // z.ai thought block — smaller, muted

function makeStyles(c: ColorPalette, variant: MarkdownVariant) {
  // [round 45] markdown-font knob (lib/font-prefs.tsx): prose faces for the
  // JS fallback pipeline. Face names carry the weight — numeric
  // fontWeight is neutralized so iOS does not double-match custom families.
  const mdRegular = markdownFontFace();
  const mdSemibold = markdownFontFace('600');
  const isAnswer = variant === 'answer';
  // 'thought' = z.ai web thinking-chain step content (thoughtblockidea.txt):
  // blockquote text-sm(14px) leading-6(24px) text-black/40 dark:text-white/40.
  const isThought = variant === 'thought';
  // Round-40 bumped these UP (user: "make the fonts a bit bigger");
  // 2026-09-23 the same surface was reduced back DOWN (user: "reduce the font
  // size of the response content") — answer 18→16, reasoning 17→16, thought
  // stays 14 (web-parity muted chain step).
  const baseFontSize = isAnswer ? 16 : isThought ? 14 : 16;
  const lineHeight = isAnswer ? 26 : isThought ? 24 : 25; // 1.625 / leading-6 / 1.5625
  // Round-36 user directive ("reduce vertical line space") supersedes the
  // Amplify pixel-perfect values: web parity is .markdown-prose .thinking-block
  // :where(p) margin-block 0 (thought 12→2, reasoning 10→4; 2/4 avoid visual
  // paragraph fusion in RN) and a modest answer tightening 16→14.
  const blockMargin = isAnswer ? 14 : isThought ? 2 : 4; // > *:not(:last-child) margin-block-end
  const headingScale = isAnswer ? HEADING_SCALE_ANSWER : isThought ? HEADING_SCALE_THOUGHT : HEADING_SCALE_REASONING;
  const headingTop = isAnswer ? 22 : isThought ? 12 : 16; // :is(h1..h6) margin-block-start
  const codeFontSize = isAnswer ? 13 : isThought ? 12 : 14; // inline-code pill size (scaled from the 16px base)
  const listIndent = isAnswer ? 26 : isThought ? 22 : 24; // ul padding-left 1.6em / 1.5em
  // Round-36 "reduce vertical line space" supersedes for answer (web li
  // margin-block 0): 6→3; non-answer variants keep 4.
  const liGap = isAnswer ? 3 : 4; // li + li margin-block-start

  const base: TextStyle = {
    fontSize: baseFontSize,
    lineHeight,
    ...(mdRegular ? { fontFamily: mdRegular } : {}),
    color: isAnswer ? c.elements.textPrimary : isThought ? `${c.foreground}66` : c.elements.textSecondary,
  };

  const inlineCode: TextStyle = {
    fontFamily: fonts.mono,
    fontSize: codeFontSize,
    backgroundColor: c.elements.messagesInlineCodeBackground,
    color: c.elements.messagesInlineCodeText,
    // border-radius 5px (answer) / 6px (reasoning); padding trimmed 6→4 per
    // user report ("reduce the padding a bit"). On Android this nested style
    // only renders where the flow-pill cannot (see codespan case above).
    borderRadius: isAnswer ? 5 : 6,
    paddingVertical: isAnswer ? 2 : 3,
    paddingHorizontal: 4,
  };

  // Android paragraph flow — real rounded inline-code pills. A paragraph
  // containing codespans renders as a flexWrap row: text segments as Texts,
  // each code span as a bordered-radius View pill (Views CAN round; nested
  // Text spans cannot on Android). iOS never uses this (nested Text already
  // rounds) — built unconditionally, mounted per-platform.
  const pillWrap: ViewStyle = {
    backgroundColor: c.elements.messagesInlineCodeBackground,
    borderRadius: isAnswer ? 5 : 6,
    paddingHorizontal: 4,
    paddingVertical: 1,
    justifyContent: 'center',
    // Round 40 (user: "`text` doesn't break — it's a solid block"): a long
    // inline-code pill used to stay one unbreakable line (flex items don't
    // shrink without flexShrink). Shrinking lets the pill wrap onto the
    // next line and its TEXT wrap INSIDE the pill — short pills are
    // unaffected (they never hit the shrink path).
    flexShrink: 1,
    maxWidth: '100%',
  };
  const pillText: TextStyle = {
    fontFamily: fonts.mono,
    fontSize: codeFontSize,
    color: c.elements.messagesInlineCodeText,
    // Keep the pill's inner line rhythm equal to the code line-height so a
    // wrapped pill row matches the paragraph rhythm.
    lineHeight: codeFontSize + 5,
  };
  const paraFlow: ViewStyle = {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    // Task 32 (user: "inline `text` multi-row they overlap — add gap a bit
    // so that the separation is visible"): a pill is taller than one text
    // line; without an inter-row gap the wrapped rows visually fuse.
    rowGap: 3,
  };

  const heading = (level: number, isFirst: boolean): TextStyle => ({
    ...base,
    fontSize: headingScale[level - 1],
    lineHeight: Math.round(headingScale[level - 1] * 1.3), // heading line-height 1.3
    ...(mdSemibold
      ? { fontFamily: mdSemibold, fontWeight: 'normal' as const }
      : { fontWeight: '600' as const }), // font-weight: 650 (closest RN step)
    color: isThought ? `${c.foreground}66` : c.elements.textPrimary,
    marginTop: isFirst ? 0 : headingTop,
    marginBottom: blockMargin,
    ...(variant === 'answer' && level === 5 ? { color: c.elements.textSecondary } : {}),
    ...(variant === 'answer' && level === 6
      ? { color: c.elements.textTertiary, textTransform: 'uppercase' as const, letterSpacing: 0.6 }
      : {}),
    ...(variant === 'reasoning' && (level === 1 || level === 2)
      ? { borderBottomWidth: 1, borderBottomColor: c.border, paddingBottom: 5 } // h1/h2 border-bottom 0.3em
      : {}),
    ...(variant === 'reasoning' && level === 6 ? { color: c.muted } : {}),
  });

  return {
    base,
    inlineCode,
    pillWrap,
    pillText,
    paraFlow,
    blockMargin,
    heading,
    liGap,
    listIndent,
    // [round 45] faces for InlineCtx (strong spans pick these up).
    mdRegular,
    mdSemibold,
    paragraph: { ...base, marginBottom: blockMargin } as TextStyle,
    quote: {
      // blockquote: padding 2px 1em; textSecondary; 3px left border; bg depth-2;
      // radius 0 6px 6px 0 (answer) — reasoning: 0.25em bar, textTertiary, no bg
      paddingVertical: isAnswer ? 2 : 0,
      paddingHorizontal: 16,
      backgroundColor: isAnswer ? c.elements.bgDepth2 : undefined,
      borderLeftWidth: isAnswer ? 3 : 4,
      borderLeftColor: c.border,
      borderTopRightRadius: isAnswer ? 6 : 0,
      borderBottomRightRadius: isAnswer ? 6 : 0,
      marginBottom: blockMargin,
    } as ViewStyle,
    quoteText: {
      ...base,
      color: isAnswer ? c.elements.textSecondary : c.elements.textTertiary,
    } as TextStyle,
    liRow: {
      flexDirection: 'row',
    } as ViewStyle,
    liMarker: {
      ...base,
      width: 20,
      color: c.elements.textSecondary,
    } as TextStyle,
    liContent: {
      ...base,
      flex: 1,
    } as TextStyle,
    // Android flow wrapper for list items with inline-code pills
    liFlow: {
      flex: 1,
    } as ViewStyle,
    liMathWrap: {
      flex: 1,
    } as ViewStyle,
    tableWrap: { marginBottom: blockMargin } as ViewStyle,
    // HeroUI v3 table type scale (diy-table.css): th = text-xs 12/16
    // font-medium muted; td = text-sm 14/20 normal foreground.
    // Absolute sizes (variant-independent) — the HeroUI look is constant.
    thText: {
      fontSize: 12,
      lineHeight: 16,
      fontWeight: '500',
      color: c.muted,
    } as TextStyle,
    tdText: {
      fontSize: 14,
      lineHeight: 20,
      color: c.foreground,
    } as TextStyle,
    image: {
      width: '100%',
      height: 200,
      borderRadius: 8, // img { border-radius: 8px }
      backgroundColor: c.elements.bgDepth2,
      marginBottom: blockMargin,
    } as ImageStyle,
    hr: {
      height: isAnswer ? 1 : 4, // hr 1px / 0.25em
      backgroundColor: c.border,
      marginVertical: isAnswer ? 22 : 24,
    } as ViewStyle,
    taskIcon: {
      width: 22,
      color: c.elements.textSecondary,
    } as ViewStyle,
  };
}

type Styles = ReturnType<typeof makeStyles>;

/** Flow-paragraph text item: shrinks to the remaining line space and wraps
 *  internally (inline behavior) — pills never shrink. Module-level constant
 *  so the flow renderer stays usable from any context. */
const FLOW_TEXT_STYLE: TextStyle = { flexShrink: 1 };

// ─── Android paragraph flow (rounded inline-code pills) ─────────────────

function spansContainCode(spans: Span[]): boolean {
  for (const span of spans) {
    if (span.type === 'codespan') return true;
    if ('children' in span && spansContainCode(span.children)) return true;
  }
  return false;
}

/**
 * Paragraph/list-item renderer for content that contains inline code on
 * Android: a flexWrap row where each codespan becomes a REAL View pill
 * (borderRadius + background render perfectly on Views; nested-Text spans
 * paint square stock BackgroundColorSpans).
 *
 * Task 32: ADJACENT NON-CODE SPANS ARE MERGED into one Text item. The old
 * per-span split made every inline node a separate flex item, and flexWrap
 * wraps at ITEM boundaries — "**Major Discovery** : …" pushed the whole
 * " : …" item to the next line (user: "the : is in the next line instead of
 * text continuing from the Major discovery part"). One merged Text wraps at
 * word boundaries exactly like inline flow; only codespans stay standalone
 * pill items. Text items carry flexShrink:1 so they wrap internally within
 * the remaining line space (inline behavior) while pills never shrink.
 */
function renderFlowParagraph(
  spans: Span[],
  ctx: InlineCtx,
  textStyle: TextStyle,
  keyPrefix: string,
): React.ReactNode {
  const items: React.ReactNode[] = [];
  let run: Span[] = [];
  let runStart = -1;
  const flushRun = () => {
    if (run.length === 0) return;
    const key = `${keyPrefix}-f-${runStart}`;
    items.push(
      <Text key={key} style={[textStyle, FLOW_TEXT_STYLE]} selectable={ctx.selectable}>
        {renderSpans(run, ctx, key)}
      </Text>,
    );
    run = [];
    runStart = -1;
  };
  spans.forEach((span, i) => {
    if (span.type === 'codespan') {
      flushRun();
      if (!span.text) return;
      items.push(
        <View key={`${keyPrefix}-f-${i}`} style={ctx.pillWrap}>
          <Text style={ctx.pillText} selectable={ctx.selectable}>
            {span.text}
          </Text>
        </View>,
      );
      return;
    }
    if (span.type === 'text' && !span.text) return;
    if (runStart === -1) runStart = i;
    run.push(span);
  });
  flushRun();
  if (items.length === 0) return null;
  return <View style={ctx.paraFlow}>{items}</View>;
}

// ─── Block renderer ──────────────────────────────────────────────────────

function renderListItem(
  item: ListItem,
  index: number,
  ordered: boolean,
  start: number,
  s: Styles,
  ctx: InlineCtx,
  keyPrefix: string,
): React.ReactNode {
  const indent = Math.max(0, s.listIndent * item.level - (item.task !== null ? 20 : 0));
  const marker = item.task !== null ? null : ordered ? `${start + index}.` : '•';
  return (
    <View key={`${keyPrefix}-li-${index}`} style={[s.liRow, { paddingLeft: indent, marginBottom: index > 0 ? s.liGap : 0 }]}>
      {item.task !== null ? (
        <View style={s.taskIcon}>
          <MaterialCommunityIcons
            name={item.task ? 'checkbox-marked' : 'checkbox-blank-outline'}
            size={17}
            color={ctx.tokens.elements.textSecondary}
          />
        </View>
      ) : (
        <Text style={s.liMarker}>{marker}</Text>
      )}
      {item.raw ? (
        // List item with inline math: the marker stays RN, only the content
        // swaps to the math-inline WebView (WebView cannot nest inside Text).
        <View style={s.liMathWrap}>
          <RichContentWebView
            kind="math-inline"
            source={item.raw}
            isDark={ctx.isDark}
            textColor={ctx.tokens.elements.textPrimary}
            mutedColor={ctx.tokens.elements.textSecondary}
            fontSize={typeof s.base.fontSize === 'number' ? s.base.fontSize : undefined}
          />
        </View>
      ) : Platform.OS === 'android' && spansContainCode(item.spans) ? (
        // Android: rounded inline-code pills via the flow renderer (a View
        // pill cannot nest inside Text — the item becomes a wrapping row).
        <View style={s.liFlow}>
          {renderFlowParagraph(item.spans, ctx, s.base, `${keyPrefix}-li-${index}`)}
        </View>
      ) : (
        <Text style={s.liContent} selectable={ctx.selectable}>
          {renderSpans(item.spans, ctx, `${keyPrefix}-li-${index}`)}
        </Text>
      )}
    </View>
  );
}

/** Visible character length of a span run — drives table column weights. */
function spansLength(spans: Span[]): number {
  let n = 0;
  for (const span of spans) {
    if ('children' in span) n += spansLength(span.children);
    else if (typeof span.text === 'string') n += span.text.length;
  }
  return n;
}

/** Longest unbreakable word length of a span run — the table column
 *  min-content floor (HTML table-auto never breaks a word to shrink a
 *  column below its longest word). Codespan characters are weighted 1.2×:
 *  the mono face advances ≈0.6em (8.4px @14px) vs the 7.4px/char
 *  proportional estimate — an unweighted floor lets long code tokens
 *  (`/api/agent/chats/{id}/long-term-tasks`) overflow their column. */
function spansLongestWord(spans: Span[]): number {
  let max = 0;
  for (const span of spans) {
    if ('children' in span) {
      max = Math.max(max, spansLongestWord(span.children));
    } else if (typeof span.text === 'string') {
      const weight = span.type === 'codespan' ? 1.2 : 1;
      for (const word of span.text.split(/\s+/)) {
        if (!word) continue;
        const weighted = word.length * weight;
        if (weighted > max) max = weighted;
      }
    }
  }
  return max;
}

function renderTable(block: Extract<Block, { type: 'table' }>, s: Styles, ctx: InlineCtx, key: string): React.ReactNode {
  const textAlign = (align: TableAlign): TextStyle | null => {
    if (align === 'center') return { textAlign: 'center' };
    if (align === 'right') return { textAlign: 'right' };
    return null;
  };
  // Android cells with inline code render through the flow pill renderer
  // (Task 32: uniform rounded pills in every context a View can join).
  // th cells are whitespace-nowrap (v3 .table__column) → numberOfLines 1.
  const cellNode = (cell: Span[], style: TextStyle, keyBase: string, align: TableAlign, nowrap = false) => {
    const alignStyle = textAlign(align);
    if (Platform.OS === 'android' && spansContainCode(cell)) {
      // Flex-row pills carry no textAlign — pass the cell style only.
      return renderFlowParagraph(cell, ctx, style, keyBase);
    }
    return (
      <Text style={alignStyle ? [style, alignStyle] : style} numberOfLines={nowrap ? 1 : undefined} selectable={ctx.selectable}>
        {renderSpans(cell, ctx, keyBase)}
      </Text>
    );
  };
  // HTML table-auto approximation: each column's natural width comes from
  // its longest cell's character count and its FLOOR from the longest word
  // (MarkdownTable water-fills both against the measured card width).
  const colWeights = Array.from({ length: block.header.length }, (_, ci) => {
    let max = spansLength(block.header[ci] ?? []);
    for (const row of block.rows) max = Math.max(max, spansLength(row[ci] ?? []));
    return max;
  });
  const colWordWeights = Array.from({ length: block.header.length }, (_, ci) => {
    let max = spansLongestWord(block.header[ci] ?? []);
    for (const row of block.rows) max = Math.max(max, spansLongestWord(row[ci] ?? []));
    return max;
  });
  return (
    <View key={key} style={s.tableWrap}>
      <MarkdownTable
        colWeights={colWeights}
        colWordWeights={colWordWeights}
        headerCells={block.header.map((cell, ci) => (
          <React.Fragment key={ci}>{cellNode(cell, s.thText, `${key}-h-${ci}`, block.aligns[ci] ?? 'left', true)}</React.Fragment>
        ))}
        rows={block.rows.map((row, ri) =>
          row.map((cell, ci) => (
            <React.Fragment key={ci}>{cellNode(cell, s.tdText, `${key}-r${ri}-${ci}`, block.aligns[ci] ?? 'left')}</React.Fragment>
          )),
        )}
      />
    </View>
  );
}

function renderQuote(
  block: Extract<Block, { type: 'blockquote' }>,
  s: Styles,
  ctx: InlineCtx,
  key: string,
): React.ReactNode {
  return (
    <View key={key} style={s.quote}>
      {block.blocks.map((inner, i) => {
        const last = i === block.blocks.length - 1;
        switch (inner.type) {
          case 'math-display':
            return (
              <View key={i} style={!last ? { marginBottom: s.blockMargin } : undefined}>
                <RichContentWebView
                  kind="math"
                  source={inner.raw}
                  isDark={ctx.isDark}
                  textColor={ctx.tokens.elements.textPrimary}
                  mutedColor={ctx.tokens.elements.textSecondary}
                />
              </View>
            );
          case 'paragraph': {
            if (inner.raw) {
              return (
                <View key={i} style={!last ? { marginBottom: s.blockMargin } : undefined}>
                  <RichContentWebView
                    kind="math-inline"
                    source={inner.raw}
                    isDark={ctx.isDark}
                    textColor={ctx.tokens.elements.textPrimary}
                    mutedColor={ctx.tokens.elements.textSecondary}
                    fontSize={typeof s.base.fontSize === 'number' ? s.base.fontSize : undefined}
                  />
                </View>
              );
            }
            return (
              <View key={i} style={!last ? { marginBottom: s.blockMargin } : undefined}>
                {Platform.OS === 'android' && spansContainCode(inner.spans)
                  ? renderFlowParagraph(inner.spans, ctx, s.quoteText, `${key}-q${i}`)
                  : (
                    <Text key={i} style={[s.quoteText, !last && { marginBottom: s.blockMargin }]} selectable={ctx.selectable}>
                      {renderSpans(inner.spans, ctx, `${key}-q${i}`)}
                    </Text>
                  )}
              </View>
            );
          }
          case 'heading': {
            if (inner.raw) {
              const quoteHeading = s.heading(inner.level, i === 0);
              return (
                <View key={i} style={!last ? { marginBottom: s.blockMargin } : undefined}>
                  <RichContentWebView
                    kind="math-inline"
                    source={inner.raw}
                    isDark={ctx.isDark}
                    textColor={ctx.tokens.elements.textPrimary}
                    mutedColor={ctx.tokens.elements.textSecondary}
                    fontSize={typeof quoteHeading.fontSize === 'number' ? quoteHeading.fontSize : undefined}
                  />
                </View>
              );
            }
            return (
              <Text key={i} style={[s.heading(inner.level, i === 0), !last && { marginBottom: s.blockMargin }]} selectable={ctx.selectable}>
                {renderSpans(inner.spans, ctx, `${key}-q${i}`)}
              </Text>
            );
          }
          case 'list':
            return (
              <View key={i} style={!last ? { marginBottom: s.blockMargin } : undefined}>
                {inner.items.map((item, j) => renderListItem(item, j, inner.ordered, inner.start, s, ctx, `${key}-q${i}`))}
              </View>
            );
          case 'code':
            return (
              <View key={i} style={!last ? { marginBottom: s.blockMargin } : undefined}>
                <CodeBlock code={inner.code} lang={inner.lang} closed={inner.closed} />
              </View>
            );
          default:
            return null;
        }
      })}
    </View>
  );
}

function MarkdownRendererImpl({ content, streaming = false, variant = 'answer' }: MarkdownRendererProps) {
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const c = theme(scheme);
  const isDark = scheme === 'dark';
  const s = useMemo(() => makeStyles(c, variant), [c, variant]);

  // ─── [WAVE67-CPU] Frozen-prefix incremental streaming parse ────────────
  // While streaming, the content grows append-only: everything before the
  // last safe blank-line boundary is FROZEN (parsed once, Block identity
  // kept), and each flush repairs + parses ONLY the tail block — per-flush
  // cost O(new tokens) instead of O(whole message). The equivalence proof
  // against the full-string pipeline (remend identity/escape-only guard +
  // scanner state + list-absorption guard + KATEX_SEED) is documented in
  // ./incremental.ts and verified by the adversarial equivalence suite run
  // on the Windows port (same state machine, ported 1:1).
  // Static content and the stream-settle render keep the exact legacy path
  // (full pipeline + cache) — the settle pass guarantees the final render
  // is bit-identical to a cold parse. Mutating the ref inside useMemo is
  // safe: the advance is a pure deterministic function of (state, content)
  // and a same-content re-run returns the cached result.
  const incRef = useRef<IncrementalParseState | null>(null);
  const blocks = useMemo<Block[]>(() => {
    if (!streaming || !content) {
      incRef.current = null;
      return parsePipelineCached(content, streaming).blocks;
    }
    const r = parseStreamingIncremental(incRef.current, content);
    incRef.current = r.state;
    return r.blocks;
  }, [content, streaming]);

  const ctx: InlineCtx = useMemo(
    () => ({
      tokens: c,
      variant,
      inlineCode: s.inlineCode,
      pillWrap: s.pillWrap,
      pillText: s.pillText,
      paraFlow: s.paraFlow,
      mdRegular: s.mdRegular,
      mdSemibold: s.mdSemibold,
      // [WAVE71] selectable is ALWAYS false in the chat list: native text
      // selection inside the inverted FlatList is the RN scroll-jump bug
      // (Android's selection auto-scroll uses non-flipped coordinates — every
      // long-press "shot the chat way up"). Selection lives in the
      // SelectTextSheet now (long-press any bubble).
      selectable: false,
      isDark,
    }),
    [c, variant, s.inlineCode, s.pillWrap, s.pillText, s.paraFlow, s.mdRegular, s.mdSemibold, isDark],
  );

  if (!content) return null;

  return (
    <View>
      {blocks.map((block, i) => (
        <BlockView
          key={i}
          block={block}
          index={i}
          isFirst={i === 0}
          isLast={i === blocks.length - 1}
          s={s}
          ctx={ctx}
          tokens={c}
          isDark={isDark}
          streaming={streaming}
        />
      ))}
    </View>
  );
}

// ─── Per-block memoization (Task 32, Amplify architecture) ───────────────
// Amplify memoizes every segment boundary so a growing stream only ever
// re-renders the LAST segment (AssistantMessage.tsx: "intermediate chain
// segments get isStreaming=false... their memo bail-out holds"). The same
// applies per markdown block: while tokens stream, every flush re-parses
// and re-creates the block array, but all blocks except the growing tail
// are value-equal — blockEq() proves it cheaply (type + field + string
// equality) and the memo bails BEFORE creating any elements. This is the
// anti-jank core: 200-block thought panels render one block per flush.
// `s`/`ctx`/`tokens` are useMemo-stable identities in the parent, so they
// gate the bail-out for free (theme/variant flips re-render everything).

function spansEq(a: Span[], b: Span[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as unknown as Record<string, unknown>;
    const y = b[i] as unknown as Record<string, unknown>;
    if (x.type !== y.type) return false;
    if (x.text !== y.text) return false;
    if (x.href !== y.href) return false;
    const xc = x.children as Span[] | undefined;
    const yc = y.children as Span[] | undefined;
    if (!!xc !== !!yc) return false;
    if (xc && yc && !spansEq(xc, yc)) return false;
  }
  return true;
}

/** Cell-matrix equality (table header/rows are Span cell arrays). */
function spanCellsEq(a: Span[][], b: Span[][]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!spansEq(a[i], b[i])) return false;
  return true;
}

function listItemsEq(a: ListItem[], b: ListItem[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].level !== b[i].level || a[i].task !== b[i].task || a[i].raw !== b[i].raw) return false;
    if (!spansEq(a[i].spans, b[i].spans)) return false;
  }
  return true;
}

function blocksEq(a: Block[], b: Block[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!blockEq(a[i], b[i])) return false;
  return true;
}

function blockEq(a: Block, b: Block): boolean {
  if (a.type !== b.type) return false;
  // [WAVE66-CPU] SOURCE-SIGNATURE FAST PATH (Windows parity): parseBlocks
  // stamps every structural block with `sig` (its exact source lines). The
  // parse is deterministic in the source, so same type + same sig means
  // identical spans/items/cells — the deep walk below is skipped for every
  // stable-prefix block on each streaming flush.
  const aSig = (a as { sig?: string }).sig;
  if (aSig !== undefined && aSig === (b as { sig?: string }).sig) {
    switch (a.type) {
      case 'heading':
        return a.level === (b as typeof a).level;
      case 'list':
        return a.ordered === (b as typeof a).ordered && a.start === (b as typeof a).start;
      default:
        return true;
    }
  }
  switch (a.type) {
    case 'math-display':
      return a.raw === (b as typeof a).raw;
    case 'heading':
      return a.level === (b as typeof a).level && a.raw === (b as typeof a).raw && spansEq(a.spans, (b as typeof a).spans);
    case 'paragraph':
      return a.raw === (b as typeof a).raw && spansEq(a.spans, (b as typeof a).spans);
    case 'code':
      return a.code === (b as typeof a).code && a.lang === (b as typeof a).lang && a.closed === (b as typeof a).closed && a.special === (b as typeof a).special;
    case 'list':
      return a.ordered === (b as typeof a).ordered && a.start === (b as typeof a).start && listItemsEq(a.items, (b as typeof a).items);
    case 'blockquote':
      return blocksEq(a.blocks, (b as typeof a).blocks);
    case 'table': {
      if (a.aligns.length !== (b as typeof a).aligns.length) return false;
      for (let i = 0; i < a.aligns.length; i++) if (a.aligns[i] !== (b as typeof a).aligns[i]) return false;
      if (!spanCellsEq(a.header, (b as typeof a).header)) return false;
      if (a.rows.length !== (b as typeof a).rows.length) return false;
      for (let i = 0; i < a.rows.length; i++) if (!spanCellsEq(a.rows[i], (b as typeof a).rows[i])) return false;
      return true;
    }
    case 'hr':
      return true;
    case 'image':
      return a.url === (b as typeof a).url && a.alt === (b as typeof a).alt;
    default:
      return false;
  }
}

interface BlockViewProps {
  block: Block;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  s: Styles;
  ctx: InlineCtx;
  /** theme(scheme) palette — colors read via .elements.* / .muted / .foreground. */
  tokens: ColorPalette;
  isDark: boolean;
  streaming: boolean;
}

const BlockView = memo(
  function BlockView({ block, index, isFirst, isLast, s, ctx, tokens, isDark, streaming }: BlockViewProps) {
    const outerMargin = isLast ? 0 : s.blockMargin;

    switch (block.type) {
      case 'math-display':
        // $$…$$ / \[…\] display math → KaTeX auto-render WebView
        // (source keeps its delimiters; auto-render consumes them).
        return (
          <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
            <RichContentWebView
              kind="math"
              source={block.raw}
              isDark={isDark}
              textColor={tokens.elements.textPrimary}
              mutedColor={tokens.elements.textSecondary}
            />
          </View>
        );
      case 'heading': {
        if (block.raw) {
          // Heading containing inline math → math-inline WebView at the
          // heading's own size (WebView cannot nest inside <Text>).
          const headingStyle = s.heading(block.level, isFirst);
          return (
            <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
              <RichContentWebView
                kind="math-inline"
                source={block.raw}
                isDark={isDark}
                textColor={tokens.elements.textPrimary}
                mutedColor={tokens.elements.textSecondary}
                fontSize={
                  typeof headingStyle.fontSize === 'number' ? headingStyle.fontSize : undefined
                }
              />
            </View>
          );
        }
        const style = s.heading(block.level, isFirst);
        // Android: headings with inline code use the flow renderer too
        // (Task 32: "some inline code rounded some are not" — one pill
        // implementation everywhere a View can join the line box).
        if (Platform.OS === 'android' && spansContainCode(block.spans)) {
          return (
            <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
              {renderFlowParagraph(block.spans, ctx, style, `h${index}`)}
            </View>
          );
        }
        return (
          <Text style={[style, !isLast && { marginBottom: outerMargin }]} selectable={ctx.selectable}>
            {renderSpans(block.spans, ctx, `h${index}`)}
          </Text>
        );
      }
      case 'paragraph':
        // PRAGMATIC FALLBACK (29-b): a WebView cannot nest inside RN
        // <Text>, so a paragraph that CONTAINS inline math is rendered
        // whole through the math-inline WebView (KaTeX auto-render over
        // the raw markdown; inline markup like **bold** shows literally
        // there). Paragraphs without math render exactly as before.
        if (block.raw) {
          return (
            <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
              <RichContentWebView
                kind="math-inline"
                source={block.raw}
                isDark={isDark}
                textColor={tokens.elements.textPrimary}
                mutedColor={tokens.elements.textSecondary}
                fontSize={typeof s.base.fontSize === 'number' ? s.base.fontSize : undefined}
              />
            </View>
          );
        }
        // Android: paragraphs carrying inline code render through the
        // flow renderer so codespans become REAL rounded View pills
        // (nested-Text backgrounds are square stock spans there).
        if (Platform.OS === 'android' && spansContainCode(block.spans)) {
          return (
            <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
              {renderFlowParagraph(block.spans, ctx, s.base, `p${index}`)}
            </View>
          );
        }
        return (
          <Text style={[s.paragraph, !isLast && { marginBottom: outerMargin }]} selectable={ctx.selectable}>
            {renderSpans(block.spans, ctx, `p${index}`)}
          </Text>
        );
      case 'code':
        // 29-b: mermaid/chart fences bypass CodeBlock → RichWebView.
        // While the fence is still open during streaming, keep the
        // height-stable CodeBlock fallback (reloading the WebView per
        // flush would thrash CDN scripts on every token).
        if (block.special === 'mermaid' || block.special === 'chart') {
          return (
            <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
              {block.closed || !streaming ? (
                <RichContentWebView
                  kind={block.special}
                  source={block.code}
                  isDark={isDark}
                  textColor={tokens.elements.textPrimary}
                  mutedColor={tokens.elements.textSecondary}
                />
              ) : (
                <CodeBlock code={block.code} lang={block.lang} closed={false} streaming={streaming} />
              )}
            </View>
          );
        }
        // Amplify Markdown.tsx `pre` handler → CodeBlock with fence language
        return (
          <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
            <CodeBlock code={block.code} lang={block.lang} closed={block.closed} streaming={streaming} />
          </View>
        );
      case 'list':
        return (
          <View style={!isLast ? { marginBottom: outerMargin } : undefined}>
            {block.items.map((item, j) =>
              renderListItem(item, j, block.ordered, block.start, s, ctx, `l${index}`),
            )}
          </View>
        );
      case 'blockquote':
        return renderQuote(block, s, ctx, `q${index}`);
      case 'table':
        return renderTable(block, s, ctx, `t${index}`);
      case 'hr':
        return <View style={s.hr} />;
      case 'image':
        return (
          <Image
            source={{ uri: block.url }}
            style={s.image}
            resizeMode="contain"
            accessibilityLabel={block.alt}
          />
        );
      default:
        return null;
    }
  },
  (a, b) =>
    a.index === b.index &&
    a.isFirst === b.isFirst &&
    a.isLast === b.isLast &&
    a.streaming === b.streaming &&
    a.s === b.s &&
    a.ctx === b.ctx &&
    a.tokens === b.tokens &&
    a.isDark === b.isDark &&
    blockEq(a.block, b.block),
);
BlockView.displayName = 'BlockView';

/**
 * Memo contract (stable renderItem documentation for app/(chat)/index.tsx):
 *   renderItem must pass the Message object itself (identity-stable per
 *   applyMessages patch) and a boolean isStreaming that only flips for the
 *   last assistant message. With keyExtractor = message.id and this memo
 *   comparator, a growing stream re-renders ONLY the streaming row — rows
 *   above it (same message object, same isStreaming=false) skip entirely,
 *   and completed code blocks inside the streaming row keep their tokens
 *   via CodeBlock's own memo.
 */
export const MarkdownRenderer = memo(
  MarkdownRendererImpl,
  (a, b) => a.content === b.content && a.streaming === b.streaming && a.variant === b.variant,
);

// ─── Standalone table view (native pipeline fallback) ────────────────────
// NativeMarkdown extracts GFM tables BEFORE the markdown reaches the native
// renderer (user directive: "the table in markdown should be the old table —
// the JS fallback one — not the current native one") and renders them through
// this component: the exact HeroUI-replica MarkdownTable + cell/flow-pill
// logic the legacy pipeline uses, wrapped so the native segment list can
// mount it directly with a parsed table block.

export interface MarkdownTableViewProps {
  block: Extract<Block, { type: 'table' }>;
  variant?: MarkdownVariant;
}

export function MarkdownTableView({ block, variant = 'answer' }: MarkdownTableViewProps) {
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const c = theme(scheme);
  const isDark = scheme === 'dark';
  const s = useMemo(() => makeStyles(c, variant), [c, variant]);
  const ctx: InlineCtx = useMemo(
    () => ({
      tokens: c,
      variant,
      inlineCode: s.inlineCode,
      pillWrap: s.pillWrap,
      pillText: s.pillText,
      paraFlow: s.paraFlow,
      mdRegular: s.mdRegular,
      mdSemibold: s.mdSemibold,
      selectable: true,
      isDark,
    }),
    [c, variant, s, isDark],
  );
  return <>{renderTable(block, s, ctx, 'ntable')}</>;
}
