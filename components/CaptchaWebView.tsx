/**
 * Aliyun CAPTCHA WebView — solves the captcha_verify_param required by z.ai's
 * signin/signup endpoints (R1 research: SceneId 36qgs6xb, embed mode, sgp region).
 *
 * Uses the EXACT init pattern from the z.ai bundle (not the generic Aliyun docs):
 *   - window.AliyunCaptchaConfig = { region, prefix }  (must be set BEFORE the script loads)
 *   - window.initAliyunCaptcha({ SceneId, mode, element, button, success, fail, onError, onClose })
 *   - The token comes via the `success` callback's argument (NOT captchaVerifyCallback)
 *   - Uses `upLang` for English translations (z.ai's own language map)
 */
import { useState, useCallback } from 'react';
import { View, Modal, ActivityIndicator, Text, useColorScheme } from 'react-native';
import { WebView } from 'react-native-webview';

// Per R1 research: z.ai auth-captcha config
const CAPTCHA_CONFIG = {
  REGION: 'sgp',
  PREFIX: 'no8xfe',
  SCENE_ID: '36qgs6xb',
  MODE: 'embed',
};

// The HTML page — mirrors z.ai's exact captcha init pattern from the bundle.
const CAPTCHA_HTML = `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, sans-serif;
      background: #161616;
      color: #fff;
      padding: 24px;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    #captcha-element { margin: 16px 0; width: 100%; max-width: 320px; }
    #captcha-trigger {
      display: none;  /* hidden — we auto-trigger in embed mode */
    }
    #status { font-size: 14px; color: #888; margin-top: 16px; text-align: center; }
    #err { font-size: 13px; color: #ef4444; margin-top: 8px; text-align: center; display: none; }
  </style>
  <script>
    // Must set AliyunCaptchaConfig BEFORE the SDK script loads (per z.ai bundle)
    window.AliyunCaptchaConfig = {
      region: '${CAPTCHA_CONFIG.REGION}',
      prefix: '${CAPTCHA_CONFIG.PREFIX}',
    };
  </script>
  <script src="https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js"></script>
</head>
<body>
  <div id="captcha-element"></div>
  <button id="captcha-trigger"></button>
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

    function initCaptcha() {
      if (!window.initAliyunCaptcha) {
        setStatus('Captcha SDK failed to load. Retrying...');
        setTimeout(initCaptcha, 1000);
        return;
      }

      window.initAliyunCaptcha({
        SceneId: '${CAPTCHA_CONFIG.SCENE_ID}',
        mode: '${CAPTCHA_CONFIG.MODE}',
        element: '#captcha-element',
        button: '#captcha-trigger',
        captchaLogoImg: 'https://z-cdn.chatglm.cn/z-ai/static/logo.svg',
        language: 'en',
        timeout: 15000,
        // English translations (z.ai uses upLang)
        upLang: {
          'en': {
            'LOADING': 'Loading...',
            'SLIDE_TITLE': 'Slide to verify',
            'SLIDE_SUCCESS': 'Verified!',
            'SLIDE_FAIL': 'Failed — try again',
            'SLIDE_TIP': 'Drag the slider to complete the puzzle',
            'BUTTON_TEXT': 'Submit',
            'NETWORK_ERROR': 'Network error, please retry',
            'RETRY': 'Retry',
          }
        },
        success: function(e) {
          // e = the captcha_verify_param token (per z.ai bundle: ihe(e))
          setStatus('Verified!');
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'success',
            captcha_verify_param: e,
          }));
        },
        fail: function(e) {
          var reason = typeof e === 'string' ? e : JSON.stringify(e || '');
          showError('Verification failed: ' + reason);
          setStatus('Please try again');
        },
        onError: function(e) {
          var reason = typeof e === 'string' ? e : JSON.stringify(e || '');
          showError('Captcha error: ' + reason);
        },
        onClose: function() {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'close',
          }));
        },
        getInstance: function(instance) {
          setStatus('Slide to verify');
        },
      });
    }

    // Wait for the SDK to load, then init
    if (window.initAliyunCaptcha) {
      initCaptcha();
    } else {
      // Poll until the SDK is ready
      var pollInterval = setInterval(function() {
        if (window.initAliyunCaptcha) {
          clearInterval(pollInterval);
          initCaptcha();
        }
      }, 200);
      // Timeout after 10s
      setTimeout(function() {
        if (!window.initAliyunCaptcha) {
          clearInterval(pollInterval);
          showError('Captcha SDK failed to load. Check your network.');
        }
      }, 10000);
    }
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
