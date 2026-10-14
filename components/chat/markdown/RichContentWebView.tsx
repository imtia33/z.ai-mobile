/**
 * RichContentWebView — KaTeX math, Mermaid diagrams and Chart.js charts for
 * the chat markdown body, rendered inside ONE transparent auto-height WebView
 * per block (react-native-webview 13.16.1 — native module ships in the dev
 * build, safe to import).
 *
 * [FORM] Task 29-b. The RN <Text> tree cannot host KaTeX/Mermaid/Chart output,
 * so each rich block gets a small web page whose body is transparent (the
 * bubble surface shows through — dark-first Rule 5) and whose height is
 * measured in-page and posted back via window.ReactNativeWebView.postMessage.
 *
 * Safety: the user source is embedded with `const SRC = ${JSON.stringify(s)};`
 * (never raw string-concat) with `<`/`>`/line-separator escapes so the payload
 * cannot break out of the <script> tag; DOM injection uses textContent
 * assignment (no HTML parsing) and Chart configs are JSON.parse'd in-page
 * (new Function fallback) inside a try/catch that reports failures.
 *
 * Failure policy: WebView onError/onHttpError/onLoadingError/onRenderProcessGone
 * or an in-page error post → a plain-text fallback (raw source, monospace,
 * muted, line-capped) instead of a blank box or a crash.
 *
 * CDN (pinned): KaTeX 0.16.11 (css + katex.min.js + contrib/auto-render.min.js),
 * mermaid 10.9.1 UMD, Chart.js 4.4.1 UMD — jsdelivr, OS-level HTTP cache makes
 * repeat blocks cheap. First network miss needs connectivity (documented).
 *
 * Memoization: memo on (kind, source, isDark, textColor, mutedColor, fontSize)
 * — completed messages never re-mount their WebViews. The Chart.js grid ink
 * is derived in-component from theme(scheme) (correlates 1:1 with isDark).
 *
 * Mount deferral + VIEWPORT GATE (perf round; user directive: "the webview
 * opens in bg only when we need the captcha token, not every time open"):
 * a WebView cold-start is the most expensive thing a row can mount (native
 * view spawn + CDN scripts + a full browser context). Opening a math-heavy
 * old chat used to spawn one WebView per rich block for EVERY row in the
 * message window — including rows several screens off-screen. Two-stage
 * gate now: (1) interactions settle (InteractionManager — never during the
 * history swap-burst), (2) the block measures itself against the window
 * (lib/viewport-signal scroll ticks) and spawns ONLY once its layout
 * position is within the spawn margin of the viewport. The placeholder +
 * spinner already hold the layout while unspawned, so a late spawn is
 * layout-neutral; once spawned it stays spawned (the message window
 * unmounts the whole row when it leaves MESSAGE_WINDOW, so spawned
 * WebViews stay bounded).
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions,
  InteractionManager,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import { Spinner } from 'heroui-native';
import { WebView } from 'react-native-webview';

import { theme, resolveScheme, fonts } from '@/constants/tokens';
import { subscribeViewportSignal } from '@/lib/viewport-signal';


export type RichContentKind = 'math' | 'math-inline' | 'mermaid' | 'chart';

export interface RichContentWebViewProps {
  kind: RichContentKind;
  /** math/math-inline: raw markdown including math delimiters (auto-render
   *  consumes them). mermaid: diagram definition. chart: Chart.js config. */
  source: string;
  isDark: boolean;
  /** Theme text color — body color inside the page + Chart defaults. */
  textColor: string;
  /** Theme muted color — used by the plain-text fallback. */
  mutedColor: string;
  /** Font-size override for math-inline (headings/list items match their RN
   *  size). Defaults: math 16px, math-inline 14px. */
  fontSize?: number;
}

// ─── Constants ───────────────────────────────────────────────────────────

const KATEX_VERSION = '0.16.11';
const MERMAID_VERSION = '10.9.1';
const CHART_VERSION = '4.4.1';
const CDN = 'https://cdn.jsdelivr.net/npm';

