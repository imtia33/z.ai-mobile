/**
 * ThinkingPanel — React Native port of Amplify's reasoning surfaces:
 *   - ai-elements/reasoning.tsx  → collapsible trigger + content box
 *     (BrainIcon + label + chevron, collapsed by default, duration measured
 *     while streaming, auto-close 1s after streaming ends — Reasoning.tsx
 *     AUTO_CLOSE_DELAY / hasAutoClosed logic, verbatim rules)
 *   - ai-elements/shimmer.tsx    → pulse opacity shimmer (animate-pulse)
 *   - ReasoningMarkdown.module.scss → content typography (via
 *     MarkdownRenderer variant="reasoning": 16px muted base, 10px spacing)
 *   - Reasoning content box: max-h-96, px-4 py-3, bg depth-2/60, border
 *     borderColor/50, rounded-lg (reasoning.tsx:276)
 *
 * [API] Content source: Message.thinkingContent — R2 §5.3 `phase:'thinking'`
 * deltas accumulated by the stream layer. Rendered ONLY when present; the
 * index.tsx delta wiring is a documented follow-up (review 4-c Part 3).
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { MarkdownRenderer } from './MarkdownRenderer';
import { getAmplifyTokens } from './amplifyTokens';

// ─── Shimmer (ai-elements/shimmer.tsx) ───────────────────────────────────
// Web: animate-pulse with animationDuration override. RN: opacity loop
// 0.5 → 1 → 0.5 over `duration` seconds.

export interface ShimmerProps {
  duration?: number; // seconds, default 2 (tailwind animate-pulse)
  children: React.ReactNode;
}

export const Shimmer = memo(({ duration = 2, children }: ShimmerProps) => {
  const opacity = useRef(new Animated.Value(0.5)).current;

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

// ─── ThinkingPanel (ai-elements/reasoning.tsx) ───────────────────────────

const AUTO_CLOSE_DELAY = 1000; // Reasoning.tsx:38
const MS_IN_S = 1000; // Reasoning.tsx:39

export interface ThinkingPanelProps {
  /** Accumulated reasoning text (Message.thinkingContent). */
  content?: string;
  /** The enclosing assistant message is still streaming. */
  isStreaming?: boolean;
}

function ThinkingPanelImpl({ content, isStreaming = false }: ThinkingPanelProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light';
  const tokens = getAmplifyTokens(isDark);
  const styles = useMemo(() => makeStyles(tokens), [tokens]);

  // Collapsed by default (Reasoning.tsx:88 `defaultOpen ?? false`; the
  // auto-open effect was removed upstream — only explicit taps open it).
  const [isOpen, setIsOpen] = useState(false);
  const [duration, setDuration] = useState<number | undefined>(undefined);
  const hasEverStreamedRef = useRef(false);
  const [hasAutoClosed, setHasAutoClosed] = useState(false);
  const startTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (isStreaming) {
      hasEverStreamedRef.current = true;
      if (startTimeRef.current === null) {
        startTimeRef.current = Date.now();
      }
    } else if (startTimeRef.current !== null) {
      // Reasoning.tsx:111-114 — duration in whole seconds when streaming ends
      setDuration(Math.ceil((Date.now() - startTimeRef.current) / MS_IN_S));
      startTimeRef.current = null;
    }
  }, [isStreaming]);

  // Reasoning.tsx:123-132 — auto-close once, 1s after streaming ends
  useEffect(() => {
    if (hasEverStreamedRef.current && !isStreaming && isOpen && !hasAutoClosed) {
      const timer = setTimeout(() => {
        setIsOpen(false);
        setHasAutoClosed(true);
      }, AUTO_CLOSE_DELAY);
      return () => clearTimeout(timer);
    }
  }, [isStreaming, isOpen, hasAutoClosed]);

  // ReasoningTrigger defaultGetThinkingMessage (reasoning.tsx:153-163)
  const label =
    isStreaming || duration === 0 ? (
      <Shimmer duration={1}>
        <Text style={styles.triggerText}>Thinking...</Text>
      </Shimmer>
    ) : duration === undefined ? (
      <Text style={styles.triggerText}>Thought for a few seconds</Text>
    ) : (
      <Text style={styles.triggerText}>Thought for {duration} seconds</Text>
    );

  if (!content) return null;

  return (
    <View style={styles.wrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isOpen ? 'Collapse thinking' : 'Expand thinking'}
        onPress={() => setIsOpen(!isOpen)}
        style={styles.trigger}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <MaterialCommunityIcons name="brain" size={16} color={tokens.textTertiary} />
        {label}
        <MaterialCommunityIcons
          name={isOpen ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={tokens.textTertiary}
        />
      </Pressable>

      {isOpen && (
        <View style={styles.content}>
          <ScrollView style={styles.scroll} nestedScrollEnabled>
            <MarkdownRenderer content={content} streaming={isStreaming} variant="reasoning" />
          </ScrollView>
        </View>
      )}
    </View>
  );
}

function makeStyles(tokens: ReturnType<typeof getAmplifyTokens>) {
  return StyleSheet.create({
    wrap: {
      marginBottom: 8, // Reasoning root: flex flex-col mb-4 → tightened for mobile stacking
    },
    trigger: {
      // ReasoningTrigger: flex items-center gap-2 text-sm textTertiary
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 32, // touch comfort; label itself is 14px
    },
    triggerText: {
      // text-sm (14px), --amplify-elements-textTertiary
      fontSize: 14,
      color: tokens.textTertiary,
    },
    content: {
      // ReasoningContent box: mt-2 rounded-lg, px-4 py-3, max-h-96,
      // bg depth-2/60, border borderColor/50
      marginTop: 8,
      maxHeight: 384,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: tokens.borderSoft,
      backgroundColor: tokens.bgDepth2Soft,
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    scroll: {},
  });
}

export const ThinkingPanel = memo(
  ThinkingPanelImpl,
  (a, b) => a.content === b.content && a.isStreaming === b.isStreaming,
);
