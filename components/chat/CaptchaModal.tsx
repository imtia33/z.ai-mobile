/**
 * CaptchaModal v2 — Aliyun CAPTCHA challenge, run on the REAL chat.z.ai page.
 *
 * WHY v2 (device failure report: "close button visible, verification panel
 * never appears") — v1 loaded a raw HTML string with baseUrl="https://chat.z.ai"
 * and drove the Aliyun SDK from it. Every failure inside that page was SILENT:
 * script load, SDK init, config fetch, risk check, instance.show() — none of
 * it surfaced to RN, so a blank modal was undiagnosable. v2 strategy:
 *
 *   1. Load https://chat.z.ai/ itself (the user's own suggestion, and the
 *      environment where the captcha demonstrably works — SceneId didk33e0 is
 *      bound to that exact origin, R1 §14.3). location.host is genuinely
 *      chat.z.ai, cookies/storage behave, no origin-imitation edge cases.
 *   2. Bridge EVERYTHING (R1 §14 contract):
 *      - console bridge (warn/error) + window.onerror + unhandledrejection
 *        installed before content loads → every page failure lands in Metro
 *        logs (/tmp/expo.log) via postMessage.
 *      - bootstrap (after load): hide the site's UI (existing children inline-
 *        hidden; MutationObserver hides future site nodes but whitelists
 *        captcha/aliyun nodes so the SDK's own popup stays visible), ensure
 *        AliyunCaptcha.js is loaded (site loads it lazily — we inject if
 *        window.initAliyunCaptcha is missing), create OUR OWN containers
 *        (#rn-captcha-element / #rn-captcha-trigger — unique ids avoid
 *        colliding with the site's own chat-captcha-* nodes), initAliyunCaptcha
 *        with the bundle's chat config (host-conditional SceneId, mode popup,
 *        region sgp, prefix no8xfe, slide 320×40, logo — R1 §14.3/§14.4),
 *        instance.show() with button-click fallback (the same "re-trigger"
 *        the web performs), then verify the popup actually appeared and
 *        report popup_state.
 *   3. Never trust silence: a watchdog demands captcha_ready within 25s of
 *      page load, else auto-reloads (up to 2 in-session retries), then surfaces
 *      an error pill with the last known message + a Retry button. Every bridge
 *      message is console-logged so the device is always diagnosable from here.
 *   4. On solve, captchaVerifyCallback posts the raw token to RN (single-use
 *      server token — forwarded to onVerified immediately, R1 §19.16 retry).
 *
 * RN chrome: dim overlay + status pill (loading → preparing → ready / error)
 * + ✕ Close. The slide puzzle, popup styling and success state are all the
 * SDK's own visuals rendered inside the WebView.
 *
 * NEXT (BN()-parity, R1 §19.17): a hidden CaptchaEngine WebView that pre-fetches
 * tokens before each send (oc=await BN() on the web) so the slider mostly never
 * shows. Built on the same bridge/bootstrap.
 */

import React, { useCallback, useRef, useState } from 'react';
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

/* ------------------------------------------------------------------ */
/* Injected scripts                                                    */
/* ------------------------------------------------------------------ */

/**
 * Installed BEFORE content loads so nothing can emit unobserved. The site's
 * own console noise is heavy — only warn/error/page errors are forwarded.
 */
const BRIDGE_JS = `
(function(){
  if (window.__rnBridgeInstalled) return;
  window.__rnBridgeInstalled = true;
  function post(m){ try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch(e){} }
  function text(a){
    if (a instanceof Error) return a.message || String(a);
    if (typeof a === 'object' && a !== null) { try { return JSON.stringify(a).slice(0, 300); } catch(e){ return String(a); } }
    return String(a);
  }
  function emit(level, args){
    try {
      var s = Array.prototype.map.call(args, text).join(' ');
      post({ type:'log', level: level, text: s.slice(0, 500) });
    } catch(e){}
  }
  ['warn','error'].forEach(function(k){
    var orig = console[k] ? console[k].bind(console) : function(){};
    console[k] = function(){ emit(k, arguments); try { orig.apply(null, arguments); } catch(e){} };
  });
  window.addEventListener('error', function(e){
    post({ type:'log', level:'pageerror', text: String((e && e.message) || e).slice(0,500) });
  });
  window.addEventListener('unhandledrejection', function(e){
    var r = e && e.reason; emit('unhandled', [ (r && r.message) || r ]);
  });
  post({ type:'log', level:'bridge', text:'bridge installed @ ' + String(location.href).slice(0,120) });
})();
`;

