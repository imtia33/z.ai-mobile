/**
 * FileViewerScreen (route: `/(chat)/workspace/viewer`) — mobile port of Amplify's
 * EditorPanel file surface (read-only; z.ai has no client write endpoint — review-3d §4).
 *
 * Anatomy:
 *   · header: back + FileBreadcrumb-style path (segments, file icon on last) + copy button
 *     (Amplify EditorPanel header shows the file path + download; mobile → copy)
 *   · body: Shiki token rendering via lib/highlight.ts (dark-plus/light-plus
 *     — scheme-aware, R-Dev2 pipeline), line numbers, horizontal pan for long
 *     lines; .csv files render as a parsed table (CsvView — A11 finding 5);
 *     grammar resolution via langForFile (A11 finding 4 — special filenames
 *     + ~90-extension table, shared with lib/highlight)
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
import { highlightCode, langForFile, type HighlightToken } from '@/lib/highlight';
import { FileBreadcrumb } from '@/components/workbench/FileBreadcrumb';
import { CsvView, parseCsv, type CsvParseResult } from '@/components/workbench/CsvView';
import { fetchFileContent } from '@/components/workbench/workspace-api';
import { ErrorState, LoadingState } from '@/components/workbench/WorkspaceStates';
import { theme, resolveScheme, type ColorPalette, type SchemeName } from '@/constants/tokens';

export default function ViewerScreen() {
  const router = useRouter();
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const styles = useMemo(() => createStyles(c, scheme), [c, scheme]);
  const params = useLocalSearchParams<{ chatId?: string; workspace_id?: string; path?: string }>();
  const chatId = typeof params.chatId === 'string' ? params.chatId : null;
  const workspaceId = typeof params.workspace_id === 'string' ? params.workspace_id : undefined;
  const filepath = typeof params.path === 'string' ? params.path : '';

  const [tokens, setTokens] = useState<HighlightToken[][] | null>(null);
  const [rawText, setRawText] = useState<string | null>(null);
  // CSV special case (A11 finding 5): .csv served as text → parsed grid + table.
  const [csv, setCsv] = useState<CsvParseResult | null>(null);
  const [binaryKind, setBinaryKind] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // USER DIRECTIVE ("highlight of all the file types as in code highlight"):
  // the shared lib/highlight resolver — special filenames then a comprehensive
  // extension table (A11 finding 4; replaces the 11-entry local map).
  const lang = useMemo(() => langForFile(filepath), [filepath]);

  // CSV interception is filename-based, like the Windows viewer-screen.
  const isCsv = /\.csv$/i.test(filepath);

  // Scheme-aware Shiki theme (A11 finding 6): light-plus on the light scheme
  // so token colors stay legible against the scheme-aware chrome. Both themes
  // are registered by lib/highlight's singleton.
  const shikiTheme = scheme === 'light' ? 'light-plus' : 'dark-plus';
  const codeFgDefault = scheme === 'light' ? '#000000' : '#D4D4D4';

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
      setCsv(null);
      setBinaryKind(null);

      try {
        const res = await fetchFileContent(chatId, filepath, workspaceId);
        if (cancelled) return;
        if (res.blob === 'html' || res.blob === 'latex') {
          setRawText(res.content);
          setTokens(null); // html/latex → raw view (R10 renderers are a separate pass)
        } else if (res.blob === false && isCsv) {
          // CSV (A11 finding 5): parse into a table grid — rawText stays set so
          // the header Copy button still copies the raw file.
          setRawText(res.content);
          setCsv(parseCsv(res.content));
        } else if (res.blob === false) {
          setRawText(res.content);
          if (lang !== 'plaintext') {
            const t = await highlightCode(res.content, lang, shikiTheme);
            if (cancelled) return;
            setTokens(t);
          } else {
            setTokens(null);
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
  }, [chatId, filepath, workspaceId, lang, isCsv, shikiTheme]);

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
          <Text style={styles.subtitle}>
            {csv
              ? `csv · ${csv.rows.length + csv.moreRows} rows`
              : lang === 'plaintext'
                ? 'file'
                : `${lang} · read-only`}
          </Text>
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
      ) : csv ? (
        <CsvView grid={csv.rows} moreRows={csv.moreRows} charCapped={csv.charCapped} />
      ) : (
        <ScrollView horizontal contentContainerStyle={styles.codeWrap}>
          <ScrollView style={styles.codeScroll}>
            {tokens ? (
              tokens.map((line, lineIdx) => (
                <View key={lineIdx} style={styles.codeLine}>
                  <Text style={styles.lineNumber}>{lineIdx + 1}</Text>
                  <Text style={styles.codeText}>
                    {line.length === 0 ? ' ' : line.map((token, tokenIdx) => (
                      <Text key={tokenIdx} style={{ color: token.color || codeFgDefault /* leaf: scheme-matched Shiki default fg */ }}>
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
 *  [A11 finding 6] The code chrome follows the app scheme (Windows
 *  viewer-screen.tsx:676-683 values): dark-plus canvas #1E1E1E / light-plus
 *  #FFFFFF, line numbers #858585 / #237893, default fg #D4D4D4 / #000000.
 *  Token colors come from the matching Shiki theme (shikiTheme in load), so
 *  contrast is preserved on both schemes. */
const createStyles = (c: ColorPalette, scheme: SchemeName) =>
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
    // VS Code editor.background per scheme — the canvas the Shiki theme's
    // token colors were designed for (dark-plus / light-plus respectively).
    codeScroll: {
      flex: 1,
      backgroundColor: scheme === 'light' ? '#FFFFFF' : '#1E1E1E',
      paddingVertical: 10,
    },
    codeLine: { flexDirection: 'row', minHeight: 20 },
    lineNumber: {
      width: 38,
      textAlign: 'right',
      paddingRight: 12,
      fontSize: 12,
      color: scheme === 'light' ? '#237893' : '#858585', // VS Code line-number ink per scheme
      fontFamily: 'monospace',
    },
    codeText: {
      flex: 1,
      fontSize: 13,
      fontFamily: 'monospace',
      lineHeight: 20,
      color: scheme === 'light' ? '#000000' : '#D4D4D4', // Shiki default fg per scheme
    },
  });
