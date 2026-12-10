#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * qa-w83-mobile-active-slot-sync.cjs — W83 mobile regression suite.
 *
 * WAVE: W83 (mobile — the ACTIVE-USER REGISTRY SLOT desync. The user's
 * re-challenge: "100% sure the session persists after 10-12h? you
 * implemented the ACTUAL fix instead of fallbacks? test an og session,
 * not the guest mechanism — check how an og session is saved, what
 * mechanisms are triggered.")
 *
 * ROOT CAUSE FIXED THIS WAVE (the account-switching root cause, found by
 * auditing the FULL og-session chain end-to-end):
 *   The keepalive rotates the ACTIVE storage key every ~58 min (W81) but
 *   NEVER the active user's REGISTRY SLOT: the W78 dormant sweep skips the
 *   active account BY DESIGN (the active credential is the keepalive's
 *   job), and the keepalive only wrote api.storeToken(). After hours of
 *   runtime the slot held the boot-era generation while the server
 *   superseded it at every mint. A later switch BACK to this account
 *   loaded the superseded slot token → its refresh 409'd → the switch
 *   auto-reverted to the previous account (the "I click the account I
 *   want to switch to but it does not switch / auto-switches back"
 *   report — the SLOT was the failure, not the switch code).
 *
 * FIX: onRotated now lands every rotation in BOTH stores — the active key
 * AND the active user's slot (saveAccountToken(slotId, newToken), best-
 * effort, after the primary write). Active key == slot at every
 * generation → switch-back reads a live credential BY CONSTRUCTION.
 *
 * VERIFIES (static contract checks against the live sources):
 *   A. session.tsx onRotated: the W83 active-slot sync exists, runs AFTER
 *      the primary storeToken, derives slotId from the minted/active ids,
 *      and is failure-tolerant.
 *   B. The W78 contracts intact: switchAccount persists the TARGET's
 *      rotated slot immediately; the dormant sweep still skips the
 *      active account; the sweep still rotates + CAS-writes dormant slots.
 *   C. The og-session capture chain intact: AuthWebView → signInWithToken
 *      → storeToken + captureAccount; boot refresh-first; validation is
 *      the sole life/death authority.
 *   D. W77-W82 regression spot-checks (matched pair, credential-identity
 *      guard, LEGACY_TOKEN_INVALID mode-class, downgrade absorption,
 *      keepalive timer constants).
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

const sessionTsx = readRel("lib/session.tsx");
const accountsTs = readRel("lib/accounts.ts");
const apiTs = readRel("lib/api.ts");
const keepaliveTs = readRel("lib/session-keepalive.ts");
const authWebViewTsx = readRel("components/AuthWebView.tsx");

/* ── A. the W83 active-slot sync ─────────────────────────────────────── */
console.log("A. session provider onRotated — the W83 active-slot sync");
{
  const onRotated = sessionTsx.slice(
    sessionTsx.indexOf("onRotated: async (newToken, expiresIn, presentedToken) => {"),
    sessionTsx.indexOf("onExpired: (reason) => {"),
  );
  check(
    "A1 onRotated block found in the keepalive registration",
    onRotated.length > 0 && onRotated.length < 4000,
    "the delegate must stay a compact, auditable block",
  );
  check(
    "A2 the rotation ALSO lands in the active user's registry slot (W83)",
    /await saveAccountToken\((slotId|targetUserId|[\w]+), newToken\)/.test(onRotated) &&
    /const slotId = mintedId \|\| activeId;/.test(onRotated),
    "active key == slot at every generation — the switch-back root cause fix",
  );
  check(
    "A3 slotId derived from the ownership-checked ids (minted first, active fallback)",
    /const slotId = mintedId \|\| activeId;/.test(onRotated),
    "never a foreign id: mintedId was already ownership-checked above",
  );
  const storeAt = onRotated.indexOf("await api.storeToken(newToken);");
  const slotAt = onRotated.indexOf("saveAccountToken(slotId, newToken)");
  check(
    "A4 the slot write runs AFTER the primary active-key write",
    storeAt >= 0 && slotAt > storeAt,
    "the active key is the rotation's primary store; the slot is bookkeeping",
  );
  check(
    "A5 the slot write is failure-tolerant (bookkeeping must never break a rotation)",
    /\.catch\(\(\) => \{\}\)/.test(onRotated),
    "best-effort by contract",
  );
  check(
    "A6 the W83 marker comment is present (audit trail)",
    /\[W83\] ACTIVE-SLOT SYNC/.test(onRotated),
    "every fix carries its root-cause note in place",
  );
}

