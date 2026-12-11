/**
 * lib/chat-resume.ts — [W87 mobile] the production resume protocol v2.
 *
 * Ported 1:1 from the Windows repo's src/lib/chat-resume.ts (commit 3ed9b8c,
 * W95 shape), itself decoded from the actual prod-fe-1.2.85 ChatPage bundle
 * (assets/ChatPage-BcBcdQwM.js; symbol names in the comments match the
 * bundle): the website's RESUMABLE streaming protocol. See
 * docs/RESEARCH-W87-RESUME-PROTOCOL-V2.md for the full spec.
 *
 * WHY THIS EXISTS: /api/chat/continue (v1) RE-DELIVERS the whole message
 * from the start — fine for a short answer, catastrophic for long ones
 * (multi-MB replay on every hiccup, no cursor, blind reconnect loops). The
 * production web upgraded to protocol v2: the server SNAPSHOTS the running
 * message (indexed content blocks + head state) and the client RESUMES from
 * a cursor {run_id, seq, offset} — only the missing tail is delivered.
 * The mobile app, same as Windows before W87, only ever spoke v1 — the
 * mid-conversation rejoin lost every pre-attach part on long answers and
 * re-fetched multi-MB replays on every reconnect.
 *
 * [W95] The snapshot-window semantics are the FIXED shape (matching the
 * Windows v1.34.0 port): while a snapshot window is open, EVERY event is
 * buffered into the accumulator (im()) — including chat:resume_blocks,
 * the indexed content batches the server actually streams the previously
 * generated parts in; the Windows pre-W95 bug (dropped resume_blocks →
 * empty apply → gap → cursor wipe → "the parts before I opened the app
 * are missing") is prevented by construction here.
 *
 * PURE LOGIC MODULE — no transport, no storage, no React. The transport
 * (chat-api.ts) feeds parsed SSE events in; the chat screen applies
 * snapshots.
 */

import { uuidv4 } from './uuid';
import { AppState } from 'react-native';

// ─── Protocol constants (bundle: Jh/Xh/Zh/em) ────────────────────────────

/** Jh = 2 — the resume protocol version this client speaks. */
export const RESUME_PROTOCOL = 2;
/** Xh = 3e4 — abort the continue stream after 30 s with NO DATA (every chunk
 *  kicks the watchdog; a live heartbeat never trips it — silence does). */
export const RESUME_WATCHDOG_MS = 30_000;
/** Zh = 10 — max consecutive no-progress attempts before giving up. */
export const RESUME_MAX_ATTEMPTS = 10;
/** em — the server's "run hit its duration cap but is STILL RUNNING" reason:
 *  retry WITHOUT counting against the attempt budget. */
export const RESUME_REASON_MAX_DURATION = 'max_duration';

// ─── Cursor (bundle: tm) ──────────────────────────────────────────────────

/** The server-owned resume cursor. NEVER fabricated client-side: seeded from
 *  chat:resume snapshot_end metadata, advanced by numbered events only. */
export interface ResumeCursor {
  run_id: string;
  seq: number;
  offset: number;
}

/** tm(snapshotData): {run_id, seq: snapshot_seq||0, offset: trunc(Number)}. */
export function cursorFromSnapshot(data: {
  run_id?: unknown;
  snapshot_seq?: unknown;
  offset?: unknown;
}): ResumeCursor | null {
  if (!data || typeof data !== 'object') return null;
  const runId = data.run_id;
  if (typeof runId !== 'string' || !runId) return null;
  const n = Number(data.offset);
  const seq = Number(data.snapshot_seq);
  return {
    run_id: runId,
    seq: Number.isFinite(seq) ? seq : 0,
    offset: Number.isFinite(n) ? Math.trunc(n) : 0,
  };
}

/**
 * Advance the cursor from a numbered live event (bundle: `p&&typeof
 * se.seq=="number"&&se.seq>p.seq&&(p={...p,seq:se.seq})`). Only the ACTIVE
 * run's events advance it; only a NEWER valid seq replaces it (no regress,
 * no replay duplication).
 */
export function advanceCursor(
  cursor: ResumeCursor | null,
  ev: { run_id?: unknown; seq?: unknown },
): ResumeCursor | null {
  if (!cursor) return cursor;
  if (typeof ev.seq !== 'number' || !Number.isFinite(ev.seq)) return cursor;
  if (typeof ev.run_id === 'string' && ev.run_id && ev.run_id !== cursor.run_id) return cursor; // different run — do NOT adopt
  if (ev.seq <= cursor.seq) return cursor; // old/replayed — no regress
  return { ...cursor, seq: ev.seq };
}

