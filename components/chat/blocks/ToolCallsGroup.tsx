/**
 * ToolCallsGroup — renders ONE tool_calls content block.
 *
 * Forensics (task 27-a): a block = content[] (OpenAI-style calls, parallel
 * calls are sibling items) + results[] paired BY INDEX; a result's status
 * ("completed" | "error") or its absence decides the loading state
 * (web KO: `!messageDone && status!=='completed' && !=='error'`).
 *
 * Design (HeroUI method): flat timeline rows on the assistant rail — icon
 * chip column with a hairline rail connecting the rows (chain look), label
 * left, status glyph right; group header with soft stat chips when the
 * block carries several calls (web block-mode stats: "Explored N files /
 * N searches / …"). AskUserQuestion calls render as the interactive
 * questionnaire card instead of a row.
 */
import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Chip, useThemeColor } from 'heroui-native';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';

import {
  describeToolCall,
  extractAskUserAnswers,
  extractAskUserQuestions,
  isCallLoading,
  parseArgs,
  resultAt,
  toolGroupStats,
  type ToolCallsBlock,
} from '@/lib/blocks';
import { ToolIconChip, ToolInlineLabel, ToolStatusGlyph } from './ToolCallCard';
import { AskUserQuestionCard } from './AskUserQuestionCard';

export interface ToolCallsGroupProps {
  block: ToolCallsBlock;
  /** The assistant message is done — every call renders terminal. */
  messageDone: boolean;
  /** AskUserQuestion submit/skip → routed to the send path (new user
   *  message, web interrupt_resume v1). */
  onAskSubmit?: (text: string) => void;
  /** Hide the group's own "Ran N tools" header — used when this group is
   *  a step inside a ToolProcessGroup accordion (single header upstream). */
  compact?: boolean;
}

export const ToolCallsGroup = memo(function ToolCallsGroup({
  block,
  messageDone,
  onAskSubmit,
  compact = false,
}: ToolCallsGroupProps) {
  const [muted, separator] = useThemeColor(['muted', 'separator']);
  const calls = Array.isArray(block.content) ? block.content : [];
  if (calls.length === 0) return null;

  const stats = toolGroupStats(calls);

  return (
    <View style={styles.group}>
      {calls.length > 1 && !compact && (
        <View style={styles.headerRow}>
          <Text style={[styles.headerText, { color: muted }]}>
            Ran {calls.length} tool{calls.length === 1 ? '' : 's'}
          </Text>
          {stats.map(s => (
            <Chip key={s.label} size="sm" variant="tertiary" color="default">
              {s.label}
            </Chip>
          ))}
        </View>
      )}
      {calls.map((call, i) => (
        <ToolCallRow
          key={call?.id ?? `call-${i}`}
          block={block}
          index={i}
          isLast={i === calls.length - 1}
          messageDone={messageDone}
          onAskSubmit={onAskSubmit}
          muted={muted}
          separator={separator}
        />
      ))}
    </View>
  );
});
ToolCallsGroup.displayName = 'ToolCallsGroup';

interface RowProps {
  block: ToolCallsBlock;
  index: number;
  isLast: boolean;
  messageDone: boolean;
  onAskSubmit?: (text: string) => void;
  muted: string;
  separator: string;
}

const ToolCallRow = memo(function ToolCallRow({
  block,
  index,
  isLast,
  messageDone,
  onAskSubmit,
  muted,
  separator,
}: RowProps) {
  const call = block.content[index];
  const result = resultAt(block, index);
  const loading = isCallLoading(block, index, messageDone);
  const name = call?.function?.name ?? '';

  // The questionnaire tool renders as its interactive card (pending) or
  // its answers summary card (done) — never as a timeline row.
  if (name === 'AskUserQuestion') {
    const args = parseArgs(call);
    const answers = extractAskUserAnswers(result);
    return (
      <View style={styles.askWrap}>
        <AskUserQuestionCard
          questions={extractAskUserQuestions(args)}
          answers={answers}
          pending={loading || (!messageDone && answers === undefined)}
          onSubmit={text => onAskSubmit?.(text)}
          onSkip={() => onAskSubmit?.('(skipped the questions — continue with your best judgment)')}
        />
      </View>
    );
  }

  const label = name ? describeToolCall(name, parseArgs(call)) : 'Working…';
  const errorText = result?.status === 'error' && typeof result?.content === 'string' ? result.content : '';

  return (
    <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={styles.row}>
      <View style={styles.railCol}>
        <ToolIconChip name={name} tone={loading ? 'accent' : 'default'} />
        {!isLast && <View style={[styles.railLine, { backgroundColor: separator }]} />}
      </View>
      <View style={styles.bodyCol}>
        <ToolInlineLabel text={label} style={[styles.rowLabel, { color: muted }]} />
        {!!errorText && <ErrorLine text={errorText} />}
      </View>
      <ToolStatusGlyph loading={loading} status={result?.status} />
    </Reanimated.View>
  );
});
ToolCallRow.displayName = 'ToolCallRow';

function ErrorLine({ text }: { text: string }) {
  const danger = useThemeColor('danger');
  return (
    <Text style={[styles.errorText, { color: danger }]} numberOfLines={3}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: 2,
    marginBottom: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 6,
    marginLeft: 2,
  },
  headerText: {
    fontSize: 12,
    fontWeight: '500',
    marginRight: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    minHeight: 36,
  },
  railCol: {
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  railLine: {
    width: StyleSheet.hairlineWidth * 2,
    flex: 1,
    marginTop: 4,
    borderRadius: 1,
  },
  bodyCol: {
    flex: 1,
    gap: 2,
    paddingTop: 7,
  },
  rowLabel: {
    fontSize: 13,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 16,
  },
  askWrap: {
    // AskUserQuestion card spans the full rail width (icon column skipped).
    marginLeft: 0,
    marginBottom: 4,
  },
});
