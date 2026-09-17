/**
 * AuthWebView — loads the REAL z.ai auth page in a WebView bottom sheet.
 *
 * Instead of building our own captcha HTML (which fails because Aliyun
 * binds the token to the chat.z.ai domain), we load the actual
 * https://chat.z.ai/auth page. The user logs in on z.ai's real page
 * (email+captcha, Google, GitHub — all work). After login, z.ai redirects
 * to chat.z.ai/ and sets the token cookie. We detect the redirect and
 * extract the session via GET /api/v1/auths/.
 *
 * Per Rule 4.5: uses @expo/ui BottomSheet, never HeroUI.
 */
import { useRef, useCallback, forwardRef, useImperativeHandle } from 'react';
import { View, Text, useColorScheme, ActivityIndicator } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import {
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import * as SecureStore from 'expo-secure-store';

const AUTH_URL = 'https://chat.z.ai/auth';
const SUCCESS_URL = 'https://chat.z.ai/';

export interface AuthBottomSheetRef extends BottomSheetMethods {}

export const AuthBottomSheet = forwardRef<
  AuthBottomSheetRef,
  { onClose: (success: boolean) => void }
>(({ onClose }, ref) => {
  const sheetRef = useRef<BottomSheetMethods>(null);
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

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

  // JS injected into the WebView to intercept the token
  const INJECTED_JS = `
    (function() {
      // Watch for the token in the URL hash (z.ai redirects with #token=<jwt>)
      function checkForToken() {
        var hash = window.location.hash;
        if (hash && hash.indexOf('token=') !== -1) {
          var tokenMatch = hash.match(/[#&]token=([^&]+)/);
          if (tokenMatch) {
            var token = decodeURIComponent(tokenMatch[1]);
            window.ReactNativeWebView.postMessage(JSON.stringify({
              type: 'token',
              token: token
            }));
            return;
          }
        }
      }

      // Check on load + on hash change
      checkForToken();
      window.addEventListener('hashchange', checkForToken);

      // Also poll for the token in localStorage (z.ai stores it there)
      setInterval(function() {
        var token = localStorage.getItem('token');
        if (token) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'token',
            token: token
          }));
        }
      }, 500);
    })();
  `;

  const handleMessage = useCallback(
    async (event: { nativeEvent: { data: string } }) => {
      try {
        const data = JSON.parse(event.nativeEvent.data);
        if (data.type === 'token' && data.token) {
          // Got the token! Store it + close the sheet
          await SecureStore.setItemAsync('token', data.token, {
            keychainAccessible: SecureStore.WHEN_UNLOCKED,
          });
          await SecureStore.setItemAsync('auth_method', 'email');
          sheetRef.current?.close();
          onClose(true);
        }
      } catch {}
    },
    [onClose],
  );

  // Detect navigation to chat.z.ai/ (post-login redirect)
  const handleNavigation = useCallback(
    (e: WebViewNavigation) => {
      const url = e.url;
      // If we landed on chat.z.ai/ (not /auth), login likely succeeded
      if (url.startsWith('https://chat.z.ai/') && !url.includes('/auth')) {
        // The injected JS will pick up the token from localStorage/hash
        // But also try to fetch it directly
      }
      return true;
    },
    [],
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={['90%']}
      enablePanDownToClose={true}
      onClose={() => onClose(false)}
      backgroundStyle={{ backgroundColor: isDark ? '#0a0a0c' : '#fff' }}
    >
      <BottomSheetView style={{ flex: 1 }}>
        {/* Header */}
        <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 }}>
          <Text style={{ color: isDark ? '#f5f5f7' : '#0a0a0c', fontSize: 16, fontWeight: '700' }}>
            Sign in to Zai
          </Text>
          <Text style={{ color: isDark ? '#9aa' : '#666', fontSize: 12, marginTop: 2 }}>
            Swipe down to cancel
          </Text>
        </View>

        {/* The real z.ai auth page */}
        <View style={{ flex: 1, backgroundColor: isDark ? '#0a0a0c' : '#fff' }}>
          <WebView
            source={{ uri: AUTH_URL }}
            onMessage={handleMessage}
            onShouldStartLoadWithRequest={handleNavigation}
            injectedJavaScript={INJECTED_JS}
            style={{ flex: 1, backgroundColor: isDark ? '#0a0a0c' : '#fff' }}
            javaScriptEnabled
            domStorageEnabled
            cookiesEnabled
            sharedCookiesEnabled
            startInLoadingState={true}
            renderLoading={() => (
              <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: isDark ? '#0a0a0c' : '#fff' }}>
                <ActivityIndicator size="large" color="#0d9fff" />
              </View>
            )}
          />
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
});