/** Height clamp (task spec): measured page height is pinned into [28, 480].
 *  NOTE: a long math-inline paragraph clips at 480 (no scroll) — accepted
 *  trade-off for stream-height stability; follow-up if it bites in practice. */
const MIN_HEIGHT = 28;
const MAX_HEIGHT = 480;
const CHART_BOX_H = 240;

/** Placeholder height while the first measurement is pending (per kind). */
const PLACEHOLDER_HEIGHT: Record<RichContentKind, number> = {
  math: 44,
  'math-inline': MIN_HEIGHT,
  mermaid: 72,
  chart: CHART_BOX_H,
};

const DEFAULT_FONT_SIZE: Record<RichContentKind, number> = {
  math: 16,
  'math-inline': 14,
  mermaid: 14,
  chart: 12,
};

const BODY_FONT_STACK = "-apple-system,'Roboto','Segoe UI',system-ui,sans-serif";

// ─── HTML assembly ───────────────────────────────────────────────────────

/** JSON-encode the user source for a <script> payload. JSON.stringify first
 *  (task contract), then escape `<`/`>`/U+2028/U+2029 so the string can never
 *  terminate the script tag or inject markup. */
function scriptSafeJson(value: string): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** In-page error reporter (declared before the CDN scripts). */
const ERROR_HELPER =
  'function __postError(m){try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(JSON.stringify({type:"error",message:String(m)}))}catch(e){}}';

/** Auto-height: measure document.body and post {type:'height',h}. Kicks on
 *  load + delayed retries (font/diagram settle) and a ResizeObserver catches
 *  late layout changes (KaTeX web fonts, mermaid async svg). */
const HEIGHT_SCRIPT = `
(function () {
  var last = -1;
  function send() {
    try {
      var b = document.body;
      if (!b || !window.ReactNativeWebView) return;
      var h = Math.ceil(b.getBoundingClientRect().height);
      if (h > 0 && Math.abs(h - last) > 1) {
        last = h;
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'height', h: h }));
      }
    } catch (e) {}
  }
  function kick() { send(); setTimeout(send, 80); setTimeout(send, 300); setTimeout(send, 900); }
  if (document.readyState === 'complete') { kick(); } else { window.addEventListener('load', kick); }
  if (window.ResizeObserver) { try { new ResizeObserver(function () { send(); }).observe(document.body); } catch (e) {} }
})();
`;

/** [DIAGRAM-THEME-FIX] (desktop 66d9b2d RichContent.tsx:164-169, injected at
 *  :272): Mermaid 10.9.1's dark theme still paints the gantt section bands
 *  with LIGHT fills (.section0 olive hsl(53,29%,58%), .section2 beige
 *  #EAE8D9 — full-width bands that read as a fixed WHITE box on the themed
 *  bubble; verified against the pinned CDN build). Force the even bands onto
 *  the theme's own dark band scheme — the odd bands (.section1/3) already use
 *  #333 @ 20%; the evens get the same #333 at a slightly higher alpha so
 *  section alternation survives. Page-level `!important` beats the SVG's
 *  scoped (non-important) rules. Light scheme keeps mermaid's pastel bands —
 *  correct on a light bubble. */
const MERMAID_DARK_SECTION_FIX = `
svg .section0, svg .section2, svg .section4, svg .section6,
svg .section8, svg .section10, svg .section12 {
  fill: #333 !important;
  opacity: 0.32 !important;
}`;

