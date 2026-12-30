/**
 * AuthWebView — loads the REAL z.ai auth page in a WebView bottom sheet.
 *
 * ANTI AUTO-PICK: every main-frame navigation to Google's OAuth
 * authorization endpoints (accounts.google.com/o/oauth2/*) is rewritten to
 * carry prompt=select_account — Google's documented OIDC prompt value that
 * forces the "Choose an account" page (with "Use another account") instead of
 * silently continuing with the only available session.
 *
 * NAVIGATION ALLOW-LIST: only the auth flow's own hosts (z.ai + the three
 * OAuth provider families + their asset/WAF CDNs — see AUTH_NAV_ALLOW_RE)
 * may load in this sheet; every other http(s) navigation is blocked
 * (Windows electron/auth.cjs onNavigation parity, commit f641986).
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
import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Text, useColorScheme, View } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';

const AUTH_URL = 'https://chat.z.ai/auth';

/** Google's add-session flow: sign in ANOTHER Google account WITHOUT dropping
 * the sessions already in the jar, then continue back into the z.ai auth page
 * (whose OAuth hops get the chooser forced by forceSelectAccount below). */

/**
 * Rewrite a Google OAuth authorization URL to force the account chooser.
 * Returns null when the URL is NOT a Google OAuth authorization request, or
 * when it already carries prompt=select_account (loop guard — the rewritten
 * request must pass through untouched).
 */