/**
 * Runs after each page load. Self-contained: hides site UI, ensures the SDK,
 * boots OUR captcha instance on unique element ids and auto-shows the popup,
 * then verifies the popup landed in the DOM.
 */
const BOOTSTRAP_JS = `
(function(){
  function post(m){ try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch(e){} }
  if (window.__rnCaptchaBooted) { post({ type:'log', level:'boot', text:'bootstrap re-run — already booted, skipping' }); return; }
  window.__rnCaptchaBooted = true;

  function isCaptchaNode(n){
    if (!n || n.nodeType !== 1) return false;
    var s = String(n.id || '') + ' ' + String(n.className || '');
    return /captcha|aliyun/i.test(s);
  }
  function hide(el){ try { el.style.setProperty('display','none','important'); } catch(e){} }
  function hideSiteUI(){
    try {
      Array.prototype.slice.call(document.body.children).forEach(function(el){
        if (el.id === 'rn-captcha-root' || isCaptchaNode(el)) return;
        hide(el);
      });
    } catch(e){}
  }
  try {
    var mo = new MutationObserver(function(muts){
      muts.forEach(function(m){
        Array.prototype.slice.call(m.addedNodes).forEach(function(n){
          if (n.nodeType !== 1) return;
          if (n.id === 'rn-captcha-root' || isCaptchaNode(n)) return;
          hide(n);
        });
      });
    });
    mo.observe(document.body, { childList: true });
  } catch(e){ post({ type:'log', level:'boot', text:'MutationObserver unavailable: ' + e }); }

  function ensureSDK(cb, triesLeft){
    if (window.initAliyunCaptcha) { cb(); return; }
    if (!document.getElementById('rn-captcha-sdk')) {
      var s = document.createElement('script');
      s.id = 'rn-captcha-sdk';
      s.src = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
      s.onerror = function(){ post({ type:'captcha_error', message:'AliyunCaptcha.js failed to load from o.alicdn.com' }); };
      (document.head || document.body).appendChild(s);
    }
    if (triesLeft <= 0) { post({ type:'captcha_error', message:'initAliyunCaptcha still missing after script injection' }); return; }
    setTimeout(function(){ ensureSDK(cb, triesLeft - 1); }, 400);
  }

  function verifyPopup(){
    setTimeout(function(){
      try {
        var el = document.getElementById('rn-captcha-element');
        var panel = document.querySelector('[id*="captcha" i], [class*="captcha" i], [class*="aliyun" i]');
        var popupVisible = false;
        if (panel && panel !== el) {
          var r = panel.getBoundingClientRect();
          popupVisible = r.width > 0 && r.height > 0;
        }
        post({ type:'popup_state', panelFound: !!(panel || (el && el.childElementCount > 0)), popupVisible: popupVisible });
      } catch(e){}
    }, 1500);
  }

  function boot(){
    hideSiteUI();
    var root = document.createElement('div');
    root.id = 'rn-captcha-root';
    var el = document.createElement('div');
    el.id = 'rn-captcha-element';
    var btn = document.createElement('button');
    btn.id = 'rn-captcha-trigger';
    btn.style.display = 'none';
    root.appendChild(el);
    root.appendChild(btn);
    document.body.appendChild(root);

    var sceneId = location.hostname === 'chat.z.ai' ? 'didk33e0' : 'xswyjefn';
    try {
      window.initAliyunCaptcha({
        SceneId: sceneId,
        mode: 'popup',
        element: '#rn-captcha-element',
        button: '#rn-captcha-trigger',
        region: 'sgp',
        prefix: 'no8xfe',
        language: 'en',
        slideStyle: { width: 320, height: 40 },
        captchaLogoImg: 'https://z-cdn.chatglm.cn/z-ai/static/logo.svg',
        captchaVerifyCallback: function (captchaVerifyParam) {
          post({ type:'captcha_success', captchaVerifyParam: captchaVerifyParam });
          return { captchaResult: true, bizResult: true };
        },
        onBizResultCallback: function () {},
        getInstance: function (instance) {
          window.__rnCaptchaInstance = instance;
          post({ type:'captcha_ready', sceneId: sceneId });
          setTimeout(function () {
            try {
              if (instance && typeof instance.show === 'function') { instance.show(); post({ type:'log', level:'boot', text:'instance.show() called' }); return; }
            } catch (e) { post({ type:'log', level:'boot', text:'instance.show() threw: ' + e }); }
            try { document.getElementById('rn-captcha-trigger').click(); post({ type:'log', level:'boot', text:'trigger click fallback' }); }
            catch (e2) { post({ type:'captcha_error', message:'could not open captcha popup: ' + e2 }); }
          }, 80);
          verifyPopup();
        }
      });
    } catch (err) {
      post({ type:'captcha_error', message:'initAliyunCaptcha threw: ' + String((err && err.message) || err) });
    }
  }

  post({ type:'log', level:'boot', text:'bootstrap on ' + String(location.href).slice(0,120) });
  ensureSDK(boot, 15);
})();
`;