// ─── Snapshot accumulation (bundle: om / im) ──────────────────────────────

/** A content block as the server snapshots it (chat:resume_blocks payload). */
export interface ResumeBlock {
  type?: string;
  content?: unknown;
  [k: string]: unknown;
}

/** om(): the accumulator for one snapshot window. */
export interface SnapshotAccumulator {
  header: { blocks_base?: unknown; [k: string]: unknown };
  /** Indexed by starting position — a Map preserves sparse ordering. */
  blocks: Map<number, ResumeBlock>;
  /** chat:completion with metadata.resume_snapshot (head state). */
  head: { content_blocks_base?: unknown; content_blocks?: ResumeBlock[]; phase?: unknown; usage?: unknown; sources?: unknown; files?: unknown; [k: string]: unknown } | null;
  /** subagent:record payloads. */
  agents: unknown[];
  /** Every other event, replayed in order after the apply. */
  others: unknown[];
}

/** om(header) */
export function createSnapshotAccumulator(header: unknown): SnapshotAccumulator {
  return {
    header: (header ?? {}) as SnapshotAccumulator['header'],
    blocks: new Map(),
    head: null,
    agents: [],
    others: [],
  };
}

/** im(acc, event) — route one SSE event while the snapshot window is open. */
export function feedSnapshotEvent(acc: SnapshotAccumulator, ev: { type?: unknown; data?: unknown }): void {
  const data = (ev.data ?? {}) as Record<string, unknown>;
  if (ev.type === 'chat:resume_blocks') {
    const start = Number(data.start) || 0;
    const blocks = (data.blocks ?? []) as ResumeBlock[];
    blocks.forEach((b, i) => acc.blocks.set(start + i, b));
  } else if (ev.type === 'chat:completion') {
    const meta = (data.metadata ?? {}) as { resume_snapshot?: unknown };
    if (meta.resume_snapshot) acc.head = data as SnapshotAccumulator['head'];
    else acc.others.push(ev);
  } else if (ev.type === 'subagent:record') {
    acc.agents.push(data);
  } else {
    acc.others.push(ev);
  }
}

// ─── Reconstruction (bundle: lm) ──────────────────────────────────────────

export interface ReconstructionResult {
  blocks: (ResumeBlock | undefined)[];
  /** Sparse indexes the snapshot did NOT fill — render-blocking gaps. */
  missing: number[];
}

/**
 * lm(localBlocks, acc, totalCount) — the EXACT production algorithm:
 * 1. keep the locally known prefix up to header.blocks_base;
 * 2. insert the snapshot's indexed blocks at their positions;
 * 3. content_blocks_base decides where the head's blocks start;
 * 4. splice the head's current content blocks in;
 * 5. truncate to the server's total block count;
 * 6. report any missing indexes.
 */
export function reconstructBlocks(
  localBlocks: ResumeBlock[],
  acc: SnapshotAccumulator,
  totalCount: number,
): ReconstructionResult {
  const base = Number(acc.header.blocks_base) || 0;
  const out: (ResumeBlock | undefined)[] = localBlocks.slice(0, base);
  for (const [idx, block] of acc.blocks) out[idx] = block;
  if (acc.head) {
    const d = Number(acc.head.content_blocks_base) || 0;
    if (out.length < d) out.length = d;
    const headBlocks = (acc.head.content_blocks ?? []) as ResumeBlock[];
    out.splice(d, Math.max(out.length - d, 0), ...headBlocks);
  }
  const total = Number(totalCount) || out.length;
  if (out.length > total) out.length = total;
  const missing: number[] = [];
  for (let i = 0; i < out.length; i++) if (out[i] === undefined) missing.push(i);
  return { blocks: out, missing };
}

// ─── Resume client identity (bundle: ci / di / mm) ─────────────────────────

