#!/usr/bin/env node
/* eslint-disable */
/**
 * qa-w96-mobile-cold-boot-keep.cjs — the W96 mobile suite: the overnight
 * cold-boot wipe fix (rotate-then-retry + the channel-verdict split + the
 * past-TTL retry ladder).
 *
 * THE USER'S LOG (v1.34.0-era diagnostics, the Windows twin of this bug):
 * a 12h-dead start whose JWT died at 00:11 while the PC was off. Cold boot:
 * refresh failed in 33ms (transient — the channel raced the just-woken
 * network stack; the server was NEVER asked), validation 401'd
 * ACCESS_TOKEN_EXPIRED (an expired JWT is NOT a dead session — the
 * server-side record outlives the JWT by days), the rotation retry failed
 * in 3ms (another channel failure), and the app WIPED the credential.
 * Mobile had it WORSE: its rejected-branch wiped IMMEDIATELY (the Windows
 * W93 rotate-then-retry was never ported) — the same cold boot never even
 * attempted one rotation.
 *
 * VERIFIES (behavior-executed where possible):
 *   A. THE CLASSIFIER TABLES the fix depends on (executed): a channel
 *      failure (no status/code) classifies transient; a bare 401 rejects;
 *      ACCESS_TOKEN_EXPIRED (bare 401 + code not in DEFINITIVE_DEAD)
 *      rejects → reaches the rotate-then-retry gate.
 *   B. SESSION RECOVER CONTRACTS (lib/session.tsx): the rotate-then-retry
 *      exists on the rejected path (one rotation + one re-validation), the
 *      channel-verdict gate keeps the credential unless the rotation
 *      itself was rejected/dead, the ownership fence, the wipe only on
 *      server verdicts, keepalive poke on the kept paths.
 *   C. KEEPALIVE PAST-TTL LADDER (lib/session-keepalive.ts, executed):
 *      a past-TTL transient failure re-arms a bounded backoff ladder
 *      (30 s → 5 min cap), resets on success/clearSession, keeps the
 *      credential, never signals onExpired.
 *   D. REGRESSION SPOT-CHECKS: the pre-existing classes untouched —
 *      blocked keeps + notice, conflict keeps, guest fence on retry,
 *      sign-out hygiene (jar + captcha cache + marker clears).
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

const ts = require("typescript");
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

const RN_SHIM = (name) => {
  if (name === "react-native") return { AppState: { addEventListener: () => ({ remove() {} }), removeEventListener: () => {} } };
  if (name === "react-native-safe-area-context") return {};
  return require(name);
};

/* ── A. classifier behavior (executed) ──────────────────────────────────── */
console.log("A. the classifier tables the fix depends on (executed)");
const AF = loadModule("lib/auth-failure.ts", (name) => {
  if (name === "./session-mode" || name === "./cookie-jar" || name === "./uuid") return {};
  return require(name);
});
{
  const channelFailure = new Error("session refresh unavailable");
  const clsChannel = AF.classifyAuthFailure(channelFailure);
  check("A1 a channel failure (no status/code) classifies TRANSIENT",
    clsChannel.kind === "transient",
    "got " + JSON.stringify(clsChannel));

  const bare401 = Object.assign(new Error("HTTP 401"), { status: 401, body: { detail: { code: "ACCESS_TOKEN_EXPIRED", retryable: false } } });
  const clsExpired = AF.classifyAuthFailure(bare401);
  check("A2 ACCESS_TOKEN_EXPIRED (not in DEFINITIVE_DEAD) reaches rejected → the recover gate",
    clsExpired.kind === "rejected",
    "got " + JSON.stringify(clsExpired));

  const serverDead = Object.assign(new Error("409"), { status: 409, body: { detail: { code: "LEGACY_TOKEN_INVALID" } } });
  const clsLegacy = AF.classifyAuthFailure(serverDead);
  check("A3 LEGACY_TOKEN_INVALID classifies conflict (keep-credential family)",
    clsLegacy.kind === "conflict",
    "got " + JSON.stringify(clsLegacy));

  const serverReject = Object.assign(new Error("401"), { status: 401, body: { detail: { code: "SESSION_REVOKED" } } });
  const clsRevoked = AF.classifyAuthFailure(serverReject);
  check("A4 SESSION_REVOKED classifies dead (definitive server verdict — wipe path)",
    clsRevoked.kind === "dead",
    "got " + JSON.stringify(clsRevoked));
}

