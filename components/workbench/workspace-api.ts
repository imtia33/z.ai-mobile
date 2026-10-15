/**
 * workspace-api.ts — R8 web-dev workspace client (THE data contract for the workbench).
 *
 * Every call hits a documented z.ai endpoint with the verified request/response shape
 * from zai-docs/R8-web-dev-workspace.md. No invented endpoints (PORT CHARTER rule 2).
 * Auth: plain Bearer — R8 §11 confirms these endpoints need NO X-Signature.
 *
 * Wire map (R8 §10 endpoint table + R6 §1 #7):
 *   up            POST /api/v1/web-dev/workspaces/up               (SSE, data: <json>\n\n)
 *   status        POST /api/v1/web-dev/workspaces/status           {chat_id} → HTTP ok bool
 *   user-fc       GET  /api/v1/web-dev/workspaces/user-fc          → {workspaces:[...]}
 *   release       DELETE /api/v1/web-dev/workspaces/{chatId}       (chat- prefix stripped)
 *   restart       POST /api/v1/web-dev/workspaces/restart          {chatId} → true
 *   deploy        POST /api/v1/web-dev/workspaces/deploy           {chatId,deploymentId} → {deploymentUrl}
 *   deployments   GET  /api/v1/web-dev/deployments?chatId=…        → {deployments:[...]}
 *   ls-tree       POST /api/v1/web-dev/workspaces/files/ls-tree    {chatId} → string[]
 *   content       POST /api/v1/web-dev/workspaces/files/content    {chatId,rev:"HEAD",filepath} → union
 *   archive       POST /api/v1/web-dev/workspaces/files/archive    {chatId,rev:"HEAD"} → raw .tar bytes
 *   pfs-files     GET  /storage/pfs/chats/{id}/files               → JSON array (R6 §1 #7, best-effort)
 *
 * Terminal note (R8 §5.5/§6.1): there is NO standalone terminal endpoint and NO WebSocket
 * anywhere ("enable_websocket": false — R7/R1 config captures; zai_api_route_analysis §1.4).
 * Bash tool_calls stream through /api/v2/chat/completions ({type:"tool_calls"} content_blocks
 * per R2 §5.3). The mobile workbench has NO terminal pane (user directive) — the persisted
 * tool traces remain visible in the chat transcript instead.
 */

import { api } from '../../lib/api';

const BASE = 'https://chat.z.ai';

/**
 * R8 §1.2 `px` — the scene set that triggers workspace preparation, restricted to the
 * regular-agent scenes the workbench can resolve (up/status/ls-tree run for all of them —
 * R5 §8: the up call happens for general_agent/write/analysis/web_dev before the first
 * completions call). web_dev is the full-IDE scene; the rest keep the workspace live in
 * the background (R8 §1.2).
 */
export const WORKSPACE_SCENES: readonly string[] = ['web_dev', 'general_agent', 'write', 'analysis'];

// ─── Types (R8 §2.5, §3.2, §4.1, §4.3) ────────────────────────────────────

export type WorkspaceUpStatus = 'initializing' | 'existing' | 'success' | 'error';

export interface WorkspaceUpEvent {
  status?: WorkspaceUpStatus;
  error_type?: 'user_limit_reached' | 'rate_limit_short' | 'global_limit_reached';
  error_code?: number; // 429 → wrapper forces status:'error' + limit modal (R8 §2.6)
  code?: number; // 403 → hard stop (server refused)
  message?: string;
}

export interface UserWorkspace {
  chat_id: string;
  chat_title: string;
  function_name: string;
  chat_created_at: number;
  chat_updated_at: number;
}

/** R8 §4.3 — the content-response classification union. [WAVE63] the RN
 *  branch no longer pre-classifies in the fetch (the old fetchFileContent
 *  returned kind + EMPTY content for binaries): fetchWorkspaceEntry hands the
 *  RAW bytes + Content-Type to the viewer, which classifies locally via
 *  binaryKind + isTextualContentType (the "binary file" notice days are over —
 *  real image/SVG/PDF/HTML/MD viewers render the fetched file). The union is
 *  kept for the kind vocabulary (binaryKind's return type, viewer state). */
