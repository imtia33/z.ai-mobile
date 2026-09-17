/**
 * CaptchaModal — Aliyun CAPTCHA challenge in a WebView (R1 §14).
 *
 * WHY
 * ---
 * When the chat-completions stream answers with the in-stream error
 * `FRONTEND_CAPTCHA_REQUIRED`, the z.ai web bundle "re-triggers the captcha
 * flow" (R2 §6.3): it runs the Aliyun CAPTCHA 2.0 SDK, the user solves a
 * slide puzzle, and the produced `captcha_verify_param` token is merged into
 * the RETRIED request body (R1 §19.16:
 * `const c = oc ? { ...payload, captcha_verify_param: oc } : payload`).
 *
 * The Aliyun SDK needs a browser DOM, so on mobile it runs inside a
 * react-native-webview (already a dev-build dependency — no native rebuild):
 *
 *   1. WebView loads a minimal page whose origin is https://chat.z.ai
 *      (baseUrl) — the SDK's chat SceneId `didk33e0` is bound to that host
 *      (R1 §14.3: `hostname === "chat.z.ai" ? "didk33e0" : "xswyjefn"`).
 *   2. SDK config mirrors the bundle's chat-captcha config `zh` exactly:
 *      mode "popup", region "sgp", prefix "no8xfe", slide 320×40, trigger
 *      button id `#chat-captcha-trigger` (R1 §14.3/§14.4/§14.5).
 *   3. The trigger is clicked programmatically right after getInstance —
 *      the same "re-trigger" the web performs; the popup opens in-page.
 *   4. On solve, the SDK calls captchaVerifyCallback(captchaVerifyParam).
 *      We postMessage the raw token to RN and return { captchaResult: true }
 *      so the SDK closes its popup; the app then retries the completion
 *      with the token immediately (single-use server token — no delay).
 *
 * The RN side never renders captcha UI of its own beyond a dismiss control —
 * the challenge, slider, and success state are all the SDK's own visuals.
 */

import React, { useCallback, useRef } from 'react';
import { Modal, Platform, Pressable, Text, View, useColorScheme } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewMessageEvent } from 'react-native-webview';

export interface CaptchaModalProps {
  visible: boolean;
  /** Called once with the solved token; parent closes the modal and retries. */
  onVerified: (captchaVerifyParam: string) => void;
  /** User dismissed (back button / close) without solving. */
  onDismiss: () => void;
}

/**
 * The SDK is loaded from the exact bundle URL (R1 §14.2). The trigger button
 * is hidden — popup mode only needs it as a click target (R1 §14.5 element
 * ids `chat-captcha-element` / `chat-captcha-trigger`).
 */
const CAPTCHA_HTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<style>
  html, body { margin: 0; padding: 0; background: transparent; overflow: hidden;
    font-family: -apple-system, Roboto, "Helvetica Neue", sans-serif; }
  #chat-captcha-trigger { display: none; }
</style>
</head>
<body>
<div id="chat-captcha-element"></div>
<button id="chat-captcha-trigger"></button>
<script src="https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js"></script>
<script>
(function () {
  function post(msg) {
    try { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {}
  }

  function openPopup(instance) {
    setTimeout(function () {
      try {
        if (instance && typeof instance.show === 'function') { instance.show(); return; }
      } catch (e) {}
      try { document.getElementById('chat-captcha-trigger').click(); } catch (e2) {}
    }, 50);
  }

  function start() {
    if (!window.initAliyunCaptcha) {
      post({ type: 'captcha_error', message: 'Captcha SDK failed to load' });
      return;
    }
    try {
      window.initAliyunCaptcha({
        SceneId: 'didk33e0',
        mode: 'popup',
        element: '#chat-captcha-element',
        button: '#chat-captcha-trigger',
        region: 'sgp',
        prefix: 'no8xfe',
        language: 'en',
        slideStyle: { width: 320, height: 40 },
        captchaVerifyCallback: function (captchaVerifyParam) {
          post({ type: 'captcha_success', captchaVerifyParam: captchaVerifyParam });
          return { captchaResult: true, bizResult: true };
        },
        onBizResultCallback: function () {},
        getInstance: function (instance) {
          window.__zaiCaptchaInstance = instance;
          post({ type: 'captcha_ready' });
          openPopup(instance);
        }
      });
    } catch (err) {
      post({ type: 'captcha_error', message: String((err && err.message) || err) });
    }
  }

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);
})();
</script>
</body>
</html>`;

interface CaptchaBridgeMessage {
  type: 'captcha_ready' | 'captcha_success' | 'captcha_error';
  captchaVerifyParam?: string;
  message?: string;
}

export function CaptchaModal({ visible, onVerified, onDismiss }: CaptchaModalProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const settledRef = useRef(false);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let msg: CaptchaBridgeMessage;
      try {
        msg = JSON.parse(event.nativeEvent.data) as CaptchaBridgeMessage;
      } catch {
        return; // Not our bridge — ignore.
      }
      if (msg.type === 'captcha_success' && msg.captchaVerifyParam) {
        if (settledRef.current) return;
        settledRef.current = true;
        onVerified(msg.captchaVerifyParam);
      } else if (msg.type === 'captcha_error') {
        console.warn('[captcha] SDK error:', msg.message);
        // Keep the modal open — the user can retry the slide or dismiss;
        // the parent's captcha flow handles the turn state either way.
      }
    },
    [onVerified],
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onDismiss}
    >
      <View style={{ flex: 1, backgroundColor: isDark ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.35)' }}>
        {/* Conditionally mounted per open — every challenge gets a fresh
            WebView (fresh SDK state, no stale solved puzzle) with zero
            effect-driven state churn. */}
        {visible && (
          <WebView
            source={{ html: CAPTCHA_HTML, baseUrl: 'https://chat.z.ai' }}
            originWhitelist={['*']}
            javaScriptEnabled
            domStorageEnabled
            style={{ flex: 1, backgroundColor: 'transparent' }}
            {...(Platform.OS === 'ios' ? { opaque: false } : {})}
            {...(Platform.OS === 'android' ? { androidLayerType: 'hardware' as const } : {})}
            onLoadStart={() => {
              settledRef.current = false;
            }}
            onMessage={handleMessage}
            onError={() => {
              // SDK/script load failure — keep the modal open; the user can
              // dismiss and the screen's captcha demand stays actionable.
            }}
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel verification"
          onPress={onDismiss}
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
            backgroundColor: isDark ? 'rgba(40,40,45,0.92)' : 'rgba(255,255,255,0.95)',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ fontSize: 15, fontWeight: '600', color: isDark ? '#f5f5f7' : '#18181b' }}>
            ✕ Close
          </Text>
        </Pressable>
      </View>
    </Modal>
  );
}
