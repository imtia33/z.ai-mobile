/**
 * SubagentChain — the Amplify chain-of-thought block, ported 1:1 to RN
 * (Task 32: "copy the exact visual of the chain of thought block from the
 * amplify project exactly as it is — pixel perfect").
 *
 * SOURCES (Amplify repo, researched verbatim):
 *   app/lib/chat/chain-segments.ts     — chain grouping semantics (Amplify
 *     merges every consecutive reasoning+tool part into ONE chain; round 38
 *     RESTORED that merge for z.ai after round 36's per-agent split — the
 *     user: "Subagent is not reasoning+tool usage. I think we can merge
 *     them now"). See groupChainSegments.
 *   app/components/chat/copilot/ThinkingBox.tsx — header: brain icon 20px +
 *     shiny label 14px + caret (closed → rotate -90°, open → 0°, spring);
 *     auto-expand while streaming, auto-collapse when done, manual toggle
 *     sticks; curved elbow connector below the header (left 5, top 24,
 *     8×16, 1px borders, 6px bottom-left radius).
 *   app/components/chat/copilot/ThoughtsPanel.tsx — steps on a vertical
 *     rail: 20px icons at left 2 / top 7; 1px line at left 11 with a mask
 *     gap behind the icon (visible 0–7, hidden 7–25, visible 25–100%;
 *     first step hidden 0–25, last step visible 0–7 only, only-child none).
 *   app/components/chat/copilot/chat-copilot.module.scss — reasoning step
 *     body 16px textSecondary lh 1.6 (padding 8/12/8/28); spinner row
 *     "Working…" shimmer while active.
 *
 * z.ai ADAPTATIONS (explicit user directives):
 *   - Round 38-c EACH DELEGATE IS ITS OWN SUBAGENT (user: "there is 4
 *     delegation so there should be 4 sub agents. But you are combining all
 *     into one subagent"): groupChainSegments splits the merged run at
 *     every DELEGATE tool call (isDelegateCall — Task-style name or
 *     subagent_type arg; web parity parsed_arguments.subagent_type) and
 *     this component then renders ONE delegate per instance — header
 *     "Subagent N working" / "Subagent N", body = the DelegateBody row.
 *     Plain chains (the main agent's own reasoning + tools) render here
 *     too, with subagentSerial=null and the active tool's doing-label /
 *     "Used N tools" header.
 *   - Round 38-b DELEGATE ROWS (user: "Make them special case of tools.
 *     Each delegate is a subagent. Under a subagent multiple tools work"):
 *     a delegate call renders DelegateBody — dispatch label + sub stats +
 *     the NESTED sub tool trace (web Oo.Task.view = u4e / D5e; sub records
 *     stream on scope:'subagent' keyed by the delegate call's id —
 *     lib/blocks.ts subagent store).
 *   - Tools-only chains link consecutive tools with the same visual; header
 *     = the active tool's doing-label ("Searching the web") / "Used N tools".
 *   - Every tool row is PRESSABLE → HeroUI v3 modal with the call contents.
 *   - TodoWrite rows render their own TodoListCard snapshot in place.
 *   - AskUserQuestion stays OUTSIDE the accordion (blocking questionnaire).
 *
 * ROUND 39 (task 39-1b, user: "The agents have underlying series of task.
 * So there should be double tree for that."):
 *   - The accordion header is the ROOT of the tree: the brain glyph is
 *     replaced by the Amplify AGENT icon (fluent:agents-16-filled — user
 *     directive; amplify-icons module), with a small pulsing activity dot
 *     while the chain streams. "Subagent N" label logic is untouched —
 *     only the glyph changed, so a delegate group reads "agent → Subagent
 *     N → sub-tasks" and a plain chain reads "agent → its own steps".
 *   - The delegate's sub-task series inside DelegateBody is now a nested
 *     tree on the same rail/elbow geometry (DelegateRow) — the second
 *     level of the double tree.
 */
