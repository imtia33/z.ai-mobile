/**
 * ChatMessageBubble — React Native port of Amplify's message anatomy
 * (Amplify/app/components/chat/UserMessage.tsx + AssistantMessage.tsx),
 * mobile-adapted, with the z.ai message contract (lib/types.ts — R3 §2.6).
 *
 * [FORM] anatomy map (see reviews/build-6c-messages.md for the full table):
 *
 *   UserMessage        row, right-aligned; NO header row (username label +
 *                      avatar removed — user directive, the bubble alone
 *                      renders); bubble = bg depth-2, 1px border, radius 16 /
 *                      top-right 2px (rounded-2xl rounded-tr-sm), px 14 py 10,
 *                      max-w 85%; image attachments (≤250px) then content.
 *
 *   AssistantMessage   flat (no bubble), full width (model identity header
 *                      REMOVED — user directive; the model is shown in the
 *                      composer instead):
 *     ┌──────────────────────────────────────────────┐
 *     │ ▾ Thinking…            (ThinkingPanel)       │ ← collapsible, shimmer
 *     │ [icon] status row      (StatusHistoryGroup)  │ ← ToolInvocation style
 *     │ <markdown body>        (NativeMarkdown)      │ ← Amplify scss typography
 *     │ [!] error card                               │ ← ChatAlert form
 *     │ [favicon] source chip  (link chips)          │ ← citations
 *     └──────────────────────────────────────────────┘
 *
 * [API] every field consumed is a documented z.ai message field:
 *   content, files, sources, statusHistory, error (R3 §2.6),
 *   thinkingContent (R2 §5.3 thinking phase — see follow-up note).
 *
 * Streaming-safe memoization (stable renderItem contract for index.tsx):
 *   - keyExtractor MUST stay message.id (FlatList keys = message ids).
 *   - renderItem should pass the Message object itself; applyMessages only
 *     replaces the objects that changed, so this memo (message identity +
 *     isStreaming) re-renders ONLY the streaming row while tokens grow.
 *   - No internal state depends on content → no remount on content growth;
 *     code blocks keep Shiki tokens via CodeBlock's own memo, the thinking
 *     panel keeps its open state across deltas.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  type ViewStyle,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { copyText } from '@/lib/native-caps';
import { showMiniToast } from '@/lib/toast';

import type { ContentBlock, Message, MessageFile, MessageSource } from '@/lib/types';
import {
  extractTodoSnapshot,
  groupChainSegments,
  hasRenderableBlocks,
  isToolCallsBlock,
  parseArgs,
  parseLegacySegments,
  type ToolCallsBlock,
} from '@/lib/blocks';
import { NativeMarkdown } from './markdown/NativeMarkdown';
import { ThinkingPanel, Shimmer } from './markdown/ThinkingPanel';
import { StatusHistoryGroup } from './markdown/StatusChips';
import { ToolCallsGroup } from './blocks/ToolCallsGroup';
import { SubagentChain } from './blocks/SubagentChain';
import { TodoListCard } from './blocks/TodoListCard';
import { GlmSegmentView } from './blocks/GlmBlockCards';
import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';
import { useRowReady } from './rowReady';

export interface ChatMessageBubbleProps {
  message: Message;
  isStreaming?: boolean;
  /** AskUserQuestion submit/skip → routed to the send path (a new user
   *  message carries the answers — web interrupt_resume contract v1). */
  onAskSubmit?: (text: string) => void;
}

// ─── Shared bits ─────────────────────────────────────────────────────────

function isImageFile(f: MessageFile): boolean {
  if (typeof f.type === 'string' && f.type.startsWith('image/')) return true;
  const url = typeof f.url === 'string' ? f.url : '';
  if (url.startsWith('data:image')) return true;
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(url.split('?')[0] ?? '');
}

function openSource(url: string) {
  if (/^https?:\/\//i.test(url)) {
    Linking.openURL(url).catch(() => {});
  }
}

// ─── User message (Amplify UserMessage.tsx) ──────────────────────────────

// Round 37 (user: "users message make the chat bubble limited hight at
// first then if user wants let him click a seem more button such expands
// the chat bubble full"): a long user message collapses to N lines with a
// See more / See less toggle under the text.
const USER_TEXT_MAX_LINES = 6;

