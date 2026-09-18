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
 *     │ <markdown body>        (MarkdownRenderer)    │ ← Amplify scss typography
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
import React, { memo, useMemo } from 'react';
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

import type { ContentBlock, Message, MessageFile, MessageSource } from '@/lib/types';
import { hasRenderableBlocks, isToolCallsBlock, parseLegacySegments, type ToolCallsBlock } from '@/lib/blocks';
import { MarkdownRenderer } from './markdown/MarkdownRenderer';
import { ThinkingPanel, Shimmer } from './markdown/ThinkingPanel';
import { StatusHistoryGroup } from './markdown/StatusChips';
import { ToolCallsGroup } from './blocks/ToolCallsGroup';
import { ToolProcessGroup } from './blocks/ToolProcessGroup';
import { GlmSegmentView } from './blocks/GlmBlockCards';
import { getAmplifyTokens } from './markdown/amplifyTokens';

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

function UserMessageView({ message, tokens, styles }: { message: Message; tokens: ReturnType<typeof getAmplifyTokens>; styles: Styles }) {
  const files = message.files ?? [];
  const images = files.filter(isImageFile);
  const otherFiles = files.filter((f) => !isImageFile(f));

  return (
    <View style={styles.userRoot}>
      {/* (header row — username label + avatar — REMOVED per user directive:
          "remove user name and profile icon from user bubbles") */}

      {/* bubble — bg depth-2, border, rounded-2xl rounded-tr-sm, px-3.5 py-2.5 */}
      <View style={[styles.userBubble, { backgroundColor: tokens.bgDepth2, borderColor: tokens.border }]}>
        {images.length > 0 && (
          <View style={styles.userImages}>
            {images.map((f, i) => (
              <View key={`img-${i}`} style={[styles.userImageFrame, { borderColor: tokens.borderSoft, backgroundColor: tokens.bgDepth1 }]}>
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
          <View key={`file-${i}`} style={[styles.userFileChip, { backgroundColor: tokens.bgDepth3 }]}>
            <MaterialCommunityIcons name="file-document-outline" size={14} color={tokens.textSecondary} />
            <Text style={[styles.userFileName, { color: tokens.textSecondary }]} numberOfLines={1}>
              {f.name ?? f.url.split('/').pop() ?? 'file'}
            </Text>
          </View>
        ))}
        {!!message.content && (
          <Text style={styles.userText} selectable>
            {message.content}
          </Text>
        )}
      </View>
    </View>
  );
}

// ─── Source chips (Amplify citations; Message.sources — R2 §5.2) ─────────

function SourceChip({ source, tokens, styles }: { source: MessageSource; tokens: ReturnType<typeof getAmplifyTokens>; styles: Styles }) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open source: ${source.title}`}
      onPress={() => openSource(source.url)}
      style={({ pressed }) => [styles.sourceChip, { backgroundColor: pressed ? tokens.bgDepth3 : tokens.bgDepth2, borderColor: tokens.border }]}
      hitSlop={{ top: 4, bottom: 4 }}
    >
      {source.favicon ? (
        <Image source={{ uri: source.favicon }} style={styles.sourceFavicon} />
      ) : (
        <MaterialCommunityIcons name="web" size={14} color={tokens.link} />
      )}
      <Text style={[styles.sourceTitle, { color: tokens.link }]} numberOfLines={1}>
        {source.title}
      </Text>
      <MaterialCommunityIcons name="open-in-new" size={12} color={tokens.textTertiary} />
    </Pressable>
  );
}

// ─── Segment pipeline (blocks / legacy markdown tokens) ─────────────────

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
          return <MarkdownRenderer key={`md-${i}`} content={seg.text} streaming={isStreaming} variant="answer" />;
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
        return <GlmSegmentView key={`glm-${i}`} segment={seg} messageDone={messageDone} />;
      })}
    </>
  );
}

/** content_blocks pipeline — server-ordered segments (bundle p4 dispatch:
 *  reasoning → ThinkingCard, tool_calls → trace/chain renderer, text →
 *  markdown body). Anything unknown is skipped forward-compatibly.
 *  Consecutive reasoning blocks are chain-grouped into ONE ThinkingPanel
 *  with rail steps (web thinking_chain_container grouping — one header,
 *  contiguous 1px-rail rows; avoids a stack of separate headers).
 *  Task 30-f: consecutive tool_calls blocks likewise collapse into ONE
 *  ToolProcessGroup accordion ("like thought process which can be opened
 *  for extraction") — a lone single-call run stays a flat row. */
function BlocksPipeline({
  blocks,
  isStreaming,
  messageDone,
  onAskSubmit,
}: {
  blocks: ContentBlock[];
  isStreaming: boolean;
  messageDone: boolean;
  onAskSubmit?: (text: string) => void;
}) {
  const groups = useMemo(() => {
    type Group =
      | { kind: 'reasoning'; steps: string[] }
      | { kind: 'tools'; blocks: ToolCallsBlock[]; index: number }
      | { kind: 'block'; block: ContentBlock; index: number };
    const out: Group[] = [];
    blocks.forEach((b, i) => {
      if (b.type === 'reasoning' && typeof b.content === 'string' && b.content) {
        const last = out[out.length - 1];
        if (last && last.kind === 'reasoning') last.steps.push(b.content);
        else out.push({ kind: 'reasoning', steps: [b.content] });
        return;
      }
      if (isToolCallsBlock(b)) {
        const last = out[out.length - 1];
        if (last && last.kind === 'tools') last.blocks.push(b);
        else out.push({ kind: 'tools', blocks: [b], index: i });
        return;
      }
      out.push({ kind: 'block', block: b, index: i });
    });
    return out;
  }, [blocks]);

  return (
    <>
      {groups.map((g) => {
        if (g.kind === 'reasoning') {
          return <ThinkingPanel key={`chain-${g.steps[0].slice(0, 16)}-${g.steps.length}`} steps={g.steps} isStreaming={isStreaming} />;
        }
        if (g.kind === 'tools') {
          const only = g.blocks.length === 1 ? g.blocks[0] : null;
          const onlyCalls = only && Array.isArray(only.content) ? only.content : [];
          const isSingleFlat =
            g.blocks.length === 1 &&
            onlyCalls.length === 1 &&
            onlyCalls[0]?.function?.name !== 'AskUserQuestion';
          // A lone single-call run renders exactly as before (flat row) —
          // an accordion around one action is pure friction.
          if (isSingleFlat && only) {
            return <ToolCallsGroup key={`blk-${g.index}`} block={only} messageDone={messageDone} onAskSubmit={onAskSubmit} />;
          }
          return (
            <ToolProcessGroup
              key={`tools-${g.index}`}
              blocks={g.blocks}
              messageDone={messageDone}
              isStreaming={isStreaming}
              onAskSubmit={onAskSubmit}
            />
          );
        }
        const b = g.block;
        const i = g.index;
        if (isToolCallsBlock(b)) {
          return <ToolCallsGroup key={`blk-${i}`} block={b} messageDone={messageDone} onAskSubmit={onAskSubmit} />;
        }
        if (b.type === 'text' && typeof b.content === 'string') {
          return <TextSegments key={`blk-${i}`} content={b.content} isStreaming={isStreaming} messageDone={messageDone} />;
        }
        return null;
      })}
    </>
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
  tokens: ReturnType<typeof getAmplifyTokens>;
  styles: Styles;
}) {
  const hasThinking = typeof message.thinkingContent === 'string' && message.thinkingContent.length > 0;
  const hasStatuses = !!message.statusHistory && message.statusHistory.length > 0;
  const hasBlocks = hasRenderableBlocks(message);
  const messageDone = message.done === true;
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

      {/* (error card removed — errors are toast-only per user directive) */}

      {/* streaming placeholder before the first token (no caret in Amplify —
          this is the shimmer equivalent of the empty-answer limbo) */}
      {isStreaming && !hasBlocks && !message.content && !hasThinking && !hasStatuses && (
        <View style={styles.pendingRow}>
          <Shimmer duration={1}>
            <Text style={[styles.pendingText, { color: tokens.textTertiary }]}>Thinking...</Text>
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
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);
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

function makeStyles(tokens: ReturnType<typeof getAmplifyTokens>) {
  return StyleSheet.create({
    // ── user (UserMessage.tsx) ──
    userRoot: {
      // flex flex-col items-end gap-1 w-full pt-2 pb-1 (header row removed —
      // user directive; bubble starts the row)
      alignItems: 'flex-end',
      gap: 4,
      paddingTop: 8,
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
      color: tokens.textPrimary,
    },
    // ── assistant (AssistantMessage.tsx rail) ──
    assistantRoot: {
      // group relative overflow-hidden w-full (+ Messages.client py-3 rail)
      width: '100%',
      paddingVertical: 12,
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
