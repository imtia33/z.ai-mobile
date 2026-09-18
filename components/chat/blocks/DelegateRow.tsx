/**
 * DelegateRow — the SPECIAL-CASED rendering of a DELEGATE tool call
 * (round 38-b, user: "You are combining delegate calls as tools. Make
 * them special case of tools. Each delegate is a subagent. Under a
 * subagent multiple tools work. Figure that out how and what data is
 * returned.")
 *
 * WEB PARITY (zipdocs/z.ai/index-BjHUnlhR.js — researched, not assumed):
 *   * The Task tool renders through a DEDICATED view — the tool map has
 *     `Task:{showArguments,showPreviewButton,showResults,view:u4e}`, i.e.
 *     the web never shows a delegate as the generic tool row either.
 *   * u4e reads `sub_agent_messages[data.metadata.id]` — the delegate
 *     call's id IS the task_id — filters `type==="tool_call"` entries
 *     (TodoWrite/TodoRead excluded) and renders D5e:
 *       - stats header from y5e/MW: "Explored N files · N searches ·
 *         Wrote N files · Ran N commands" (0-buckets omitted),
 *       - while the sub runs: ONLY the newest sub tool call, spinner when
 *         it has no result yet,
 *       - when done: the FULL sub tool list (subagentToolCallTrace —
 *         indented with a left rail).
 *   * Sub tool rows use the SAME per-tool display value as main rows
 *     (Oo[name].getDisplayValue / first-arg fallback) — here:
 *     describeToolCall.
 *   * The delegate's own tool_response result (the sub's final report)
 *     stays available through the detail modal (press → ToolDetailModal).
 */
import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import {
  describeToolCall,
  displayableSubToolCalls,
  formatSubAgentStats,
  getToolMeta,
  isCallLoading,
  parseArgs,
  subAgentStats,
  type SubAgentToolCall,
  type ToolCallItem,
  type ToolCallsBlock,
} from '@/lib/blocks';
import { ToolInlineLabel, ToolStatusGlyph } from './ToolCallCard';

/** Round-37 parity: a long sub trace scrolls instead of covering the chat
 *  (the chain reasoning cap uses the same value). */
const TRACE_MAX_HEIGHT = 220;

export interface DelegateBodyProps {
  call: ToolCallItem | undefined;
  /** The owning tool_calls block (for the loading rule). */
  block: ToolCallsBlock;
  index: number;
  messageDone: boolean;
  /** Label/muted color of the surrounding surface. */
  textSecondary: string;
  /** Rail/border color of the surrounding surface. */
  border: string;
}

/**
 * The delegate's body: dispatch label + sub stats + the nested sub tool
 * trace. Each surface (a round-38-c SubagentChain delegate accordion, a
 * ToolCallsGroup row) keeps its own icon/rail/glyph geometry and presses →
 * detail modal.
 */
export function DelegateBody({
  call,
  block,
  index,
  messageDone,
  textSecondary,
  border,
}: DelegateBodyProps) {
  const name = call?.function?.name ?? '';
  const args = parseArgs(call);
  const label = name ? describeToolCall(name, args) : 'Working…';

  const rec = call?.sub_agents?.[0];
  const subs = useMemo(() => displayableSubToolCalls(rec), [rec]);
  const statsText = useMemo(() => {
    if (!rec || subs.length === 0) return '';
    return formatSubAgentStats(subAgentStats(subs.map((c) => c.name)));
  }, [rec, subs]);

  // Web D5e: while the sub runs, ONLY the newest call renders (live row,
  // spinner while its result is pending); once done, the full trace.
  const visible = useMemo(
    () => (rec && !rec.done ? subs.slice(-1) : subs),
    [rec, subs],
  );

  return (
    <View style={styles.body}>
      <ToolInlineLabel text={label} style={[styles.label, { color: textSecondary }]} />
      {statsText ? (
        <Text style={[styles.stats, { color: textSecondary }]} numberOfLines={1}>
          {statsText}
        </Text>
      ) : null}
      {visible.length > 0 && (
        <ScrollView
          style={styles.traceScroll}
          contentContainerStyle={[styles.trace, { borderColor: border }]}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          {visible.map((sub) => (
            <SubToolRow key={sub.id} sub={sub} subDone={rec?.done === true} textSecondary={textSecondary} />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function SubToolRow({
  sub,
  subDone,
  textSecondary,
}: {
  sub: SubAgentToolCall;
  subDone: boolean;
  textSecondary: string;
}) {
  // Web D5e live row: spinner while the call has no result (and the sub
  // hasn't finished); error glyph on error; check otherwise.
  const status = sub.status ?? (sub.result ? 'completed' : undefined);
  const loading = !sub.result && !subDone && status !== 'error';
  return (
    <View style={styles.subRow}>
      <MaterialCommunityIcons
        name={getToolMeta(sub.name).icon}
        size={14}
        color={textSecondary}
      />
      <ToolInlineLabel
        text={describeToolCall(sub.name, sub.parsed_arguments)}
        style={[styles.subLabel, { color: textSecondary }]}
      />
      <View style={styles.subGlyph}>
        <ToolStatusGlyph loading={loading} status={status} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 4,
  },
  label: {
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  stats: {
    fontSize: 12,
    lineHeight: 16,
    opacity: 0.75,
  },
  traceScroll: {
    // grows to content ≤ cap — only long traces scroll (round-37 pattern).
    maxHeight: TRACE_MAX_HEIGHT,
  },
  // subagentToolCallTrace: indented under the label with a left rail.
  trace: {
    marginLeft: 28,
    paddingLeft: 10,
    borderLeftWidth: 1,
    paddingVertical: 2,
    gap: 4,
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 22,
    paddingRight: 8,
  },
  subLabel: {
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
  subGlyph: {
    marginLeft: 'auto',
  },
});
