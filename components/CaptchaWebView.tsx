/**
 * Aliyun CAPTCHA WebView — solves the captcha_verify_param required by z.ai's
 * signin/signup endpoints (R1 research: SceneId 36qgs6xb, embed mode, sgp region).
 *
 * The Aliyun CAPTCHA SDK is a browser JS SDK — it can't run natively in RN.
 * We load a minimal HTML page in a WebView that initializes the SDK, lets the
 * user solve the captcha, then posts the captcha_verify_param token back via
 * window.ReactNativeWebView.postMessage.
 */
import { useState, useCallback } from 'react';
import { View, Modal, ActivityIndicator, Text } from 'react-native';
import { WebView } from 'react-native-webview';

// Per R1 research: z.ai auth-captcha config
const CAPTCHA_CONFIG = {
  REGION: 'sgp',
  PREFIX: 'no8xfe',
  SCENE_ID: '36qgs6xb',
  MODE: 'embed',
};

// The HTML page loaded in the WebView. It initializes the Aliyun CAPTCHA SDK
// and posts the captcha_verify_param back to RN.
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
      padding: 20px;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    #captcha-element { margin: 16px 0; }
    #msg { font-size: 13px; color: #888; margin-top: 12px; text-align: center; }
  </style>
  <script src="https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js"></script>
</head>
<body>
  <div id="captcha-element"></div>
  <div id="msg">Verifying...</div>
  <script>
    window.initAliyunCaptcha({
      SceneId: '${CAPTCHA_CONFIG.SCENE_ID}',
      mode: '${CAPTCHA_CONFIG.MODE}',
      element: '#captcha-element',
      prefix: '${CAPTCHA_CONFIG.PREFIX}',
      region: '${CAPTCHA_CONFIG.REGION}',
      captchaVerifyCallback: function(captchaVerifyParam) {
        // Success — post the token back to React Native
        window.ReactNativeWebView.postMessage(JSON.stringify({
          type: 'success',
          captcha_verify_param: captchaVerifyParam,
        }));
        return true;
      },
      onBizResultCallback: function() {},
      getInstance: function(instance) {},
      slideStyle: { width: 300, height: 40 },
      language: 'en',
      // Explicit English strings — the SDK defaults to Chinese for some
      // UI text even with language:'en', so we override via captchaGetter.
      captchaGetter: function(captcha) {
        return {
          // Slider strings
          sliderTitle: 'Slide to verify',
          sliderSuccessText: 'Verified successfully',
          sliderFailText: 'Verification failed, please try again',
          sliderTipText: 'Drag the slider to complete the puzzle',
          // Intelligent (no-slider) strings
          intelligentTitle: 'Verifying...',
          intelligentSuccessText: 'Verification passed',
          intelligentFailText: 'Verification failed',
          // Button strings
          buttonText: 'Submit',
          // Error strings
          errorText: 'Network error, please retry',
          // Retry
          retryText: 'Retry',
        };
      },
    });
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

  const handleMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      try {
        const data = JSON.parse(event.nativeEvent.data);
        if (data.type === 'success' && data.captcha_verify_param) {
          onClose(data.captcha_verify_param);
        }
      } catch {
        // ignore parse errors
      }
    },
    [onClose],
  );

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={() => onClose(null)}>
      <View style={{ flex: 1, backgroundColor: '#161616' }}>
        <View style={{ paddingTop: 60, paddingHorizontal: 20, paddingBottom: 12 }}>
          <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700' }}>
            Verify you're human
          </Text>
          <Text style={{ color: '#888', fontSize: 13, marginTop: 4 }}>
            Complete the captcha to continue
          </Text>
        </View>
        {loading && (
          <View style={{ padding: 20 }}>
            <ActivityIndicator size="small" color="#0d9fff" />
          </View>
        )}
        <WebView
          source={{ html: CAPTCHA_HTML, baseUrl: 'https://chat.z.ai' }}
          onMessage={handleMessage}
          onLoad={() => setLoading(false)}
          style={{ flex: 1, backgroundColor: '#161616' }}
          javaScriptEnabled
          domStorageEnabled
        />
      </View>
    </Modal>
  );
}
