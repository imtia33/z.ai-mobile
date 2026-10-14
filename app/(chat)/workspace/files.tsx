/**
 * WorkbenchScreen (route: `/(chat)/workspace/files`) — the Amplify Workbench port.
 *
 * Amplify anatomy (Workbench.client.tsx + Header Slider), mobile-adapted:
 *   · ONE header row — back | Code|Preview WorkbenchSlider (hidden for
 *     non-Full-Stack scenes, [R-12] Windows 8c5805f) | version popup |
 *     URL path | archive download (Code mode — Windows ExplorerHeader
 *     affordance #1) | publish (icons only, user directive). The old title/
 *     subtitle text and the second (MobileWorkbenchTabBar) bar are gone; the
 *     terminal is not ported (no z.ai terminal API).
 *   · Version popup — z.ai's git version history ("what version of the git it
 *     is"): GET /web-dev/workspaces/git/log (web query "workspace:version_
 *     history", "Latest changes" = HEAD) + POST git/checkout to restore.
 *   · URL path row (preview mode) — route chips (R8 §4.7 Ene) + path input +
 *     reload (R8 §5.3) + open-external. Replaces the old PreviewPane bar.
 *   · Publish — POST /workspaces/deploy → {deploymentUrl} (R8 §3.5).
 *   · showVeil: "Initializing project…" veil while booting && no files
 *   · Code tab  = FileTree (ls-tree) + Agent output artifact cards
 *   · Preview   = PreviewPane (WebView body only — chrome moved here)
 * Data source (PORT CHARTER): R8 server-side workspace via components/workbench/*.
 *
 * Route compatibility: this screen keeps the `files` route name — index.tsx still
 * redirects '/(chat)/workspace' → '/(chat)/workspace/files'.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { DownloadIcon, GitIcon } from '@/components/icons/amplify-icons';
import { PressableFeedback } from 'heroui-native';
import { pressScaleIcon } from '@/lib/motion';
import { ScreenContainer } from '@/components/ScreenContainer';
import { WorkbenchSlider } from '@/components/workbench/WorkbenchSlider';
import type { WorkbenchView } from '@/components/workbench/workspace-store';
import { FileTree } from '@/components/workbench/FileTree';
import { PreviewPane } from '@/components/workbench/PreviewPane';
import { AgentOutput } from '@/components/workbench/AgentOutput';
import { PublishSheet, type PublishSheetRef } from '@/components/workbench/PublishSheet';
import { EmptyState, ErrorState, LoadingState, Veil } from '@/components/workbench/WorkspaceStates';
import { useWorkspace } from '@/components/workbench/useWorkspace';
import {
  checkoutGitVersion,
  fetchGitLog,
  previewUrlFor,
  type GitVersion,
} from '@/components/workbench/workspace-api';
import {
  downloadWorkspaceArchive,
  downloadWorkspaceFile,
} from '@/components/workbench/workspace-downloads';
import { showToast, showErrorToast } from '@/lib/toast';
import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';
import type { MessageFile } from '@/lib/types';

/** Slider options — Amplify Header sliderOptions minus the Render tab (user: don't add it). */
const VIEW_OPTIONS = [
  { value: 'code', label: 'Code', icon: 'code-tags' }, // Amplify i-ph:code
  { value: 'preview', label: 'Preview', icon: 'eye-outline' }, // Amplify i-ph:eye
] as const;

