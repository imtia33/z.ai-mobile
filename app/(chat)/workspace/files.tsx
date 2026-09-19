/**
 * WorkbenchScreen (route: `/(chat)/workspace/files`) — the Amplify Workbench port.
 *
 * Amplify anatomy (Workbench.client.tsx + Header Slider), mobile-adapted:
 *   · ONE header row — back | Code|Preview WorkbenchSlider | refresh. The old
 *     title/subtitle text and the second (MobileWorkbenchTabBar) bar are gone
 *     per user directive; the terminal is not ported (no z.ai terminal API).
 *   · showVeil: "Initializing project…" veil while booting && no files (exact intent)
 *   · "Loading workspace…" center state while !hasFiles
 *   · Code tab  = FileTree (ls-tree) + Agent output artifact cards
 *   · Preview   = PreviewPane (PreviewHeader anatomy + R8 preview/deploymentUrl WebView)
 * Data source (PORT CHARTER): R8 server-side workspace via components/workbench/*.
 * No WebContainers, no local FS execution.
 *
 * Route compatibility: this screen keeps the `files` route name — index.tsx still
 * redirects '/(chat)/workspace' → '/(chat)/workspace/files'.
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';
import { WorkbenchSlider } from '@/components/workbench/WorkbenchSlider';
import type { WorkbenchView } from '@/components/workbench/workspace-store';
import { FileTree } from '@/components/workbench/FileTree';
import { PreviewPane } from '@/components/workbench/PreviewPane';
import { AgentOutput } from '@/components/workbench/AgentOutput';
import { EmptyState, ErrorState, LoadingState, Veil } from '@/components/workbench/WorkspaceStates';
import { useWorkspace } from '@/components/workbench/useWorkspace';
import type { MessageFile } from '@/lib/types';

/** Slider options — Amplify Header sliderOptions minus the Render tab (user: don't add it). */
const VIEW_OPTIONS = [
  { value: 'code', label: 'Code', icon: 'code-tags' }, // Amplify i-ph:code
  { value: 'preview', label: 'Preview', icon: 'eye-outline' }, // Amplify i-ph:eye
] as const;

