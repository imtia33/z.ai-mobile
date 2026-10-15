/**
 * DelegateRow — the SPECIAL-CASED rendering of a DELEGATE tool call
 * (round 38-b, user: "You are combining delegate calls as tools. Make
 * them special case of tools. Each delegate is a subagent. Under a
 * subagent multiple tools work. Figure that out how and what data is
 * returned.")
 *
 * ROUND 39 (task 39-1b, user: "The agents have underlying series of task.
 * So there should be double tree for that."):
 *   * The delegate's sub-task series renders as a NESTED TREE on the same
 *     rail/elbow geometry the chain steps use (scaled to 14px icons): a
 *     1px rail at the icon column with the mask-gap lineTop/lineBottom
 *     pair, and a curved elbow connector from the dispatch row into the
 *     first sub row. Tree reads: agent root → its steps → Subagent N →
 *     the sub's own tool series.
 *   * Every sub row is PRESSABLE → the reworked ToolDetailModal (round 39
 *     structured inputs/result renderer) with the sub call's arguments,
 *     result (JSON-parsed when serialized), error state and sub call id.
 *   * Rows with an arrived result show a one-line muted preview under the
 *     label (12px, monospace when it looks like a path / URL / JSON).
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
 *     stays available through the detail modal (press the dispatch row).
 */
import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useThemeColor } from 'heroui-native';

import {
  describeToolCall,
  displayableSubToolCalls,
  formatSubAgentStats,
  getToolMeta,
  parseArgs,
  subAgentStats,
  type SubAgentToolCall,
  type ToolCallItem,
  type ToolCallsBlock,
} from '@/lib/blocks';
import { fonts } from '@/constants/tokens';
import { ToolInlineLabel } from './ToolCallCard';
import { ToolDetailModal, type ToolDetail } from './ToolDetailModal';

/** Round-37 parity: a long sub trace scrolls instead of covering the chat
 *  (the chain reasoning cap uses the same value). */
const TRACE_MAX_HEIGHT = 220;

// ─── Result shaping helpers ──────────────────────────────────────────────

/** Serialized-JSON strings become structured values for the detail modal
 *  (ToolDetailModal's own normalizeResult would re-parse anyway — this
 *  just avoids the double-trip for arrays of content items). */
function parseMaybeJson(value: string): unknown {
  const t = value.trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      return JSON.parse(t);
    } catch {
      // fall through — it only looked like JSON
    }
  }
  return value;
}

/** One-line preview of an arrived result — flattened whitespace, capped. */
function previewOf(result: string): string {
  const t = result.replace(/\s+/g, ' ').trim();
  return t.length > 140 ? `${t.slice(0, 139)}…` : t;
}

/** Path / URL / JSON payloads render monospace in the preview (mirrors the
 *  modal's path-like heuristic, tuned for one-liners). */
function looksMono(result: string): boolean {
  const t = result.trim();
  if (!t) return false;
  if (t.startsWith('{') || t.startsWith('[')) return true;
  const first = t.split(/\s+/, 1)[0] ?? '';
  return /^(?:~\/|\.{1,2}\/|\/|[a-zA-Z]:\\)/.test(first) || /^https?:\/\//i.test(first);
}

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
 * detail modal. Round 39: the trace itself is a two-level tree — dispatch
 * row → elbow → sub rows on their own rail — and every sub row presses →
 * its own detail modal.
 */
export function DelegateBody({
  call,
  block,
  index,
  messageDone,
  textSecondary,
  border,
}: DelegateBodyProps) {
  const [detail, setDetail] = useState<ToolDetail | null>(null);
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
          contentContainerStyle={styles.trace}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
        >
          {/* round 39: the dispatch row branches into its sub-task tree —
              curved elbow (ThinkingBox ::after geometry, rail-aligned) */}
          <View style={[styles.elbow, { borderColor: border }]} />
          {visible.map((sub, i) => (
            <SubToolRow
              key={`${sub.id}-${i}`}
              sub={sub}
              isFirst={i === 0}
              isLast={i === visible.length - 1}
              textSecondary={textSecondary}
              border={border}
              onPress={() =>
                setDetail({
                  name: sub.name,
                  label: describeToolCall(sub.name, sub.parsed_arguments),
                  args: sub.parsed_arguments,
                  result: sub.result ? parseMaybeJson(sub.result) : undefined,
                  isError: sub.status === 'error',
                  meta: undefined, // [WAVE66-UI] wire id not shown to users
                })
              }
            />
          ))}
        </ScrollView>
      )}
      <ToolDetailModal detail={detail} onClose={() => setDetail(null)} />
    </View>
  );
}

