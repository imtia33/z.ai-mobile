/**
 * HistoryRow — one chat row inside the history drawer.
 *
 * FORM port of Amplify app/components/sidebar/HistoryItem.tsx (structure
 * verbatim-adapted to touch):
 *   - truncated one-line title (`truncate` → numberOfLines=1);
 *   - "New chat" placeholder label, italic + muted when the title is empty —
 *     the description is generated asynchronously (R2 chat:title SSE), so
 *     the placeholder keeps the item legible (HistoryItem.tsx:39–45);
 *   - active-chat highlight (route id === item id → tinted bg + brighter
 *     text, HistoryItem.tsx:80–82);
 *   - hover action cluster → touch translation: a trailing ⋯ menu built
 *     from plain Pressable + RN Views (NO new deps). Hover-only affordances
 *     do not exist on touch (review-4e §2.2.2).
 *
 * SUBSTANCE (z.ai documented contract, R3 only — never Amplify's IndexedDB):
 *   - Pin/Unpin → POST /api/v1/chats/{id}/pin with the explicit {pinned}
 *     body (R3 P1 + §8.2 determinism note); wired in ChatHistoryDrawer.
 *   - Delete → DELETE /api/v1/chats/{id} (R3 C5), confirmed via RN
 *     Alert.alert with the same copy as Amplify's delete dialog
 *     (Menu.client.tsx:525–534: "Delete Chat?" / "You are about to delete…").
 *   - Rename → POST /api/v1/chats/{id} with body {chat:{title}} — a
 *     title-only PARTIAL update. [round 45, from the live web bundle
 *     prod-fe-1.1.103: the web's rename is exactly `V1(token, id,
 *     {title})` — NO GET, NO full-replace.] The old "no title-only endpoint
 *     → would wipe history (LWW)" assumption was WRONG; renaming from a
 *     summary-only row is safe. UX mirrors the web's inline edit: the row
 *     title swaps to a focused TextInput (Enter saves, Escape/backdrop
 *     cancels, blur saves when changed — web keydown handlers parity).
 *   - Archive is DEFERRED: lib/chat-api.ts has no archiveChat() yet — add
 *     POST /api/v1/chats/{id}/archive body {archived:true} (R3 P2) and
 *     wire it here.
 *
 * PERF (Windows round-44 parity): exported as React.memo with a custom
 * comparator — the drawer's single-open ⋯-menu state re-creates renderItem
 * on every toggle, which used to re-render ALL visible rows. The contract
 * below is built for that comparator: the row takes the chat OBJECT plus
 * drawer-owned STABLE callbacks (no per-row closures baked here) — inline
 * arrows at the call site would defeat the memo (the Windows drawer still
 * has that bug; we port the fix, not the bug).
 *
 * RULES.md: every string inside <Text>; menu items ≥ 44px tall.
 */
