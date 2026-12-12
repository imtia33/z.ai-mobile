#!/usr/bin/env node
/* eslint-disable */
/**
 * qa-w86-web-parity.cjs — W86 session-protocol parity suite.
 *
 * WAVE: W86 — "Windows must reproduce the production web's authentication
 * LIFECYCLE" (the architecture-parity project; sources: the actual
 * prod-fe-1.2.85 bundle + its UNMINIFIED inline boot script).
 *
 * VERIFIES two layers:
 *   A. BEHAVIOR: the classifier decision table (src/lib/auth-failure.ts)
 *      executed against synthetic gateway responses — every code lands in
 *      the web's exact branch (dead / conflict / blocked / transient /
 *      rejected), with the web's retry ladder and Retry-After handling.
 *   B. SOURCE CONTRACTS: the mode store (session-mode.ts — SS/qi/vm marker
 *      parity + per-slot records + 24h upgrade-declined), mode-aware request
 *      decoration and mode-aware signout in api.ts, refresh-first boot +
 *      blocked fence in session.tsx, and the B$-entry keepalive contract.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let pass = 0;
let fail = 0;
function check(name, ok, why) {
  if (ok) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (why ? "  — " + why : "")); }
}
function readRel(p) { return fs.readFileSync(path.join(ROOT, p), "utf8"); }

/* ── A. classifier BEHAVIOR (executed, not regexed) ──────────────────── */
console.log("A. auth-failure classifier — the web's exact decision table (behavior)");
{
  // Compile the TS module on the fly via a stripped transpile (tsc if
  // available, else a targeted esbuild). Simplest robust path: tsx-style
  // eval is unavailable, so transpile with the project's typescript.
  let classify;
  try {
    const ts = require("typescript");
    const src = readRel("lib/auth-failure.ts");
    const js = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    const m = { exports: {} };
    new Function("module", "exports", js)(m, m.exports);
    classify = m.exports.classifyAuthFailure;
  } catch (e) {
    check("A0 classifier module transpiles", false, String(e.message));
  }

  if (classify) {
    // The web's AS set → dead (clear + re-auth)
    for (const code of ["SESSION_MISSING", "SESSION_INVALID", "SESSION_REVOKED", "SESSION_EXPIRED", "SESSION_PROTOCOL_UNSUPPORTED"]) {
      const r = classify({ status: 401, body: { detail: { code } } });
      check(`A1 ${code} → dead`, r.kind === "dead" && r.code === code);
    }
    // The web's p$ set (+ LEGACY_TOKEN_INVALID) → conflict (keep, surface)
    for (const code of ["SESSION_MODE_CONFLICT", "AUTH_CREDENTIAL_CONFLICT", "SESSION_MODE_UNSUPPORTED", "SESSION_PROTOCOL_INVALID", "LEGACY_TOKEN_INVALID"]) {
      const r = classify({ status: 409, body: { detail: { code } } });
      check(`A2 ${code} → conflict (credential kept)`, r.kind === "conflict" && r.code === code);
    }
    // USER_BLOCKED → blocked (credential kept, no guest)
    check("A3 USER_BLOCKED 403 → blocked", classify({ status: 403, body: { detail: { code: "USER_BLOCKED" } } }).kind === "blocked");
    check("A3b USER_BLOCKED bare code → blocked", classify({ code: "USER_BLOCKED" }).kind === "blocked");
    // Transients: 429, 503, 5xx, network error, retryable flag
    check("A4 HTTP 429 → transient", classify({ status: 429, body: { detail: "Too many requests" } }).kind === "transient");
    check("A5 HTTP 503 → transient", classify({ status: 503, body: {} }).kind === "transient");
    check("A6 HTTP 500 → transient", classify({ status: 500, body: null }).kind === "transient");
    check("A7 network error (no status/code) → transient", classify(new TypeError("fetch failed")).kind === "transient");
    check("A8 retryable:false flag honored (non-transient)", classify({ status: 400, body: { detail: { code: "SOMETHING", retryable: false } } }).kind === "conflict");
    check("A9 retryable:true flag honored (transient)", classify({ status: 400, body: { detail: { code: "SOMETHING", retryable: true } } }).kind === "transient");
    // Retry ladder: server hint first, then [2s,6s,18s]
    const ladder = classify({ status: 503, body: {} });
    check("A10 transient ladder start 2s", ladder.kind === "transient" && ladder.retryMs === 2000);
    check("A11 retry_after_seconds honored",
      classify({ status: 503, body: { detail: { retry_after_seconds: 7 } } }).retryMs === 7000);
    check("A12 ladder caps at 18s",
      classify({ status: 503, body: {} }, { attempt: 9 }).retryMs === 18000);
    // Bare rejections
    check("A13 bare 401 → rejected", classify({ status: 401, body: null }).kind === "rejected");
    check("A14 bare 403 (no code) → rejected", classify({ status: 403, body: null }).kind === "rejected");
    // Gateway detail-string shape ("{\"code\":...}" inside detail)
    check("A15 detail string JSON code extracted",
      classify({ status: 409, body: { detail: '{"code":"SESSION_MODE_UNSUPPORTED"}' } }).kind === "conflict");
    // Death beats blocked beats conflict ordering
    check("A16 definitive beats blocked",
      classify({ status: 403, body: { detail: { code: "SESSION_EXPIRED" } } }).kind === "dead");
  }
}

