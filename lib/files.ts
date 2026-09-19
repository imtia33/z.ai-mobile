/**
 * R6 files/storage upload pipeline (Task 39-3, user: "file upload, are you
 * handling it?").
 *
 * Evidence: z.ai.zip → z.ai/R6-files-storage.md (captured web bundle docs).
 *   - Upload:  POST /api/v1/files/ — multipart, field name `file`, Bearer
 *     token + optional `x-chat-id` header (R6 §1 #1, §4a L973 Phe()).
 *   - Server response: FileResponse { id, filename, meta: { collection_name,
 *     size, content_type } } (R6 §2a).
 *   - Send: the completions body carries `files: FileItem[]` serialized
 *     AS-IS for the standard chat input (R6 §4d, bundle L2168); the
 *     OpenAI-style image_url/video_url/file_url content blocks are the
 *     VIBE/AGENT-flow mapping (R6 §2c, L2172) — this app sends the standard
 *     chat-input shape (plain text content + top-level files), so we mirror
 *     the FileItem[] contract below.
 *   - FileItem.url is the canonical display URL `${kr}/files/{id}`
 *     (R6 §4a) — the web builds it RELATIVE (kr = `${Mn}/api/v1`, Mn="",
 *     same-origin); mobile has no origin, so the absolute chat.z.ai form is
 *     used (form differs, meaning identical — documented in the worklog).
 *   - FileItem.name is stored URI-encoded (R6 §4a L973:
 *     `name: encodeURIComponent($t.name)`).
 *
 * The upload fetch lives HERE (standalone) — lib/api.ts is frozen this round;
 * base URL + token are read through its existing exported helpers.
 */

import { api } from '@/lib/api';
import type { MessageFile } from '@/lib/types';

const CHAT_BASE = api.chatBaseUrl; // https://chat.z.ai

/** Client-side upload cap (web-typical). Server enforces its own limits. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

/** Thrown when the picked file exceeds MAX_UPLOAD_BYTES. */
export class FileTooLargeError extends Error {
  readonly sizeBytes: number;
  constructor(sizeBytes: number) {
    super(
      `File is too large (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB) — the limit is 25 MB.`,
    );
    this.name = 'FileTooLargeError';
    this.sizeBytes = sizeBytes;
  }
}

/** What a picker hands to the pipeline (AttachSheet contract). */
export interface PickedAsset {
  uri: string;
  name: string;
  mimeType: string;
  /** Bytes; 0 = unknown (camera captures) — the size guard is skipped. */
  size: number;
  kind: 'image' | 'file';
}

/** Normalized upload result (server FileResponse, flattened). */
export interface UploadedFile {
  id: string;
  filename: string;
  size: number;
  contentType: string;
  collectionName: string;
  /** Raw server object — rides the wire inside the FileItem (`file` field,
   *  R6 §4a step 3) for exact web parity. */
  raw: FileResponse;
}

/** Server response shape — R6 §2a. */
interface FileResponse {
  id: string;
  filename: string;
  meta?: {
    collection_name?: string;
    size?: number;
    content_type?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/**
 * Semantic media class — R6 §2b FileItem.media ("image"|"video"|"doc"|"").
 * Used for the FileItem.type/media fields and the chip rendering.
 */
export function mediaTypeOf(mimeType: string): 'image' | 'video' | 'doc' {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  return 'doc';
}

/**
 * Upload one file to z.ai (POST /api/v1/files/, multipart field `file`).
 * Bearer auth + optional x-chat-id (R6 §1 #1). Resolves the FileResponse
 * into an UploadedFile; non-2xx throws with the server's detail message.
 */
export async function uploadChatFile(
  file: { uri: string; name: string; mimeType: string; size: number },
  opts: { token: string; chatId?: string; timeoutMs?: number },
): Promise<UploadedFile> {
  // Client-side size guard — skip when the size is unknown (camera captures
  // may report 0); the server still enforces its own limit.
  if (file.size > MAX_UPLOAD_BYTES) throw new FileTooLargeError(file.size);

  const form = new FormData();
  // RN FormData part descriptor {uri, name, type} — the only way RN fetch
  // streams a local file. Cast: DOM FormData.append types want Blob.
  form.append('file', {
    uri: file.uri,
    name: file.name,
    type: file.mimeType || 'application/octet-stream',
  } as unknown as Blob);

  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
  };
  // R6 §1 #1: optional x-chat-id links the upload to the active chat (the
  // web then calls sE(pn.id, chatId) for the PFS record). Fresh chats have
  // no id yet — the file is only referenced by the message record (gap noted
  // in the worklog).
  if (opts.chatId) headers['x-chat-id'] = opts.chatId;

  // Generous timeout — large documents on slow links; api.request's 10s
  // default would abort mid-upload.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120_000);
  try {
    // NOTE: no Content-Type header — RN fetch sets the multipart boundary.
    const res = await fetch(`${CHAT_BASE}/api/v1/files/`, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal,
    });
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }

    if (!res.ok) {
      const detail =
        (data as { detail?: string } | null)?.detail || `HTTP ${res.status}`;
      throw new Error(`Upload failed: ${detail}`);
    }
    const fr = (data ?? null) as FileResponse | null;
    if (!fr || typeof fr.id !== 'string' || fr.id.length === 0) {
      throw new Error('Upload failed: server returned no file id');
    }
    return {
      id: fr.id,
      filename: fr.filename || file.name,
      size: fr.meta?.size ?? file.size,
      contentType: fr.meta?.content_type ?? file.mimeType,
      collectionName: fr.meta?.collection_name ?? '',
      raw: fr,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Upload timed out. Check your network connection.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * UploadedFile → the wire object the completions body / user message carry.
 * Mirrors the web's FileItem exactly (R6 §2b shape + §4a field values):
 * status 'uploaded', url = canonical /api/v1/files/{id}, name URI-encoded,
 * full server object under `file`. MessageFile's index signature carries
 * the FileItem extras.
 */
export function toMessageFile(u: UploadedFile): MessageFile {
  const media = mediaTypeOf(u.contentType);
  return {
    type: media,
    id: u.id,
    url: `${CHAT_BASE}/api/v1/files/${u.id}`,
    name: encodeURIComponent(u.filename),
    collection_name: u.collectionName,
    status: 'uploaded',
    size: u.size,
    media,
    uploadedAt: Date.now(),
    file: u.raw,
  };
}
