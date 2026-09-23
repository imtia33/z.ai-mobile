/**
 * CaptchaModal v4 — Aliyun CAPTCHA challenge on the MINIMAL engine page.
 *
 * v4 (perf round): the WebView no longer loads the real chat.z.ai SPA —
 * it renders the ~200-byte MINIMAL_CAPTCHA_HTML local document with baseUrl
 * https://chat.z.ai. Origin parity is preserved (session cookie injection,
 * cookie harvest, localStorage, the SDK's chat scene id), but the site's
 * React app/markdown rendering never runs (the double web-render memory
 * hog). The SDK builds its own popup DOM on the empty body; the branded
 * overlay below covers the (always blank underneath) page anyway.
 *
 * v3 (session parity + visible-state UX):
 *   - The WebView mounts only after the app JWT resolves, and injects it as
 *     the `token` cookie at document-start (buildBridgeJS) — the mint session
 *     becomes the SAME session the retrying chat request identifies as. The
 *     live-forensic root cause of "Captcha verification failed" was the
 *     mint/send session mismatch: the web always solves and sends in one
 *     browser. Page cookies are additionally harvested (document.cookie →
 *     lib/cookie-jar.ts) so the native retry carries the same WAF context.
 *   - Blank-page fix: a TRACELESS mint shows no SDK popup, so the modal
 *     looked like an empty white page. A branded overlay now covers the
 *     WebView ("Security verification…") until either the mint succeeds
 *     (modal auto-closes) or a REAL slider challenge appears
 *     (popup_state.popupVisible → overlay drops to reveal the SDK's puzzle).
 *
 * v2 diagnostics preserved: full console/error/network bridge (installed
 * before content loads), 25s captcha_ready watchdog with ≤2 parent-owned
 * auto-reloads, error pill + Retry, popup probes, raw verify-param
 * passthrough (never String()-coerced).
 */

import React, { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, Text, View, useColorScheme } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';
import { CAPTCHA_USER_AGENT, MINIMAL_CAPTCHA_HTML, buildBootstrapJS, buildBridgeJS } from '@/lib/captcha-web';
import { useCaptchaSessionToken } from '@/lib/captcha-session';
import { notePageCookies } from '@/lib/cookie-jar';
import { theme, resolveScheme, alpha, generateAlphaPalette, primitives } from '@/constants/tokens';

export interface CaptchaModalProps {
  visible: boolean;
  /** Called once with the solved token; parent closes the modal and retries. */
  onVerified: (captchaVerifyParam: string) => void;
  /** User dismissed (back button / close) without solving. */
  onDismiss: () => void;
}

/* ------------------------------------------------------------------ */
/* Bridge message shape                                                */
/* ------------------------------------------------------------------ */

type CaptchaEvent =
  | { type: 'log'; level: string; text: string }
  | { type: 'bridge_ready'; message?: string }
  | { type: 'captcha_ready'; sceneId?: string }
  | { type: 'captcha_success'; captchaVerifyParam?: string | Record<string, unknown> }
  | { type: 'captcha_error'; message?: string }
  | { type: 'popup_state'; panelFound?: boolean; popupVisible?: boolean; width?: number; height?: number; detail?: string }
  | { type: 'cookies'; cookie?: string }
  | { type: 'reload' }; // internal: session → parent watchdog request

type Phase = 'loading' | 'preparing' | 'ready' | 'error';

const WATCHDOG_MS = 25000;
const MAX_AUTO_RELOADS = 2;

/* Backdrop scrims over the (white) WebView page — black alpha ramp built on
 * primitives.gray[950] (#0A0A0A), the tokens.ts scrim idiom. */
const SCRIM_55 = generateAlphaPalette(primitives.gray[950])[55];
const SCRIM_35 = generateAlphaPalette(primitives.gray[950])[35];

/**
 * One mounted WebView "session". Mounted fresh per modal open and per retry,
 * so its watchdog refs reset naturally without any effect churn (same
 * conditional-mount pattern as v1). Owns: page load, injections, watchdog.
 * Reload decisions live in the PARENT (refs inside here would reset on every
 * remount and loop forever). Business outcomes go up via onEvent.
 */
