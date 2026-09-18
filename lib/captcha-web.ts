/**
 * Shared injected scripts for the Aliyun CAPTCHA WebViews (R1 §14).
 *
 * Used by BOTH consumers:
 *   - CaptchaModal      (visible challenge — autoShow: true, the web's
 *                        "re-trigger captcha flow", R2 §6.3)
 *   - CaptchaEngineView (hidden token engine — autoShow: false; tokens are
 *                        minted on demand via window.__rnCaptchaRequestToken,
 *                        mirroring the web's `oc = await BN()` pre-send fetch,
 *                        R1 §19.17)
 *
 * DEVICE-VERIFIED ROOT CAUSES (Metro log: panelFound=true visible=false 0x0,
 * instance.show() called → silence, no popup DOM ever created):
 *
 *   1. The web NEVER calls instance.show(). Decoded from the real z.ai bundle:
 *      `BN = async () => { ...; await ohe(); return new Promise((t,e) => {
 *      J2 = {resolve:t, reject:e}; OU(); }) }` where `OU()` is literally
 *      `document.getElementById("chat-captcha-trigger").click()`. The popup
 *      opens from a real CLICK on a hidden 1×1 <button>. instance.show()
 *      silently no-ops in this SDK build — our old trigger was wrong.
 *   2. The web sets `window.AliyunCaptchaConfig = { region, prefix }` BEFORE
 *      injecting AliyunCaptcha.js; the loader reads that global (init-params
 *      are fallbacks). We now set it in BRIDGE_JS, before any script loads.
 *   3. The web re-initialises the SDK BEFORE EVERY send (BN() nulls the cached
 *      init promise and re-runs initAliyunCaptcha), then clicks the button.
 *      We mirror that per-mint re-init.
 *   4. The web uses EVENT callbacks (`success`/`fail`/`onError`), NOT
 *      captchaVerifyCallback (that param only exists in the SDK's failover
 *      path). `success` receives the captchaVerifyParam directly.
 *   5. The site's own trigger elements are off-screen absolutes:
 *      element `position:absolute;left:-99999px;width:0;height:0`, button
 *      1×1 opacity:0 — so degenerate layout boxes are fine; the trigger
 *      METHOD was the bug.
 *   6. The 225KB AliyunCaptcha.js is a LOADER — the real popup/slider code is
 *      fetched at runtime from obfuscated CDN endpoints. Any failure there is
 *      silent, so BRIDGE_JS now hooks fetch/XHR + resource errors and forwards
 *      console.log/info too (was warn/error only — SDK logs its failures at
 *      info level).
 */

/** A real desktop/mobile Chrome UA — react-native-webview's Android default
 * contains "; wv)" which is a classic bot signal for Aliyun's risk engine.
 * Both the modal and the hidden engine use the SAME UA (one device, one
 * browser — truthful). */
export const CAPTCHA_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

/** Region/prefix for the chat scene (R1 §14). The z.ai bundle sets exactly
 * this global before injecting the SDK — the loader overrides init-params
 * with it. Host-agnostic in the real bundle (constant), so unconditional. */
export const ALIYUN_CAPTCHA_CONFIG_GLOBAL_JS = `window.AliyunCaptchaConfig = { region: 'sgp', prefix: 'no8xfe' };`;

/** Console + error + network bridge. Installs BEFORE content loads so every
 * page failure reaches Metro logs. Forwards console.log/info/warn/error
 * (capped), window error/unhandledrejection, RESOURCE load errors (script
 * injection failures — the SDK lazy-loads its popup UI), and captcha-related
 * fetch/XHR traffic with status codes. Also hides the site shell via a CSS
 * rule on the SPA roots — nodes appended later (the popup!) are untouched.
 *
 * SESSION PARITY (live-forensic root cause of "Captcha verification failed"):
 * the real web mints the token and sends the chat request in the SAME session
 * — the server binds the verification to it. We inject the APP's JWT as the
 * `token` cookie at document-start, BEFORE z.ai's own scripts run, so the
 * WebView's session IS the app's session (same user; the page sees an
 * existing login and never creates a second guest). Host-only cookie (no
 * domain attribute) so a later server-set HttpOnly token replaces — never
 * shadows — ours. */
