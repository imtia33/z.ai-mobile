/**
 * Aliyun CAPTCHA WebView — exact replica of z.ai's auth page captcha.
 *
 * Source: _page-D0ub1gMA.js (z.ai's auth page chunk, captured live)
 *
 * z.ai's exact init:
 *   window.AliyunCaptchaConfig = { region, prefix }
 *   → dynamically load AliyunCaptcha.js via <script>
 *   → window.initAliyunCaptcha({
 *       SceneId: '36qgs6xb', mode: 'embed', element: '#captcha-element',
 *       slideStyle: { width: max(elementWidth, 320), height: 40 },
 *       captchaLogoImg, upLang, rem: scaleFactor, timeout: 10000,
 *       success(R) { R = base64 JSON string = captcha_verify_param },
 *       fail(R) { ... },
 *       onError(R) { ... },
 *       onClose() { ... },
 *       getInstance(instance) { ... }
 *     })
 */
import { useState, useCallback } from 'react';
import { View, Modal, ActivityIndicator, Text, useColorScheme } from 'react-native';
import { WebView } from 'react-native-webview';

const CAPTCHA_CONFIG = {
  REGION: 'sgp',
  PREFIX: 'no8xfe',
  SCENE_ID: '36qgs6xb',
  MODE: 'embed',
};

// Exact replica of z.ai's auth page captcha HTML
const CAPTCHA_HTML = `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, sans-serif;
      background: #0a0a0c;
      color: #fff;
      padding: 24px;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    #captcha-element {
      margin: 16px 0;
      width: 100%;
      max-width: 320px;
    }
    #status {
      font-size: 14px;
      color: #888;
      margin-top: 16px;
      text-align: center;
    }
    #err {
      font-size: 13px;
      color: #ef4444;
      margin-top: 8px;
      text-align: center;
      display: none;
    }
  </style>
  <script>
    // Must set AliyunCaptchaConfig BEFORE the SDK script loads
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
    function setStatus(msg) {
      document.getElementById('status').textContent = msg;
    }
    function showError(msg) {
      var el = document.getElementById('err');
      el.textContent = msg;
      el.style.display = 'block';
    }

    // z.ai loads the SDK dynamically (not in <head>), then inits on onload
    function loadAndInitCaptcha() {
      var script = document.createElement('script');
      script.src = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
      script.onload = function() {
        initCaptcha();
      };
      script.onerror = function() {
        showError('Captcha SDK failed to load. Check your network.');
        setStatus('');
      };
      document.head.appendChild(script);
    }

    function initCaptcha() {
      if (typeof window.initAliyunCaptcha !== 'function') {
        setStatus('Waiting for captcha SDK...');
        setTimeout(initCaptcha, 200);
        return;
      }

      // Calculate scale factor for small screens (z.ai's exact logic)
      var element = document.getElementById('captcha-element');
      var elementWidth = element.offsetWidth;
      var viewportWidth = window.innerWidth;
      var minWidth = 320;
      var rem = 1;
      if (viewportWidth <= minWidth) {
        rem = Math.floor(viewportWidth / minWidth * 100) / 100;
      }

      try {
        window.initAliyunCaptcha({
          SceneId: '${CAPTCHA_CONFIG.SCENE_ID}',
          mode: '${CAPTCHA_CONFIG.MODE}',
          element: '#captcha-element',
          slideStyle: {
            width: Math.max(elementWidth, minWidth),
            height: 40
          },
          captchaLogoImg: 'https://z-cdn.chatglm.cn/z-ai/static/logo.svg',
          upLang: {
            'en': {
              'LOADING': 'Loading...',
              'SLIDE_TITLE': 'Slide to verify',
              'SLIDE_SUCCESS': 'Verified!',
              'SLIDE_FAIL': 'Failed — try again',
              'BUTTON_TEXT': 'Submit',
              'NETWORK_ERROR': 'Network error, please retry',
              'RETRY': 'Retry'
            }
          },
          rem: rem,
          timeout: 10000,
          // Exact success callback from z.ai's auth page:
          // R = the base64 captcha_verify_param string
          success: function(R) {
            console.log('Captcha solved! Param:', R);
            setStatus('Verified!');
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'success',
              captcha_verify_param: R
            }));
          },
          fail: function(R) {
            console.log('Captcha failed:', R);
            showError('Verification failed. Please try again.');
            setStatus('Please try again');
          },
          onError: function(R) {
            console.error('Captcha error:', R);
            showError('Captcha error. Please retry.');
          },
          onClose: function() {
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'close'
            }));
          },
          getInstance: function(instance) {
            setStatus('Slide to verify');
          }
        });
      } catch(e) {
        showError('Captcha init error: ' + e.message);
      }
    }

    // Start loading
    loadAndInitCaptcha();
  </script>
</body>
</html>
`;

export function CaptchaWebView({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: (token: string | null) => void;
}) {
  const [loading, setLoading] = useState(true);
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const handleMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const data = JSON.parse(event.nativeEvent.data);
        if (data.type === 'success' && data.captcha_verify_param) {
          onClose(data.captcha_verify_param);
        } else if (data.type === 'close') {
          onClose(null);
        }
      } catch {
        // ignore parse errors
      }
    },
    [onClose],
  );

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={() => onClose(null)}>
      <View style={{ flex: 1, backgroundColor: isDark ? '#0a0a0c' : '#fff' }}>
        <View style={{ paddingTop: 60, paddingHorizontal: 24, paddingBottom: 12 }}>
          <Text style={{ color: isDark ? '#f5f5f7' : '#0a0a0c', fontSize: 18, fontWeight: '700' }}>
            Verify you're human
          </Text>
          <Text style={{ color: isDark ? '#9aa' : '#666', fontSize: 13, marginTop: 4 }}>
            Complete the captcha to continue
          </Text>
        </View>
        {loading && (
          <View style={{ padding: 20, alignItems: 'center' }}>
            <ActivityIndicator size="small" color="#0d9fff" />
          </View>
        )}
        <WebView
          source={{ html: CAPTCHA_HTML, baseUrl: 'https://chat.z.ai' }}
          onMessage={handleMessage}
          onLoad={() => setLoading(false)}
          style={{ flex: 1, backgroundColor: isDark ? '#0a0a0c' : '#fff' }}
          javaScriptEnabled
          domStorageEnabled
          originWhitelist={['*']}
        />
      </View>
    </Modal>
  );
}
