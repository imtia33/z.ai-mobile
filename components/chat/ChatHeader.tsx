/**
 * ChatHeader — top bar of the chat screen.
 * Menu button (left) + chat title + RIGHT cluster: workspace toggle (only
 * when showWorkspace).
 *
 * Per Amplify pattern: no back chevron, menu icon + title + </> workspace.
 *
 * User directives (round 8 + round 10):
 *   - NO bottom border (the old borderBottomWidth: 1 hairline is removed).
 *   - Compact height: 36px controls + 8px vertical padding ≈ 52px.
 *   - The workspace "</>" button renders ONLY when `showWorkspace` is true
 *     (agent mode with an existing chat) — the chat screen passes
 *     `showWorkspace={isAgentMode && !!chatId}`.
 *   - The user bar was REMOVED from the header (round 10) — it lives in the
 *     chat-history drawer's footer now (DrawerUserBar).
 */
import React from 'react';
import { View, Text, useColorScheme } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { PressableFeedback } from 'heroui-native';
import { pressScaleIcon } from '@/lib/motion';
import { hapticLight } from '@/lib/haptics';

interface Props {
  title: string;
  onMenuPress: () => void;
  onWorkspacePress: () => void;
  /** The workspace "</>" button renders ONLY when true. */
  showWorkspace: boolean;
  workspaceActive?: boolean;
}

export function ChatHeader({
  title,
  onMenuPress,
  onWorkspacePress,
  showWorkspace,
  workspaceActive,
}: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const surfaceColor = isDark ? '#1a1a1f' : '#f4f4f5';

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 8,
        backgroundColor: isDark ? '#0a0a0c' : '#fff',
      }}
    >
      {/* Menu button — Apple-style press-scale (compact icon button) */}
      <PressableFeedback
        onPress={() => {
          hapticLight();
          onMenuPress();
        }}
        hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
        animation={pressScaleIcon}
        style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
        accessibilityRole="button"
        accessibilityLabel="Chat history"
      >
        <Icon name="menu" size={24} color={textColor} />
      </PressableFeedback>

      {/* Title */}
      <Text
        style={{ flex: 1, fontSize: 16, fontWeight: '600', color: textColor, textAlign: 'center', marginHorizontal: 8 }}
        numberOfLines={1}
      >
        {title}
      </Text>

      {/* RIGHT cluster — conditional workspace toggle (user bar moved to
          the history drawer footer, round 10) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {showWorkspace && (
          <PressableFeedback
            onPress={() => {
              hapticLight();
              onWorkspacePress();
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            animation={pressScaleIcon}
            style={{
              width: 36, height: 36, borderRadius: 10,
              backgroundColor: workspaceActive ? '#0d9fff' : surfaceColor,
              alignItems: 'center', justifyContent: 'center',
            }}
            accessibilityRole="button"
            accessibilityLabel="Workspace"
          >
            <Text
              style={{
                fontSize: 12, fontWeight: 'bold',
                color: workspaceActive ? '#fff' : textColor,
                fontFamily: 'monospace',
              }}
            >
              {'</>'}
            </Text>
          </PressableFeedback>
        )}
      </View>
    </View>
  );
}
