/**
 * ChatMessageBubble — React Native port of Amplify's message anatomy
 * (Amplify/app/components/chat/UserMessage.tsx + AssistantMessage.tsx),
 * mobile-adapted, with the z.ai message contract (lib/types.ts — R3 §2.6).
 *
 * [FORM] anatomy map (see reviews/build-6c-messages.md for the full table):
 *
 *   UserMessage        row, right-aligned; username label (11px medium
 *                      textSecondary) + 20px avatar ABOVE the bubble; bubble
 *                      = bg depth-2, 1px border, radius 16 / top-right 2px
 *                      (rounded-2xl rounded-tr-sm), px 14 py 10, max-w 85%;
 *                      image attachments (≤250px) then content.
 *
 *   AssistantMessage   flat (no bubble), full width:
 *     ┌──────────────────────────────────────────────┐
 *     │ [◇] GLM-5.3                                  │ ← model identity header
 *     │ ▾ Thinking…            (ThinkingPanel)       │ ← collapsible, shimmer
 *     │ [icon] status row      (StatusHistoryGroup)  │ ← ToolInvocation style
 *     │ <markdown body>        (MarkdownRenderer)    │ ← Amplify scss typography
 *     │ [!] error card                               │ ← ChatAlert form
 *     │ [favicon] source chip  (link chips)          │ ← citations
 *     └──────────────────────────────────────────────┘
 *
 * [API] every field consumed is a documented z.ai message field:
 *   content, files, sources, statusHistory, error, model/modelName
 *   (R3 §2.6), thinkingContent (R2 §5.3 thinking phase — see follow-up note).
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

import { useSession } from '@/lib/session';
import type { Message, MessageFile, MessageSource } from '@/lib/types';
import { MarkdownRenderer } from './markdown/MarkdownRenderer';
import { ThinkingPanel, Shimmer } from './markdown/ThinkingPanel';
import { StatusHistoryGroup } from './markdown/StatusChips';
import { getAmplifyTokens } from './markdown/amplifyTokens';

export interface ChatMessageBubbleProps {
  message: Message;
  isStreaming?: boolean;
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
  const { user } = useSession();
  const files = message.files ?? [];
  const images = files.filter(isImageFile);
  const otherFiles = files.filter((f) => !isImageFile(f));

  const username = user?.name || 'You';
  const avatarUrl = typeof user?.profile_image_url === 'string' && /^https?:\/\//.test(user.profile_image_url)
    ? user.profile_image_url
    : null;
  const initial = (username || 'Y').charAt(0).toUpperCase();

  return (
    <View style={styles.userRoot}>
      {/* header row — username label + avatar (justify-end) */}
      <View style={styles.userHeader}>
        <Text style={[styles.userLabel, { color: tokens.textSecondary }]}>{username}</Text>
        {avatarUrl ? (
          <Image source={{ uri: avatarUrl }} style={[styles.userAvatar, { borderColor: tokens.border }]} />
        ) : (
          // i-ph:user-circle-fill fallback
          <MaterialCommunityIcons name="account-circle" size={20} color={tokens.textSecondary} />
        )}
      </View>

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
          <Text style={styles.userText}>{message.content}</Text>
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

// ─── Assistant message (Amplify AssistantMessage.tsx, mobile-adapted) ────

