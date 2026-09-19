/**
 * CodeBlock — React Native port of Amplify's chat CodeBlock.tsx
 * (Amplify/app/components/chat/CodeBlock.tsx + CodeBlock.module.scss).
 *
 * Exact anatomy per the build order:
 *   ┌──────────────────────────────────────────┐
 *   │ typescript                        [⧉]    │ ← language label bar + copy button
 *   ├──────────────────────────────────────────┤
 *   │ const x = 1;   ← Shiki dark-plus tokens  │ ← lib/highlight.ts highlightCode()
 *   └──────────────────────────────────────────┘
 *
 * Amplify parity map:
 *   - Shiki `codeToHtml(code, { lang, theme: 'dark-plus' })` → here
 *     `highlightCode(code, lang)` from lib/highlight.ts returns dark-plus
 *     ThemedToken[][] via the native Oniguruma engine (R-Dev2 Tier 1); the
 *     leaf renderer is <Text> spans instead of dangerouslySetInnerHTML.
 *   - Copy button: Amplify hover-reveals a `bg-accent-500` clipboard chip
 *     with a 2s "Copied" state (CodeBlock.tsx:23-35). Mobile has no hover →
 *     persistent bar chip. Round 40: copies via expo-clipboard (lib/
 *     native-caps copyText) + a compact "Copied" pill — the old Share-sheet
 *     fallback is GONE (user: "should directly copy it").
 *   - Height-stable fallback: while tokens are not ready (first paint /
 *     streaming growth) the raw code renders in mono — the same anti-jump
 *     role as Amplify's `<pre class="shiki fallback">` (CodeBlock.tsx:84-95).
 *   - Streaming: while the fence is OPEN and the message is still streaming,
 *     highlighting is debounced (250ms trailing) so per-token growth doesn't
 *     re-run the tokenizer every flush; once the fence closes the highlight
 *     is exact.
 *
 * Token memoization: results are cached per `${lang}::${code}` in a
 * module-level LRU-ish Map (Amplify keeps html per code via the effect
 * dependency — same keying, one level deeper for cross-message reuse).
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { InteractionManager, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { copyText } from '@/lib/native-caps';
import { showMiniToast } from '@/lib/toast';
import { highlightCode, type HighlightToken } from '@/lib/highlight';
import { theme, resolveScheme, primitives, fonts, typography, type ColorPalette } from '@/constants/tokens';
import { normalizeLang } from './parser';

// Shiki dark-plus surface: lib/highlight.ts loads only the dark-plus theme
// (static import, Metro-safe), so the code BODY keeps the VS Code Dark+
// surface in both light and dark app themes (documented follow-up: add
// light-plus there to theme the body with the app). The bar/border/accent/
// label CHROME below is theme-aware via makeStyles().
const CODE_BG = '#1e1e1e'; // leaf: Shiki dark-plus background

const SHIKI_ITALIC = 1; // shiki FontStyle.Italic
const SHIKI_BOLD = 2; // shiki FontStyle.Bold
const SHIKI_UNDERLINE = 4; // shiki FontStyle.Underline

/** Token cache shared across every message row. Bounded to keep memory sane.
 *  THE ANTI-FLASH CONTRACT (user: "code blocks are unrendered when not
 *  visible — highlight removed then re-applied"): FlatList windowing
 *  unmounts rows on scroll; on remount the component's state starts at
 *  null and the async effect repainted the PLAIN fallback for a frame
 *  before colors returned. The initializer now reads the cache
 *  SYNCHRONOUSLY — a remounted block paints its tokens in the first
 *  commit, no plain-text flash, no re-highlight work. */
const tokenCache = new Map<string, HighlightToken[][]>();
const CACHE_MAX = 600;

function cachePeek(key: string): HighlightToken[][] | undefined {
  // Read-only lookup for render-time use (pure — no recency mutation, no
  // stale writes). The async path refreshes order via cacheSet on completion.
  return tokenCache.get(key);
}