function generateUuid(): string {
  // RN: no crypto.randomUUID — the app's own uuidv4 (lib/uuid.ts, the
  // crash-safe native implementation) is the canonical id source here.
  try {
    return uuidv4();
  } catch { /* unreachable defensive */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * mm() — the resume continuation identity. Web: sessionStorage (per tab).
 * RN mapping (the W87 Windows doc's native fallback is the primary path
 * here): an in-memory id — ONE id per app process, regenerated on restart,
 * NEVER persisted to disk, so it can never leak across accounts or
 * sessions. Stable across every retry in a process. (RN has no
 * sessionStorage; AsyncStorage would persist across restarts and break
 * the per-session identity contract.)
 */
let cachedClientId = '';
export function getResumeClientId(): string {
  if (!cachedClientId) cachedClientId = generateUuid();
  return cachedClientId;
}

// ─── Failure classification (bundle: nm / sm / am) ───────────────────────

export type ResumeDecision = 'stop' | 'fallback_v1' | 'restart' | 'reload';

/** am(code) — the production decision map for RESUME_* error codes. */
export function resumeErrorDecision(code: string): ResumeDecision {
  switch (code) {
    case 'RESUME_NOT_FOUND': return 'stop';
    case 'RESUME_UNAVAILABLE': return 'fallback_v1';
    case 'RESUME_RUN_REPLACED': return 'restart';
    default: return 'reload';
  }
}

/** sm(event) — extract a RESUME_* error code from a chat:completion event. */
export function extractResumeErrorCode(ev: { type?: unknown; data?: unknown }): string | null {
  if (ev?.type !== 'chat:completion') return null;
  const data = ev.data as { error?: { code?: unknown } } | undefined;
  const code = data?.error?.code;
  return typeof code === 'string' && code.startsWith('RESUME_') ? code : null;
}

/**
 * nm(event) — done-detection: data.done===true AND scope!=="subagent".
 * A subagent's done is NOT the message's done.
 */
export function isMessageDoneEvent(ev: { type?: unknown; data?: unknown }): boolean {
  if (ev?.type !== 'chat:completion') return false;
  const data = ev.data as { done?: unknown; scope?: unknown } | undefined;
  return data?.done === true && data?.scope !== 'subagent';
}

// ─── Backoff + wait (bundle: rm / hm) ─────────────────────────────────────

/**
 * rm(attempt) — exponential backoff from ~1 s, cap 30 s, with the
 * production jitter band ×(0.7 … 1.3):
 *   round(min(1000 * 2^max(0,attempt), 30000) * (0.7 + rand*0.6))
 */
export function resumeBackoffMs(attempt: number, rand: () => number = Math.random): number {
  const s = Math.min(1000 * 2 ** Math.max(0, attempt), 30_000);
  return Math.round(s * (0.7 + rand() * 0.6));
}

/**
 * hm(ms, signal) — wait for the retry delay, resolving EARLY on:
 * window online, document visible, or false on abort. (On the desktop app
 * 'online' + visibility are the real-world interrupt-recovery triggers.)
 */
export function waitResumeBackoff(
  ms: number,
  signal?: AbortSignal | null,
): Promise<boolean> {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve(false);
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        // RN ≥ 0.65: addEventListener returns a subscription; older RN
        // exposes removeListener. Belt covers both; neither throws if absent.
        subscription?.remove?.();
        (AppState as unknown as { removeListener?: (e: string, f: unknown) => void })
          .removeListener?.('change', onForeground);
      } catch { /* already removed */ }
      signal?.removeEventListener?.('abort', onAbort);
      resolve(ok);
    };
    // Web: window-online + visibilitychange-visible end the backoff early.
    // RN: the single equivalent signal is AppState 'active' (the app came
    // to the foreground — NetInfo connectivity churns multiple events and
    // needs a native module import; the app-level foreground transition is
    // the reliable "the user is back, try now" trigger the web uses).
    const onForeground = (state: unknown) => { if (state === 'active') finish(true); };
    const onAbort = () => finish(false);
    timer = setTimeout(() => finish(true), ms);
    let subscription: { remove?: () => void } | null = null;
    try {
      subscription = AppState.addEventListener('change', onForeground);
    } catch { /* older RN: the plain timer still resolves */ }
    signal?.addEventListener?.('abort', onAbort);
  });
}

// ─── Network-error detection (bundle: T) ─────────────────────────────────

/** T(err) — the production heuristic for "the transport died" (no HTTP
 *  status): TypeError/network message patterns. */
export function isNetworkTransportError(err: unknown): boolean {
  return /TypeError|Failed to fetch|NetworkError|Load failed|network/i.test(String(err ?? ''));
}

// ─── Loop outcome (the outer continueUnFinishedChat contract) ──────────────

export type ResumeStepResult =
  | { kind: 'done'; have: ResumeCursor | null }
  | { kind: 'cancelled'; have: ResumeCursor | null }
  | { kind: 'v1_ended'; have: ResumeCursor | null }
  | { kind: 'retry'; reason?: string; sawSnapshot: boolean; have: ResumeCursor | null }
  | { kind: 'error'; action: ResumeDecision; have: ResumeCursor | null };