function UserMessageView({ message, tokens, styles }: { message: Message; tokens: ColorPalette; styles: Styles }) {
  // Round 42: user rows have no deferred anatomy (plain RN Text + chips) —
  // mounted = rendered. Report immediately so the reveal mask never waits
  // on the heaviest-reading row class for a signal it will never send.
  const reportRowReady = useRowReady();
  useEffect(() => {
    reportRowReady?.();
  }, [reportRowReady]);
  const files = message.files ?? [];
  const images = files.filter(isImageFile);
  const otherFiles = files.filter((f) => !isImageFile(f));

  // Collapsed-by-default long-text handling: onTextLayout reports the
  // RENDERED line count (numberOfLines-capped), so >= MAX_LINES means the
  // text was (or is) truncated. The flag latches once true so the toggle
  // survives the expand re-layout (the guard stops re-measuring while
  // expanded — collapsing re-measures through the same handler).
  const [expanded, setExpanded] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const handleTextLayout = (e: { nativeEvent?: { lines?: unknown[] } }) => {
    if (expanded) return;
    const count = e.nativeEvent?.lines?.length ?? 0;
    setTruncated(count >= USER_TEXT_MAX_LINES);
  };

  return (
    <View style={styles.userRoot}>
      {/* (header row — username label + avatar — REMOVED per user directive:
          "remove user name and profile icon from user bubbles") */}

      {/* bubble — bg depth-2, border, rounded-2xl rounded-tr-sm, px-3.5 py-2.5 */}
      <View style={[styles.userBubble, { backgroundColor: tokens.elements.bgDepth2, borderColor: tokens.border }]}>
        {images.length > 0 && (
          <View style={styles.userImages}>
            {images.map((f, i) => (
              <View key={`img-${i}`} style={[styles.userImageFrame, { borderColor: `${tokens.border}80`, backgroundColor: tokens.elements.bgDepth1 }]}>
                <Image
                  source={{ uri: f.url }}
                  style={styles.userImage}
                  resizeMode="contain"
                  accessibilityLabel={f.name ?? `Image ${i + 1}`}
                />
              </View>
            ))}
          </View>
        )}
        {otherFiles.map((f, i) => (
          <View key={`file-${i}`} style={[styles.userFileChip, { backgroundColor: tokens.elements.bgDepth3 }]}>
            <MaterialCommunityIcons name="file-document-outline" size={14} color={tokens.elements.textSecondary} />
            <Text style={[styles.userFileName, { color: tokens.elements.textSecondary }]} numberOfLines={1}>
              {f.name ?? f.url.split('/').pop() ?? 'file'}
            </Text>
          </View>
        ))}
        {!!message.content && (
          <Text
            style={styles.userText}
            selectable
            numberOfLines={expanded ? undefined : USER_TEXT_MAX_LINES}
            onTextLayout={handleTextLayout}
          >
            {message.content}
          </Text>
        )}
        {(truncated || expanded) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Collapse message' : 'Expand full message'}
            onPress={() => setExpanded((v) => !v)}
            style={styles.userSeeMore}
            hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
          >
            <Text style={[styles.userSeeMoreLabel, { color: tokens.elements.textSecondary }]}>
              {expanded ? 'See less' : 'See more'}
            </Text>
            <MaterialCommunityIcons
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={14}
              color={tokens.elements.textSecondary}
            />
          </Pressable>
        )}
      </View>
    </View>
  );
}

// ─── Source chips (Amplify citations; Message.sources — R2 §5.2) ─────────