import React, { memo, useCallback, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, useColorScheme, Alert, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { theme, resolveScheme, dropdownShadowStyle } from '@/constants/tokens';
import type { ChatSummary } from '@/lib/types';

/**
 * Row payload — both ChatSummary (R3 L1) and Chat (R3 L2 pinned) satisfy it
 * structurally. Items keep object identity across drawer re-renders (state
 * arrays are replaced wholesale on fetch, never mutated in place), which is
 * what the memo comparator's `chat` identity check relies on.
 */
export type HistoryChat = Pick<ChatSummary, 'id' | 'title' | 'type' | 'updated_at'>;

interface HistoryRowProps {
  /** Drawer row key (FlatList key: `pin-${id}` / `${id}`) — forwarded on
   *  menu open/close so the drawer tracks its single-open menu without
   *  per-row closures in the render output. */
  rowKey: string;
  /** Row payload (title falls back to the italic "New chat" placeholder). */
  chat: HistoryChat;
  /** Active-chat highlight (Amplify: urlId === item.urlId). */
  isActive: boolean;
  /** Current pinned state (drives Pin/Unpin label + toggle direction). */
  pinned: boolean;
  /** Whether the ⋯ menu is open for this row (drawer-owned, single-open). */
  menuOpen: boolean;
  /** Drawer-owned STABLE callback — (rowKey, open). */
  onMenuOpenChange: (key: string, open: boolean) => void;
  /** Drawer-owned STABLE callback — row press → open the chat (the drawer
   *  closes itself + calls onOpenChat with the row hint). */
  onOpen: (chat: HistoryChat) => void;
  /** Drawer-owned STABLE callback — Pin/Unpin (POST /pin, explicit
   *  {pinned} body — wired in the drawer). */
  onTogglePin: (chatId: string, next: boolean) => void;
  /** Drawer-owned STABLE callback — Delete (DELETE /chats/{id} — confirmed
   *  below via Alert.alert). */
  onDelete: (chatId: string) => void;
  /** Drawer-owned STABLE callback — Rename (POST /chats/{id} body
   *  {chat:{title}} — called with the TRIMMED non-empty new title). */
  onRename: (chatId: string, nextTitle: string) => void;
}

function HistoryRowImpl({
  rowKey,
  chat,
  isActive,
  pinned,
  menuOpen,
  onMenuOpenChange,
  onOpen,
  onTogglePin,
  onDelete,
  onRename,
}: HistoryRowProps) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);

  const textColor = c.mutedForeground;
  const activeTextColor = c.foreground;
  const placeholderColor = c.muted;
  const activeRowBg = c.elements.itemBackgroundActive;
  const menuBg = c.overlay;
  const borderColor = c.border;
  const dangerColor = c.danger;

  /*
   * Display label: fall back to "New chat" when no title has been generated
   * yet (HistoryItem.tsx:45 — displayLabel + italic placeholder styling).
   */
  const displayLabel = chat.title.trim() || 'New chat';
  const isPlaceholder = !chat.title.trim();

  const handleDeletePress = () => {
    onMenuOpenChange(rowKey, false);
    Alert.alert(
      'Delete Chat?',
      `You are about to delete ${displayLabel}.\n\nAre you sure you want to delete this chat?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => onDelete(chat.id) },
      ],
    );
  };

  // [round 45] INLINE RENAME (web parity — the web swaps the row title for a
  // focused `chat-title-input-{id}` input). Enter commits, Escape is not a
  // mobile gesture so the backdrop tap + empty draft are the cancel paths,
  // blur commits when the draft changed (web keydown/blur handlers parity).
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const inputRef = useRef<TextInput>(null);

  const commitRename = useCallback(
    (raw: string) => {
      const next = raw.trim();
      setRenaming(false);
      // Web guards: empty → error toast ("Title cannot be an empty
      // string."), unchanged → no request.
      if (!next || next === chat.title.trim()) return;
      onRename(chat.id, next);
    },
    [chat.id, chat.title, onRename],
  );

  const startRename = useCallback(() => {
    onMenuOpenChange(rowKey, false);
    setRenameDraft(chat.title); // raw title — web prefills e.title, not the placeholder
    setRenaming(true);
    // Focus on the next paint (the input mounts with this state flip).
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [chat.title, onMenuOpenChange, rowKey]);

  const handlePinPress = () => {
    onMenuOpenChange(rowKey, false);
    onTogglePin(chat.id, !pinned);
  };

  return (
    <View style={[styles.rowWrap, isActive && { backgroundColor: activeRowBg }]}>
      {renaming ? (
        /* Inline rename input — the web's `chat-title-input-{id}` parity:
         * single-line, fills the row, submit commits + blur commits. */
        <TextInput
          ref={inputRef}
          value={renameDraft}
          onChangeText={setRenameDraft}
          onSubmitEditing={() => commitRename(renameDraft)}
          onBlur={() => commitRename(renameDraft)}
          accessible
          accessibilityLabel="Rename chat"
          maxLength={200}
          selectTextOnFocus
          style={[
            styles.title,
            styles.renameInput,
            { color: activeTextColor, borderColor, backgroundColor: menuBg },
          ]}
        />
      ) : (
        <Pressable
          onPress={() => onOpen(chat)}
          onLongPress={() => onMenuOpenChange(rowKey, true)}
          delayLongPress={350}
          accessibilityRole="button"
          accessibilityLabel={displayLabel}
          style={({ pressed }) => [
            styles.row,
            { opacity: pressed && !isActive ? 0.7 : 1 },
          ]}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.title,
              { color: isActive ? activeTextColor : textColor },
              isPlaceholder && { color: placeholderColor, fontStyle: 'italic' as const },
            ]}
          >
            {displayLabel}
          </Text>
        </Pressable>
      )}

      {/* Trailing ⋯ — always-visible row action (hover-actions replacement) */}
      <Pressable
        onPress={() => onMenuOpenChange(rowKey, !menuOpen)}
        accessibilityRole="button"
        accessibilityLabel="Chat actions"
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        style={styles.moreButton}
      >
        <Icon
          name="dots-horizontal"
          size={18}
          color={isActive ? activeTextColor : placeholderColor}
        />
      </Pressable>

      {menuOpen && (
        <>
          {/* Row-local backdrop: tap anywhere on the row to dismiss */}
          <Pressable
            accessibilityLabel="Close actions menu"
            onPress={() => onMenuOpenChange(rowKey, false)}
            style={StyleSheet.absoluteFill}
          />
          {/* ⋯ menu — plain RN Views (no new deps) */}
          <View style={[styles.menu, dropdownShadowStyle(scheme), { backgroundColor: menuBg, borderColor }]}>
            <Pressable
              onPress={startRename}
              accessibilityRole="button"
              accessibilityLabel="Rename chat"
              style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Icon name="pencil" size={16} color={textColor} />
              <Text style={[styles.menuItemLabel, { color: textColor }]}>Rename</Text>
            </Pressable>

            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: borderColor }} />

            <Pressable
              onPress={handlePinPress}
              accessibilityRole="button"
              accessibilityLabel={pinned ? 'Unpin chat' : 'Pin chat'}
              style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Icon name={pinned ? 'pin-off' : 'pin'} size={16} color={textColor} />
              <Text style={[styles.menuItemLabel, { color: textColor }]}>
                {pinned ? 'Unpin' : 'Pin'}
              </Text>
            </Pressable>

            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: borderColor }} />

            <Pressable
              onPress={handleDeletePress}
              accessibilityRole="button"
              accessibilityLabel="Delete chat"
              style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Icon name="trash-can-outline" size={16} color={dangerColor} />
              <Text style={[styles.menuItemLabel, { color: dangerColor }]}>Delete</Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

/**
 * Memoized HistoryRow — see the PERF note in the file header.
 *
 * The comparator covers the FULL prop surface:
 *  - `chat` by IDENTITY — state array items are replaced wholesale on fetch
 *    and never mutated, so identity equality implies unchanged title/type;
 *    a fresh fetch (present()/refresh()/title SSE) naturally re-renders.
 *  - rowKey / isActive / pinned / menuOpen as scalars — a ⋯-menu toggle
 *    flips `menuOpen` for exactly ONE row, so only that row re-renders.
 *  - the five callbacks by reference — all drawer-owned useCallbacks with
 *    stable deps (inline arrows at the call site would defeat this).
 *
 * useColorScheme stays INSIDE the impl: React.memo blocks prop-driven
 * re-renders, not hook-driven ones, so scheme flips still repaint the row.
 * The inline-rename state (renaming/renameDraft) is LOCAL — editing never
 * trips the comparator.
 */
export const HistoryRow = memo(
  HistoryRowImpl,
  (a, b) =>
    a.chat === b.chat &&
    a.rowKey === b.rowKey &&
    a.isActive === b.isActive &&
    a.pinned === b.pinned &&
    a.menuOpen === b.menuOpen &&
    a.onMenuOpenChange === b.onMenuOpenChange &&
    a.onOpen === b.onOpen &&
    a.onTogglePin === b.onTogglePin &&
    a.onDelete === b.onDelete &&
    a.onRename === b.onRename,
);
HistoryRow.displayName = 'HistoryRow';

const styles = StyleSheet.create({
  rowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 8,
    overflow: 'visible', // the ⋯ menu floats outside the row bounds
  },
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44, // RULES.md touch target
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  title: {
    flex: 1,
    fontSize: 14,
  },
  moreButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 4,
  },
  menu: {
    position: 'absolute',
    top: 42,
    right: 8,
    width: 200,
    borderRadius: 12,
    borderWidth: 1,
    zIndex: 30,
    // shadow + elevation come from dropdownShadowStyle(scheme) at the call
    // site (theme-fix-F) — was a hardcoded black shadow block.
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44, // RULES.md touch target
    paddingHorizontal: 14,
  },
  menuItemLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  menuItemNote: {
    fontSize: 11,
  },
  /** [round 45] inline rename input — the row title's geometry plus a
   *  subtle field look (the web's inline `chat-title-input-{id}` parity). */
  renameInput: {
    minHeight: 44, // RULES.md touch target
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 8,
    marginVertical: 2,
  },
});
