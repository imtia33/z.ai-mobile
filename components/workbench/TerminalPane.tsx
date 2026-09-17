/**
 * TerminalPane.tsx — mobile stand-in for Amplify `workbench/terminal/*` (Logs tab).
 *
 * Amplify ships an interactive xterm over WebContainer's `/bin/jsh` spawn — porting the
 * runtime is a hard NO-GO (review-3d: WKWebView cannot satisfy WebContainer's
 * cross-origin isolation; z.ai is server-authoritative anyway). The documented z.ai
 * equivalent (R8 §5.5) is a NON-INTERACTIVE terminal surface:
 *
 *   · Lifecycle entries — LIVE: POST /api/v1/web-dev/workspaces/up SSE (R8 §2) —
 *     connected by this pane while the workspace is still initializing.
 *   · Command entries — R8 §6.1: `Bash` tool_calls stream through
 *     POST /api/v2/chat/completions and the z.ai web client emits
 *     WORKSPACE_TERMINAL_UPDATE {messageId, id, input, output, done, active, desc}.
 *     The completion stream is owned by app/(chat)/index.tsx (outside this task's file
 *     grant), so this pane reads the PERSISTED chat record (R3 GET /api/v1/chats/{id})
 *     and extracts Bash/code-execution traces defensively.
 *
 * TODO(completions-relay): once chat-api's streamChatCompletion exposes tool_call events,
 * forward them here as TerminalEntry{input=command, output, done} — that is the live
 * WORKSPACE_TERMINAL_UPDATE relay and the last 5% of this surface.
 *
 * Styling = exact port of Amplify terminal/theme.ts dark theme (xterm ITheme → RN).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type { Chat, Message } from '../../lib/types';
import { fetchChat } from '../../lib/chat-api';
import { upWorkspace, type WorkspaceUpEvent } from './workspace-api';
import { EmptyState, LoadingState } from './WorkspaceStates';

// ── Exact Amplify terminal/theme.ts (dark) ─────────────────────────────────
const T = {
  background: '#1e1e21',
  foreground: '#eff0eb',
  red: '#ff5c57',
  green: '#5af78e',
  yellow: '#f3f99d',
  blue: '#57c7ff',
  cyan: '#9aedfe',
  brightBlack: '#686868',
  white: '#f1f1f0',
};

interface TerminalEntry {
  id: string;
  kind: 'lifecycle' | 'bash';
  input: string;
  output?: string;
  done: boolean;
  desc?: string;
}

/**
 * Defensively extract Bash/code-execution traces from a persisted message.
 * `content_blocks` and `code_executions` shapes are only partially documented
 * (R2/R5) — every access is guarded; unknown shapes are skipped, never trusted.
 */
function extractToolEntries(message: Message): TerminalEntry[] {
  const out: TerminalEntry[] = [];

  // R5/R8: Bash tool_call blocks persisted as content_blocks entries
  const blocks = Array.isArray(message.content_blocks) ? message.content_blocks : [];
  blocks.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const block = raw as Record<string, unknown>;
    const name = typeof block.tool_name === 'string' ? block.tool_name : undefined;
    const command = typeof block.command === 'string' ? block.command : undefined;
    if (name && name !== 'Bash') return; // Write/Edit/MultiEdit → diff cards, not terminal
    if (typeof block.input === 'string' && block.input) {
      out.push({
        id: `${message.id}-cb-${i}`,
        kind: 'bash',
        input: command || String(block.input),
        output: typeof block.output === 'string' ? block.output : undefined,
        done: block.done !== false,
      });
    } else if (command) {
      out.push({ id: `${message.id}-cb-${i}`, kind: 'bash', input: command, done: true });
    }
  });

  // R2: code_executions (analysis scene) — render as read-only output cards
  const execs = Array.isArray(message.code_executions) ? message.code_executions : [];
  execs.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const src = raw as Record<string, unknown>;
    const title = typeof src.title === 'string' ? src.title : `execution ${i + 1}`;
    const text = typeof src.text === 'string' ? src.text : '';
    out.push({ id: `${message.id}-exec-${i}`, kind: 'bash', input: title, output: text, done: true });
  });

  return out;
}

interface TerminalPaneProps {
  chatId: string;
  workspaceId?: string;
  flags: string[];
  /** True when POST /workspaces/status already said the sandbox is up — skip the SSE. */
  statusOk: boolean;
}

