/**
 * Shared injected scripts for the Aliyun CAPTCHA WebView pages (R1 §14).
 *
 * Used by BOTH consumers:
 *   - CaptchaModal      (visible challenge — autoShow: true, the web's
 *                        "re-trigger captcha flow", R2 §6.3)
 *   - CaptchaEngineView (hidden token engine — autoShow: false; tokens are
 *                        minted on demand via window.__rnCaptchaRequestToken,
 *                        mirroring the web's `oc = await BN()` pre-send fetch,
 *                        R1 §19.17)
 *
 * Strategy: load the REAL https://chat.z.ai/ page (SceneId didk33e0 is bound
 * to that exact origin — genuine host, cookies, storage; a raw-HTML page with
 * a baseUrl imitation failed invisibly on device). BRIDGE_JS installs a
 * console/error bridge BEFORE content loads so in-page failures always reach
 * Metro logs. BOOTSTRAP_JS hides the site UI, ensures the SDK, creates unique
 * #rn-captcha-* containers and inits the SDK with the bundle's chat config.
 */

/** Console bridge — warn/error + page errors + unhandled rejections. The
 * site's own console traffic is throttled (MAX_CONSOLE_FORWARDS per load);
 * our own typed events bypass the throttle. */
export const BRIDGE_JS = `
(function(){
  if (window.__rnBridgeInstalled) return;
  window.__rnBridgeInstalled = true;
  var forwarded = 0;
  var MAX_FORWARDS = 30;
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

export interface BootstrapOptions {
  /** true: open the popup right after getInstance (visible challenge flow).
   *  false: only init — tokens are minted later via __rnCaptchaRequestToken. */
  autoShow: boolean;
}

/** Bootstraps the captcha SDK on the real chat.z.ai page. Idempotent per
 * document load (__rnCaptchaBooted guard — SPA internal navigations re-inject
 * harmlessly). */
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

  window.__rnCaptchaRequestToken = function(){
    try {
      var inst = window.__rnCaptchaInstance;
      if (!inst) { post({ type:'captcha_error', message:'token request but no captcha instance' }); return; }
      post({ type:'log', level:'engine', text:'token mint requested — instance.show()' });
      inst.show();
    } catch(e){
      post({ type:'captcha_error', message:'instance.show() failed: ' + String((e && e.message) || e) });
    }
  };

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
          if (AUTO_SHOW) {
            setTimeout(function () {
              try {
                if (instance && typeof instance.show === 'function') { instance.show(); post({ type:'log', level:'boot', text:'instance.show() called' }); return; }
              } catch (e) { post({ type:'log', level:'boot', text:'instance.show() threw: ' + e }); }
              try { document.getElementById('rn-captcha-trigger').click(); post({ type:'log', level:'boot', text:'trigger click fallback' }); }
              catch (e2) { post({ type:'captcha_error', message:'could not open captcha popup: ' + e2 }); }
            }, 80);
            verifyPopup();
          } else {
            post({ type:'log', level:'engine', text:'engine idle — tokens mint on request' });
          }
        }
      });
    } catch (err) {
      post({ type:'captcha_error', message:'initAliyunCaptcha threw: ' + String((err && err.message) || err) });
    }
  }

  post({ type:'log', level:'boot', text:'bootstrap on ' + String(location.href).slice(0,120) + ' (autoShow=' + AUTO_SHOW + ')' });
  ensureSDK(boot, 15);
})();
`;
}
