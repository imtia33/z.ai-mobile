#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * qa-w80-mobile-session-persist.cjs — W80 mobile regression suite.
 *
 * WAVE: W80 (mobile — "the session persistant is broken again": the W79
 * Bearer-only refresh channel dropped the cookie context the token_v2
 * resolver needs, so real-account sessions stopped rotating and died on
 * the next boot).
 *
 * VERIFIES (static contract checks against the live sources):
 *   A. MATCHED-PAIR refresh channel — the same credential rides the
 *      Bearer AND an explicit `Cookie: token=` header; credentials:'omit'
 *      keeps the ambient store from appending a foreign `token` cookie.
 *   B. THE W77 PERSISTENCE CONTRACT STILL HOLDS — refresh stays FIRST in
 *      boot() and refresh(), every failure stays non-fatal, and the
 *      stored token rotates before validation (the W80 regression was
 *      exactly this rotation silently resolving no session).
 *   C. THE W78 SWITCH CONTRACT STILL HOLDS — switchAccount rotates the
 *      TARGET's own credential, persists it to the slot immediately, and
 *      marks stale only on definitive 401/403.
 *   D. THE W79 GUARDS STILL HOLD — ownership checks on every rotation,
 *      the switch identity guard, and the poisoned-slot refusal (they are
 *      defense-in-depth on a channel that now cannot disagree).
 *   E. NO AMBIENT-COOKIE REGRESSION — nothing on the refresh path reads
 *      the WebView/native cookie store; the jar's getCookieHeader is NOT
 *      used by refreshSession (the pair is built from the CREDENTIAL, not
 *      from stored cookies — a stale jar entry can never poison it).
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

const apiTs = readRel("lib/api.ts");
const sessionTsx = readRel("lib/session.tsx");
const accountsTs = readRel("lib/accounts.ts");

/* ── A. the matched-pair channel ─────────────────────────────────────── */
console.log("A. matched-pair refresh channel (the W80 fix)");
{
  const refreshIdx = apiTs.indexOf("async function refreshSession");
  const refreshSlice = apiTs.slice(refreshIdx, apiTs.indexOf("// ─── Auth API"));
  check(
    "A1 refreshSession exists",
    refreshIdx >= 0,
  );
  check(
    "A2 the same token is attached as both Bearer and Cookie",
    /headers\['Authorization'\] = `Bearer \$\{token\}`;/.test(refreshSlice) &&
    /getMatchedPairCookieHeader\(token\)/.test(refreshSlice) &&
    /if \(pairCookie\) headers\['Cookie'\] = pairCookie;/.test(refreshSlice),
    "the resolver reads the cookie layer; the pair must be the same value (W82: shared pair assembly)",
  );
  check(
    "A3 both attaches live in ONE if (token) block",
    /if \(token\) \{\s*\n\s*headers\['Authorization'\] = `Bearer \$\{token\}`;[\s\S]*?getMatchedPairCookieHeader\(token\);[\s\S]*?headers\['Cookie'\] = pairCookie;\s*\n\s*\}/.test(refreshSlice),
    "no Bearer-without-Cookie or Cookie-without-Bearer can ever be sent",
  );
  check(
    "A4 the fetch stays credentials:'omit'",
    /credentials: 'omit',/.test(refreshSlice),
    "ambient WebView cookies must not append behind the explicit pair",
  );
  check(
    "A5 no 'include' on the refresh path",
    !/credentials:\s*'include'/.test(refreshSlice),
  );
  check(
    "A6 the Cookie header is NOT read from the jar",
    !/getCookieHeader/.test(refreshSlice),
    "the pair is built from the CREDENTIAL — a stale jar entry must not poison it",
  );
  check(
    "A7 explicit-argument routing intact (dormant slots rotate their OWN credential)",
    /const token = tokenArg !== undefined \? tokenArg : await getToken\(\);/.test(refreshSlice),
  );
}

