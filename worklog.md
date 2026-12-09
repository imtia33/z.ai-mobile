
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
