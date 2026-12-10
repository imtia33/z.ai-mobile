#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * qa-w81-mobile-keepalive.cjs — W81 mobile regression suite.
 *
 * WAVE: W81 (mobile — "long-term persistence": sessions survive a minute or
 * two but die MID-RUN after ~the token_v2 TTL, while the web keeps working).
 * Root cause: the web maintains its rotating credential with a KEEPALIVE the
 * app never ported (decoded from the live prod-fe-1.2.84 bundle: `WV` timer
 * at expiry−120s floor 30s re-armed per rotation, visibilitychange/online
 * triggers, single-flight, unavailable→min(30s,left) retry, expired→visible
 * routing; `YV` 401 fetch interceptor with one GET retry).
 *
 * VERIFIES (static contract checks against the live sources):
 *   A. the keepalive module (lib/session-keepalive.ts) — timer constants,
 *      re-arm contract, single-flight, classification table.
 *   B. session.tsx wiring — delegate registration, foreground trigger,
 *      lifecycle hooks (boot/switch/sign-in/refresh note or poke; sign-out
 *      clears), onExpired routing through boot, 401 hook registration.
 *   C. api.ts 401 recovery — GET-only, auth-endpoint skip-list, one retry,
 *      hook is provider-wired (null rethrows the original).
 *   D. W77-W80 contracts intact (refresh-first boot, matched-pair channel,
 *      switch rotation, guards).
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let pass = 0;
let fail = 0;
function check(name, ok, why) {
  if (ok) {
    pass++;
    console.log("  PASS  " + name);
  } else {
    fail++;
    console.log("  FAIL  " + name + (why ? "  — " + why : ""));
  }
}
function readRel(p) {
  return fs.readFileSync(path.join(ROOT, p), "utf8");
}

const keepaliveTs = readRel("lib/session-keepalive.ts");
const sessionTsx = readRel("lib/session.tsx");
const apiTs = readRel("lib/api.ts");

