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
 *     directive; amplify-icons module). "Subagent N" label logic is
 *     untouched — only the glyph changed, so a delegate group reads
 *     "agent → Subagent N → sub-tasks" and a plain chain reads
 *     "agent → its own steps". (The round-39 pulsing activity dot was
 *     removed in a later round — user: no pulsing dot on the header.)
 *   - The delegate's sub-task series inside DelegateBody is now a nested
 *     tree on the same rail/elbow geometry (DelegateRow) — the second
 *     level of the double tree.
 *
 * [I18 — Windows W3-SHIM + rail-semantics port (A12 findings #3/#4/#5/#6)]:
 *   - selfActive: per-delegate running state derived from the delegate's
 *     OWN tool_response (Windows SubagentChain.tsx:230-253) — fixes parallel
 *     subagents all reading "finished" except the last.
 *   - Rail connector semantics: a segment renders only FROM a settled node;
 *     the active working row keeps NO trailing line, and the loader row gets
 *     an incoming rail only when the last step is settled (no dangling
 *     connector below the spinner — the reported bug Windows fixed).
 *   - Running text (header label, in-flight tool labels, "Working…") renders
 *     through TextShimmer — ONE shimmer language across all running text.
 */
import React, { memo, useMemo, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import Reanimated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useDerivedValue, withTiming } from 'react-native-reanimated';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { AgentIcon, BrainIcon, ZapIcon } from '@/components/icons/amplify-icons';
import { resolveScheme, theme } from '@/constants/tokens';
import {
    askUserArgsComplete,
    askUserQuestionsOf,
    describeToolCall,
    extractAskUserAnswers,
    getToolMeta,
    isCallLoading,
    isDelegateCall,
    isTodoToolName,
    isToolCallsBlock,
    parseArgs,
    resultAt,
    type AskUserAnswer,
    type ToolCallsBlock,
} from '@/lib/blocks';
import type { ContentBlock } from '@/lib/types';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer';
import { TextShimmer } from '../TextShimmer';
import { AskUserQuestionCard, type AskUserCallRef } from './AskUserQuestionCard';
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

// ─── Rail connector semantics (VS Code-style timeline) ───────────────────
//
// [I18 — Windows SubagentChain.tsx:160-191 port] A rail segment renders
// only FROM/after a SETTLED (finished) node. The active "working" node keeps
// its spinner/shimmer with NO trailing line, and not-yet-finished rows behind
// it stay unconnected until their turn — the completed-chain connector must
// never render below an in-flight row.
//
// Status matrix (row N → next row; "│" = rail between, "·" = gap):
//   completed → completed   │   finished nodes stay connected
//   completed → working     │   into the active node only — nothing below it
//   failed    → completed   │   the chain continues after a failed node
//   working   → working     ·   parallel in-flight rows are unconnected
//   last finished → loader  │   rail terminates AT the spinner…
//   last working  → loader  ·   …and the spinner hangs unconnected while the
//                               last step is still running
//
// "Settled" = the row's terminal state arrived: result status completed OR
// error (isCallLoading false — error rows keep their red glyph styling, they
// are still finished nodes). Reasoning rows carry no per-node run state, so
// they are settled only when NOT currently streaming: think/text deltas
// append to the LAST block while the chain is active, so the only observable
// streaming signal is positional (chain active && the row is the last step).
function stepSettled(step: Step, messageDone: boolean, streaming: boolean): boolean {
  if (step.kind === 'reasoning') return !streaming;
  return !isCallLoading(step.block, step.index, messageDone);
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

// ─── Component ───────────────────────────────────────────────────────────

export interface SubagentChainProps {
  parts: ContentBlock[];
  /** 1-based serial — non-null ONLY for a round-38-c delegate group (one
   *  delegate call = one "Subagent N" accordion); plain chains pass null. */
  subagentSerial: number | null;
  /** The chain is the message's LAST group and the message streams. */
  active: boolean;
  messageDone: boolean;
  /** [WAVE64-askUser] structured answer routing — see ToolCallsGroup. */
  messageId?: string;
  onAskSubmit?: (answers: AskUserAnswer[], ref: AskUserCallRef) => void;
  onAskSkip?: (ref: AskUserCallRef) => void;
}

const CHEVRON_TIMING = { duration: 200, easing: Easing.out(Easing.cubic) };

// Round 37 (user: "even in chain the reasoning contents should have a max
// height cap so that we dont cover long part just by opening it"): a chain
// reasoning step scrolls past this height instead of pushing the whole chat
// off-screen when the accordion opens. (The reasoning-ONLY ThoughtProcess
// panel already caps its own scroll at 306 — ThinkingPanel.)
const REASONING_MAX_HEIGHT = 220;
const CHAIN_MAX_HEIGHT = 306;

function SubagentChainImpl({ parts, subagentSerial, active, messageDone, messageId, onAskSubmit, onAskSkip }: SubagentChainProps) {
  const colorScheme = useColorScheme();
  const p = useMemo(() => theme(resolveScheme(colorScheme)), [colorScheme]);

  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const [detail, setDetail] = useState<ToolDetail | null>(null);

  const { steps, askBlocks } = useMemo(() => flattenSteps(parts), [parts]);

  // [I18 — W3-SHIM per-agent status fix; Windows SubagentChain.tsx:230-253]
  // The pipeline marks only the LAST chain segment active (intermediate
  // segments get isStreaming=false), so with several PARALLEL delegate
  // accordions every non-last "Subagent N" read as finished while it was
  // still running (user report: "only the last one is shown as the only one
  // working", but ALL are running). A delegate's OWN lifecycle is derivable
  // from its own data — no platform change needed: groupChainSegments hands
  // each delegate a singleCallBlock view where results[0] is THIS call's
  // tool_response (the sub's final report, paired by call id upstream). The
  // isCallLoading rule on that block IS the per-agent lifecycle: no result
  // while the message streams = still running; status completed/error =
  // terminal. Plain chains (subagentSerial == null) keep the group flag —
  // their rows already gate per-call via isCallLoading. Multiple rows can now
  // be running at once.
  const selfActive = useMemo(() => {
    if (subagentSerial == null) return active;
    if (messageDone) return false;
    const block = parts.find(isToolCallsBlock);
    if (!block) return active;
    // The delegate's own result decides — even when the group flag says
    // active (lastGroup): a delegate whose final report already arrived is
    // TERMINAL, and one without a result is RUNNING regardless of position.
    return isCallLoading(block, 0, messageDone);
  }, [active, subagentSerial, parts, messageDone]);

  // ThinkingBox semantics: auto-EXPAND while streaming, auto-COLLAPSE when
  // done, a manual toggle wins and sticks.
  const isOpen = selfActive ? userOpen !== false : userOpen === true;

  const toolCount = useMemo(
    () => steps.filter((s) => s.kind === 'tool').length,
    [steps],
  );

  // First still-loading tool drives the active header label (Amplify
  // getActiveChainLabel → TOOL_PENDING_LABELS).
  const activeToolName = useMemo(() => {
    if (!selfActive) return undefined;
    for (const s of steps) {
      if (s.kind !== 'tool') continue;
      if (isCallLoading(s.block, s.index, messageDone)) {
        return s.block.content[s.index]?.function?.name ?? '';
      }
    }
    return undefined;
  }, [selfActive, steps, messageDone]);

  // ThinkingBox header label — 14px, shiny while active.
  let labelText: string;
  if (subagentSerial != null) {
    labelText = selfActive ? `Subagent ${subagentSerial} working` : `Subagent ${subagentSerial}`;
  } else if (selfActive) {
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
      style={[styles.headerButton, subagentSerial == null && styles.toolSessionHeader]}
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
          <AgentIcon size={20} color={p.muted} />
        ) : (
          <ZapIcon size={20} color={p.accent} />
        )}
      </View>
      {selfActive ? (
        // [I18 — W3-SHIM] the exact shimmer sweep (Windows TextShimmer —
        // default 2s period, desktop passes no duration override) —
        // headerLabel geometry rides the style, color is the component's
        // own zinc pair (≈ p.muted in both schemes).
        <TextShimmer style={styles.headerLabel}>
          {labelText}
        </TextShimmer>
      ) : (
        <Text style={[styles.headerLabel, { color: p.muted }]}>{labelText}</Text>
      )}
      {/* i-ph:caret-down-bold — closed rotates -90° (Amplify chevron) */}
      <Reanimated.View style={chevronStyle}>
        <MaterialCommunityIcons name="chevron-down" size={16} color={p.muted} />
      </Reanimated.View>
    </Pressable>
  );

  const lastStep = steps.length - 1;
  // [I18 — Windows :348-356] Loader-row incoming rail: renders only when the
  // LAST step is a finished node (completed/error) — a still-working last
  // step leaves the spinner unconnected, and NOTHING ever renders below the
  // spinner itself (the old lineBottom here drew the completed-chain
  // connector under the active loader — the reported bug). The last step is
  // also the only row that can be receiving stream deltas, so its settled
  // check carries streaming=selfActive.
  const lastStepEntry = lastStep >= 0 ? steps[lastStep] : undefined;
  const loaderLineTop =
    lastStepEntry != null && stepSettled(lastStepEntry, messageDone, selfActive);

  return (
    <View
      style={[
        styles.root,
        subagentSerial == null && [styles.toolSessionCard, { backgroundColor: p.elements.bgDepth2, borderColor: p.border }],
      ]}
    >
      {header}

      {isOpen && (
        <Reanimated.View
          entering={FadeIn.duration(200)}
          exiting={FadeOut.duration(150)}
          style={subagentSerial == null && styles.toolSessionBody}
        >
          <ScrollView
            style={styles.chainScroll}
            nestedScrollEnabled
            showsVerticalScrollIndicator
          >
            {/* the curved elbow connector (ThinkingBox ::after) */}
            <View style={[styles.elbow, { borderColor: p.border }]} />

            <View style={styles.list}>
              {steps.map((step, i) => {
              const isLast = i === lastStep;
              // [I18 — connector gating on stepSettled (Windows :396-400)]:
              // the segment ABOVE a row renders only from its settled
              // predecessor, the segment BELOW only from the row itself once
              // settled — the active loader/working row gets no trailing
              // line. The loader row follows while selfActive, so a settled
              // last step connects into it. Only the LAST step can be
              // actively streaming (deltas append to the last block), so its
              // settled check carries streaming=selfActive; earlier rows are
              // done.
              const prev = i > 0 ? steps[i - 1] : undefined;
              const stepStreaming = selfActive && i === lastStep;
              const showLineTop = prev != null && stepSettled(prev, messageDone, false);
              const showLineBottom =
                (!isLast || selfActive) && stepSettled(step, messageDone, stepStreaming);
              if (step.kind === 'reasoning') {
                return (
                  <View key={step.key} style={styles.stepRow}>
                    {/* rail line: mask gap behind the 20px icon */}
                    {showLineTop && <View style={[styles.lineTop, { backgroundColor: p.border }]} />}
                    {showLineBottom && <View style={[styles.lineBottom, { backgroundColor: p.border }]} />}
                    <View style={[styles.stepIcon, { top: 7, left: 2 }]}>
                      <BrainIcon size={20} color={p.muted} />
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
                          streaming={selfActive && isLast}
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
              const isError = result?.status === 'error';
              const isComplete = result?.status === 'completed';
              const label = name ? describeToolCall(name, args) : 'Working…';
              // Round 38-b: a DELEGATE call is a SPECIAL CASE of a tool —
              // the subagent row (web Oo.Task.view = u4e): dispatch label,
              // sub stats, nested sub tool trace. Everything else keeps the
              // generic row.
              const isDelegate = isDelegateCall(name, args);
              // Round 39: tool glyphs are amplify-icons components (lib/
              // blocks TOOL_META); unknown-tool fallback = the ZapIcon
              // (user directive: zap/bolt replaces the wrench).
              const Glyph = name ? getToolMeta(name).icon : ZapIcon;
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
                      meta: undefined, // [WAVE66-UI] wire id not shown to users
                    })
                  }
                  style={styles.stepRow}
                >
                  {showLineTop && <View style={[styles.lineTop, { backgroundColor: p.border }]} />}
                  {showLineBottom && <View style={[styles.lineBottom, { backgroundColor: p.border }]} />}
                  <View style={[styles.stepIcon, { top: 7, left: 2 }]}>
                    <Glyph
                      size={20}
                      color={isError ? p.elements.iconError : isComplete ? p.success : p.muted}
                    />
                  </View>
                  <View style={styles.toolBody}>
                    {isDelegate ? (
                      <DelegateBody
                        call={call}
                        block={step.block}
                        index={step.index}
                        messageDone={messageDone}
                        textSecondary={p.muted}
                        border={p.border}
                      />
                    ) : isCallLoading(step.block, step.index, messageDone) ? (
                      // [I18 — W3-SHIM] a still-loading tool row shimmers its
                      // own status text, 2s default period (finished rows
                      // stay terminal/static).
                      <TextShimmer style={styles.toolLabel}>
                        {label}
                      </TextShimmer>
                    ) : (
                      <Text style={[styles.toolLabel, { color: p.muted }]}>
                        {label}
                      </Text>
                    )}
                  </View>
                </Pressable>
              );
              })}

              {/* i-ph:spinner-gap "Working…" row while the chain is active */}
              {selfActive && (
                <View style={styles.stepRow}>
                  {/* [I18 — rail fix] incoming rail only (loaderLineTop) — no
                      line below the active spinner (see stepSettled matrix) */}
                  {loaderLineTop && <View style={[styles.lineTop, { backgroundColor: p.border }]} />}
                  <View style={[styles.stepIcon, { top: 7, left: 2 }]}>
                    <SpinningIcon color={p.muted} />
                  </View>
                  <View style={styles.toolBody}>
                    <TextShimmer style={styles.workingLabel}>
                      Working…
                    </TextShimmer>
                  </View>
                </View>
              )}
            </View>
          </ScrollView>
        </Reanimated.View>
      )}

      {/* AskUserQuestion cards stay outside the accordion */}
      {askBlocks.map((b, i) => {
        const askIdx = b.content.findIndex((c) => c?.function?.name === 'AskUserQuestion');
        const askCall = askIdx >= 0 ? b.content[askIdx] : undefined;
        const answers = extractAskUserAnswers(resultAt(b, askIdx));
        // [WAVE64-askUser] live partial scan + structured callbacks (parity
        // with ToolCallsGroup's card wiring — the interactive gate requires
        // the call identity for the interrupt-resume send).
        const toolCallId = askCall?.id ? String(askCall.id) : '';
        const ref: AskUserCallRef = { messageId: messageId ?? '', toolCallId };
        const interactive = !!onAskSubmit && !!onAskSkip && toolCallId && !!messageId;
        return (
          <View key={`ask-${i}`} style={styles.askWrap}>
            <AskUserQuestionCard
              questions={askUserQuestionsOf(askCall)}
              answers={answers}
              pending={!messageDone && answers === undefined}
              argsComplete={askUserArgsComplete(askCall)}
              callRef={interactive ? ref : null}
              onSubmit={interactive ? onAskSubmit : undefined}
              onSkip={interactive ? onAskSkip : undefined}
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
    // .chatThinkingBox margin-bottom 14px — round-36 "reduce vertical line
    // space" supersedes: 14→10; [MARGIN-BALANCE] (desktop 66d9b2d) the top
    // gap reads larger than the bottom (8px own margin + the rail padding
    // above vs the markdown body's slim top edge below) — the bottom now
    // mirrors the top (desktop 10→12; RN has no margin collapse, so the
    // imbalance is amplified and the equalization matters more here).
    marginBottom: 12,
    marginTop: 8,
  },
  toolSessionCard: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  // headerButton: inline-flex align-center gap-6px, 14px label
  headerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  toolSessionHeader: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  toolSessionBody: {
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  chainScroll: {
    maxHeight: CHAIN_MAX_HEIGHT,
  },
  headerLabel: {
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  // round 39: 20px box anchoring the agent icon (activity dot removed —
  // user request: no pulsing dot on the ongoing tool session header)
  agentBadge: {
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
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
    marginTop: -12,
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
    a.messageId === b.messageId &&
    a.onAskSubmit === b.onAskSubmit &&
    a.onAskSkip === b.onAskSkip,
);
SubagentChain.displayName = 'SubagentChain';
