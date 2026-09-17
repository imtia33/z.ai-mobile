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
 * rule on the SPA roots — nodes appended later (the popup!) are untouched. */
export const BRIDGE_JS = `
(function(){
  if (window.__rnBridgeInstalled) return;
  window.__rnBridgeInstalled = true;
  ${ALIYUN_CAPTCHA_CONFIG_GLOBAL_JS}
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
})();
`;

export interface BootstrapOptions {
  /** true: open the popup right after boot (visible challenge flow).
   *  false: init only — tokens are minted later via __rnCaptchaRequestToken. */
  autoShow: boolean;
}

/** Bootstraps the captcha SDK on the real chat.z.ai page — the same sequence
 * as the web's BN(): ensure SDK → (re)init with the site's exact config →
 * click the hidden trigger button. Idempotent per document load. */
export function buildBootstrapJS(opts: BootstrapOptions): string {
  const autoShow = opts.autoShow ? 'true' : 'false';
  return `
(function(){
  function post(m){ try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch(e){} }
  if (window.__rnCaptchaBooted) { post({ type:'log', level:'boot', text:'bootstrap re-run — already booted, skipping' }); return; }
  window.__rnCaptchaBooted = true;
  var AUTO_SHOW = ${autoShow};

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

  function scheduleProbes(){
    [1200, 2800, 5500].forEach(function(t){
      setTimeout(function(){
        var anyVisible = probePopup();
        if (!anyVisible && t === 5500) {
          post({ type:'captcha_error', message:'popup never appeared after trigger click — see net/probe logs' });
        }
      }, t);
    });
  }

  /* BN() parity: (re)init the SDK with the site's exact config, then click
   * the hidden trigger — the web does this sequence before EVERY send. */
  function startChallenge(){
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
            post({ type:'captcha_error', message:'captcha success fired without a verify param' });
            return;
          }
          post({ type:'captcha_success', captchaVerifyParam: captchaVerifyParam });
        },
        fail: function (err) {
          post({ type:'captcha_error', message:'captcha fail: ' + (typeof err === 'object' ? JSON.stringify(err).slice(0, 200) : String(err).slice(0, 200)) });
        },
        onError: function (err) {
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
    startChallenge();
  };
  window.__rnCaptchaProbe = function(){ probePopup(); };

  post({ type:'log', level:'boot', text:'bootstrap on ' + String(location.href).slice(0,120) + ' (autoShow=' + AUTO_SHOW + ')' });
  hideSiteUI();
  ensureSDK(function(){
    ensureElements();
    if (AUTO_SHOW) setTimeout(startChallenge, 100);
    else post({ type:'log', level:'engine', text:'engine idle — tokens mint on request' });
  }, 15);
})();
`;
}
