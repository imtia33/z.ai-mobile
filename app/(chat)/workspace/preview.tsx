/**
 * Preview screen — live preview via WebView.
 * Uses z.ai preview URL: https://preview-chat-<chatId>.space-z.ai
 * (per R8 research)
 */
import React from 'react';
import { View, Text, Pressable, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import { WebView } from 'react-native-webview';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';

export default function PreviewScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';

  // Placeholder preview URL — will be the workspace preview URL
  const previewUrl = 'about:blank';

  return (
    <ScreenContainer>
      {/* Header */}
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingHorizontal: 16, paddingVertical: 12,
        borderBottomWidth: 1, borderBottomColor: borderColor,
      }}>
        <Pressable onPress={() => router.back()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Icon name="arrow-left" size={22} color={textColor} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }}>Preview</Text>
          <Text style={{ fontSize: 11, color: mutedColor }}>No active preview</Text>
        </View>
        <Pressable onPress={() => router.push('/(chat)/workspace/files')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Icon name="file-tree" size={22} color={mutedColor} />
        </Pressable>
      </View>

      {/* Preview WebView */}
      <View style={{ flex: 1, backgroundColor: '#fff' }}>
        <WebView
          source={{ uri: previewUrl }}
          style={{ flex: 1 }}
          javaScriptEnabled
        />
      </View>
    </ScreenContainer>
  );
}