function AssistantMessageView({
  message,
  isStreaming,
  tokens,
  styles,
}: {
  message: Message;
  isStreaming: boolean;
  tokens: ReturnType<typeof getAmplifyTokens>;
  styles: Styles;
}) {
  const hasThinking = typeof message.thinkingContent === 'string' && message.thinkingContent.length > 0;
  const hasStatuses = !!message.statusHistory && message.statusHistory.length > 0;
  const modelName = message.modelName || message.model || 'Assistant';
  const errorContent = message.error?.content ?? (message.error?.code != null ? String(message.error.code) : null);

  return (
    <View style={styles.assistantRoot}>
      {/* model identity header (text-sm textSecondary mb-2 row slot) */}
      <View style={styles.assistantHeader}>
        <MaterialCommunityIcons name="brain" size={18} color={tokens.textSecondary} />
        <Text style={[styles.assistantModelName, { color: tokens.textSecondary }]} numberOfLines={1}>
          {modelName}
        </Text>
      </View>

      {/* collapsible Thinking panel — ONLY when reasoning content exists.
          (Wiring phase==='thinking' deltas into Message.thinkingContent in
          index.tsx is the documented follow-up; until then this renders for
          rehydrated messages that carry the field.) */}
      {hasThinking && <ThinkingPanel content={message.thinkingContent} isStreaming={isStreaming} />}

      {/* statusHistory → ToolInvocationGroup-style collapsible chips */}
      {hasStatuses && <StatusHistoryGroup statuses={message.statusHistory!} isStreaming={isStreaming} />}

      {/* error state — ChatAlert form (bg depth-2 card, warning icon, details box) */}
      {message.error && errorContent && (
        <View style={[styles.errorCard, { backgroundColor: tokens.bgDepth2, borderColor: tokens.border }]}>
          <View style={styles.errorIconBox}>
            <MaterialCommunityIcons name="alert" size={20} color={tokens.iconError} />
          </View>
          <View style={styles.errorBody}>
            <Text style={[styles.errorTitle, { color: tokens.textPrimary }]}>Error</Text>
            {!!message.error.code && (
              <Text style={[styles.errorCode, { color: tokens.textSecondary }]}>code: {String(message.error.code)}</Text>
            )}
            <View style={[styles.errorDetailBox, { backgroundColor: tokens.bgDepth3 }]}>
              <Text style={[styles.errorDetailText, { color: tokens.textSecondary }]} numberOfLines={4}>
                Error: {errorContent}
              </Text>
            </View>
          </View>
        </View>
      )}

      {/* markdown body — Amplify Markdown.tsx typography via scss port */}
      {!!message.content && (
        <MarkdownRenderer content={message.content} streaming={isStreaming} variant="answer" />
      )}

      {/* streaming placeholder before the first token (no caret in Amplify —
          this is the shimmer equivalent of the empty-answer limbo) */}
      {isStreaming && !message.content && !hasThinking && !hasStatuses && (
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

function ChatMessageBubbleImpl({ message, isStreaming = false }: ChatMessageBubbleProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);
  const styles = useMemo(() => makeStyles(tokens), [tokens]);

  if (message.role === 'user') {
    return <UserMessageView message={message} tokens={tokens} styles={styles} />;
  }
  // assistant + system both render on the assistant rail
  return <AssistantMessageView message={message} isStreaming={isStreaming} tokens={tokens} styles={styles} />;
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
      // flex flex-col items-end gap-1 w-full pt-2 pb-1
      alignItems: 'flex-end',
      gap: 4,
      paddingTop: 8,
      paddingBottom: 4,
      width: '100%',
    },
    userHeader: {
      // flex items-center gap-1.5 mb-0.5 justify-end
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 6,
      marginBottom: 2,
      maxWidth: '85%',
    },
    userLabel: {
      // text-[11px] font-medium
      fontSize: 11,
      fontWeight: '500',
    },
    userAvatar: {
      // w-5 h-5 rounded-full border
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 1,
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
      // prose-sm leading-relaxed → 14px / 1.625
      fontSize: 14,
      lineHeight: 23,
      color: tokens.textPrimary,
    },
    // ── assistant (AssistantMessage.tsx rail) ──
    assistantRoot: {
      // group relative overflow-hidden w-full (+ Messages.client py-3 rail)
      width: '100%',
      paddingVertical: 12,
    },
    assistantHeader: {
      // text-sm textSecondary mb-2 header row slot + model identity
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 8,
    },
    assistantModelName: {
      fontSize: 14,
      flexShrink: 1,
    },
    pendingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 24,
    },
    pendingText: {
      fontSize: 14,
    },
    // ── error (ChatAlert.tsx) ──
    errorCard: {
      // rounded-lg border bg depth-2 p-4 mb-2, flex items-start
      flexDirection: 'row',
      alignItems: 'flex-start',
      borderRadius: 8,
      borderWidth: 1,
      padding: 16,
      marginBottom: 8,
    },
    errorIconBox: {
      // flex-shrink-0 icon slot
      width: 28,
      alignItems: 'center',
    },
    errorBody: {
      // ml-3 flex-1
      flex: 1,
      marginLeft: 12,
    },
    errorTitle: {
      // text-sm font-medium textPrimary
      fontSize: 14,
      fontWeight: '500',
    },
    errorCode: {
      fontSize: 12,
      marginTop: 2,
    },
    errorDetailBox: {
      // text-xs bg depth-3 rounded mt-4 (tightened to mt-2 on mobile)
      borderRadius: 4,
      paddingHorizontal: 8,
      paddingVertical: 8,
      marginTop: 8,
    },
    errorDetailText: {
      fontSize: 12,
      lineHeight: 17,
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
