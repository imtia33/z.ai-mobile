/**
 * File viewer screen — shows code/image/markdown file content.
 * Uses react-native-shiki-engine for code highlighting (R-Dev2 research).
 * Uses z.ai workspace API: POST /api/v1/web-dev/workspaces/files/content
 */
import React, { useState, useEffect } from 'react';
import { View, Text, ScrollView, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';
import { highlightCode, type HighlightToken } from '@/lib/highlight';

export default function ViewerScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [tokens, setTokens] = useState<HighlightToken[][] | null>(null);
  const [loading, setLoading] = useState(true);

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const codeBg = isDark ? '#0d0d0f' : '#1e1e1e';

  // Placeholder — highlight a sample code snippet
  useEffect(() => {
    const sampleCode = `import React from 'react';
import { View, Text } from 'react-native';

export default function App() {
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text>Hello, Zai!</Text>
    </View>
  );
}`;
    highlightCode(sampleCode, 'tsx').then(result => {
      setTokens(result);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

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
          <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }}>App.tsx</Text>
          <Text style={{ fontSize: 11, color: mutedColor }}>TypeScript React</Text>
        </View>
        <Pressable onPress={() => router.push('/(chat)/workspace/files')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Icon name="file-tree" size={22} color={mutedColor} />
        </Pressable>
      </View>

      {/* Code view */}
      <ScrollView style={{ flex: 1, backgroundColor: codeBg }} contentContainerStyle={{ padding: 16 }}>
        {loading ? (
          <Text style={{ color: mutedColor, fontSize: 14 }}>Loading...</Text>
        ) : tokens ? (
          tokens.map((line, lineIdx) => (
            <View key={lineIdx} style={{ flexDirection: 'row', minHeight: 20 }}>
              {/* Line number */}
              <Text style={{
                width: 30, textAlign: 'right', paddingRight: 12,
                fontSize: 12, color: 'rgba(255,255,255,0.3)', fontFamily: 'monospace',
              }}>
                {lineIdx + 1}
              </Text>
              {/* Code tokens */}
              <Text style={{ flex: 1, fontSize: 13, fontFamily: 'monospace', lineHeight: 20 }}>
                {line.map((token, tokenIdx) => (
                  <Text key={tokenIdx} style={{ color: token.color || '#d4d4d4' }}>
                    {token.content}
                  </Text>
                ))}
              </Text>
            </View>
          ))
        ) : (
          <Text style={{ color: mutedColor, fontSize: 14 }}>Failed to load code</Text>
        )}
      </ScrollView>
    </ScreenContainer>
  );
}