/* ── B. the W77 persistence contract ─────────────────────────────────── */
console.log("B. W77 persistence contract (refresh-first, non-fatal)");
{
  const bootIdx = sessionTsx.indexOf("const runBoot = useCallback");
  const bootSlice = sessionTsx.slice(bootIdx, sessionTsx.indexOf("const boot = useCallback"));
  check(
    "B1 boot() attempts the rotation BEFORE validation",
    bootSlice.indexOf("api.refreshSession()") < bootSlice.indexOf("api.getSession()") &&
    bootSlice.indexOf("api.refreshSession()") >= 0,
  );
  check(
    "B2 boot() refresh failures are non-fatal (try/catch falls through)",
    /catch \(refreshErr\) \{[\s\S]*?non-fatal/.test(bootSlice),
  );
  check(
    "B3 boot() stores the rotated token BEFORE validation",
    /await api\.storeToken\(refreshed\.token\);/.test(bootSlice),
  );
  check(
    "B4 boot() wipes credentials ONLY on definitive rejection ([W86] classifier: rejected/dead)",
    /cls\.kind === 'rejected' \|\| cls\.kind === 'dead'/.test(bootSlice) &&
    /await api\.storeToken\(null\);/.test(bootSlice) &&
    /clearActiveMode\(\)/.test(bootSlice),
  );
  check(
    "B5 transient/conflict boot failures still KEEP the stored token",
    /transient\/conflict/.test(bootSlice) && /setSessionError/.test(bootSlice),
  );
  const refreshFnIdx = sessionTsx.indexOf("const runRefresh = useCallback");
  const refreshSlice = sessionTsx.slice(refreshFnIdx, sessionTsx.indexOf("/** Single-flight refresh"));
  check(
    "B6 refresh() rotates before validation too",
    refreshSlice.indexOf("api.refreshSession()") < refreshSlice.indexOf("api.getSession()"),
  );
}

/* ── C. the W78 switch contract ──────────────────────────────────────── */
console.log("C. W78 switch contract (target rotation, immediate slot persist)");
{
  const switchIdx = sessionTsx.indexOf("const switchAccount = useCallback");
  const switchSlice = sessionTsx.slice(switchIdx, sessionTsx.indexOf("const runSignOut"));
  check(
    "C1 switch rotates the TARGET's own saved credential",
    /await api\.refreshSession\(storedToken\)/.test(switchSlice),
  );
  check(
    "C2 rotated generation persisted to the target slot IMMEDIATELY",
    /await saveAccountToken\(targetUserId, refreshed\.token\);/.test(switchSlice),
  );
  check(
    "C3 stale-mark ONLY on definitive 401/403",
    /if \(isAuthRejection\(err\)\) \{[\s\S]*?markAccountStale/.test(switchSlice),
  );
  check(
    "C4 the sweep still fires on switch success",
    /rotateRegisteredAccounts\(\)\.catch\(\(\) => \{\}\);/.test(switchSlice),
  );
}

/* ── D. the W79 guards (defense-in-depth, unchanged) ──────────────────── */
console.log("D. W79 guards (ownership / identity / poisoned slots)");
{
  const bootIdx = sessionTsx.indexOf("const runBoot = useCallback");
  const bootSlice = sessionTsx.slice(bootIdx, sessionTsx.indexOf("const boot = useCallback"));
  check(
    "D1 boot() discards a mint for another user id",
    /mintedId !== storedId/.test(bootSlice),
  );
  const switchIdx = sessionTsx.indexOf("const switchAccount = useCallback");
  const switchSlice = sessionTsx.slice(switchIdx, sessionTsx.indexOf("const runSignOut"));
  check(
    "D2 switch discards a wrong-owner mint",
    /mintedId && mintedId !== targetUserId/.test(switchSlice),
  );
  check(
    "D3 switch REFUSES a poisoned slot at entry",
    /slotOwnerId && slotOwnerId !== targetUserId/.test(switchSlice),
  );
  check(
    "D4 switch identity guard on validation (session.id === target)",
    /session\.id !== targetUserId/.test(switchSlice),
  );
  check(
    "D5 the sweep stale-marks (never rotates) a cross-wired slot",
    /slotOwnerId && slotOwnerId !== account\.userId/.test(accountsTs),
  );
}

/* ── E. no ambient-cookie regression ─────────────────────────────────── */
console.log("E. ambient-cookie isolation");
{
  const refreshIdx = apiTs.indexOf("async function refreshSession");
  const refreshSlice = apiTs.slice(refreshIdx, apiTs.indexOf("// ─── Auth API"));
  check(
    "E1 refreshSession never touches the cookie jar module",
    !/cookie-jar/.test(refreshSlice),
  );
  check(
    "E2 refreshSession never calls clearJar/noteSetCookie",
    !/clearJar|noteSetCookie/.test(refreshSlice),
  );
  check(
    "E3 the jar's token cookie stays replayable for chat requests (W12-G9 contract untouched)",
    /getCookieHeader\(\)/.test(readRel("lib/chat-api.ts")),
  );
}

console.log("");
console.log("qa-w80-mobile-session-persist: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