export default function WorkbenchScreen() {
  const router = useRouter();
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const styles = useMemo(() => createStyles(c), [c]);
  // The chat screen ALWAYS pushes this route with the current chatId (auto-init).
  // Fallbacks when deep-linked without params: workspace-store.manualChatId →
  // R3 discovery (agent list, then default) — see useWorkspace.ts.
  const params = useLocalSearchParams<{ chatId?: string; workspace_id?: string }>();
  const ws = useWorkspace(
    typeof params.chatId === 'string' ? params.chatId : undefined,
    typeof params.workspace_id === 'string' ? params.workspace_id : undefined,
  );
  const [view, setView] = useState<WorkbenchView>('code');
  const [currentRoute, setCurrentRoute] = useState('/');
  const [selectedFile, setSelectedFile] = useState<string | undefined>(undefined);
  const { refreshTree } = ws;

  // ── [R-12] Scene gating (Windows 8c5805f) ──────────────────────────────
  // Non-Full-Stack cloud sandboxes (general_agent/write/analysis) have NO
  // preview server — a dead Preview toggle pointed at preview-chat-<id>
  // .space-z.ai would just fail. `cloudPreviewCapable` mirrors the Windows
  // rule (ActivityBar.tsx:189-190): unknown/absent flags KEEP the toggle
  // (legacy flags-less chats, resolution still in flight — useWorkspace
  // defaults empty→['web_dev'], the same "unknown keeps the toggle" intent);
  // a known first flag of anything but web_dev hides it.
  const cloudPreviewCapable = !ws.flags?.length || ws.flags[0] === 'web_dev';
  // [R-12 CLAMP] If the toggle hides while the pane is in Preview (flags
  // arriving after a switch), snap back to Code — non-Full-Stack sandboxes
  // have no preview server to strand into.
  useEffect(() => {
    if (!cloudPreviewCapable && view === 'preview') setView('code');
  }, [cloudPreviewCapable, view]);

  // ── Downloads (Windows WAVE18 — 3 affordances, RN share-sheet port) ────
  const [archiveDownloading, setArchiveDownloading] = useState(false);
  const [downloadingPath, setDownloadingPath] = useState<string | null>(null);

  /** Affordance #2 — file-tree row download: saves ONE file directly.
   *  Toast copy mirrors the Windows handleFileDownload
   *  (WorkbenchPanel.tsx:2192-2204). */
  const handleFileDownload = useCallback(
    (filePath: string) => {
      if (!ws.chatId || downloadingPath) return;
      setDownloadingPath(filePath);
      showToast({ variant: 'default', label: 'Downloading…', description: filePath.split('/').pop() ?? filePath });
      downloadWorkspaceFile(ws.chatId, filePath, ws.workspaceId)
        .then((name) => {
          showToast({ variant: 'success', label: 'Download ready', description: name });
        })
        .catch((err: unknown) => showErrorToast(err, 'Download failed'))
        .finally(() => setDownloadingPath(null));
    },
    [ws.chatId, ws.workspaceId, downloadingPath],
  );

  /** Affordance #1 — the header's workspace download: EVERY file + folder in
   *  one archive. [WAVE18] WEB-IDENTICAL to the z.ai web's S0e: the raw
   *  server tar is saved byte-untouched as `workspace-<id>.tar` (RN: cache
   *  file + share sheet). The opt-in zip repack is desktop-only (no JSZip on
   *  mobile — the raw tar is the web-identical default). */
  const handleArchiveDownload = useCallback(() => {
    if (!ws.chatId || archiveDownloading) return;
    setArchiveDownloading(true);
    downloadWorkspaceArchive(ws.chatId, ws.workspaceId)
      .then((name) => {
        showToast({
          variant: 'success',
          label: 'Workspace downloaded',
          description: `Saved as ${name} — the exact file the z.ai web saves.`,
        });
      })
      .catch((err: unknown) => showErrorToast(err, 'Workspace download failed'))
      .finally(() => setArchiveDownloading(false));
  }, [ws.chatId, ws.workspaceId, archiveDownloading]);

  // ── Consolidated header state (version popup / URL path / publish) ──────
  const [versionOpen, setVersionOpen] = useState(false);
  const [versions, setVersions] = useState<GitVersion[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [checkingOutId, setCheckingOutId] = useState<string | null>(null);
  const [pathOpen, setPathOpen] = useState(false);
  const [pathDraft, setPathDraft] = useState('/');
  const [publishedUrl, setPublishedUrl] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const publishSheetRef = useRef<PublishSheetRef>(null);

  const bumpReload = useCallback(() => setReloadToken((t) => t + 1), []);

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

  // ── Version popup (z.ai git history) ─────────────────────────────────────
  const toggleVersions = useCallback(() => {
    setPathOpen(false);
    setVersionOpen((open) => {
      const next = !open;
      if (next && ws.chatId) {
        setVersionsLoading(true);
        setVersionsError(null);
        fetchGitLog(ws.chatId)
          .then((list) => {
            setVersions(list);
            setVersionsError(null);
          })
          .catch((err: unknown) => {
            setVersionsError(err instanceof Error ? err.message : 'Could not load versions');
          })
          .finally(() => setVersionsLoading(false));
      }
      return next;
    });
  }, [ws.chatId]);

  const handleCheckout = useCallback(
    (v: GitVersion) => {
      if (!ws.chatId || checkingOutId) return;
      setCheckingOutId(v.version_id);
      checkoutGitVersion(ws.chatId, v.message)
        .then(({ matchCount }) => {
          const when = v.committed_at || v.created_at;
          showToast({
            variant: 'success',
            label: 'Version restored',
            description:
              `Switched to the version from ${when ? new Date(when * 1000).toLocaleString() : v.message}` +
              (matchCount && matchCount > 1 ? ` (matched ${matchCount} commits)` : ''),
          });
          setVersionOpen(false);
          refreshTree(); // files changed server-side — refetch the tree
          bumpReload(); // and the live preview
        })
        .catch((err: unknown) => showErrorToast(err, 'Failed to switch version'))
        .finally(() => setCheckingOutId(null));
    },
    [ws.chatId, checkingOutId, refreshTree, bumpReload],
  );

  // ── Publish (R8 §3.5 deploy) — web Oze dialog parity: the tap opens the
  // PublishSheet (editable deploymentId = the subdomain, deployments prefill
  // with Publish vs Update, validation, success + copy). One-tap blind
  // deploy is gone (user: web shows a subdomain picker menu).
  const openPublish = useCallback(() => {
    if (!ws.chatId) return;
    publishSheetRef.current?.present();
  }, [ws.chatId]);

  // ── URL path (preview mode) ───────────────────────────────────────────────
  const commitPath = useCallback(() => {
    const target = (pathDraft.trim() || '/').startsWith('/') ? pathDraft.trim() || '/' : `/${pathDraft.trim()}`;
    setCurrentRoute(target);
    setPathDraft(target);
    bumpReload();
  }, [pathDraft, bumpReload]);

  const pickRoute = useCallback(
    (route: string) => {
      setCurrentRoute(route);
      setPathDraft(route);
      bumpReload();
    },
    [bumpReload],
  );

  const fullUrl = useMemo(
    () =>
      ws.chatId
        ? `${previewUrlFor(ws.chatId)}${currentRoute === '/' ? '/' : `/${currentRoute.replace(/^\/+/, '')}`}`
        : '',
    [ws.chatId, currentRoute],
  );

  const openExternal = useCallback(() => {
    void Linking.openURL(fullUrl);
  }, [fullUrl]);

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
          hint="Open a Full-Stack (web_dev) agent chat and tap </> again — its workspace boots automatically."
        />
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
            onFileDownload={handleFileDownload}
          />
        </View>
      );
    }

    return <PreviewPane fullUrl={fullUrl} reloadToken={reloadToken} />;
  };

  /** git-log row timestamp → display date (committed_at, PFS variants: created_at). */
  const versionDate = (v: GitVersion): string => {
    const when = v.committed_at || v.created_at;
    if (!when) return '';
    const d = new Date(when * 1000);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
      ' ' +
      d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <ScreenContainer>
      {/* ═══ THE one bar (user directive): back | slider | version | path | publish ═══ */}
      <View style={styles.header}>
        <PressableFeedback
          onPress={() => router.back()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          animation={pressScaleIcon}
          style={styles.headerBtn}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <Icon name="arrow-left" size={22} color={c.foreground} />
        </PressableFeedback>
        <View style={styles.headerCenter}>
          {cloudPreviewCapable ? (
            <WorkbenchSlider selected={view} options={VIEW_OPTIONS} onSelect={setView} />
          ) : (
            // [R-12] Non-Full-Stack cloud scene — the Code|Preview toggle is
            // hidden (Windows: previewToggleVisible = platform === 'local' ||
            // cloudPreviewCapable); the Code label keeps the row legible.
            <Text style={styles.codeOnlyLabel}>Code</Text>
          )}
        </View>

        {/* Version popup — z.ai git history (both modes) */}
        <PressableFeedback
          onPress={toggleVersions}
          hitSlop={6}
          animation={pressScaleIcon}
          style={[styles.headerBtn, versionOpen && { opacity: 0.7 }]}
          accessibilityRole="button"
          accessibilityLabel="Version history"
          accessibilityState={{ selected: versionOpen }}
        >
          <GitIcon size={20} color={versionOpen ? c.workbenchAccent : c.muted} />
        </PressableFeedback>

        {view === 'code' ? (
          <>
            {/* Code mode: workspace archive download (Windows ExplorerHeader
                affordance #1 — raw tar via files/archive, share-sheet save) */}
            <PressableFeedback
              onPress={handleArchiveDownload}
              isDisabled={!ws.chatId || archiveDownloading}
              hitSlop={6}
              animation={pressScaleIcon}
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Download workspace archive"
            >
              {archiveDownloading ? (
                <ActivityIndicator size="small" color={c.elements.loaderProgress} />
              ) : (
                <DownloadIcon size={20} color={ws.chatId ? c.muted : c.separator} />
              )}
            </PressableFeedback>
            {/* Code mode: workspace tree refresh */}
            <PressableFeedback
              onPress={ws.refresh}
              hitSlop={6}
              animation={pressScaleIcon}
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Refresh workspace"
            >
              <Icon name="refresh" size={20} color={c.muted} />
            </PressableFeedback>
          </>
        ) : (
          <>
            {/* Preview mode: URL path row toggle */}
            <PressableFeedback
              onPress={() => {
                setVersionOpen(false);
                setPathOpen((v) => !v);
              }}
              hitSlop={6}
              animation={pressScaleIcon}
              style={[styles.headerBtn, pathOpen && { opacity: 0.7 }]}
              accessibilityRole="button"
              accessibilityLabel="Preview URL path"
              accessibilityState={{ selected: pathOpen }}
            >
              <Icon name="link-variant" size={20} color={pathOpen ? c.workbenchAccent : c.muted} />
            </PressableFeedback>
            {/* Preview mode: publish — opens the PublishSheet (subdomain
                selector menu, web Oze parity); green once published */}
            <PressableFeedback
              onPress={openPublish}
              isDisabled={!ws.chatId}
              hitSlop={6}
              animation={pressScaleIcon}
              style={styles.headerBtn}
              accessibilityRole="button"
              accessibilityLabel="Publish workspace"
            >
              <Icon name="cloud-upload-outline" size={20} color={publishedUrl ? c.success : c.muted} />
            </PressableFeedback>
          </>
        )}
      </View>

      {/* ══ Version popup dropdown (z.ai git log — "Latest changes" = HEAD) ══ */}
      {versionOpen && (
        <View style={styles.sheet}>
          <View style={styles.sheetHead}>
            <GitIcon size={14} color={c.muted} />
            <Text style={styles.sheetTitle}>VERSIONS</Text>
          </View>
          <ScrollView style={styles.sheetScroll} nestedScrollEnabled>
            {/* HEAD — live workspace (web's "Latest changes" pseudo-entry) */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Latest changes"
              style={styles.versionRow}
              onPress={() => setVersionOpen(false)}
            >
              <Icon name="circle-slice-8" size={16} color={c.workbenchAccent} />
              <Text style={[styles.versionLabel, { color: c.foreground }]} numberOfLines={1}>
                Latest changes
              </Text>
              <Icon name="check-circle" size={14} color={c.success} style={styles.versionCurrent} />
            </Pressable>

            {versionsLoading ? (
              <View style={styles.versionState}>
                <ActivityIndicator size="small" color={c.elements.loaderProgress} />
              </View>
            ) : versionsError ? (
              <View style={styles.versionState}>
                <Text style={styles.versionStateText} numberOfLines={2}>
                  {versionsError}
                </Text>
              </View>
            ) : versions.length === 0 ? (
              <View style={styles.versionState}>
                <Text style={styles.versionStateText}>No versions yet — the agent snapshots edits as it works.</Text>
              </View>
            ) : (
              versions.map((v) => (
                <Pressable
                  key={v.version_id}
                  accessibilityRole="button"
                  accessibilityLabel={`Restore version ${v.message}`}
                  style={({ pressed }) => [styles.versionRow, pressed && { backgroundColor: c.elements.itemBackgroundActive }]}
                  onPress={() => handleCheckout(v)}
                >
                  {checkingOutId === v.version_id ? (
                    <ActivityIndicator size="small" color={c.elements.loaderProgress} />
                  ) : (
                    <Icon name="source-commit" size={16} color={c.muted} />
                  )}
                  <View style={styles.versionText}>
                    <Text style={styles.versionLabel} numberOfLines={1}>
                      {v.message || v.version_id.slice(0, 8)}
                    </Text>
                    <Text style={styles.versionMeta} numberOfLines={1}>
                      {v.version_id.slice(0, 8)} · {versionDate(v)}
                    </Text>
                  </View>
                </Pressable>
              ))
            )}

            {publishedUrl && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open published URL"
                style={styles.versionRow}
                onPress={() => {
                  setVersionOpen(false);
                  void Linking.openURL(publishedUrl);
                }}
              >
                <Icon name="cloud-check" size={16} color={c.success} />
                <View style={styles.versionText}>
                  <Text style={styles.versionLabel} numberOfLines={1}>
                    Published
                  </Text>
                  <Text style={styles.versionMeta} numberOfLines={1}>
                    {publishedUrl}
                  </Text>
                </View>
              </Pressable>
            )}
          </ScrollView>
        </View>
      )}

      {/* ══ URL path dropdown (preview mode — replaces the old second bar) ══ */}
      {view === 'preview' && pathOpen && (
        <View style={styles.sheet}>
          <View style={styles.pathRow}>
            <TextInput
              value={pathDraft}
              onChangeText={setPathDraft}
              onSubmitEditing={commitPath}
              placeholder="path"
              placeholderTextColor={c.fieldPlaceholder}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              style={styles.pathInput}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reload preview"
              onPress={bumpReload}
              hitSlop={6}
              style={styles.sheetBtn}
            >
              <Icon name="refresh" size={20} color={c.foreground} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open in browser"
              onPress={openExternal}
              hitSlop={6}
              style={styles.sheetBtn}
            >
              <Icon name="open-in-new" size={20} color={c.foreground} />
            </Pressable>
          </View>
          {/* Route chips (R8 §4.7 Ene routes — Amplify PortDropdown list) */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.routeSheetInner}>
            {(ws.routes.length ? ws.routes : ['/']).map((route) => (
              <Pressable
                key={route}
                onPress={() => pickRoute(route)}
                style={({ pressed }) => [styles.routePill, pressed && { opacity: 0.8 }]}
              >
                <Text style={styles.routePillText}>{route}</Text>
                {route === currentRoute && <View style={styles.routeDot} />}
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Body */}
      <View style={styles.body}>
        {renderBody()}
        {/* showVeil — booting workspace or quota chain open (Amplify exact intent) */}
        {(ws.resolution.phase === 'booting' || ws.limitPrompting) && (
          <Veil label={ws.limitPrompting ? 'Waiting for a sandbox slot…' : 'Initializing project…'} />
        )}
      </View>

      {/* Publish dialog — web Oze parity: editable subdomain (deploymentId),
          deployments prefill (Publish vs Update), validation, success+copy */}
      <PublishSheet
        ref={publishSheetRef}
        chatId={ws.chatId}
        workspaceId={ws.workspaceId}
        onPublished={setPublishedUrl}
      />
    </ScreenContainer>
  );
}

/** Extract ids from R3 chat.files artifacts for PFS dedup (MessageFile carries no id). */
function artifactsIds(files: MessageFile[]): string[] {
  return files
    .map((f) => (typeof f.id === 'string' ? f.id : ''))
    .filter((id) => id.length > 0);
}

/** Scheme-aware styles — factory over the sanctioned token palette. */
const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 4,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
      backgroundColor: c.background,
    },
    headerBtn: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
    headerCenter: { flex: 1, alignItems: 'center' },
    codeOnlyLabel: { color: c.foreground, fontSize: 13, fontWeight: '600' },
    sheet: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
      backgroundColor: c.surface,
    },
    sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 4 },
    sheetTitle: { color: c.muted, fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
    sheetScroll: { maxHeight: 280 },
    versionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 44,
      paddingVertical: 4,
      borderRadius: 8,
    },
    versionText: { flex: 1 },
    versionLabel: { color: c.foreground, fontSize: 13, fontWeight: '500' },
    versionMeta: { color: c.muted, fontSize: 11, marginTop: 1, fontFamily: 'monospace' },
    versionCurrent: { marginLeft: 'auto' },
    versionState: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingVertical: 8 },
    versionStateText: { color: c.muted, fontSize: 12, textAlign: 'center', paddingHorizontal: 12 },
    pathRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    pathInput: {
      flex: 1,
      height: 36,
      borderRadius: 12,
      backgroundColor: c.fieldBackground,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      color: c.fieldForeground,
      fontSize: 12,
      paddingHorizontal: 10,
      fontFamily: 'monospace', // Amplify PreviewHeader: 'Roboto Mono'
    },
    sheetBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    routeSheetInner: { gap: 8, paddingVertical: 8 },
    routePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: 32,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: c.fieldBackground,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    routePillText: { color: c.foreground, fontSize: 12 },
    routeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.success }, // active-route dot (token success)
    body: { flex: 1, overflow: 'hidden' },
    codeBody: { flex: 1 },
  });
