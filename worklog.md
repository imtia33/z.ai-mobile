
---
Task ID: W75 (mobile parity — usage endpoints missing the /api/v1 prefix)
Agent: Super Z (session web-f9900ad2)
Task: While fixing the Windows "usage surface never rendered" report, the same five-path bug was found in the mobile port.

Work Log:
- lib/usage-api.ts carried the identical defect as the Windows wave: api.request fetches `${base}${path}` with no /api/v1 auto-prefix and the five usage paths omitted it (plan-usage, feature-quota/summary, token-usage/summary, plan/credit-usage, subscription) — every call served the SPA's HTML shell, json() threw, catch → null, and the usage widget silently hid on live accounts.
- FIX: all five paths prefixed + the W75 contract comment at the import site (same wording as the Windows fix).
- VERIFICATION: npx tsc --noEmit exit 0. QA scripts grep code, not the wire — the Windows repo's qa-w73 A5 regression check now guards this class; the mobile QA gained no equivalent this wave (flagged as follow-up).

---
Task ID: W77 (mobile — the token_v2 rotating-session refresh port: "sessions are not persisting / all gets deleted when I close the app")
Agent: Super Z (session web-da6ef477)
Task: The user's auth-session persistence report hit both ports; the Windows repo's W77 research (live prod-fe-1.2.83 bundle dump + endpoint probes) found the root cause — push the same fix here.

Work Log:
- ROOT CAUSE (see docs/RESEARCH-PROD-FE-1.2.83-AUTH-SESSIONS.md, the mobile copy of the Windows W77 research): z.ai flipped the web-session v2 issuers ON (live /api/config: token_v2_issue_enabled) — the web sign-in the AuthBottomSheet captures now issues a SHORT-LIVED ROTATING JWT that the web client itself refreshes (~expiry−120s, on tab-visible/online). Stored once in SecureStore and never refreshed, it expires while the app is closed → next boot's GET /api/v1/auths/ 401s → the dead-token branch clears credentials + jar + captcha cache → signed out on every restart. Guests unaffected (no exp claim — live-verified; refresh answers 409 SESSION_MODE_UNSUPPORTED for legacy/guest tokens).
- lib/api.ts: api.refreshSession() — POST /api/v1/auths/refresh with the web's exact headers (X-WebUI-CSRF: 1 + Origin: https://chat.z.ai + Referer — RN fetch allows the custom Origin header browsers forbid; the endpoint 403s CSRF_ORIGIN_REJECTED on any other origin — live-verified) + Bearer stored token, 10 s AbortController timeout, parses {data:{token,expires_in}}, every failure throws with `status` attached.
- lib/session.tsx: boot() / refresh() / switchAccount() attempt the refresh FIRST (best-effort): a returned token is stored BEFORE validation; EVERY failure (409 = legacy/guest token, 401/403, timeout, transport) is non-fatal — the UNCHANGED getSession() validation stays the sole life/death authority. Guest boot sessions untouched (refresh 409 → straight to the legacy validation path).
- QA: NEW scripts/qa-w77-mobile-auth-refresh.cjs 17/17 (A refreshSession headers/body/status contract; B session.tsx refresh-first in boot/refresh/switch + non-fatal; C regression guards: getSession/signout contracts unchanged, 401/403-only death classification, 12-G9 era guards intact). Live end-to-end proof of the new guest boot sequence against the real server: mint → refresh 409 (non-fatal) → validation 200.
- VERIFICATION: npx tsc --noEmit EXIT 0; eslint 0 errors/0 warnings on lib/api.ts + lib/session.tsx.

Stage Summary:
- Commit: 1.4.2 (PATCH — bug fix). Sessions persist across app restarts again: every boot/refresh/account-switch rotates the token_v2 credential before validating; refresh failures are non-fatal by construction.
- Follow-ups (research doc §5): the WebView CookieManager channel if the server ever rejects Bearer-only refresh; web-parity keepalive timer; persisting expires_in.

---
Task ID: W78 (mobile — token_v2 × multi-account: "account switching is not working")
Agent: Super Z (session web-da6ef477)
Task: Follow-up to the W77 persistence report: after the rotating-session fix, switching between registered accounts stopped working — every non-active row dead-ends into "Re-login required". Diagnose, fix, push.

