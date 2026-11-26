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
 *                      max-w 85%; image attachments (≤250px) then content
 *                      ([WAVE57 port] render-filtered via displayUserText —
 *                      transport artifacts hidden, stored bytes untouched).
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
import React, { memo, useMemo, useState } from 'react';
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
import { displayUserText } from '@/lib/message-display';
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
import { ThinkingPanel } from './markdown/ThinkingPanel';
import { TextShimmer } from './TextShimmer';
import { StatusHistoryGroup } from './markdown/StatusChips';
import { ToolCallsGroup } from './blocks/ToolCallsGroup';
import { SubagentChain } from './blocks/SubagentChain';
import { TodoListCard } from './blocks/TodoListCard';
import { GlmSegmentView } from './blocks/GlmBlockCards';
import type { AskUserAnswer } from '@/lib/blocks';
import type { AskUserCallRef } from './blocks/AskUserQuestionCard';
import { theme, resolveScheme, fonts, type ColorPalette } from '@/constants/tokens';

export interface ChatMessageBubbleProps {
  message: Message;
  isStreaming?: boolean;
  /** [WAVE64-askUser] AskUserQuestion answer/skip → the interrupt-resume
   *  send path (handleAskUserResume), carrying the parked call identity. */
  onAskSubmit?: (answers: AskUserAnswer[], ref: AskUserCallRef) => void;
  onAskSkip?: (ref: AskUserCallRef) => void;
  /** [WAVE14-S3 retry parity] Regenerate affordance — set ONLY on the
   *  eligible LAST completed, error-free assistant row while nothing
   *  streams (the screen derives eligibility; desktop MessageList.tsx
   * :599-611 canRetry + ChatMessageBubble.tsx:806 RetryButton). The button
   * renders only when this is set; one tap re-sends the turn's original
   * user message (desktop handleRegenerate — screen-owned). No-arg on
   * mobile: the bubble has no canRetry, presence IS eligibility. */
  onRetry?: () => void;
  /** [WAVE71 — text selection without the scroll bug] Long-press ANY bubble
   *  → the screen opens the SelectTextSheet (a NON-inverted, selectable
   *  surface). Native selectable Text inside the inverted FlatList is the
   *  RN bug source: Android's selection auto-scroll uses non-flipped
   *  coordinates, so every long-press "shot the chat way up" (user report)
   *  and the selection could never complete. Selection now lives ONLY in
   *  the sheet. */
  onRequestTextSelection?: (message: Message) => void;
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

// ─── W3-REF history pills (desktop 47de76e wave-3, lib/code-refs.ts) ────────

/** Token delimiters — mathematical white square brackets U+27E6/U+27E7
 *  (desktop code-refs.ts:62-63). Desktop's Ctrl+L composer inserts these
 *  tokens (expanded on the wire by expandRefsInRequest; the stored user
 *  message keeps the token), so cross-device histories carry them — without
 *  a render-side handler mobile showed the RAW token text (P-03/P-10/P-19). */
const REF_OPEN = '⟦';
const REF_CLOSE = '⟧';
const REF_TOKEN_RE_G = new RegExp(
  `${REF_OPEN}ref:([^${REF_CLOSE}:\\n]+):(\\d+):(\\d+)${REF_CLOSE}`,
  'g',
);

type RefSegment =
  | { type: 'text'; text: string }
  | { type: 'ref'; path: string; start: number; end: number };

/** Desktop splitRefSegments (code-refs.ts:310-326): render-side split into
 *  text/ref segments; null when the text carries NO tokens (the legacy fast
 *  path — the bubble renders the raw string exactly as before). */
function splitRefSegments(text: string): RefSegment[] | null {
  const matches = [...text.matchAll(REF_TOKEN_RE_G)];
  if (matches.length === 0) return null;
  const out: RefSegment[] = [];
  let last = 0;
  for (const m of matches) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
    out.push({ type: 'ref', path: m[1], start: Number(m[2]), end: Number(m[3]) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

/** Desktop makeRefToken (code-refs.ts:86-88): the ⟦ref:path:s:e⟧ form — what
 *  collapseRefBlocks rebuilds an echoed expansion back into. */
function makeRefToken(path: string, startLine: number, endLine: number): string {
  return `${REF_OPEN}ref:${path}:${startLine}:${endLine}${REF_CLOSE}`;
}

/** Desktop collapseRefBlocks (code-refs.ts:328-358) — inverse of the wire
 *  expansion, used ONLY at render time: if a (server-echoed) user row carries
 *  the EXPANDED fenced block instead of the token, collapse it back so the
 *  bubble renders a pill. Conservative: the fenced body must be non-empty
 *  and every line must match the `N> ` prefix grammar (anything else — a
 *  plain code block — passes through untouched). */
const TICK = String.fromCharCode(96); // the backtick, kept out of template literals
const FENCE = TICK + TICK + TICK;

function collapseRefBlocks(text: string): string {
  if (!text.includes(FENCE)) return text; // fast path — no fence, no expansion
  // Regex pieces built from TICK so no raw backtick ever appears in a
  // template literal (TS1127 hazard). Pattern: \n\n`{path}:{s}-{e}`\n```\n<body>\n```\n\n?
  const blockRe = new RegExp(
    '\\n\\n' + TICK + '([^' + TICK + '\\n]+):(\\d+)-(\\d+)' + TICK + '\\n' + FENCE + '\\n(?:[^\\n]*\\n)*?' + FENCE + '\\n\\n?',
    'g',
  );
  return text.replace(blockRe, (full: string, path: string, start: string, end: string) => {
    // Validate the body grammar — every non-empty line must be "N> ...".
    const bodyStart = full.indexOf('\n' + FENCE + '\n') + FENCE.length + 2;
    const body = full.slice(bodyStart, full.lastIndexOf('\n' + FENCE));
    const lines = body.split('\n').filter((l: string) => l.length > 0);
    if (lines.length === 0) return full;
    const ok = lines.every((l: string) => /^\d+> /.test(l));
    if (!ok) return full;
    return makeRefToken(path, Number(start), Number(end));
  });
}

/** Desktop refLabel (code-refs.ts:94-99): basename:line, or basename:s-e
 *  for a range. */
function refLabel(path: string, startLine: number, endLine: number): string {
  const base = path.split('/').pop() ?? path;
  return startLine === endLine ? `${base}:${startLine}` : `${base}:${startLine}-${endLine}`;
}

/** Desktop CodeRefPill (ChatMessageBubble.tsx:177-236), mobile
 *  history-fidelity form: desktop's pill opens the LOCAL workbench editor at
 *  the ref's start line (no-op without a bound folder) — mobile has no local
 *  editor surface, so the pill is a STATIC inline chip (P-03: "a mobile pill
 *  renderer (even a non-interactive one) is needed for history fidelity").
 *  Rendered as a nested <Text> span so the user bubble keeps its single
 *  layout pass (line-clamp + onTextLayout measurement unaffected). NOTE:
 *  border/radius on nested text render on Android; iOS paints the bgDepth3
 *  fill (the border is the degraded side — accepted, the chip still reads). */
function CodeRefPill({
  label,
  tokens,
  styles,
}: {
  label: string;
  tokens: ColorPalette;
  styles: Styles;
}) {
  return (
    <Text
      style={[
        styles.codeRefPill,
        {
          backgroundColor: tokens.elements.bgDepth3,
          borderColor: tokens.border,
          color: tokens.elements.textPrimary,
        },
      ]}
    >
      {label}
    </Text>
  );
}

/** User text with inline ⟦ref⟧ tokens → text + pill segments (desktop
 *  UserContentWithRefs, ChatMessageBubble.tsx:244-268): an echoed EXPANSION
 *  is first collapsed back into its token (collapseRefBlocks), then tokens
 *  split into pills. Token-less content (the overwhelming majority)
 *  returns the string UNTOUCHED — the same single text child as before this
 *  feature. */
function UserRefContent({
  content,
  tokens,
  styles,
}: {
  content: string;
  tokens: ColorPalette;
  styles: Styles;
}) {
  const raw = useMemo(() => collapseRefBlocks(content), [content]);
  const segments = useMemo(() => splitRefSegments(raw), [raw]);
  if (!segments) return raw;
  return (
    <>
      {segments.map((seg, i) =>
        seg.type === 'ref' ? (
          <CodeRefPill
            key={`ref-${i}-${seg.path}:${seg.start}:${seg.end}`}
            label={refLabel(seg.path, seg.start, seg.end)}
            tokens={tokens}
            styles={styles}
          />
        ) : (
          seg.text
        ),
      )}
    </>
  );
}

function UserMessageView({ message, tokens, styles }: { message: Message; tokens: ColorPalette; styles: Styles }) {
  const files = message.files ?? [];
  const images = files.filter(isImageFile);
  const otherFiles = files.filter((f) => !isImageFile(f));

  // [WAVE57 port] The bubble shows the user's PROMPT only. The bridge
  // directive and the upload fallback notes are transport artifacts: the
  // agent still receives every byte (the stored message, the outgoing
  // prompt and copy-raw keep every artifact byte — this is a pure
  // RENDER-side filter in lib/message-display.ts with an identity fast
  // path for artifact-free text), but the user's own bubble no longer
  // displays them. An artifacts-only send (directive was the whole
  // message, e.g. a files-only turn) keeps a muted placeholder so the
  // bubble never renders empty.
  const displayContent = useMemo(() => displayUserText(message.content), [message.content]);
  const contentHiddenOnly = displayContent.length === 0 && (message.content || '').length > 0;

  // Collapsed-by-default long-text handling: onTextLayout reports the
  // RENDERED line count (numberOfLines-capped), so >= MAX_LINES means the
  // text was (or is) truncated. The flag latches once true so the toggle
  // survives the expand re-layout (the guard stops re-measuring while
  // expanded — collapsing re-measures through the same handler). The
  // measurement follows displayContent: RN re-fires onTextLayout when the
  // text child changes, so the 6-line latch re-measures against the
  // FILTERED text automatically (Windows parity: measure deps [measure,
  // displayContent]).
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
        {!!displayContent && (
          <Text
            style={styles.userText}
            // [WAVE71] selectable REMOVED: native selection inside the
            // inverted FlatList is the scroll-jump bug source (Android's
            // selection auto-scroll uses non-flipped coordinates). Selection
            // moved to the SelectTextSheet (long-press the bubble).
            numberOfLines={expanded ? undefined : USER_TEXT_MAX_LINES}
            onTextLayout={handleTextLayout}
          >
            {/* W3-REF: ⟦ref⟧ tokens (desktop-authored cross-device histories)
                render as inline pills; token-less content passes through as
                the same raw string (legacy fast path). */}
            <UserRefContent content={displayContent} tokens={tokens} styles={styles} />
          </Text>
        )}
        {/* [WAVE57 port] Artifacts-only send (the directive / note was the
            whole message): the hidden artifacts still leave a muted trace
            instead of an empty bubble — the file chips above carry the
            attachment identity. */}
        {contentHiddenOnly && (
          <View style={styles.userArtifactNote}>
            <Text style={[styles.userArtifactNoteLabel, { color: tokens.elements.textSecondary }]}>
              Bridge instructions sent
            </Text>
          </View>
        )}
        {/* displayContent gate: an artifacts-only message has no text node,
            so onTextLayout never fires and `truncated` cannot be true — the
            guard is a belt-and-suspenders against the stale-latch corner
            case (content swapped under a mounted row). */}
        {!!displayContent && (truncated || expanded) && (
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
}: {
  content: string;
  isStreaming: boolean;
  messageDone: boolean;
}) {
  // Task 31 memoization: completed content parses once per string (bounded
  // module cache in lib/blocks) — FlatList remounts skip the scan entirely.
  const segments = useMemo(() => parseLegacySegments(content, messageDone), [content, messageDone]);
  if (!content) return null;
  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === 'md' && seg.text) {
          return <NativeMarkdown key={`md-${i}`} content={seg.text} streaming={isStreaming} />;
        }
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
        return (
          <GlmSegmentView
            key={`glm-${i}`}
            segment={seg}
            messageDone={messageDone}
            // desktop streamTailClass gate: `streaming && isLast`
            // (MarkdownRenderer.tsx:1125-1132) — computed per segment, so a
            // mid-stream ATTACH (the whole live row mounts on chat open)
            // still fades ONLY the tail, exactly like the desktop class
            // scope; hydrated history rows carry isStreaming=false.
            streaming={isStreaming && i === segments.length - 1}
          />
        );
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
  messageId,
  onAskSubmit,
  onAskSkip,
}: {
  blocks: ContentBlock[];
  isStreaming: boolean;
  messageDone: boolean;
  messageId?: string;
  onAskSubmit?: (answers: AskUserAnswer[], ref: AskUserCallRef) => void;
  onAskSkip?: (ref: AskUserCallRef) => void;
}) {
  const groups = useMemo(() => groupChainSegments(blocks), [blocks]);
  const lastGroup = groups.length - 1;

  return (
    <>
      {groups.map((g, gi) => {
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
              messageId={messageId}
              onAskSubmit={onAskSubmit}
              onAskSkip={onAskSkip}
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
                messageId={messageId}
                onAskSubmit={onAskSubmit}
                onAskSkip={onAskSkip}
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
                  messageId={messageId}
                  onAskSubmit={onAskSubmit}
                  onAskSkip={onAskSkip}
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
                messageId={messageId}
                onAskSubmit={onAskSubmit}
                onAskSkip={onAskSkip}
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

/** The regenerate affordance on the LAST completed assistant row — the port
 *  of VS Code's workbench.action.chat.retry (chatTitleActions.ts:172:
 *  Codicon.refresh + label "Retry", ChatMessageFooter on the last response).
 *  One tap re-sends the turn's original user message through the screen's
 *  handleRegenerate: the old response is removed and replaced by a fresh
 *  stream. Same visual language as CopyRawButton (icon + label pill) —
 *  desktop ChatMessageBubble.tsx:708-728 (MCI refresh 14 + copyRow/
 *  copyLabel, both textTertiary). */
function RetryButton({
  onRetry,
  tokens,
  styles,
}: {
  onRetry: () => void;
  tokens: ColorPalette;
  styles: Styles;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Retry"
      onPress={onRetry}
      style={styles.copyRow}
      hitSlop={{ top: 8, bottom: 8, right: 8 }}
    >
      <MaterialCommunityIcons name="refresh" size={14} color={tokens.elements.textTertiary} />
      <Text style={[styles.copyLabel, { color: tokens.elements.textTertiary }]}>Retry</Text>
    </Pressable>
  );
}

// ─── Assistant message (Amplify AssistantMessage.tsx, mobile-adapted) ────

function AssistantMessageView({
  message,
  isStreaming,
  onAskSubmit,
  onAskSkip,
  onRetry,
  tokens,
  styles,
}: {
  message: Message;
  isStreaming: boolean;
  onAskSubmit?: (answers: AskUserAnswer[], ref: AskUserCallRef) => void;
  onAskSkip?: (ref: AskUserCallRef) => void;
  onRetry?: () => void;
  tokens: ColorPalette;
  styles: Styles;
}) {
  const hasThinking = typeof message.thinkingContent === 'string' && message.thinkingContent.length > 0;
  const hasStatuses = !!message.statusHistory && message.statusHistory.length > 0;
  const hasBlocks = hasRenderableBlocks(message);
  const messageDone = message.done === true;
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
          messageId={message.id}
          onAskSubmit={onAskSubmit}
          onAskSkip={onAskSkip}
        />
      ) : (
        <>
          {/* collapsible Thinking panel — reasoning content accumulated
              from phase:'thinking' deltas (live) or thinkingContent
              (rehydrated messages without blocks) */}
          {hasThinking && <ThinkingPanel content={message.thinkingContent} isStreaming={isStreaming} />}

          {/* markdown body (+ legacy glm_block/details segments) */}
          <TextSegments content={message.content} isStreaming={isStreaming} messageDone={messageDone} />
        </>
      )}

      {/* statusHistory → ToolInvocationGroup-style collapsible chips */}
      {hasStatuses && <StatusHistoryGroup statuses={message.statusHistory!} isStreaming={isStreaming} />}

      {/* assistant action row (VS Code ChatMessageFooter placement): copy
          the whole message in raw markdown (Task 32 — hidden while streaming,
          nothing settled to copy yet) + Retry (WAVE14-S3 — the regenerate
          affordance the screen attaches to the eligible last assistant row;
          desktop renders both side by side in one row, gap 12). */}
      {(messageDone || onRetry) && (
        <View style={styles.assistantActions}>
          {messageDone && <CopyRawButton raw={rawMarkdown} tokens={tokens} styles={styles} />}
          {!!onRetry && <RetryButton onRetry={onRetry} tokens={tokens} styles={styles} />}
        </View>
      )}

      {/* (error card removed — errors are toast-only per user directive) */}

      {/* streaming placeholder before the first token (no caret in Amplify —
          this is the shimmer equivalent of the empty-answer limbo) */}
      {isStreaming && !hasBlocks && !message.content && !hasThinking && !hasStatuses && (
        <View style={styles.pendingRow}>
          {/* W3-SHIM: exact gradient shimmer on the "Thinking..." limbo row
              (desktop ChatMessageBubble.tsx:819 — pendingText geometry rides
              the style, the sweep owns the color via its zinc pair). */}
          <TextShimmer style={styles.pendingText}>Thinking...</TextShimmer>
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

function ChatMessageBubbleImpl({ message, isStreaming = false, onAskSubmit, onAskSkip, onRetry, onRequestTextSelection }: ChatMessageBubbleProps) {
  // theme(scheme) — the sanctioned palette (replaces the amplifyTokens shadow
  // palette; the Amplify token keys map 1:1 onto the elements.* compat layer).
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const tokens = theme(scheme);
  const styles = useMemo(() => makeStyles(tokens), [tokens]);

  // [WAVE71] long-press → SelectTextSheet. The wrapper is a plain
  // Pressable whose ONLY gesture is onLongPress — child touchables (links,
  // buttons, code-copy) still claim their own presses; the long-press fires
  // on the text/dot regions, exactly where selection is wanted.
  const longPress = onRequestTextSelection ? () => onRequestTextSelection(message) : undefined;
  if (message.role === 'user') {
    return (
      <Pressable onLongPress={longPress} delayLongPress={350} style={styles.rowWrap} disabled={!longPress}>
        <UserMessageView message={message} tokens={tokens} styles={styles} />
      </Pressable>
    );
  }
  // assistant + system both render on the assistant rail
  return (
    <Pressable onLongPress={longPress} delayLongPress={350} style={styles.rowWrap} disabled={!longPress}>
      <AssistantMessageView
        message={message}
        isStreaming={isStreaming}
        onAskSubmit={onAskSubmit}
        onAskSkip={onAskSkip}
        onRetry={onRetry}
        tokens={tokens}
        styles={styles}
      />
    </Pressable>
  );
}

export const ChatMessageBubble = memo(
  ChatMessageBubbleImpl,
  // onRetry participates (the Retry pill must flip when the tail moves or a
  // stream starts/stops — the screen derives eligibility, so the presence
  // flip re-renders the row even though the message object is unchanged);
  // desktop's comparator carries the equivalent canRetry flag
  // (ChatMessageBubble.tsx:869-877 — onRetry identity is comparator-shielded
  // there; here presence+identity both ride the comparison because the
  // screen binds the callback per-render).
  (a, b) => a.message === b.message && a.isStreaming === b.isStreaming && a.onRetry === b.onRetry,
);
ChatMessageBubble.displayName = 'ChatMessageBubble';

// ─── Styles (Amplify values; see per-rule comments) ──────────────────────

type Styles = ReturnType<typeof makeStyles>;

function makeStyles(tokens: ColorPalette) {
  return StyleSheet.create({
    // ── user (UserMessage.tsx) ──
    // [WAVE71] long-press gesture surface wrapping a whole message row.
    rowWrap: {
      width: '100%',
    },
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
    // W3-REF inline pill (desktop CodeRefPill: mono 12/16, padding 1px 6px,
    // margin 0 2px, radius 4, bgDepth3 + 1px border, textPrimary).
    codeRefPill: {
      fontFamily: fonts.mono,
      fontSize: 12,
      lineHeight: 16,
      paddingHorizontal: 6,
      marginHorizontal: 2,
      borderRadius: 4,
      borderWidth: 1,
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
    // [WAVE57 port] Artifacts-only user send (bridge directive / fallback
    // note was the whole message): the hidden artifacts still leave a
    // visible trace — muted italic one-liner (Windows userArtifactNote /
    // userArtifactNoteLabel values, RN units: lineHeight '18px' → 18,
    // fontWeight 400 → '400').
    userArtifactNote: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      minHeight: 20,
    },
    userArtifactNoteLabel: {
      fontSize: 13,
      lineHeight: 18,
      fontStyle: 'italic',
      fontWeight: '400',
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
    // assistant action row (VS Code ChatMessageFooter): Copy + Retry side by
    // side, left-aligned on the assistant rail (desktop assistantActions —
    // same vertical rhythm as the bare copyRow, round-36 compact metrics,
    // gap 12 between the pills).
    assistantActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginTop: 0,
      minHeight: 24,
      alignSelf: 'flex-start',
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