export function buildBridgeJS(sessionToken: string | null): string {
  const tokenJson = JSON.stringify(sessionToken ?? '');
  return `
(function(){
  if (window.__rnBridgeInstalled) return;
  window.__rnBridgeInstalled = true;
  ${ALIYUN_CAPTCHA_CONFIG_GLOBAL_JS}
  var RN_TOKEN = ${tokenJson};
  window.__rnSessionToken = RN_TOKEN;
  try {
    if (RN_TOKEN) {
      document.cookie = 'token=' + RN_TOKEN + '; path=/; secure';
    }
  } catch (e) {}
  try {
    var st = document.createElement('style');
    st.id = 'rn-hide-site-style';
    st.textContent = '#__next, #root { display: none !important; }';
    (document.head || document.documentElement).appendChild(st);
  } catch(e){}
  var forwarded = 0, netCount = 0;
  var MAX_FORWARDS = 60, MAX_NET = 40;
  function post(m){ try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch(e){} }
  function text(a){
    if (a instanceof Error) return a.message || String(a);
    if (typeof a === 'object' && a !== null) { try { return JSON.stringify(a).slice(0, 300); } catch(e){ return String(a); } }
    return String(a);
  }
  function emit(level, args){
    if (forwarded >= MAX_FORWARDS) return;
    forwarded += 1;
    try {
      var s = Array.prototype.map.call(args, text).join(' ');
      post({ type:'log', level: level, text: s.slice(0, 500) });
    } catch(e){}
  }
  ['log','info','warn','error'].forEach(function(k){
    var orig = console[k] ? console[k].bind(console) : function(){};
    console[k] = function(){ emit(k, arguments); try { orig.apply(null, arguments); } catch(e){} };
  });
  window.addEventListener('error', function(e){
    if (e && e.target && e.target.tagName && /script|link|img/i.test(e.target.tagName)) {
      post({ type:'log', level:'res', text:'resource failed: ' + String(e.target.src || e.target.href || '').slice(0, 180) });
      return;
    }
    post({ type:'log', level:'pageerror', text: String((e && e.message) || e).slice(0,500) });
  }, true);
  window.addEventListener('unhandledrejection', function(e){
    var r = e && e.reason; emit('unhandled', [ (r && r.message) || r ]);
  });
  function captchaUrl(u){ return /captcha|aliyun|alicdn|aliapp/i.test(String(u || '')); }
  try {
    var of = window.fetch;
    if (of) {
      window.fetch = function(input, init){
        var url = (input && input.url) || String(input || '');
        var p = of.apply(this, arguments);
        if (captchaUrl(url) && netCount < MAX_NET) {
          netCount += 1;
          p.then(function(res){ post({ type:'log', level:'net', text:'fetch ' + res.status + ' ' + String(url).slice(0, 160) }); })
           .catch(function(err){ post({ type:'log', level:'net', text:'fetch ERR ' + String((err && err.message) || err).slice(0, 100) + ' ' + String(url).slice(0, 160) }); });
        }
        return p;
      };
    }
  } catch(e){}
  try {
    var oOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url){
      try { this.__rnUrl = String(url || ''); } catch(e){}
      return oOpen.apply(this, arguments);
    };
    var oSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function(){
      var self = this;
      try {
        if (captchaUrl(self.__rnUrl) && netCount < MAX_NET) {
          netCount += 1;
          self.addEventListener('load', function(){
            post({ type:'log', level:'net', text:'xhr ' + self.status + ' ' + String(self.__rnUrl).slice(0, 160) });
            /* The -verify roundtrip verdict is THE ground truth for why the
             * server later rejects a param — capture its response body. */
            if (/-verify|captcha-open/i.test(String(self.__rnUrl))) {
              try { post({ type:'log', level:'net', text:'verify body ' + String(self.responseText || '').slice(0, 360) }); } catch(e2){}
            }
          });
          self.addEventListener('error', function(){ post({ type:'log', level:'net', text:'xhr ERR ' + String(self.__rnUrl).slice(0, 160) }); });
        }
      } catch(e){}
      return oSend.apply(this, arguments);
    };
  } catch(e){}
  post({ type:'log', level:'bridge', text:'bridge installed @ ' + String(location.href).slice(0,120) });
  /* Structured readiness signal (decoupled from the captcha SDK): once RN
   * sees this, the page can take page-context completion requests
   * (window.__rnSendChat) even if AliyunCaptcha.js never boots. */
  post({ type:'bridge_ready', message: String(location.href).slice(0,120) });
  /* FE-VERSION SCRAPE — once per page load: after the page loads, fetch the
   * root HTML and scrape the deployed bundle version (prod-fe-*). A stale
   * bundled X-FE-Version constant gets 426-class rejections; the live value
   * is posted via the bridge, stored by lib/captcha-engine.ts (getFeVersion)
   * and used by BOTH send transports. Guarded by a flag so the load event
   * and any re-injection can never double-scrape within one document. */
  try {
    var scrapeFe = function(){
      if (window.__rnFeVersionScraped) return;
      window.__rnFeVersionScraped = true;
      fetch(location.origin + '/', { credentials:'include' })
        .then(function(r){ return r.text(); })
        .then(function(t){
          var m = t.match(/prod-fe-[0-9][0-9.]*/);
          if (m) post({ type:'fe_version', version: m[0] });
        })
        .catch(function(){});
    };
    if (document.readyState === 'complete') scrapeFe();
    else window.addEventListener('load', scrapeFe);
  } catch(e){}
})();
`;
}

