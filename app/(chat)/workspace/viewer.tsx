/**
 * FileViewerScreen (route: `/(chat)/workspace/viewer`) — mobile port of Amplify's
 * EditorPanel file surface (read-only; z.ai has no client write endpoint — review-3d §4).
 *
 * Anatomy:
 *   · header: back + FileBreadcrumb-style path (segments, file icon on last)
 *     + download button (Windows affordance #3 — the open file downloads via
 *     the cache-dir + share-sheet pipeline) + copy button
 *   · body: Shiki token rendering via lib/highlight.ts (dark-plus/light-plus
 *     — scheme-aware, R-Dev2 pipeline), line numbers, horizontal pan for long
 *     lines; .csv files render as a parsed table (CsvView — A11 finding 5);
 *     grammar resolution via langForFile (A11 finding 4 — special filenames
 *     + ~90-extension table, shared with lib/highlight)
 *
 * Data: R8 `POST /workspaces/files/content` {chatId, rev:"HEAD", filepath}
 * (R8 §4.3) — [WAVE63] ONE bounded fetch (fetchWorkspaceEntry): the raw bytes
 * + Content-Type, abort timer armed through the BODY read (the old
 * fetchFileContent pipeline's timer died at headers → stalled bodies hung the
 * viewer spinner forever — Windows commit d3cf144 fixed the same class).
 * Classification is LOCAL (Windows viewer-screen.tsx:202-272):
 *   · SVG forced down the image path even when served text/xml (re-stamped
 *     image/svg+xml — react-native-svg renders the XML directly)
 *   · textual (text/*, json, xml) → text: html → WebView srcDoc-equivalent,
 *     latex → raw, .md → MarkdownRenderer (the repo's chat renderer), .csv →
 *     CsvView, everything else → Shiki code view (.ipynb rides here as
 *     highlighted JSON — the Windows NotebookViewer cell renderer is a
 *     desktop affordance; mobile keeps the honest code view)
 *   · binary kinds → image (expo-image + pinch zoom, cache file:// URI —
 *     ImageViewer), pdf (WebView over the cache file URI — iOS WKWebView
 *     renders PDFs natively; Android's WebView has no PDF engine, failures
 *     land on the notice + Download), audio/video/docx/pptx/xlsx/other →
 *     the VS Code binary-editor placeholder + a Download action (RN office/
 *     media rendering is out of scope — download-to-share is the honest
 *     equivalent affordance, Windows 0c1897e's pattern).
 *
 * Temp files: binary viewers render from a cache-dir file written by
 * workspace-downloads.writeCacheFile (the RN stand-in for Windows blob URLs)
 * and DELETED on path change / unmount — the Windows port revokes its blob
 * URLs the same way (viewer-screen.tsx:289-296).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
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
import { WebView } from 'react-native-webview';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { SvgXml } from 'react-native-svg';
import { DownloadIcon } from '@/components/icons/amplify-icons';
import { ScreenContainer } from '@/components/ScreenContainer';
import { highlightCode, langForFile, type HighlightToken } from '@/lib/highlight';
import { FileBreadcrumb } from '@/components/workbench/FileBreadcrumb';
import { CsvView, parseCsv, type CsvParseResult } from '@/components/workbench/CsvView';
import { ImageViewer } from '@/components/workbench/ImageViewer';
import {
  binaryKind as classifyBinaryKind,
  fetchWorkspaceEntry,
  isTextualContentType,
  type BinaryFileKind,
} from '@/components/workbench/workspace-api';
import {
  deleteCacheFile,
  downloadWorkspaceFile,
  writeCacheFile,
} from '@/components/workbench/workspace-downloads';
import { showToast, showErrorToast } from '@/lib/toast';
import { ErrorState, LoadingState } from '@/components/workbench/WorkspaceStates';
import { MarkdownRenderer } from '@/components/chat/markdown/MarkdownRenderer';
import { theme, resolveScheme, type ColorPalette, type SchemeName } from '@/constants/tokens';

/** The binary-kind vocabulary (Windows: NonNullable<FileContentResponse['blob']>
 *  — the content union's binary branch, exported as BinaryFileKind). */
