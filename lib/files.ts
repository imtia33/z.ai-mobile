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

import { Platform } from 'react-native';

import { api } from '@/lib/api';
import { getClipboard, getFileSystemNext } from '@/lib/native-caps';
import type { MessageFile } from '@/lib/types';

const CHAT_BASE = api.chatBaseUrl; // https://chat.z.ai

/** Upload limits (user directive): 10 files at a time, max 50 MB EACH. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_ATTACHMENTS = 10;

/** Thrown when the picked file exceeds MAX_UPLOAD_BYTES. */
export class FileTooLargeError extends Error {
  readonly sizeBytes: number;
  constructor(sizeBytes: number) {
    super(
      `File is too large (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB) — the limit is 50 MB.`,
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

/** Server response shape — R6 §2a (+ cdn_url, 2026-09-27 bundle audit). */
interface FileResponse {
  id: string;
  filename: string;
  meta?: {
    collection_name?: string;
    size?: number;
    content_type?: string;
    /** Server-generated SIGNED CDN URL (z-cdn-media.chatglm.cn/...
     * ?auth_key=...) — public but time-limited; the ONLY url-ish field the
     * upload endpoint returns. Read by lib/file-fallback.ts from the raw
     * response riding MessageFile.file. */
    cdn_url?: string;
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
 *
 * TRANSPORT (user report: "uploading file fails — unsupported FormDataPart
 * implementation"): the app's `fetch` is Expo's Winter polyfill (expo/src/
 * winter), whose FormData conversion accepts ONLY strings / Blob instances /
 * objects exposing bytes() — the classic RN `{ uri, name, type }` part
 * descriptor throws exactly that error. The fix uses the MODERN (non-deprecated,
 * SDK 54+ `expo-file-system` root API — never expo-file-system/legacy)
 * `File.upload()` task: native multipart streaming straight off disk, no JS
 * byte copies, AbortSignal timeout support. Web keeps the standard browser
 * FormData with a REAL Blob (browsers accept blob parts natively).
 */
export async function uploadChatFile(
  file: { uri: string; name: string; mimeType: string; size: number },
  opts: { token: string; chatId?: string; timeoutMs?: number },
): Promise<UploadedFile> {
  // Client-side size guard — skip when the size is unknown (camera captures
  // may report 0); the server still enforces its own limit.
  if (file.size > MAX_UPLOAD_BYTES) throw new FileTooLargeError(file.size);

  const url = `${CHAT_BASE}/api/v1/files/`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
  };
  // R6 §1 #1: optional x-chat-id links the upload to the active chat (the
  // web then calls sE(pn.id, chatId) for the PFS record). Fresh chats have
  // no id yet — the file is only referenced by the message record (gap noted
  // in the worklog).
  if (opts.chatId) headers['x-chat-id'] = opts.chatId;

  // Generous timeout — large documents on slow links (10s api.request default
  // would abort mid-upload; 5 min covers 50 MB on weak connections).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 300_000);

  const parseResponse = (status: number, bodyText: string): UploadedFile => {
    let data: unknown = null;
    try { data = bodyText ? JSON.parse(bodyText) : null; } catch { data = bodyText; }
    if (status < 200 || status >= 300) {
      const detail =
        (data as { detail?: string } | null)?.detail || `HTTP ${status}`;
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
  };

  try {
    if (Platform.OS === 'web') {
      // Web: browser FormData with a REAL Blob — the standard upload path.
      const blob = await (await fetch(file.uri)).blob();
      const form = new FormData();
      form.append('file', blob, file.name);
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: form,
        signal: controller.signal,
      });
      return parseResponse(res.status, await res.text());
    }

    // Native: modern expo-file-system upload task (multipart streams off
    // disk; the multipart filename is the File's own basename — pickers
    // hand us named cache copies). Lazy module access — never executes on
    // web/node (native-caps contract).
    const fs = getFileSystemNext();
    if (!fs) throw new Error('Upload failed: file system module unavailable on this build.');
    const fileRef = new fs.File(file.uri);
    const result = await fileRef.upload(url, {
      uploadType: fs.UploadType.MULTIPART,
      fieldName: 'file',
      mimeType: file.mimeType || 'application/octet-stream',
      headers,
      signal: controller.signal,
    });
    return parseResponse(result.status, result.body ?? '');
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

/* ─── Clipboard image → attachment (W13-F3 paste→attachments, mobile) ────── */

/**
 * [W13-F3] Paste→attachments, RN adaptation (desktop 8f74b47 turned
 * clipboard files + data-URI screenshots into PickedAsset[] through
 * extractPastedAssets; parity findings P-06 #89 / P-17 §6d). An RN
 * TextInput paste event cannot carry files — the mobile equivalent is
 * clipboard IMAGE detection via expo-clipboard (hasImageAsync /
 * getImageAsync), surfaced as the AttachSheet "Paste from clipboard" row
 * and the composer's focus-time auto-offer. The minted asset rides the
 * SAME PickedAsset pipeline as the pickers (same chips, uploads,
 * 10-file/50 MB guards in the chat screen's handleAssetsPicked).
 */

/** True when the system clipboard currently holds an image (best-effort:
 *  false when the clipboard module is missing on this build or the probe
 *  throws — the affordance simply never offers). */
export async function clipboardHasImage(): Promise<boolean> {
  try {
    const clipboard = getClipboard();
    if (!clipboard) return false;
    return await clipboard.hasImageAsync();
  } catch {
    return false;
  }
}

/** Decoded byte size of a base64 string (optionally a data: URL) — feeds
 *  PickedAsset.size for the 50 MB guard + the chip's size label. */
function base64ByteLength(b64: string): number {
  let s = b64.trim();
  // Tolerate a data-URL prefix ("data:image/png;base64,....").
  if (s.startsWith('data:') && s.includes(',')) s = s.slice(s.indexOf(',') + 1);
  s = s.replace(/\s+/g, '');
  const padding = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((s.length * 3) / 4) - padding);
}

/**
 * Read the clipboard IMAGE (if any) and mint it as a cache-file PickedAsset
 * — `pasted-image-<ts>.png` (desktop's paste naming), written through the
 * modern expo-file-system root API so uploadChatFile's native File.upload
 * transport streams it off disk exactly like a picker cache copy. Web keeps
 * the base64 data URI as the asset URI (the browser upload branch fetches
 * it into a Blob). Returns null when there is no image, the clipboard/FS
 * module is unavailable on this build, or the read/write throws — callers
 * degrade to a toast, never a crash (native-caps contract).
 */
export async function pickedAssetFromClipboardImage(): Promise<PickedAsset | null> {
  try {
    const clipboard = getClipboard();
    if (!clipboard) return null;
    if (!(await clipboard.hasImageAsync())) return null;
    // ClipboardImage.data arrives as a full data URI ("data:image/png;base64,…").
    const image = await clipboard.getImageAsync({ format: 'png' });
    const data = image?.data;
    if (typeof data !== 'string' || data.length === 0) return null;
    const name = `pasted-image-${Date.now()}.png`;
    if (Platform.OS === 'web') {
      // Data URI as-is — the browser upload branch's fetch(blob) consumes it.
      return { uri: data, name, mimeType: 'image/png', size: base64ByteLength(data), kind: 'image' };
    }
    const fs = getFileSystemNext();
    if (!fs) return null;
    const file = new fs.File(fs.Paths.cache, name);
    // Strip the data-URL envelope — the File takes the RAW base64 payload.
    const b64 = data.slice(data.indexOf(',') + 1);
    file.write(b64, { encoding: 'base64' });
    return { uri: file.uri, name, mimeType: 'image/png', size: base64ByteLength(b64), kind: 'image' };
  } catch {
    return null;
  }
}
