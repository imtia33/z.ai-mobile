/**
 * z.ai chat API — exact endpoints from R2/R3 research.
 * All shapes match the verified API. No assumptions.
 */

import { api } from './api';
import { uuidv4 } from './uuid';
import { fetch as expoFetch } from 'expo/fetch';
import { buildCompletionsQuery } from './fingerprint';
import {
  buildSortedPayload,
  computeXSignature,
  extractUserIdFromToken,
  ZAI_FE_VERSION,
} from './signature';
import type {
  Chat,
  ChatData,
  ChatSummary,
  ChatCompletionRequest,
  SSEEvent,
  Model,
  ChatCompletionData,
  MessageStatusHistory,
  MessageSource,
} from './types';

const BASE = 'https://chat.z.ai';

// ─── Chat list ──────────────────────────────────────────────────────────

export async function fetchChats(page = 1, type = 'default'): Promise<ChatSummary[]> {
  return api.request<ChatSummary[]>(`/api/v1/chats/?page=${page}&type=${type}`, { auth: true });
}

export async function fetchPinnedChats(): Promise<Chat[]> {
  // R3 L2 returns FULL Chat records (not ChatSummary) — review 4-e F1.
  return api.request<Chat[]>(`/api/v1/chats/pinned`, { auth: true });
}

// ─── Chat CRUD ──────────────────────────────────────────────────────────

// NOTE (review 3-f): the wire payload is the inner ChatData shape
// (title/models/messages/params/history/files), NOT the outer Chat record.
// Partial<Chat> made the nested ChatData fully required and broke TS + risked
// sending unknown top-level fields on a full-replace endpoint.
export async function createChat(chat: Partial<ChatData>, botId?: string): Promise<Chat> {
  return api.request<Chat>('/api/v1/chats/new', {
    method: 'POST',
    auth: true,
    body: { chat, bot_id: botId },
  });
}

export async function fetchChat(id: string): Promise<Chat> {
  return api.request<Chat>(`/api/v1/chats/${id}`, { auth: true });
}

export async function updateChat(id: string, chat: Partial<ChatData>): Promise<Chat> {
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
// Per R2 §1: the live endpoint is POST /api/v2/chat/completions (not v1)
// and it REQUIRES the full request contract — X-Signature, X-FE-Version
// (validated BEFORE the signature, R2 §9.2), and the 36 fingerprint query
// params + signature_timestamp. Missing any of these produces HTTP 200 with
// an in-stream 426 error (exactly the bug this file used to have).
//
// Transport: explicit `expo/fetch` (SDK 57) — its Response.body is a real
// ReadableStream. The global fetch IS expo's on native (expo/winter swaps
// it at boot), but importing explicitly removes the ordering fragility
// (review-4b §1 facts 1-4).

export interface SSECallbacks {
  onToken: (deltaContent: string, phase: string) => void;
  onStatus: (status: MessageStatusHistory) => void;
  onSource: (source: MessageSource) => void;
  onTitle: (title: string) => void;
  onNotification: (type: string, content: string) => void;
  onDone: () => void;
  onError: (error: Error) => void;
}

export async function streamChatCompletion(
  body: ChatCompletionRequest,
  callbacks: SSECallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const token = await api.getToken();
  if (!token) throw new Error('No auth token');

  // ── R2 §3.4 request contract ──────────────────────────────────────────
  // ONE timestamp shared by: query `timestamp`, the sortedPayload, the HMAC
  // message and `signature_timestamp` (review-4b §2.3).
  const ts = Date.now();
  const requestId = uuidv4();
  const userId = extractUserIdFromToken(token);

  // signature_prompt MUST be the same trimmed string that is signed
  // (R2 §2: signature_prompt == Qt.trim()).
  const prompt = (body.signature_prompt ?? '').trim();
  const signedBody: ChatCompletionRequest = { ...body, signature_prompt: prompt };

  const sortedPayload = buildSortedPayload(ts, requestId, userId);
  const signature = computeXSignature(sortedPayload, prompt, ts);

  const query = buildCompletionsQuery({ ts, requestId, userId, token });
  const url = `${BASE}/api/v2/chat/completions?${query}`;

  const res = await expoFetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Accept-Language': 'en-US',
      'X-FE-Version': ZAI_FE_VERSION,
      'X-Signature': signature,
    },
    body: JSON.stringify(signedBody),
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

  // Single idempotent termination (review-4b W5): multiple fire paths —
  // `data: [DONE]`, phase:"done", reader close — must fire onDone once.
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    callbacks.onDone();
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      // W1 (review-4b): normalize CRLF — `split('\n\n')` never matches a
      // CRLF server and every event would stay in the buffer forever.
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n').replace(/\r/g, '\n');

      const events = buffer.split('\n\n');
      buffer = events.pop() || '';

      for (const eventStr of events) {
        if (!eventStr.trim()) continue;

        const lines = eventStr.split('\n');
        for (const line of lines) {
          // W4: tolerate `data:` with-or-without space (bundle uses slice(5).trim()).
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue; // keepalive
          // W3: [DONE] is ADVISORY (R2 §6.2) — mark and continue, never
          // return mid-flush (events after it in the same chunk exist).
          if (jsonStr === '[DONE]') continue;

          try {
            const event: SSEEvent = JSON.parse(jsonStr);
            handleSSEEvent(event, callbacks, finish);
          } catch {
            // Not JSON — skip (could be heartbeat or partial)
          }
        }
      }
      if (finished) return;
    }
    // Real termination = phase:"done" (via finish) ∨ reader close.
    finish();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      finish();
    } else if (!finished) {
      callbacks.onError(err instanceof Error ? err : new Error(String(err)));
    }
  }
}

function handleSSEEvent(event: SSEEvent, callbacks: SSECallbacks, finish: () => void) {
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
      // R2 §9.2: the server can return HTTP 200 and deliver the real failure
      // INSIDE the stream (426 signature / 404 / 429). Without this branch the
      // error fell through the parser, onDone fired, and an EMPTY assistant
      // bubble was persisted server-side on every failed turn (review 4-a B1).
      if (data?.error) {
        const code = data.error.code ?? 'unknown';
        const msg = data.error.message ?? data.error.content ?? 'in-stream error';
        callbacks.onError(new Error(`[${code}] ${msg}`));
        return;
      }
      if (data?.delta_content) {
        callbacks.onToken(data.delta_content, data.phase || 'answer');
      }
      if (data?.phase === 'done') {
        finish();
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