/* ── B. W78 multi-account contracts intact ───────────────────────────── */
console.log("B. multi-account contracts (W78/W83)");
{
  check(
    "B1 switchAccount persists the TARGET's rotated slot IMMEDIATELY (W78)",
    /await saveAccountToken\(targetUserId, refreshed\.token\);/.test(sessionTsx),
    "a mid-switch failure must not orphan the just-minted generation",
  );
  check(
    "B2 the dormant sweep still skips the ACTIVE account",
    /account\.userId === activeId\) continue; \/\/ ACTIVE — W77 owns it/.test(accountsTs) ||
    /account\.userId === activeId\) continue/.test(accountsTs),
    "the active credential belongs to the keepalive, not the sweep",
  );
  check(
    "B3 the sweep still rotates + CAS-writes dormant slots (W78)",
    /await api\.refreshSession\(token\);/.test(accountsTs) &&
    /await saveAccountToken\(account\.userId, refreshed\.token\);/.test(accountsTs),
    "dormant slots rotate on their own schedule",
  );
  check(
    "B4 the sweep still ownership-checks before the slot write (W79)",
    /if \(mintedId && mintedId !== account\.userId\) continue;/.test(accountsTs),
    "a mis-issued token must never cross-wire slots",
  );
}

/* ── C. the og-session capture chain intact ──────────────────────────── */
console.log("C. og-session capture + cold-revival chain (W77/W82/W83)");
{
  check(
    "C1 AuthWebView still captures the web sign-in's localStorage token",
    /setItem caught token/.test(authWebViewTsx) ||
    /postMsg\('token'/.test(authWebViewTsx),
    "the og credential enters the app through the WebView token exchange",
  );
  check(
    "C2 signInWithToken stores the captured credential before validation",
    /await api\.storeToken\(newToken\);/.test(sessionTsx) &&
    /await api\.storeAuthMethod\(method\);/.test(sessionTsx),
  );
  check(
    "C3 captureAccount registers the validated og session in the index",
    /await saveAccount\(\s*\{[\s\S]*?userId: session\.id[\s\S]*?\},\s*session\.token,?\s*\)/.test(sessionTsx) ||
    /saveAccount\(\s*\{[\s\S]*?userId: session\.id/.test(sessionTsx),
    "the registry row the switch UI reads is born here",
  );
  check(
    "C4 boot is still refresh-FIRST (W77): rotate before validation",
    sessionTsx.indexOf("await api.refreshSession()") <
      sessionTsx.indexOf("const session = await api.getSession();"),
    "the cold credential must rotate before any validation decides life/death",
  );
  check(
    "C5 the boot rotation arms the keepalive from the SERVER's expires_in (W81)",
    /sessionKeepalive\.note\(refreshed\.token, refreshed\.expiresIn\);/.test(sessionTsx),
  );
  check(
    "C6 boot still absorbs a guest downgrade usably (W82)",
    /boot: stored real-user credential DOWNGRADED to guest — absorbing mint/.test(sessionTsx),
    "the usability last-resort, never the primary chain",
  );
}

/* ── D. W77-W82 regression spot-checks ───────────────────────────────── */
console.log("D. prior-wave regression spot-checks");
{
  check(
    "D1 matched-pair channel on refresh (W80): Cookie + Bearer, credentials:'omit'",
    /getMatchedPairCookieHeader\(token\)/.test(apiTs) &&
    /credentials: 'omit'/.test(apiTs),
  );
  check(
    "D2 credential-identity transition guard (W82)",
    /if \(!active \|\| active !== presentedToken\) \{/.test(sessionTsx),
  );
  check(
    "D3 LEGACY_TOKEN_INVALID stays in the keepalive mode-class (W82)",
    /LEGACY_TOKEN_INVALID/.test(keepaliveTs),
  );
  check(
    "D4 keepalive constants (W81 web parity)",
    /SAFETY_MS = 120 \* 1000/.test(keepaliveTs) &&
    /FLOOR_MS = 30 \* 1000/.test(keepaliveTs),
  );
  check(
    "D5 401 recovery wiring (W81)",
    /set401Recovery\(\(\) => sessionKeepalive\.recoverFor401\(\)\)/.test(sessionTsx),
  );
}

console.log("");
console.log(`qa-w83-mobile-active-slot-sync: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
