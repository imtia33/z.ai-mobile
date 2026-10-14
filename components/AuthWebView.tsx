/**
 * AuthWebView — loads the REAL z.ai auth page in a WebView bottom sheet.
 *
 * MULTI-ACCOUNT MODES (user directive: Google sign-in needs a prep step):
 *   mode='default'     → https://chat.z.ai/auth as-is (login screens, stale
 *                        re-auth of the SAME account). No storage clearing.
 *   mode='add'         → ADD-ACCOUNT: the WebView may still hold the PREVIOUS
 *                        account's web session (cookies + localStorage), which
 *                        would make /auth silently re-capture the active account
 *                        instead of signing in a new one. Cleared on present.
 *   mode='google-prep' → GOOGLE ADD-ACCOUNT: our DIY browser keeps its own
 *                        Google cookie jar — when Google only sees ONE session,
 *                        its OAuth auto-picks that account (no chooser). The
 *                        sheet therefore starts at accounts.google.com/
 *                        AddSession?continue=chat.z.ai/auth so the user signs
 *                        the OTHER Google account into the jar FIRST, then the
 *                        flow lands on /auth and the chooser picks between all
 *                        sessions.
 *
 * ANTI AUTO-PICK (both modes): every main-frame navigation to Google's OAuth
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
const GOOGLE_ADD_SESSION_URL =
  'https://accounts.google.com/AddSession?continue=' + encodeURIComponent(AUTH_URL);

export type AuthSheetMode = 'default' | 'add' | 'google-prep';

function initialUrlFor(mode: AuthSheetMode): string {
  return mode === 'google-prep' ? GOOGLE_ADD_SESSION_URL : AUTH_URL;
}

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

/** document-start stale-token removal for add-account modes — origin-scoped
 * to chat.z.ai so Google pages are untouched. Without this, a /auth load with
 * the PREVIOUS account's localStorage token bounces straight back to that
 * account and the sheet "captures" it instead of the new one. The NEW token
 * written during the OAuth callback lands AFTER document start, and the
 * native #token= URL interceptor catches it regardless. */
const CLEAR_STALE_TOKEN_JS = `
  try { if (location.hostname === 'chat.z.ai') localStorage.removeItem('token'); } catch (e) {}
  true;
`;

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
 * (12-G9 port from the desktop app; emitAccountCaptured already dropped
 * guests — the gap was the ACTIVE-token write path below.)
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
    /** Presentation mode (see the MULTI-ACCOUNT MODES doc above):
     * 'default' = plain sign-in; 'add' = clean add-account (stale z.ai
     * web-session token scrubbed at document start); 'google-prep' = starts
     * at Google's AddSession page so the OTHER Google account enters the
     * jar before the z.ai OAuth hop (whose chooser we force). */
    mode?: AuthSheetMode;
    /** 39-2: OPTIONAL multi-account hook — fired after a successful
     * long-lived-token exchange with the account profile + token. When
     * absent (login.tsx / signup.tsx), behavior is byte-identical to the
     * pre-39-2 flow. NOT fired on the short-lived-hash-token fallback. */
    onAccountCaptured?: (
      profile: CapturedAccountProfile,
      token: string,
    ) => void;
  }
>(({ onClose, onAccountCaptured, mode = 'default' }, ref) => {
  const sheetRef = useRef<BottomSheetMethods>(null);
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const hasClosed = useRef(false);
  // Mode-driven source: google-prep starts at Google's AddSession page, the
  // others at /auth. Reset on every present() so a sheet re-open never
  // resumes the previous presentation's token URL.
  const [src, setSrc] = useState(() => initialUrlFor(mode));

  useImperativeHandle(ref, () => ({
    present: () => {
      debugLog('present() called (mode=' + mode + ')');
      hasClosed.current = false;
      // NOTE: no cookie/storage statics — react-native-webview 13.x removed
      // them, and the real breakage vector is client-side anyway: the z.ai
      // web app gates /auth on its localStorage token, which
      // CLEAR_STALE_TOKEN_JS (injected before content loads in add modes)
      // scrubs. Google cookies are intentionally KEPT — the chooser must
      // list every Google session already in the jar.
      setSrc(initialUrlFor(mode));
      sheetRef.current?.present();
    },
    close: () => { debugLog('close() called'); sheetRef.current?.close(); },
    dismiss: () => sheetRef.current?.dismiss(),
    expand: () => sheetRef.current?.expand(),
    collapse: () => sheetRef.current?.collapse(),
    snapToIndex: (i: number) => sheetRef.current?.snapToIndex(i),
    snapToPosition: (p: string | number) => sheetRef.current?.snapToPosition(p),
    forceClose: () => sheetRef.current?.forceClose(),
  }), [mode]);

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
    [onClose, emitAccountCaptured],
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
        {/* Header — copy follows the sheet mode (add-account prep guidance) */}
        <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 8 }}>
          <Text style={{ color: c.foreground, fontSize: 16, fontWeight: '700' }}>
            {mode === 'google-prep'
              ? 'Add your Google account first'
              : mode === 'add'
                ? 'Add a z.ai account'
                : 'Sign in to Zynx'}
          </Text>
          <Text style={{ color: c.muted, fontSize: 12, marginTop: 2 }}>
            {mode === 'google-prep'
              ? 'Sign in with the OTHER Google account, then pick it on the chooser — swipe down to cancel'
              : 'Swipe down to cancel'}
          </Text>
        </View>

        {/* The real z.ai auth page */}
        <View style={{ flex: 1, backgroundColor: c.background }}>
          <WebView
            source={{ uri: src }}
            onMessage={handleMessage}
            onShouldStartLoadWithRequest={handleNavigation}
            injectedJavaScript={INJECTED_JS}
            injectedJavaScriptBeforeContentLoaded={
              mode !== 'default' ? CLEAR_STALE_TOKEN_JS : undefined
            }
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