export interface BootstrapOptions {
  /** true: open the popup right after boot (visible challenge flow).
   *  false: init only — tokens are minted later via __rnCaptchaRequestToken. */
  autoShow: boolean;
  /** App JWT — re-asserted by the harvest loop if the page drops it. */
  sessionToken?: string | null;
}

/** Page-side chat-completions transport (AUTH-PARITY — msg-13 root cause).
 *
 * Live-forensic chain that closed here: Aliyun PASSES our minted token
 * (verify body T001/VerifyResult:true), the retry request carries it, yet
 * z.ai answers "Captcha verification failed". The web mints the token AND
 * sends the completion from the SAME browser context — the server binds
 * verification to that context (cookies incl. HttpOnly, the ARMS _arms_uid
 * device identity per R1 §15.3, Chrome UA, browser-set Origin/Referer). Our
 * WebView minted but the request went out natively (RN XHR) → context
 * mismatch → reject. The AUTH captcha works precisely because mint+consume
 * happen inside the auth page — this gives the completion the same property:
 * the request is issued BY the page that minted, and the SSE stream is
 * bridged back to RN chunk-by-chunk into the existing parser.
 *
 * Handshake:
 *   1. RN injects the body in chunks: __rnChatBodyAppend(<json string chunk>)
 *      (chunked because injectJavaScript is one IPC transaction per call).
 *   2. RN calls __rnSendChat(meta) — meta:{reqId,url,token,sig,feVersion,
 *      acceptLanguage}. Authorization/X-Signature/X-FE-Version still come
 *      from RN (same values the native path used); X-Device-ID is read HERE
 *      from the page's own localStorage exactly like the web's ghe()
 *      (R1 §15.3); cookies ride via credentials:'include'; Origin/Referer/UA
 *      are set by the browser itself.
 *   3. Page streams the SSE body back: {type:'send_status'|'send_chunk'|
 *      'send_done'|'send_error', reqId} → lib/captcha-engine.ts routes them
 *      into lib/chat-api.ts's shared SSE pipeline.
 *   4. RN aborts via __rnAbortChat (in-page AbortController). */