export function TerminalPane({ chatId, workspaceId, flags, statusOk }: TerminalPaneProps) {
  const [entries, setEntries] = useState<TerminalEntry[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runDraft, setRunDraft] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  const push = useCallback((entry: TerminalEntry) => {
    setEntries((prev) => [...prev, entry]);
  }, []);

  // ── R3: persisted Bash traces ────────────────────────────────────────────
  useEffect(() => {
    if (!chatId) return;
    let cancelled = false;
    fetchChat(chatId)
      .then((chat: Chat) => {
        if (cancelled) return;
        const traces = chat.chat.messages.flatMap((m) => extractToolEntries(m));
        setEntries((prev) => [...traces, ...prev.filter((e) => e.kind === 'lifecycle')]);
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not load the chat record (logs from tool calls unavailable).');
      });
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  // ── R8 §2: LIVE lifecycle SSE (only while the sandbox is still coming up) ──
  useEffect(() => {
    if (!chatId || statusOk) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const cancelledRef = { current: false };
    setConnecting(true);

    push({ id: 'lifecycle-start', kind: 'lifecycle', input: 'POST /web-dev/workspaces/up — stream open', done: false });

    void upWorkspace(
      chatId,
      flags.length ? flags : ['web_dev'],
      {
        onMessage: (evt: WorkspaceUpEvent) => {
          if (evt.status === 'initializing') {
            push({ id: `init-${Date.now()}`, kind: 'lifecycle', input: 'Scaffolding setup / preparing development environment…', done: false });
          } else if (evt.status === 'existing' || evt.status === 'success') {
            push({ id: `ready-${Date.now()}`, kind: 'lifecycle', input: 'Environment preparation ✓', done: true });
          } else if (evt.status === 'error') {
            push({
              id: `err-${Date.now()}`,
              kind: 'lifecycle',
              input: `error: ${evt.error_type ?? evt.message ?? 'unknown'}`,
              done: true,
            });
          }
        },
        onWorkspaceLimit: async () => {
          push({ id: `limit-${Date.now()}`, kind: 'lifecycle', input: '429 — waiting for a sandbox slot…', done: false });
          return false; // limit modal is driven by the workbench shell; don't double-prompt
        },
        onError: (err) => {
          push({ id: `fatal-${Date.now()}`, kind: 'lifecycle', input: `stream error: ${err.message}`, done: true });
        },
      },
      workspaceId,
      controller.signal,
    )
      .catch(() => undefined)
      .finally(() => {
        if (!cancelledRef.current) setConnecting(false);
      });

    return () => {
      cancelledRef.current = true;
      controller.abort(); // WORKSPACE_TERMINAL_HIDE analog — clear live sessions
      abortRef.current = null;
    };
  }, [chatId, statusOk, flags, workspaceId, push]);

  // WORKSPACE_TERMINAL_HIDE (R8 §5.5) — clear all sessions
  const handleClear = useCallback(() => setEntries([]), []);

  /**
   * "Run command" affordance (review-3d §4): there is no interactive terminal —
   * commands go through the agent. Draft opens the chat composer with the command.
   */
  const handleRunDraft = useCallback(() => {
    const cmd = runDraft.trim();
    if (!cmd) return;
    push({
      id: `draft-${Date.now()}`,
      kind: 'bash',
      input: cmd,
      output: 'not executed — send this command in the agent chat (server-side execution only)',
      done: true,
    });
    setRunDraft('');
  }, [runDraft, push]);

  const empty = useMemo(
    () => entries.length === 0 && !connecting && !loadError,
    [entries.length, connecting, loadError],
  );

  if (!chatId) {
    return <EmptyState icon="console-line" title="No workspace logs" hint="Logs appear when a Full-Stack agent chat is active." />;
  }

  return (
    <View style={styles.container}>
      {/* Pane header — Amplify TerminalTabs (session title + clear) */}
      <View style={styles.paneHeader}>
        <Icon name="terminal-window" size={15} color={T.cyan} />
        <Text style={styles.paneTitle} numberOfLines={1}>
          {connecting ? 'workspace lifecycle — live' : 'workspace logs'}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Clear logs" onPress={handleClear} hitSlop={8} style={styles.clearBtn}>
          <Icon name="trash-can-outline" size={17} color={T.brightBlack} />
        </Pressable>
      </View>

      {empty ? (
        <EmptyState icon="console" title="No logs yet" hint="Agent Bash commands and workspace lifecycle events will stream here." />
      ) : loadError && entries.length === 0 ? (
        <LoadingState label={loadError} />
      ) : (
        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={styles.scrollInner}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
        >
          {entries.map((entry) => (
            <View key={entry.id}>
              {entry.kind === 'lifecycle' ? (
                <Text style={[styles.line, { color: T.cyan }]}>[workspace] {entry.input}</Text>
              ) : (
                <Text style={styles.line}>
                  <Text style={{ color: T.green }}>{'$ '}</Text>
                  <Text style={{ color: T.foreground }}>{entry.input}</Text>
                </Text>
              )}
              {entry.desc ? <Text style={[styles.line, { color: T.brightBlack }]}>{entry.desc}</Text> : null}
              {entry.output
                ? entry.output.split('\n').map((l, i) => (
                    <Text key={i} style={[styles.line, { color: T.foreground }]}>
                      {l}
                    </Text>
                  ))
                : null}
              {entry.kind === 'bash' && !entry.done ? (
                <Text style={[styles.line, { color: T.yellow }]}>{'…running'}</Text>
              ) : null}
            </View>
          ))}
        </ScrollView>
      )}

      {/* Run command affordance — chat-mediated execution (no interactive shell) */}
      <View style={styles.composer}>
        <Text style={styles.prompt}>{'$'}</Text>
        <TextInput
          value={runDraft}
          onChangeText={setRunDraft}
          onSubmitEditing={handleRunDraft}
          placeholder="type a command → send via agent chat"
          placeholderTextColor={T.brightBlack}
          style={styles.composerInput}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
        />
        <Pressable accessibilityRole="button" accessibilityLabel="Stage command" onPress={handleRunDraft} style={styles.sendBtn} hitSlop={6}>
          <Icon name="chevron-right" size={18} color={T.green} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: T.background }, // exact xterm bg
  paneHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#2a2a2e',
  },
  paneTitle: { flex: 1, color: T.foreground, fontSize: 12, fontFamily: 'monospace' },
  clearBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  scrollInner: { padding: 12, paddingBottom: 24 },
  line: { color: T.foreground, fontSize: 12, lineHeight: 18, fontFamily: 'monospace' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2a2a2e',
  },
  prompt: { color: T.green, fontSize: 12, fontFamily: 'monospace' },
  composerInput: { flex: 1, color: T.foreground, fontSize: 12, fontFamily: 'monospace', paddingVertical: 10 },
  sendBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