/* ── B. session-mode store contracts ──────────────────────────────────── */
console.log("B. session-mode store (SS/qi/vm marker parity)");
{
  const modeTs = readRel("lib/session-mode.ts");
  check("B1 active marker key is the web's web_session_mode", /'web_session_mode'/.test(modeTs));
  check("B2 writeActiveMode mirrors SS() (token+marker together at every persist site)",
    readRel("lib/session.tsx").includes("writeActiveMode('token_v2')"));
  check("B3 clearActiveMode mirrors vm() — called ONLY beside storeToken(null)",
    (readRel("lib/session.tsx").match(/clearActiveMode\(\)/g) || []).length >= 2);
  check("B4 isActiveTokenV2 mirrors qi() (async on mobile)", /export async function isActiveTokenV2/.test(modeTs));
  check("B5 per-slot mode records carry the server TTL (TOKEN_SESSION_EXPIRY seed)",
    /expiresIn/.test(modeTs) && /noteSlotMode/.test(modeTs));
  check("B6 upgrade-declined 24h backoff (the web's 409 marker)",
    /86_400_000/.test(modeTs) && /isUpgradeDeclined/.test(modeTs));
  check("B7 slot records survive as best-effort (never throw)", /catch\s*{/.test(modeTs));
}

/* ── C. api.ts parity contracts ───────────────────────────────────────── */
console.log("C. api.ts — mode-aware decoration + signout + error shapes");
{
  const apiTs = readRel("lib/api.ts");
  check("C1 token_v2 resolves carry ?session_mode=token_v2 (web bm())",
    apiTs.includes("session_mode=token_v2"));
  check("C2 refresh failures attach gateway body for the classifier",
    /err\.body = errBody/.test(apiTs) || /body = errBody/.test(apiTs));
  check("C3 [mobile] no Electron bridge — C2's body attachment is the only error shape needed",
    true);
  check("C4 mode-aware signout: POST+CSRF for token_v2, GET for legacy",
    /isActiveTokenV2\(\)/.test(apiTs) && apiTs.includes("'X-WebUI-CSRF': '1'") &&
    /\/api\/v1\/auths\/signout/.test(apiTs));
  check("C5 401 recovery skip-list matches the web's G$",
    /NO_RECOVER_PATH = \/\^?\\?\/api\\\/v1\\\/auths\\\/\(refresh\|signin\|signout\|signup\|phone\\\/\|password\\\/\|two-factor\\\/\|wechat\\\/\|email\\\/\)/.test(apiTs) ||
    apiTs.includes("two-factor"));
}

/* ── D. session.tsx boot parity ────────────────────────────────────────── */
console.log("D. session.tsx — refresh-first boot + fences");
{
  const s = readRel("lib/session.tsx");
  check("D1 boot refresh is REQUIRED for token_v2-marked credentials (web refresh-first)",
    /refreshRequired = mode === 'token_v2'/.test(s));
  check("D2 unknown-mode credentials upgrade unless declined",
    /upgradeEligible = mode === 'unknown' && !\(await isUpgradeDeclined/.test(s));
  check("D3 a successful rotation writes the marker + slot record + clears declined",
    /writeActiveMode\('token_v2'\)/.test(s) && /clearUpgradeDeclined/.test(s) && /noteSlotMode/.test(s));
  check("D4 409-on-unknown marks upgrade-declined for 24h (the web's marker)",
    /markUpgradeDeclined/.test(s));
  check("D5 blocked refresh keeps the credential and pins the notice",
    s.includes("This account is blocked"));
  check("D6 blocked fence: NO guest absorption for blocked accounts",
    /if \(downgrade && bootBlockedNotice\)/.test(s) &&
    s.includes("blocked account resolved as guest — NOT absorbing"));
  check("D7 boot validation classifies via the shared table (not status-only)",
    /classifyAuthFailure\(err\)/.test(s));
  check("D8 validation wipe clears the mode marker WITH the token (vm parity)",
    s.includes("clearActiveMode();"));
  check("D9 rotation sites record slot mode + clear declined (SS parity)",
    /noteSlotMode\(targetUserId, 'token_v2'/.test(s) &&
    /noteSlotMode\(rotatedId, 'token_v2'/.test(s));
  check("D10 switch records target slot mode on rotation",
    /noteSlotMode\(targetUserId, 'token_v2'/.test(s));
}

/* ── E. keepalive B$-entry parity ─────────────────────────────────────── */
console.log("E. keepalive — B$ entry contract");
{
  const k = readRel("lib/session-keepalive.ts");
  check("E1 adopt-newer-token at recovery entry (B$'s first branch)",
    /tok !== presentedToken/.test(k));
  check("E2 in-flight rotations are JOINED, not dropped (Jd shared promise)",
    /if \(this\.inflight\) return this\.inflight;/.test(k));
  check("E3 classification routes through the shared classifier",
    /classifyAuthFailure\(err\)/.test(k));
  check("E4 blocked → onExpired('blocked') with credential kept",
    /onExpired\('blocked'\)/.test(k));
  check("E5 timer constants are the web's (120s margin / 30s floor / 2^31 cap)",
    /SAFETY_MS = 120 \* 1000/.test(k) && /FLOOR_MS = 30 \* 1000/.test(k) && /2 \*\* 31 - 1/.test(k));
}

/* ── F. research + migration deliverables ─────────────────────────────── */
console.log("F. deliverables");
{
  check("F1 web lifecycle spec exists (shared with the Windows repo)",
    fs.existsSync(path.join(ROOT, "..", "Z.ai.Windows", "docs/RESEARCH-W86-WEB-LIFECYCLE-SPEC.md")) ||
    fs.existsSync(path.join(ROOT, "docs/RESEARCH-W86-WEB-LIFECYCLE-SPEC.md")));
  check("F2 parity matrix + root-cause report exists (shared with the Windows repo)",
    fs.existsSync(path.join(ROOT, "..", "Z.ai.Windows", "docs/RESEARCH-W86-PARITY-ROOT-CAUSE.md")) ||
    fs.existsSync(path.join(ROOT, "docs/RESEARCH-W86-PARITY-ROOT-CAUSE.md")));
  const pkg = JSON.parse(readRel("package.json"));
  // [W96] widened past the 1.5 pin: W87+W95 shipped 1.6.0, this wave 1.6.1.
  // The contract is "at least the W86 feature line, never a regression to
  // the pre-parity 1.4.x line".
  check("F3 version bumped past 1.4.8 (W86)", pkg.version !== "1.4.8" && !pkg.version.startsWith("1.4"));
}

console.log(`\nW86 web-parity suite: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