function buildHtml(
  kind: RichContentKind,
  source: string,
  isDark: boolean,
  textColor: string,
  fontSize: number,
  gridColor: string,
): string {
  const SRC = scriptSafeJson(source);

  const head: string[] = [];
  const appHtml =
    kind === 'chart'
      ? `<div class="chart-box"><canvas id="chart"></canvas></div>`
      : kind === 'mermaid'
        ? `<div id="app" class="mermaid"></div>`
        : `<div id="app"></div>`;

  const runtime: string[] = [`const SRC = ${SRC};`];

  if (kind === 'math' || kind === 'math-inline') {
    head.push(
      `<link rel="stylesheet" href="${CDN}/katex@${KATEX_VERSION}/dist/katex.min.css">`,
      `<script src="${CDN}/katex@${KATEX_VERSION}/dist/katex.min.js"></script>`,
      `<script src="${CDN}/katex@${KATEX_VERSION}/dist/contrib/auto-render.min.js"></script>`,
    );
    runtime.push(
      `document.getElementById('app').textContent = SRC;`,
      `try {
  renderMathInElement(document.getElementById('app'), {
    delimiters: [
      { left: '$$', right: '$$', display: true },
      { left: '\\\\[', right: '\\\\]', display: true },
      { left: '\\\\(', right: '\\\\)', display: false },
      { left: '$', right: '$', display: false }
    ],
    throwOnError: false
  });
} catch (e) { __postError(e && e.message || e); }`,
    );
  } else if (kind === 'mermaid') {
    // textContent is set BEFORE mermaid executes/run() so the loader always
    // sees the definition; startOnLoad hooks window load (task spec).
    head.push(`<script src="${CDN}/mermaid@${MERMAID_VERSION}/dist/mermaid.min.js"></script>`);
    runtime.push(
      `document.getElementById('app').textContent = SRC;`,
      `try {
  mermaid.initialize({ startOnLoad: true, theme: ${isDark ? "'dark'" : "'default'"}, securityLevel: 'loose' });
} catch (e) { __postError(e && e.message || e); }`,
    );
  } else {
    // chart — parse in-page (JSON first, new Function fallback for unquoted
    // keys), theme the defaults, mount. Parse failure → error → RN fallback.
    head.push(`<script src="${CDN}/chart.js@${CHART_VERSION}/dist/chart.umd.min.js"></script>`);
    runtime.push(`try {
  var cfg = (function () {
    try { return JSON.parse(SRC); } catch (e1) { return (new Function('return (' + SRC + ')'))(); }
  })();
  Chart.defaults.color = ${JSON.stringify(textColor)};
  Chart.defaults.borderColor = ${JSON.stringify(gridColor)};
  Chart.defaults.font.family = ${JSON.stringify(BODY_FONT_STACK)};
  new Chart(document.getElementById('chart'), cfg);
} catch (e) { __postError(e && e.message || e); }`);
  }

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<script>${ERROR_HELPER}</script>
<style>
html,body{margin:0;padding:0;background:transparent;overflow:hidden;}
body{padding:2px 0;color:${textColor};font-size:${fontSize}px;font-family:${BODY_FONT_STACK};-webkit-font-smoothing:antialiased;}
#app{white-space:pre-wrap;word-break:break-word;}
svg{max-width:100%;height:auto;}
.chart-box{position:relative;width:100%;height:${CHART_BOX_H}px;}
${kind === 'mermaid' && isDark ? MERMAID_DARK_SECTION_FIX : ''}
</style>
${head.join('\n')}
</head>
<body>
${appHtml}
<script>
${runtime.join('\n')}
</script>
<script>${HEIGHT_SCRIPT}</script>
</body>
</html>`;
}

// ─── Component ───────────────────────────────────────────────────────────

interface WebViewMessageLike {
  nativeEvent: { data: string };
}

function RichContentWebViewImpl({
  kind,
  source,
  isDark,
  textColor,
  mutedColor,
  fontSize,
}: RichContentWebViewProps) {
  const [height, setHeight] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  // Deferred + viewport-gated spawn: the WebView element mounts only after
  // interactions settle AND the block is near the viewport (see header note).
  // setState runs in async native callbacks — never synchronously in the
  // effect body (compiler constraint).
  const [webReady, setWebReady] = useState(false);
  const blockRef = useRef<View>(null);
  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    let lastMeasureAt = 0;
    let spawned = false;

    const isNearViewport = (x: number, y: number, w: number, h: number): boolean => {
      // A not-yet-laid-out (or detached) frame reports a zero rect — treat it
      // as "unknown", not "visible", and retry on the next scroll tick.
      if (w === 0 && h === 0) return false;
      const winH = Dimensions.get('window').height;
      const margin = winH * 0.75; // pre-spawn ~3/4 screen early for scroll-in smoothness
      return y + h >= -margin && y <= winH + margin;
    };

    const measureAndSpawn = () => {
      if (cancelled || spawned) return;
      const now = Date.now();
      if (now - lastMeasureAt < 120) return; // per-instance measure throttle
      lastMeasureAt = now;
      blockRef.current?.measureInWindow((x, y, w, h) => {
        if (cancelled || spawned) return;
        if (!isNearViewport(x, y, w, h)) return;
        spawned = true;
        unsubscribe?.();
        unsubscribe = null;
        setWebReady(true);
      });
    };

    const handle = InteractionManager.runAfterInteractions(() => {
      if (cancelled) return;
      measureAndSpawn();
      if (!cancelled && !spawned) {
        unsubscribe = subscribeViewportSignal(measureAndSpawn);
      }
    });
    return () => {
      cancelled = true;
      handle.cancel();
      unsubscribe?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Adjust-state-during-render (React's documented prop→state reset, compiler
  // safe): a new source is a new page, so a sticky failure is cleared to give
  // the reload a fresh chance. Height is KEPT across reloads to avoid a
  // spinner flash when a math-inline paragraph grows during streaming — the
  // next height message corrects it.
  const [prevSource, setPrevSource] = useState(source);
  if (prevSource !== source) {
    setPrevSource(source);
    setFailed(false);
  }

  const resolvedFontSize = fontSize ?? DEFAULT_FONT_SIZE[kind];
  // Chart.js grid-line ink — 25% separator, resolved from the sanctioned
  // palette here (the string is interpolated into the WebView HTML template
  // exactly like textColor above).
  const scheme = resolveScheme(useColorScheme());
  const gridColor = `${theme(scheme).separator}40`;
  const html = useMemo(
    () => buildHtml(kind, source, isDark, textColor, resolvedFontSize, gridColor),
    [kind, source, isDark, textColor, resolvedFontSize, gridColor],
  );

  // All state transitions happen in event handlers (compiler constraint —
  // no setState inside effects).
  const handleMessage = useCallback((event: WebViewMessageLike) => {
    try {
      const data = JSON.parse(event.nativeEvent.data) as { type?: string; h?: number };
      if (data.type === 'height' && typeof data.h === 'number' && Number.isFinite(data.h)) {
        const clamped = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(data.h)));
        setHeight((prev) => (prev === null || Math.abs(clamped - prev) > 1 ? clamped : prev));
      } else if (data.type === 'error') {
        setFailed(true);
      }
    } catch {
      // non-JSON message (console noise, devtools) — ignore
    }
  }, []);

  const markFailed = useCallback(() => setFailed(true), []);

  if (failed) {
    // Plain-text fallback: raw source, monospace, muted, line-capped.
    return (
      <View style={styles.fallback}>
        <Text style={[styles.fallbackText, { color: mutedColor }]} numberOfLines={12}>
          {source}
        </Text>
      </View>
    );
  }

  return (
    <View ref={blockRef} style={[styles.container, { height: height ?? PLACEHOLDER_HEIGHT[kind] }]}>
      {/* Deferred (webReady) + hidden (opacity 0) until the first height
          message lands so partial content never flashes behind the spinner. */}
      {webReady && (
        <WebView
          source={{ html }}
          javaScriptEnabled
          scrollEnabled={false}
          originWhitelist={['*']}
          setSupportMultipleWindows={false}
          backgroundColor="transparent"
          style={[styles.web, { opacity: height === null ? 0 : 1 }]}
          onMessage={handleMessage}
          onError={markFailed}
          onHttpError={markFailed}
          onLoadingError={markFailed}
          onRenderProcessGone={markFailed}
        />
      )}
      {height === null && (
        <View style={styles.loading} pointerEvents="none">
          <Spinner size="sm" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    overflow: 'hidden',
  },
  web: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  loading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallback: {
    width: '100%',
    paddingVertical: 6,
  },
  fallbackText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 17,
  },
});

export const RichContentWebView = memo(
  RichContentWebViewImpl,
  (a, b) =>
    a.kind === b.kind &&
    a.source === b.source &&
    a.isDark === b.isDark &&
    a.textColor === b.textColor &&
    a.mutedColor === b.mutedColor &&
    a.fontSize === b.fontSize,
);
