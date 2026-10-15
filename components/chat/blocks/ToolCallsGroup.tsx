/**
 * ToolCallsGroup — renders ONE tool_calls content block.
 *
 * Forensics (task 27-a): a block = content[] (OpenAI-style calls, parallel
 * calls are sibling items) + results[] paired BY INDEX; a result's status
 * ("completed" | "error") or its absence decides the loading state
 * (web KO: `!messageDone && status!=='completed' && !=='error'`).
 *
 * Task 32: rows are PRESSABLE → HeroUI v3 modal with the call contents
 * ("make the tools pressable so that when we click on it a dialogue from
 * hero ui pops up and we can see the contents"). TodoWrite rows render
 * their own TodoListCard snapshot ("the plan old state at a specific place
 * of the message and the new state at another new specific place").
 */
import React, { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Chip, useThemeColor } from 'heroui-native';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';

import {
  askUserArgsComplete,
  askUserQuestionsOf,
  describeToolCall,
  extractAskUserAnswers,
  isCallLoading,
  isDelegateCall,
  parseArgs,
  resultAt,
  statusTone,
  toolGroupStats,
  type AskUserAnswer,
  type ToolCallsBlock,
} from '@/lib/blocks';
import { ToolIconChip, ToolInlineLabel } from './ToolCallCard';
import { TextShimmer } from '../TextShimmer';
import { AskUserQuestionCard, type AskUserCallRef } from './AskUserQuestionCard';
import { DelegateBody } from './DelegateRow';
import { ToolDetailModal, type ToolDetail } from './ToolDetailModal';

export interface ToolCallsGroupProps {
  block: ToolCallsBlock;
  /** The assistant message is done — every call renders terminal. */
  messageDone: boolean;
  /** [WAVE64-askUser] AskUserQuestion answer/skip → the interrupt-resume
   *  send path (handleAskUserResume), carrying the parked call identity. */
  messageId?: string;
  onAskSubmit?: (answers: AskUserAnswer[], ref: AskUserCallRef) => void;
  onAskSkip?: (ref: AskUserCallRef) => void;
  /** Hide the group's own "Ran N tools" header — used when this group is
   *  a step inside a SubagentChain accordion (single header upstream). */
  compact?: boolean;
}

export const ToolCallsGroup = memo(function ToolCallsGroup({
  block,
  messageDone,
  messageId,
  onAskSubmit,
  onAskSkip,
  compact = false,
}: ToolCallsGroupProps) {
  const [muted, separator] = useThemeColor(['muted', 'separator']);
  const [detail, setDetail] = useState<ToolDetail | null>(null);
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
          messageId={messageId}
          onAskSubmit={onAskSubmit}
          onAskSkip={onAskSkip}
          onPress={setDetail}
          muted={muted}
          separator={separator}
        />
      ))}
      <ToolDetailModal detail={detail} onClose={() => setDetail(null)} />
    </View>
  );
});
ToolCallsGroup.displayName = 'ToolCallsGroup';

interface RowProps {
  block: ToolCallsBlock;
  index: number;
  isLast: boolean;
  messageDone: boolean;
  messageId?: string;
  onAskSubmit?: (answers: AskUserAnswer[], ref: AskUserCallRef) => void;
  onAskSkip?: (ref: AskUserCallRef) => void;
  onPress?: (detail: ToolDetail) => void;
  muted: string;
  separator: string;
}

const ToolCallRow = memo(function ToolCallRow({
  block,
  index,
  isLast,
  messageDone,
  messageId,
  onAskSubmit,
  onAskSkip,
  onPress,
  muted,
  separator,
}: RowProps) {
  const call = block.content[index];
  const result = resultAt(block, index);
  const loading = isCallLoading(block, index, messageDone);
  const name = call?.function?.name ?? '';

  // The questionnaire tool renders as its interactive card (pending) or
  // its answers summary card (done) — never as a timeline row.
  // [WAVE64-askUser] askUserQuestionsOf = LIVE partial scan while the
  // arguments stream (web s4 $.questions.* parity — the card fills in as
  // each question object closes). The structured callbacks carry the
  // parked call identity for the interrupt-resume send.
  if (name === 'AskUserQuestion') {
    const answers = extractAskUserAnswers(result);
    const toolCallId = call?.id ? String(call.id) : '';
    const ref: AskUserCallRef = { messageId: messageId ?? '', toolCallId };
    const interactive = !!onAskSubmit && !!onAskSkip && toolCallId && !!messageId;
    return (
      <View style={styles.askWrap}>
        <AskUserQuestionCard
          questions={askUserQuestionsOf(call)}
          answers={answers}
          pending={loading || (!messageDone && answers === undefined)}
          argsComplete={askUserArgsComplete(call)}
          callRef={interactive ? ref : null}
          onSubmit={interactive ? onAskSubmit : undefined}
          onSkip={interactive ? onAskSkip : undefined}
        />
      </View>
    );
  }

  const args = parseArgs(call);
  const label = name ? describeToolCall(name, args) : 'Working…';
  const errorText = result?.status === 'error' && typeof result?.content === 'string' ? result.content : '';
  // Round 38-b: a DELEGATE call is a SPECIAL CASE of a tool — subagent row
  // (dispatch label + sub stats + nested sub tool trace, web Oo.Task.view).
  const isDelegate = isDelegateCall(name, args);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Tool details: ${label}`}
      onPress={() =>
        onPress?.({
          name,
          label,
          args,
          result: result?.content_items ?? result?.content,
          isError: result?.status === 'error',
          meta: undefined, // [WAVE66-UI] wire id not shown to users
        })
      }
    >
      <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={styles.row}>
        <View style={styles.railCol}>
          {/* Round 46: the chip's tone IS the status — accent while running,
              green completed, red failed (statusTone). The old trailing
              spinner/check/alert glyph is gone per the user's directive. */}
          <ToolIconChip name={name} tone={statusTone(result?.status, loading)} />
          {!isLast && <View style={[styles.railLine, { backgroundColor: separator }]} />}
        </View>
        <View style={styles.bodyCol}>
          {isDelegate ? (
            <DelegateBody
              call={call}
              block={block}
              index={index}
              messageDone={messageDone}
              textSecondary={muted}
              border={separator}
            />
          ) : loading ? (
            // W3-SHIM: in-flight rows shimmer their status text (desktop
            // ToolCallsGroup.tsx:219 — rowLabel geometry 13px rides the
            // style, the sweep owns the color via its zinc pair); settled
            // rows stay static. Round-46 tone chip keeps riding the icon.
            <TextShimmer style={styles.rowLabel}>{label}</TextShimmer>
          ) : (
            <ToolInlineLabel text={label} style={[styles.rowLabel, { color: muted }]} />
          )}
          {!!errorText && <ErrorLine text={errorText} />}
        </View>
      </Reanimated.View>
    </Pressable>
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
    // Round 46 (user: "chained tool-call box margins are fine, the SINGLE
    // tool call needs top margin"): the chain card roots at marginTop 8 —
    // this flat single-row path now matches it so a lone tool call doesn't
    // glue to the content above.
    marginTop: 8,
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
    gap: 6,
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
