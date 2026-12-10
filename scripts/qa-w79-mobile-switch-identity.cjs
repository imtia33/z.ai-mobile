#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * qa-w79-mobile-switch-identity.cjs — [W79] mobile port of
 * qa-w79-switch-identity.cjs — the cookie-shadowed refresh identity fix
 * (the "I click the account I want to switch to but it auto-switches back
 * to the current account / never actually switched" report).
 *
 * Root cause (live-probed 2026-12-09): POST /api/v1/auths/refresh resolves
 * sessions from the cookie ALONE (cookie-only → 409 session-resolved; no
 * cookie + no Bearer → 401 SESSION_MISSING) — and RN fetch's
 * credentials:'include' rode the native cookie store shared with the auth
 * WebView (the LAST sign-in's session). During a switch the cookie
 * disagreed with the explicit target Bearer; a cookie-shadowed mint
 * (CURRENT account's token) was persisted unchecked into the target's slot
 * (W78) and validation then "succeeded" as the WRONG identity — the silent
 * revert, plus permanently cross-wired slots.
 *
 *   A. MATCHED-PAIR refresh channel (W80) — credentials:'omit' on the RN
 *      fetch + the SAME credential as an explicit Cookie header (the
 *      W79 Bearer-only channel broke persistence: no cookie context, no
 *      rotation, dead-on-boot sessions).
 *   B. OWNERSHIP CHECKS — every rotation's mint is verified against the
 *      credential it replaces (switch target / boot stored / refresh
 *      active) before any write.
 *   C. IDENTITY GUARD — switchAccount applies a validated session ONLY
 *      when it IS the target.
 *   D. POISONED-SLOT handling — refused at switch entry; stale-marked by
 *      the sweep; the W78 stale-block edge covered (a stale-marked row is
 *      re-armed only by a verified rotation).
 *   E. REGRESSION — W77 non-fatal contract + W78 restore path survive.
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
const drawerTsx = readRel("components/history/DrawerUserBar.tsx");

/* ── A. MATCHED-PAIR refresh channel (W80: Bearer-only broke persistence;
 * the same credential now rides the Bearer AND an explicit Cookie header,
 * ambient store suppressed) ──────────────────────────────────────────── */
console.log("A. matched-pair refresh channel");
{
  const refreshIdx = apiTs.indexOf("async function refreshSession");
  const refreshSlice = apiTs.slice(refreshIdx, apiTs.indexOf("// ─── Auth API"));
  check(
    "A1 RN refresh sends credentials:'omit'",
    /credentials: 'omit',/.test(refreshSlice),
    "the native cookie store must not ride the refresh",
  );
  check(
    "A2 no 'include' left on the refresh path",
    !/credentials:\s*'include'/.test(refreshSlice),
  );
  check(
    "A3 the explicit Bearer attach survives (W78 arg routing intact)",
    // W80: single-line attach became a matched-pair block (Bearer + Cookie)
    /headers\['Authorization'\] = `Bearer \$\{token\}`;/.test(refreshSlice),
  );
  check(
    "A4 [W80/W82] the matched Cookie header rides the refresh (same credential)",
    // W82: the literal `token=${token}` attach became the shared
    // getMatchedPairCookieHeader assembly (jar WAF cookies + forced token) —
    // same value as the Bearer, still matched BY CONSTRUCTION.
    /getMatchedPairCookieHeader\(token\)/.test(refreshSlice) &&
    /if \(pairCookie\) headers\['Cookie'\] = pairCookie;/.test(refreshSlice),
    "the resolver needs the cookie context; same value as the Bearer",
  );
  check(
    "A5 [W80/W82] the Cookie attach is INSIDE the same `if (token)` block",
    /if \(token\) \{\s*\n\s*headers\['Authorization'\][\s\S]*?getMatchedPairCookieHeader\(token\);[\s\S]*?headers\['Cookie'\] = pairCookie;\s*\n\s*\}/.test(refreshSlice),
    "no Bearer without its Cookie and vice versa — matched BY CONSTRUCTION",
  );
}

/* ── B. Ownership checks on every rotation ──────────────────────────── */
console.log("B. rotation ownership checks");
check(
  "B1 switchAccount discards a mint for another user id",
  /mintedId && mintedId !== targetUserId\)/.test(sessionTsx) &&
    /rotation DISCARDED — minted for/.test(sessionTsx),
);
check(
  "B2 switchAccount: storeToken/slot write sit in the ownership else-branch",
  (() => {
    const i = sessionTsx.indexOf("switchAccount: rotation DISCARDED");
    const j = sessionTsx.indexOf("switchAccount: target token rotated");
    const k = sessionTsx.indexOf("await saveAccountToken(targetUserId, refreshed.token);");
    return i > -1 && j > i && k > j;
  })(),
  "the discard branch must precede the persisted branch",
);
check(
  "B3 boot discards a mint that mismatches the stored credential's id",
  /boot: rotation DISCARDED — minted for/.test(sessionTsx) &&
    /mintedId && storedId && mintedId !== storedId\)/.test(sessionTsx),
);
check(
  "B4 refresh() discards a mint that mismatches the active id",
  /refresh: rotation DISCARDED — minted for/.test(sessionTsx) &&
    /mintedId && activeId && mintedId !== activeId\)/.test(sessionTsx),
);