/* ------------------------------------------------------------------ */
/* Bridge message shape                                                */
/* ------------------------------------------------------------------ */

type CaptchaEvent =
  | { type: 'log'; level: string; text: string }
  | { type: 'captcha_ready'; sceneId?: string }
  | { type: 'captcha_success'; captchaVerifyParam?: string }
  | { type: 'captcha_error'; message?: string }
  | { type: 'popup_state'; panelFound?: boolean; popupVisible?: boolean }
  | { type: 'reload' }; // internal: session → parent watchdog request

type Phase = 'loading' | 'preparing' | 'ready' | 'error';

const WATCHDOG_MS = 25000;
const MAX_AUTO_RELOADS = 2;

/**
 * One mounted WebView "session". Mounted fresh per modal open and per retry,
 * so its watchdog refs reset naturally without any effect churn (same
 * conditional-mount pattern as v1). Owns: page load, injections, watchdog.
 * Reload decisions live in the PARENT (refs inside here would reset on every
 * remount and loop forever). Business outcomes go up via onEvent.
 */
const CaptchaSession = React.memo(function CaptchaSession({
  onEvent,
}: {
  onEvent: (e: CaptchaEvent) => void;
}) {
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settledRef = useRef(false);

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  }, []);

  const armWatchdog = useCallback(() => {
    clearWatchdog();
    watchdogRef.current = setTimeout(() => {
      onEvent({
        type: 'log',
        level: 'watchdog',
        text: `no captcha_ready within ${WATCHDOG_MS / 1000}s — asking parent to reload`,
      });
      // Parent counts reloads (it survives session remounts) and either
      // remounts this session or surfaces the error pill.
      onEvent({ type: 'reload' });
    }, WATCHDOG_MS);
  }, [clearWatchdog, onEvent]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let msg: CaptchaEvent;
      try {
        msg = JSON.parse(event.nativeEvent.data) as CaptchaEvent;
      } catch {
        return;
      }
      switch (msg.type) {
        case 'log':
          console.log(`[captcha-web][${msg.level}] ${msg.text}`);
          return;
        case 'captcha_ready':
          clearWatchdog();
          onEvent(msg);
          return;
        case 'captcha_success':
          if (settledRef.current || !msg.captchaVerifyParam) return;
          settledRef.current = true;
          clearWatchdog();
          onEvent(msg);
          return;
        case 'popup_state':
          console.log(`[captcha-web][popup] panelFound=${msg.panelFound} visible=${msg.popupVisible}`);
          onEvent(msg);
          return;
        case 'captcha_error':
          clearWatchdog();
          onEvent(msg);
          return;
      }
    },
    [clearWatchdog, onEvent],
  );

  const handleLoadEnd = useCallback(() => {
    onEvent({ type: 'log', level: 'nav', text: 'page load finished — bootstrap injected' });
    armWatchdog();
  }, [armWatchdog, onEvent]);

  return (
    <WebView
      source={{ uri: 'https://chat.z.ai/' }}
      originWhitelist={['*']}
      javaScriptEnabled
      domStorageEnabled
      setSupportMultipleWindows={false}
      injectedJavaScriptBeforeContentLoaded={BRIDGE_JS}
      injectedJavaScript={BOOTSTRAP_JS}
      onMessage={handleMessage}
      onLoadEnd={handleLoadEnd}
      onShouldStartLoadWithRequest={(req) => {
        const ok = /chat\.z\.ai|alicdn|aliyuncs|z-cdn|aliyun\.com/i.test(req.url);
        if (!ok) console.log('[captcha-web][nav] blocked external navigation:', req.url.slice(0, 120));
        return ok;
      }}
      onHttpError={(e) => console.log('[captcha-web][http]', e.nativeEvent.statusCode, e.nativeEvent.url.slice(0, 120))}
      onRenderProcessGone={(e) => {
        console.log('[captcha-web][crash] render process gone:', e.nativeEvent.didCrash);
        onEvent({ type: 'captcha_error', message: 'Page process was killed — press Retry.' });
      }}
      onError={(e) => {
        console.log('[captcha-web][error]', e.nativeEvent.description?.slice(0, 200));
      }}
      style={{ flex: 1, backgroundColor: '#ffffff' }}
      {...(Platform.OS === 'android' ? { androidLayerType: 'hardware' as const } : {})}
    />
  );
});

