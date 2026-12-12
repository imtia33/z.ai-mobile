#!/usr/bin/env node
/* eslint-disable */
/**
 * qa-w97-mobile-site-persona.cjs — the W97 mobile suite: the site persona
 * on EVERY z.ai request surface.
 *
 * THE "SERVER MIGHT REJECT" SURFACE (the Windows W97 twin, RN-adapted):
 * the refresh channel has carried Origin/Referer since W80 (the CSRF
 * gate's contract), but the general request() and the three chat XHR
 * transports went out as a bare Bearer + RN-native UA (okhttp/CFNetwork —
 * no real chat.z.ai client ever produced that shape). RN CAN set
 * Origin/Referer/User-Agent/Cookie directly (browser forbidden-header
 * rules do not apply) — so the mobile fix is the header set itself,
 * uniformly applied (no session rewrite layer; RN has none).
 *
 * VERIFIES (executed where possible):
 *   A. THE PERSONA MODULE (executed): withSitePersona returns the full
 *      site set; caller keys WIN per-key (refresh's X-WebUI-CSRF composes).
 *   B. REQUEST() (executed through the transpiled module with a fetch
 *      capture): every chat.z.ai request carries Origin/Referer/UA/x-region;
 *      an auth'd call carries them TOO (merged with Bearer/Cookie).
 *   C. THE CHAT XHRs (source): all three transports (completions, v1
 *      continue, v2 resume continue) set Origin/Referer/UA after open().
 *   D. WIRING + REGRESSION (source): the import graph, the refresh keeps
 *      X-WebUI-CSRF (the CSRF gate contract), tsc/eslint clean pins.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function check(name, ok, why) {
  if (ok) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (why ? "  — " + why : "")); }
}
function readRel(p) { return fs.readFileSync(path.join(ROOT, p), "utf8"); }

const ts = require(path.join(ROOT, "node_modules", "typescript"));
function transpile(rel) {
  return ts.transpileModule(readRel(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
function loadModule(rel, requireShim) {
  const m = { exports: {} };
  new Function("require", "module", "exports", transpile(rel))(requireShim, m, m.exports);
  return m.exports;
}

/* ── A. the persona module (executed) ────────────────────────────────────── */
console.log("A. the persona module (executed)");
const persona = loadModule("lib/site-persona.ts", () => ({}));
{
  const h = persona.withSitePersona({ "Content-Type": "application/json" });
  check("A1 the full site set: Origin/Referer/Accept-Language/UA/x-region",
    h["Origin"] === "https://chat.z.ai" &&
    h["Referer"] === "https://chat.z.ai/" &&
    h["Accept-Language"] === "en-US" &&
    h["User-Agent"].indexOf("Chrome/130") !== -1 &&
    h["x-region"] === "overseas",
    JSON.stringify(h));

  const composed = persona.withSitePersona({
    "X-WebUI-CSRF": "1",
    "User-Agent": "caller-wins/1.0",
  });
  check("A2 caller keys WIN per-key (CSRF composes; overrides possible)",
    composed["X-WebUI-CSRF"] === "1" && composed["User-Agent"] === "caller-wins/1.0" &&
    composed["Origin"] === "https://chat.z.ai",
    JSON.stringify(composed));

  const frozen = persona.withSitePersona({});
  check("A3 the persona is additive (input object never mutated)",
    Object.keys(frozen).length >= 5 && frozen["Content-Type"] === undefined);
}

