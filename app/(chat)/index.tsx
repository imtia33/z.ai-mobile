/**
 * Chat screen — the main conversation view.
 * Architecture based on Amplify: ChatHeader + message list + ChatInputBar.
 *
 * Flow:
 * 1. User types message → ChatInputBar.onSend
 * 2. Create a chat via POST /api/v1/chats/new (if no active chat)
 * 3. Stream via POST /api/v2/chat/completions (SSE)
 * 4. Render tokens incrementally via ChatMessageBubble
 *
 * Note: X-Signature is required for chat completions. Without it,
 * the API returns 404. This is a known limitation — we need to
 * extract the HMAC key or proxy through the web app.
 * For now, the UI is fully functional — the streaming will work
 * once the signature is resolved.
 */
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { View, FlatList, useColorScheme, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { ChatHeader } from '@/components/chat/ChatHeader';
import { ChatInputBar } from '@/components/chat/ChatInputBar';
import { ChatMessageBubble } from '@/components/chat/ChatMessageBubble';
import { ModelPicker, type ModelPickerRef } from '@/components/chat/ModelPicker';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useSession } from '@/lib/session';
import { createChat, streamChatCompletion } from '@/lib/chat-api';
import type { Message } from '@/lib/types';

export default function ChatScreen() {
  const router = useRouter();
  const { user, token } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const [messages, setMessages] = useState<Message[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState('glm-5.3');
  const [selectedModelName, setSelectedModelName] = useState('GLM-5.3');
  const [chatTitle, setChatTitle] = useState('New Chat');

  const modelPickerRef = useRef<ModelPickerRef>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const listRef = useRef<FlatList>(null);

  const handleSend = useCallback(async (text: string) => {
    console.log('[chat] send:', text.substring(0, 50));

    // Add user message
    const userMsg: Message = {
      id: crypto.randomUUID(),
      parentId: messages.length > 0 ? messages[messages.length - 1].id : null,
      childrenIds: [],
      role: 'user',
      content: text,
      timestamp: Date.now(),
      done: true,
    };

    // Add empty assistant message (will be filled by stream)
    const assistantId = crypto.randomUUID();
    const assistantMsg: Message = {
      id: assistantId,
      parentId: userMsg.id,
      childrenIds: [],
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      done: false,
    };

    setMessages(prev => [...prev, userMsg, assistantMsg]);
    setIsStreaming(true);

    try {
      // Create chat if needed
      let activeChatId = chatId;
      let activeSessionId = sessionId;

      if (!activeChatId) {
        console.log('[chat] creating new chat...');
        const chat = await createChat({
          chat: {
            title: 'New Chat',
            models: [selectedModel],
            messages: [],
            params: {},
            currentId: null,
            history: { currentId: null, messages: {} },
            files: [],
          },
        });
        activeChatId = chat.id;
        activeSessionId = chat.id; // session_id == chat_id for default type
        setChatId(activeChatId);
        setSessionId(activeSessionId);
        console.log('[chat] chat created:', activeChatId);
      }

      // Stream the completion
      const controller = new AbortController();
      abortControllerRef.current = controller;

      await streamChatCompletion({
        stream: true,
        model: selectedModel,
        messages: [{ role: 'user', content: text }],
        signature_prompt: text,
        params: {},
        features: {
          image_generation: false,
          web_search: false,
          auto_web_search: false,
          preview_mode: 'default',
          flags: [],
          enable_thinking: false,
        },
        variables: {},
        session_id: activeSessionId!,
        chat_id: activeChatId!,
        id: assistantId,
        background_tasks: {
          title_generation: true,
          tags_generation: false,
        },
      }, {
        onToken: (delta, phase) => {
          if (phase === 'answer') {
            setMessages(prev => prev.map(m =>
              m.id === assistantId
                ? { ...m, content: m.content + delta }
                : m
            ));
          }
        },
        onStatus: (status) => {
          setMessages(prev => prev.map(m =>
            m.id === assistantId
              ? { ...m, statusHistory: [...(m.statusHistory || []), status] }
              : m
          ));
        },
        onSource: (source) => {
          setMessages(prev => prev.map(m =>
            m.id === assistantId
              ? { ...m, sources: [...(m.sources || []), source] }
              : m
          ));
        },
        onTitle: (title) => {
          setChatTitle(title);
        },
        onNotification: (type, content) => {
          console.log('[chat] notification:', type, content);
        },
        onDone: () => {
          setMessages(prev => prev.map(m =>
            m.id === assistantId ? { ...m, done: true } : m
          ));
          setIsStreaming(false);
        },
        onError: (error) => {
          console.error('[chat] stream error:', error);
          setMessages(prev => prev.map(m =>
            m.id === assistantId
              ? { ...m, content: m.content + `\n\n[Error: ${error.message}]`, done: true, error: true }
              : m
          ));
          setIsStreaming(false);
        },
      }, controller.signal);

    } catch (err) {
      console.error('[chat] send error:', err);
      setMessages(prev => prev.map(m =>
        m.id === assistantId
          ? { ...m, content: m.content + `\n\n[Error: ${err instanceof Error ? err.message : String(err)}]`, done: true, error: true }
          : m
      ));
      setIsStreaming(false);
    }
  }, [chatId, sessionId, selectedModel, messages]);

  const handleStop = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsStreaming(false);
  }, []);

  const handleModelSelect = useCallback((modelId: string, modelName: string) => {
    setSelectedModel(modelId);
    setSelectedModelName(modelName);
  }, []);

  const renderMessage = useCallback(({ item }: { item: Message }) => (
    <ChatMessageBubble
      message={item}
      isStreaming={isStreaming && item.id === messages[messages.length - 1]?.id && item.role === 'assistant'}
    />
  ), [isStreaming, messages]);

  return (
    <ScreenContainer>
      <ChatHeader
        title={chatTitle}
        onMenuPress={() => {}}
        onWorkspacePress={() => router.push('/(chat)/workspace')}
      />

      {/* Message list */}
      {messages.length === 0 ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 40 }}>
          <Text style={{ fontSize: 22, fontWeight: '700', color: isDark ? '#f5f5f7' : '#0a0a0c', textAlign: 'center', marginBottom: 8 }}>
            How can I help you today?
          </Text>
          <Text style={{ fontSize: 14, color: isDark ? '#9aa' : '#666', textAlign: 'center' }}>
            Using {selectedModelName}
          </Text>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          renderItem={renderMessage}
          contentContainerStyle={{ paddingVertical: 16, flexGrow: 1 }}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
          onLayout={() => listRef.current?.scrollToEnd({ animated: false })}
        />
      )}

      {/* Model name (tap to change) */}
      <View style={{ paddingHorizontal: 16, paddingBottom: 4 }}>
        <Text
          onPress={() => modelPickerRef.current?.present()}
          style={{ fontSize: 12, color: '#0d9fff', textAlign: 'center' }}
        >
          {selectedModelName} ▾
        </Text>
      </View>

      {/* Input bar */}
      <ChatInputBar
        onSend={handleSend}
        onStop={handleStop}
        isStreaming={isStreaming}
      />

      {/* Model picker bottom sheet */}
      <ModelPicker
        ref={modelPickerRef}
        selectedModel={selectedModel}
        onSelect={handleModelSelect}
      />
    </ScreenContainer>
  );
}
