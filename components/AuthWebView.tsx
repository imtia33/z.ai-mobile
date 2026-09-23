/**
 * AuthWebView — loads the REAL z.ai auth page in a WebView bottom sheet.
 * With debug logging so you can see exactly what's happening.
 *
 * Per Rule 4.5: uses @expo/ui BottomSheet, never HeroUI.
 */
import { resolveScheme, theme } from '@/constants/tokens';
import { SecureStore } from '@/lib/secure-store-weak';
import {
    BottomSheetModal,
    BottomSheetView,
    type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { ActivityIndicator, Text, useColorScheme, View } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';

const AUTH_URL = 'https://chat.z.ai/auth';

// RN-side redaction (review 4-a A2): OAuth-callback URLs carry #token=<JWT>;
// logging them raw put the credential into OS/Metro logs.
function redactUrl(url: string): string {
  return String(url).replace(/([?&#])token=[^&]+/g, '$1token=<redacted>');
}

// Debug logger — sends messages to RN that show in the Expo log
function debugLog(msg: string, data?: unknown) {
  if (!__DEV__) return; // review 4-g: no auth logging in release builds
  console.log(`[AuthWebView] ${msg}`, data ?? '');
}

export interface AuthBottomSheetRef extends BottomSheetMethods {}

/** 39-2 (multi-account): profile of a freshly-exchanged z.ai account. */
export interface CapturedAccountProfile {
  userId: string;
  email: string;
  name: string;
  avatar: string;
}

export const AuthBottomSheet = forwardRef<
  AuthBottomSheetRef,
  {
    onClose: (success: boolean) => void;
    /** 39-2: OPTIONAL multi-account hook — fired after a successful
     * long-lived-token exchange with the account profile + token. When
     * absent (login.tsx / signup.tsx), behavior is byte-identical to the
     * pre-39-2 flow. NOT fired on the short-lived-hash-token fallback. */
    onAccountCaptured?: (
      profile: CapturedAccountProfile,
      token: string,
    ) => void;
  }
>(({ onClose, onAccountCaptured }, ref) => {
  const sheetRef = useRef<BottomSheetMethods>(null);
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const hasClosed = useRef(false);

  useImperativeHandle(ref, () => ({
    present: () => { debugLog('present() called'); hasClosed.current = false; sheetRef.current?.present(); },
    close: () => { debugLog('close() called'); sheetRef.current?.close(); },
    dismiss: () => sheetRef.current?.dismiss(),
    expand: () => sheetRef.current?.expand(),
    collapse: () => sheetRef.current?.collapse(),
    snapToIndex: (i: number) => sheetRef.current?.snapToIndex(i),
    snapToPosition: (p: string | number) => sheetRef.current?.snapToPosition(p),
    forceClose: () => sheetRef.current?.forceClose(),
  }));

  // JS injected into the WebView — intercepts the token + sends debug logs
  const INJECTED_JS = `
    (function() {
      var postMsg = function(type, data) {
        try {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: type, data: data }));
        } catch(e) {}
      };

      // SECURITY (review 3-c): never post the raw JWT to RN logs — only its
      // presence + length. The token travels via the dedicated 'token' channel.
      var redactUrl = function(url) {
        try { return String(url).replace(/([#&])token=[^&]+/g, '$1token=<redacted>'); }
        catch(e) { return '<unprintable>'; }
      };

      postMsg('debug', 'INJECTED_JS running on: ' + redactUrl(window.location.href));
      var _initialToken = localStorage.getItem('token') || '';
      postMsg('debug', 'localStorage.token at inject: ' + (_initialToken ? 'present (len ' + _initialToken.length + ')' : 'EMPTY'));

      // Method 1: Patch localStorage.setItem
      var originalSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = function(key, value) {
        originalSetItem(key, value);
        if (key === 'token' && value) {
          postMsg('debug', 'setItem caught token! Length: ' + value.length);
          postMsg('token', value);
        }
      };

      // Method 2: Patch the 'token' property setter (z.ai uses localStorage.token = x)
      var _token = localStorage.getItem('token') || '';
      try {
        Object.defineProperty(localStorage, 'token', {
          get: function() { return _token; },
          set: function(val) {
            _token = val;
            originalSetItem('token', val);
            if (val) {
              postMsg('debug', 'property setter caught token! Length: ' + val.length);
              postMsg('token', val);
            }
          },
          configurable: true
        });
        postMsg('debug', 'property setter patched OK');
      } catch(e) {
        postMsg('debug', 'property setter patch FAILED: ' + e.message);
      }

      // Method 3: Poll as backup
      var pollCount = 0;
      var lastToken = _token;
      var pollInterval = setInterval(function() {
        pollCount++;
        try {
          var rawToken = originalSetItem.call(localStorage, 'getItem', 'token') || localStorage.getItem('token');
          if (rawToken && rawToken !== lastToken) {
            lastToken = rawToken;
            _token = rawToken;
            postMsg('debug', 'poll caught token at poll #' + pollCount + '! Length: ' + rawToken.length);
            postMsg('token', rawToken);
            clearInterval(pollInterval);
          }
        } catch(e) {}
        if (pollCount % 10 === 0) {
          postMsg('debug', 'poll #' + pollCount + ' — no token yet. URL: ' + redactUrl(window.location.href));
        }
        if (pollCount > 600) clearInterval(pollInterval);
      }, 500);

      // Method 4: Watch URL hash
      function checkHash() {
        var hash = window.location.hash;
        if (hash && hash.indexOf('token=') !== -1) {
          var tokenMatch = hash.match(/[#&]token=([^&]+)/);
          if (tokenMatch) {
            var token = decodeURIComponent(tokenMatch[1]);
            postMsg('debug', 'hash caught token! Length: ' + token.length);
            postMsg('token', token);
          }
        }
      }
      checkHash();
      window.addEventListener('hashchange', checkHash);

      // Method 5: Watch for URL changes (navigation after login)
      var lastUrl = window.location.href;
      var urlInterval = setInterval(function() {
        if (window.location.href !== lastUrl) {
          lastUrl = window.location.href;
          postMsg('debug', 'URL changed to: ' + redactUrl(lastUrl));
          checkHash();
        }
      }, 200);

      postMsg('debug', 'All interception methods installed');
    })();
  `;

  /** 39-2: shared capture call — only invoked by parents that passed the
   * prop; guards guests and sessions without a usable id. */
  const emitAccountCaptured = useCallback(
    (session: { id?: unknown; email?: unknown; name?: unknown; profile_image_url?: unknown; role?: unknown }, token: string) => {
      if (!onAccountCaptured) return;
      if (typeof session.id !== 'string' || !session.id) return;
      if (session.role === 'guest') return; // guests never enter the index
      try {
        onAccountCaptured({
          userId: session.id,
          email: typeof session.email === 'string' ? session.email : '',
          name: typeof session.name === 'string' ? session.name : '',
          avatar: typeof session.profile_image_url === 'string' ? session.profile_image_url : '',
        }, token);
      } catch (captureErr) {
        debugLog('onAccountCaptured error: ' + (captureErr instanceof Error ? captureErr.message : String(captureErr)));
      }
    },
    [onAccountCaptured],
  );

  const handleMessage = useCallback(
    async (event: { nativeEvent: { data: string } }) => {
      try {
        const msg = JSON.parse(event.nativeEvent.data);

        if (msg.type === 'debug') {
          debugLog('[WebView] ' + msg.data);
          return;
        }

        if (msg.type === 'token' && msg.data) {
          const hashToken = msg.data;
          debugLog('HASH TOKEN RECEIVED! Length: ' + hashToken.length);

          // The hash token is SHORT-LIVED (expires in ~1 hour).
          // We need to exchange it for the REAL long-lived token via
          // GET /api/v1/auths/ with the hash token as Bearer.
          debugLog('Exchanging hash token for long-lived session token...');
          try {
            const res = await fetch('https://chat.z.ai/api/v1/auths/', {
              headers: { 'Authorization': `Bearer ${hashToken}` },
            });
            if (!res.ok) {
              debugLog('Token exchange FAILED: HTTP ' + res.status);
              throw new Error('HTTP ' + res.status);
            }
            const session = await res.json();
            if (session && session.token) {
              debugLog('Got long-lived token! Length: ' + session.token.length);
              debugLog('User: ' + session.name + ' (' + session.email + ') role: ' + session.role);

              // Store the REAL long-lived token (not the short-lived hash token)
              await SecureStore.setItemAsync('token', session.token, {
                keychainAccessible: SecureStore.WHEN_UNLOCKED,
              });
              await SecureStore.setItemAsync('auth_method', 'email');
              debugLog('Long-lived token stored in SecureStore');

              // 39-2: optional multi-account capture (no-op when prop absent)
              emitAccountCaptured(session, session.token);

              // Close the sheet (only once)
              if (!hasClosed.current) {
                hasClosed.current = true;
                debugLog('Closing bottom sheet...');
                sheetRef.current?.close();
                onClose(true);
                debugLog('onClose(true) called');
              }
            } else {
              debugLog('Session response had no token! Response: ' + JSON.stringify(session).substring(0, 200));
            }
          } catch (exchangeErr) {
            debugLog('Token exchange error: ' + (exchangeErr instanceof Error ? exchangeErr.message : String(exchangeErr)));
            // Fallback: store the hash token (better than nothing)
            await SecureStore.setItemAsync('token', hashToken, {
              keychainAccessible: SecureStore.WHEN_UNLOCKED,
            });
            await SecureStore.setItemAsync('auth_method', 'email');
            debugLog('Fallback: stored hash token (may expire)');
            if (!hasClosed.current) {
              hasClosed.current = true;
              sheetRef.current?.close();
              onClose(true);
            }
          }
        }
      } catch (err) {
        debugLog('handleMessage ERROR: ' + (err instanceof Error ? err.message : String(err)));
      }
    },
    [onClose, emitAccountCaptured],
  );

  // Log all navigation events + intercept token from URL natively
  const handleNavigation = useCallback(
    (e: WebViewNavigation) => {
      debugLog('Navigation: ' + redactUrl(e.url));

      // NATIVE token extraction — don't wait for injected JS
      // If the URL has #token=<jwt>, extract it right here
      const tokenMatch = e.url.match(/[#&]token=([^&]+)/);
      if (tokenMatch && !hasClosed.current) {
        const hashToken = decodeURIComponent(tokenMatch[1]);
        debugLog('NATIVE: caught token from URL! Length: ' + hashToken.length);

        // Exchange for long-lived token
        (async () => {
          try {
            debugLog('Exchanging hash token for long-lived session token...');
            const res = await fetch('https://chat.z.ai/api/v1/auths/', {
              headers: { 'Authorization': `Bearer ${hashToken}` },
            });
            if (!res.ok) {
              debugLog('Token exchange FAILED: HTTP ' + res.status);
              throw new Error('HTTP ' + res.status);
            }
            const session = await res.json();
            if (session && session.token) {
              debugLog('Got long-lived token! Length: ' + session.token.length);
              debugLog('User: ' + session.name + ' (' + session.email + ') role: ' + session.role);

              await SecureStore.setItemAsync('token', session.token, {
                keychainAccessible: SecureStore.WHEN_UNLOCKED,
              });
              await SecureStore.setItemAsync('auth_method', 'email');
              debugLog('Long-lived token stored in SecureStore');

              // 39-2: optional multi-account capture (no-op when prop absent)
              emitAccountCaptured(session, session.token);

              if (!hasClosed.current) {
                hasClosed.current = true;
                debugLog('Closing bottom sheet...');
                sheetRef.current?.close();
                onClose(true);
              }
            }
          } catch (err) {
            debugLog('Native token exchange error: ' + (err instanceof Error ? err.message : String(err)));
          }
        })();
      }

      return true;
    },
    [onClose, emitAccountCaptured],
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={['85%', '95%']}
      enableDynamicSizing={false}
      enableOverDrag={false}
      enablePanDownToClose={true}
      onClose={() => {
        debugLog('Bottom sheet onClose event');
        if (!hasClosed.current) {
          hasClosed.current = true;
          onClose(false);
        }
      }}
      backgroundStyle={{ backgroundColor: c.overlay }}
    >
      <BottomSheetView style={{ flex: 1 }}>
        {/* Header */}
        <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 }}>
          <Text style={{ color: c.foreground, fontSize: 16, fontWeight: '700' }}>
            Sign in to Zai
          </Text>
          <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>
            Swipe down to cancel
          </Text>
        </View>

        {/* The real z.ai auth page */}
        <View style={{ flex: 1, backgroundColor: c.background }}>
          <WebView
            source={{ uri: AUTH_URL }}
            onMessage={handleMessage}
            onShouldStartLoadWithRequest={handleNavigation}
            injectedJavaScript={INJECTED_JS}
            style={{ flex: 1, backgroundColor: c.background }}
            javaScriptEnabled
            domStorageEnabled
            cookiesEnabled
            sharedCookiesEnabled
            startInLoadingState={true}
            renderLoading={() => (
              <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.background }}>
                <ActivityIndicator size="large" color={c.chatAccent} />
              </View>
            )}
          />
        </View>
      </BottomSheetView>
    </BottomSheetModal>
  );
});

AuthBottomSheet.displayName = 'AuthBottomSheet';