export function buildSendChatJS(): string {
  return `
(function(){
  if (window.__rnSendChatInstalled) return;
  window.__rnSendChatInstalled = true;
  function post(m){ try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch(e){} }
  window.__rnChatBody = '';
  window.__rnChatBodyAppend = function(c){ try { window.__rnChatBody += String(c || ''); } catch(e){} };
  window.__rnAbortChat = function(){ try { if (window.__rnChatAbort) window.__rnChatAbort.abort(); } catch(e){} };
  window.__rnSendChat = function(meta){
    meta = meta || {};
    var reqId = String(meta.reqId || '');
    function post2(m){ m.reqId = reqId; post(m); }
    var bodyStr = '';
    try { bodyStr = String(window.__rnChatBody || ''); } catch(e){}
    window.__rnChatBody = '';
    if (!bodyStr) { post2({ type:'send_error', message:'body chunks lost (page reloaded mid-injection?)' }); return; }
    if (window.__rnChatAbort) { try { window.__rnChatAbort.abort(); } catch(e){} }
    var ctrl = new AbortController();
    window.__rnChatAbort = ctrl;
    (async function(){
      try {
        /* R1 §15.3 — the web's ghe(): _arms_uid first, then scan any
         * localStorage value matching the uid_ format. This is the device
         * identity the server's risk engine knows from RUM telemetry. */
        var devId = null;
        try {
          var t = localStorage.getItem('_arms_uid');
          if (t && /^uid_[A-Za-z0-9]{7,}$/.test(t)) devId = t;
          if (!devId) {
            for (var i = 0; i < localStorage.length; i++) {
              var k = localStorage.key(i); if (!k) continue;
              var v = localStorage.getItem(k);
              if (v && /^uid_[A-Za-z0-9]{7,}$/.test(v)) { devId = v; break; }
            }
          }
        } catch(e0){}
        var headers = {
          'Authorization': 'Bearer ' + String(meta.token || ''),
          'Content-Type': 'application/json',
          'Accept-Language': String(meta.acceptLanguage || 'en-US'),
          'X-FE-Version': String(meta.feVersion || ''),
          'X-Signature': String(meta.sig || ''),
          'Accept': 'text/event-stream',
          /* Parity header observed on working web clients (risk-engine region
           * hint) — matches the native fallback transport in chat-api. */
          'x-region': 'overseas'
        };
        if (devId) headers['X-Device-ID'] = devId;
        post2({ type:'send_debug', text:'page-context fetch ' + String(meta.url || '').slice(0, 90) + ' deviceId=' + (devId ? 'present' : 'absent') });
        var res = await fetch(String(meta.url || ''), {
          method: 'POST',
          headers: headers,
          credentials: 'include',
          body: bodyStr,
          signal: ctrl.signal
        });
        post2({ type:'send_status', status: res.status });
        if (!res.ok) {
          var errText = '';
          try { errText = (await res.text()).slice(0, 200); } catch(e1){}
          post2({ type:'send_error', message:'HTTP ' + res.status + ' ' + errText });
          return;
        }
        if (!res.body || !res.body.getReader) {
          var whole = await res.text();
          post2({ type:'send_chunk', text: whole });
          post2({ type:'send_done' });
          return;
        }
        var reader = res.body.getReader();
        var dec = new TextDecoder();
        var buf = '';
        var flushTimer = null;
        function flush(){
          if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
          if (buf) { var t2 = buf; buf = ''; post2({ type:'send_chunk', text: t2 }); }
        }
        function scheduleFlush(){ if (!flushTimer) flushTimer = setTimeout(flush, 20); }
        for (;;) {
          var r = await reader.read();
          if (r.done) break;
          buf += dec.decode(r.value, { stream: true });
          if (buf.length >= 8192) flush(); else scheduleFlush();
        }
        try { buf += dec.decode(); } catch(e2){}
        flush();
        post2({ type:'send_done' });
      } catch(err) {
        var name = (err && err.name) || '';
        post2({ type:'send_error', message: name === 'AbortError' ? '__ABORTED__' : String((err && err.message) || err).slice(0, 300) });
      }
    })();
  };
  post({ type:'log', level:'bridge', text:'send-chat transport installed (page-context completions)' });
})();
`;
}

/** Bootstraps the captcha SDK on the real chat.z.ai page — the same sequence
 * as the web's BN(): ensure SDK → (re)init with the site's exact config →
 * click the hidden trigger button. Idempotent per document load.
 *
 * Also runs the cookie HARVEST loop: posts the JS-visible session/WAF cookies
 * (document.cookie) to RN every 8s so native chat requests can carry the same
 * session context (lib/cookie-jar.ts). HttpOnly cookies (token/acw_tc) are
 * invisible to JS — the ones we CAN see are exactly the WAF bot-check set. */
