/**
 * useWorkspace.ts — workbench data hook: resolves the R8 workspace tied to the CURRENT
 * chat, boots it when needed (up SSE + limit modal), and loads its real files/folders.
 *
 * Resolution order (no invented APIs — R3 + R8 only; see reviews/research-terminal-data.md):
 *   1. Route params (?chatId=…&workspace_id=…) — the chat screen ALWAYS passes the
 *      chatId (auto-init, user directive: no manual input, users don't know chat ids),
 *      so the workspace boots for exactly the chat the user came from
 *   2. workspace-store.manualChatId            — in-app handoff fallback (deep links)
 *   3. Discovery: GET /api/v1/chats/?page=1 (R3 §1.1 L1) — the agent list first
 *      (`type=agent`), then the default list; first chat whose `meta.flags` hits the R8
 *      §1.2 workspace scene set (WORKSPACE_SCENES; web_dev preferred) wins.
 * Candidate → POST /workspaces/status (R8 §3.1): ok → active; else POST /workspaces/up
 * (R8 §2 SSE, vy retry loop; 429 → release modal) → status → active.
 *
 * Once active: POST /workspaces/files/ls-tree (R8 §4.1) → real file tree (folders/files
 * built client-side by FileTree) + GET /storage/pfs/chats/{id}/files (R6 §1 #7,
 * best-effort) merged into the artifact list. The web query is staleTime 1s
 * (workspace:file_list) — RN refreshes via refreshTree() on screen focus + the
 * refresh button.
 *
 * READY GATE (wave-49 parity): before any R3/R8 call, the hook checks the
 * first-answer-seen signal from workspace-store (markFirstAnswerSeen, fired
 * by the chat screen on the first streamed response byte). A chat that has
 * not produced its first answer byte gets NO workspace traffic — not even
 * fetchChat — so a sandbox can never be booted (quota burned) for an agent
 * turn that never materialized. See the gate block below for the no-signal
 * no-op rule.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchChats, fetchChat } from '../../lib/chat-api';
import type { Chat, MessageFile } from '../../lib/types';
import {
  fetchChatPfsFiles,
  fetchFileTree,
  getWorkspaceStatus,
  parseRoutes,
  upWorkspace,
  WORKSPACE_SCENES,
  WorkspaceLimitError,
  type PfsFile,
} from './workspace-api';
import { showWorkspaceLimitModal } from './limit-modal';
import {
  getFirstAnswerSignal,
  getManualChatId,
  setActiveWorkspace,
  setManualChatId,
  subscribeFirstAnswer,
  type ActiveWorkspace,
} from './workspace-store';

export type WorkspaceResolution =
  | { phase: 'idle' }
  | { phase: 'resolving' }
  | { phase: 'booting'; ws: ActiveWorkspace }
  | { phase: 'active'; ws: ActiveWorkspace }
  | { phase: 'no-workspace' }
  | { phase: 'error'; message: string };

async function loadChat(chatId: string): Promise<{ chat: Chat; flags: string[] }> {
  const chat = await fetchChat(chatId);
  const flags = Array.isArray(chat.meta?.flags) ? chat.meta.flags : [];
  return { chat, flags };
}

/** A chat "has started" when it carries at least one message row — the user
 *  sent the first turn. An agent chat's sandbox workspace is created by the
 *  SEND-side workspace-up gate (runStream), so a chat with zero messages
 *  has NO workspace to view — the workbench must never try to access (let
 *  alone BOOT) one for it (user report 2026-09-27: "if chat is yet to start,
 *  then there should be no workspace"). */
function chatHasStarted(chat: Chat): boolean {
  const cd = chat.chat;
  return (
    (Array.isArray(cd?.messages) ? cd.messages.length : 0) > 0 ||
    Object.keys(cd?.history?.messages ?? {}).length > 0
  );
}