import React, { memo, useMemo, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated';

import type { ContentBlock } from '@/lib/types';
import {
  describeToolCall,
  extractAskUserAnswers,
  extractAskUserQuestions,
  getToolMeta,
  isCallLoading,
  isDelegateCall,
  isTodoToolName,
  isToolCallsBlock,
  parseArgs,
  resultAt,
  type ToolCallsBlock,
} from '@/lib/blocks';
import { AgentIcon, WrenchIcon } from '@/components/icons/amplify-icons';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer';
import { getAmplifyTokens } from '../markdown/amplifyTokens';
import { Shimmer } from '../markdown/ThinkingPanel';
import { ToolStatusGlyph } from './ToolCallCard';
import { AskUserQuestionCard } from './AskUserQuestionCard';
import { DelegateBody } from './DelegateRow';
import { ToolDetailModal, type ToolDetail } from './ToolDetailModal';

// ─── Active-label map (Amplify TOOL_PENDING_LABELS semantics) ────────────

const PENDING_LABELS: Array<[RegExp, string]> = [
  [/search|msearch/i, 'Searching the web'],
  [/visit|open|click|fetch/i, 'Reading web page'],
  [/^(read|ls|glob|grep)$/i, 'Reading files'],
  [/write|edit|apply_edits/i, 'Editing file'],
  [/bash|python|exec|command/i, 'Running command'],
  [/todo/i, 'Updating plan'],
  [/task|agent/i, 'Running subagent'],
  [/ask/i, 'Asking for input'],
];

function pendingLabel(name: string): string {
  for (const [re, label] of PENDING_LABELS) if (re.test(name)) return label;
  return 'Working…';
}

// ─── Steps (ThoughtsPanel flatten) ───────────────────────────────────────

type Step =
  | { kind: 'reasoning'; text: string; key: string }
  | { kind: 'tool'; block: ToolCallsBlock; index: number; key: string };

function flattenSteps(parts: ContentBlock[]): { steps: Step[]; askBlocks: ToolCallsBlock[] } {
  const steps: Step[] = [];
  const askBlocks: ToolCallsBlock[] = [];
  parts.forEach((part, pi) => {
    if (part.type === 'reasoning' && typeof part.content === 'string' && part.content) {
      steps.push({ kind: 'reasoning', text: part.content, key: `r-${pi}` });
      return;
    }
    if (isToolCallsBlock(part)) {
      const calls = Array.isArray(part.content) ? part.content : [];
      calls.forEach((call, ci) => {
        if (call?.function?.name === 'AskUserQuestion') {
          askBlocks.push(part);
          return;
        }
        // Web parity (defensive): TodoWrite/TodoRead never appear as tool
        // rows — groupChainSegments already splits them out upstream into
        // always-open plan cards; this guard covers any direct reuse.
        if (isTodoToolName(call?.function?.name ?? '')) return;
        steps.push({ kind: 'tool', block: part, index: ci, key: call?.id ?? `t-${pi}-${ci}` });
      });
    }
  });
  return { steps, askBlocks };
}

// ─── Spinning icon (i-ph:spinner-gap — 1s linear infinite) ──────────────

function SpinningIcon({ color }: { color: string }) {
  const [spin] = useState(() => new Animated.Value(0));
  React.useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);
  const style = {
    transform: [
      {
        rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
      },
    ],
  };
  return (
    <Animated.View style={style}>
      <MaterialCommunityIcons name="loading" size={20} color={color} />
    </Animated.View>
  );
}

// Round 39: the header agent icon gets a small pulsing activity dot while
// the chain streams — calm "working" signal, no spinner churn on the root.
function PulsingDot({ color }: { color: string }) {
  const [pulse] = useState(() => new Animated.Value(0.35));
  React.useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.35, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return <Animated.View style={[styles.agentDot, { backgroundColor: color, opacity: pulse }]} />;
}

// ─── Component ───────────────────────────────────────────────────────────

export interface SubagentChainProps {
  parts: ContentBlock[];
  /** 1-based serial — non-null ONLY for a round-38-c delegate group (one
   *  delegate call = one "Subagent N" accordion); plain chains pass null. */
  subagentSerial: number | null;
  /** The chain is the message's LAST group and the message streams. */
  active: boolean;
  messageDone: boolean;
  onAskSubmit?: (text: string) => void;
}

const CHEVRON_TIMING = { duration: 200, easing: Easing.out(Easing.cubic) };

