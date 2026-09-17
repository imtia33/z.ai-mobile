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
 * The visible CaptchaModal keeps its own independent WebView (challenge UX) —
 * engine and modal never share page state, so an in-flight modal challenge
 * cannot corrupt engine mints (and vice versa).
 *
 * The chat stream itself remains fully native (XHR SSE, lib/chat-api.ts) —
 * ONLY token minting touches a WebView.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { BRIDGE_JS, CAPTCHA_USER_AGENT, buildBootstrapJS } from '@/lib/captcha-web';
import { handleEngineEvent, markEngineRestarted, setEngineHandlers } from '@/lib/captcha-engine';

const BOOTSTRAP_JS = buildBootstrapJS({ autoShow: false });

export function CaptchaEngineView() {
  const webviewRef = useRef<WebView>(null);
  const [epoch, setEpoch] = useState(0);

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
    });
    return () => setEngineHandlers(null);
  }, []);

  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: 1,
        height: 1,
        opacity: 0.01,
        overflow: 'hidden',
        bottom: 0,
        left: 0,
      }}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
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
        injectedJavaScriptBeforeContentLoaded={BRIDGE_JS}
        injectedJavaScript={BOOTSTRAP_JS}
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
        style={{ position: 'absolute', left: -4000, top: 0, width: 360, height: 640, backgroundColor: '#ffffff' }}
        {...(Platform.OS === 'android' ? { androidLayerType: 'none' as const } : {})}
      />
    </View>
  );
}
