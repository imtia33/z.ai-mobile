/**
 * CaptchaEngineView — the hidden BN()-parity token engine (R1 §19.17).
 *
 * A permanently-mounted, OFF-SCREEN WebView (real 360×640 viewport, positioned
 * at -4000px so nothing is visible) running the REAL chat.z.ai page + Aliyun
 * SDK. Two device-verified constraints shaped this:
 *   - a 1×1 viewport is itself a bot signal AND cannot render the SDK's popup;
 *   - the popup must be able to OPEN inside the page for Aliyun's smart
 *     verification to run and fire the `success` event — off-screen with a
 *     real viewport keeps every signal natural while staying invisible.
 *
 * SESSION PARITY (live-forensic root cause of "Captcha verification failed"):
 * the WebView that mints the token must belong to the SAME session as the
 * request that consumes it. The app's JWT is injected as the `token` cookie
 * at document-start (buildBridgeJS) and the page's JS-visible WAF cookies are
 * harvested into lib/cookie-jar.ts.
 *
 * COMPLETION TRANSPORT (msg-13 auth-parity — the decisive fix): the page that
 * mints ALSO issues the chat completion (buildSendChatJS → window.__rnSendChat)
 * and streams the SSE body back to lib/chat-api.ts via send_chunk events. The
 * request therefore carries the web's exact context: cookies (HttpOnly incl.),
 * the ARMS _arms_uid device identity (R1 §15.3), Chrome UA, browser-set
 * Origin/Referer. Native XHR remains as preflight fallback.
 *
 * The visible CaptchaModal keeps its own independent WebView (challenge UX) —
 * engine and modal never share page state, so an in-flight modal challenge
 * cannot corrupt engine mints (and vice versa).
 */

import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { CAPTCHA_USER_AGENT, buildBootstrapJS, buildBridgeJS, buildSendChatJS } from '@/lib/captcha-web';
import { useCaptchaSessionToken } from '@/lib/captcha-session';
import {
  handleEngineEvent,
  markEngineRestarted,
  setEngineHandlers,
  setSendHandlers,
} from '@/lib/captcha-engine';

export interface CaptchaEngineViewProps {
  /** Silent-solve UX (Task 16): when true the engine WebView — normally a
   * 1×1/opacity-0.01 off-screen surface — becomes an interactive fullscreen
   * overlay so the user can solve a REAL challenge in-place. ONLY the
   * mounting position/size changes; the WebView instance (key/epoch) is
   * untouched, so the page session (cookies, storage, mint context, any
   * in-flight popup) is preserved across the switch. */
  fullscreen?: boolean;
  /** Forwarded into setEngineHandlers: the engine page reported a real
   * challenge rendering (challenge_visible event from captcha-web.ts). */
  onChallengeVisible?: () => void;
}

export function CaptchaEngineView({ fullscreen = false, onChallengeVisible }: CaptchaEngineViewProps) {
  const webviewRef = useRef<WebView>(null);
  const [epoch, setEpoch] = useState(0);
  const sessionToken = useCaptchaSessionToken();

  // Latest-ref so the (once-registered) engine handler always calls the
  // current prop — the setEngineHandlers effect intentionally has no deps.
  const onChallengeVisibleRef = useRef(onChallengeVisible);
  useEffect(() => {
    onChallengeVisibleRef.current = onChallengeVisible;
  }, [onChallengeVisible]);

  // Register the module → view control handlers. setState happens only from
  // later callbacks (reload requests), never synchronously during the effect.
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
    // Page-context completion transport (auth-parity): chat-api hands the
    // request to the page via these injections.
    setSendHandlers({
      inject: (js: string) => {
        const wv = webviewRef.current;
        if (!wv) throw new Error('engine webview not mounted');
        wv.injectJavaScript(js);
      },
    });
    return () => {
      setEngineHandlers(null);
      setSendHandlers(null);
    };
  }, []);

  // undefined = token not resolved yet — hold the WebView so the document-
  // start cookie injection can never race the page load. null = signed-out;
  // the page then runs its own session (legacy behavior).
  if (sessionToken === undefined) return null;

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
        source={{ uri: 'https://chat.z.ai/' }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        thirdPartyCookiesEnabled
        setSupportMultipleWindows={false}
        userAgent={CAPTCHA_USER_AGENT}
        injectedJavaScriptBeforeContentLoaded={buildBridgeJS(sessionToken)}
        injectedJavaScript={
          buildBootstrapJS({ autoShow: false, sessionToken }) + '\n' + buildSendChatJS()
        }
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