export function forceSelectAccount(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname !== 'accounts.google.com') return null;
    // /o/oauth2/auth and /o/oauth2/v2/auth — the main-frame authorization
    // endpoints z.ai's "Continue with Google" redirects through. The chooser
    // (AccountChooser) and account management pages are left untouched.
    if (!u.pathname.startsWith('/o/oauth2/')) return null;
    const prev = (u.searchParams.get('prompt') ?? '').trim();
    if (prev.split(/[\s+]+/).includes('select_account')) return null;
    u.searchParams.set('prompt', prev ? `${prev} select_account` : 'select_account');
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * NAVIGATION ALLOW-LIST (Windows electron/auth.cjs:184 parity, final form
 * after desktop commit f641986 "add github.com to OAuth navigation allow-
 * list"). Desktop hardens its sign-in window with the same enumeration — the
 * intent is defense-in-depth: enumerate EVERY domain the auth flow
 * legitimately touches, and stop everything else (desktop's onNavigation:
 * off-list navigations are stopped, not killed — `win.webContents.stop()`;
 * the mobile equivalent in onShouldStartLoadWithRequest is `return false`).
 *
 * Covers all three OAuth providers chat.z.ai/auth offers plus their asset/
 * WAF CDNs (Windows auth.cjs comment, verbatim list):
 *   Google → accounts.google.com / googleusercontent.com / google.com / gstatic.com
 *   GitHub → github.com / githubusercontent.com / github.io (OAuth + asset CDN)
 *   Z.ai   → chat.z.ai + alicdn / aliyuncs / aliyun.com / aliapp / z-cdn (Aliyun WAF)
 */
const AUTH_NAV_ALLOW_RE =
  /chat\.z\.ai|accounts\.google\.com|googleusercontent\.com|google\.com|gstatic\.com|github\.com|githubusercontent\.com|github\.io|alicdn|aliyuncs|aliyun\.com|aliapp|z-cdn/i;

/**
 * Allow-list gate for a navigation request in the auth sheet. Non-http(s)
 * internal loads (about:blank etc.) pass — they never reach desktop's
 * will-navigate hook either; off-list http/https navigations (redirect/
 * phishing hosts) are blocked, exactly as desktop stops them.
 */
function isAuthNavigationAllowed(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return true;
  return AUTH_NAV_ALLOW_RE.test(url);
}

// RN-side redaction (review 4-a A2): OAuth-callback URLs carry #token=<JWT>;
// logging them raw put the credential into OS/Metro logs.
function redactUrl(url: string): string {
  return String(url).replace(/([?&#])token=[^&]+/g, '$1token=<redacted>');
}

// Debug logger — sends messages to RN that show in the Expo log
function debugLog(msg: string, data?: unknown) {
  if (!__DEV__) return; // review 4-g: no auth logging in release builds
}

/** Shape of the GET /api/v1/auths/ exchange response — typed loosely with
 * unknown fields, exactly the guards the capture flow performs at runtime. */
interface AuthSessionResponse {
  id?: unknown;
  email?: unknown;
  name?: unknown;
  profile_image_url?: unknown;
  role?: unknown;
  token?: unknown;
}

/**
 * GUEST BOOT-SESSION REJECTION — the root cause of "sign-in auto signs me up
 * with a guest account": chat.z.ai/auth MINTS A GUEST SESSION on boot and
 * writes its JWT to localStorage('token') (verified live: email
 * "guest-…@guest.com"). Interception Methods 1–3 can capture that write and
 * the exchange would resolve a role:'guest' SessionUser — a "successful"
 * guest sign-in nobody asked for. Every capture path guards with this.
 * (12-G9 port from the desktop app.)
 */
function isGuestAuthSession(session: AuthSessionResponse): boolean {
  if (session.role === 'guest') return true;
  return typeof session.email === 'string' && /^guest-.*@guest/i.test(session.email);
}

/**
 * JWT-side guest check for the exchange-failure fallback path: decode the
 * payload (no verification — a classification, not a trust decision) and
 * reject the auth page's boot-minted guest JWTs ({id, email:"guest-…"}).
 */
function looksLikeGuestJwt(jwt: string): boolean {
  try {
    const parts = jwt.split('.');
    if (parts.length < 2) return false;
    let payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (payload.length % 4 !== 0) payload += '=';
    const parsed = JSON.parse(base64UrlDecode(payload)) as Record<string, unknown>;
    if (parsed.role === 'guest') return true;
    return typeof parsed.email === 'string' && /^guest-.*@guest/i.test(parsed.email);
  } catch {
    return false;
  }
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** base64url decoder for the JWT payload — Hermes has no atob (the same
 * fact lib/signature.ts builds its atobPolyfill on); same 6-bit
 * accumulate/flush loop. ASCII-only payloads (the guest email pattern) are
 * all this classification needs. */
function base64UrlDecode(data: string): string {
  const clean = data.replace(/[^A-Za-z0-9+/]/g, '');
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < clean.length; i++) {
    const idx = B64_ALPHABET.indexOf(clean[i]);
    if (idx < 0) continue;
    value = (value << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}

export interface AuthBottomSheetRef extends BottomSheetMethods {}

export const AuthBottomSheet = forwardRef<
  AuthBottomSheetRef,
  {
    onClose: (success: boolean) => void;
  }
>(({ onClose }, ref) => {
  const sheetRef = useRef<BottomSheetMethods>(null);
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const hasClosed = useRef(false);
  // Source URL — always the real /auth page. Reset on every present() so a
  // sheet re-open never resumes the previous presentation's token URL.
  const [src, setSrc] = useState(AUTH_URL);

  useImperativeHandle(ref, () => ({
    present: () => {
      debugLog('present() called');
      hasClosed.current = false;
      setSrc(AUTH_URL);
      sheetRef.current?.present();
    },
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
              // GUEST BOOT-SESSION REJECTION: the auth page's own guest mint is
              // not a sign-in — keep the flow armed for the real login instead
              // of "successfully" signing the guest in.
              if (isGuestAuthSession(session)) {
                debugLog('guest boot-session capture ignored (waiting for the real sign-in)');
                return;
              }
              debugLog('Got long-lived token! Length: ' + session.token.length);
              debugLog('User: ' + session.name + ' (' + session.email + ') role: ' + session.role);

              // Store the REAL long-lived token (not the short-lived hash token)
              await SecureStore.setItemAsync('token', session.token, {
                keychainAccessible: SecureStore.WHEN_UNLOCKED,
              });
              await SecureStore.setItemAsync('auth_method', 'email');
              debugLog('Long-lived token stored in SecureStore');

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
            // Fallback: store the hash token (better than nothing) — but NEVER
            // a guest boot-session JWT (decoded payload email guest-…@guest.com).
            if (looksLikeGuestJwt(hashToken)) {
              debugLog('hash-token fallback rejected: guest boot-session JWT');
              return;
            }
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
    [onClose],
  );

  // Log all navigation events + intercept token from URL natively
  const handleNavigation = useCallback(
    (e: WebViewNavigation) => {
      debugLog('Navigation: ' + redactUrl(e.url));

      // ANTI AUTO-PICK: Google silently continues with the ONLY signed-in
      // Google account in this WebView's jar when the OAuth request carries
      // no prompt. Force the chooser (it also offers "Use another account")
      // on every Google OAuth hop — the rewritten URL is re-entered with
      // select_account already present, so this cannot loop.
      const rewritten = forceSelectAccount(e.url);
      if (rewritten) {
        debugLog('Forcing Google account chooser: ' + redactUrl(rewritten));
        setSrc(rewritten);
        return false;
      }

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
              // GUEST BOOT-SESSION REJECTION (see isGuestAuthSession).
              if (isGuestAuthSession(session)) {
                debugLog('guest boot-session URL-token capture ignored');
                return;
              }
              debugLog('Got long-lived token! Length: ' + session.token.length);
              debugLog('User: ' + session.name + ' (' + session.email + ') role: ' + session.role);

              await SecureStore.setItemAsync('token', session.token, {
                keychainAccessible: SecureStore.WHEN_UNLOCKED,
              });
              await SecureStore.setItemAsync('auth_method', 'email');
              debugLog('Long-lived token stored in SecureStore');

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

      // NAVIGATION ALLOW-LIST (Windows auth.cjs onNavigation parity):
      // after the chooser rewrite and token capture above, every http(s)
      // navigation must hit an allow-listed host — a z.ai-side redirect (or
      // injected page) trying to steer this auth sheet to an arbitrary
      // phishing domain is blocked here instead of loading freely.
      if (!isAuthNavigationAllowed(e.url)) {
        debugLog('Navigation BLOCKED by auth allow-list: ' + redactUrl(e.url));
        return false;
      }

      return true;
    },
    [onClose],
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
            Sign in to Zynx
          </Text>
          <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>
            Swipe down to cancel
          </Text>
        </View>

        {/* The real z.ai auth page */}
        <View style={{ flex: 1, backgroundColor: c.background }}>
          <WebView
            source={{ uri: src }}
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