type BinaryKind = BinaryFileKind;

/** A cache-dir temp file backing a binary viewer (Windows BlobPayload). */
interface MediaFile {
  uri: string;
  contentType: string;
}

/** Binary-kind display labels (the Windows placeholder title family). */
const KIND_LABELS: Record<BinaryKind, string> = {
  image: 'Image',
  audio: 'Audio file',
  video: 'Video',
  pdf: 'PDF document',
  xlsx: 'Excel workbook',
  csv: 'CSV file',
  docx: 'Word document',
  pptx: 'PowerPoint presentation',
  'not supported': 'Binary file',
};

/** Cache-file name for a viewed binary — unique per chat+path so two opened
 *  files never collide in the cache dir, sanitized through the downloads
 *  helper's rules (no separators/traversal). */
function tempFileName(chatId: string, filepath: string): string {
  const safe = filepath.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-80);
  return `wbv-${chatId.replace(/[^a-zA-Z0-9._-]+/g, '_')}-${safe}`;
}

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
  // Markdown special case: .md/.markdown source through the repo's renderer.
  const [markdownSource, setMarkdownSource] = useState<string | null>(null);
  // CSV special case (A11 finding 5): .csv served as text → parsed grid + table.
  const [csv, setCsv] = useState<CsvParseResult | null>(null);
  // HTML special case: rendered inside a WebView (srcDoc-equivalent).
  const [htmlSource, setHtmlSource] = useState<string | null>(null);
  // SVG special case: react-native-svg renders the XML text directly (no
  // temp file — the re-stamped image/svg+xml source).
  const [svgSource, setSvgSource] = useState<string | null>(null);

  // Binary-kind state: which kind the file is + the cache temp file for the
  // image/PDF viewers (audio/video/office keep null → notice + Download).
  const [binaryKind, setBinaryKind] = useState<BinaryKind | null>(null);
  const [mediaFile, setMediaFile] = useState<MediaFile | null>(null);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [imageMetrics, setImageMetrics] = useState<{ width: number; height: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Download affordance #3 (user directive): the open file downloads directly.
  const [downloading, setDownloading] = useState(false);

  // USER DIRECTIVE ("highlight of all the file types as in code highlight"):
  // the shared lib/highlight resolver — special filenames then a comprehensive
  // extension table (A11 finding 4; replaces the 11-entry local map).
  const lang = useMemo(() => langForFile(filepath), [filepath]);

  // Special-case file kinds the text path intercepts (Windows viewer-screen
  // :168-171 — notebook has no mobile cell renderer, it rides the code view).
  const isMarkdown = /\.(md|markdown|mdx)$/i.test(filepath);
  const isCsv = /\.csv$/i.test(filepath);
  const isHtml = /\.(html?|xhtml)$/i.test(filepath);

  // Scheme-aware Shiki theme (A11 finding 6): light-plus on the light scheme
  // so token colors stay legible against the scheme-aware chrome. Both themes
  // are registered by lib/highlight's singleton.
  const shikiTheme = scheme === 'light' ? 'light-plus' : 'dark-plus';
  const codeFgDefault = scheme === 'light' ? '#000000' : '#D4D4D4';

  const load = useCallback(() => {
    if (!chatId || !filepath) return;
    let cancelled = false;
    // [ROUND 15] React-Query signal parity: abort the in-flight
    // files/content fetch when the viewer unmounts / the path changes
    // (the web client has NO timeout on this call — only the query
    // signal; fetchWorkspaceEntry adds a 5-minute last-resort stall
    // guard so a dead stream can never spin forever).
    const controller = new AbortController();
    // Async body: setState happens after a microtask yield, never synchronously in the
    // effect body (react-hooks/set-state-in-effect).
    void (async (): Promise<void> => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError(null);
      setTokens(null);
      setRawText(null);
      setMarkdownSource(null);
      setCsv(null);
      setHtmlSource(null);
      setSvgSource(null);
      setBinaryKind(null);
      setMediaFile(null);
      setPdfFailed(false);
      setImageMetrics(null);

      try {
        // [WAVE63 → ROUND 15] ONE fetch — raw bytes + Content-Type,
        // caller-abortable (signal) + 5-min stall guard (the old 60s cap
        // killed slow-but-live sandbox reads; the real web client has NO
        // timeout on this call — prod-fe-1.1.103 fM).
        const entry = await fetchWorkspaceEntry(chatId, filepath, workspaceId, {
          signal: controller.signal,
        });
        if (cancelled) return;
        const { bytes, contentType } = entry;

        // ── Local classification (the old fetchFileContent branches) ──
        // SVG is forced down the image path even when the server serves it
        // as text/xml — the MIME is re-stamped so the viewer renders it.
        const ext = filepath.split('.').pop()?.toLowerCase() ?? '';
        const isSvg = ext === 'svg';
        const textual = !isSvg && isTextualContentType(contentType);

        if (textual) {
          const content = new TextDecoder().decode(bytes);
          if (cancelled) return;
          // HTML special case: WebView srcDoc-equivalent so scripts/CSS run.
          if (contentType.includes('html') || isHtml) {
            setHtmlSource(content);
            setRawText(content);
            return;
          }
          // Latex (kept as raw text — KaTeX file rendering is deferred).
          if (
            contentType.includes('latex') ||
            contentType.includes('x-latex') ||
            /\.latex$|\.tex$/i.test(filepath)
          ) {
            setRawText(content);
            return;
          }
          // Markdown special case: render through the repo's chat renderer.
          if (isMarkdown) {
            setMarkdownSource(content);
            setRawText(content);
            return;
          }
          // CSV special case: .csv served as text — parse + render a table.
          if (isCsv) {
            setRawText(content);
            setCsv(parseCsv(content));
            return;
          }
          // Everything textual (.ipynb included — JSON code view) → Shiki.
          setRawText(content);
          if (lang !== 'plaintext') {
            const t = await highlightCode(content, lang, shikiTheme);
            if (cancelled) return;
            setTokens(t);
          }
        } else {
          // Binary: classify locally; image/pdf materialize a cache temp file
          // (the blob-URL stand-in). SVG renders via react-native-svg — no
          // temp file needed.
          const kind = classifyBinaryKind(isSvg ? 'image/svg+xml' : contentType, filepath);
          // [ROUND 15] Empty-body guard — a 0-byte "image" response (dead
          // sandbox read) reports honestly instead of rendering a broken
          // image (Windows parity).
          if (kind === 'image' && bytes.byteLength === 0) {
            setError(
              'The workspace returned an empty file — the sandbox may be waking up. Retry in a moment.',
            );
            return;
          }
          setBinaryKind(kind);
          if (kind === 'image' && isSvg) {
            setSvgSource(new TextDecoder().decode(bytes));
          } else if (kind === 'image' || kind === 'pdf') {
            const uri = await writeCacheFile(bytes, tempFileName(chatId, filepath));
            if (cancelled) {
              void deleteCacheFile(uri);
              return;
            }
            setMediaFile({ uri, contentType: isSvg ? 'image/svg+xml' : contentType });
          }
          // audio/video/docx/pptx/xlsx/'not supported' → the notice card +
          // Download action (bytes stay unused — same UX as the Windows
          // placeholder, one fetch).
        }
      } catch (err: unknown) {
        // [ROUND 15] Caller-aborted fetches (unmount / path change) are
        // silent — React Query signal parity. Only real errors surface.
        if (err instanceof Error && err.name === 'AbortError' && controller.signal.aborted) {
          return;
        }
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the file.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [chatId, filepath, workspaceId, lang, isMarkdown, isCsv, isHtml, shikiTheme]);

  useEffect(() => {
    const cleanup = load();
    return cleanup;
  }, [load]);

  // Delete the temp cache file on path change / unmount — the Windows port
  // revokes its blob URLs in the same spot (viewer-screen.tsx:289-296). The
  // cleanup closes over the PREVIOUS mediaFile, so a newly opened file never
  // deletes its own bytes.
  useEffect(() => {
    return () => {
      if (mediaFile) void deleteCacheFile(mediaFile.uri);
    };
  }, [mediaFile]);

  const handleCopy = useCallback(() => {
    const content = rawText ?? '';
    if (!content) return;
    Clipboard.setString(content); // RN core Clipboard (deprecated but present in 0.86)
    Alert.alert('Copied', `${filepath} copied to clipboard.`);
  }, [rawText, filepath]);

  /** Download affordance #3 — save the open file (text AND binary kinds; the
   *  content endpoint streams the raw bytes). Toast copy mirrors the Windows
   *  handleDownload (viewer-screen.tsx:326-335). */
  const handleDownload = useCallback(() => {
    if (!chatId || !filepath || downloading) return;
    setDownloading(true);
    showToast({ variant: 'default', label: 'Downloading…', description: filepath.split('/').pop() ?? filepath });
    downloadWorkspaceFile(chatId, filepath, workspaceId)
      .then((name) => {
        showToast({ variant: 'success', label: 'Download ready', description: name });
      })
      .catch((err: unknown) => showErrorToast(err, 'Download failed'))
      .finally(() => setDownloading(false));
  }, [chatId, filepath, workspaceId, downloading]);

  /** Header subtitle — image carries the VS Code sizeStatusBarEntry parity
   *  (`image · W×H`; the zoom label is desktop status-bar chrome). */
  const subtitle = useMemo(() => {
    if (binaryKind === 'image' && imageMetrics) {
      return `image · ${imageMetrics.width}×${imageMetrics.height}`;
    }
    if (csv) return `csv · ${csv.rows.length + csv.moreRows} rows`;
    if (markdownSource != null) return 'markdown · rendered';
    if (htmlSource != null) return 'html · rendered';
    return lang === 'plaintext' ? 'file' : `${lang} · read-only`;
  }, [binaryKind, imageMetrics, csv, markdownSource, htmlSource, lang]);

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
          <Text style={styles.subtitle}>{subtitle}</Text>
        </View>
        {/* Download affordance #3 (user directive): save the open file. */}
        <Pressable
          onPress={handleDownload}
          hitSlop={10}
          disabled={!chatId || !filepath || downloading}
          style={styles.headerBtn}
          accessibilityLabel="Download file"
        >
          {downloading ? (
            <ActivityIndicator size="small" color={c.elements.loaderProgress} />
          ) : (
            <DownloadIcon size={18} color={chatId && filepath ? c.muted : c.separator} />
          )}
        </Pressable>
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
      ) : htmlSource != null ? (
        // HTML special case: WebView html source (the RN srcDoc equivalent —
        // scripts/CSS run, no app-origin access).
        <WebView
          source={{ html: htmlSource }}
          style={styles.iframe}
          originWhitelist={['*']}
          javaScriptEnabled
        />
      ) : markdownSource != null && isMarkdown ? (
        <ScrollView style={styles.markdownScroll}>
          <MarkdownRenderer content={markdownSource} />
        </ScrollView>
      ) : csv ? (
        <CsvView grid={csv.rows} moreRows={csv.moreRows} charCapped={csv.charCapped} />
      ) : svgSource != null && binaryKind === 'image' ? (
        <ScrollView contentContainerStyle={styles.svgCanvas} maximumZoomScale={4} minimumZoomScale={1}>
          <SvgXml
            xml={svgSource}
            onError={() => {
              // Malformed XML → the honest notice + Download (never garbage).
              setSvgSource(null);
              setBinaryKind('not supported');
            }}
          />
        </ScrollView>
      ) : binaryKind === 'image' && mediaFile ? (
        <ImageViewer uri={mediaFile.uri} contentType={mediaFile.contentType} onMetrics={setImageMetrics} />
      ) : binaryKind === 'pdf' && mediaFile && !pdfFailed ? (
        // PDF: iOS WKWebView renders file PDFs natively; Android's WebView
        // has no PDF engine — failures land on the notice + Download below.
        <WebView
          source={{ uri: mediaFile.uri }}
          style={styles.iframe}
          originWhitelist={['*']}
          allowFileAccess
          startInLoadingState
          renderLoading={() => <LoadingState label="Loading PDF…" />}
          onError={() => setPdfFailed(true)}
          onRenderProcessGone={() => setPdfFailed(true)}
          onHttpError={() => setPdfFailed(true)}
        />
      ) : binaryKind ? (
        <BinaryNotice
          kind={binaryKind}
          onDownload={handleDownload}
          downloading={downloading}
        />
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

/** [Task 4-a + Windows 0c1897e] Unsupported-binary placeholder — VS Code's
 *  binary editor message (binaryEditor.ts:62-78) with a Download action
 *  (Windows: "our workbench has no remote-binary text editor, so the honest
 *  equivalent affordance is Download"). Used for audio/video (no media
 *  pipeline on RN), office docs (docx/pptx/xlsx — full office rendering NOT
 *  required) and 'not supported' kinds. */
function BinaryNotice({
  kind,
  onDownload,
  downloading,
}: {
  kind: BinaryKind;
  onDownload: () => void;
  downloading: boolean;
}) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const styles = useMemo(() => noticeStyles(c), [c]);
  const isOffice = kind === 'docx' || kind === 'pptx' || kind === 'xlsx';
  const isMedia = kind === 'audio' || kind === 'video';
  return (
    <View style={styles.card}>
      <Icon name="file-hidden" size={48} color={c.muted} />
      <Text style={styles.title}>{KIND_LABELS[kind]}</Text>
      <Text style={styles.hint}>
        {kind === 'not supported'
          ? 'The file is not displayed in the text editor because it is either binary or uses an unsupported text encoding.'
          : isMedia
            ? 'This media format cannot play inside the app. Download it to open it in your player or save it to Files.'
            : isOffice
              ? 'Office documents are not rendered inside the app. Download it to open it in another app or save it to Files.'
              : 'This file cannot be previewed inside the app.'}
      </Text>
      <Pressable
        onPress={downloading ? undefined : onDownload}
        accessibilityRole="button"
        accessibilityLabel="Download file"
        disabled={downloading}
        style={({ pressed }) => [styles.downloadBtn, pressed && { opacity: 0.7 }]}
      >
        {downloading ? (
          <ActivityIndicator size="small" color={c.foreground} />
        ) : (
          <>
            <DownloadIcon size={16} color={c.foreground} />
            <Text style={styles.downloadText}>Download</Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

const noticeStyles = (c: ColorPalette) =>
  StyleSheet.create({
    card: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40, gap: 10 },
    title: { color: c.foreground, fontSize: 14, fontWeight: '400', textAlign: 'center' },
    hint: {
      color: c.muted,
      fontSize: 13,
      textAlign: 'center',
      lineHeight: 18,
      maxWidth: 450,
    },
    downloadBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 6,
      height: 44,
      paddingHorizontal: 18,
      borderRadius: 10,
      backgroundColor: c.elements.ctaBackground,
    },
    downloadText: { color: c.foreground, fontSize: 13, fontWeight: '600' },
  });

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
    // HTML/PDF WebView fills the body (Windows iframe parity — white canvas).
    iframe: { flex: 1, backgroundColor: '#ffffff' },
    markdownScroll: { flex: 1, backgroundColor: c.background },
    svgCanvas: {
      flexGrow: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 16,
      backgroundColor: c.background,
    },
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