export type FileContentResponse =
  | { blob: false; content: string }
  | { blob: 'html' | 'latex'; content: string }
  | { blob: 'image' | 'audio' | 'video' | 'pdf' | 'xlsx' | 'csv' | 'docx' | 'pptx' | 'not supported'; content: '' };

/** [WAVE63] Text-vs-binary predicate for a fetched entry (the OLD
 *  fetchFileContent branches 1+2, one function). SVG is deliberately NOT
 *  textual here even when served as text/xml — the viewer re-stamps it
 *  image/svg+xml so the image viewer renders it (see the viewer's local
 *  classification, Windows viewer-screen.tsx:202-207). */
export function isTextualContentType(contentType: string): boolean {
  return (
    contentType.startsWith('text/') ||
    contentType.includes('application/json') ||
    contentType.includes('application/xml')
  );
}

/** [WAVE63 → ROUND 15] A single-fetch workspace file entry: the RAW bytes
 *  + the response Content-Type — the viewer classifies locally from these
 *  two facts.
 *
 *  ROUND 15 — WEB PARITY (prod-fe-1.1.103 bundle, fn fM): the real client
 *  has NO timeout on files/content (only React Query's abort-on-unmount
 *  signal); the endpoint streams from the LIVE sandbox and can take
 *  minutes (cold-sandbox wake). Our 60s cap killed slow-but-live reads.
 *  New contract: caller-owned AbortSignal (the viewer aborts on unmount /
 *  path change) + a 5-minute last-resort stall guard so a dead stream can
 *  never spin forever. */
export interface WorkspaceEntryPayload {
  bytes: Uint8Array;
  contentType: string;
}

/** Round 15: last-resort stall guard (ms) — 5 minutes. */
const WORKSPACE_ENTRY_STALL_GUARD_MS = 300_000;

export async function fetchWorkspaceEntry(
  chatId: string,
  filepath: string,
  workspaceId?: string,
  options: { signal?: AbortSignal; stallGuardMs?: number } = {},
): Promise<WorkspaceEntryPayload> {
  const { signal, stallGuardMs = WORKSPACE_ENTRY_STALL_GUARD_MS } = options;
  const token = await api.getToken();
  const controller = new AbortController();
  // Compose the caller's signal with the stall guard — either aborts.
  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), stallGuardMs);
  const startedAt = Date.now();
  try {
    const res = await fetch(`${BASE}/api/v1/web-dev/workspaces/files/content`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ chatId, rev: 'HEAD', filepath, workspace_id: workspaceId }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      throw new Error(detail?.detail || `content failed: HTTP ${res.status}`);
    }
    const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
    // Body inside the try — a truly dead stream aborts at the stall guard
    // (or instantly on the viewer's unmount signal).
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Response fingerprint — the diagnostic the "infinite loading" reports
    // were missing (status/type/bytes/latency for every previewed file).
    console.info(
      `[viewer-fetch] ${filepath} → ${res.status} ${contentType} ${bytes.byteLength}B in ${Date.now() - startedAt}ms`,
    );
    return { bytes, contentType };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      // Caller-initiated abort (viewer unmounted / path changed) — React
      // Query's signal parity: swallowed silently by the caller. Only the
      // stall guard surfaces as a user-visible error.
      if (signal?.aborted) {
        throw err;
      }
      // Honest, actionable message (the raw abort says only "aborted").
      throw new Error(
        `The file did not finish loading after ${Math.round(stallGuardMs / 1000)}s — the workspace may be waking up or the connection stalled. Retry in a moment.`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onCallerAbort);
  }
}

export interface DeploymentInfo {
  deploymentId: string;
  [key: string]: unknown;
}

export class WorkspaceLimitError extends Error {
  errorType: string;
  constructor(errorType: string) {
    super(`Workspace limit: ${errorType}`);
    this.errorType = errorType;
  }
}

function stripChatPrefix(chatId: string): string {
  return chatId.startsWith('chat-') ? chatId.slice(5) : chatId; // R8 §9.1 x0e
}