export default function WorkbenchScreen() {
  const router = useRouter();
  // Optional route params (?chatId=…&workspace_id=…). The chat screen pushes
  // '/(chat)/workspace' without params today (index.tsx owner wires that), so the hook
  // falls back: workspace-store.manualChatId → R3 discovery (agent list, then default).
  const params = useLocalSearchParams<{ chatId?: string; workspace_id?: string }>();
  const ws = useWorkspace(
    typeof params.chatId === 'string' ? params.chatId : undefined,
    typeof params.workspace_id === 'string' ? params.workspace_id : undefined,
  );
  const [view, setView] = useState<WorkbenchView>('code');
  const [currentRoute, setCurrentRoute] = useState('/');
  const [selectedFile, setSelectedFile] = useState<string | undefined>(undefined);
  const [manualId, setManualId] = useState('');
  const { refreshTree } = ws;

  // Web parity (workspace:file_list staleTime 1s): refetch the tree whenever
  // the workbench regains focus (skip the initial mount — the hook already
  // loads it), so agent writes that happened elsewhere show up on return.
  const mountedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (mountedRef.current) refreshTree();
      else mountedRef.current = true;
    }, [refreshTree]),
  );

  // Chat-scoped PFS files (R6 §1 #7) rendered in the same artifact surface as
  // chat.files — best-effort, deduped by id against the R3 record's own artifacts.
  // url = R6 §2b canonical display URL `${kr}/files/{id}` → AgentOutput opens it
  // externally (the /files/{id}/content fetch is cookie-auth, R6 §1 #3, not usable in RN).
  const artifactFiles = useMemo<MessageFile[]>(() => {
    const seen = new Set(artifactsIds(ws.artifacts));
    const mapped = ws.pfsFiles
      .filter((f) => !seen.has(f.id))
      .map<MessageFile>((f) => ({
        type: (f.meta?.content_type as string | undefined) ?? 'file',
        url: `https://chat.z.ai/api/v1/files/${f.id}`,
        name: f.filename,
        id: f.id,
      }));
    return [...ws.artifacts, ...mapped];
  }, [ws.artifacts, ws.pfsFiles]);

  const openFile = useCallback(
    (path: string) => {
      if (!ws.chatId) return;
      setSelectedFile(path);
      router.push({
        pathname: '/(chat)/workspace/viewer',
        params: { chatId: ws.chatId, ...(ws.workspaceId ? { workspace_id: ws.workspaceId } : {}), path },
      });
    },
    [router, ws.chatId, ws.workspaceId],
  );

  const hasFiles = ws.paths.length > 0;

  const renderBody = (): React.ReactNode => {
    if (!ws.chatId) {
      if (ws.resolution.phase === 'resolving') return <LoadingState label="Finding a Full-Stack workspace…" />;
      if (ws.resolution.phase === 'error') {
        return <ErrorState message={ws.resolution.message} onRetry={ws.refresh} />;
      }
      return (
        <EmptyState
          icon="folder-open-outline"
          title="No workspace attached"
          hint="Start a Full-Stack (web_dev) agent chat, or open one, then tap </> again. You can also paste a chat ID."
        >
          <View style={styles.manualRow}>
            <TextInput
              value={manualId}
              onChangeText={setManualId}
              placeholder="chat-… id"
              placeholderTextColor="#686868"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.manualInput}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Bind chat id"
              onPress={() => {
                const id = manualId.trim();
                if (id) ws.bindChatId(id);
              }}
              style={styles.manualBtn}
            >
              <Text style={styles.manualBtnText}>Open</Text>
            </Pressable>
          </View>
        </EmptyState>
      );
    }

    if (view === 'code') {
      if (ws.treeLoading && !hasFiles) return <LoadingState label="Loading workspace…" />;
      if (ws.treeError) return <ErrorState message={ws.treeError} onRetry={ws.refresh} />;
      return (
        <View style={styles.codeBody}>
          <AgentOutput files={artifactFiles} onOpenWorkspaceFile={openFile} />
          <FileTree
            paths={ws.paths}
            selectedFile={selectedFile}
            onFileSelect={openFile}
          />
        </View>
      );
    }

    return (
      <PreviewPane
        chatId={ws.chatId}
        workspaceId={ws.workspaceId}
        routes={ws.routes}
        currentRoute={currentRoute}
        onRouteChange={setCurrentRoute}
      />
    );
  };

  return (
    <ScreenContainer>
      {/* ONE header row — back | Code|Preview slider (Amplify Header) | refresh.
          Title/subtitle text removed per user directive ("remove the text"). */}
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={styles.headerBtn}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Icon name="arrow-left" size={22} color="#f5f5f7" />
        </Pressable>
        <View style={styles.headerCenter}>
          <WorkbenchSlider selected={view} options={VIEW_OPTIONS} onSelect={setView} />
        </View>
        <Pressable
          onPress={ws.refresh}
          hitSlop={10}
          style={styles.headerBtn}
          accessibilityRole="button"
          accessibilityLabel="Refresh workspace"
        >
          <Icon name="refresh" size={20} color="#9aa0a8" />
        </Pressable>
      </View>

      {/* Body */}
      <View style={styles.body}>
        {renderBody()}
        {/* showVeil — booting workspace or quota chain open (Amplify exact intent) */}
        {(ws.resolution.phase === 'booting' || ws.limitPrompting) && (
          <Veil label={ws.limitPrompting ? 'Waiting for a sandbox slot…' : 'Initializing project…'} />
        )}
      </View>
    </ScreenContainer>
  );
}

/** Extract ids from R3 chat.files artifacts for PFS dedup (MessageFile carries no id). */
function artifactsIds(files: MessageFile[]): string[] {
  return files
    .map((f) => (typeof f.id === 'string' ? f.id : ''))
    .filter((id) => id.length > 0);
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#23252b',
    backgroundColor: '#0a0a0c',
  },
  headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerCenter: { flex: 1, alignItems: 'center' },
  body: { flex: 1, overflow: 'hidden' },
  codeBody: { flex: 1 },
  manualRow: { flexDirection: 'row', gap: 8, marginTop: 16 },
  manualInput: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#141419',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2a2c33',
    color: '#e8eaee',
    paddingHorizontal: 12,
    fontSize: 13,
    fontFamily: 'monospace',
  },
  manualBtn: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#4099ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  manualBtnText: { color: '#0a0a0c', fontWeight: '700', fontSize: 13 },
});