export function buildBootstrapJS(opts: BootstrapOptions): string {
  const autoShow = opts.autoShow ? 'true' : 'false';
  const tokenJson = JSON.stringify(opts.sessionToken ?? '');
  return `
(function(){
  function post(m){ try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch(e){} }
  if (window.__rnCaptchaBooted) { post({ type:'log', level:'boot', text:'bootstrap re-run — already booted, skipping' }); return; }
  window.__rnCaptchaBooted = true;
  var AUTO_SHOW = ${autoShow};
  var RN_TOKEN = ${tokenJson};

  /* F5: mint lifecycle flag. A traceless auto-pass NEVER shows a popup —
   * that IS the normal success, not a wedged mint. Settled = this mint
   * attempt reached a terminal state (success OR a real captcha_error); the
   * popup probes must stop second-guessing it. Without this they fired a
   * false 'popup never appeared' captcha_error at 5.5s, making the engine
   * reload MID-MINT and manufacturing stale-token / dead-bridge windows. */
  window.__rnMintSettled = false;

  /* ---- cookie harvest (session parity, see lib/cookie-jar.ts) ------- */
  function harvestCookies(){
    try {
      var c = String(document.cookie || '');
      var keep = [];
      c.split(';').forEach(function(p){
        var n = String(p).split('=')[0] || '';
        if (/^(ssxmod_itna2?|acw_tc|cdn_sec_tc|acw_sc__v2|token)$/i.test(n.trim())) keep.push(p.trim());
      });
      post({ type:'cookies', cookie: keep.join('; ') });
      if (RN_TOKEN && c.indexOf('token=') === -1) {
        try { document.cookie = 'token=' + RN_TOKEN + '; path=/; secure'; } catch(e2){}
      }
    } catch(e){}
  }
  harvestCookies();
  setInterval(harvestCookies, 8000);

  /* ---- device id harvest (R1 §15.3) ---------------------------------
   * The X-Device-ID the web sends IS the ARMS SDK's _arms_uid from THIS
   * page's localStorage. Bridge it out so NATIVE requests (fallback
   * transport / other endpoints) can present the same device identity the
   * WebView session has (lib/device-id.ts setWebviewDeviceId). */
  function ghe(){
    try {
      var t0 = localStorage.getItem('_arms_uid');
      if (t0 && /^uid_[A-Za-z0-9]{7,}$/.test(t0)) return t0;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i); if (!k) continue;
        var v = localStorage.getItem(k);
        if (v && /^uid_[A-Za-z0-9]{7,}$/.test(v)) return v;
      }
    } catch(e){}
    return null;
  }
  var lastDeviceId = null;
  function postDeviceId(){
    var d = ghe();
    if (d && d !== lastDeviceId) { lastDeviceId = d; post({ type:'device_id', value: d }); }
  }
  postDeviceId();
  setInterval(postDeviceId, 15000);

  function isCaptchaNode(n){
    if (!n || n.nodeType !== 1) return false;
    var s = String(n.id || '') + ' ' + String(n.className || '');
    return /captcha|aliyun/i.test(s);
  }
  /* ONE-SHOT hide of the site shell present at bootstrap time. The Aliyun
   * popup appends itself to <body> AFTER this — never touched. */
  function hideSiteUI(){
    try {
      Array.prototype.slice.call(document.body.children).forEach(function(el){
        if (isCaptchaNode(el)) return;
        el.setAttribute('data-rn-seen', '1');
        try { el.style.setProperty('display','none','important'); } catch(e){}
      });
    } catch(e){}
  }

  /* SDK loader wait: 40 x 500ms = 20s budget (the old 6s window starved on
   * slow CDN round-trips — live log: "initAliyunCaptcha still missing after
   * script injection" while the request used the native fallback and got
   * CAPTCHA_VERIFICATION_FAILED). A tag that neither errors nor executes
   * (stalled loader) is re-injected every ~6s; progress is logged so the
   * Metro console shows the wait instead of a silent give-up. */
  var SDK_URL = 'https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js';
  function ensureSDK(cb, tries){
    if (window.initAliyunCaptcha) { cb(); return; }
    var tag = document.getElementById('rn-captcha-sdk');
    if (!tag) {
      var s = document.createElement('script');
      s.id = 'rn-captcha-sdk';
      s.src = SDK_URL;
      s.onerror = function(){
        post({ type:'log', level:'net', text:'AliyunCaptcha.js load error — will re-inject' });
        try { if (s.parentNode) s.parentNode.removeChild(s); } catch(e1){}
      };
      (document.head || document.body).appendChild(s);
    } else if (tries > 0 && tries % 12 === 0) {
      /* No onerror, no execution for ~6s — stalled load. Re-inject. */
      post({ type:'log', level:'net', text:'AliyunCaptcha.js stalled — re-injecting' });
      try { if (tag.parentNode) tag.parentNode.removeChild(tag); } catch(e2){}
    }
    if (tries >= 40) { post({ type:'captcha_error', message:'initAliyunCaptcha still missing after script injection (20s)' }); return; }
    if (tries > 0 && tries % 10 === 0) {
      post({ type:'log', level:'boot', text:'waiting for AliyunCaptcha.js… ' + (tries * 0.5).toFixed(1) + 's' });
    }
    setTimeout(function(){ ensureSDK(cb, tries + 1); }, 500);
  }

  /* Site-parity trigger elements: off-screen absolutes (the real web uses
   * exactly this shape — element 0x0, button 1x1 opacity:0). */
  function ensureElements(){
    if (!document.getElementById('rn-captcha-element')) {
      var el = document.createElement('div');
      el.id = 'rn-captcha-element';
      el.style.cssText = 'position:absolute;left:-99999px;top:-99999px;width:0;height:0;overflow:hidden;pointer-events:none;';
      document.body.appendChild(el);
    }
    if (!document.getElementById('rn-captcha-trigger')) {
      var btn = document.createElement('button');
      btn.id = 'rn-captcha-trigger';
      btn.type = 'button';
      btn.setAttribute('aria-hidden', 'true');
      btn.tabIndex = -1;
      btn.style.cssText = 'position:absolute;left:-99999px;top:-99999px;width:1px;height:1px;opacity:0;';
      document.body.appendChild(btn);
    }
  }

  function triggerClick(){
    try {
      var b = document.getElementById('rn-captcha-trigger');
      if (b) { b.click(); post({ type:'log', level:'boot', text:'trigger clicked (web-parity open)' }); return true; }
      post({ type:'captcha_error', message:'trigger button missing' });
    } catch(e){ post({ type:'captcha_error', message:'trigger click failed: ' + String((e && e.message) || e) }); }
    return false;
  }

  /* ---- popup probe -------------------------------------------------
   * The SDK's popup DOM ids are built at runtime, so detect candidates by
   * behaviour: (a) top-level <body> children added after bootstrap,
   * (b) captcha/aliyun-named nodes outside our containers (excluding the
   * always-present error tip), (c) large fixed-position high-z-index
   * elements (popup masks). Reports the error tip's text — the SDK's own
   * error channel. */
  function probePopup(){
    try {
      var candidates = [];
      var seen = {};
      Array.prototype.slice.call(document.body.children).forEach(function(el){
        if (el.getAttribute('data-rn-seen')) return;
        if (el.id === 'rn-captcha-element' || el.id === 'rn-captcha-trigger' || el.id === 'rn-captcha-sdk') return;
        seen[el.tagName + (el.id ? '#' + el.id : '')] = true;
        candidates.push(el);
      });
      var named = document.querySelectorAll('[id*="captcha" i],[class*="captcha" i],[class*="aliyun" i]');
      for (var i = 0; i < named.length; i++) {
        var n = named[i];
        if (/^rn-captcha-/.test(String(n.id)) || n.id === 'aliyunCaptcha-common-errorTip' || n.id === 'aliyunCaptcha-common-errorText') continue;
        if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.tagName === 'LINK') continue;
        candidates.push(n);
      }
      try {
        var all = document.querySelectorAll('body *');
        for (var j = 0; j < all.length; j++) {
          var el2 = all[j];
          if (candidates.indexOf(el2) !== -1) continue;
          if (el2.id === 'rn-captcha-sdk' || el2.id === 'rn-captcha-element' || el2.id === 'rn-captcha-trigger') continue;
          var cs = getComputedStyle(el2);
          if (cs.position === 'fixed' && parseInt(cs.zIndex || '0', 10) > 500 && el2.offsetWidth > 40) candidates.push(el2);
        }
      } catch(e2){}
      var errTip = document.getElementById('aliyunCaptcha-common-errorTip') || document.getElementById('aliyunCaptcha-common-errorText');
      var errText = errTip ? String(errTip.textContent || '').slice(0, 120) : '';
      var visible = 0, detail = [];
      for (var k = 0; k < candidates.length && detail.length < 6; k++) {
        var c = candidates[k];
        var r = c.getBoundingClientRect();
        var d = getComputedStyle(c).display;
        var tag = (c.tagName || '?').toLowerCase() + (c.id ? '#' + c.id : '') + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' ' + d;
        detail.push(tag);
        if (r.width > 0 && r.height > 0 && d !== 'none') visible += 1;
      }
      if (errText) detail.push('errorTip:"' + errText + '"');
      post({ type:'popup_state', panelFound: candidates.length > 0, popupVisible: visible > 0, width: visible > 0 ? 1 : 0, height: visible > 0 ? 1 : 0, detail: detail.join(' | ').slice(0, 420) });
      return visible > 0;
    } catch(e){ return false; }
  }

  /* F5: probe timers are tracked so a settled mint cancels the rest — no
   * zombie probe may post captcha_error after success. */
  var probeTimers = [];
  function clearProbes(){
    for (var i = 0; i < probeTimers.length; i++) clearTimeout(probeTimers[i]);
    probeTimers = [];
  }
  function settleMint(){
    try { window.__rnMintSettled = true; } catch(e){}
    clearProbes();
  }
  function scheduleProbes(){
    clearProbes();
    [1200, 2800, 5500].forEach(function(t){
      probeTimers.push(setTimeout(function(){
        /* F5: a settled mint (traceless auto-pass OR an already-reported
         * error) is terminal — probes never override it with the false
         * 'popup never appeared' captcha_error. */
        if (window.__rnMintSettled) return;
        var anyVisible = probePopup();
        if (!anyVisible && t === 5500) {
          settleMint();
          post({ type:'captcha_error', message:'popup never appeared after trigger click — see net/probe logs' });
        }
      }, t));
    });
  }

  /* ---- challenge-visibility observer (silent-solve UX, Task 16) ------
   * A TRACELESS auto-pass NEVER renders popup DOM — that silence IS the
   * success. When the risk engine instead demands a REAL interactive
   * challenge, the SDK appends its popup (#aliyunCaptcha-mask /
   * #aliyunCaptcha-window etc.) to <body>. The interval probes only poll at
   * 1200/2800/5500ms, so a fast-rendering popup is noticed late. This
   * MutationObserver posts ONE 'challenge_visible' per mint (300ms debounce
   * re-checks the node still has a nonzero box — no false positives from
   * transient mounts) so RN can surface the engine fullscreen and the user
   * solves it in-place. Kept small + defensive; interval probes remain. */
  var challengeSeen = false;
  var challengeDebounce = null;
  function nodeHasVisibleCaptcha(n){
    /* Task 20 FIX 3: while a mint is SETTLED (success OR reported error) the
     * popup DOM churns — SDK teardown, success toasts, post-success cleanup.
     * None of it is a challenge; skip everything until the next mint
     * re-arms the flag (startChallenge). Mirrors the probes' settled guard. */
    try { if (window.__rnMintSettled) return false; } catch(e00){}
    if (!n || n.nodeType !== 1) return false;
    var list = [n];
    try {
      if (n.querySelectorAll) {
        var q = n.querySelectorAll('[id*="captcha" i],[class*="captcha" i],[id*="aliyun" i],[class*="aliyun" i]');
        for (var i = 0; i < q.length; i++) list.push(q[i]);
      }
    } catch(e0){}
    for (var j = 0; j < list.length; j++) {
      var el = list[j];
      var key = String(el.id || '') + ' ' + String(el.className || '');
      if (!/captcha|aliyun/i.test(key)) continue;
      if (/^rn-/i.test(String(el.id || ''))) continue; /* our own off-screen nodes */
      if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK') continue;
      /* Task 20 FIX 3: the error tip is ALWAYS mounted (probePopup excludes
       * exactly these nodes) — it must never latch challenge mode. */
      if (/aliyunCaptcha-common-error/i.test(key)) continue;
      /* Task 20 FIX 3: a node inside any display:none ancestor is invisible
       * no matter its own styles. The popup mounts near <body>, so a cheap
       * capped walk is enough. */
      var anc = el, hops = 0, hidden = false;
      while (anc && anc !== document.body && hops < 8) {
        try {
          if (getComputedStyle(anc).display === 'none') { hidden = true; break; }
        } catch(e3){ break; }
        anc = anc.parentElement;
        hops += 1;
      }
      if (hidden) continue;
      /* Task 20 FIX 3: box test on getBoundingClientRect (the probes' ground
       * truth) — offsetWidth/offsetHeight read 0 ONLY for display:none, so
       * visibility:hidden / offscreen / opacity:0 nodes all false-positived. */
      var rect = null;
      try { rect = el.getBoundingClientRect(); } catch(e4){}
      if (rect && rect.width > 0 && rect.height > 0) return true;
    }
    return false;
  }
  function installChallengeObserver(){
    try {
      if (!window.MutationObserver || window.__rnChallengeObserver) return;
      var mo = new MutationObserver(function(muts){
        if (challengeSeen) return;
        for (var i = 0; i < muts.length; i++) {
          var added = muts[i].addedNodes;
          for (var j = 0; j < added.length; j++) {
            if (!nodeHasVisibleCaptcha(added[j])) continue;
            var node = added[j];
            if (challengeDebounce) clearTimeout(challengeDebounce);
            /* ~300ms confirmation debounce: re-check the node still has a
             * nonzero box before reporting (no transient-mount flapping). */
            challengeDebounce = setTimeout(function(){
              challengeDebounce = null;
              if (challengeSeen) return;
              if (nodeHasVisibleCaptcha(node)) {
                challengeSeen = true;
                post({ type:'challenge_visible' });
              }
            }, 300);
            return;
          }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
      window.__rnChallengeObserver = mo;
    } catch(e){ /* observer is best-effort — interval probes remain */ }
  }

  /* BN() parity: (re)init the SDK with the site's exact config, then click
   * the hidden trigger — the web does this sequence before EVERY send. */
  function startChallenge(){
    /* F5: each mint attempt starts fresh — probes are meaningful again. */
    try { window.__rnMintSettled = false; } catch(e){}
    /* Task 16: re-arm the once-per-challenge visibility flag. */
    challengeSeen = false;
    if (challengeDebounce) { clearTimeout(challengeDebounce); challengeDebounce = null; }
    installChallengeObserver();
    ensureElements();
    var sceneId = location.hostname === 'chat.z.ai' ? 'didk33e0' : 'xswyjefn';
    try {
      window.initAliyunCaptcha({
        SceneId: sceneId,
        mode: 'popup',
        element: '#rn-captcha-element',
        button: '#rn-captcha-trigger',
        captchaLogoImg: 'https://z-cdn.chatglm.cn/z-ai/static/logo.svg',
        language: 'en',
        timeout: 10000,
        delayBeforeSuccess: false,
        success: function (captchaVerifyParam) {
          /* RAW passthrough — the web resolves BN() with this value and puts
           * it in the body UNCHANGED; the working auth captcha also forwards
           * it raw. Never String() it: if the SDK delivers an object,
           * String() would send "[object Object]" and the server verify
           * would always fail. Shape is logged so Metro shows the truth. */
          try {
            var desc = typeof captchaVerifyParam === 'string'
              ? 'string(' + captchaVerifyParam.length + ') ' + captchaVerifyParam.slice(0, 140)
              : typeof captchaVerifyParam + ' ' + JSON.stringify(captchaVerifyParam).slice(0, 140);
            post({ type:'log', level:'boot', text:'success param: ' + desc });
          } catch(e1){}
          if (captchaVerifyParam == null || captchaVerifyParam === '') {
            settleMint(); /* F5: mint attempt concluded (error) — stop the probes */
            post({ type:'captcha_error', message:'captcha success fired without a verify param' });
            return;
          }
          harvestCookies();
          settleMint(); /* F5: mint reached terminal SUCCESS — stop the probes */
          post({ type:'captcha_success', captchaVerifyParam: captchaVerifyParam });
        },
        fail: function (err) {
          settleMint(); /* F5: mint attempt concluded (error) — stop the probes */
          post({ type:'captcha_error', message:'captcha fail: ' + (typeof err === 'object' ? JSON.stringify(err).slice(0, 200) : String(err).slice(0, 200)) });
        },
        onError: function (err) {
          settleMint(); /* F5: mint attempt concluded (error) — stop the probes */
          post({ type:'captcha_error', message:'captcha onError: ' + (typeof err === 'object' ? JSON.stringify(err).slice(0, 200) : String(err).slice(0, 200)) });
        },
        getInstance: function (instance) {
          window.__rnCaptchaInstance = instance;
          post({ type:'captcha_ready', sceneId: sceneId });
          setTimeout(triggerClick, 120);
          scheduleProbes();
        }
      });
    } catch (err) {
      post({ type:'captcha_error', message:'initAliyunCaptcha threw: ' + String((err && err.message) || err) });
    }
  }

  window.__rnCaptchaRequestToken = function(){
    post({ type:'log', level:'engine', text:'token mint requested — re-init + trigger click' });
    if (window.initAliyunCaptcha) { startChallenge(); return; }
    /* Task 20 FIX 1: requestCaptchaToken now kicks on pageBridgeReady, so a
     * kick can arrive while AliyunCaptcha.js is still loading (up to 20s on a
     * slow CDN). initAliyunCaptcha would throw ('initAliyunCaptcha threw') →
     * captcha_error → null + engine reload. Defer via ensureSDK instead —
     * the mint starts the moment the loader is up. */
    ensureSDK(function(){ startChallenge(); }, 0);
  };
  window.__rnCaptchaProbe = function(){ probePopup(); };

  post({ type:'log', level:'boot', text:'bootstrap on ' + String(location.href).slice(0,120) + ' (autoShow=' + AUTO_SHOW + ')' });
  hideSiteUI();
  if (AUTO_SHOW) {
    /* Visible-challenge flow (CaptchaModal webview): open the popup right
     * after boot. Unchanged. */
    ensureSDK(function(){
      ensureElements();
      setTimeout(startChallenge, 100);
    }, 0);
  } else {
    /* Task 20 FIX 1 — BOOT DEADLOCK FIX: the engine page (autoShow:false)
     * used to ONLY log 'engine idle' at boot. captcha_ready was posted solely
     * from getInstance inside startChallenge (which runs only on a kick), and
     * requestCaptchaToken refused to kick without engineReady — which only
     * captcha_ready sets. Circular: no kick, no mint, no captcha_ready; every
     * send stalled 15s → parked → 25s dead air → fallback modal (the modal's
     * own autoShow:true webview masked the deadlock until c3c7248).
     *
     * captcha_ready now fires as soon as the SDK loader is up — it means
     * 'ready to mint ON REQUEST'. We deliberately do NOT auto-click the
     * trigger here: the idle page stays popup-free until __rnCaptchaRequestToken. */
    ensureSDK(function(){
      ensureElements();
      post({ type:'log', level:'engine', text:'engine idle — tokens mint on request' });
      post({ type:'captcha_ready' });
    }, 0);
  }
})();
`;
}
