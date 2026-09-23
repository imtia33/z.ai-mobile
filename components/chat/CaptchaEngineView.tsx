/**
 * CaptchaEngineView — the BN()-parity token engine, LAZY edition.
 *
 * PERF CONTRACT (user directive: "idle it down and keep the web page running
 * when we need the captcha tokens — not always open"):
 *   - The WebView mounts ONLY when lib/captcha-engine.ts flips the activity
 *     flag (ensureEngineActive: a token is actually being minted) and unmounts
 *     again after the idle teardown (90s with nothing in flight). Between
 *     sends the engine does not exist — no renderer, no page, no memory.
 *   - The page is the MINIMAL_CAPTCHA_HTML local document with baseUrl
 *     https://chat.z.ai — origin parity (cookies, localStorage, chat scene
 *     id) WITHOUT the real chat.z.ai React app. The site's own markdown/
 *     answer rendering never runs here anymore (that double web-render was
 *     the app's single biggest memory hog). The Aliyun SDK builds its own
 *     off-screen trigger elements on the empty body.
 *
 * SESSION PARITY (live-forensic root cause of "Captcha verification failed"):
 * the app's JWT is injected as the `token` cookie at document-start
 * (buildBridgeJS) and the page's JS-visible WAF cookies are harvested into
 * lib/cookie-jar.ts, so NATIVE chat requests (the only transport since the
 * page-context send transport was removed) carry the same session context
 * the token was minted in.
 *
 * COMPLETIONS: sent NATIVELY by lib/chat-api.ts (cookie jar + device id +
 * signature). This view no longer installs or drives any send transport.
 *
 * The visible CaptchaModal keeps its own independent WebView (challenge UX)
 * — engine and modal never share page state, so an in-flight modal challenge
 * cannot corrupt engine mints (and vice versa).
 */

import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import {
  CAPTCHA_USER_AGENT,
  MINIMAL_CAPTCHA_HTML,
  buildBridgeJS,
  buildBootstrapJS,
} from '@/lib/captcha-web';
import { useCaptchaSessionToken } from '@/lib/captcha-session';
import {
  handleEngineEvent,
  markEngineRestarted,
  noteEngineViewGone,
  setEngineActivityListener,
  setEngineHandlers,
} from '@/lib/captcha-engine';

export interface CaptchaEngineViewProps {
  /** Silent-solve UX (Task 16): when true the engine WebView — normally a
   *  1×1/opacity-0.01 off-screen surface — becomes an interactive fullscreen
   *  overlay so the user can solve a REAL challenge in-place. ONLY the
   *  mounting position/size changes; the WebView instance (key/epoch) is
   *  untouched, so the page session (cookies, storage, mint context, any
   *  in-flight popup) is preserved across the switch. */
  fullscreen?: boolean;
  /** Forwarded into setEngineHandlers: the engine page reported a real
   *  challenge rendering (challenge_visible event from captcha-web.ts). */
  onChallengeVisible?: () => void;
}

export function CaptchaEngineView({ fullscreen = false, onChallengeVisible }: CaptchaEngineViewProps) {
  const webviewRef = useRef<WebView>(null);
  const [epoch, setEpoch] = useState(0);
  const sessionToken = useCaptchaSessionToken();
  // Lazy lifecycle: mirrors lib/captcha-engine.ts's `engineWanted` desire.
  // false = render NOTHING (the idle-down state between sends).
  const [engineActive, setEngineActive] = useState(false);

  // Latest-ref so the (once-registered) engine handler always calls the
  // current prop — the setEngineHandlers effect intentionally has no deps.
  const onChallengeVisibleRef = useRef(onChallengeVisible);
  useEffect(() => {
    onChallengeVisibleRef.current = onChallengeVisible;
  }, [onChallengeVisible]);

  // Subscribe to the engine's lazy lifecycle. The listener fires synchronously
  // on registration (syncing to the current desire) and on every flip after.
  useEffect(() => {
    setEngineActivityListener(setEngineActive);
    return () => {
      // Owner unmounted (chat screen gone, not an idle teardown): reset the
      // desire so a future re-mount starts DOWN.
      setEngineActivityListener(null);
      noteEngineViewGone();
    };
  }, []);

  // Register the module → view control handlers (only meaningful while the
  // WebView exists, but registered unconditionally so a kick arriving right
  // after ensureEngineActive is never lost — the page-level kick flow rides
  // captcha_ready when the kick lands pre-mount).
  useEffect(() => {
    setEngineHandlers({
      kick: () => {
        webviewRef.current?.injectJavaScript(
          'window.__rnCaptchaRequestToken && window.__rnCaptchaRequestToken(); true;',
        );
      },
      reload: () => setEpoch((e) => e + 1),
      onChallengeVisible: () => onChallengeVisibleRef.current?.(),
    });
    return () => {
      setEngineHandlers(null);
    };
  }, []);

  // undefined = token not resolved yet — hold even an ACTIVE engine so the
  // document-start cookie injection can never race the page load. null =
  // signed-out; the page then runs its own session (legacy behavior).
  if (!engineActive || sessionToken === undefined) return null;

  return (
    <View
      pointerEvents={fullscreen ? 'auto' : 'none'}
      style={
        fullscreen
          ? {
              // Interactive fullscreen overlay: opaque, topmost, touchable.
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 100,
              elevation: 100,
              backgroundColor: '#ffffff',
            }
          : {
              position: 'absolute',
              width: 1,
              height: 1,
              opacity: 0.01,
              overflow: 'hidden',
              bottom: 0,
              left: 0,
            }
      }
      importantForAccessibility={fullscreen ? 'auto' : 'no-hide-descendants'}
      accessibilityElementsHidden={!fullscreen}
    >
      <WebView
        key={epoch}
        ref={webviewRef}
        // Minimal local page + chat.z.ai baseUrl: origin parity without the
        // site SPA. See MINIMAL_CAPTCHA_HTML (lib/captcha-web.ts).
        source={{ html: MINIMAL_CAPTCHA_HTML, baseUrl: 'https://chat.z.ai' }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        thirdPartyCookiesEnabled
        setSupportMultipleWindows={false}
        userAgent={CAPTCHA_USER_AGENT}
        injectedJavaScriptBeforeContentLoaded={buildBridgeJS(sessionToken)}
        injectedJavaScript={buildBootstrapJS({ autoShow: false, sessionToken })}
        onMessage={(e) => handleEngineEvent(e.nativeEvent.data)}
        onShouldStartLoadWithRequest={(req) =>
          /chat\.z\.ai|alicdn|aliyuncs|aliyun\.com|aliapp|z-cdn/i.test(req.url)
        }
        onRenderProcessGone={() => {
          console.log('[captcha-engine][crash] render process gone — restarting');
          markEngineRestarted();
          setEpoch((e) => e + 1);
        }}
        onError={(e) => console.log('[captcha-engine][error]', e.nativeEvent.description?.slice(0, 160))}
        style={
          fullscreen
            ? // Fill the overlay — the off-screen -4000px offset is DISABLED
              // here so the WebView (and the challenge inside it) is usable.
              { flex: 1, width: '100%', height: '100%', backgroundColor: '#ffffff' }
            : { position: 'absolute', left: -4000, top: 0, width: 360, height: 640, backgroundColor: '#ffffff' }
        }
        {...(Platform.OS === 'android' ? { androidLayerType: 'none' as const } : {})}
      />
    </View>
  );
}