const CaptchaSession = React.memo(function CaptchaSession({
  onEvent,
  sessionToken,
}: {
  onEvent: (e: CaptchaEvent) => void;
  sessionToken: string | null;
}) {
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settledRef = useRef(false);

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  }, []);

  const armWatchdog = useCallback(() => {
    clearWatchdog();
    watchdogRef.current = setTimeout(() => {
      onEvent({
        type: 'log',
        level: 'watchdog',
        text: `no captcha_ready within ${WATCHDOG_MS / 1000}s — asking parent to reload`,
      });
      // Parent counts reloads (it survives session remounts) and either
      // remounts this session or surfaces the error pill.
      onEvent({ type: 'reload' });
    }, WATCHDOG_MS);
  }, [clearWatchdog, onEvent]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let msg: CaptchaEvent;
      try {
        msg = JSON.parse(event.nativeEvent.data) as CaptchaEvent;
      } catch {
        return;
      }
      switch (msg.type) {
        case 'log':
          console.log(`[captcha-web][${msg.level}] ${msg.text}`);
          return;
        case 'bridge_ready':
          // Bridge + send transport installed — nothing to do in the modal
          // (only the hidden engine page issues completions), but keep the
          // signal out of the unknown-type bucket.
          return;
        case 'cookies':
          // Session parity: forward the page's JS-visible WAF/session cookies
          // to the shared jar used by the native chat requests.
          if (msg.cookie) notePageCookies(msg.cookie);
          return;
        case 'captcha_ready':
          clearWatchdog();
          onEvent(msg);
          return;
        case 'captcha_success':
          if (settledRef.current || !msg.captchaVerifyParam) return;
          settledRef.current = true;
          clearWatchdog();
          try {
            const p = msg.captchaVerifyParam as string | Record<string, unknown>;
            const desc =
              typeof p === 'string'
                ? `string(${p.length}) ${p.slice(0, 120)}`
                : `object keys=[${Object.keys(p).join(',')}]`;
            console.log(`[captcha-web] solved — verify param: ${desc}`);
          } catch {}
          onEvent(msg);
          return;
        case 'popup_state':
          console.log(
            `[captcha-web][popup] panelFound=${msg.panelFound} visible=${msg.popupVisible}` +
              (msg.detail ? ` — ${msg.detail}` : ''),
          );
          onEvent(msg);
          return;
        case 'captcha_error':
          clearWatchdog();
          onEvent(msg);
          return;
      }
    },
    [clearWatchdog, onEvent],
  );

  const handleLoadEnd = useCallback(() => {
    onEvent({ type: 'log', level: 'nav', text: 'page load finished — bootstrap injected' });
    armWatchdog();
  }, [armWatchdog, onEvent]);

  return (
    <WebView
      // Minimal local page + chat.z.ai baseUrl — origin parity, no site SPA.
      source={{ html: MINIMAL_CAPTCHA_HTML, baseUrl: 'https://chat.z.ai' }}
      originWhitelist={['*']}
      javaScriptEnabled
      domStorageEnabled
      thirdPartyCookiesEnabled
      setSupportMultipleWindows={false}
      userAgent={CAPTCHA_USER_AGENT}
      injectedJavaScriptBeforeContentLoaded={buildBridgeJS(sessionToken)}
      injectedJavaScript={buildBootstrapJS({ autoShow: true, sessionToken })}
      onMessage={handleMessage}
      onLoadEnd={handleLoadEnd}
      onShouldStartLoadWithRequest={(req) => {
        const ok = /chat\.z\.ai|alicdn|aliyuncs|aliyun\.com|aliapp|z-cdn/i.test(req.url);
        if (!ok) console.log('[captcha-web][nav] blocked external navigation:', req.url.slice(0, 120));
        return ok;
      }}
      onHttpError={(e) => console.log('[captcha-web][http]', e.nativeEvent.statusCode, e.nativeEvent.url.slice(0, 120))}
      onRenderProcessGone={(e) => {
        console.log('[captcha-web][crash] render process gone:', e.nativeEvent.didCrash);
        onEvent({ type: 'captcha_error', message: 'Page process was killed — press Retry.' });
      }}
      onError={(e) => {
        console.log('[captcha-web][error]', e.nativeEvent.description?.slice(0, 200));
      }}
      style={{ flex: 1, backgroundColor: '#ffffff' }} // leaf: WebView page parity (chat.z.ai renders white)
      {...(Platform.OS === 'android' ? { androidLayerType: 'hardware' as const } : {})}
    />
  );
});

/* ------------------------------------------------------------------ */
/* Modal chrome                                                        */
/* ------------------------------------------------------------------ */

const PHASE_LABEL: Record<Phase, string> = {
  loading: 'Connecting to chat.z.ai…',
  preparing: 'Preparing security check…',
  ready: 'Verifying your session…',
  error: 'Verification failed to start',
};

