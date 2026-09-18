/**
 * ThinkingPanel — reasoning block renderer (web ThinkingCard h8 parity).
 *
 * Forensics (task 27-a, bundle h8 @1692179): the web forces the panel OPEN
 * while the reasoning streams and collapses it the moment the message is
 * done (`s(z) ? (p(!1),…) : p(!0)` — instantaneous, no timer); the collapsed
 * header shows a first-line summary (first non-empty line, #/> stripped) and
 * the expanded header "Thought Process"; streaming header is "Thinking...".
 *
 * Design method: HeroUI Native — Surface secondary shell (radius-3xl,
 * shadow-surface, dark-mode tokens auto-flip), brain glyph in a soft chip,
 * spring-rotated chevron (Accordion.Indicator spring curve), content
 * unmounted when collapsed (HeroUI rule 6 — cheap and correct).
 *
 * [LEGACY] Also renders the <details type="reasoning"> markdown-token
 * content carried by pre-blocks messages (parsed by lib/blocks
 * parseLegacySegments — same panel, "Analyzed" family labels).
 *
 * [API] content: reasoning text (block.content or thinkingContent).
 * Shimmer is exported for the shared pending row in ChatMessageBubble.
 */
import React, { memo, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Surface, useThemeColor } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';
import { Animated } from 'react-native';

import { MarkdownRenderer } from './MarkdownRenderer';

// ─── Shimmer (ai-elements/shimmer.tsx — pulse opacity loop) ──────────────

export interface ShimmerProps {
  duration?: number; // seconds, default 2 (tailwind animate-pulse)
  children: React.ReactNode;
}

export const Shimmer = memo(({ duration = 2, children }: ShimmerProps) => {
  // Stable Animated.Value via state initializer — the react-hooks compiler
  // forbids reading/writing ref .current during render, and a sharedValue
  // write would trip react-hooks/immutability. useState(() => …) creates
  // the driver exactly once; the effect only calls its methods.
  const [opacity] = useState(() => new Animated.Value(0.5));

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: (duration * 1000) / 2, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: (duration * 1000) / 2, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, [opacity, duration]);

  return <Animated.Text style={{ opacity }}>{children}</Animated.Text>;
});

Shimmer.displayName = 'Shimmer';

// ─── ThinkingPanel (web h8) ───────────────────────────────────────────────

export interface ThinkingPanelProps {
  /** Accumulated reasoning text (block.content / thinkingContent). */
  content?: string;
  /** The enclosing assistant message is still streaming — panel is forced
   *  open (unless the user toggled) and the header shimmers. */
  isStreaming?: boolean;
  /** Legacy details-token family ("code_interpreter" → Analyzing/Analyzed). */
  variant?: 'reasoning' | 'code_interpreter';
}

/** First non-empty line, markdown decorations stripped (web Tne). */
function firstLineSummary(text: string): string {
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[#>\s`*-]+/, '').trim();
    if (line.length > 0) return line.length > 90 ? `${line.slice(0, 89)}…` : line;
  }
  return '';
}

const CHEVRON_SPRING = { duration: 220, easing: Easing.out(Easing.cubic) };

function ThinkingPanelImpl({ content, isStreaming = false, variant = 'reasoning' }: ThinkingPanelProps) {
  const [foreground, muted, separator] = useThemeColor(['foreground', 'muted', 'separator']);

  // Web h8 auto behavior as DERIVED state (no effects — the react-hooks
  // compiler forbids setState directly inside effects): the panel is forced
  // OPEN while streaming and CLOSED once done; a manual toggle wins and
  // sticks (userOpen !== null). Streaming start re-opens it (userOpen ?? true).
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const isOpen = isStreaming ? userOpen !== false : userOpen === true;

  // Chevron spring — the rotation lives INSIDE the animated style and reads
  // the `isOpen` value directly (Reanimated re-runs the worklet when the
  // captured value changes); a useSharedValue write would trip the
  // react-hooks immutability rule.
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${withTiming(isOpen ? 180 : 0, CHEVRON_SPRING)}deg` }],
  }));

  const summary = useMemo(() => firstLineSummary(content ?? ''), [content]);

  if (!content) return null;

  const label = isStreaming ? (
    <Shimmer duration={1}>
      <Text style={[styles.triggerLabel, { color: muted }]}>
        {variant === 'code_interpreter' ? 'Analyzing...' : 'Thinking...'}
      </Text>
    </Shimmer>
  ) : (
    <Text style={[styles.triggerLabel, { color: muted }]}>
      {variant === 'code_interpreter' ? 'Analyzed' : 'Thought process'}
    </Text>
  );

  return (
    <Surface variant="secondary" className="mb-2 overflow-hidden rounded-2xl">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isOpen ? 'Collapse thinking' : 'Expand thinking'}
        onPress={() => setUserOpen(!isOpen)}
        style={styles.trigger}
        hitSlop={{ top: 4, bottom: 4 }}
      >
        <View style={styles.brainChip}>
          <MaterialCommunityIcons
            name="brain"
            size={14}
            color={muted}
          />
        </View>
        {label}
        {/** Collapsed done state shows the first-line summary (web Tne). */}
        {!isOpen && !isStreaming && summary.length > 0 && (
          <Text style={[styles.summary, { color: muted }]} numberOfLines={1}>
            {summary}
          </Text>
        )}
        <Reanimated.View style={chevronStyle}>
          <MaterialCommunityIcons name="chevron-down" size={16} color={muted} />
        </Reanimated.View>
      </Pressable>

      {isOpen && (
        <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
          <View style={[styles.divider, { backgroundColor: separator }]} />
          <ScrollView style={styles.scroll} nestedScrollEnabled contentContainerStyle={styles.scrollContent}>
            <MarkdownRenderer content={content} streaming={isStreaming} variant="reasoning" />
          </ScrollView>
        </Reanimated.View>
      )}
    </Surface>
  );
}

const styles = StyleSheet.create({
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
  },
  brainChip: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    opacity: 0.9,
  },
  triggerLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  summary: {
    flex: 1,
    fontSize: 12,
    textAlign: 'right',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  scroll: {
    maxHeight: 320,
  },
  scrollContent: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
});

export const ThinkingPanel = memo(
  ThinkingPanelImpl,
  (a, b) => a.content === b.content && a.isStreaming === b.isStreaming && a.variant === b.variant,
);
