/**
 * useWorkspace.ts — workbench data hook: resolves the R8 workspace for the workbench,
 * boots it when needed (up SSE + limit modal), and loads the file tree.
 *
 * Resolution order (no invented APIs — R3 + R8 only):
 *   1. Route params (?chatId=…&workspace_id=…) — deep links / future callers
 *   2. workspace-store.manualChatId            — in-app handoff
 *   3. Discovery: GET /api/v1/chats/ (R3) → most recent chats → first whose
 *      `meta.flags` contains "web_dev" (R8 scene flag, FEATURES.md §2)
 * Candidate → POST /workspaces/status (R8 §3.1): ok → active; else POST
 * /workspaces/up (R8 §2 SSE, vy retry loop; 429 → release modal) → status → active.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchChats, fetchChat } from '../../lib/chat-api';
import type { Chat, MessageFile } from '../../lib/types';
import {
  fetchFileTree,
  getWorkspaceStatus,
  parseRoutes,
  upWorkspace,
  WorkspaceLimitError,
} from './workspace-api';
import { showWorkspaceLimitModal } from './limit-modal';
import { setActiveWorkspace, type ActiveWorkspace } from './workspace-store';

export type WorkspaceResolution =
  | { phase: 'idle' }
  | { phase: 'resolving' }
  | { phase: 'booting'; ws: ActiveWorkspace }
  | { phase: 'active'; ws: ActiveWorkspace }
  | { phase: 'no-workspace' }
  | { phase: 'error'; message: string };

interface WorkspaceState {
  resolution: WorkspaceResolution;
  chatId: string | null;
  workspaceId?: string;
  flags: string[];
  title: string | null;
  /** ls-tree paths (R8 §4.1). */
  paths: string[];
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
  bindChatId: (chatId: string | null) => void;
}

async function loadChat(chatId: string): Promise<{ chat: Chat; flags: string[] }> {
  const chat = await fetchChat(chatId);
  const flags = Array.isArray(chat.meta?.flags) ? chat.meta.flags : [];
  return { chat, flags };
}

export function useWorkspace(paramsChatId?: string, paramsWorkspaceId?: string): WorkspaceState {
  const [resolution, setResolution] = useState<WorkspaceResolution>({ phase: 'idle' });
  const [chatId, setChatId] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | undefined>(undefined);
  const [flags, setFlags] = useState<string[]>([]);
  const [title, setTitle] = useState<string | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [statusOk, setStatusOk] = useState(false);
  const [artifacts, setArtifacts] = useState<MessageFile[]>([]);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [limitPrompting, setLimitPrompting] = useState(false);
  const [tick, setTick] = useState(0);
  const boundRef = useRef<string | null>(null);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const bindChatId = useCallback((id: string | null) => {
    boundRef.current = id;
    refresh();
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;

    const resolve = async (): Promise<void> => {
      setResolution({ phase: 'resolving' });
      setPaths([]);
      setTreeError(null);
      setStatusOk(false);

      // ── 1/2: explicit chatId (params > in-app handoff) ──
      const explicit = paramsChatId || boundRef.current;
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
        // ── 3: discovery via R3 chat list ──
        try {
          const summaries = await fetchChats(1);
          const candidates = summaries.slice(0, 5);
          for (const summary of candidates) {
            try {
              const loaded = await loadChat(summary.id);
              if (loaded.flags.includes('web_dev')) {
                candidate = loaded;
                break;
              }
            } catch {
              continue; // skip unloadable chats
            }
            if (cancelled) return;
          }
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

      const ws: ActiveWorkspace = {
        chatId: candidate.chat.id,
        workspaceId: paramsWorkspaceId || candidate.chat.meta?.workspace_id || undefined,
        title: candidate.chat.title,
        flags: candidate.flags.length ? candidate.flags : ['web_dev'],
      };
      setChatId(ws.chatId);
      setWorkspaceId(ws.workspaceId);
      setFlags(ws.flags);
      setTitle(ws.title ?? null);
      setArtifacts(Array.isArray(candidate.chat.chat?.files) ? candidate.chat.chat.files : []);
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
              onMessage: () => undefined, // lifecycle lines stream into TerminalPane
              onWorkspaceLimit: async () => {
                setLimitPrompting(true);
                try {
                  return await showWorkspaceLimitModal('user_limit_reached');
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

  // ── File tree: R8 §4.1 ls-tree (once active) ──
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
    return () => {
      cancelled = true;
    };
  }, [resolution.phase, chatId, workspaceId, tick]);

  const routes = parseRoutes(paths);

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
    treeLoading,
    treeError,
    limitPrompting,
    refresh,
    bindChatId,
  };
}