export function CaptchaModal({ visible, onVerified, onDismiss }: CaptchaModalProps) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const isDark = scheme === 'dark';
  const settledRef = useRef(false);
  const reloadsRef = useRef(0); // survives session remounts — owns the reload budget
  const sessionToken = useCaptchaSessionToken();

  const [phase, setPhase] = useState<Phase>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionKey, setSessionKey] = useState(0);
  /** True once the SDK's own challenge UI is on screen — the branded overlay
   * steps aside so the user can actually solve the slider. */
  const [challengeVisible, setChallengeVisible] = useState(false);

  const handleEvent = useCallback(
    (e: CaptchaEvent) => {
      switch (e.type) {
        case 'log':
          return; // already logged inside the session
        case 'captcha_ready':
          setPhase('ready');
          setErrorMsg(null);
          return;
        case 'captcha_success':
          if (settledRef.current) return;
          settledRef.current = true;
          onVerified(e.captchaVerifyParam as string);
          return;
        case 'popup_state':
          // A visible popup = a real interactive challenge. Drop the overlay
          // so the user can see and solve the SDK's own slider.
          if (e.popupVisible) setChallengeVisible(true);
          return;
        case 'captcha_error':
          setPhase('error');
          setErrorMsg(e.message || 'Unknown captcha error');
          return;
        case 'cookies':
          return; // handled in the session
        case 'reload':
          setChallengeVisible(false);
          if (reloadsRef.current < MAX_AUTO_RELOADS) {
            reloadsRef.current += 1;
            setSessionKey((k) => k + 1);
            setPhase('loading');
          } else {
            setPhase('error');
            setErrorMsg(
              `Page did not reach the verification step within ${WATCHDOG_MS / 1000}s (${MAX_AUTO_RELOADS} auto-reloads exhausted)`,
            );
          }
          return;
      }
    },
    [onVerified],
  );

  const handleRetry = useCallback(() => {
    settledRef.current = false;
    reloadsRef.current = 0; // manual retry renews the auto-reload budget
    setPhase('loading');
    setErrorMsg(null);
    setChallengeVisible(false);
    setSessionKey((k) => k + 1);
  }, []);

  const handleClose = useCallback(() => {
    settledRef.current = false;
    reloadsRef.current = 0;
    setChallengeVisible(false);
    onDismiss();
  }, [onDismiss]);

  const showOverlay = phase !== 'error' && !challengeVisible;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={{ flex: 1, backgroundColor: isDark ? SCRIM_55 : SCRIM_35 }}>
        {/* Fresh WebView per open / per retry — clean SDK + page state, refs
            reset by unmount (no effect-driven state churn). Mounts only after
            the session token resolved (document-start cookie injection). */}
        {visible && sessionToken !== undefined && (
          <CaptchaSession
            key={`captcha-session-${sessionKey}`}
            sessionToken={sessionToken ?? null}
            onEvent={handleEvent}
          />
        )}

        {/* Branded overlay — the page behind is intentionally blank while the
            risk engine runs its (usually silent) traceless check. Without
            this the modal reads as "a white page that does nothing". */}
        {showOverlay && (
          <View
            pointerEvents="auto"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 28,
            }}
          >
            <View
              style={{
                width: '100%',
                maxWidth: 340,
                alignItems: 'center',
                gap: 14,
                paddingHorizontal: 24,
                paddingVertical: 28,
                borderRadius: 20,
                // c.overlay replaces the near-opaque rgba(24,24,28,.97)/rgba(255,255,255,.98)
                // card — the ~3% translucency is dropped (acceptable loss).
                backgroundColor: c.overlay,
                borderWidth: 1,
                borderColor: c.border,
                // shadow: tokens dropdownShadow idiom
                shadowColor: '#000',
                shadowOpacity: 0.18,
                shadowRadius: 18,
                shadowOffset: { width: 0, height: 8 },
                elevation: 10,
              }}
            >
              <View
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isDark ? alpha.chatAccent[15] : alpha.chatAccent[10],
                }}
              >
                <Text style={{ fontSize: 26, color: c.chatAccent }}>🛡</Text>
              </View>
              <Text
                style={{
                  fontSize: 17,
                  fontWeight: '700',
                  color: c.foreground,
                  textAlign: 'center',
                }}
              >
                Security verification
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 19,
                  color: c.muted,
                  textAlign: 'center',
                }}
              >
                Checking this session with z.ai — no action needed unless a puzzle appears.
              </Text>
              <ActivityIndicator color={c.chatAccent} style={{ marginTop: 4 }} />
            </View>
          </View>
        )}

        {/* Status / error pill — bottom-left, above the (hidden) site UI. */}
        <View
          pointerEvents={phase === 'error' ? 'box-none' : 'none'}
          style={{ position: 'absolute', left: 16, right: 90, bottom: 24 }}
        >
          <View
            style={{
              alignSelf: 'flex-start',
              maxWidth: '100%',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 12,
              backgroundColor: c.overlay,
              borderWidth: 1,
              borderColor: phase === 'error' ? c.danger : c.border,
            }}
          >
            {phase !== 'ready' && phase !== 'error' && (
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: c.chatAccent,
                  opacity: 0.8,
                }}
              />
            )}
            <Text
              numberOfLines={3}
              style={{ flexShrink: 1, fontSize: 12, color: phase === 'error' ? c.danger : c.muted }}
            >
              {phase === 'error' ? `${PHASE_LABEL.error} — ${errorMsg ?? ''}` : PHASE_LABEL[phase]}
            </Text>
          </View>
          {phase === 'error' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry verification"
              onPress={handleRetry}
              style={({ pressed }) => ({
                alignSelf: 'flex-start',
                marginTop: 10,
                paddingHorizontal: 18,
                paddingVertical: 10,
                minHeight: 44,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: c.chatAccent,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ fontSize: 14, fontWeight: '700', color: primitives.white }}>Retry</Text>
            </Pressable>
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel verification"
          onPress={handleClose}
          style={({ pressed }) => ({
            position: 'absolute',
            top: 54,
            right: 18,
            minWidth: 44,
            minHeight: 44,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 14,
            backgroundColor: c.default,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ fontSize: 15, fontWeight: '600', color: c.foreground }}>
            ✕ Close
          </Text>
        </Pressable>
      </View>
    </Modal>
  );
}