function SourceChip({ source, tokens, styles }: { source: MessageSource; tokens: ColorPalette; styles: Styles }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open source: ${source.title}`}
      onPress={() => openSource(source.url)}
      style={({ pressed }) => [styles.sourceChip, { backgroundColor: pressed ? tokens.elements.bgDepth3 : tokens.elements.bgDepth2, borderColor: tokens.border }]}
      hitSlop={{ top: 4, bottom: 4 }}
    >
      {source.favicon ? (
        <Image source={{ uri: source.favicon }} style={styles.sourceFavicon} />
      ) : (
        <MaterialCommunityIcons name="web" size={14} color={tokens.elements.messagesLinkColor} />
      )}
      <Text style={[styles.sourceTitle, { color: tokens.elements.messagesLinkColor }]} numberOfLines={1}>
        {source.title}
      </Text>
      <MaterialCommunityIcons name="open-in-new" size={12} color={tokens.elements.textTertiary} />
    </Pressable>
  );
}

// ─── Segment pipeline (blocks / legacy markdown tokens) ─────────────────

/** PERF: answer markdown renders through the NATIVE Fabric pipeline
 *  (NativeMarkdown → StreamdownText: remend on a worklet runtime + md4c C
 *  parser + native TextKit views — no JS view-tree construction, no WebView
 *  for math/tables/code). NO JS fallback (user: "remove the fallback else
 *  we would not know what we are using js or native thread") — if the
 *  device's dev build predates the enriched-markdown native module the
 *  render fails LOUDLY (redbox naming the missing Fabric component); the
 *  fix is a dev-build rebuild containing the module, never a silent JS
 *  detour. */

/** Renders a markdown string as ordered segments: plain md chunks between
 *  legacy <glm_block> / <details type="reasoning"> tokens (web marked
 *  extensions). Pure markdown → exactly one md segment, same output as the
 *  old single MarkdownRenderer call. */
function TextSegments({
  content,
  isStreaming,
  messageDone,
  deferNonText = false,
  heavyMounted = true,
  onTextLayout,
}: {
  content: string;
  isStreaming: boolean;
  messageDone: boolean;
  /** Round 42 two-phase row: mount ONLY the md (text) segments in phase A;
   *  reasoning/tool/mcp segments wait for the heavy phase. Streaming rows
   *  and tool-only rows never defer (defaults keep them single-phase). */
  deferNonText?: boolean;
  heavyMounted?: boolean;
  /** Fired by the FIRST md segment's layout — the row's "text is on
   *  screen" signal (drives the reveal-mask lift + the heavy phase). */
  onTextLayout?: () => void;
}) {
  // Task 31 memoization: completed content parses once per string (bounded
  // module cache in lib/blocks) — FlatList remounts skip the scan entirely.
  const segments = useMemo(() => parseLegacySegments(content, messageDone), [content, messageDone]);
  if (!content) return null;
  // The layout signal wraps only the FIRST md segment (one View, layout-
  // neutral, kept permanently so the reconciliation shape never changes —
  // remounting NativeMarkdown would re-parse the segment for nothing).
  // Pure derivation (no render-phase mutation): index of the first md
  // segment, or -1 when this instance never signals.
  const firstMdIdx =
    deferNonText && onTextLayout
      ? segments.findIndex((s) => s.kind === 'md' && !!s.text)
      : -1;
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === 'md' && seg.text) {
          const md = <NativeMarkdown key={`md-${i}`} content={seg.text} streaming={isStreaming} />;
          if (i === firstMdIdx) {
            return <View key={`mdw-${i}`} onLayout={onTextLayout}>{md}</View>;
          }
          return md;
        }
        // Round 42: phase A of a deferred row — heavy segments (thinking
        // panels, tool tokens) stay unmounted until the text has laid out.
        if (deferNonText && !heavyMounted) return null;
        if (seg.kind === 'reasoning' && seg.text) {
          return (
            <ThinkingPanel
              key={`th-${i}`}
              content={seg.text}
              isStreaming={!seg.done && !messageDone}
              variant={seg.label === 'code_interpreter' ? 'code_interpreter' : 'reasoning'}
            />
          );
        }
        return <GlmSegmentView key={`glm-${i}`} segment={seg} messageDone={messageDone} />;
      })}
    </>
  );
}

/** content_blocks pipeline — server-ordered segments. Round-38-c DELEGATE
 *  model (user: "there is 4 delegation so there should be 4 sub agents. But
 *  you are combining all into one subagent"): merge-everything-consecutive
 *  for the main agent's own activity, and EACH delegate call is its OWN
 *  "Subagent N" accordion (groupChainSegments → kind:'delegate'; Task-style
 *  name or a subagent_type argument — web parity: parsed_arguments
 *  .subagent_type) rendered by SubagentChain with the DelegateBody row
 *  inside (dispatch label + sub stats + nested sub tool trace):
 *    - reasoning + tools (no delegate) → merged accordion, active tool label
 *    - tools only (multi)              → same chain visual
 *    - tools only (lone other call)    → flat ToolCallsGroup row (press →
 *      detail modal — an accordion around one action is friction)
 *    - EACH delegate call (anywhere)   → its own "Subagent N" accordion
 *    - reasoning only                  → the z.ai ThoughtProcess panel
 *  Non-empty text blocks break the run and render as markdown. */
function BlocksPipeline({
  blocks,
  isStreaming,
  messageDone,
  onAskSubmit,
  deferNonText = false,
  heavyMounted = true,
  onTextLayout,
}: {
  blocks: ContentBlock[];
  isStreaming: boolean;
  messageDone: boolean;
  onAskSubmit?: (text: string) => void;
  /** Round 42 two-phase row — see TextSegments. Non-text groups (tool
   *  accordions, todo cards, subagent chains) are the heaviest JS trees in
   *  a history row; they mount one frame AFTER the answer text. */
  deferNonText?: boolean;
  heavyMounted?: boolean;
  onTextLayout?: () => void;
}) {
  const groups = useMemo(() => groupChainSegments(blocks), [blocks]);
  const lastGroup = groups.length - 1;

  return (
    <>
      {groups.map((g, gi) => {
        // Round 42: phase A of a deferred row — text groups only. The heavy
        // JS trees (chain accordions, todo cards) mount in phase B.
        if (deferNonText && !heavyMounted && g.kind !== 'text') return null;
        // Amplify: "intermediate chain segments get isStreaming=false — only
        // the LAST segment respects the global isStreaming flag." Keys use
        // the group ordinal (mid-block splits can yield two chains sharing
        // one block index).
        const active = isStreaming && gi === lastGroup;
        if (g.kind === 'text') {
          return (
            <TextSegments
              key={`grp-${gi}`}
              content={String(g.block.content ?? '')}
              isStreaming={active}
              messageDone={messageDone}
              deferNonText={deferNonText}
              heavyMounted={heavyMounted}
              onTextLayout={onTextLayout}
            />
          );
        }
        if (g.kind === 'delegate') {
          // Round 38-c: EACH delegate call is its OWN subagent — its own
          // SubagentChain accordion (header "Subagent N working" / "Subagent
          // N") with the special DelegateBody row inside (dispatch label +
          // sub stats + nested sub tool trace; press → detail modal).
          return (
            <SubagentChain
              key={`grp-${gi}`}
              parts={[g.block]}
              subagentSerial={g.subagentSerial}
              active={active}
              messageDone={messageDone}
              onAskSubmit={onAskSubmit}
            />
          );
        }
        if (g.kind === 'todo') {
          // Web parity: TodoWrite/TodoRead never ride the tool accordion —
          // each renders as its own ALWAYS-OPEN plan card at its position
          // (the user: todo must sit "open on plain sight").
          const call = g.block.content[g.callIndex];
          const todos = call ? extractTodoSnapshot(parseArgs(call)) : null;
          if (!todos) return null;
          return <TodoListCard key={`grp-${gi}`} todos={todos} messageDone={messageDone} />;
        }
        if (g.kind === 'chain') {
          const { chain } = g;
          if (chain.hasTools && chain.hasReasoning) {
            // Merged reasoning+tools accordion (round-38 merge restored).
            // The main agent's own activity — delegates were split out
            // (round 38-c), so a chain is NEVER a "Subagent N" anymore.
            return (
              <SubagentChain
                key={`grp-${gi}`}
                parts={chain.parts}
                subagentSerial={null}
                active={active}
                messageDone={messageDone}
                onAskSubmit={onAskSubmit}
              />
            );
          }
          if (chain.hasTools) {
            // Tools-only run: a lone ordinary call stays a flat row; multi-
            // tool runs use the Amplify chain visual.
            const only = chain.parts.length === 1 && isToolCallsBlock(chain.parts[0]) ? chain.parts[0] as ToolCallsBlock : null;
            if (only && Array.isArray(only.content) && only.content.length === 1) {
              return (
                <ToolCallsGroup
                  key={`grp-${gi}`}
                  block={only}
                  messageDone={messageDone}
                  onAskSubmit={onAskSubmit}
                />
              );
            }
            return (
              <SubagentChain
                key={`grp-${gi}`}
                parts={chain.parts}
                subagentSerial={null}
                active={active}
                messageDone={messageDone}
                onAskSubmit={onAskSubmit}
              />
            );
          }
          // Reasoning-only run → z.ai ThoughtProcess panel (chain-grouped
          // rail steps inside one header).
          const steps = chain.parts
            .filter((b) => b.type === 'reasoning' && typeof b.content === 'string' && b.content)
            .map((b) => String(b.content));
          return <ThinkingPanel key={`grp-${gi}`} steps={steps} isStreaming={active} />;
        }
        return null;
      })}
    </>
  );
}

// ─── Copy raw markdown (Task 32: "add an option to copy the whole message
// in raw markdown using a copy button") ─────────────────────────────────

function CopyRawButton({
  raw,
  tokens,
  styles,
}: {
  raw: string;
  tokens: ColorPalette;
  styles: Styles;
}) {
  const [copied, setCopied] = useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  if (!raw) return null;
  const onPress = () => {
    // Round 40 (user: "the copy button, instead of making a copy it uses
    // expo share i think, dont want that, should directly copy it, show a
    // small toast like the loading variant"): REAL clipboard copy + the
    // compact success pill. No OS share sheet.
    void copyText(raw).then((ok) => {
      if (!ok) {
        showMiniToast('Copy unavailable — update the app', 'error');
        return;
      }
      setCopied(true);
      showMiniToast('Copied');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Copy message as markdown"
      onPress={onPress}
      style={styles.copyRow}
      hitSlop={{ top: 8, bottom: 8, right: 8 }}
    >
      <MaterialCommunityIcons
        name={copied ? 'check' : 'content-copy'}
        size={14}
        color={tokens.elements.textTertiary}
      />
      <Text style={[styles.copyLabel, { color: tokens.elements.textTertiary }]}>{copied ? 'Copied' : 'Copy'}</Text>
    </Pressable>
  );
}

// ─── Assistant message (Amplify AssistantMessage.tsx, mobile-adapted) ────

function AssistantMessageView({
  message,
  isStreaming,
  onAskSubmit,
  tokens,
  styles,
}: {
  message: Message;
  isStreaming: boolean;
  onAskSubmit?: (text: string) => void;
  tokens: ColorPalette;
  styles: Styles;
}) {
  const hasThinking = typeof message.thinkingContent === 'string' && message.thinkingContent.length > 0;
  const hasStatuses = !!message.statusHistory && message.statusHistory.length > 0;
  const hasBlocks = hasRenderableBlocks(message);
  const messageDone = message.done === true;

  // ── Round 42 two-phase hydration (user: "render the text content first,
  // then the todo, tables, etc which makes up the most of the space
  // consumption" + "keep the loader until text has rendered") ──
  // A settled history row mounts its ANSWER TEXT alone (phase A), reports
  // content-ready the moment that text is laid out (the reveal mask lifts
  // onto real text, never onto tool cards with an empty body), and mounts
  // the heavy JS trees (tool accordions, todo cards, thinking panels,
  // status chips) one frame LATER (phase B). The latch freezes the
  // decision at MOUNT: a row that was born streaming never restructures
  // when it finishes (no unmount/remount churn at stream end), and
  // FlatList remounts re-decide naturally (scroll-back rows defer again).
  // The decision latches INSIDE the lazy initializer (mount-time only): the
  // answer text must contain at least one renderable md segment (tool-only
  // or thinking-only rows have nothing to show first — never defer), and
  // computing that must NOT re-parse on every streaming flush (the settled
  // row's parse hits the module cache; the streaming row never asks twice).
  const [deferHeavy] = useState(() => {
    if (isStreaming || message.done !== true) return false;
    const raw = hasBlocks
      ? (message.content_blocks ?? [])
          .filter((b) => b.type === 'text' && typeof b.content === 'string')
          .map((b) => String(b.content))
          .join('\n\n')
      : (message.content ?? '');
    if (!raw.trim()) return false;
    // Same parse + cache contract as TextSegments (messageDone=true here).
    return parseLegacySegments(raw, true).some((s) => s.kind === 'md' && s.text.trim().length > 0);
  });
  const [heavyMounted, setHeavyMounted] = useState(!deferHeavy);
  const textReadyRef = useRef(false);
  const reportRowReady = useRowReady();
  // The text wrapper's onLayout = the answer text is LAID OUT natively.
  // Report first (the mask can lift onto the text), THEN build the heavy
  // trees one frame later so the text frame paints before the JS work.
  const handleTextLayout = useCallback(() => {
    if (textReadyRef.current) return;
    textReadyRef.current = true;
    reportRowReady?.();
    requestAnimationFrame(() => setHeavyMounted(true));
  }, [reportRowReady]);
  // Single-phase rows (user, streaming, tool-only, no-text) are ready at
  // mount — nothing deferred, nothing worth waiting on.
  useEffect(() => {
    if (!deferHeavy) reportRowReady?.();
  }, [deferHeavy, reportRowReady]);

  // Raw markdown of the whole message for the copy button (text blocks
  // joined — the answer markdown; thinking/tools are not part of it).
  const rawMarkdown = useMemo(() => {
    if (hasBlocks) {
      return (message.content_blocks ?? [])
        .filter((b) => b.type === 'text' && typeof b.content === 'string')
        .map((b) => String(b.content))
        .join('\n\n');
    }
    return message.content;
  }, [hasBlocks, message]);
  // (model identity header removed per user directive — the composer shows
  // the model; server records carry no modelName anyway — index.tsx resolves
  // the composer display name from the /api/models catalog).
  // Errors are toast-only (user directive, round 10): no error card is
  // rendered in the chat — failures surface through toasts only. Historical
  // messages that carry an error object simply show their content.

  return (
    <View style={styles.assistantRoot}>
      {/* content_blocks pipeline (structured blocks — v2 records + live
          accumulator snapshot) OR the legacy string pipeline (content
          markdown possibly embedding <glm_block>/<details> tokens). */}
      {hasBlocks ? (
        <BlocksPipeline
          blocks={message.content_blocks!}
          isStreaming={isStreaming}
          messageDone={messageDone}
          onAskSubmit={onAskSubmit}
          deferNonText={deferHeavy}
          heavyMounted={heavyMounted}
          onTextLayout={deferHeavy ? handleTextLayout : undefined}
        />
      ) : (
        <>
          {/* collapsible Thinking panel — reasoning content accumulated
              from phase:'thinking' deltas (live) or thinkingContent
              (rehydrated messages without blocks) — Round 42: heavy, so it
              waits for the text phase of a deferred row */}
          {heavyMounted && hasThinking && <ThinkingPanel content={message.thinkingContent} isStreaming={isStreaming} />}

          {/* markdown body (+ legacy glm_block/details segments) */}
          <TextSegments
            content={message.content}
            isStreaming={isStreaming}
            messageDone={messageDone}
            deferNonText={deferHeavy}
            heavyMounted={heavyMounted}
            onTextLayout={deferHeavy ? handleTextLayout : undefined}
          />
        </>
      )}

      {/* statusHistory → ToolInvocationGroup-style collapsible chips —
          Round 42: heavy, waits for the text phase of a deferred row */}
      {heavyMounted && hasStatuses && <StatusHistoryGroup statuses={message.statusHistory!} isStreaming={isStreaming} />}

      {/* copy the whole message in raw markdown (Task 32) — hidden while
          streaming (nothing settled to copy yet) */}
      {messageDone && heavyMounted && <CopyRawButton raw={rawMarkdown} tokens={tokens} styles={styles} />}

      {/* (error card removed — errors are toast-only per user directive) */}

      {/* streaming placeholder before the first token (no caret in Amplify —
          this is the shimmer equivalent of the empty-answer limbo) */}
      {isStreaming && !hasBlocks && !message.content && !hasThinking && !hasStatuses && (
        <View style={styles.pendingRow}>
          <Shimmer duration={1}>
            <Text style={[styles.pendingText, { color: tokens.elements.textTertiary }]}>Thinking...</Text>
          </Shimmer>
        </View>
      )}

      {/* sources → link chips (below content, per review-4c Part 3) */}
      {!!message.sources && message.sources.length > 0 && (
        <View style={styles.sourceList}>
          {message.sources.map((source, i) => (
            <SourceChip key={source.id ?? `src-${i}`} source={source} tokens={tokens} styles={styles} />
          ))}
        </View>
      )}
    </View>
  );
}

// ─── Root + memo ─────────────────────────────────────────────────────────

function ChatMessageBubbleImpl({ message, isStreaming = false, onAskSubmit }: ChatMessageBubbleProps) {
  // theme(scheme) — the sanctioned palette (replaces the amplifyTokens shadow
  // palette; the Amplify token keys map 1:1 onto the elements.* compat layer).
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const tokens = theme(scheme);
  const styles = useMemo(() => makeStyles(tokens), [tokens]);

  if (message.role === 'user') {
    return <UserMessageView message={message} tokens={tokens} styles={styles} />;
  }
  // assistant + system both render on the assistant rail
  return (
    <AssistantMessageView
      message={message}
      isStreaming={isStreaming}
      onAskSubmit={onAskSubmit}
      tokens={tokens}
      styles={styles}
    />
  );
}

export const ChatMessageBubble = memo(
  ChatMessageBubbleImpl,
  (a, b) => a.message === b.message && a.isStreaming === b.isStreaming,
);
ChatMessageBubble.displayName = 'ChatMessageBubble';

// ─── Styles (Amplify values; see per-rule comments) ──────────────────────

type Styles = ReturnType<typeof makeStyles>;

function makeStyles(tokens: ColorPalette) {
  return StyleSheet.create({
    // ── user (UserMessage.tsx) ──
    userRoot: {
      // flex flex-col items-end gap-1 w-full pt-2 pb-1 (header row removed —
      // user directive; bubble starts the row) — round-36 "reduce vertical
      // line space" supersedes: paddingTop 8→6 (paddingBottom 4 kept)
      alignItems: 'flex-end',
      gap: 4,
      paddingTop: 6,
      paddingBottom: 4,
      width: '100%',
    },
    userBubble: {
      // flex flex-col gap-2 bg depth-2 border px-3.5 py-2.5 max-w-[85%]
      // rounded-2xl rounded-tr-sm (UnoCSS preset-wind: 16px / 2px)
      flexDirection: 'column',
      gap: 8,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingVertical: 10,
      maxWidth: '85%',
      borderRadius: 16,
      borderTopRightRadius: 2,
    } as ViewStyle,
    userImages: {
      // flex flex-wrap gap-2
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    userImageFrame: {
      // rounded-lg border overflow-hidden bg depth-1
      borderRadius: 8,
      borderWidth: 1,
      overflow: 'hidden',
    },
    userImage: {
      // max-h-[250px] object-contain
      width: 220,
      height: 220,
      maxHeight: 250,
    },
    userFileChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 6,
      maxWidth: '85%',
    },
    userFileName: {
      fontSize: 13,
      flexShrink: 1,
    },
    userText: {
      // prose-sm leading-relaxed, bumped 14→16 per user report ("user
      // message fonts needs to be a bit bigger"); selectable = long-press
      // select-and-copy without any native clipboard module.
      fontSize: 16,
      lineHeight: 25,
      color: tokens.elements.textPrimary,
    },
    // Round 37: See more / See less toggle under a capped user message.
    userSeeMore: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 2,
      minHeight: 24,
    },
    userSeeMoreLabel: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '500',
    },
    // ── assistant (AssistantMessage.tsx rail) ──
    assistantRoot: {
      // group relative overflow-hidden w-full (+ Messages.client py-3 rail) —
      // round-36 "reduce vertical line space" supersedes: paddingVertical
      // 12→8 (24px between consecutive assistant messages was too loose)
      width: '100%',
      paddingVertical: 8,
    },
    // copy-raw-markdown action row (Amplify assistant actions position) —
    // round-36 "reduce vertical line space" supersedes: marginTop 2→0,
    // minHeight 32→24 (hitSlop top/bottom 8 keeps the touch target)
    copyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      marginTop: 0,
      minHeight: 24,
      alignSelf: 'flex-start',
    },
    copyLabel: {
      fontSize: 12,
    },
    pendingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 24,
    },
    pendingText: {
      fontSize: 14,
    },
    // ── sources ──
    sourceList: {
      flexDirection: 'column',
      gap: 4,
      marginTop: 8,
    },
    sourceChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: 8,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 8,
      minHeight: 36,
      alignSelf: 'flex-start',
      maxWidth: '100%',
    },
    sourceFavicon: {
      width: 14,
      height: 14,
      borderRadius: 3,
    },
    sourceTitle: {
      fontSize: 13,
      flexShrink: 1,
    },
  });
}
