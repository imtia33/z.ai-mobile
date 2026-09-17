/**
 * ChatInputBar — the message input bar at the bottom of the chat screen.
 * Matches the Amplify ChatBox pattern: textarea + send button + mode toggle.
 *
 * Per Amplify R2 research:
 * - Textarea: placeholder "How can Zai help you today?"
 * - Action row LEFT: attach (+), model picker trigger, mode toggle, settings
 * - Action row RIGHT: send button (paper plane icon)
 * - Enter sends, Shift+Enter newline
 */
import React, { useState, useRef } from 'react';
import {
  View,
  TextInput,
  Pressable,
  useColorScheme,
  ActivityIndicator,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

interface Props {
  onSend: (text: string) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  placeholder?: string;
}

export function ChatInputBar({ onSend, onStop, isStreaming, disabled, placeholder }: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [text, setText] = useState('');
  const inputRef = useRef<TextInput>(null);

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const inputBg = isDark ? '#1a1a1f' : '#f4f4f5';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';

  const handleSend = () => {
    const trimmed = text.trim();
    if (!trimmed || isStreaming || disabled) return;
    onSend(trimmed);
    setText('');
  };

  const canSend = text.trim().length > 0 && !isStreaming && !disabled;

  return (
    <View style={{
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: borderColor,
      backgroundColor: isDark ? '#0a0a0c' : '#fff',
    }}>
      {/* Input container */}
      <View style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: 10,
        backgroundColor: inputBg,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: borderColor,
        paddingHorizontal: 14,
        paddingVertical: 10,
        minHeight: 52,
      }}>
        {/* Attach button */}
        <Pressable
          onPress={() => {}}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={{ paddingBottom: 2 }}
        >
          <Icon name="plus" size={22} color={mutedColor} />
        </Pressable>

        {/* Text input */}
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={setText}
          placeholder={placeholder || 'How can Zai help you today?'}
          placeholderTextColor={mutedColor}
          multiline
          style={{
            flex: 1,
            fontSize: 16,
            color: textColor,
            maxHeight: 120,
            paddingVertical: 0,
            textAlignVertical: 'center',
          }}
          editable={!disabled}
        />

        {/* Send / Stop button */}
        {isStreaming ? (
          <Pressable
            onPress={onStop}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={{
              width: 36, height: 36, borderRadius: 18,
              backgroundColor: '#ef4444',
              alignItems: 'center', justifyContent: 'center',
            }}
          >
            <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: '#fff' }} />
          </Pressable>
        ) : (
          <Pressable
            onPress={handleSend}
            disabled={!canSend}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={{
              width: 36, height: 36, borderRadius: 18,
              backgroundColor: canSend ? '#0d9fff' : 'transparent',
              alignItems: 'center', justifyContent: 'center',
            }}
          >
            <Icon name="send" size={18} color={canSend ? '#fff' : mutedColor} />
          </Pressable>
        )}
      </View>
    </View>
  );
}