/**
 * R3 §1.1 L1 discovery — agent chats live under `type=general_agent`, default
 * chats under `type=default`. Workspace scenes are agent scenes (R8 §1.2), so the
 * agent list is queried first. Falls back to the default list (a web_dev chat
 * can be re-opened as default type in edge cases).
 *
 * LIVE-BUNDLE CORRECTION (worklog Task 24, ported 2026-09-27): the web's agent
 * sidebar query is `type=general_agent` — the doc's `type=agent` value returns
 * [] on the live API, so discovery must use the live param or the agent list is
 * always empty here and discovery falls through to default chats. Only STARTED
 * chats are candidates: a chat with zero messages has no workspace yet.
 */
async function discoverWorkspaceChat(): Promise<{ chat: Chat; flags: string[] } | null> {
  for (const listType of ['general_agent', 'default'] as const) {
    let summaries;
    try {
      summaries = await fetchChats(1, listType);
    } catch {
      continue; // list unavailable → try the next list type
    }
    const candidates = summaries.slice(0, 5);
    for (const summary of candidates) {
      try {
        const loaded = await loadChat(summary.id);
        // Not-yet-started chats have no workspace — skip (never boot one).
        if (!chatHasStarted(loaded.chat)) continue;
        // R8 §1.2: workspace scenes; web_dev preferred → check it first
        if (loaded.flags.includes('web_dev')) return loaded;
        if (loaded.flags.some((f) => WORKSPACE_SCENES.includes(f))) return loaded;
      } catch {
        continue; // skip unloadable chats
      }
    }
  }
  return null;
}

