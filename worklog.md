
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