async function authedFetch(path: string, init: RequestInit & { headers?: Record<string, string> }, timeoutMs = 20000) {
  const token = await api.getToken();
  const controller = new AbortController();
  // `0` (or negative) means "no timeout — SSE stream" (the up call passes 0):
  // never arm a literal 0 ms abort timer against the in-flight request — it
  // races the SSE POST before response headers can arrive → timing-dependent
  // AbortError → "Workspace failed to start" flake. Positive values keep the
  // abort-timer behavior verbatim.
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    return await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers || {}),
      },
      signal: init.signal ?? controller.signal,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ─── §3.1 status ───────────────────────────────────────────────────────────

/** POST /workspaces/status — HTTP 200 (ok) means the workspace is up. */
export async function getWorkspaceStatus(chatId: string, workspaceId?: string): Promise<boolean> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/status', {
    method: 'POST',
    body: JSON.stringify({ chat_id: chatId, workspace_id: workspaceId }),
  });
  return res.ok;
}

// ─── §3.2 user-fc / §3.3 release ──────────────────────────────────────────

export async function listUserWorkspaces(): Promise<UserWorkspace[]> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/user-fc', { method: 'GET' });
  if (!res.ok) throw new Error(`user-fc failed: HTTP ${res.status}`);
  const data = (await res.json()) as { workspaces?: UserWorkspace[] };
  return data.workspaces ?? [];
}

export async function releaseWorkspace(chatId: string): Promise<void> {
  const res = await authedFetch(`/api/v1/web-dev/workspaces/${stripChatPrefix(chatId)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Release failed: HTTP ${res.status}`);
}

// ─── §3.4 restart ──────────────────────────────────────────────────────────

export async function restartWorkspace(chatId: string): Promise<void> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/restart', {
    method: 'POST',
    body: JSON.stringify({ chatId }),
  });
  if (!res.ok) throw new Error(`Restart failed: HTTP ${res.status}`);
}

// ─── §3.5 deploy / §3.6 deployments ───────────────────────────────────────

// Web Tze() charsets (bundle byte ~2,416,922): KA = 23 lowercase letters
// WITHOUT i/l/o (glyph-collision-free), ALPHANUM = digits + KA.
const KA = 'abcdefghjkmnpqrstuvwxyz';
const ALPHANUM = `0123456789${KA}`;

/** Web-parity date-based deploymentId (Tze()): year (from 2025) in base-23
 *  over KA + zero-padded day-of-year, random chars interleaved over digits
 *  + KA to fill, parity checksum (charcode-sum % 2 ? '1' : '0'), 12 chars
 *  total + the '-d' suffix that marks it as a deployment id. */
export function generateDeploymentId(): string {
  const now = new Date();
  const dayOfYear = Math.floor((now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 86400000);
  // Year (from 2025) in base-23 over KA ('a' = 2025, 'b' = 2026, …).
  let y = now.getFullYear() - 2025;
  let yearPart = '';
  do {
    yearPart = KA[y % KA.length] + yearPart;
    y = Math.floor(y / KA.length);
  } while (y > 0);
  const datePart = `${yearPart}${String(dayOfYear).padStart(3, '0')}`;
  const rand = (n: number) =>
    Array.from({ length: n }, () => ALPHANUM[Math.floor(Math.random() * ALPHANUM.length)]).join('');
  const core = (datePart + rand(Math.max(0, 11 - datePart.length))).slice(0, 11);
  const parity = core.split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 2 ? '1' : '0';
  return `${core}${parity}-d`;
}

/** Deployed URL construction — web bundle (publish modal Oze):
 *  `https://${deploymentId}${hostname === 'chat.z.ai' ? '.space-z.ai' : '.space.chatglm.site'}`.
 *  The mobile app always talks to chat.z.ai. */
export function deployedUrlFor(deploymentId: string): string {
  return `https://${deploymentId}.space-z.ai`;
}

/** Web F() validation, verbatim semantics (publish dialog):
 *  starts with a lowercase letter; only [a-z0-9-]; 4–50 chars; whitespace
 *  is stripped before validating (web z(q) pre-clean). Returns true or the
 *  web's exact error strings. */
export function validateDeploymentName(raw: string): string | true {
  const q = raw.replace(/[\r\n\t\s]/g, '');
  if (!q || q.length === 0 || !/^[a-z]/.test(q)) {
    return 'Project name must start with a lowercase letter';
  }
  if (!/^[a-z0-9-]+$/.test(q)) {
    return 'Project name can only contain lowercase letters, numbers, and hyphens';
  }
  if (q.length < 4 || q.length > 50) {
    return 'Project name must be between 4 and 50 characters';
  }
  return true;
}

/** POST /workspaces/deploy — publish the workspace → { deploymentUrl } (R8 §3.5).
 *  Web parity (LN): failure parses `{detail}` — subdomain conflicts surface
 *  through it ("Deployment failed: {{error}}"). */
export async function deployWorkspace(
  chatId: string,
  workspaceId?: string,
  deploymentId?: string,
): Promise<string> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/deploy', {
    method: 'POST',
    body: JSON.stringify({
      chatId,
      deploymentId: deploymentId || generateDeploymentId(),
      workspace_id: workspaceId,
    }),
  }, 60000);
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { detail?: unknown } | null;
    const msg = typeof detail?.detail === 'string' && detail.detail ? detail.detail : `Deploy failed: HTTP ${res.status}`;
    throw new Error(msg);
  }
  const data = (await res.json()) as { deploymentUrl?: string; detail?: unknown };
  if (!data.deploymentUrl) {
    const msg = typeof data.detail === 'string' && data.detail ? data.detail : 'Deployment failed: No URL returned';
    throw new Error(msg);
  }
  return data.deploymentUrl;
}

