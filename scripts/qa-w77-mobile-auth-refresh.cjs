#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * qa-w77-mobile-auth-refresh.cjs — [W77 mobile] the token_v2 rotating-session
 * refresh port (the Windows W77 fix — see
 * docs/RESEARCH-PROD-FE-1.2.83-AUTH-SESSIONS.md for the live research).
 *
 *   A. lib/api.ts — api.refreshSession: POST /api/v1/auths/refresh with the
 *      web's exact CSRF/Origin headers (RN fetch allows the custom Origin
 *      header browsers forbid — the endpoint 403s any other origin), Bearer
 *      stored token, timeout, {data:{token,expires_in}} parsing, failures
 *      throwing with `status` attached.
 *   B. lib/session.tsx — refresh-FIRST in boot / refresh() / switchAccount,
 *      rotation stored BEFORE validation, every refresh failure non-fatal
 *      (the unchanged getSession validation stays the sole life/death
 *      authority).
 *   C. REGRESSION guards — getSession still GET /api/v1/auths/ (auth:true,
 *      no session_mode param), signout still the live-verified legacy GET,
 *      boot's 401/403-only death classification + era guards unchanged.
 *
 * Prints `SUMMARY: <n> passed, <n> failed`; exit non-zero on any failure.
 */
'use strict';
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
let passed = 0;
let failed = 0;

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function readRel(p) {
  return fs.readFileSync(path.join(ROOT, p), "utf8");
}

const apiTs = readRel("lib/api.ts");
const sessionTs = readRel("lib/session.tsx");

/* ── A. lib/api.ts — refreshSession ───────────────────────────────────── */
console.log("A. lib/api.ts — api.refreshSession");
check(
  "A1 POSTs /api/v1/auths/refresh with the web's exact headers",
  // [W97] the Origin/Referer now arrive via withSitePersona (the shared
  // persona — same values, composed); the CONTRACT is the refresh carries
  // the CSRF header + the site origin + the site referer, however
  // expressed. withSitePersona pins the values in lib/site-persona.ts.
  /\/api\/v1\/auths\/refresh/.test(apiTs) &&
    /'X-WebUI-CSRF':\s*'1'/.test(apiTs) &&
    /withSitePersona\(/.test(apiTs) &&
    readRel("lib/site-persona.ts").indexOf("CHAT_ORIGIN = 'https://chat.z.ai'") !== -1 &&
    readRel("lib/site-persona.ts").indexOf("Referer") !== -1,
);
check(
  "A2 Bearer rides the stored token (token-aware storage)",
  /const token = await getToken\(\);/.test(apiTs) && /headers\['Authorization'\] = `Bearer \$\{token\}`;/.test(apiTs),
);
check(
  "A3 timeout + AbortController parity",
  /AbortController\(\)/.test(apiTs) && /controller\.abort\(\), 10000\)/.test(apiTs),
);
check(
  "A4 parses the wrapped body {data:{token,expires_in}}",
  /body\?\.data\?\.token/.test(apiTs) && /expiresInRaw/.test(apiTs),
);
check(
  "A5 failures throw with `status` attached (non-fatal contract)",
  /err\.status = res\.status;/.test(apiTs),
);
check(
  "A6 exported on the api surface",
  /refreshSession,/.test(apiTs),
);

/* ── B. lib/session.tsx — refresh-first ───────────────────────────────── */
console.log("B. lib/session.tsx — boot/refresh/switch rotation");
check(
  "B1 boot: best-effort refresh BEFORE the validation block",
  sessionTs.indexOf("await api.refreshSession()") <
    sessionTs.indexOf("Step 3: If we have a stored token, validate it"),
  "rotation must precede validation",
);
check(
  "B2 boot: rotated token STORED (storage + local var) before validation",
  /await api\.storeToken\(refreshed\.token\);\s*\n\s*if \(stale\(\)\) return;\s*\n\s*storedToken = refreshed\.token;/.test(
    sessionTs,
  ),
);
check(
  "B3 boot: refresh failure is non-fatal (catch keeps the stored token)",
  /catch \(refreshErr\) \{[\s\S]*?non-fatal/.test(sessionTs),
);
check(
  "B4 runRefresh: refresh-first before getSession",
  (() => {
    const body = sessionTs.slice(
      sessionTs.indexOf("const runRefresh = useCallback"),
      sessionTs.indexOf("const refresh = useCallback"),
    );
    return (
      body.indexOf("refresh-first") !== -1 &&
      body.indexOf("await api.refreshSession()") !== -1 &&
      body.indexOf("await api.getSession()") !== -1 &&
      body.indexOf("await api.refreshSession()") < body.indexOf("await api.getSession()")
    );
  })(),
);
check(
  "B5 switchAccount: target token rotated before validation",
  /W\d+: the target's saved JWT is a rotating token_v2 credential/.test(sessionTs) &&
    /switchAccount: target token rotated/.test(sessionTs),
);
check(
  "B6 header doc records the fix",
  /W74 \(token_v2 rotating sessions/.test(sessionTs) || /W77 \(token_v2 rotating sessions/.test(sessionTs),
);

/* ── C. REGRESSION guards ─────────────────────────────────────────────── */
console.log("C. regression guards");
check(
  "C1 getSession still GET /api/v1/auths/ with auth:true (no session_mode param)",
  /getSession:\s*\(\)\s*=>\s*request<SessionUser>\('\/api\/v1\/auths\/',\s*\{\s*auth:\s*true\s*\}\)/.test(apiTs),
);
check(
  "C2 signout: legacy stays the live-verified GET; token_v2 sessions use the web's POST+CSRF ([W86])",
  /signout:\s*\(\)\s*=>\s*\{/.test(apiTs) &&
  /'\/api\/v1\/auths\/signout'/.test(apiTs) &&
  /X-WebUI-CSRF': '1'/.test(apiTs) &&
  /web_session_mode'\) === 'token_v2'/.test(apiTs),
);
check(
  "C3 boot death classification unchanged (401/403 only)",
  /function isAuthRejection[\s\S]*?return status === 401 \|\| status === 403;/.test(sessionTs),
);
check(
  "C4 guest boot-mint rejection + era guards untouched (12-G9 sweep intact)",
  /markAccountStale\(failedUserId\)/.test(sessionTs) && /eraRef\.current \+= 1;/.test(sessionTs),
);
check(
  "C5 research doc committed",
  fs.existsSync(path.join(ROOT, "docs/RESEARCH-PROD-FE-1.2.83-AUTH-SESSIONS.md")),
);

console.log(`SUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