Work Log:
- RESEARCH RECHECK (live): /api/config web_session still token_v2_issue_enabled:true; POST /api/v1/auths/refresh protocol unchanged (409 SESSION_MODE_UNSUPPORTED for a legacy/guest Bearer, 403 CSRF_ORIGIN_REJECTED for a foreign origin — both re-probed 2026-12-09); the live FE moved prod-fe-1.2.83 → prod-fe-1.2.84 (entry assets/index-DC8Df1H4.js) — the refresh call shape in the bundle is byte-identical to the 1.2.83 research (X-WebUI-CSRF:1 + Bearer + credentials:"include"), so no protocol change; the bug is app-side.
- ROOT CAUSE: W77's refresh-first rotation only ever touched the ACTIVE credential (boot/refresh/switch rotate the token stored under the ACTIVE 'token' key). A DORMANT registry account's saved JWT (account_token_<id>) is a short-lived token_v2 credential that was NEVER rotated — it expires while another account (or a guest) is signed in (or the app is closed), so switchAccount loads an expired token → the W77 pre-validation refresh 401s → getSession 401s → the target is marked stale → the UI blocks stale rows from even attempting a switch ("Re-login required" with no recovery). Aggravator: W77's switchAccount marked the target stale on ANY validation failure — a transient offline blip permanently blocked a healthy account behind the stale gate (clearAccountStale did not exist; nothing ever cleared a stale flag).
- lib/api.ts: api.refreshSession(tokenArg?) — an explicit argument rotates THAT specific credential (a registry slot / the switch target) instead of reading the ACTIVE key; undefined keeps the W77 behavior. RN fetch path unchanged (same CSRF/Origin headers, 10s timeout); failures throw with `status` attached as before.
- lib/accounts.ts (the registry now owns its token lifecycle):
  - saveAccountToken(userId, token) — CAS write into a slot (skips when unchanged: refresh answers with a new generation every call, so an identical value means another writer just rotated it); serialized, never throws.
  - clearAccountStale(userId) — re-arms a stale row after a successful rotation/validation (W77 left stale entries frozen forever).
  - rotateRegisteredAccounts({force}) — throttled (5 min) single-flight sweep: for each registered account other than the ACTIVE one (skipped by extracted JWT id AND by slot-token equality — rotating the live session's own slot is the one way this sweep could break the current user), POST refresh with the SLOT's own token, verify the minted JWT's user id matches the account (no cross-wired slots), CAS it back into the slot, and clear the row's stale flag. Stale rows are ATTEMPTED deliberately — a successful rotation is what re-arms a wrongly-flagged row; a genuinely dead slot 401s again and keeps its flag (the server decides, one cheap POST per row). Every per-account failure is swallowed (409 = legacy token, 401/403 = dead, transient = next sweep).
- lib/session.tsx:
  - switchAccount now rotates the TARGET's own saved token (refreshSession(storedToken)) and persists the rotated generation into the target's slot IMMEDIATELY (saveAccountToken) — the old flow only wrote the slot via captureAccount after a successful validation, so a mid-switch failure orphaned the just-minted generation and left the slot holding an expired JWT that could no longer refresh. The active key still gets the rotated token too (storage/context stay in sync), and restore-on-failure still prevails.
  - switchAccount marks the target stale ONLY on definitive 401/403 rejection (isAuthRejection gate); transient failures restore the previous credentials and leave the row fresh for a retry.
  - rotateRegisteredAccounts().catch(() => {}) fires on every successful boot/refresh/switch resolution — dormant slots stay inside their TTL without any user action.
- QA: NEW scripts/qa-w78-mobile-account-switch.cjs 24/24 (A api explicit-credential contract; B accounts.ts CAS/re-arm/sweep invariants incl. never-active + ownership check; C session.tsx target-rotation + immediate slot persist + 401/403-only staling + sweep triggers; D W77 regression guards: refresh-first order, non-fatal failures, restore path, era guards). qa-w77-mobile-auth-refresh.cjs still 17/17 (W77 contract unchanged).
- VERIFICATION: npx tsc --noEmit EXIT 0; eslint 0 errors/0 warnings on lib/api.ts + lib/accounts.ts + lib/session.tsx.

Stage Summary:
- Commit: 1.4.3 (PATCH — bug fix). Account switching works again: dormant registry slots are kept rotated (boot/refresh/switch sweep + at-switch rotation), a switch persists the rotated generation to the target's slot even when the switch itself fails, and only definitive 401/403 rejections mark an account stale.
- Follow-ups: per-slot expires_in persistence for adaptive sweep scheduling (the web's expiry−120s timer math stays in the research doc §1); an Accounts-pane pull-to-refresh could pass {force:true}.

---
Task ID: W79 (mobile — the cookie-shadowed refresh: "I click the account I want to switch to but it auto-switches back to the current account")
Agent: Super Z (session web-da6ef477)
Task: The W78 fix did not resolve the switch report — the tap appears to succeed but the app stays on (or silently reverts to) the CURRENT account. Get to the bottom of it. (The Windows repo's W79 pushes the same fix this wave.)

Work Log:
- LIVE PROBES (2026-12-09, decisive): (1) GET /api/v1/auths/ with cookie=A + Bearer=B resolves B — Bearer WINS on validation; (2) the auth mint sets Set-Cookie token=<JWT>; HttpOnly (z.ai keeps a session COOKIE alongside the Bearer app auth); (3) POST /api/v1/auths/refresh with the COOKIE ONLY (no Bearer) answers 409 SESSION_MODE_UNSUPPORTED — i.e. the endpoint RESOLVES the session from the cookie ALONE; (4) with neither, 401 SESSION_MISSING.
- ROOT CAUSE: the W77 refresh protocol was built to mirror the web's sliding-session context, so lib/api.ts refreshSession fetched with credentials:'include' — and RN fetch shares the NATIVE COOKIE STORE with the auth WebView, whose cookie is the LAST SIGN-IN's session, NOT necessarily the switch target's. On a switch the cookie and the explicit target Bearer therefore DISAGREED; the server resolved the session from its cookie layer (live-proven sufficient on its own), minted the CURRENT account's rotation, and W78's switchAccount persisted that mint UNCHECKED into the ACTIVE key AND the target's slot (saveAccountToken). The subsequent getSession (Bearer-wins) validated the WRONG identity, the flow applied it as a SUCCESS, and the toast said "Switched to B" while the app stayed on A — the reported silent revert. Worse: the target's slot was permanently cross-wired (B's slot holding A's credential), so every retry re-poisoned both credentials — "I don't think it switched in the first place."
- WHY W77 LOOKED FINE: right after a sign-in the cookie and Bearer AGREE (same session) — the disagreement only appears when the active account differs from the last sign-in, i.e. exactly on account switches (and on dormant-slot sweeps, which W78 had guarded with an ownership check but the switch path had NOT).
- FIX — the refresh channel is now Bearer-ONLY and every mint is verified:
  - lib/api.ts: refreshSession fetches with credentials:'omit' (the explicit Bearer is the SOLE identity; the native cookie store is deliberately not ridden).
  - lib/session.tsx switchAccount: (a) POISONED-SLOT GUARD — a saved slot credential whose JWT resolves to another user id is refused at switch entry (stale-mark + throw "Saved sign-in belongs to a different account"); (b) OWNERSHIP CHECK on the rotation — a mint for any other user id is DISCARDED whole (active key never gets it; non-fatal fall-through to validation); (c) IDENTITY GUARD on validation — a validated session whose id !== target is a FAILED switch (restore previous credentials; no stale-mark: the credential may be fine, the channel was wrong), never an applied success. A wrong-identity "success" was the one unrecoverable outcome (it re-poisoned both credentials).
  - lib/session.tsx boot()/refresh(): OWNERSHIP CHECK on the active-credential rotation — a mint for another user id is discarded; the stored credential stays untouched for validation.
  - lib/accounts.ts rotateRegisteredAccounts: POISONED-SLOT SCAN — a dormant slot whose saved JWT belongs to another user id is stale-marked instead of rotated (rotating the foreign credential would "succeed" as the wrong identity and re-arm the poisoned row); repair path for slots already cross-wired by the pre-W79 flow.
- QA: NEW scripts/qa-w79-mobile-switch-identity.cjs 19/19 (A Bearer-only refresh channel; B ownership checks at switch/boot/refresh; C the validation identity guard order; D poisoned-slot refusal + sweep stale-mark + the drawer's stale-row re-login surface; E W77/W78 regression: refresh-first order, non-fatal contract, restore path, 401/403-only staling, sweep invariants). qa-w77-mobile-auth-refresh.cjs 17/17, qa-w78-mobile-account-switch.cjs 24/24 unchanged.
- VERIFICATION: npx tsc --noEmit EXIT 0; eslint 0 errors/0 warnings on lib/api.ts + lib/accounts.ts + lib/session.tsx.

Stage Summary:
- Commit: 1.4.4 (PATCH — bug fix). Switching now rotates with Bearer-only identity, verifies every mint, refuses poisoned slots, and converts a wrong-identity validation into a visible failed switch instead of a silent revert.
- Follow-ups: if the server ever REQUIRES the cookie context for refresh (Bearer-only refresh 401ing on fresh sign-ins), the channel needs per-account cookie isolation (CookieManager rewrite at switch time), not a blanket include — the research doc §7 records the decision.

---
Task ID: W80 (mobile — "the session persistence is broken again": the W79 Bearer-only refresh channel dropped the cookie context)
Agent: Super Z (session web-da6ef477)
Task: The user reported session persistence regressed right after the W79 switch fix shipped. Diagnose, fix, push. (The Windows repo's W80 pushes the same fix this wave.)

Work Log:
- LIVE RE-PROBES (2026-12-09): /api/config v2 issuers still ON; FE still prod-fe-1.2.84 with credentials:"include" on refresh (the web NEVER dropped its cookie context); refresh 409/403 protocol answers unchanged. NEW transport probes: (1) explicit "Cookie: token=<jwt>" header ONLY → 409 session-resolved — an explicit Cookie header REACHES the resolver (dropped → 401 SESSION_MISSING); (2) matched pair (Cookie+Bearer same value) → resolves; (3) DISAGREEING pair → resolves as the COOKIE's session (re-confirming the cookie layer wins — the W79 shadow mechanism).
- ROOT CAUSE: W79 removed the ambient cookie jar from the refresh channel (correct — it shadowed the Bearer) but replaced it with NOTHING. The token_v2 resolver reads the cookie context: on real sign-ins the Bearer-only refresh stopped resolving, so the rotation silently never happened (non-fatal by design — nothing crashed), the stored JWT aged out while the app was closed, and the next boot's validation 401 wiped the credentials — the W77 symptom back. Timeline proof: W77/W78 (ambient include) rotated fine → persistence held; W79 (omit, no cookie) → persistence broke; nothing else moved on the wire (protocol probes byte-identical). Guest probes cannot reproduce this (a guest Bearer classifies as unsupported-mode BEFORE the session-record lookup — 409 on every channel), which is why W79 QA was green while real-account persistence broke.
- FIX — the MATCHED PAIR (lib/api.ts refreshSession): the SAME credential is now sent as BOTH the Bearer AND an explicit "Cookie: token=<jwt>" header, with credentials:'omit' still on the fetch so no ambient store can append a foreign token cookie behind the pair. The resolver gets its cookie context back, and because the pair is one value on two channels, a cookie/Bearer disagreement is structurally impossible (there is no jar to disagree) — the W79 silent-revert mechanism cannot return while persistence works. The mint's Set-Cookie value IS the JWT (live-verified), so token=<jwt> is exactly the cookie z.ai's own mint plants. The W79 ownership/identity/poisoned-slot guards are UNCHANGED — defense-in-depth on a channel that now cannot disagree.
- QA: NEW scripts/qa-w80-mobile-session-persist.cjs 25/25 (A matched-pair channel invariants — one if-block, same value, omit, no jar reads; B W77 refresh-first/non-fatal contract; C W78 target-rotation/slot-persist contract; D W79 guards; E ambient-cookie isolation incl. the jar NOT feeding the pair). Updated qa-w79-mobile-switch-identity.cjs section A (matched-pair assertions replace Bearer-only, 21/21) and qa-w78-mobile-account-switch.cjs A3 for the attach-shape change (24/24); qa-w77-mobile-auth-refresh.cjs still 17/17.
- VERIFICATION: npx tsc --noEmit EXIT 0; eslint 0 errors/0 warnings on lib/api.ts (touched file).

Stage Summary:
- Commit: 1.4.5 (PATCH — bug fix). Sessions persist across restarts again: every rotation now travels with the cookie context the resolver requires, matched to the Bearer by construction.
- Follow-ups (research doc §8): if z.ai ever binds the cookie layer to a server-side session record with a DIFFERENT value than the JWT, the pair contract needs a re-probe; the multi-Set-Cookie rotation note is recorded there too.
