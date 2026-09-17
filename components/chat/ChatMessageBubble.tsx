/**
 * ChatMessageBubble — renders a single user or assistant message.
 * Small, focused component. No markdown rendering yet (incremental).
 */
import React from 'react';
import { View, Text, useColorScheme } from 'react-native';
import type { Message } from '@/lib/types';

interface Props {
  message: Message;
  isStreaming?: boolean;
}

export function ChatMessageBubble({ message, isStreaming }: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const isUser = message.role === 'user';

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';

  if (isUser) {
    // User message — right-aligned bubble
    return (
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingVertical: 6 }}>
        <View style={{
          backgroundColor: isDark ? '#1a1a1f' : '#f4f4f5',
          borderRadius: 18,
          borderTopRightRadius: 4,
          paddingHorizontal: 14,
          paddingVertical: 10,
          maxWidth: '85%',
        }}>
          <Text style={{ fontSize: 15, color: textColor, lineHeight: 22 }}>
            {message.content}
          </Text>
        </View>
      </View>
    );
  }

  // Assistant message — left-aligned, no bubble (flat, like Amplify)
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
      <Text style={{ fontSize: 15, color: textColor, lineHeight: 22 }}>
        {message.content}
        {isStreaming && <Text style={{ color: '#0d9fff' }}>●</Text>}
      </Text>
      {/* Sources */}
      {message.sources && message.sources.length > 0 && (
        <View style={{ marginTop: 8, gap: 4 }}>
          {message.sources.map((source, i) => (
            <SourceChip key={i} source={source} />
          ))}
        </View>
      )}
      {/* Status history (tool calls) */}
      {message.statusHistory && message.statusHistory.length > 0 && (
        <View style={{ marginTop: 6, gap: 2 }}>
          {message.statusHistory.map((status, i) => (
            <StatusChip key={i} status={status} />
          ))}
        </View>
      )}
    </View>
  );
}

function SourceChip({ source }: { source: { title: string; url: string } }) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 6,
      backgroundColor: isDark ? '#1a1a1f' : '#f4f4f5',
      borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6,
    }}>
      <Text style={{ fontSize: 12, color: '#0d9fff', flex: 1 }} numberOfLines={1}>
        {source.title}
      </Text>
    </View>
  );
}

function StatusChip({ status }: { status: { action: string; [key: string]: unknown } }) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 6,
      backgroundColor: isDark ? 'rgba(13, 159, 255, 0.1)' : 'rgba(13, 159, 255, 0.06)',
      borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4,
    }}>
      <Text style={{ fontSize: 12, color: '#0d9fff' }}>
        {status.action}
      </Text>
    </View>
  );
}