export async function listDeployments(chatId: string, workspaceId?: string): Promise<DeploymentInfo[]> {
  const qs = new URLSearchParams({ chatId });
  if (workspaceId) qs.set('workspace_id', workspaceId);
  const res = await authedFetch(`/api/v1/web-dev/deployments?${qs.toString()}`, { method: 'GET' });
  if (!res.ok) {
    // History popup is best-effort — still [] on failure, but the failure is
    // logged instead of vanishing (an auth/5xx looked identical to "never
    // deployed" before).
    console.warn(`[workspace-api] deployments fetch failed: HTTP ${res.status}`);
    return [];
  }
  const data = (await res.json()) as { deployments?: DeploymentInfo[] };
  return data.deployments ?? [];
}

// ─── §4.1 ls-tree / §4.3 content ──────────────────────────────────────────

/** POST /files/ls-tree → JSON array of file paths (R8 §4.1). */
export async function fetchFileTree(chatId: string, workspaceId?: string): Promise<string[]> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/files/ls-tree', {
    method: 'POST',
    body: JSON.stringify({ chatId, workspace_id: workspaceId }),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.detail || `ls-tree failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  return data.filter((p): p is string => typeof p === 'string');
}

const BINARY_KINDS: Array<[RegExp, NonNullable<BinaryFileKind>]> = [
  [/^image\//, 'image'],
  [/^audio\//, 'audio'],
  [/^video\//, 'video'],
  [/^application\/pdf/, 'pdf'],
  [/spreadsheetml|excel|ms-excel/, 'xlsx'],
  [/wordprocessingml|msword/, 'docx'],
  [/presentationml|ms-powerpoint/, 'pptx'],
];

/** The binary-kind subset of the content union — the classification
 *  vocabulary binaryKind returns (the Windows NonNullable<
 *  FileContentResponse['blob']> idiom, tightened to the branch that actually
 *  carries kinds so consumers can index Records by it). */
export type BinaryFileKind = Extract<FileContentResponse, { content: '' }>['blob'];

function binaryKind(contentType: string, filepath: string): BinaryFileKind {
  for (const [re, kind] of BINARY_KINDS) if (re.test(contentType)) return kind;
  const ext = filepath.split('.').pop()?.toLowerCase();
  if (ext && ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'svg'].includes(ext)) return 'image';
  if (ext === 'pdf') return 'pdf';
  // CSV (Task 4-a) is now served as TEXT so the viewer can render a table —
  // drop the explicit 'csv' kind so it falls through (Windows parity).
  if (ext === 'xlsx' || ext === 'xls') return 'xlsx';
  if (ext === 'docx' || ext === 'doc') return 'docx';
  if (ext === 'pptx' || ext === 'ppt') return 'pptx';
  return 'not supported';
}

/**
 * [Task 4-a → WAVE63 REMOVED] fetchFileContent was the kind-probe pipeline
 * whose binary branch drained+discarded the body and whose abort window died
 * at headers. It is replaced by the single bounded fetchWorkspaceEntry above:
 * one download, abort coverage through the body read (no infinite spinner),
 * local classification in the viewer via binaryKind + isTextualContentType
 * (both re-exported for it — Windows workspace-api.ts:369-378 parity).
 */
export { binaryKind };

// ─── §6 Downloads (user directive: 3 affordances — Windows WAVE18) ────────
//
//   1. workspace header → FULL archive (files + folders)
//   2. file-tree row → direct single-file download
//   3. file viewer header → download the open file
//
// [WAVE18 parity audit] the z.ai web's own flow (S0e/QC, prod-fe-1.1.98):
//   S0e (archive):  POST /api/v1/web-dev/workspaces/files/archive
//                     {chatId, rev:"HEAD", workspace_id: chat.meta?.bot_id}
//                   → the RAW response bytes saved UNTOUCHED as
//                   `workspace-${chatId}.tar`. No tar parsing, no repack, no
//                   filename sniffing, NO TIMEOUT (abort only via the user).
//   QC  (one file): POST /api/v1/web-dev/workspaces/files/content
//                     {chatId, rev, filepath, workspace_id}
//                   → saved by the last path segment, same bytes either way.
//
// Windows saves through <a download> (saveBlob); RN has no <a download> —
// the byte layer here hands the raw bytes to workspace-downloads.ts, which
// writes them to the cache dir via expo-file-system and surfaces the OS
// share sheet via expo-sharing (the RN idiom for a browser save: the user
// picks Save to Files / Downloads / any app). The opt-in zip repack
// (downloadWorkspaceArchiveAsZip, a JSZip desktop affordance) is NOT ported
// — no zip dependency on mobile; the raw tar is the web-identical default.
//
// Timeouts: the web never aborts these calls; both downloads run with
// timeout 0 (authedFetch: 0 = no timer) so a slow big archive can't die
// mid-transfer.

/** Raw bytes + Content-Type of a download response (archive or single file). */
export interface DownloadBytesPayload {
  bytes: Uint8Array;
  contentType: string;
}

/** [Affordances #2/#3] POST /files/content — the raw bytes for a single-file
 *  save. [WAVE18] timeout 0 — the web (QC) never aborts this call, and a 60s
 *  cap killed big binary downloads mid-transfer (the "download does not
 *  always work" report). Windows re-blobs text with the response Content-Type
 *  and passes binaries through; the RN save path writes Uint8Array bytes
 *  either way — byte-identical result without the web-idiom re-blob hop. */
export async function fetchWorkspaceFileBytes(
  chatId: string,
  filepath: string,
  workspaceId?: string,
): Promise<DownloadBytesPayload> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/files/content', {
    method: 'POST',
    body: JSON.stringify({ chatId, rev: 'HEAD', filepath, workspace_id: workspaceId }),
  }, 0);
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.detail || `download failed: HTTP ${res.status}`);
  }
  const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
  return { bytes: new Uint8Array(await res.arrayBuffer()), contentType };
}

/** [Affordance #1] POST /files/archive — [WAVE18] WEB-IDENTICAL: the raw
 *  response bytes are handed back UNTOUCHED for a `workspace-<chatId>.tar`
 *  save with zero client processing, exactly like the web's S0e. This is the
 *  default affordance and the one that can NEVER drop files. NO timeout — the
 *  web aborts only via the user. */
export async function fetchWorkspaceArchiveBytes(
  chatId: string,
  workspaceId?: string,
): Promise<DownloadBytesPayload> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/files/archive', {
    method: 'POST',
    body: JSON.stringify({ chatId, rev: 'HEAD', workspace_id: workspaceId }),
  }, 0); // web parity: no timeout
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.detail || `archive failed: HTTP ${res.status}`);
  }
  const contentType = res.headers.get('Content-Type') || 'application/x-tar';
  return { bytes: new Uint8Array(await res.arrayBuffer()), contentType };
}

// ─── §2 workspaces/up — SSE lifecycle ─────────────────────────────────────

export interface UpHandlers {
  onMessage: (evt: WorkspaceUpEvent) => void;
  onWorkspaceLimit: () => Promise<boolean>; // resolve true after the user releases a workspace → retry (R8 §2.6)
  onError?: (err: Error) => void;
  maxRecoveryAttempts?: number;
}

/**
 * vy() port (R8 §2.6): 429 does NOT throw — it pauses via onWorkspaceLimit and retries
 * (≤20× by default). A `code:403` event is a hard stop. Plain `data: <json>\n\n` framing, no [DONE].
 */
export async function upWorkspace(
  chatId: string,
  flags: string[],
  handlers: UpHandlers,
  workspaceId?: string,
  signal?: AbortSignal,
): Promise<void> {
  const maxAttempts = handlers.maxRecoveryAttempts ?? 20;
  let attempts = 0;

  while (!(signal?.aborted)) {
    let rateLimited = false;

    const res = await authedFetch('/api/v1/web-dev/workspaces/up', {
      method: 'POST',
      headers: { Accept: 'text/event-stream' },
      body: JSON.stringify({ chatId, flags, workspace_id: workspaceId }),
      signal,
    }, 0); // no timeout — SSE stream

    if (!res.ok) {
      const detail = await res.json().catch(() => null);
      handlers.onError?.(new Error(detail?.detail || `workspaces/up failed: HTTP ${res.status}`));
      return;
    }
    if (!res.body) {
      handlers.onError?.(new Error('workspaces/up: no response body'));
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let stop = false;

    stream: while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        // SSE framing tolerates both `data: <json>` and `data:<json>` — an
        // exact-space match silently dropped every event of a build that
        // omits the space (parser then starves the up lifecycle).
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr) continue;
        let evt: WorkspaceUpEvent;
        try {
          evt = JSON.parse(jsonStr) as WorkspaceUpEvent;
        } catch {
          continue; // partial / heartbeat
        }
        if (evt.error_code === 429) {
          // R8 §2.6 / live bundle vy(): the 429 event takes the INTERNAL limit
          // path — status forced to 'error', then the wrapper early-returns
          // BEFORE the user's onMessage runs. Forwarding the mutated event to
          // onMessage would surface it as a turn-fatal error even after the
          // user releases a workspace and the retry succeeds (web parity fix).
          evt.status = 'error';
          rateLimited = true;
          continue;
        }
        if (evt.code === 403) stop = true;
        handlers.onMessage(evt);
        if (stop) break stream;
      }
    }

    if (stop) {
      // 403 hard stop — the stream loop exited BEFORE the body was drained;
      // release the reader so the connection is not left open until GC.
      void reader.cancel().catch(() => {});
      return;
    }
    if (!rateLimited) return; // clean finish
    attempts += 1;
    if (attempts > maxAttempts) {
      handlers.onError?.(new Error('Workspace recovery exceeded retry limit'));
      return;
    }
    const released = await handlers.onWorkspaceLimit();
    if (!released) {
      handlers.onError?.(new Error('Workspace recovery canceled'));
      return;
    }
  }
}

// ─── R6 §1 #7 — chat-scoped PFS files ────────────────────────────────────

/** R6 §2a server file object (subset the workbench renders). */
export interface PfsFile {
  id: string;
  filename?: string;
  meta?: { collection_name?: string; size?: number; content_type?: string } & Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * GET /storage/pfs/chats/{chatId}/files (R6 §1 #7) — JSON array of chat-scoped files.
 * CAVEAT (R6 §6 open question 1): Bearer-only auth for /storage/pfs/* is likely but
 * UNVERIFIED (guest probes fell through to the SPA HTML fallback). Strict guards: any
 * non-JSON response, non-array payload, or network error resolves [] — never throws,
 * never renders garbage. Supplements the R8 ls-tree (attachments, not sandbox files).
 */
export async function fetchChatPfsFiles(chatId: string): Promise<PfsFile[]> {
  try {
    const res = await authedFetch(
      `/storage/pfs/chats/${encodeURIComponent(stripChatPrefix(chatId))}/files`,
      { method: 'GET' },
    );
    if (!res.ok) return [];
    const contentType = res.headers.get('Content-Type') || '';
    if (!contentType.includes('application/json')) return []; // SPA fallback / HTML → skip (R6 §6.1)
    const data: unknown = await res.json();
    if (!Array.isArray(data)) return [];
    return data.filter(
      (f): f is PfsFile => !!f && typeof f === 'object' && typeof (f as PfsFile).id === 'string',
    );
  } catch {
    return [];
  }
}

// ─── §4.x workspace git version history (z.ai web "version popup") ─────────

/**
 * GET /web-dev/workspaces/git/log + POST .../git/checkout — the workbench
 * version-history feature ("what version of the git it is"). NOT covered by
 * the R8 md extraction, but verified live in the prod web bundle
 * (index-BjHUnlhR.js): `tbe` = GET `${kr}/web-dev/workspaces/git/log?chatId=…&limit=…`
 * (query key "workspace:version_history", limit 50) and `sbe` = POST
 * `${kr}/web-dev/workspaces/git/checkout` body {chatId, message} →
 * {match_count}. No workspace_id on either wire shape (regular agent mode).
 */
export interface GitVersion {
  version_id: string;
  message: string;
  committed_at?: number; // unix seconds (git/log items)
  created_at?: number; // unix seconds (PFS variant items)
  [key: string]: unknown;
}

/** GET /workspaces/git/log — version history. Defensive parse: the server may
 *  return the array bare or wrapped ({commits:[...]} | {versions:[...]}). */
export async function fetchGitLog(chatId: string, limit = 50): Promise<GitVersion[]> {
  const qs = new URLSearchParams({ chatId, limit: String(limit) });
  const res = await authedFetch(`/api/v1/web-dev/workspaces/git/log?${qs.toString()}`, { method: 'GET' });
  if (!res.ok) throw new Error(`git/log failed: HTTP ${res.status}`);
  const data: unknown = await res.json();
  const wrapped = data as { commits?: unknown; versions?: unknown } | null;
  const arr: unknown = Array.isArray(data)
    ? data
    : Array.isArray(wrapped?.commits)
      ? wrapped?.commits
      : Array.isArray(wrapped?.versions)
        ? wrapped?.versions
        : [];
  return (arr as unknown[]).filter(
    (v): v is GitVersion => !!v && typeof v === 'object' && typeof (v as GitVersion).version_id === 'string',
  );
}

/** POST /workspaces/git/checkout — restore the workspace to the version
 *  committed by `message`. matchCount > 1 ⇒ the message matched multiple
 *  commits (web surfaces an info notice). */
export async function checkoutGitVersion(chatId: string, message: string): Promise<{ matchCount?: number }> {
  const res = await authedFetch('/api/v1/web-dev/workspaces/git/checkout', {
    method: 'POST',
    body: JSON.stringify({ chatId, message }),
  }, 60000);
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.detail || `git/checkout failed: HTTP ${res.status}`);
  }
  const data = (await res.json().catch(() => null)) as { match_count?: number } | null;
  return { matchCount: data?.match_count };
}

// ─── §4.7 Ene routes parser (preview route switcher) ──────────────────────

const PAGE_RE = /^page\.(tsx|jsx|ts|js)$/;

/** R8 §4.7 Ene(): every App-Router page.* → a route; (group) segments stripped. */
export function parseRoutes(files: string[]): string[] {
  const routes = new Set<string>(['/']);
  files.forEach((p) => {
    if (!p.startsWith('app/') && !p.startsWith('src/app/')) return;
    const rel = p.replace(/^(src\/)?app\//, '');
    const segs = rel.split('/');
    const last = segs[segs.length - 1] || '';
    if (!PAGE_RE.test(last)) return; // skips route./layout./loading./error./not-found./template./default.
    const routeSegs = segs.slice(0, -1).filter((s) => s && !s.startsWith('('));
    const route = '/' + routeSegs.join('/');
    routes.add(route === '//' ? '/' : route.replace(/\/+$/, '') || '/');
  });
  return Array.from(routes).sort();
}

// ─── §5.2 preview URL ──────────────────────────────────────────────────────

/** R8 §5.2 f-constant, production host: https://preview-chat-<chatId>.space-z.ai */
export function previewUrlFor(chatId: string): string {
  return `https://preview-chat-${stripChatPrefix(chatId)}.space-z.ai`;
}
