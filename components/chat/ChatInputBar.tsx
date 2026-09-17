/**
 * ChatInputBar — exact replica of the design showcase chat input.
 * Matches the Amplify ChatBox pattern:
 * - rounded-2xl card with border + subtle shadow
 * - Textarea: "How can Zai help you today?"
 * - Action row LEFT: attach (+), model picker trigger, mode toggle, settings
 * - Action row RIGHT: send button (paper plane icon, blue circle)
 * - Subtle gradient line under input
 */
import React, { useState, useRef } from 'react';
import {
  View,
  TextInput,
  Pressable,
  useColorScheme,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

interface Props {
  onSend: (text: string) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  modelLabel?: string;
  onModelPress?: () => void;
  isAgentMode?: boolean;
  onToggleMode?: () => void;
  onSettingsPress?: () => void;
  placeholder?: string;
}

export function ChatInputBar({
  onSend, onStop, isStreaming, disabled,
  modelLabel = 'GLM-5.3',
  onModelPress,
  isAgentMode = false,
  onToggleMode,
  onSettingsPress,
  placeholder,
}: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [text, setText] = useState('');

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const inputBg = isDark ? '#1a1a1f' : '#f4f4f5';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const accentColor = '#0d9fff';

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
      paddingVertical: 10,
      backgroundColor: isDark ? '#0a0a0c' : '#fff',
    }}>
      {/* Input card — rounded-2xl with border + subtle shadow */}
      <View style={{
        backgroundColor: inputBg,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: borderColor,
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 8,
      }}>
        {/* Textarea */}
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={placeholder || 'How can Zai help you today?'}
          placeholderTextColor={mutedColor}
          multiline
          style={{
            fontSize: 15,
            color: textColor,
            minHeight: 32,
            maxHeight: 120,
            paddingVertical: 0,
          }}
          editable={!disabled}
        />

        {/* Action row */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 }}>
          {/* LEFT cluster */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {/* Attach button */}
            <Pressable
              onPress={() => {}}
              style={{
                width: 32, height: 32, borderRadius: 10,
                backgroundColor: isDark ? '#24242c' : '#e4e4e7',
                alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Icon name="plus" size={16} color={mutedColor} />
            </Pressable>

            {/* Model picker trigger */}
            <Pressable
              onPress={onModelPress}
              style={{
                flexDirection: 'row', alignItems: 'center', gap: 7,
                height: 32, paddingHorizontal: 10,
                backgroundColor: isDark ? '#24242c' : '#e4e4e7',
                borderRadius: 10,
                borderWidth: 1,
                borderColor: borderColor,
              }}
            >
              {/* Z.ai provider icon (gradient circle with Z) */}
              <View style={{
                width: 16, height: 16, borderRadius: 8,
                backgroundColor: accentColor,
                alignItems: 'center', justifyContent: 'center',
              }}>
                <Icon name="alpha-z" size={12} color="#fff" />
              </View>
              <Text style={{ fontSize: 12, fontWeight: '600', color: textColor, maxWidth: 100 }} numberOfLines={1}>
                {modelLabel}
              </Text>
              <Icon name="chevron-down" size={12} color={mutedColor} />
            </Pressable>

            {/* Mode toggle */}
            <Pressable
              onPress={onToggleMode}
              style={{
                width: 32, height: 32, borderRadius: 10,
                backgroundColor: isAgentMode ? 'rgba(13, 159, 255, 0.15)' : (isDark ? '#24242c' : '#e4e4e7'),
                alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Icon
                name={isAgentMode ? 'robot-outline' : 'chat-processing-outline'}
                size={16}
                color={isAgentMode ? accentColor : mutedColor}
              />
            </Pressable>

            {/* Settings (sliders) */}
            <Pressable
              onPress={onSettingsPress}
              style={{
                width: 32, height: 32, borderRadius: 10,
                backgroundColor: isDark ? '#24242c' : '#e4e4e7',
                alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Icon name="tune-vertical" size={16} color={mutedColor} />
            </Pressable>
          </View>

          {/* RIGHT cluster: send button */}
          {isStreaming ? (
            <Pressable
              onPress={onStop}
              style={{
                width: 40, height: 40, borderRadius: 20,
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
              style={{
                width: 40, height: 40, borderRadius: 20,
                backgroundColor: canSend ? accentColor : 'transparent',
                alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Icon name="send" size={18} color={canSend ? '#fff' : mutedColor} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Subtle gradient line under input (Amplify pattern) */}
      <View style={{
        height: 1,
        marginTop: 1,
        marginHorizontal: 40,
        backgroundColor: canSend ? 'rgba(13, 159, 255, 0.1)' : 'transparent',
      }} />
    </View>
  );
}
