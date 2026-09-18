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
import React, { memo, useMemo } from 'react';
import {
  Image,
  Linking,
  Platform,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  type ImageStyle,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import remend from 'remend';

import { CodeBlock } from './CodeBlock';
import { MarkdownTable } from './MarkdownTable';
import { RichContentWebView } from './RichContentWebView';
import { getAmplifyTokens, MONO_FONT, CODE_FONT_SIZE, type AmplifyTokens } from './amplifyTokens';
import { closeDisplayMath, parseBlocks, type Block, type Span, type ListItem, type TableAlign } from './parser';

// ─── Parse memoization (module-level, bounded) ───────────────────────────
// FlatList windowing unmounts rows on scroll and re-parses them on remount
// (useMemo does not survive unmount). Completed messages parse ONCE per
// content string here; streaming rows skip the cache — their content grows
// every flush, so caching intermediate strings would bloat memory with no
// reuse.

const parseCache = new Map<string, Block[]>();
const PARSE_CACHE_MAX = 400;

function parseBlocksCached(content: string, allowCache: boolean): Block[] {
  if (!allowCache) return parseBlocks(content);
  const hit = parseCache.get(content);
  if (hit) {
    parseCache.delete(content);
    parseCache.set(content, hit); // refresh recency
    return hit;
  }
  const parsed = parseBlocks(content);
  parseCache.set(content, parsed);
  if (parseCache.size > PARSE_CACHE_MAX) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  return parsed;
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
  tokens: AmplifyTokens;
  variant: MarkdownVariant;
  inlineCode: TextStyle;
  /** Android paragraph-flow pill pieces (rounded inline code — see below). */
  pillWrap: ViewStyle;
  pillText: TextStyle;
  paraFlow: ViewStyle;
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
        return (
          <Text key={key} style={{ fontWeight: '600', color: ctx.tokens.textPrimary }}>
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
          <Text key={key} style={{ color: ctx.tokens.link }} onPress={() => openLink(span.href)}>
            {renderSpans(span.children, ctx, key)}
          </Text>
        );
      default:
        return null;
    }
  });
}

// ─── Style factories (values from Markdown.module.scss / ReasoningMarkdown.module.scss)

const HEADING_SCALE_ANSWER = [26, 22, 20, 17, 15, 14]; // 1.5/1.3/1.15/1/0.9/0.85 em × 17px, rounded
const HEADING_SCALE_REASONING = [22, 20, 18, 16, 14, 14]; // × 16px
const HEADING_SCALE_THOUGHT = [18, 17, 15, 14, 13, 12]; // z.ai thought block — smaller, muted

