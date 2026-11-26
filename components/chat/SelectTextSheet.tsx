/**
 * SelectTextSheet — [WAVE71] the text-selection surface (fixes the
 * "long-press makes the chat shoot up" bug).
 *
 * THE BUG (user report): long-pressing markdown text in the chat scrolled
 * the chat "way up" and no selection ever completed — a vicious cycle of
 * chase-and-lose. Root cause: the chat list is an INVERTED FlatList
 * (Round 43) and the message text was rendered `selectable`. Android's
 * native text-selection auto-scroll ("bring selection into view") uses
 * NON-flipped coordinates, so starting a selection inside an inverted list
 * scrambles the content offset — the violent jump. The selection
 * re-layout also fights maintainVisibleContentPosition. RN has no fix;
 * every in-list selectable Text is a jump ticket.
 *
 * THE FIX: in-list text is NOT selectable anymore (see ChatMessageBubble
 * + the markdown renderers). Long-pressing ANY message bubble opens THIS
 * sheet — a plain RN Modal + a NON-inverted ScrollView where native
 * selection works perfectly. Text is fully selectable + draggable here
 * (no inverted geometry, no mVCP, no gesture conflict with bottom-sheet
 * drag handlers). A Copy button copies the whole raw text (the
 * CopyRawButton derivation: text blocks joined, else content; user
 * messages pass their display text).
 *
 * Deliberately a plain RN Modal rather than @expo/ui / @gorhom bottom
 * sheets: those own drag gestures that fight the OS selection handles.
 */
import React, { useCallback, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
  type ViewStyle,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { theme, resolveScheme, fonts, type ColorPalette } from '@/constants/tokens';
import { copyText } from '@/lib/native-caps';
import { showMiniToast } from '@/lib/toast';
import { displayUserText } from '@/lib/message-display';
import type { Message } from '@/lib/types';
import { hasRenderableBlocks } from '@/lib/blocks';

/** Same derivation as the assistant copy button (text blocks joined → raw
 *  markdown; else content; user rows use their display text). */
function selectableTextFor(message: Message): string {
  if (message.role === 'user') return displayUserText(message.content);
  if (hasRenderableBlocks(message)) {
    return (message.content_blocks ?? [])
      .filter((b) => b.type === 'text' && typeof b.content === 'string')
      .map((b) => String(b.content))
      .join('\n\n');
  }
  return message.content;
}

export function SelectTextSheet({
  message,
  onClose,
}: {
  /** The message to select from; null (or omitted) renders nothing. */
  message: Message | null;
  onClose: () => void;
}) {
  const scheme = resolveScheme(useColorScheme());
  const tokens = theme(scheme);
  const styles = useMemo(() => makeStyles(tokens), [tokens]);
  const [copied, setCopied] = useState(false);

  const text = useMemo(() => (message ? selectableTextFor(message) : ''), [message]);

  const copy = useCallback(() => {
    void copyText(text).then((ok) => {
      if (!ok) {
        showMiniToast('Copy unavailable — update the app', 'error');
        return;
      }
      setCopied(true);
      showMiniToast('Copied');
      setTimeout(() => setCopied(false), 1600);
    });
  }, [text]);

  if (!message) return null;

  return (
    <Modal
      visible
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={onClose}
      accessibilityLabel="Select text"
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close text selection" onPress={onClose} />
        <View style={styles.panel}>
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1}>
              {message.role === 'user' ? 'Your message' : 'Response text'}
            </Text>
            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Copy all text"
                onPress={copy}
                style={styles.headerBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <MaterialCommunityIcons
                  name={copied ? 'check' : 'content-copy'}
                  size={18}
                  color={tokens.elements.textPrimary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={onClose}
                style={styles.headerBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <MaterialCommunityIcons name="close" size={20} color={tokens.elements.textPrimary} />
              </Pressable>
            </View>
          </View>
          <Text style={styles.hint}>
            Long-press the text below to select — drag the handles, then copy from the system menu.
          </Text>
          {/* The selection surface: a PLAIN (non-inverted) ScrollView —
              native selection works flawlessly here (no inverted geometry
              for Android's selection auto-scroll to mis-flip). */}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.selectable} selectable>
              {text}
            </Text>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

type SheetStyles = ReturnType<typeof makeStyles>;

function makeStyles(tokens: ColorPalette) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(0,0,0,0.45)',
    } as ViewStyle,
    panel: {
      maxHeight: '78%',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      backgroundColor: tokens.elements.bgDepth1,
      borderTopWidth: 1,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: tokens.border,
      paddingBottom: 24,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 4,
    },
    title: {
      fontSize: 15,
      fontWeight: '600',
      color: tokens.elements.textPrimary,
      flexShrink: 1,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    headerBtn: {
      padding: 8,
    },
    hint: {
      fontSize: 12,
      color: tokens.elements.textTertiary,
      paddingHorizontal: 16,
      paddingBottom: 6,
    },
    scroll: {
      flexGrow: 0,
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 8,
    },
    selectable: {
      // Mono keeps code blocks aligned when selected; body prose is the
      // majority of the text and reads fine at this size (the sheet is for
      // EXTRACTION, not display).
      fontFamily: fonts.mono,
      fontSize: 13,
      lineHeight: 21,
      color: tokens.elements.textPrimary,
    },
  });
}
