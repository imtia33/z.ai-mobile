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
 *   - Spinner for indeterminate states (lib default accent), status icons
 *     for terminal states (success/danger),
 *   - motion: FadeIn/FadeOut 200ms on entering rows.
 */
import React, { memo } from 'react';
import { Linking, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { PressableFeedback, Spinner, Surface, useThemeColor } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { describeToolCall, getToolMeta, parseArgs, type ToolCallItem, type ToolResultItem, type ToolTone } from '@/lib/blocks';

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
 *  the glyph is an amplify-icons SVG component — see lib/blocks TOOL_META). */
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

/** Terminal/loading status element of a tool row. */
export const ToolStatusGlyph = memo(function ToolStatusGlyph({
  loading,
  status,
}: {
  loading: boolean;
  status?: string;
}) {
  const [success, danger] = useThemeColor(['success', 'danger']);
  if (loading) return <Spinner size="sm" />;
  if (status === 'error') {
    return <MaterialCommunityIcons name="alert-circle" size={16} color={danger} />;
  }
  return <MaterialCommunityIcons name="check-circle-outline" size={16} color={success} />;
});
ToolStatusGlyph.displayName = 'ToolStatusGlyph';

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
}

/**
 * One tool execution as a compact Surface card:
 *   [icon chip] label                        [spinner / ✓ / ✕]
 *               args summary (muted, 1 line)
 *               error line (danger) — only on error results
 */
export const ToolCallCard = memo(function ToolCallCard({
  name,
  args,
  result,
  loading = false,
  subtitle,
  url,
  className,
}: ToolCallCardProps) {
  const [muted, danger] = useThemeColor(['muted', 'danger']);
  const status = result?.status;
  const isError = status === 'error';
  const parsedArgs = args ?? parseCallArgs(undefined, result);
  const summary = describeToolCall(name, parsedArgs);
  const errorText = isError && typeof result?.content === 'string' ? result.content : '';

  const body = (
    <Surface variant="secondary" className={className ? `gap-0.5 rounded-2xl p-3 ${className}` : 'gap-0.5 rounded-2xl p-3'}>
      <View style={styles.headerRow}>
        <ToolIconChip name={name} tone={getToolMeta(name).tone} />
        <View style={styles.headerText}>
          <ToolInlineLabel text={summary} style={styles.label} />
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
        <ToolStatusGlyph loading={loading} status={status} />
      </View>
    </Surface>
  );

  if (url) {
    return (
      <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
        <Pressable accessibilityRole="link" onPress={() => openUrl(url)}>
          {body}
        </Pressable>
      </Reanimated.View>
    );
  }
  return (
    <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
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
