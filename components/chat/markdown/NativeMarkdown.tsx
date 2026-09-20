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
 * Scope: ANSWER bodies only (TextSegments md chunks). Thinking panels,
 * subagent reasoning and status chips keep the JS MarkdownRenderer (variant
 * thought/reasoning — small, collapsible surfaces); flip back per segment by
 * restoring the MarkdownRenderer branch in ChatMessageBubble.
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
 * blockquote renders borderless (full-box border only) → bg callout;
 * h6 loses uppercase/letter-spacing (no such style fields); strong uses the
 * 'bold' step (no 600).
 */
import { memo, useCallback, useMemo } from 'react';
import { Linking, useColorScheme, View } from 'react-native';
import { StreamdownText } from 'react-native-streamdown';
import type { MarkdownStyle } from 'react-native-enriched-markdown';

import { theme, resolveScheme, fonts, type ColorPalette } from '@/constants/tokens';
import { RichContentWebView } from './RichContentWebView';

// ─── Rich-fence splitting (mermaid / chart keep the WebView pipeline) ────

/** ```lang / ~~~lang fence marker — capture marker chars + language. */
const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)\s*$/;

type NativeSegment =
  | { kind: 'md'; text: string }
  | { kind: 'rich'; rich: 'mermaid' | 'chart'; source: string };

function isRichLang(lang: string): 'mermaid' | 'chart' | null {
  const l = lang.toLowerCase();
  if (l === 'mermaid') return 'mermaid';
  if (l === 'chart' || l === 'chartjs') return 'chart';
  return null;
}

/** Split CLOSED mermaid/chart fences into RichContentWebView segments; all
 *  other lines flow to the native renderer (parser.ts 29-b parity). */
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

function buildMarkdownStyle(c: ColorPalette): MarkdownStyle {
  const heading = (level: number) => ({
    fontSize: HEADING_SCALE_ANSWER[level - 1],
    lineHeight: Math.round(HEADING_SCALE_ANSWER[level - 1] * 1.3),
    fontWeight: '600',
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
    // Native blockquote draws a full box border (no left-bar-only option):
    // keep the legacy depth-2 callout surface, drop the 3px bar.
    blockquote: {
      fontSize: 18,
      lineHeight: 28,
      color: c.elements.textSecondary,
      backgroundColor: c.elements.bgDepth2,
      borderColor: c.border,
      borderWidth: 0,
      borderRadius: 6,
      padding: 8,
      marginBottom: BLOCK_MARGIN,
    },
    list: {
      fontSize: 18,
      lineHeight: 28,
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
    strong: { color: c.elements.textPrimary }, // fontWeight 'bold' — no 600 step
    table: {
      fontSize: 14, // td text-sm
      color: c.foreground,
      headerFontFamily: fonts.sans,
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
    },
    inlineMath: { color: c.elements.textPrimary },
    thematicBreak: { color: c.border, height: 1, marginTop: 22, marginBottom: 22 },
  };
}

// ─── Component ───────────────────────────────────────────────────────────

function NativeMarkdownImpl({ content, streaming }: { content: string; streaming?: boolean }) {
  const colorScheme = useColorScheme();
  const scheme = resolveScheme(colorScheme);
  const c = theme(scheme);

  const mdStyle = useMemo(() => buildMarkdownStyle(c), [c]);
  const segments = useMemo(() => splitRichFences(content), [content]);

  const handleLinkPress = useCallback(({ url }: { url: string }) => {
    Linking.openURL(url).catch(() => {
      /* no app for the scheme — same silent swallow as the legacy openLink */
    });
  }, []);

  return (
    <View>
      {segments.map((seg, i) =>
        seg.kind === 'rich' ? (
          <RichContentWebView
            key={`rich-${i}`}
            kind={seg.rich}
            source={seg.source}
            isDark={scheme === 'dark'}
            textColor={c.elements.textPrimary}
            mutedColor={c.muted}
          />
        ) : (
          <StreamdownText
            key={`md-${i}`}
            markdown={seg.text}
            flavor="github"
            streamingAnimation={streaming ?? false}
            selectable
            markdownStyle={mdStyle}
            onLinkPress={handleLinkPress}
          />
        ),
      )}
    </View>
  );
}

export const NativeMarkdown = memo(NativeMarkdownImpl);