/**
 * One sub tool call on the nested tree rail. Geometry mirrors the
 * SubagentChain step rows scaled to 14px icons (Amplify ThoughtsPanel):
 * 20px column → 22px row, icon at left 2 / top 4, 1px rail at left 8 with
 * the mask-gap lineTop (0–4) / lineBottom (18–100%) pair; rows touch so
 * the rail reads continuous across the list.
 */
function SubToolRow({
  sub,
  isFirst,
  isLast,
  textSecondary,
  border,
  onPress,
}: {
  sub: SubAgentToolCall;
  isFirst: boolean;
  isLast: boolean;
  textSecondary: string;
  border: string;
  onPress: () => void;
}) {
  // Web D5e status derivation: explicit status wins; a result without one
  // reads as completed.
  const status = sub.status ?? (sub.result ? 'completed' : undefined);
  // Round 39: per-tool glyphs are amplify-icons components (lib/blocks
  // TOOL_META) — render the component, not a glyph-name string.
  // Round 46 (user directive): status rides the GLYPH color — green when the
  // call completed, red on error, neutral otherwise (the old trailing
  // spinner/check/alert glyph is removed; the parent accordion's shimmer
  // header carries the "still working" signal).
  const Glyph = getToolMeta(sub.name).icon;
  const subLabel = describeToolCall(sub.name, sub.parsed_arguments);
  const preview = useMemo(() => (sub.result ? previewOf(sub.result) : ''), [sub.result]);
  const mono = preview ? looksMono(sub.result) : false;
  const [success, danger] = useThemeColor(['success', 'danger']);
  const glyphColor =
    status === 'error' ? danger : status === 'completed' ? success : textSecondary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Tool details: ${subLabel}`}
      onPress={onPress}
      style={styles.subRow}
      hitSlop={{ top: 1, bottom: 1 }}
    >
      {/* rail lines: mask gap behind the 14px icon (scaled ThoughtsPanel) */}
      {!isFirst && <View style={[styles.subLineTop, { backgroundColor: border }]} />}
      {!isLast && <View style={[styles.subLineBottom, { backgroundColor: border }]} />}
      <View style={styles.subIcon}>
        <Glyph size={14} color={glyphColor} />
      </View>
      <View style={styles.subBody}>
        <ToolInlineLabel
          text={subLabel}
          style={[styles.subLabel, { color: textSecondary }]}
        />
        {!!preview && (
          <Text
            numberOfLines={1}
            style={[styles.subPreview, { color: textSecondary }, mono ? styles.subPreviewMono : null]}
          >
            {preview}
          </Text>
        )}
      </View>
    </Pressable>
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
  // subagentToolCallTrace as a TREE: elbow + per-row rails replace the old
  // flat single-indent left-border list (round 39).
  trace: {
    paddingVertical: 2,
  },
  // dispatch row → first sub row connector (ThinkingBox ::after geometry:
  // 1px borderLeft+borderBottom, 6px bottom-left radius) — its vertical leg
  // sits exactly on the sub rows' rail (marginLeft 8 == subLine left 8).
  elbow: {
    width: 8,
    height: 14,
    marginLeft: 8,
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderBottomLeftRadius: 6,
  },
  // rows touch (no container gap) so the rail reads continuous; spacing
  // lives in the row padding (ThoughtsPanel pattern).
  subRow: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'flex-start',
    minHeight: 22,
    paddingVertical: 3,
    paddingLeft: 24,
    paddingRight: 8,
  },
  // 1px rail at left 8 — visible 0–4 above the 14px icon band (top 4–18)
  subLineTop: {
    position: 'absolute',
    left: 8,
    top: 0,
    height: 4,
    width: 1,
  },
  // visible 18–100% below the icon band
  subLineBottom: {
    position: 'absolute',
    left: 8,
    top: 18,
    bottom: 0,
    width: 1,
  },
  // 14px icon at left 2 / top 4 (sits ON the rail, centered in the 22px row)
  subIcon: {
    position: 'absolute',
    left: 2,
    top: 4,
    width: 14,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  subBody: {
    flex: 1,
    gap: 2,
  },
  subLabel: {
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
  // round 39: one-line result preview under rows whose result arrived
  subPreview: {
    fontSize: 12,
    lineHeight: 16,
    opacity: 0.75,
  },
  subPreviewMono: {
    fontFamily: fonts.mono,
    fontSize: 11,
    opacity: 0.9,
  },
});
