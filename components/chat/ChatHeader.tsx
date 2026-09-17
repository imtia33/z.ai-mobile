/**
 * ChatHeader — top bar of the chat screen.
 * Menu button (left) + chat title + workspace toggle (right).
 *
 * Per Amplify pattern: no back chevron, menu icon + title + </> workspace.
 */
import React from 'react';
import { View, Text, Pressable, useColorScheme } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

interface Props {
  title: string;
  onMenuPress: () => void;
  onWorkspacePress: () => void;
  onSettingsPress?: () => void;
  workspaceActive?: boolean;
}

export function ChatHeader({ title, onMenuPress, onWorkspacePress, onSettingsPress, workspaceActive }: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const surfaceColor = isDark ? '#1a1a1f' : '#f4f4f5';

  return (
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: borderColor,
      backgroundColor: isDark ? '#0a0a0c' : '#fff',
    }}>
      {/* Menu button */}
      <Pressable
        onPress={onMenuPress}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name="menu" size={24} color={textColor} />
      </Pressable>

      {/* Title */}
      <Text
        style={{ flex: 1, fontSize: 16, fontWeight: '600', color: textColor, textAlign: 'center', marginHorizontal: 8 }}
        numberOfLines={1}
      >
        {title}
      </Text>

      {/* Settings (Amplify UserDropdown → ControlPanel) */}
      {onSettingsPress && (
        <Pressable
          onPress={onSettingsPress}
          hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
          style={{
            width: 36, height: 36, borderRadius: 10,
            backgroundColor: surfaceColor,
            alignItems: 'center', justifyContent: 'center',
            marginRight: 8,
          }}
          accessibilityLabel="Settings"
        >
          <Icon name="cog-outline" size={20} color={textColor} />
        </Pressable>
      )}

      {/* Workspace toggle */}
      <Pressable
        onPress={onWorkspacePress}
        hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        style={{
          width: 36, height: 36, borderRadius: 10,
          backgroundColor: workspaceActive ? '#0d9fff' : surfaceColor,
          alignItems: 'center', justifyContent: 'center',
        }}
      >
        <Text style={{
          fontSize: 12, fontWeight: 'bold',
          color: workspaceActive ? '#fff' : textColor,
          fontFamily: 'monospace',
        }}>
          {'</>'}
        </Text>
      </Pressable>
    </View>
  );
}
