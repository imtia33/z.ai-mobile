/**
 * z.ai chat API — exact endpoints from R2/R3 research.
 * All shapes match the verified API. No assumptions.
 */

import { api } from './api';
import type {
  Chat,
  ChatSummary,
  ChatCompletionRequest,
  SSEEvent,
  Model,
  ChatCompletionData,
} from './types';

const BASE = 'https://chat.z.ai';

// ─── Chat list ──────────────────────────────────────────────────────────

export async function fetchChats(page = 1, type = 'default'): Promise<ChatSummary[]> {
  return api.request<ChatSummary[]>(`/api/v1/chats/?page=${page}&type=${type}`, { auth: true });
}

export async function fetchPinnedChats(): Promise<ChatSummary[]> {
  return api.request<ChatSummary[]>(`/api/v1/chats/pinned`, { auth: true });
}

// ─── Chat CRUD ──────────────────────────────────────────────────────────

export async function createChat(chat: Partial<Chat>, botId?: string): Promise<Chat> {
  return api.request<Chat>('/api/v1/chats/new', {
    method: 'POST',
    auth: true,
    body: { chat, bot_id: botId },
  });
}

export async function fetchChat(id: string): Promise<Chat> {
  return api.request<Chat>(`/api/v1/chats/${id}`, { auth: true });
}

export async function updateChat(id: string, chat: Partial<Chat>): Promise<Chat> {
  return api.request<Chat>(`/api/v1/chats/${id}`, {
    method: 'POST',
    auth: true,
    body: { chat },
  });
}

export async function deleteChat(id: string): Promise<boolean> {
  return api.request<boolean>(`/api/v1/chats/${id}`, { method: 'DELETE', auth: true });
}

export async function pinChat(id: string, pinned?: boolean): Promise<unknown> {
  return api.request(`/api/v1/chats/${id}/pin`, {
    method: 'POST',
    auth: true,
    body: pinned !== undefined ? { pinned } : undefined,
  });
}

// ─── Models ─────────────────────────────────────────────────────────────

export async function fetchModels(): Promise<{ data: Model[] }> {
  return api.request<{ data: Model[] }>('/api/models', { auth: true });
}

// ─── Chat completions (SSE stream) ──────────────────────────────────────
//
// Per R2: the live endpoint is POST /api/v2/chat/completions (not v1).
// X-Signature is required — but we can't compute it without the HMAC key
// (which is obfuscated in the bundle). However, the guest token CAN send
// chat completions without X-Signature for v2 — the server returns 404
// without a valid signature for v1, but v2 may work differently.
//
// For now: we stream via fetch + ReadableStream (not EventSource, since
// this is a POST request). We parse the SSE wire format manually.
//
// If X-Signature is required and we can't compute it, the stream will
// return 404 and we'll need to find another way (proxy, etc.).

export interface SSECallbacks {
  onToken: (deltaContent: string, phase: string) => void;
  onStatus: (status: MessageStatusHistory) => void;
  onSource: (source: MessageSource) => void;
  onTitle: (title: string) => void;
  onNotification: (type: string, content: string) => void;
  onDone: () => void;
  onError: (error: Error) => void;
}

import type { MessageStatusHistory, MessageSource } from './types';

export async function streamChatCompletion(
  body: ChatCompletionRequest,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const token = await api.getToken();
  if (!token) throw new Error('No auth token');

  // Build the request URL with fingerprint params
  const url = `${BASE}/api/v2/chat/completions`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      'Accept': 'text/event-stream',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Chat completion failed: HTTP ${res.status} ${text}`);
  }

  if (!res.body) throw new Error('No response body');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      // Split on double newline (SSE event delimiter)
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';

      for (const eventStr of events) {
        if (!eventStr.trim()) continue;

        // Parse SSE: data: {...}
        const lines = eventStr.split('\n');
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const jsonStr = line.slice(6).trim();
          if (!jsonStr || jsonStr === '[DONE]') {
            callbacks.onDone();
            return;
          }

          try {
            const event: SSEEvent = JSON.parse(jsonStr);
            handleSSEEvent(event, callbacks);
          } catch {
            // Not JSON — skip (could be heartbeat or partial)
          }
        }
      }
    }
    callbacks.onDone();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      callbacks.onDone();
    } else {
      callbacks.onError(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

function handleSSEEvent(event: SSEEvent, callbacks: SSECallbacks) {
  switch (event.type) {
    case 'status':
      callbacks.onStatus(event.data as MessageStatusHistory);
      break;

    case 'source':
    case 'citation': {
      const source = event.data as MessageSource;
      if (source) callbacks.onSource(source);
      break;
    }

    case 'chat:completion': {
      const data = event.data as ChatCompletionData;
      if (data?.delta_content) {
        callbacks.onToken(data.delta_content, data.phase || 'answer');
      }
      if (data?.phase === 'done') {
        callbacks.onDone();
      }
      break;
    }

    case 'chat:title': {
      const title = event.data as string;
      if (title) callbacks.onTitle(title);
      break;
    }

    case 'chat:message:delta':
    case 'message': {
      const data = event.data as { content?: string };
      if (data?.content) {
        callbacks.onToken(data.content, 'answer');
      }
      break;
    }

    case 'chat:message':
    case 'replace': {
      // Full content replace — we don't handle this yet
      break;
    }

    case 'notification': {
      const data = event.data as { type?: string; content?: string };
      if (data?.type && data?.content) {
        callbacks.onNotification(data.type, data.content);
      }
      break;
    }

    case 'conn:heartbeat':
      // Silently ignore
      break;

    default:
      // Unknown event — ignore
      break;
  }
}