/* ── A. the keepalive module ──────────────────────────────────────────── */
console.log("A. session-keepalive module contract");
{
  check(
    "A1 exists + singleton export",
    /export const sessionKeepalive = new SessionKeepalive\(\);/.test(keepaliveTs),
  );
  check(
    "A2 web constants: safety margin 120s, floor 30s, retry 30s",
    /SAFETY_MS = 120 \* 1000/.test(keepaliveTs) &&
    /FLOOR_MS = 30 \* 1000/.test(keepaliveTs) &&
    /RETRY_MS = 30 \* 1000/.test(keepaliveTs),
    "the decoded `Ug/B8/KV` values",
  );
  check(
    "A3 timer re-arms from expiry − SAFETY (floor 30s)",
    /deadline - SAFETY_MS - Date\.now\(\), FLOOR_MS/.test(keepaliveTs),
  );
  check(
    "A4 note() takes the SERVER's expiresIn (receivedAt + expiresIn*1000)",
    /receivedAt: Date\.now\(\)/.test(keepaliveTs) &&
    /receivedAt \+ this\.state\.expiresIn \* 1000/.test(keepaliveTs),
  );
  check(
    "A5 single-flight (shared in-flight PROMISE around the refresh — [W86] B$ parity)",
    /this\.inflight = p;/.test(keepaliveTs) && /if \(this\.inflight\) return this\.inflight;/.test(keepaliveTs),
  );
  check(
    "A6 fresh-window shortcut (re-arm, no network) — the web's x===t.token branch",
    /tok === this\.state\.token/.test(keepaliveTs) &&
    /deadline - SAFETY_MS/.test(keepaliveTs),
  );
  check(
    "A7 mode/protocol conflicts disarm via the [W86] classifier (409 family)",
    /import \{ classifyAuthFailure \} from '\.\/auth-failure';/.test(keepaliveTs) &&
    /cls\.kind === 'conflict'/.test(keepaliveTs),
  );
  check(
    "A8 death/rejected route to onExpired EXACTLY ONCE (latch) via classifier",
    /cls\.kind === 'dead' \|\| cls\.kind === 'rejected'/.test(keepaliveTs) && /expiredSignaled/.test(keepaliveTs),
  );
  check(
    "A9 USER_BLOCKED routes 'blocked' (credential kept) via classifier",
    /cls\.kind === 'blocked'/.test(keepaliveTs) && /onExpired\('blocked'\)/.test(keepaliveTs),
  );
  check(
    "A10 transient → retry floor-capped within time-left ([W86] classifier retryMs honored)",
    /transient \(I8\)/.test(keepaliveTs) && /RETRY_MS/.test(keepaliveTs) && /left > 0/.test(keepaliveTs),
  );
  check(
    "A11 poke() forces the check (visibility/online trigger entry)",
    /poke\(reason: string\)/.test(keepaliveTs),
  );
  check(
    "A12 recoverFor401: adopt-newer + await-in-flight ([W86] B$-entry parity)",
    /async recoverFor401\(presentedToken\?: string \| null\)/.test(keepaliveTs) &&
    /tok !== presentedToken/.test(keepaliveTs) &&
    /if \(this\.inflight\) return this\.inflight;/.test(keepaliveTs),
  );
  check(
    "A13 clearSession drops state + timer",
    /clearSession\(\): void \{/.test(keepaliveTs) && /this\.cancel\(\);/.test(keepaliveTs),
  );
}

/* ── B. session.tsx wiring ─────────────────────────────────────────────── */
console.log("B. session provider wiring");
{
  check(
    "B1 module imported",
    /import \{ sessionKeepalive \} from '\.\/session-keepalive';/.test(sessionTsx),
  );
  check(
    "B2 delegate registered once at mount (register + refresh/getToken/onRotated/onExpired)",
    /sessionKeepalive\.register\(\{/.test(sessionTsx) &&
    /refresh: \(tok\) => api\.refreshSession\(tok\)/.test(sessionTsx) &&
    /getToken: \(\) => api\.getToken\(\)/.test(sessionTsx) &&
    /onExpired: \(reason\) => \{/.test(sessionTsx),
  );
  check(
    "B3 onRotated keeps the W79 ownership check",
    /mintedId && activeId && mintedId !== activeId/.test(sessionTsx),
  );
  check(
    "B4 onRotated is idempotent-safe (same-token accept)",
    /newToken === active/.test(sessionTsx),
  );
  check(
    "B5 onExpired routes through the provider's boot (runBootRef)",
    /runBootRef\.current\?\.\(\)/.test(sessionTsx) &&
    /const runBootRef = useRef\(boot\);/.test(sessionTsx),
  );
  check(
    "B6 onExpired 'blocked' keeps the credential (no wipe inside onExpired)",
    /reason === 'blocked'/.test(sessionTsx) &&
    !/storeToken\(null\)/.test(sessionTsx.slice(
      sessionTsx.indexOf("onExpired: (reason)"),
      sessionTsx.indexOf("}, []);", sessionTsx.indexOf("onExpired: (reason)")),
    )),
  );
  check(
    "B7 foreground trigger (AppState active)",
    /AppState\.addEventListener\('change', \(state: AppStateStatus\) => \{/.test(sessionTsx) &&
    /state === 'active'/.test(sessionTsx),
  );
  check(
    "B8 401 hook wired + torn down",
    /set401Recovery\(\(\) => sessionKeepalive\.recoverFor401\(\)\);/.test(sessionTsx) &&
    /set401Recovery\(null\);/.test(sessionTsx),
  );
  const sites = {
    boot: /sessionKeepalive\.note\(refreshed\.token, refreshed\.expiresIn\);/.test(sessionTsx),
    bootLearn: /sessionKeepalive\.poke\('boot-validated'\)/.test(sessionTsx),
    switch: /sessionKeepalive\.poke\('switch-validated'\)/.test(sessionTsx),
    refresh: /sessionKeepalive\.poke\('refresh-validated'\)/.test(sessionTsx),
    signIn: /sessionKeepalive\.poke\('sign-in'\)/.test(sessionTsx),
    signOut: /sessionKeepalive\.clearSession\(\);/.test(sessionTsx),
  };
  check(
    "B9 boot rotation NOTES the expiry",
    sites.boot,
  );
  check(
    "B10 every validation pokes (boot/switch/refresh) + sign-in pokes + sign-out clears",
    sites.bootLearn && sites.switch && sites.refresh && sites.signIn && sites.signOut,
  );
}

/* ── C. api.ts 401 recovery ───────────────────────────────────────────── */
console.log("C. api.ts 401-recovery interceptor");
{
  const reqIdx = apiTs.indexOf("async function request<T>");
  const reqSlice = apiTs.slice(reqIdx, apiTs.indexOf("function translateError"));
  check(
    "C1 hook exported + provider-wired",
    /export function set401Recovery\(/.test(apiTs),
  );
  check(
    "C2 auth-endpoint skip-list (the web's GV)",
    new RegExp("NO_RECOVER_PATH = /\\\\/api\\\\/v1\\\\/auths\\\\/\\(refresh\\|signin\\|signout\\|signup\\|phone\\\\/\\|password\\\\/\\|two-factor\\\\/\\|wechat\\\\/\\|email\\\\/\\)/;").test(apiTs),
  );
  check(
    "C3 fires ONLY on 401 + Bearer + GET + non-auth path",
    /res\.status === 401 && auth && finalHeaders\['Authorization'\]/.test(reqSlice) &&
    /method === 'GET'/.test(reqSlice),
  );
  check(
    "C4 ONE retry, original 401 preserved on failure (null rethrow)",
    /const rotated = recoverOn401 \? await recoverOn401\(path, method\)\.catch\(\(\) => null\) : null;/.test(reqSlice),
  );
  check(
    "C5 retry re-fetches with the rotated Bearer",
    /finalHeaders\['Authorization'\] = `Bearer \$\{rotated\}`;/.test(reqSlice),
  );
}

/* ── D. prior-wave contracts intact ───────────────────────────────────── */
console.log("D. W77-W80 regressions");
{
  const refreshIdx = apiTs.indexOf("async function refreshSession");
  const refreshSlice = apiTs.slice(refreshIdx, apiTs.indexOf("// ─── Auth API"));
  check(
    "D1 W80/W82 matched pair intact on refreshSession",
    // W82: the literal `token=${token}` attach became the shared
    // getMatchedPairCookieHeader assembly — same value as the Bearer.
    /getMatchedPairCookieHeader\(token\)/.test(refreshSlice) &&
    /credentials: 'omit',/.test(refreshSlice),
  );
  const bootIdx = sessionTsx.indexOf("const runBoot = useCallback");
  const bootSlice = sessionTsx.slice(bootIdx, sessionTsx.indexOf("const boot = useCallback"));
  check(
    "D2 W77 refresh-first boot intact",
    bootSlice.indexOf("api.refreshSession()") < bootSlice.indexOf("api.getSession()"),
  );
  const switchIdx = sessionTsx.indexOf("const switchAccount = useCallback");
  const switchSlice = sessionTsx.slice(switchIdx, sessionTsx.indexOf("const runSignOut"));
  check(
    "D3 W78/W79 switch contract intact (target rotation + identity guard)",
    /api\.refreshSession\(storedToken\)/.test(switchSlice) &&
    /session\.id !== targetUserId/.test(switchSlice),
  );
}

console.log("");
console.log("qa-w81-mobile-keepalive: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
