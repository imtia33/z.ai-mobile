/**
 * CaptchaWebView — Aliyun captcha in an @expo/ui BottomSheet.
 *
 * Per Rule 4.5: ALWAYS use @expo/ui BottomSheet, NEVER HeroUI.
 *
 * The captcha WebView sits inside a native bottom sheet (SwiftUI on iOS,
 * Material3 on Android). Sleek, native gestures, system-backed.
 */
import { resolveScheme, theme } from '@/constants/tokens';
import {
    BottomSheetModal,
    BottomSheetView,
    type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { Text, useColorScheme, View } from 'react-native';
import { WebView } from 'react-native-webview';

// ─── Captcha config (from z.ai's auth page _page-D0ub1gMA.js) ───────────

const CAPTCHA_CONFIG = {
  REGION: 'sgp',
  PREFIX: 'no8xfe',
  SCENE_ID: '36qgs6xb',
  MODE: 'embed',
};

// ─── Captcha HTML (exact replica of z.ai's auth page) ───────────────────

// LEAF (document-scoped WebView HTML): the injected CSS colors below —
// '#fff' body text, '#888' status line, '#ef4444' error line — style the
// captcha DOCUMENT inside the WebView, not RN views. They replicate the
// z.ai auth page verbatim and stay hardcoded on purpose.
const CAPTCHA_HTML = `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, sans-serif;
      background: transparent;
      color: #fff;
      padding: 16px;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    #captcha-element {
      margin: 8px 0;
      width: 100%;
      max-width: 320px;
    }
    #status {
      font-size: 13px;
      color: #888;
      margin-top: 12px;
      text-align: center;
    }
    #err {
      font-size: 12px;
      color: #ef4444;
      margin-top: 8px;
      text-align: center;
      display: none;
    }
  </style>
  <script>
    window.AliyunCaptchaConfig = {
      region: '${CAPTCHA_CONFIG.REGION}',
      prefix: '${CAPTCHA_CONFIG.PREFIX}',
    };
  </script>
</head>
<body>
  <div id="captcha-element"></div>
  <div id="status">Loading captcha...</div>
  <div id="err"></div>
  <script>
    function setStatus(msg) { document.getElementById('status').textContent = msg; }
    function showError(msg) { var el = document.getElementById('err'); el.textContent = msg; el.style.display = 'block'; }

    function loadAndInitCaptcha() {
      var script = document.createElement('script');
      script.src = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
      script.onload = function() { initCaptcha(); };
      script.onerror = function() { showError('Captcha SDK failed to load.'); setStatus(''); };
      document.head.appendChild(script);
    }

    function initCaptcha() {
      if (typeof window.initAliyunCaptcha !== 'function') {
        setTimeout(initCaptcha, 200);
        return;
      }
      var element = document.getElementById('captcha-element');
      var elementWidth = element.offsetWidth;
      var viewportWidth = window.innerWidth;
      var minWidth = 320;
      var rem = 1;
      if (viewportWidth <= minWidth) rem = Math.floor(viewportWidth / minWidth * 100) / 100;

      try {
        window.initAliyunCaptcha({
          SceneId: '${CAPTCHA_CONFIG.SCENE_ID}',
          mode: '${CAPTCHA_CONFIG.MODE}',
          element: '#captcha-element',
          slideStyle: { width: Math.max(elementWidth, minWidth), height: 40 },
          captchaLogoImg: 'https://z-cdn.chatglm.cn/z-ai/static/logo.svg',
          upLang: { 'en': {
            'LOADING': 'Loading...', 'SLIDE_TITLE': 'Slide to verify',
            'SLIDE_SUCCESS': 'Verified!', 'SLIDE_FAIL': 'Failed — try again',
            'BUTTON_TEXT': 'Submit', 'NETWORK_ERROR': 'Network error', 'RETRY': 'Retry'
          }},
          rem: rem,
          timeout: 10000,
          success: function(R) {
            setStatus('Verified!');
            window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'success', captcha_verify_param: R }));
          },
          fail: function(R) { showError('Verification failed. Try again.'); setStatus('Please try again'); },
          onError: function(R) { showError('Captcha error. Please retry.'); },
          onClose: function() { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'close' })); },
          getInstance: function(instance) { setStatus('Slide to verify'); }
        });
      } catch(e) { showError('Init error: ' + e.message); }
    }
    loadAndInitCaptcha();
  </script>
</body>
</html>
`;

// ─── Component ──────────────────────────────────────────────────────────

export interface CaptchaBottomSheetRef extends BottomSheetMethods {}

export const CaptchaBottomSheet = forwardRef<
  CaptchaBottomSheetRef,
  { onClose: (token: string | null) => void }
>(({ onClose }, ref) => {
  const sheetRef = useRef<BottomSheetMethods>(null);
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);

  // Expose the bottom sheet's imperative methods (present, close, etc.)
  useImperativeHandle(ref, () => ({
    present: () => sheetRef.current?.present(),
    close: () => sheetRef.current?.close(),
    dismiss: () => sheetRef.current?.dismiss(),
    expand: () => sheetRef.current?.expand(),
    collapse: () => sheetRef.current?.collapse(),
    snapToIndex: (i: number) => sheetRef.current?.snapToIndex(i),
    snapToPosition: (p: string | number) => sheetRef.current?.snapToPosition(p),
    forceClose: () => sheetRef.current?.forceClose(),
  }));

  const handleMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const data = JSON.parse(event.nativeEvent.data);
        if (data.type === 'success' && data.captcha_verify_param) {
          sheetRef.current?.close();
          onClose(data.captcha_verify_param);
        } else if (data.type === 'close') {
          sheetRef.current?.close();
          onClose(null);
        }
      } catch {}
    },
    [onClose],
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={[480]}
      enableDynamicSizing={false}
      enableOverDrag={false}
      enablePanDownToClose={true}
      onClose={() => onClose(null)}
      backgroundStyle={{ backgroundColor: c.overlay }}
    >
      <BottomSheetView style={{ flex: 1 }}>
        {/* Header */}
        <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 }}>
          <Text style={{ color: c.foreground, fontSize: 17, fontWeight: '700' }}>
            Verify you’re human
          </Text>
          <Text style={{ color: c.muted, fontSize: 13, marginTop: 2 }}>
            Slide to complete the puzzle
          </Text>
        </View>

        {/* Captcha WebView */}
        <View style={{ flex: 1, backgroundColor: c.surface }}>
          <WebView
            source={{ html: CAPTCHA_HTML, baseUrl: 'https://chat.z.ai' }}
            onMessage={handleMessage}
            style={{ flex: 1, backgroundColor: 'transparent' }}
            javaScriptEnabled
            domStorageEnabled
            originWhitelist={['*']}
            scrollEnabled={false}
          />
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
});

CaptchaBottomSheet.displayName = 'CaptchaBottomSheet';
