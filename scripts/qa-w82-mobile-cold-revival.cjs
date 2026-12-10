#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * qa-w82-mobile-cold-revival.cjs — W82 mobile regression suite.
 *
 * WAVE: W82 (mobile — "long-term persistence": the 12-hours-PC-off / app-
 * closed-for-a-day case. The app opens with NOBODY having refreshed the
 * credential in the gap — boot must RESURRECT the session from whatever
 * survived on disk, or fall back USABLY).
 *
 * Root causes fixed this wave (all live-probed against chat.z.ai):
 *   1. W81 era-guard INVERSION: the keepalive delegate captured the era at
 *      MOUNT and discarded every rotation after the first identity
 *      transition (sign-in/switch/sign-out ALL bump the era) — so after the
 *      first sign-in every rotation was silently dropped while the server
 *      superseded the stored generation at each mint; the app then
 *      refreshed a superseded credential forever. The cold boot hours later
 *      validated a doomed token.
 *   2. Guest-DOWNGRADE half-state: the gateway NEVER 401s GET /auths/ on
 *      a dead credential — it silently mints a FRESH GUEST session
 *      (live-probed with a 24h-old JWT, garbage Bearer, dead Cookie).
 *      Boot applied the mint to CONTEXT while storage kept the dead
 *      real-user token → every subsequent request presented the dead
 *      credential → unusable app.
 *   3. LEGACY_TOKEN_INVALID misclassification: a stale legacy/guest
 *      generation answers refresh 409 with THIS code (not
 *      SESSION_MODE_UNSUPPORTED — live-probed 24h after mint); the W81
 *      keepalive fell into the unavailable-branch and retried every 30s
 *      against a credential that would never rotate.
 *   4. Ambient cookie shadow on EVERY auth'd request: the matched-pair
 *      channel existed only on refresh; getSession and friends rode the
 *      ambient native/WebView cookie store, where a 12h-dead `token`
 *      cookie could shadow the Bearer (the resolver reads cookies FIRST).
 *
 * VERIFIES (static contract checks against the live sources):
 *   A. keepalive: LEGACY_TOKEN_INVALID in the mode-class, the presented-
 *      token guard handoff, the expired-latch reset in clearSession.
 *   B. session.tsx: the eraAtMount guard is GONE; the transition guard
 *      compares the CURRENT stored credential to the rotation's
 *      presentedToken; boot + refresh absorb a guest downgrade (store the
 *      mint, stale-mark the dead account, jar/captcha hygiene, session
 *      notice); switchAccount stale-marks a downgraded target.
 *   C. api.ts: the matched-pair channel on request() (getMatchedPairCookieHeader
 *      + credentials:'omit'); refreshSession rides the SAME assembly.
 *   D. cookie-jar: getMatchedPairCookieHeader forces the token entry to the
 *      ACTIVE credential and keeps the WAF cookies.
 *   E. accounts.ts: the sweep stale-marks a slot on definitive 401/403.
 *   F. W77-W81 contracts intact (no regressions).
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
const authFailureTs = readRel("lib/auth-failure.ts");
const sessionTsx = readRel("lib/session.tsx");
const apiTs = readRel("lib/api.ts");
const jarTs = readRel("lib/cookie-jar.ts");
const accountsTs = readRel("lib/accounts.ts");

