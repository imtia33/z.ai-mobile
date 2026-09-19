/**
 * PreviewPane.tsx — RN port of Amplify `workbench/Preview.tsx` (BODY ONLY).
 *
 * The old second bar (route chip + path input + refresh/restart/open + publish
 * row) is GONE per user directive — the single workbench top bar owns all of
 * it now (see WorkbenchScreen). This component is just the R8 §5 live preview:
 *   · src = previewURL + currentRoute (R8 §5.2 f-constant, parent-computed)
 *   · reload = R8 §5.3 about:blank → 100ms → src (parent bumps reloadToken,
 *     or the inline retry on a failed load)
 */

import React, { memo, useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View, useColorScheme } from 'react-native';
import { WebView } from 'react-native-webview';
import { ErrorState } from './WorkspaceStates';
import { generateAlphaPalette, primitives, resolveScheme, theme } from '@/constants/tokens';

/** Loader scrim — gray[950] alpha ramp; nearest step to the Amplify 25% veil. */
const LOADER_SCRIM = generateAlphaPalette(primitives.gray[950])[20];

interface PreviewPaneProps {
  /** R8 §5.2: previewURL + currentRoute — computed by the workbench screen. */
  fullUrl: string;
  /** Bump → about:blank hop + reload (R8 §5.3 clean-reload semantics). */
  reloadToken: number;
}

export const PreviewPane = memo(({ fullUrl, reloadToken }: PreviewPaneProps) => {
  const scheme = resolveScheme(useColorScheme());
  const t = theme(scheme);
  const [blank, setBlank] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  /** R8 §5.3: src="about:blank" → 100ms → src (clean reload). */
  const hop = useCallback(() => {
    setFailed(false);
    setLoading(true);
    setBlank(true);
    setReloadKey(Date.now());
    setTimeout(() => setBlank(false), 100);
  }, []);

  useEffect(() => {
    if (reloadToken === 0) return; // initial mount — no forced reload
    hop();
  }, [reloadToken, hop]);

  return (
    <View style={styles.container}>
      <View style={styles.webContainer}>
        {loading && !failed && (
          <View style={styles.webLoader} pointerEvents="none">
            <ActivityIndicator size="large" color={t.workbenchAccent} />
          </View>
        )}
        {failed ? (
          <ErrorState
            message="The preview could not be loaded. The dev server may still be building — retry or restart."
            onRetry={hop}
          />
        ) : blank ? (
          // R8 §5.3 about:blank hop
          <WebView key={`blank-${reloadKey}`} source={{ uri: 'about:blank' }} style={styles.webView} />
        ) : (
          <WebView
            key={`${fullUrl}#${reloadKey}`}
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
});

PreviewPane.displayName = 'PreviewPane';

const styles = StyleSheet.create({
  container: { flex: 1 },
  webContainer: { flex: 1, backgroundColor: '#ffffff' }, // leaf: user-site canvas parity — deployed pages render on white
  webView: { flex: 1 },
  webLoader: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: LOADER_SCRIM,
    zIndex: 5,
  },
});