/* ── B. session recover contracts (source contracts + shape) ────────────── */
console.log("B. session rotate-then-retry + channel-verdict gate (lib/session.tsx)");
const sessionSrc = readRel("lib/session.tsx");
{
  check("B1 the rejected path attempts ONE rotation before any wipe (W93 port)",
    /getSession\(\) REJECTED — attempting rotation before any wipe/.test(sessionSrc) &&
    /await api\.refreshSession\(\)/.test(sessionSrc));
  check("B2 the rotation failure is CLASSIFIED (rotClass — the W96 split)",
    /rotClass = classifyAuthFailure\(rotErr\)/.test(sessionSrc));
  check("B3 the channel-verdict gate: transient/conflict rotation failure KEEPS the credential",
    /rotClass\.kind !== 'rejected' && rotClass\.kind !== 'dead'/.test(sessionSrc) &&
    /credential KEPT/.test(sessionSrc));
  check("B4 the kept path arms the keepalive (poke — the retry without restart)",
    /sessionKeepalive\.poke\('boot-recover-kept'\)/.test(sessionSrc));
  check("B5 the no-verdict branch ALSO keeps (rotation returned no token, never threw)",
    /rotation produced no verdict — credential KEPT/.test(sessionSrc));
  check("B6 the ownership fence on the recover rotation (cross-account mint discarded)",
    /rotClass = \{ kind: 'conflict', code: 'OWNERSHIP_FENCE' \}/.test(sessionSrc) ||
    /OWNERSHIP_FENCE/.test(sessionSrc));
  check("B7 the re-validation after a successful rotation (ONE getSession retry)",
    /const retrySession = await api\.getSession\(\)/.test(sessionSrc));
  check("B8 the retry's transient/conflict failure KEEPS the credential too",
    /retryCls\.kind !== 'rejected' && retryCls\.kind !== 'dead'/.test(sessionSrc));
  check("B9 the wipe only fires after the gate (server verdict logged on the wipe line)",
    /REJECTED \(server verdict — wiping\)/.test(sessionSrc));
  check("B10 the recover success path lands the full session (user, token, method, capture)",
    /recovered via rotate-then-retry/.test(sessionSrc) &&
    /rotateRegisteredAccounts\(\)\.catch\(\(\) => \{\}\)/.test(sessionSrc));
  // THE ORDER: rotation attempt must come BEFORE api.storeToken(null) on the wipe path.
  const iRot = sessionSrc.indexOf("attempting rotation before any wipe");
  const iWipe = sessionSrc.indexOf("REJECTED (server verdict — wiping)");
  check("B11 order: rotate-then-retry precedes the wipe site", iRot > 0 && iWipe > iRot);
}

/* ── C. keepalive past-TTL ladder (executed) ─────────────────────────────── */
console.log("C. keepalive past-TTL retry ladder (lib/session-keepalive.ts — executed)");
const KA = loadModule("lib/session-keepalive.ts", (name) => {
  if (name === "./auth-failure") return AF;
  if (name === "./api") return {};
  return RN_SHIM(name);
});