/* ── C. Identity guard on switch validation ──────────────────────────── */
console.log("C. switch validation identity guard");
check(
  "C1 validated session must BE the target (session.id === targetUserId gate)",
  /if \(session\.id !== targetUserId\) \{/.test(sessionTsx),
);
check(
  "C2 a mismatch throws (failed switch), never an applied success",
  /IDENTITY MISMATCH: validated \$\{session\.id\}, target \$\{targetUserId\}/.test(sessionTsx) &&
    /switch aborted\.`\)/.test(sessionTsx),
);
check(
  "C3 the guard fires BEFORE any state apply (setUser/touchLastUsed)",
  (() => {
    const guard = sessionTsx.indexOf("if (session.id !== targetUserId) {");
    const apply = sessionTsx.indexOf("await touchLastUsed(targetUserId)");
    return guard > -1 && apply > guard;
  })(),
);

/* ── D. Poisoned-slot handling ───────────────────────────────────────── */
console.log("D. poisoned-slot handling");
check(
  "D1 switchAccount refuses a poisoned slot at entry (stale-mark + throw)",
  /POISONED SLOT: target=\$\{targetUserId\} slot owner=\$\{slotOwnerId\}/.test(sessionTsx) &&
    /Saved sign-in belongs to a different account — re-login required\./.test(sessionTsx),
);
check(
  "D2 the poisoned-slot check precedes the active-key write",
  (() => {
    const guard = sessionTsx.indexOf("const slotOwnerId = extractUserIdFromToken(storedToken);");
    const write = sessionTsx.indexOf("await api.storeToken(storedToken);");
    return guard > -1 && write > guard;
  })(),
  "the switch must never enter with a foreign credential",
);
check(
  "D3 sweep stale-marks a cross-wired slot instead of rotating it",
  /const slotOwnerId = extractUserIdFromToken\(token\);/.test(accountsTs) &&
    /slotOwnerId && slotOwnerId !== account\.userId\)/.test(accountsTs),
);
check(
  "D4 the drawer's stale-row block routes to re-login (UI surface intact)",
  /account\.staleAt\)/.test(drawerTsx) && /Re-login required/.test(drawerTsx),
);

/* ── E. Regression — W77/W78 contracts survive ────────────────────────── */
console.log("E. regression guards (W77/W78 contracts)");
check(
  "E1 refresh-first order unchanged (rotation still precedes validation)",
  sessionTsx.indexOf("await api.refreshSession()") <
    sessionTsx.indexOf("Step 3: If we have a stored token, validate it"),
);
check(
  "E2 the switch rotation catch stays non-fatal",
  /catch \{\s*\n\s*\/\* non-fatal — validation decides \*\/\s*\n\s*\}/.test(sessionTsx),
);
check(
  "E3 the switch failure path still restores the previous credentials",
  /if \(prevToken\) \{\s*\n\s*await api\.storeToken\(prevToken\);/.test(sessionTsx),
);
check(
  "E4 stale-marking stays 401/403-only (isAuthRejection gate intact)",
  /if \(isAuthRejection\(err\)\) \{\s*\n\s*await markAccountStale\(targetUserId\)\.catch\(\(\) => \{\}\);/.test(
    sessionTsx,
  ),
);
check(
  "E5 sweep invariants intact (never-active + mint ownership)",
  /if \(activeId && account\.userId === activeId\) continue; \/\/ ACTIVE — W77 owns it/.test(
    accountsTs,
  ) &&
    /if \(mintedId && mintedId !== account\.userId\) continue;/.test(accountsTs),
);

console.log(`SUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