function cacheSet(key: string, value: HighlightToken[][]) {
  tokenCache.set(key, value);
  if (tokenCache.size > CACHE_MAX) {
    // evict oldest
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
}

export interface CodeBlockProps {
  code: string;
  /** Fence info-string language (already lowercased by the parser). */
  lang?: string;
  /** Fence has its closing ``` yet? (parser output) */
  closed?: boolean;
  /** The enclosing assistant message is still streaming. */
  streaming?: boolean;
}

function CodeBlockImpl({ code, lang = 'plaintext', closed = true, streaming = false }: CodeBlockProps) {
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const c = theme(scheme);
  const styles = useMemo(() => makeStyles(c), [c]);
  const effectiveLang = normalizeLang(lang);
  const cacheKey = `${effectiveLang}::${code}`;

  // Highlighting is worthwhile once the fence closed, or whenever the
  // message finished streaming (even a truncated final fence gets colors —
  // Amplify highlights whatever code it has once html resolves).
  const shouldHighlight = closed || !streaming;

  // ANTI-FLASH (user: "code blocks are unrendered when not visible —
  // highlight removed then re-applied"): FlatList windowing unmounts rows
  // on scroll; the old code restarted at null state and repainted the PLAIN
  // fallback for a frame before colors returned. Now the tokens are DERIVED:
  //   tokens = (state for this exact code) ?? (module cache peek)
  // so a remount paints its cached tokens in the FIRST commit — no
  // setState-in-effect, no plain-text flash, no re-highlight work.
  const [highlighted, setHighlighted] = useState<{ key: string; tokens: HighlightToken[][] } | null>(null);
  const tokens: HighlightToken[][] | null = !shouldHighlight
    ? null
    : highlighted?.key === cacheKey
      ? highlighted.tokens
      : cachePeek(cacheKey) ?? null;

  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!shouldHighlight) return;
    if (cachePeek(cacheKey)) return; // render already picked the cache up
    let cancelled = false;
    let idle: { cancel: () => void } | null = null;
    // Trailing debounce while an open fence grows during streaming.
    const delay = !closed && streaming ? 250 : 0;
    const timer = setTimeout(() => {
      // Cache misses run AFTER interactions settle (scroll gestures, stream
      // flushes) — the native Oniguruma tokenizer is JSI/C++ (off-JS-UI
      // regex execution) but the await + span tree still cost frames, so
      // cold highlighting never competes with an active gesture.
      const task = () => {
        highlightCode(code, effectiveLang)
          .then((result) => {
            if (cancelled) return;
            cacheSet(cacheKey, result);
            setHighlighted({ key: cacheKey, tokens: result });
          })
          .catch(() => {
            // highlightCode already falls back to plain lines internally
          });
      };
      const interactionHandle = InteractionManager.runAfterInteractions(task);
      idle = { cancel: () => interactionHandle.cancel() };
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      idle?.cancel();
    };
  }, [cacheKey, shouldHighlight, closed, streaming, code, effectiveLang]);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  const copyToClipboard = () => {
    if (copied || !code) return;
    // Round 40 (user: "instead of making a copy it uses expo Share... should
    // directly copy it"): REAL clipboard copy + the compact success pill
    // (the loading-variant look). No OS share sheet anywhere.
    void copyText(code).then((ok) => {
      if (!ok) {
        showMiniToast('Copy unavailable — update the app', 'error');
        return;
      }
      setCopied(true);
      showMiniToast('Copied');
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000); // Amplify: 2s copied state
    });
  };

  return (
    <View style={styles.container}>
      {/* Language label bar + copy button (mobile form of the hover overlay).
          The invisible full-bar Pressable gives the affordance a ≥44px wide
          tap target (RULES.md accessibility) without inflating the 36px bar. */}
      <View style={styles.bar}>
        <Text style={styles.lang} numberOfLines={1}>
          {effectiveLang === 'plaintext' ? 'text' : effectiveLang}
        </Text>
        <View pointerEvents="none" style={styles.copyHit}>
          <View style={[styles.copyChip, copied && styles.copyChipCopied]}>
            <MaterialCommunityIcons
              name={copied ? 'check' : 'clipboard-text'}
              size={16}
              color={c.accentForeground}
            />
          </View>
          {copied && <Text style={styles.copiedLabel}>Copied</Text>}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy code"
          onPress={copyToClipboard}
          style={StyleSheet.absoluteFill}
        />
      </View>

      {/* Code body — horizontal scroll (pre { overflow-x: auto }) */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.codeContent}
      >
        {tokens ? (
          <View>
            {tokens.map((line, li) => (
              <Text key={li} style={styles.codeLine}>
                {line.length === 0 ? (
                  ' '
                ) : (
                  line.map((tok, ti) => (
                    <Text
                      key={ti}
                      style={{
                        color: tok.color || '#d4d4d4', // leaf: Shiki dark-plus default token color
                        fontWeight: tok.fontStyle && tok.fontStyle & SHIKI_BOLD ? 'bold' : undefined,
                        fontStyle: tok.fontStyle && tok.fontStyle & SHIKI_ITALIC ? 'italic' : undefined,
                        textDecorationLine:
                          tok.fontStyle && tok.fontStyle & SHIKI_UNDERLINE ? 'underline' : 'none',
                      }}
                    >
                      {tok.content}
                    </Text>
                  ))
                )}
                {'\n'}
              </Text>
            ))}
          </View>
        ) : (
          // Height-stable fallback (Amplify CodeBlock <pre> fallback comment)
          <Text style={[styles.codeLine, styles.codePlain]}>{code || ' '}</Text>
        )}
      </ScrollView>
    </View>
  );
}

function makeStyles(c: ColorPalette) {
  return StyleSheet.create({
    container: {
      backgroundColor: CODE_BG, // leaf — see the note above CODE_BG
      borderRadius: 8, // pre { border-radius: 8px }
      overflow: 'hidden',
    },
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.elements.messagesCodeBackground,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
      height: 36,
      paddingLeft: 12,
    },
    lang: {
      flex: 1,
      fontFamily: fonts.mono,
      fontSize: 11,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      color: c.muted,
    },
    copyHit: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingRight: 6,
    },
    copyChip: {
      width: 28,
      height: 28,
      borderRadius: 6,
      backgroundColor: c.chatAccent,
      alignItems: 'center',
      justifyContent: 'center',
    },
    copyChipCopied: {
      backgroundColor: primitives.accent[600], // copied state — accent shade 600
    },
    copiedLabel: {
      fontSize: 12,
      color: c.muted,
      marginLeft: 6,
    },
    codeContent: {
      paddingVertical: 16, // pre { padding: 16px 14px }
      paddingHorizontal: 14,
      minWidth: '100%',
    },
    codeLine: {
      fontFamily: fonts.mono,
      fontSize: typography.code.fontSize,
      // User report: "reduce the space threshold in codeblocks — rowspace is
      // quite gapped". 20 → 18 (≈1.38× of the 13px mono face; the Shiki web
      // <pre> reads tighter than the old 1.54× rhythm).
      lineHeight: 18,
      color: '#d4d4d4', // leaf: Shiki dark-plus default token color
    },
    codePlain: {
      color: '#d4d4d4', // leaf: Shiki dark-plus default token color
    },
  });
}

export const CodeBlock = memo(
  CodeBlockImpl,
  (a, b) => a.code === b.code && a.lang === b.lang && a.closed === b.closed && a.streaming === b.streaming,
);
