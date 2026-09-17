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
 *   - Rename is DEFERRED: there is NO title-only endpoint. Rename = GET
 *     /chats/{id} + POST /chats/{id} full-replace with the title swapped
 *     (review-4e §7.3) — doing it from a summary-only row would wipe
 *     history (LWW). Surfaced in the menu with an explanatory notice.
 *   - Archive is DEFERRED: lib/chat-api.ts has no archiveChat() yet — add
 *     POST /api/v1/chats/{id}/archive body {archived:true} (R3 P2) and
 *     wire it here.
 *
 * RULES.md: every string inside <Text>; menu items ≥ 44px tall.
 */
import React from 'react';
import { View, Text, Pressable, useColorScheme, Alert, StyleSheet } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

interface HistoryRowProps {
  /** Chat title (summary). Falls back to the italic "New chat" placeholder. */
  title: string;
  /** Active-chat highlight (Amplify: urlId === item.urlId). */
  isActive: boolean;
  /** Current pinned state (drives Pin/Unpin label). */
  pinned: boolean;
  /** Whether the ⋯ menu is open for this row (drawer-owned, single-open). */
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  /** Row press → open the chat (drawer closes itself + calls onOpenChat). */
  onOpen: () => void;
  /** Pin/Unpin (POST /pin, explicit {pinned} body — wired in the drawer). */
  onTogglePin: () => void;
  /** Delete (DELETE /chats/{id} — confirmed below via Alert.alert). */
  onDelete: () => void;
}

export function HistoryRow({
  title,
  isActive,
  pinned,
  menuOpen,
  onMenuOpenChange,
  onOpen,
  onTogglePin,
  onDelete,
}: HistoryRowProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const textColor = isDark ? '#d1d5db' : '#374151'; // gray-300 / gray-700
  const activeTextColor = isDark ? '#f5f5f7' : '#0a0a0c'; // gray-900 dark:white
  const placeholderColor = isDark ? '#6b7280' : '#9ca3af'; // gray-400/500
  const activeRowBg = isDark ? 'rgba(31,41,55,0.30)' : 'rgba(249,250,251,0.80)'; // gray-800/30 dark · gray-50/80 light
  const menuBg = isDark ? '#1a1a1f' : '#ffffff';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const dangerColor = '#ef4444';

  /*
   * Display label: fall back to "New chat" when no title has been generated
   * yet (HistoryItem.tsx:45 — displayLabel + italic placeholder styling).
   */
  const displayLabel = title.trim() || 'New chat';
  const isPlaceholder = !title.trim();

  const handleDeletePress = () => {
    onMenuOpenChange(false);
    Alert.alert(
      'Delete Chat?',
      `You are about to delete ${displayLabel}.\n\nAre you sure you want to delete this chat?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: onDelete },
      ],
    );
  };

  const handleRenamePress = () => {
    onMenuOpenChange(false);
    // Deferred (review-4e §7.3): no title-only endpoint in R1–R12. Rename
    // needs GET /chats/{id} + POST /chats/{id} full-replace; from a summary
    // row that would clobber server history (LWW trap).
    Alert.alert(
      'Rename coming soon',
      'Renaming needs the full chat payload (no title-only endpoint), so it lands with the open-chat phase to protect your history.',
    );
  };

  const handlePinPress = () => {
    onMenuOpenChange(false);
    onTogglePin();
  };

  return (
    <View style={[styles.rowWrap, isActive && { backgroundColor: activeRowBg }]}>
      <Pressable
        onPress={onOpen}
        onLongPress={() => onMenuOpenChange(true)}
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

      {/* Trailing ⋯ — always-visible row action (hover-actions replacement) */}
      <Pressable
        onPress={() => onMenuOpenChange(!menuOpen)}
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
            onPress={() => onMenuOpenChange(false)}
            style={StyleSheet.absoluteFill}
          />
          {/* ⋯ menu — plain RN Views (no new deps) */}
          <View style={[styles.menu, { backgroundColor: menuBg, borderColor }]}>
            <Pressable
              onPress={handleRenamePress}
              accessibilityRole="button"
              accessibilityLabel="Rename chat"
              style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Icon name="pencil" size={16} color={textColor} />
              <Text style={[styles.menuItemLabel, { color: textColor }]}>Rename</Text>
              <Text style={[styles.menuItemNote, { color: placeholderColor }]}>Soon</Text>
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
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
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
});