// Round 37 (user: "even in chain the reasoning contents should have a max
// height cap so that we dont cover long part just by opening it"): a chain
// reasoning step scrolls past this height instead of pushing the whole chat
// off-screen when the accordion opens. (The reasoning-ONLY ThoughtProcess
// panel already caps its own scroll at 306 — ThinkingPanel.)
const REASONING_MAX_HEIGHT = 220;

function SubagentChainImpl({ parts, subagentSerial, active, messageDone, onAskSubmit }: SubagentChainProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = useMemo(() => getAmplifyTokens(isDark), [isDark]);

  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  // ThinkingBox semantics: auto-EXPAND while streaming, auto-COLLAPSE when
  // done, a manual toggle wins and sticks.
  const isOpen = active ? userOpen !== false : userOpen === true;

  const [detail, setDetail] = useState<ToolDetail | null>(null);

  const { steps, askBlocks } = useMemo(() => flattenSteps(parts), [parts]);

  const toolCount = useMemo(
    () => steps.filter((s) => s.kind === 'tool').length,
    [steps],
  );

  // First still-loading tool drives the active header label (Amplify
  // getActiveChainLabel → TOOL_PENDING_LABELS).
  const activeToolName = useMemo(() => {
    if (!active) return undefined;
    for (const s of steps) {
      if (s.kind !== 'tool') continue;
      if (isCallLoading(s.block, s.index, messageDone)) {
        return s.block.content[s.index]?.function?.name ?? '';
      }
    }
    return undefined;
  }, [active, steps, messageDone]);

  // ThinkingBox header label — 14px, shiny while active.
  let labelText: string;
  if (subagentSerial != null) {
    labelText = active ? `Subagent ${subagentSerial} working` : `Subagent ${subagentSerial}`;
  } else if (active) {
    labelText = activeToolName ? pendingLabel(activeToolName) : 'Working…';
  } else {
    labelText = `Used ${toolCount} tool${toolCount === 1 ? '' : 's'}`;
  }

  // Crash-safe caret rotation (useDerivedValue numeric → stringified DEG).
  const chevronRotation = useDerivedValue(() => withTiming(isOpen ? 0 : -90, CHEVRON_TIMING));
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronRotation.value}deg` }],
  }));

  if (steps.length === 0 && askBlocks.length === 0) return null;

  const header = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={isOpen ? 'Collapse tool activity' : 'Expand tool activity'}
      onPress={() => setUserOpen(!isOpen)}
      style={styles.headerButton}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
    >
      {/* Round 40 (user: "something is indicating some consecutive tool
          usages and thinking as a subagent, but subagent is when we only
          see delegation — that is wrong"): the AgentIcon badge belongs to
          REAL subagents ONLY (subagentSerial != null — one per delegate
          call). The main agent's own tool+thinking chains wear a tools
          glyph so a plain run never reads as "Subagent". */}
      <View style={styles.agentBadge}>
        {subagentSerial != null ? (
          <AgentIcon size={20} color={tokens.textSecondary} />
        ) : (
          <MaterialCommunityIcons name="tools" size={18} color={tokens.textSecondary} />
        )}
        {active && <PulsingDot color={tokens.textSecondary} />}
      </View>
      {active ? (
        <Shimmer duration={1}>
          <Text style={[styles.headerLabel, { color: tokens.textSecondary }]}>{labelText}</Text>
        </Shimmer>
      ) : (
        <Text style={[styles.headerLabel, { color: tokens.textSecondary }]}>{labelText}</Text>
      )}
      {/* i-ph:caret-down-bold — closed rotates -90° (Amplify chevron) */}
      <Reanimated.View style={chevronStyle}>
        <MaterialCommunityIcons name="chevron-down" size={16} color={tokens.textSecondary} />
      </Reanimated.View>
    </Pressable>
  );

  const lastStep = steps.length - 1;

  return (
    <View style={styles.root}>
      {header}

      {isOpen && (
        <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
          {/* the curved elbow connector (ThinkingBox ::after) */}
          <View style={[styles.elbow, { borderColor: tokens.border }]} />

          <View style={styles.list}>
            {steps.map((step, i) => {
              const isFirst = i === 0;
              const isLast = i === lastStep;
              if (step.kind === 'reasoning') {
                return (
                  <View key={step.key} style={styles.stepRow}>
                    {/* rail line: mask gap behind the 20px icon */}
                    {!isFirst && <View style={[styles.lineTop, { backgroundColor: tokens.border }]} />}
                    {!isLast && <View style={[styles.lineBottom, { backgroundColor: tokens.border }]} />}
                    <View style={[styles.stepIcon, { top: 7, left: 2 }]}>
                      <MaterialCommunityIcons name="book-open" size={20} color={tokens.textSecondary} />
                    </View>
                    <View style={styles.reasoningBody}>
                      {/* Round 37: max-height cap — long reasoning scrolls
                          inside its step instead of covering the screen. */}
                      <ScrollView
                        style={styles.reasoningScroll}
                        nestedScrollEnabled
                        showsVerticalScrollIndicator={false}
                      >
                        <MarkdownRenderer
                          content={step.text}
                          streaming={active && isLast}
                          variant="reasoning"
                        />
                      </ScrollView>
                    </View>
                  </View>
                );
              }
              const call = step.block.content[step.index];
              const name = call?.function?.name ?? '';
              const args = parseArgs(call);
              const result = resultAt(step.block, step.index);
              const loading = isCallLoading(step.block, step.index, messageDone);
              const isError = result?.status === 'error';
              const label = name ? describeToolCall(name, args) : 'Working…';
              // Round 38-b: a DELEGATE call is a SPECIAL CASE of a tool —
              // the subagent row (web Oo.Task.view = u4e): dispatch label,
              // sub stats, nested sub tool trace. Everything else keeps the
              // generic row.
              const isDelegate = isDelegateCall(name, args);
              // Round 39: tool glyphs are amplify-icons components (lib/
              // blocks TOOL_META); unknown-tool fallback = the WrenchIcon.
              const Glyph = name ? getToolMeta(name).icon : WrenchIcon;
              return (
                <Pressable
                  key={step.key}
                  accessibilityRole="button"
                  accessibilityLabel={`Tool details: ${label}`}
                  onPress={() =>
                    setDetail({
                      name,
                      label,
                      args,
                      result: result?.content_items ?? result?.content,
                      isError: isError === true,
                      meta: call?.id ? String(call.id) : undefined,
                    })
                  }
                  style={styles.stepRow}
                >
                  {!isFirst && <View style={[styles.lineTop, { backgroundColor: tokens.border }]} />}
                  {!isLast && <View style={[styles.lineBottom, { backgroundColor: tokens.border }]} />}
                  <View style={[styles.stepIcon, { top: 7, left: 2 }]}>
                    <Glyph size={20} color={isError ? tokens.iconError : tokens.textSecondary} />
                  </View>
                  <View style={styles.toolBody}>
                    {isDelegate ? (
                      <DelegateBody
                        call={call}
                        block={step.block}
                        index={step.index}
                        messageDone={messageDone}
                        textSecondary={tokens.textSecondary}
                        border={tokens.border}
                      />
                    ) : (
                      <Text style={[styles.toolLabel, { color: tokens.textSecondary }]} numberOfLines={1}>
                        {label}
                      </Text>
                    )}
                  </View>
                  <View style={styles.glyph}>
                    <ToolStatusGlyph loading={loading} status={result?.status} />
                  </View>
                </Pressable>
              );
            })}

            {/* i-ph:spinner-gap "Working…" row while the chain is active */}
            {active && (
              <View style={styles.stepRow}>
                {steps.length > 0 && <View style={[styles.lineBottom, { backgroundColor: tokens.border }]} />}
                <View style={[styles.stepIcon, { top: 7, left: 2 }]}>
                  <SpinningIcon color={tokens.textSecondary} />
                </View>
                <View style={styles.toolBody}>
                  <Shimmer duration={1}>
                    <Text style={[styles.workingLabel, { color: tokens.textSecondary }]}>Working…</Text>
                  </Shimmer>
                </View>
              </View>
            )}
          </View>
        </Reanimated.View>
      )}

      {/* AskUserQuestion cards stay outside the accordion */}
      {askBlocks.map((b, i) => {
        const answers = extractAskUserAnswers(resultAt(b, b.content.findIndex((c) => c?.function?.name === 'AskUserQuestion')));
        return (
          <View key={`ask-${i}`} style={styles.askWrap}>
            <AskUserQuestionCard
              questions={extractAskUserQuestions(parseArgs(b.content.find((c) => c?.function?.name === 'AskUserQuestion')))}
              answers={answers}
              pending={!messageDone && answers === undefined}
              onSubmit={onAskSubmit}
              onSkip={() => onAskSubmit?.('(skipped the questions — continue with your best judgment)')}
            />
          </View>
        );
      })}

      <ToolDetailModal detail={detail} onClose={() => setDetail(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    // .chatThinkingBox margin-bottom 14px — round-36 "reduce vertical line space" supersedes: 14→10
    marginBottom: 10,
  },
  // headerButton: inline-flex align-center gap-6px, 14px label
  headerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  headerLabel: {
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  // round 39: 20px box anchoring the agent icon + its activity dot
  agentBadge: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  agentDot: {
    position: 'absolute',
    right: -2,
    bottom: -1,
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  // ThinkingBox ::after — the curved elbow (left 5, 8×16, 1px bl+bb, r6)
  elbow: {
    width: 8,
    height: 16,
    marginLeft: 5,
    borderLeftWidth: 1,
    borderBottomWidth: 1,
    borderBottomLeftRadius: 6,
  },
  list: {
    marginLeft: 5,
  },
  stepRow: {
    position: 'relative',
    minHeight: 36,
  },
  // 1px rail at left 11 — visible 0–7 above the icon band
  lineTop: {
    position: 'absolute',
    left: 11,
    top: 0,
    height: 7,
    width: 1,
  },
  // visible 25–100 below the icon band
  lineBottom: {
    position: 'absolute',
    left: 11,
    top: 25,
    bottom: 0,
    width: 1,
  },
  // 20px icon at left 2 / top 7 (sits ON the rail)
  stepIcon: {
    position: 'absolute',
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  // reasoning step: 8/12/8/28 padding, 16px textSecondary — round-36 "reduce
  // vertical line space" supersedes: vertical padding 8→4 (horizontal kept).
  // Rail-mask math: row height = 4 + one 25px reasoning line + 4 = 33px
  // (stepRow minHeight 36 applies anyway) ≥ lineBottom top:25 → the mask gap
  // behind the 20px icon (top 7, band 7–27) stays correct; no rail change.
  reasoningBody: {
    paddingLeft: 28,
    paddingTop: 4,
    paddingBottom: 4,
    paddingRight: 12,
  },
  // Round 37: cap + scroll for chain reasoning steps. Short reasoning keeps
  // its natural height (ScrollView grows to content ≤ cap) — only long runs
  // scroll, so the rail-mask geometry (row ≥ 36 ≥ lineBottom top:25) is
  // unchanged for every existing short step.
  reasoningScroll: {
    maxHeight: REASONING_MAX_HEIGHT,
  },
  // tool step: 4px vertical padding, 28px left, status glyph right — round-36
  // "reduce vertical line space" supersedes: vertical padding 8→6 (row stays
  // ≥ 6+20+6 = 32, clamped by stepRow minHeight 36 ≥ 25 → rail mask intact).
  toolBody: {
    flex: 1,
    paddingLeft: 28,
    paddingTop: 6,
    paddingBottom: 6,
    paddingRight: 8,
    gap: 6,
  },
  toolLabel: {
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  workingLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  glyph: {
    position: 'absolute',
    right: 0,
    top: 9,
  },
  askWrap: {
    // round-36 "reduce vertical line space": 4/4 → 2/2
    marginTop: 2,
    marginBottom: 2,
  },
});

export const SubagentChain = memo(
  SubagentChainImpl,
  (a, b) =>
    a.parts === b.parts &&
    a.subagentSerial === b.subagentSerial &&
    a.active === b.active &&
    a.messageDone === b.messageDone &&
    a.onAskSubmit === b.onAskSubmit,
);
SubagentChain.displayName = 'SubagentChain';