export function useWorkspace(paramsChatId?: string, paramsWorkspaceId?: string): WorkspaceState {
  const [resolution, setResolution] = useState<WorkspaceResolution>({ phase: 'idle' });
  const [chatId, setChatId] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(undefined);
  const [flags, setFlags] = useState<string[]>([]);
  const [title, setTitle] = useState<string | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [pfsFiles, setPfsFiles] = useState<PfsFile[]>([]);
  const [statusOk, setStatusOk] = useState(false);
  const [artifacts, setArtifacts] = useState<MessageFile[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [limitPrompting, setLimitPrompting] = useState(false);
  const [tick, setTick] = useState(0);
  const [treeTick, setTreeTick] = useState(0);
  const boundRef = useRef<string | null>(null);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  /** Silent tree-only refetch (web staleTime-1s parity) — no resolution rerun. */
  const refreshTree = useCallback(() => setTreeTick((t) => t + 1), []);
  const bindChatId = useCallback((id: string | null) => {
    boundRef.current = id;
    // Keep the store in sync — later remounts (tab switches, viewer/preview deep links)
    // resolve the same workspace without re-passing params.
    setManualChatId(id);
    refresh();
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;

    // ── READY GATE (wave-49 parity; user report: "load the workspace after
    // there is at least a character of response from the AI") ──
    // Until the AI has streamed its first byte for the target chat, issue NO
    // R3/R8 call — not even the initial fetchChat. Windows computes this as a
    // host-side `ready = firstAnswerChatId === chatId` prop (WorkbenchPanel);
    // the mobile call site (files.tsx) can't, so the hook consumes the
    // workspace-store signal directly (markFirstAnswerSeen, flipped by the
    // chat screen on the first answer byte — the pinned I19→I1 contract).
    //
    // NO-OP RULE (deliberate divergence): the gate only acts on POSITIVE
    // knowledge — it blocks when a signal exists and points at a DIFFERENT
    // chat. When no signal exists at all (fresh boot, or nothing streamed
    // this app session) it steps aside: a missing signal is "unknown", not
    // "never answered", and blocking on it would wedge every history-chat
    // workbench visit after an app restart. The started gate below + the
    // chat screen's chatHasAnswered button gate keep covering that case.
    const explicit = paramsChatId || getManualChatId() || boundRef.current;
    const signal = getFirstAnswerSignal();
    if (explicit && signal && signal.seen && signal.chatId !== explicit) {
      setResolution({ phase: 'idle' });
      setChatId(null);
      setWorkspaceId(undefined);
      setTitle(null);
      setFlags([]);
      setArtifacts([]);
      setPaths([]);
      setPfsFiles([]);
      setStatusOk(false);
      return;
    }

    const resolve = async (): Promise<void> => {
      setResolution({ phase: 'resolving' });
      setPaths([]);
      setPfsFiles([]);
      setTreeError(null);
      setStatusOk(false);

      // ── 1/2: explicit chatId (params > in-app store handoff > manual bind) ──
      let candidate: { chat: Chat; flags: string[] } | null = null;

      if (explicit) {
        try {
          candidate = await loadChat(explicit);
        } catch (err) {
          if (!cancelled) {
            setResolution({
              phase: 'error',
              message: err instanceof Error ? err.message : 'Could not load that chat.',
            });
          }
          return;
        }
      } else {
        // ── 3: discovery via R3 chat lists (agent first, then default) ──
        try {
          candidate = await discoverWorkspaceChat();
        } catch (err) {
          if (!cancelled) {
            setResolution({
              phase: 'error',
              message: err instanceof Error ? err.message : 'Could not reach z.ai.',
            });
          }
          return;
        }
      }

      if (cancelled) return;
      if (!candidate) {
        setResolution({ phase: 'no-workspace' });
        return;
      }

      // ── STARTED GATE (2026-09-27, user report: "if chat is yet to start,
      // then there should be no workspace") ──
      // The agent sandbox workspace is created by the SEND-side workspace-up
      // gate (runStream). A chat with zero message rows has never run a
      // turn: no workspace exists. Show the empty state — do NOT
      // status-check, and above all do NOT POST /workspaces/up (booting a
      // sandbox for a chat that never started burns the user's workspace
      // quota for nothing).
      if (!chatHasStarted(candidate.chat)) {
        setChatId(null);
        setWorkspaceId(undefined);
        setTitle(null);
        setFlags([]);
        setArtifacts([]);
        setResolution({ phase: 'no-workspace' });
        return;
      }

      const ws: ActiveWorkspace = {
        chatId: candidate.chat.id,
        // Web parity (bundle T0e/QC): ls-tree + content send `workspace_id:
        // chat.meta.bot_id` — intern-mode bot id. Falls back to the R3 §2.4
        // meta.workspace_id rule (only when it differs from chat.id).
        workspaceId:
          paramsWorkspaceId ||
          (typeof candidate.chat.meta?.bot_id === 'string' && candidate.chat.meta.bot_id
            ? candidate.chat.meta.bot_id
            : candidate.chat.meta?.workspace_id && candidate.chat.meta.workspace_id !== candidate.chat.id
              ? candidate.chat.meta.workspace_id
              : undefined),
        title: candidate.chat.title,
        flags: candidate.flags.length ? candidate.flags : ['web_dev'],
      };
      setChatId(ws.chatId);
      setWorkspaceId(ws.workspaceId);
      setFlags(ws.flags);
      setTitle(ws.title ?? null);
      setArtifacts(Array.isArray(candidate.chat.chat?.files) ? candidate.chat.chat.files : []);
      setManualChatId(ws.chatId); // store handoff for viewer/preview deep links
      setActiveWorkspace(ws);
      setResolution({ phase: 'booting', ws });

      // ── R8 §3.1 status poll ──
      let up = false;
      try {
        up = await getWorkspaceStatus(ws.chatId, ws.workspaceId);
      } catch {
        up = false;
      }
      if (cancelled) return;

      if (!up) {
        // ── R8 §2 up SSE + vy retry (429 → release modal → retry ≤30) ──
        try {
          setLimitPrompting(false);
          await upWorkspace(
            ws.chatId,
            ws.flags,
            {
              onMessage: () => undefined, // lifecycle lines (no terminal pane on mobile)
              onWorkspaceLimit: async () => {
                setLimitPrompting(true);
                try {
                  // 429 = sandbox CONCURRENCY limit → the release dashboard
                  // (not the hourly-quota popup — that's error_type
                  // user_limit_reached/rate_limit_short on error events).
                  return await showWorkspaceLimitModal('concurrency');
                } finally {
                  setLimitPrompting(false);
                }
              },
              onError: () => undefined,
            },
            ws.workspaceId,
          );
          up = await getWorkspaceStatus(ws.chatId, ws.workspaceId);
        } catch (err) {
          if (!cancelled) {
            if (err instanceof WorkspaceLimitError) {
              setResolution({ phase: 'error', message: 'Workspace quota exhausted.' });
            } else {
              setResolution({
                phase: 'error',
                message: err instanceof Error ? err.message : 'Workspace failed to start.',
              });
            }
            return;
          }
        }
      }
      if (cancelled) return;
      setStatusOk(up);
      setResolution({ phase: 'active', ws });
    };

    void resolve();
    return () => {
      cancelled = true;
    };
  }, [paramsChatId, paramsWorkspaceId, tick]);

  // ── READY GATE wake-up ──
  // workspace-store is a plain (non-reactive) module singleton, so the gate
  // above cannot re-evaluate on its own. When the first-answer signal flips
  // to the chat this hook is resolving for (the answer just started
  // streaming), re-run the resolution — the RN stand-in for Windows' reactive
  // `ready` prop riding the effect deps. Flips for OTHER chats are ignored
  // (they don't un-gate this target), and the store's per-chat idempotency
  // guard keeps repeat marks from re-resolving an already-active workspace.
  useEffect(() => {
    return subscribeFirstAnswer(() => {
      const target = paramsChatId || getManualChatId() || boundRef.current;
      const signal = getFirstAnswerSignal();
      if (target && signal && signal.seen && signal.chatId === target) refresh();
    });
  }, [paramsChatId, refresh]);

  // ── File tree: R8 §4.1 ls-tree (once active) + R6 §1 #7 PFS attachments ──
  useEffect(() => {
    if (resolution.phase !== 'active' || !chatId) return;
    let cancelled = false;
    setTreeLoading(true);
    fetchFileTree(chatId, workspaceId)
      .then((list) => {
        if (!cancelled) {
          setPaths(list);
          setTreeError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setTreeError(err instanceof Error ? err.message : 'Could not load files.');
      })
      .finally(() => {
        if (!cancelled) setTreeLoading(false);
      });
    // PFS list is best-effort supplementation (R6 §6.1 auth caveat) — own quiet cycle.
    fetchChatPfsFiles(chatId).then((files) => {
      if (!cancelled) setPfsFiles(files);
    });
    return () => {
      cancelled = true;
    };
  }, [resolution.phase, chatId, workspaceId, tick, treeTick]);

  const routes = useMemo(() => parseRoutes(paths), [paths]);

  return {
    resolution,
    chatId,
    workspaceId,
    flags,
    title,
    paths,
    routes,
    statusOk,
    artifacts,
    pfsFiles,
    treeLoading,
    treeError,
    limitPrompting,
    refresh,
    refreshTree,
    bindChatId,
  };
}

interface WorkspaceState {
  resolution: WorkspaceResolution;
  chatId: string | null;
  workspaceId?: string;
  flags: string[];
  title: string | null;
  /** ls-tree paths (R8 §4.1) — the REAL files/folders of the active workspace. */
  paths: string[];
  /** Chat-scoped PFS files (R6 §1 #7, best-effort). */
  pfsFiles: PfsFile[];
  /** App-Router routes via Ene() (R8 §4.7). */
  routes: string[];
  statusOk: boolean;
  /** Chat artifacts — chat.files (R6 via R3) — rendered by AgentOutput. */
  artifacts: MessageFile[];
  treeLoading: boolean;
  treeError: string | null;
  /** True while the limit modal chain is open. */
  limitPrompting: boolean;
  refresh: () => void;
  /** Tree-only silent refetch (screen-focus parity with the web's 1s staleTime). */
  refreshTree: () => void;
  bindChatId: (chatId: string | null) => void;
}
