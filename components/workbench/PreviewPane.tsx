/**
 * PreviewPane.tsx — RN port of Amplify `workbench/Preview.tsx` + `PreviewHeader.tsx`.
 *
 * PreviewHeader anatomy kept (mobile-adapted, no framer-motion):
 *   · PORT/route chip  — Amplify's PortDropdown (i-ph:plug + port + chevron) becomes the
 *                        R8 ROUTE picker: routes parsed from ls-tree via Ene() (R8 §4.7)
 *   · PATH input       — displayPath, Enter → baseUrl + path (i-ph:path input port)
 *   · Refresh          — i-ph:arrow-clockwise; reload = R8 §5.3 about:blank → 100ms → src
 *   · Open external    — i-ph:arrow-square-out → Linking.openURL (Amplify openInNewTab)
 *   · Publish          — POST /workspaces/deploy → {deploymentUrl} (R8 §3.5, Amplify's
 *                        Publish dialog core action)
 * URL: R8 §5.2 f-constant — https://preview-chat-<chatId>.space-z.ai (+ currentRoute);
 * once published, the permanent deploymentUrl is loaded instead.
 */

import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  deployWorkspace,
  listDeployments,
  previewUrlFor,
  restartWorkspace,
  type DeploymentInfo,
} from './workspace-api';
import { EmptyState, ErrorState } from './WorkspaceStates';

interface PreviewPaneProps {
  chatId: string;
  workspaceId?: string;
  /** Routes from R8 ls-tree via parseRoutes() (Ene port) — route picker rows. */
  routes: string[];
  currentRoute: string;
  onRouteChange: (route: string) => void;
}

type ReloadState = { url: string; key: number };

