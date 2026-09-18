/**
 * ToolProcessGroup — consecutive tool_calls content blocks collapsed into
 * ONE accordion on the assistant rail (user directive: "consecutive tool
 * usage combine them into one single block and make them like thought
 * process which can be opened for extraction").
 *
 * Semantics = ThinkingPanel's (web h8 pattern):
 *   - forced OPEN while the message streams (live tool progress visible),
 *   - auto-COLLAPSED when the message finishes,
 *   - a manual toggle wins and sticks,
 *   - collapsed done state shows the compact "Used N tools" header,
 *   - expanded shows the full per-tool timeline (ToolCallsGroup rows) —
 *     the "extraction" surface.
 *
 * Visual = the tool family (ToolCallsGroup/ToolCallCard), not the thought
 * family: ToolIconChip + muted label + chevron; crash-safe chevron rotation
 * (useDerivedValue numeric → stringified DEG — never a withTiming object
 * inside a template literal, the Task-29 stod root cause).
 *
 * AskUserQuestion cards stay OUTSIDE the accordion: the questionnaire is a
 * blocking interactive surface and must remain visible/answerable even when
 * the tool run is collapsed.
 */
import React, { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useThemeColor } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, { FadeIn, FadeOut, useAnimatedStyle, useDerivedValue, withTiming, Easing } from 'react-native-reanimated';

import type { ToolCallsBlock } from '@/lib/blocks';
import { ToolCallsGroup } from './ToolCallsGroup';
import { ToolIconChip } from './ToolCallCard';
import { Shimmer } from '../markdown/ThinkingPanel';

export interface ToolProcessGroupProps {
  /** Consecutive tool_calls blocks (chain-grouped upstream). */
  blocks: ToolCallsBlock[];
  /** The assistant message is done — every call renders terminal. */
  messageDone: boolean;
  /** The enclosing assistant message is still streaming. */
  isStreaming?: boolean;
  /** AskUserQuestion submit/skip → routed to the send path. */
  onAskSubmit?: (text: string) => void;
}

function blockCalls(block: ToolCallsBlock) {
  return Array.isArray(block.content) ? block.content : [];
}

function blockHasAsk(block: ToolCallsBlock): boolean {
  return blockCalls(block).some((c) => c?.function?.name === 'AskUserQuestion');
}

const CHEVRON_TIMING = { duration: 200, easing: Easing.out(Easing.cubic) };

function ToolProcessGroupImpl({ blocks, messageDone, isStreaming = false, onAskSubmit }: ToolProcessGroupProps) {
  const [muted, separator] = useThemeColor(['muted', 'separator']);
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const isOpen = isStreaming ? userOpen !== false : userOpen === true;

  // AskUserQuestion blocks bypass the accordion (blocking questionnaire).
  const { runBlocks, askBlocks } = useMemo(() => {
    const run: ToolCallsBlock[] = [];
    const ask: ToolCallsBlock[] = [];
    for (const b of blocks) (blockHasAsk(b) ? ask : run).push(b);
    return { runBlocks: run, askBlocks: ask };
  }, [blocks]);

  const totalCalls = useMemo(
    () => runBlocks.reduce((n, b) => n + blockCalls(b).length, 0),
    [runBlocks],
  );

  const chevronRotation = useDerivedValue(() => withTiming(isOpen ? 180 : 0, CHEVRON_TIMING));
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronRotation.value}deg` }],
  }));

  if (blocks.length === 0) return null;

  const askCards = askBlocks.length > 0 && (
    <>
      {askBlocks.map((b, i) => (
        <ToolCallsGroup
          key={`ask-${i}`}
          block={b}
          messageDone={messageDone}
          onAskSubmit={onAskSubmit}
        />
      ))}
    </>
  );

  // Pure questionnaire run — no collapsible chrome around it.
  if (runBlocks.length === 0 || totalCalls === 0) {
    return <View style={styles.root}>{askCards}</View>;
  }

  const label = isStreaming ? (
    <Shimmer duration={1}>
      <Text style={[styles.label, { color: muted }]}>Running tools...</Text>
    </Shimmer>
  ) : (
    <Text style={[styles.label, { color: muted }]}>
      Used {totalCalls} tool{totalCalls === 1 ? '' : 's'}
    </Text>
  );

  return (
    <View style={styles.root}>
      {/* Accordion header — chip + label + rotating chevron */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isOpen ? 'Collapse tool activity' : 'Expand tool activity'}
        onPress={() => setUserOpen(!isOpen)}
        style={styles.trigger}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <ToolIconChip name={blockCalls(runBlocks[0])[0]?.function?.name ?? ''} tone={isStreaming ? 'accent' : 'default'} size={22} />
        {label}
        <Reanimated.View style={chevronStyle}>
          <MaterialCommunityIcons name="chevron-down" size={16} color={muted} />
        </Reanimated.View>
      </Pressable>

      {isOpen && (
        <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
          <View style={[styles.body, { borderLeftColor: separator }]}>
            {runBlocks.map((b, i) => (
              <ToolCallsGroup
                key={`run-${i}`}
                block={b}
                compact
                messageDone={messageDone}
                onAskSubmit={onAskSubmit}
              />
            ))}
          </View>
        </Reanimated.View>
      )}

      {askCards}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    marginBottom: 8,
  },
  // 44pt-class touch target via hitSlop, chip+label+chevron row
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 2,
    paddingVertical: 5,
  },
  label: {
    fontSize: 13,
    fontWeight: '500',
    flexShrink: 1,
  },
  // Expanded timeline — hairline rail ties it to the header chip
  body: {
    marginLeft: 12,
    paddingLeft: 10,
    borderLeftWidth: StyleSheet.hairlineWidth * 2,
    paddingTop: 2,
  },
});

export const ToolProcessGroup = memo(
  ToolProcessGroupImpl,
  (a, b) =>
    a.blocks === b.blocks &&
    a.messageDone === b.messageDone &&
    a.isStreaming === b.isStreaming &&
    a.onAskSubmit === b.onAskSubmit,
);
ToolProcessGroup.displayName = 'ToolProcessGroup';