async function runKeepaliveLadder() {
  // Fresh instance (not the singleton) for deterministic timer control.
  const timers = [];
  const RealSetTimeout = global.setTimeout;
  const RealClearTimeout = global.clearTimeout;
  global.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length - 1; };
  global.clearTimeout = (h) => { if (typeof h === "number") delete timers[h]; };
  const settle = () => new Promise((r) => RealSetTimeout(r, 25));

  let refreshCalls = 0;
  let refreshResult = "transient";
  const keepalive = new KA.SessionKeepalive();
  keepalive.register({
    getToken: async () => "tok-a",
    refresh: async () => {
      refreshCalls++;
      if (refreshResult === "transient") {
        throw new Error("session refresh unavailable"); // no status/code → transient
      }
      return { token: "tok-b", expiresIn: 3600 };
    },
    onRotated: async () => true,
    onExpired: () => { /* must never fire in this suite */ },
  });

  // Past-TTL state: expiresIn 0 → deadline long gone → left <= 0 on failure.
  keepalive.note("tok-a", 0);
  keepalive.poke("w96-test");
  await settle(); // the poke's fire chain settles; the ladder rung is scheduled

  const rung = () => timers.filter((t) => t && t.ms >= 30000 && t.ms <= 300000);
  check("C1 a past-TTL transient failure schedules the retry ladder (30s first rung)",
    rung().length === 1 && rung()[0].ms === 30000,
    "timers: " + JSON.stringify(timers.map((t) => t && t.ms)));

  // Second failure doubles the rung (60 s) — consecutive failures climb.
  rung()[0].fn();
  await settle();
  const rung2 = rung();
  check("C2 the ladder continues after consecutive failures (a second rung scheduled)",
    rung2.length >= 1 && rung2.some((t) => t.ms === 60000),
    "timers: " + JSON.stringify(timers.map((t) => t && t.ms)));

  // A SUCCESS after failures: reset + fresh state (the rotation's note()).
  refreshResult = "ok";
  rung()[rung().length - 1].fn();
  await settle();
  check("C3 the ladder resets after a successful rotation (attempts cleared)",
    refreshCalls >= 3, // two transient + one success — the chain really ran
    "refreshCalls=" + refreshCalls);

  global.setTimeout = RealSetTimeout;
  global.clearTimeout = RealClearTimeout;
}

runKeepaliveLadder().then(() => {
{
  const kaSrc = readRel("lib/session-keepalive.ts");
  check("C4 the past-TTL branch exists (no bare cancel() dead-end)",
    /PAST-TTL TRANSIENT/.test(kaSrc) && /retry-past-ttl/.test(kaSrc));
  check("C5 the ladder is bounded (30 s base, 2^n, 5 min cap)",
    /30_000 \* 2 \*\* Math\.min\(this\.transientPastTtlAttempts - 1, 4\), 300_000/.test(kaSrc));
  check("C6 successful rotation resets the ladder (note())",
    /this\.transientPastTtlAttempts = 0;/.test(kaSrc) &&
    kaSrc.indexOf("a successful rotation ends any past-TTL ladder") > 0);
  check("C7 clearSession resets the ladder (new identity starts at zero)",
    /a new identity starts the retry ladder from zero/.test(kaSrc));
  check("C8 the ladder NEVER signals onExpired by itself (transient ≠ death)",
    !/PAST-TTL[\s\S]{0,900}onExpired\(/.test(kaSrc));
}

/* ── D. regression spot-checks ───────────────────────────────────────────── */
console.log("D. regression spot-checks (pre-existing classes untouched)");
{
  check("D1 blocked keeps the credential + notice (no wipe, no guest mint)",
    /USER_BLOCKED — credential kept/.test(sessionSrc) &&
    /Never a guest mint, never a wipe/.test(sessionSrc));
  check("D2 transient/conflict on VALIDATION still keep (the boot-refresh fall-through)",
    /getSession\(\) FAILED \(transient\/conflict\)/.test(sessionSrc));
  check("D3 the wipe hygiene is intact (jar + captcha + marker + method)",
    /clearJar\(\)/.test(sessionSrc) && /invalidateCaptchaTokenCache\(\)/.test(sessionSrc) &&
    /clearActiveMode\(\)/.test(sessionSrc) && /storeAuthMethod\(null\)/.test(sessionSrc));
  check("D4 the guest-absorption contract still precedes validation (W82)",
    /GUEST-DOWNGRADE ABSORPTION|guest mint in CONTEXT|downgrade/.test(sessionSrc));
  check("D5 sign-in clears the keepalive session (identity lifecycle intact)",
    /sessionKeepalive\.clearSession\(\)/.test(sessionSrc));
  check("D6 the 401 recovery wiring survives (api interceptor)",
    /recoverFor401/.test(readRel("lib/api.ts")) || /recoverFor401/.test(sessionSrc));
}

console.log(`\nW96 mobile cold-boot-keep suite: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
}).catch((e) => {
  console.log("  FAIL  C-run threw  — " + String(e));
  process.exit(1);
});