/* ── A. keepalive ────────────────────────────────────────────────────── */
console.log("A. session-keepalive module (W82)");
{
  check(
    "A1 LEGACY_TOKEN_INVALID classified as mode-class (disarm, not retry-forever)",
    /'LEGACY_TOKEN_INVALID'/.test(authFailureTs) && /MODE_CONFLICT/.test(authFailureTs) &&
    keepaliveTs.includes("auth-failure"),
    "live-probed: a 24h-old guest generation answers 409 LEGACY_TOKEN_INVALID",
  );
  check(
    "A2 the delegate's onRotated receives the presented credential",
    /onRotated: \(token: string, expiresIn: number \| null, presentedToken: string\) => Promise<boolean>/.test(keepaliveTs),
    "the transition guard in session.tsx needs the credential the rotation started with",
  );
  check(
    "A3 onRotated receives the presented token (shared rotate() covers timer + 401 recovery)",
    /onRotated\(r\.token, r\.expiresIn, tok\)/.test(keepaliveTs) &&
    /private async rotate\(tok: string, reason: string\)/.test(keepaliveTs),
    "both recoverFor401 and fire() must hand the guard its input",
  );
  check(
    "A4 clearSession resets the expired latch (next lifecycle gets mid-run protection)",
    /clearSession\(\): void \{[\s\S]*?this\.expiredSignaled = false;[\s\S]*?this\.cancel\(\);/.test(keepaliveTs),
    "the W81 latch leaked across sign-in",
  );
  check(
    "A5 W81 contract intact: constants + fresh-window + single-flight",
    /SAFETY_MS = 120 \* 1000/.test(keepaliveTs) &&
    /tok === this\.state\.token/.test(keepaliveTs) &&
    /this\.inflight = p;/.test(keepaliveTs),
  );
}

/* ── B. session provider ─────────────────────────────────────────────── */
console.log("B. session provider (W82)");
{
  check(
    "B1 the eraAtMount guard is GONE (the W81 inversion)",
    !/eraAtMount/.test(sessionTsx),
    "every identity transition bumps the era — a mount snapshot latches discard FOREVER after the first sign-in",
  );
  check(
    "B2 transition guard compares CURRENT storage to the rotation's presented credential",
    /onRotated: async \(newToken, expiresIn, presentedToken\) => \{[\s\S]*?const active = await api\.getToken\(\);[\s\S]*?if \(!active \|\| active !== presentedToken\) \{[\s\S]*?return false;/.test(sessionTsx),
    "credential identity, not epoch counting",
  );
  check(
    "B3 the ownership check still guards the write (W79)",
    /mintedId !== activeId/.test(sessionTsx.replace(/mintedId && mintedId !== activeId/, "mintedId !== activeId")) ||
    /mintedId && mintedId !== activeId/.test(sessionTsx),
  );
  check(
    "B4 boot absorbs the guest downgrade: store the mint + stale-mark + hygiene",
    /boot: stored real-user credential DOWNGRADED to guest — absorbing mint/.test(sessionTsx) &&
    /await api\.storeToken\(session\.token\);/.test(sessionTsx) &&
    /markAccountStale\(storedUserId\)/.test(sessionTsx),
  );
  check(
    "B5 boot downgrade detection: guest mint + non-guest stored method + real stored id",
    /let downgrade = session\.role === 'guest' && storedMethod !== 'guest' && !!storedUserId;/.test(sessionTsx) &&
    /if \(downgrade && bootBlockedNotice\)/.test(sessionTsx),
  );
  check(
    "B6 refresh path absorbs the downgrade too",
    /refresh: real-user credential DOWNGRADED to guest — absorbing mint/.test(sessionTsx) &&
    /prevMethod !== 'guest' && !!prevUserId/.test(sessionTsx),
  );
  check(
    "B7 downgrade lands with a session notice (not a silent wipe)",
    /Your sign-in expired — you are using a guest session\./.test(sessionTsx),
  );
  check(
    "B8 downgrade skips captureAccount/rotateRegisteredAccounts (guest mint is not the real account)",
    /if \(!downgrade\) \{[\s\S]*?await captureAccount\(session, method\);/.test(sessionTsx),
  );
  check(
    "B9 switchAccount stale-marks a target answered with a guest mint",
    /if \(session && session\.token && session\.role === 'guest'\) \{[\s\S]*?markAccountStale\(targetUserId\)/.test(sessionTsx),
    "the gateway's downgrade is definitive evidence the dormant credential died",
  );
  check(
    "B10 downgrade clears the jar + captcha cache (dead account's cookies must not ride the mint)",
    /clearJar\(\); \/\/ the dead account's cookies must not ride the guest mint/.test(sessionTsx),
  );
}

/* ── C. api channel ──────────────────────────────────────────────────── */
console.log("C. api request channel (W82)");
{
  check(
    "C1 request() sends the matched pair on EVERY auth'd call",
    /const pairCookie = getMatchedPairCookieHeader\(token\);[\s\S]*?if \(pairCookie\) finalHeaders\['Cookie'\] = pairCookie;/.test(apiTs),
  );
  check(
    "C2 request() suppresses the ambient cookie store (credentials:'omit')",
    /\/\/ \[W82\] 'omit' — the ambient cookie store must never append a[\s\S]*?credentials: 'omit',/.test(apiTs),
  );
  check(
    "C3 refreshSession rides the SAME matched-pair assembly",
    /const pairCookie = getMatchedPairCookieHeader\(token\);[\s\S]*?if \(pairCookie\) headers\['Cookie'\] = pairCookie;/.test(apiTs),
  );
  check(
    "C4 imports getMatchedPairCookieHeader from the jar",
    /import \{ getMatchedPairCookieHeader, noteSetCookie \} from '\.\/cookie-jar';/.test(apiTs),
  );
  check(
    "C5 W81 401-recovery contract intact (GET-only, skip-list, one retry)",
    /NO_RECOVER_PATH/.test(apiTs) && /recoverOn401\?\.\(/.test(apiTs) === false || /recoverOn401 \? await recoverOn401/.test(apiTs),
  );
}

/* ── D. cookie jar ───────────────────────────────────────────────────── */
console.log("D. cookie jar (W82)");
{
  check(
    "D1 getMatchedPairCookieHeader exported",
    /export function getMatchedPairCookieHeader\(activeToken: string \| null\): string \| null \{/.test(jarTs),
  );
  check(
    "D2 it drops the jar's own token entry and forces the ACTIVE value",
    /if \(name\.toLowerCase\(\) === 'token'\) return;[\s\S]*?if \(activeToken\) pairs\.push\(`token=\$\{activeToken\}`\);/.test(jarTs),
  );
  check(
    "D3 WAF cookies still ride (jar entries other than token kept)",
    /jar\.forEach\(\(entry, name\) => \{[\s\S]*?if \(name\.toLowerCase\(\) === 'token'\) return;[\s\S]*?pairs\.push\(`\$\{name\}=\$\{entry\.value\}`\);/.test(jarTs),
  );
}

/* ── E. accounts sweep ───────────────────────────────────────────────── */
console.log("E. accounts sweep (W82)");
{
  check(
    "E1 sweep stale-marks a slot on definitive 401/403",
    /const status = \(err as \{ status\?: number \} \| null\)\?\.status \?\? 0;[\s\S]*?if \(status === 401 \|\| status === 403\) \{[\s\S]*?markAccountStale\(account\.userId\)/.test(accountsTs),
  );
  check(
    "E2 409/transient stay non-fatal (continue, no stale-mark)",
    /\/\/ \[W82\] DEFINITIVE-death classification/.test(accountsTs),
  );
}

/* ── F. prior-wave regressions ────────────────────────────────────────── */
console.log("F. W77-W81 contracts (regressions)");
{
  check(
    "F1 W77 boot refresh-first intact",
    /await api\.refreshSession\(\);/.test(sessionTsx),
  );
  check(
    "F2 W78 switch rotates the TARGET's credential + persists immediately",
    /await api\.refreshSession\(storedToken\);/.test(sessionTsx) &&
    /await saveAccountToken\(targetUserId, refreshed\.token\); \/\/ target slot — NOW/.test(sessionTsx),
  );
  check(
    "F3 W79 ownership + identity guards intact",
    /POISONED SLOT/.test(sessionTsx) && /IDENTITY MISMATCH/.test(sessionTsx),
  );
  check(
    "F4 W80 matched-pair refresh channel intact (no ambient ride)",
    /credentials: 'omit',/.test(apiTs),
  );
  check(
    "F5 W81 keepalive wiring intact (register + poke paths)",
    /sessionKeepalive\.register\(/.test(sessionTsx) &&
    (sessionTsx.match(/sessionKeepalive\.poke\(/g) || []).length >= 3,
  );
  check(
    "F6 W81 401-recovery hook wired",
    /set401Recovery\(\(\) => sessionKeepalive\.recoverFor401\(\)\)/.test(sessionTsx),
  );
}

console.log("");
const total = pass + fail;
console.log(`W82 mobile cold-revival suite: ${pass}/${total} passed${fail ? ` — ${fail} FAILED` : ""}`);
process.exit(fail ? 1 : 0);
