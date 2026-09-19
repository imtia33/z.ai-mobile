/**
 * FileViewerScreen (route: `/(chat)/workspace/viewer`) — mobile port of Amplify's
 * EditorPanel file surface (read-only; z.ai has no client write endpoint — review-3d §4).
 *
 * Anatomy:
 *   · header: back + FileBreadcrumb-style path (segments, file icon on last) + copy button
 *     (Amplify EditorPanel header shows the file path + download; mobile → copy)
 *   · body: Shiki token rendering via lib/highlight.ts (dark-plus, R-Dev2 pipeline),
 *     line numbers, horizontal pan for long lines
 * Data: R8 `POST /workspaces/files/content` {chatId, rev:"HEAD", filepath} (R8 §4.3) —
 * discriminated union incl. binary kinds (RN renders a notice instead of a blob URL).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Clipboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';
import { highlightCode, type HighlightToken } from '@/lib/highlight';
import { FileBreadcrumb } from '@/components/workbench/FileBreadcrumb';
import { fetchFileContent } from '@/components/workbench/workspace-api';
import { ErrorState, LoadingState } from '@/components/workbench/WorkspaceStates';
import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';

const EXT_TO_LANG: Record<string, string> = {
  ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', json: 'json',
  html: 'html', css: 'css', py: 'python', sh: 'bash', bash: 'bash', md: 'markdown',
};

export default function ViewerScreen() {
  const router = useRouter();
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const styles = useMemo(() => createStyles(c), [c]);
  const params = useLocalSearchParams<{ chatId?: string; workspace_id?: string; path?: string }>();
  const chatId = typeof params.chatId === 'string' ? params.chatId : null;
  const workspaceId = typeof params.workspace_id === 'string' ? params.workspace_id : undefined;
  const filepath = typeof params.path === 'string' ? params.path : '';

  const [tokens, setTokens] = useState<HighlightToken[][] | null>(null);
  const [rawText, setRawText] = useState<string | null>(null);
  const [binaryKind, setBinaryKind] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const lang = useMemo(() => {
    const ext = filepath.split('.').pop()?.toLowerCase() ?? '';
    return EXT_TO_LANG[ext] ?? 'plaintext';
  }, [filepath]);

  const load = useCallback(() => {
    if (!chatId || !filepath) return;
    let cancelled = false;
    // Async body: setState happens after a microtask yield, never synchronously in the
    // effect body (react-hooks/set-state-in-effect).
    void (async (): Promise<void> => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError(null);
      setTokens(null);
      setBinaryKind(null);

      try {
        const res = await fetchFileContent(chatId, filepath, workspaceId);
        if (cancelled) return;
        if (res.blob === false || res.blob === 'html' || res.blob === 'latex') {
          setRawText(res.content);
          if (res.blob === false && lang !== 'plaintext') {
            setTokens(await highlightCode(res.content, lang));
          } else {
            setTokens(null); // html/latex → raw view (R10 renderers are a separate pass)
          }
        } else {
          setBinaryKind(res.blob);
        }
      } catch (err: unknown) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the file.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chatId, filepath, workspaceId, lang]);

  useEffect(() => {
    const cleanup = load();
    return cleanup;
  }, [load]);

  const handleCopy = useCallback(() => {
    const content = rawText ?? '';
    if (!content) return;
    Clipboard.setString(content); // RN core Clipboard (deprecated but present in 0.86)
    Alert.alert('Copied', `${filepath} copied to clipboard.`);
  }, [rawText, filepath]);

  return (
    <ScreenContainer>
      {/* Header — EditorPanel file header + FileBreadcrumb path */}
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.headerBtn}>
          <Icon name="arrow-left" size={22} color={c.foreground} />
        </Pressable>
        <View style={styles.headerCenter}>
          {filepath ? (
            <FileBreadcrumb path={filepath} onSegmentPress={() => router.back()} />
          ) : (
            <Text style={styles.titleFallback}>File</Text>
          )}
          <Text style={styles.subtitle}>{lang === 'plaintext' ? 'file' : `${lang} · read-only`}</Text>
        </View>
        <Pressable
          onPress={handleCopy}
          hitSlop={10}
          disabled={!rawText}
          style={styles.headerBtn}
          accessibilityLabel="Copy file contents"
        >
          <Icon name="content-copy" size={20} color={rawText ? c.muted : c.separator} />
        </Pressable>
      </View>

      {/* Body */}
      {loading ? (
        <LoadingState label="Loading file…" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : binaryKind ? (
        <View style={styles.binaryCard}>
          <Icon name="file-hidden" size={36} color={c.muted} />
          <Text style={styles.binaryTitle}>Binary file ({binaryKind})</Text>
          <Text style={styles.binaryHint}>
            Binary content is served as a blob on web. Open the Preview tab to view it inside the
            running workspace app.
          </Text>
        </View>
      ) : (
        <ScrollView horizontal contentContainerStyle={styles.codeWrap}>
          <ScrollView style={styles.codeScroll}>
            {tokens ? (
              tokens.map((line, lineIdx) => (
                <View key={lineIdx} style={styles.codeLine}>
                  <Text style={styles.lineNumber}>{lineIdx + 1}</Text>
                  <Text style={styles.codeText}>
                    {line.length === 0 ? ' ' : line.map((token, tokenIdx) => (
                      <Text key={tokenIdx} style={{ color: token.color || '#d4d4d4' /* leaf: Shiki dark-plus fallback (lib/highlight lock) */ }}>
                        {token.content}
                      </Text>
                    ))}
                  </Text>
                </View>
              ))
            ) : (
              <Text style={[styles.codeText, { paddingHorizontal: 16, paddingVertical: 12 }]}>
                {rawText ?? ''}
              </Text>
            )}
          </ScrollView>
        </ScrollView>
      )}
    </ScreenContainer>
  );
}

/** Scheme-aware styles — factory over the sanctioned token palette.
 *  THREE leaves stay hardcoded below (codeScroll/lineNumber/codeText): the
 *  Shiki highlighter in lib/highlight.ts is locked to the dark-plus theme
 *  for BOTH schemes, so recoloring the code chrome would break contrast
 *  until a light Shiki theme lands. */
const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
      backgroundColor: c.background,
      minHeight: 56,
    },
    headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    headerCenter: { flex: 1, marginHorizontal: 4, justifyContent: 'center', gap: 2 },
    titleFallback: { color: c.foreground, fontSize: 14, fontWeight: '600' },
    subtitle: { color: c.muted, fontSize: 11 },
    binaryCard: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
    binaryTitle: { color: c.foreground, fontSize: 15, fontWeight: '600', marginTop: 12 },
    binaryHint: { color: c.muted, fontSize: 12.5, textAlign: 'center', marginTop: 8, lineHeight: 19 },
    codeWrap: { minWidth: '100%' },
    codeScroll: { flex: 1, backgroundColor: '#0d0d0f', paddingVertical: 10 }, // leaf: Shiki dark-plus canvas (both schemes)
    codeLine: { flexDirection: 'row', minHeight: 20 },
    lineNumber: {
      width: 38,
      textAlign: 'right',
      paddingRight: 12,
      fontSize: 12,
      color: 'rgba(255,255,255,0.3)', // leaf: white-alpha ink only works on the locked dark canvas
      fontFamily: 'monospace',
    },
    codeText: { flex: 1, fontSize: 13, fontFamily: 'monospace', lineHeight: 20, color: '#d4d4d4' }, // leaf: dark-plus default fg (lib/highlight lock)
  });