/* ------------------------------------------------------------------ */
/* Modal chrome                                                        */
/* ------------------------------------------------------------------ */

const PHASE_LABEL: Record<Phase, string> = {
  loading: 'Loading chat.z.ai…',
  preparing: 'Preparing security check…',
  ready: 'Verification ready',
  error: 'Verification failed to start',
};

export function CaptchaModal({ visible, onVerified, onDismiss }: CaptchaModalProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const settledRef = useRef(false);
  const reloadsRef = useRef(0); // survives session remounts — owns the reload budget

  const [phase, setPhase] = useState<Phase>('loading');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionKey, setSessionKey] = useState(0);

  const handleEvent = useCallback(
    (e: CaptchaEvent) => {
      switch (e.type) {
        case 'log':
          return; // already logged inside the session
        case 'captcha_ready':
          setPhase('ready');
          setErrorMsg(null);
          return;
        case 'captcha_success':
          if (settledRef.current) return;
          settledRef.current = true;
          onVerified(e.captchaVerifyParam as string);
          return;
        case 'popup_state':
          // Diagnostics only — logged in session; presence of the popup is
          // ultimately proven by the SDK's own ready/success callbacks.
          return;
        case 'captcha_error':
          setPhase('error');
          setErrorMsg(e.message || 'Unknown captcha error');
          return;
        case 'reload':
          if (reloadsRef.current < MAX_AUTO_RELOADS) {
            reloadsRef.current += 1;
            setSessionKey((k) => k + 1);
            setPhase('loading');
          } else {
            setPhase('error');
            setErrorMsg(
              `Page did not reach the verification step within ${WATCHDOG_MS / 1000}s (${MAX_AUTO_RELOADS} auto-reloads exhausted)`,
            );
          }
          return;
      }
    },
    [onVerified],
  );

  const handleRetry = useCallback(() => {
    settledRef.current = false;
    reloadsRef.current = 0; // manual retry renews the auto-reload budget
    setPhase('loading');
    setErrorMsg(null);
    setSessionKey((k) => k + 1);
  }, []);

  const handleClose = useCallback(() => {
    settledRef.current = false;
    reloadsRef.current = 0;
    onDismiss();
  }, [onDismiss]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={{ flex: 1, backgroundColor: isDark ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0.35)' }}>
        {/* Fresh WebView per open / per retry — clean SDK + page state, refs
            reset by unmount (no effect-driven state churn). */}
        {visible && <CaptchaSession key={`captcha-session-${sessionKey}`} onEvent={handleEvent} />}

        {/* Status / error pill — bottom-left, above the (hidden) site UI. */}
        <View
          pointerEvents={phase === 'error' ? 'box-none' : 'none'}
          style={{ position: 'absolute', left: 16, right: 90, bottom: 24 }}
        >
          <View
            style={{
              alignSelf: 'flex-start',
              maxWidth: '100%',
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 12,
              backgroundColor: isDark ? 'rgba(30,30,36,0.94)' : 'rgba(255,255,255,0.96)',
              borderWidth: 1,
              borderColor: phase === 'error' ? '#c2410c' : isDark ? '#2a2a30' : '#e4e4e7',
            }}
          >
            {phase !== 'ready' && phase !== 'error' && (
              <View
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 5,
                  backgroundColor: '#0d9fff',
                  opacity: 0.8,
                }}
              />
            )}
            <Text
              numberOfLines={3}
              style={{ flexShrink: 1, fontSize: 12, color: phase === 'error' ? '#c2410c' : isDark ? '#c9c9d1' : '#3f3f46' }}
            >
              {phase === 'error' ? `${PHASE_LABEL.error} — ${errorMsg ?? ''}` : PHASE_LABEL[phase]}
            </Text>
          </View>
          {phase === 'error' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry verification"
              onPress={handleRetry}
              style={({ pressed }) => ({
                alignSelf: 'flex-start',
                marginTop: 10,
                paddingHorizontal: 18,
                paddingVertical: 10,
                minHeight: 44,
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#0d9fff',
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff' }}>Retry</Text>
            </Pressable>
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel verification"
          onPress={handleClose}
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