export const PreviewPane = memo(
  ({ chatId, workspaceId, routes, currentRoute, onRouteChange }: PreviewPaneProps) => {
    const inputRef = useRef<TextInput>(null);
    const [path, setPath] = useState(currentRoute);
    const [routePickerOpen, setRoutePickerOpen] = useState(false);
    const [reload, setReload] = useState<ReloadState | null>(null);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [deployments, setDeployments] = useState<DeploymentInfo[]>([]);
    const [deploymentUrl, setDeploymentUrl] = useState<string | null>(null);
    const [publishing, setPublishing] = useState(false);
    const [publishError, setPublishError] = useState<string | null>(null);

    const baseUrl = deploymentUrl || previewUrlFor(chatId); // R8 §5.2 / §3.5
    const fullUrl = `${baseUrl}${path === '/' ? '/' : `/${path.replace(/^\/+/, '')}`}`;

    useEffect(() => {
      setPath(currentRoute);
    }, [currentRoute]);

    useEffect(() => {
      let cancelled = false;
      // GET /deployments — "Published" badge (R8 §3.6); URL itself only comes from deploy.
      listDeployments(chatId, workspaceId)
        .then((list) => {
          if (!cancelled) setDeployments(list);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [chatId, workspaceId]);

    /** Amplify Preview.reloadPreview + R8 §5.3: src="about:blank" → 100ms → src (clean reload). */
    const handleReload = useCallback(() => {
      setFailed(false);
      setLoading(true);
      setReload({ url: 'about:blank', key: Date.now() });
      setTimeout(() => setReload(null), 100); // R8: await id(100)
    }, []);

    const handleOpenExternal = useCallback(() => {
      void Linking.openURL(fullUrl);
    }, [fullUrl]);

    /** Amplify Publish dialog core: POST /workspaces/deploy → {deploymentUrl}. */
    const handlePublish = useCallback(() => {
      setPublishing(true);
      setPublishError(null);
      deployWorkspace(chatId, workspaceId)
        .then((url) => {
          setDeploymentUrl(url);
          setLoading(true);
          setFailed(false);
          setReload({ url: 'about:blank', key: Date.now() });
          setTimeout(() => setReload(null), 100);
        })
        .catch((err: unknown) => {
          setPublishError(err instanceof Error ? err.message : 'Deploy failed');
        })
        .finally(() => setPublishing(false));
    }, [chatId, workspaceId]);

    const handleRestart = useCallback(() => {
      // POST /workspaces/restart (R8 §3.4) — sandbox restart for a wedged dev server.
      restartWorkspace(chatId)
        .then(handleReload)
        .catch(() => undefined);
    }, [chatId, handleReload]);

    const commitPath = useCallback(() => {
      const target = path.trim() || '/';
      const normalized = target.startsWith('/') ? target : `/${target}`;
      setPath(normalized);
      onRouteChange(normalized);
      setLoading(true);
      setFailed(false);
      setReload({ url: 'about:blank', key: Date.now() });
      setTimeout(() => setReload(null), 100);
      inputRef.current?.blur();
    }, [path, onRouteChange]);

    if (!chatId) {
      return <EmptyState icon="eye-outline" title="No active preview" hint="Open a Full-Stack agent chat to get a live workspace preview." />;
    }

    return (
      <View style={styles.container}>
        {/* ═══ PreviewHeader ═══ */}
        <View style={styles.headerRow}>
          {/* Route chip (Amplify PortSelector) */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Route picker"
            onPress={() => setRoutePickerOpen((v) => !v)}
            style={({ pressed }) => [styles.chip, pressed && { opacity: 0.8 }]}
          >
            <Icon name="link-variant" size={13} color="#e8eaee" />
            <Text style={styles.chipText} numberOfLines={1}>
              {path === '/' ? '/' : path}
            </Text>
            <Icon
              name="chevron-down"
              size={13}
              color="#9aa0a8"
              style={routePickerOpen ? styles.chevronOpen : undefined}
            />
          </Pressable>

          {/* Path input (Amplify PATH INPUT) */}
          <TextInput
            ref={inputRef}
            value={path}
            onChangeText={setPath}
            onSubmitEditing={commitPath}
            placeholder="path"
            placeholderTextColor="#686868"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={styles.pathInput}
          />

          {/* Refresh (i-ph:arrow-clockwise) */}
          <Pressable accessibilityRole="button" accessibilityLabel="Refresh" onPress={handleReload} hitSlop={8} style={styles.iconBtn}>
            <Icon name="refresh" size={20} color="#e8eaee" />
          </Pressable>

          {/* Restart (R8 §3.4 — mobile stand-in for a wedged dev server) */}
          <Pressable accessibilityRole="button" accessibilityLabel="Restart workspace" onPress={handleRestart} hitSlop={8} style={styles.iconBtn}>
            <Icon name="restart" size={20} color="#e8eaee" />
          </Pressable>

          {/* Open external (i-ph:arrow-square-out) */}
          <Pressable accessibilityRole="button" accessibilityLabel="Open in browser" onPress={handleOpenExternal} hitSlop={8} style={styles.iconBtn}>
            <Icon name="open-in-new" size={20} color="#e8eaee" />
          </Pressable>
        </View>

        {/* Route dropdown (Amplify PortDropdown list) */}
        {routePickerOpen && (
          <View style={styles.routeSheet}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.routeSheetInner}>
              {(routes.length ? routes : ['/']).map((route) => (
                <Pressable
                  key={route}
                  onPress={() => {
                    onRouteChange(route);
                    setPath(route);
                    setRoutePickerOpen(false);
                    setLoading(true);
                    setFailed(false);
                    setReload({ url: 'about:blank', key: Date.now() });
                    setTimeout(() => setReload(null), 100);
                  }}
                  style={({ pressed }) => [styles.routePill, pressed && { opacity: 0.8 }]}
                >
                  <Text style={styles.routePillText}>{route}</Text>
                  {route === path && <View style={styles.routeDot} />}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

        {/* Publish bar (R8 §3.5) */}
        <View style={styles.publishRow}>
          {deployments.length > 0 && (
            <View style={styles.publishedBadge}>
              <Icon name="cloud-check" size={14} color="#5af78e" />
              <Text style={styles.publishedText}>Published ({deployments.length})</Text>
            </View>
          )}
          {deploymentUrl ? (
            <Text style={styles.deployedUrl} numberOfLines={1} onPress={handleOpenExternal}>
              {deploymentUrl}
            </Text>
          ) : (
            <Text style={styles.publishHint} numberOfLines={1}>
              {publishError || 'Live dev-server preview'}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Publish workspace"
            onPress={handlePublish}
            disabled={publishing}
            style={({ pressed }) => [styles.publishBtn, (pressed || publishing) && { opacity: 0.7 }]}
          >
            {publishing ? (
              <ActivityIndicator size="small" color="#0a0a0c" />
            ) : (
              <Icon name="cloud-upload-outline" size={15} color="#0a0a0c" />
            )}
            <Text style={styles.publishBtnText}>Publish</Text>
          </Pressable>
        </View>

        {/* ═══ Preview iframe body ═══ */}
        <View style={styles.webContainer}>
          {loading && !failed && (
            <View style={styles.webLoader} pointerEvents="none">
              <ActivityIndicator size="large" color="#4099ff" />
            </View>
          )}
          {failed ? (
            <ErrorState message="The preview could not be loaded. The dev server may still be building — retry or restart." onRetry={handleReload} />
          ) : reload ? (
            // R8 §5.3 about:blank hop
            <WebView key={`blank-${reload.key}`} source={{ uri: 'about:blank' }} style={styles.webView} />
          ) : (
            <WebView
              key={fullUrl}
              source={{ uri: fullUrl }}
              style={styles.webView}
              onLoadStart={() => setLoading(true)}
              onLoadEnd={() => setLoading(false)}
              onError={() => {
                setLoading(false);
                setFailed(true);
              }}
              onRenderProcessGone={() => {
                setLoading(false);
                setFailed(true);
              }}
              onHttpError={() => {
                setLoading(false);
                setFailed(true);
              }}
              javaScriptEnabled
              domStorageEnabled
              startInLoadingState
              originWhitelist={['*']}
            />
          )}
        </View>
      </View>
    );
  },
);

// Touch handler keeps the WebViewMessageEvent import honest for future BroadcastChannel-style bridge
export type { WebViewMessageEvent };

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#23252b',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    maxWidth: 130,
    paddingHorizontal: 10,
    borderRadius: 12,
    backgroundColor: '#17181d',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2a2c33',
  },
  chipText: { color: '#e8eaee', fontSize: 12, fontWeight: '600', maxWidth: 80 },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  pathInput: {
    flex: 1,
    height: 36,
    minWidth: 60,
    borderRadius: 12,
    backgroundColor: '#17181d',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2a2c33',
    color: '#e8eaee',
    fontSize: 12,
    paddingHorizontal: 10,
    fontFamily: 'monospace', // Amplify PreviewHeader: 'Roboto Mono'
  },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  routeSheet: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#23252b',
    backgroundColor: '#101116',
  },
  routeSheetInner: { gap: 8, paddingVertical: 2 },
  routePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: '#17181d',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#2a2c33',
  },
  routePillText: { color: '#e8eaee', fontSize: 12 },
  routeDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#5af78e' }, // Amplify emerald dot
  publishRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#23252b',
  },
  publishedBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  publishedText: { color: '#5af78e', fontSize: 11, fontWeight: '600' },
  deployedUrl: { flex: 1, color: '#57c7ff', fontSize: 11, fontFamily: 'monospace' },
  publishHint: { flex: 1, color: '#7a8087', fontSize: 11 },
  publishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: '#f5f5f7',
  },
  publishBtnText: { color: '#0a0a0c', fontSize: 12, fontWeight: '700' },
  webContainer: { flex: 1, backgroundColor: '#ffffff' },
  webView: { flex: 1 },
  webLoader: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10,10,12,0.25)',
    zIndex: 5,
  },
});