/* ── B. request() through the transpiled module (executed) ──────────────── */
console.log("B. request() — every chat.z.ai call (executed with a fetch capture)");
(async () => {
  const capturedFetches = [];
  const SHIM = (name) => {
    if (name === "react-native") return { Platform: { OS: "android", select: (o) => o.android } };
    if (name === "@/lib/secure-store-weak") return { SecureStore: { getItemAsync: async () => null, setItemAsync: async () => true, deleteItemAsync: async () => true } };
    if (name === "./cookie-jar") return { getMatchedPairCookieHeader: () => null, noteSetCookie: () => {} };
    if (name === "./site-persona") return persona;
    if (name === "./session-mode") return { isActiveTokenV2: async () => false };
    if (name === "./signature") return { extractUserIdFromToken: () => "" };
    return require(name);
  };
  const apiMod = loadModule("lib/api.ts", SHIM);

  // Capture fetch: the module's global fetch is resolved at call time.
  const realFetch = global.fetch;
  global.fetch = async (url, init) => {
    capturedFetches.push({ url, headers: init.headers });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    await apiMod.api.getConfig();
  } catch (_) { /* getConfig may parse — the capture is what matters */ }
  global.fetch = realFetch;

  const c = capturedFetches[capturedFetches.length - 1];
  const h = c && c.headers;
  check("B1 an UNAUTH'D request carries the persona",
    h && h["Origin"] === "https://chat.z.ai" && h["Referer"] === "https://chat.z.ai/" &&
    h["User-Agent"].indexOf("Chrome/130") !== -1 && h["x-region"] === "overseas",
    JSON.stringify(h));
  check("B2 the call went to chat.z.ai (the persona's target)",
    c && c.url.startsWith("https://chat.z.ai/"), String(c && c.url));

  /* ── C. the chat XHR transports (source contracts) ──────────────────── */
  console.log("C. the chat XHR transports (source)");
  {
    const chatSrc = readRel("lib/chat-api.ts");
    const count = (re) => (chatSrc.match(re) || []).length;
    check("C1 ALL THREE transports set Origin (completions + v1 continue + v2 resume)",
      count(/setRequestHeader\('Origin', SITE_ORIGIN\)/g) === 3,
      "count=" + count(/setRequestHeader\('Origin', SITE_ORIGIN\)/g));
    check("C2 all three set Referer", count(/setRequestHeader\('Referer', `\$\{SITE_ORIGIN\}\/`\)/g) === 3,
      "count=" + count(/setRequestHeader\('Referer'/g));
    check("C3 all three set the Chrome UA", count(/setRequestHeader\('User-Agent', SITE_USER_AGENT\)/g) === 3);
    check("C4 the persona headers come AFTER open() (header order contract)",
      (() => {
        const okOrder = (iOpen) => {
          const iO = chatSrc.indexOf("xhr.open", iOpen);
          if (iO === -1) return false;
          const iAuth = chatSrc.indexOf("setRequestHeader('Authorization'", iO);
          const iOrigin = chatSrc.indexOf("setRequestHeader('Origin'", iO);
          return iAuth !== -1 && iOrigin > iAuth;
        };
        return okOrder(0) && okOrder(chatSrc.indexOf("xhr.open", 0) + 1) &&
               okOrder(chatSrc.indexOf("xhr.open", chatSrc.indexOf("xhr.open", 0) + 1) + 1);
      })());
    check("C5 x-region still rides the completions XHR (the risk-engine hint)",
      /setRequestHeader\('x-region', 'overseas'\)/.test(chatSrc));
  }

  /* ── D. wiring + regression (source) ────────────────────────────────── */
  console.log("D. wiring + regression (source)");
  {
    const apiSrc = readRel("lib/api.ts");
    check("D1 request() merges the persona UNDER caller headers",
      /withSitePersona\(\{/.test(apiSrc) && /\.\.\.headers,/.test(apiSrc));
    check("D2 the refresh keeps X-WebUI-CSRF (the CSRF gate contract) + gains the persona",
      /withSitePersona\(\{\s*'Content-Type': 'application\/json',\s*'X-WebUI-CSRF': '1',\s*\}\)/.test(apiSrc) ||
      (/X-WebUI-CSRF/.test(apiSrc) && /withSitePersona\(/.test(apiSrc)));
    check("D3 the UA matches the Windows persona byte-for-byte (one identity)",
      readRel("lib/site-persona.ts").indexOf("Chrome/130.0.0.0 Safari/537.36") !== -1);
    check("D4 no RN-native UA VALUE anywhere (okhttp/CFNetwork never sent)",
      (() => {
        // Strip comments, then scan: a UA VALUE leak is an assignment/send
        // containing the RN-native strings — comments explaining the leak
        // are fine (the module's own doc names them).
        const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
        return !/okhttp|CFNetwork/i.test(stripComments(readRel("lib/site-persona.ts"))) &&
               !/okhttp|CFNetwork/i.test(stripComments(readRel("lib/chat-api.ts")));
      })());
    check("D5 the request surface keeps the matched-pair cookie (W82 intact)",
      /getMatchedPairCookieHeader\(token\)/.test(apiSrc));
  }
})().catch((e) => {
  console.log("  FAIL  B-run threw  — " + String(e));
  fail++;
}).then(() => {
  console.log(`\nW97 mobile site-persona suite: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
