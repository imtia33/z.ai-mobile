/**
 * ToolCallCard — HeroUI-styled tool execution card.
 *
 * Design method: HeroUI Native (heroui-native v1.0.9 — the library the app
 * already ships). Rules applied from the lib's own component design:
 *   - Surface elevation primitive for the shell (radius-3xl, shadow-surface,
 *     borderCurve continuous, surface tokens auto-flip in dark mode),
 *   - soft tokens (15% alpha bg + soft-foreground) for status accents,
 *   - one `className` set — zero JS theme branching (uniwind dark: flips),
 *   - press feedback via PressableFeedback scale (0.985, 200ms),
 *   - Round 46: status rides the icon chip's soft tone (accent loading /
 *     success green / danger red) — no separate spinner/status glyphs,
 *   - W3-SHIM: the in-flight header label runs the TextShimmer sweep
 *     (status ALSO rides the chip tone — the two are not mutually
 *     exclusive, desktop does both),
 *   - motion: FadeIn/FadeOut 200ms on entering rows; the STREAM-TAIL
 *     variant (mount while live-streaming) fades in with the desktop
 *     280ms 0.45→1 + 1.5px settle instead.
 */
/// <reference types="uniwind/types" />
// ^ The only RN-core `className` consumer in the app (ToolIconChip line ~100)
// needs uniwind's ViewProps augmentation for tsc. It lives HERE because the
// reference only has to appear once anywhere in the program; promote it to a
// root uniwind-env.d.ts if more className consumers appear (out of my
// ownership — flagged to the lead). Runtime uniwind needs no reference; this
// is purely the type augmentation.
import React, { memo } from 'react';
import { Linking, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { PressableFeedback, Surface, useThemeColor } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, { Easing, FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';

import { describeToolCall, getToolMeta, parseArgs, statusTone, type ToolCallItem, type ToolResultItem, type ToolTone } from '@/lib/blocks';
import { TextShimmer } from '../TextShimmer';

// ─── STREAM-TAIL fade-in (desktop round-44 6fe70d6 `.zai-stream-tail`) ────

/** Desktop fades NEW blocks in over 280ms ease-out, opacity 0.45 → 1 with a
 *  1.5px Y-settle (globals.css `zai-stream-tail-fade`: from {opacity:.45;
 *  translateY(1.5px)} to {opacity:1; translateY(0)}, 280ms ease-out both),
 *  scoped to the STREAMING TAIL ONLY (MarkdownRenderer.tsx:1125-1132
 *  `streamTailClass = streaming && isLast ? 'zai-stream-tail' : undefined` —
 *  history/hydrated blocks never animate). RN restatement via the Reanimated
 *  layout API: FadeInDown (translateY settle, direction matches — starts
 *  BELOW the resting position and settles up) with .withInitialValues
 *  overriding the built-in 0/25px starts to the desktop 0.45/1.5px. Module
 *  constant (wave-12 hardening: a re-render never hands Reanimated a fresh
 *  target) — entering runs ONCE at mount, so the gate is simply which value
 *  the caller hands the view at mount time (streaming → this, else FadeIn). */
export const STREAM_TAIL_ENTERING = FadeInDown.duration(280)
  .easing(Easing.out(Easing.cubic))
  .withInitialValues({ opacity: 0.45, transform: [{ translateY: 1.5 }] });

// ─── Tone tokens (soft = 15% alpha bg + soft-foreground — HeroUI rule 5) ──

const TONE_CHIP_CLASS: Record<ToolTone, string> = {
  accent: 'bg-accent-soft',
  success: 'bg-success-soft',
  warning: 'bg-warning-soft',
  danger: 'bg-danger-soft',
  default: 'bg-default',
  neutral: 'bg-default',
};

const TONE_ICON_TOKEN: Record<ToolTone, string> = {
  accent: 'accent-soft-foreground',
  success: 'success-soft-foreground',
  warning: 'warning-soft-foreground',
  danger: 'danger-soft-foreground',
  default: 'default-foreground',
  neutral: 'default-foreground',
};

const ALL_ICON_TOKENS = [
  'accent-soft-foreground',
  'success-soft-foreground',
  'warning-soft-foreground',
  'danger-soft-foreground',
  'default-foreground',
] as const;

/** Icon chip — rounded soft-tinted square with the tool glyph (round 39:
 *  the glyph is an amplify-icons SVG component — see lib/blocks TOOL_META).
 * Round 46 (user: the tool icon ITSELF carries the success/failure signal —
 * no separate status glyph): call sites pass statusTone(status, loading,
 * idle) so completed calls tint green, errors red, loading accent. */
export const ToolIconChip = memo(function ToolIconChip({
  name,
  tone,
  size = 28,
}: {
  name: string;
  tone: ToolTone;
  size?: number;
}) {
  const colors = useThemeColor(ALL_ICON_TOKENS);
  const iconColor = colors[ALL_ICON_TOKENS.indexOf(TONE_ICON_TOKEN[tone] as (typeof ALL_ICON_TOKENS)[number])];
  const Glyph = getToolMeta(name).icon;
  return (
    <View
      className={TONE_CHIP_CLASS[tone]}
      style={[styles.iconChip, { width: size, height: size, borderRadius: Math.round(size * 0.36) }]}
    >
      <Glyph size={Math.round(size * 0.54)} color={iconColor} />
    </View>
  );
});
ToolIconChip.displayName = 'ToolIconChip';

/**
 * Inline tool label that swaps unicode arrows (→) for real icon glyphs.
 * describeToolCall() composes summaries like "Delegate → subagent"; on some
 * Android devices U+2192 renders as tofu inside the app font stack (user
 * report: "the arrow ... does not render in android — detect it and use
 * arrow actually"). Splitting on '→' and inserting an arrow-right icon
 * gives a guaranteed glyph with the same visual meaning.
 */
export const ToolInlineLabel = memo(function ToolInlineLabel({
  text,
  style,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
}) {
  if (!text.includes('→')) {
    return (
      <Text style={style} numberOfLines={1}>
        {text}
      </Text>
    );
  }
  const flat = StyleSheet.flatten(style);
  const fontSize = typeof flat?.fontSize === 'number' ? flat.fontSize : 13;
  const iconSize = Math.max(11, Math.round(fontSize - 2));
  // MaterialCommunityIcons color prop is string-only (ColorValue's
  // OpaqueColorValue variant comes from theme tokens).
  const iconColor = typeof flat?.color === 'string' ? flat.color : undefined;
  const parts = text.split('→');
  return (
    <Text style={style} numberOfLines={1}>
      {parts.map((part, i) => (
        <React.Fragment key={i}>
          {i > 0 && <MaterialCommunityIcons name="arrow-right" size={iconSize} color={iconColor} />}
          {part}
        </React.Fragment>
      ))}
    </Text>
  );
});
ToolInlineLabel.displayName = 'ToolInlineLabel';

export function openUrl(url: string): void {
  if (/^https?:\/\//i.test(url)) {
    Linking.openURL(url).catch(() => {});
  }
}

// ─── Generic card (mcp blocks + standalone calls) ─────────────────────────

export interface ToolCallCardProps {
  name: string;
  args?: Record<string, unknown>;
  result?: ToolResultItem;
  /** Streaming — no result yet (web: !messageDone && status unset). */
  loading?: boolean;
  /** Trailing muted line under the label (e.g. mcp server name). */
  subtitle?: string;
  /** Optional link the card opens on tap (visit_page/click originalUrl). */
  url?: string;
  className?: string;
  /** [STREAM-TAIL] the message is streaming RIGHT NOW — this card mounts as
   *  the live tail, so it fades in with the desktop stream-tail spec (see
   *  STREAM_TAIL_ENTERING) instead of the generic 200ms mount fade. Only
   *  blocks that mount while a stream is active animate (history hydration
   *  passes false — desktop's `streaming && isLast` scope). */
  streamTail?: boolean;
}

/**
 * One tool execution as a compact Surface card:
 *   [icon chip] label
 *               args summary (muted, 1 line)
 *               error line (danger) — only on error results
 * (Round 46: the trailing spinner/check/alert glyph is GONE — the icon chip
 * tints accent/green/red via statusTone instead, per the user's directive.)
 */
export const ToolCallCard = memo(function ToolCallCard({
  name,
  args,
  result,
  loading = false,
  subtitle,
  url,
  className,
  streamTail = false,
}: ToolCallCardProps) {
  const [muted, danger] = useThemeColor(['muted', 'danger']);
  const status = result?.status;
  const isError = status === 'error';
  const parsedArgs = args ?? parseCallArgs(undefined, result);
  const summary = describeToolCall(name, parsedArgs);
  const errorText = isError && typeof result?.content === 'string' ? result.content : '';
  // entering is consumed at MOUNT only (Reanimated entering never replays on
  // a prop change), so the streaming flip at settle leaves the card settled.
  const entering = streamTail ? STREAM_TAIL_ENTERING : FadeIn.duration(200);

  const body = (
    <Surface variant="secondary" className={className ? `gap-0.5 rounded-2xl p-3 ${className}` : 'gap-0.5 rounded-2xl p-3'}>
      <View style={styles.headerRow}>
        <ToolIconChip name={name} tone={statusTone(status, loading, getToolMeta(name).tone)} />
        <View style={styles.headerText}>
          {loading && !summary.includes('→') ? (
            // W3-SHIM: in-flight card header shimmers its status text
            // (desktop ToolCallCard.tsx:241); arrow-composed labels keep
            // ToolInlineLabel — TextShimmer's children is a plain string,
            // and the arrow glyph swap (Android tofu fix) needs the icon
            // composer. Geometry rides styles.label; the sweep owns color.
            <TextShimmer style={styles.label}>{summary}</TextShimmer>
          ) : (
            <ToolInlineLabel text={summary} style={styles.label} />
          )}
          {!!subtitle && (
            <Text style={[styles.subtitle, { color: muted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          )}
          {isError && !!errorText && (
            <Text style={[styles.errorText, { color: danger }]} numberOfLines={3}>
              {errorText}
            </Text>
          )}
        </View>
      </View>
    </Surface>
  );

  if (url) {
    return (
      <Reanimated.View entering={entering} exiting={FadeOut.duration(150)}>
        <Pressable accessibilityRole="link" onPress={() => openUrl(url)}>
          {body}
        </Pressable>
      </Reanimated.View>
    );
  }
  return (
    <Reanimated.View entering={entering} exiting={FadeOut.duration(150)}>
      <PressableFeedback animation={false}>
        <PressableFeedback.Scale animation={{ value: 0.985, timingConfig: { duration: 200 } }}>
          {body}
        </PressableFeedback.Scale>
      </PressableFeedback>
    </Reanimated.View>
  );
});
ToolCallCard.displayName = 'ToolCallCard';

/** Args accessor that prefers the call object, falls back to result metadata
 *  (legacy mcp cards carry arguments only in the metadata record). */
export function parseCallArgs(item?: ToolCallItem, result?: ToolResultItem): Record<string, unknown> {
  if (item) return parseArgs(item);
  if (result && typeof result.parsed_arguments === 'object' && result.parsed_arguments) {
    return result.parsed_arguments as Record<string, unknown>;
  }
  return {};
}

const styles = StyleSheet.create({
  iconChip: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
  },
  subtitle: {
    fontSize: 12,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 16,
  },
});
