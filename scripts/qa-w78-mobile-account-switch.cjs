#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * qa-w78-mobile-account-switch.cjs — [W78] the token_v2 × multi-account
 * fix (the "account switching is not working" report — dormant registry
 * slots never rotated under the platform's short-lived sessions, so every
 * switch to a non-active account dead-ended into "Re-login required").
 *
 *   A. lib/api.ts — refreshSession(tokenArg?) rotates a SPECIFIC credential
 *      (registry slot / switch target); undefined keeps the ACTIVE read.
 *   B. lib/accounts.ts — the registry owns its token lifecycle:
 *      saveAccountToken CAS write, clearAccountStale re-arm, and the
 *      rotateRegisteredAccounts sweep (single-flight, throttled, NEVER the
 *      active slot, ownership check before persist).
 *   C. lib/session.tsx — switchAccount rotates the target's OWN saved
 *      token, persists the rotated generation to the slot IMMEDIATELY, and
 *      marks the target stale ONLY on definitive 401/403; the sweep fires
 *      on boot/refresh/switch success.
 *   D. REGRESSION guards — the W77 contract is untouched (refresh-first
 *      in boot/refresh, non-fatal failures, validation-stays-authoritative;
 *      the w77 suite stays the primary guard, this adds the switch-specific
 *      invariants).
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
const accountsTs = readRel("lib/accounts.ts");
const sessionTsx = readRel("lib/session.tsx");

/* ── A. lib/api.ts — the explicit-credential refresh ─────────────────── */
console.log("A. lib/api.ts — refreshSession(tokenArg?)");
check(
  "A1 refreshSession accepts an explicit credential",
  /async function refreshSession\(tokenArg\?: string \| null\)/.test(apiTs),
);
check(
  "A2 explicit argument bypasses the ACTIVE-key read",
  /tokenArg !== undefined \? tokenArg : await getToken\(\)/.test(apiTs),
);
check(
  "A3 the explicit credential rides the Bearer header",
  // W80: the single-line attach became a matched-pair block (Bearer + Cookie)
  /headers\['Authorization'\] = `Bearer \$\{token\}`;/.test(apiTs),
);

/* ── B. lib/accounts.ts — the registry token lifecycle ────────────────── */
console.log("B. lib/accounts.ts — slot rotation primitives + sweep");
check(
  "B1 saveAccountToken CAS write (unchanged value skips the write)",
  /export async function saveAccountToken\(/.test(accountsTs) &&
    /if \(prev === token\) return; \/\/ CAS: unchanged — skip the write/.test(accountsTs),
);
check(
  "B2 clearAccountStale re-arms a stale row",
  /export async function clearAccountStale\(/.test(accountsTs) &&
    /fresh — no-op/.test(accountsTs),
);
check(
  "B3 rotateRegisteredAccounts exported (single-flight + throttled)",
  /export async function rotateRegisteredAccounts\(/.test(accountsTs) &&
    /ROTATE_THROTTLE_MS = 5 \* 60 \* 1000/.test(accountsTs) &&
    /if \(rotateInflight\)/.test(accountsTs),
);
check(
  "B4 sweep NEVER rotates the ACTIVE account's slot",
  /if \(activeId && account\.userId === activeId\) continue; \/\/ ACTIVE — W77 owns it/.test(
    accountsTs,
  ),
);
check(
  "B5 sweep skips a slot holding the active credential (unresolved-id edge)",
  /if \(activeToken && token === activeToken\) continue;/.test(accountsTs),
);
check(
  "B6 sweep rotates with the slot's OWN token (explicit refreshSession arg)",
  /await api\.refreshSession\(token\)/.test(accountsTs),
);
check(
  "B7 ownership check before persisting (no cross-wired slots)",
  /if \(mintedId && mintedId !== account\.userId\) continue;/.test(accountsTs),
);
check(
  "B8 a successful rotation re-arms the row",
  /await clearAccountStale\(account\.userId\);/.test(accountsTs),
);
check(
  "B9 per-account failures swallowed (sweep never throws)",
  // W82: the bare catch became a definitive-death classifier — still never
  // throws, still continues; 409/transient stay non-fatal by contract.
  /} catch \(err\) \{\s*\n\s*\/\/ \[W82\] DEFINITIVE-death classification/.test(accountsTs),
);
check(
  "B10 sweep persists via the CAS write",
  /await saveAccountToken\(account\.userId, refreshed\.token\);/.test(accountsTs),
);

/* ── C. lib/session.tsx — switchAccount + sweep triggers ─────────────── */
console.log("C. lib/session.tsx — the switch flow");
check(
  "C1 switchAccount rotates the TARGET's saved token (explicit arg)",
  /await api\.refreshSession\(storedToken\)/.test(sessionTsx),
);
check(
  "C2 rotated generation persisted to the target slot IMMEDIATELY",
  /await saveAccountToken\(targetUserId, refreshed\.token\); \/\/ target slot — NOW/.test(
    sessionTsx,
  ),
);
check(
  "C3 stale ONLY on definitive rejection (401/403 gate around markAccountStale)",
  /if \(isAuthRejection\(err\)\) \{\s*\n\s*await markAccountStale\(targetUserId\)\.catch\(\(\) => \{\}\);/.test(
    sessionTsx,
  ),
);
check(
  "C4 sweep fires on boot success",
  sessionTsx.indexOf("rotateRegisteredAccounts().catch(() => {});") <
    sessionTsx.indexOf("boot() DONE — authenticated as"),
  "sweep must precede the boot DONE log",
);
check(
  "C5 sweep fires on switch success",
  (() => {
    const i = sessionTsx.indexOf("switchAccount() DONE — now:");
    const j = sessionTsx.indexOf("rotateRegisteredAccounts().catch(() => {});");
    return i > -1 && j > -1 && j < i;
  })(),
  "sweep must precede the switch DONE log",
);
check(
  "C6 sweep fires on refresh success",
  (() => {
    const i = sessionTsx.indexOf("refresh() DONE — session updated");
    const j = sessionTsx.lastIndexOf("rotateRegisteredAccounts().catch(() => {});");
    return i > -1 && j > -1 && j < i;
  })(),
  "sweep must precede the refresh DONE log",
);

/* ── D. REGRESSION guards — W77 invariants preserved ─────────────────── */
console.log("D. regression guards (W77 invariants)");
check(
  "D1 boot: refresh-first order unchanged (refresh before validation)",
  sessionTsx.indexOf("await api.refreshSession()") <
    sessionTsx.indexOf("Step 3: If we have a stored token, validate it"),
);
check(
  "D2 boot: rotated token stored before validation (W77 C2 pattern)",
  /await api\.storeToken\(refreshed\.token\);\s*\n\s*if \(stale\(\)\) return;\s*\n\s*storedToken = refreshed\.token;/.test(
    sessionTsx,
  ),
);
check(
  "D3 switchAccount refresh failure stays non-fatal",
  /catch \{\s*\n\s*\/\* non-fatal — validation decides \*\/\s*\n\s*\}/.test(sessionTsx),
);
check(
  "D4 restore-on-failure path intact (prevToken branch)",
  /if \(prevToken\) \{\s*\n\s*await api\.storeToken\(prevToken\);/.test(sessionTsx),
);
check(
  "D5 era guards intact (identity transitions still bump the era)",
  /eraRef\.current \+= 1;/.test(sessionTsx) &&
    sessionTsx.split("eraRef.current += 1;").length >= 4,
  "signOut/signIn/switch must all bump",
);

console.log(`SUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