function makeStyles(tokens: AmplifyTokens, variant: MarkdownVariant) {
  const isAnswer = variant === 'answer';
  // 'thought' = z.ai web thinking-chain step content (thoughtblockidea.txt):
  // blockquote text-sm(14px) leading-6(24px) text-black/40 dark:text-white/40.
  const isThought = variant === 'thought';
  const baseFontSize = isAnswer ? 17 : isThought ? 14 : 16; // .MarkdownContent font-size / blockquote text-sm
  const lineHeight = isAnswer ? 27 : isThought ? 24 : 25; // 1.6 / 1.55 / leading-6
  const blockMargin = isAnswer ? 16 : isThought ? 12 : 10; // > *:not(:last-child) margin-block-end
  const headingScale = isAnswer ? HEADING_SCALE_ANSWER : isThought ? HEADING_SCALE_THOUGHT : HEADING_SCALE_REASONING;
  const headingTop = isAnswer ? 22 : isThought ? 12 : 16; // :is(h1..h6) margin-block-start
  const codeFontSize = isAnswer ? CODE_FONT_SIZE : isThought ? 12 : 16; // $code-font-size per scss
  const listIndent = isAnswer ? 27 : isThought ? 22 : 24; // ul padding-left 1.6em / 1.5em
  const liGap = isAnswer ? 6 : 4; // li + li margin-block-start

  const base: TextStyle = {
    fontSize: baseFontSize,
    lineHeight,
    color: isAnswer ? tokens.textPrimary : isThought ? tokens.thoughtText : tokens.textSecondary,
  };

  const inlineCode: TextStyle = {
    fontFamily: MONO_FONT,
    fontSize: codeFontSize,
    backgroundColor: tokens.inlineCodeBg,
    color: tokens.inlineCodeText,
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
    backgroundColor: tokens.inlineCodeBg,
    borderRadius: isAnswer ? 5 : 6,
    paddingHorizontal: 4,
    paddingVertical: 1,
    justifyContent: 'center',
  };
  const pillText: TextStyle = {
    fontFamily: MONO_FONT,
    fontSize: codeFontSize,
    color: tokens.inlineCodeText,
  };
  const paraFlow: ViewStyle = {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  };

  const heading = (level: number, isFirst: boolean): TextStyle => ({
    ...base,
    fontSize: headingScale[level - 1],
    lineHeight: Math.round(headingScale[level - 1] * 1.3), // heading line-height 1.3
    fontWeight: '600', // font-weight: 650 (closest RN step)
    color: isThought ? tokens.thoughtText : tokens.textPrimary,
    marginTop: isFirst ? 0 : headingTop,
    marginBottom: blockMargin,
    ...(variant === 'answer' && level === 5 ? { color: tokens.textSecondary } : {}),
    ...(variant === 'answer' && level === 6
      ? { color: tokens.textTertiary, textTransform: 'uppercase' as const, letterSpacing: 0.6 }
      : {}),
    ...(variant === 'reasoning' && (level === 1 || level === 2)
      ? { borderBottomWidth: 1, borderBottomColor: tokens.border, paddingBottom: 5 } // h1/h2 border-bottom 0.3em
      : {}),
    ...(variant === 'reasoning' && level === 6 ? { color: '#6a737d' } : {}),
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
    paragraph: { ...base, marginBottom: blockMargin } as TextStyle,
    quote: {
      // blockquote: padding 2px 1em; textSecondary; 3px left border; bg depth-2;
      // radius 0 6px 6px 0 (answer) — reasoning: 0.25em bar, textTertiary, no bg
      paddingVertical: isAnswer ? 2 : 0,
      paddingHorizontal: 16,
      backgroundColor: isAnswer ? tokens.bgDepth2 : undefined,
      borderLeftWidth: isAnswer ? 3 : 4,
      borderLeftColor: tokens.border,
      borderTopRightRadius: isAnswer ? 6 : 0,
      borderBottomRightRadius: isAnswer ? 6 : 0,
      marginBottom: blockMargin,
    } as ViewStyle,
    quoteText: {
      ...base,
      color: isAnswer ? tokens.textSecondary : tokens.textTertiary,
    } as TextStyle,
    liRow: {
      flexDirection: 'row',
    } as ViewStyle,
    liMarker: {
      ...base,
      width: 20,
      color: tokens.textSecondary,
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
    // HeroUI table type scale (node_modules table tv()): th = text-tiny
    // 12px font-semibold text-foreground-500; td = text-small 14px normal.
    // Absolute sizes (variant-independent) — the HeroUI look is constant.
    thText: {
      fontSize: 12,
      lineHeight: 16,
      fontWeight: '600',
      letterSpacing: 0.2,
      color: tokens.textSecondary,
    } as TextStyle,
    tdText: {
      fontSize: 14,
      lineHeight: 19,
      color: tokens.textPrimary,
    } as TextStyle,
    image: {
      width: '100%',
      height: 200,
      borderRadius: 8, // img { border-radius: 8px }
      backgroundColor: tokens.bgDepth2,
      marginBottom: blockMargin,
    } as ImageStyle,
    hr: {
      height: isAnswer ? 1 : 4, // hr 1px / 0.25em
      backgroundColor: tokens.border,
      marginVertical: isAnswer ? 22 : 24,
    } as ViewStyle,
    taskIcon: {
      width: 22,
      color: tokens.textSecondary,
    } as ViewStyle,
  };
}

type Styles = ReturnType<typeof makeStyles>;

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
 * paint square stock BackgroundColorSpans). Text segments keep the
 * paragraph's exact type style so line rhythm is unchanged.
 */
function renderFlowParagraph(
  spans: Span[],
  ctx: InlineCtx,
  textStyle: TextStyle,
  keyPrefix: string,
): React.ReactNode {
  const segments: React.ReactNode[] = [];
  spans.forEach((span, i) => {
    const key = `${keyPrefix}-f-${i}`;
    if (span.type === 'codespan') {
      if (!span.text) return;
      segments.push(
        <View key={key} style={ctx.pillWrap}>
          <Text style={ctx.pillText} selectable={ctx.selectable}>
            {span.text}
          </Text>
        </View>,
      );
      return;
    }
    if (span.type === 'text' && !span.text) return;
    segments.push(
      <Text key={key} style={textStyle} selectable={ctx.selectable}>
        {renderSpans([span], ctx, key)}
      </Text>,
    );
  });
  if (segments.length === 0) return null;
  return <View style={ctx.paraFlow}>{segments}</View>;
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
            color={ctx.tokens.textSecondary}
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
            textColor={ctx.tokens.textPrimary}
            mutedColor={ctx.tokens.textSecondary}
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
 *  column below its longest word). */
function spansLongestWord(spans: Span[]): number {
  let max = 0;
  for (const span of spans) {
    if ('children' in span) {
      max = Math.max(max, spansLongestWord(span.children));
    } else if (typeof span.text === 'string') {
      for (const word of span.text.split(/\s+/)) {
        if (word.length > max) max = word.length;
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
          <Text key={ci} style={[s.thText, textAlign(block.aligns[ci] ?? 'left')]} numberOfLines={1}>
            {renderSpans(cell, ctx, `${key}-h-${ci}`)}
          </Text>
        ))}
        rows={block.rows.map((row, ri) =>
          row.map((cell, ci) => (
            <Text key={ci} style={[s.tdText, textAlign(block.aligns[ci] ?? 'left')]} selectable={ctx.selectable}>
              {renderSpans(cell, ctx, `${key}-r${ri}-${ci}`)}
            </Text>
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
                  textColor={ctx.tokens.textPrimary}
                  mutedColor={ctx.tokens.textSecondary}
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
                    textColor={ctx.tokens.textPrimary}
                    mutedColor={ctx.tokens.textSecondary}
                    fontSize={typeof s.base.fontSize === 'number' ? s.base.fontSize : undefined}
                  />
                </View>
              );
            }
            return (
              <Text key={i} style={[s.quoteText, !last && { marginBottom: s.blockMargin }]} selectable={ctx.selectable}>
                {renderSpans(inner.spans, ctx, `${key}-q${i}`)}
              </Text>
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
                    textColor={ctx.tokens.textPrimary}
                    mutedColor={ctx.tokens.textSecondary}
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
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);
  const s = useMemo(() => makeStyles(tokens, variant), [tokens, variant]);

  // Streaming repair — remend completes unclosed bold/italic/inline-code/
  // links with full code-fence context awareness (it will NOT "close" a
  // fence that is genuinely open, so partial code blocks pass through to the
  // CodeBlock fallback untouched). Static renders skip repair entirely.
  // 29-b: after remend, balance display math — an odd '$$' count (outside
  // code fences) means a display block is still open; appending the closer
  // lets partial math render live instead of swallowing the rest of the
  // stream into an unclosed math-display block.
  const repaired = useMemo(() => {
    if (!streaming || !content) return content;
    try {
      return closeDisplayMath(remend(content, { linkMode: 'text-only' }));
    } catch {
      return content;
    }
  }, [content, streaming]);

  const blocks = useMemo(() => parseBlocksCached(repaired, !streaming), [repaired, streaming]);

  const ctx: InlineCtx = useMemo(
    () => ({
      tokens,
      variant,
      inlineCode: s.inlineCode,
      pillWrap: s.pillWrap,
      pillText: s.pillText,
      paraFlow: s.paraFlow,
      selectable: !streaming,
      isDark,
    }),
    [tokens, variant, s.inlineCode, s.pillWrap, s.pillText, s.paraFlow, streaming, isDark],
  );

  if (!content) return null;

  return (
    <View>
      {blocks.map((block, i) => {
        const isFirst = i === 0;
        const isLast = i === blocks.length - 1;
        const outerMargin = isLast ? 0 : s.blockMargin;

        switch (block.type) {
          case 'math-display':
            // $$…$$ / \[…\] display math → KaTeX auto-render WebView
            // (source keeps its delimiters; auto-render consumes them).
            return (
              <View key={i} style={!isLast ? { marginBottom: outerMargin } : undefined}>
                <RichContentWebView
                  kind="math"
                  source={block.raw}
                  isDark={isDark}
                  textColor={tokens.textPrimary}
                  mutedColor={tokens.textSecondary}
                />
              </View>
            );
          case 'heading': {
            if (block.raw) {
              // Heading containing inline math → math-inline WebView at the
              // heading's own size (WebView cannot nest inside <Text>).
              const headingStyle = s.heading(block.level, isFirst);
              return (
                <View key={i} style={!isLast ? { marginBottom: outerMargin } : undefined}>
                  <RichContentWebView
                    kind="math-inline"
                    source={block.raw}
                    isDark={isDark}
                    textColor={tokens.textPrimary}
                    mutedColor={tokens.textSecondary}
                    fontSize={
                      typeof headingStyle.fontSize === 'number' ? headingStyle.fontSize : undefined
                    }
                  />
                </View>
              );
            }
            const style = s.heading(block.level, isFirst);
            return (
              <Text key={i} style={[style, !isLast && { marginBottom: outerMargin }]} selectable={ctx.selectable}>
                {renderSpans(block.spans, ctx, `h${i}`)}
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
                <View key={i} style={!isLast ? { marginBottom: outerMargin } : undefined}>
                  <RichContentWebView
                    kind="math-inline"
                    source={block.raw}
                    isDark={isDark}
                    textColor={tokens.textPrimary}
                    mutedColor={tokens.textSecondary}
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
                <View key={i} style={!isLast ? { marginBottom: outerMargin } : undefined}>
                  {renderFlowParagraph(block.spans, ctx, s.base, `p${i}`)}
                </View>
              );
            }
            return (
              <Text key={i} style={[s.paragraph, !isLast && { marginBottom: outerMargin }]} selectable={ctx.selectable}>
                {renderSpans(block.spans, ctx, `p${i}`)}
              </Text>
            );
          case 'code':
            // 29-b: mermaid/chart fences bypass CodeBlock → RichWebView.
            // While the fence is still open during streaming, keep the
            // height-stable CodeBlock fallback (reloading the WebView per
            // flush would thrash CDN scripts on every token).
            if (block.special === 'mermaid' || block.special === 'chart') {
              return (
                <View key={i} style={!isLast ? { marginBottom: outerMargin } : undefined}>
                  {block.closed || !streaming ? (
                    <RichContentWebView
                      kind={block.special}
                      source={block.code}
                      isDark={isDark}
                      textColor={tokens.textPrimary}
                      mutedColor={tokens.textSecondary}
                    />
                  ) : (
                    <CodeBlock code={block.code} lang={block.lang} closed={false} streaming={streaming} />
                  )}
                </View>
              );
            }
            // Amplify Markdown.tsx `pre` handler → CodeBlock with fence language
            return (
              <View key={i} style={!isLast ? { marginBottom: outerMargin } : undefined}>
                <CodeBlock code={block.code} lang={block.lang} closed={block.closed} streaming={streaming} />
              </View>
            );
          case 'list':
            return (
              <View key={i} style={!isLast ? { marginBottom: outerMargin } : undefined}>
                {block.items.map((item, j) =>
                  renderListItem(item, j, block.ordered, block.start, s, ctx, `l${i}`),
                )}
              </View>
            );
          case 'blockquote':
            return renderQuote(block, s, ctx, `q${i}`);
          case 'table':
            return renderTable(block, s, ctx, `t${i}`);
          case 'hr':
            return <View key={i} style={s.hr} />;
          case 'image':
            return (
              <Image
                key={i}
                source={{ uri: block.url }}
                style={s.image}
                resizeMode="contain"
                accessibilityLabel={block.alt}
              />
            );
          default:
            return null;
        }
      })}
    </View>
  );
}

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
