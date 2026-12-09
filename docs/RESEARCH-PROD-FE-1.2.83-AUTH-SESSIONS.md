# RESEARCH: chat.z.ai prod-fe-1.2.83 — the web-session v2 rollout (token_v2 rotating tokens, /auths/refresh) and why app sessions stopped persisting

Date: 2026-12-09 · Source: live bundle dump of https://chat.z.ai (FE version
`prod-fe-1.2.83`, entry `assets/index-CNh7zsV4.js`, 147 JS chunks captured under
`zai-web-dump/` in the session sandbox — kept out of the repo; this doc is the durable
artifact) + live endpoint probes (guest JWT). The Windows port's companion doc:
`Z.ai.Windows/docs/RESEARCH-PROD-FE-1.2.83-AUTH-SESSIONS.md` (same wave, W77 there).

## 0. TL;DR — what changed and what it broke

**z.ai flipped the web-session v2 issuers ON.** Live `GET /api/config` now returns:

```jsonc
"web_session": {
  "supported_modes": ["legacy", "cookie_v2", "token_v2"],
  "cookie_v2_issue_enabled": true,
  "token_v2_issue_enabled": true     // both were disabled at the 1.2.38 research (2026-11-26)
}
```

The web sign-in page resolves its mode from this config (`c$(config)`: token_v2 wins when
`token_v2_issue_enabled`), so **every sign-in on chat.z.ai now issues a `token_v2`
session: a short-lived ROTATING JWT** (the web client refreshes it ~2 min before expiry,
on tab-visible, on network-online; each refresh mints a NEW token).

**This app captures that localStorage `token` from the auth bottom-sheet and stores it as
a permanent credential — but never refreshed it.** Once the v2 JWT's short TTL passes
while the app is closed, the next boot's `GET /api/v1/auths/` returns 401
(SESSION_EXPIRED family) → boot's dead-token branch clears the stored credentials →
"sessions are not persisting / all gets deleted when I close the app." Guests and
legacy-issued tokens are unaffected (guest JWTs carry no `exp`; live-verified), which is
why only real accounts signed in after the rollout were hit.

**Fix shipped this wave (W77 mobile):** best-effort `POST /api/v1/auths/refresh` (RN
fetch with the web's exact `X-WebUI-CSRF` + `Origin: https://chat.z.ai` headers — RN
fetch allows the custom Origin header that browsers forbid) at boot / explicit refresh /
account-switch, BEFORE session validation, storing the rotated token. Refresh failure is
never fatal — the existing getSession validation stays the sole life/death authority.

## 1. The new auth client in the 1.2.83 bundle (decoded minified names)

| Minified | Meaning |
| --- | --- |
| `Ul` = `"web_session_mode"` | localStorage key holding the active session mode |
| `Ql` / `Jr` = `"token_v2"` / `"cookie_v2"` | the two v2 session modes |
| `qi()` / `Ji()` | is token_v2 / is cookie_v2 (from localStorage) |
| `c$(config)` | `l$(config) ? "token_v2" : o$(config) ? "cookie_v2" : "legacy"` — `l$`/`o$` read `config.web_session.{token_v2,cookie_v2}_issue_enabled` + `supported_modes` |
| `bm(url, mode)` | appends `?session_mode=<mode>` unless legacy |
| `SS(token, expiresIn)` | v2 token store: `localStorage.token = JWT`, `web_session_mode = "token_v2"` |
| `w4(body)` | token_v2 response unwrap: `{data: {user, token, expires_at, expires_in?}}` |

Key endpoint behavior changes (all on `/api/v1`):

- **signin**: mode from the caller — the AuthPage passes `c$(config)` ⇒ live web sign-ins
  are `POST /auths/signin?session_mode=token_v2`, response WRAPPED in `data` with
  `expires_in`.
- **GET /auths/**: mode-aware URL; response stays the FLAT legacy SessionUser shape
  (live-verified; token rotates per call, old tokens stay valid for guests).
- **`POST /auths/refresh` (NEW)**: headers `{"Content-Type","X-WebUI-CSRF":"1"}` +
  `Authorization: Bearer <current>`, `credentials:"include"`, body `{}` → 200
  `{data: {token, expires_in}}`; 5xx/429 retryable; non-ok in token_v2 mode = session
  death (the web removes the token).
- **signout**: v2 modes use POST + CSRF header; legacy GET kept (live-verified 200).
- The web's keepalive (`W$`): refresh timer at `expiry − 120 s` (floors 30 s), forced on
  `visibilitychange → visible` and `window online`, plus a fetch interceptor refreshing
  stale Bearer headers mid-flight. **The platform's own client treats these tokens as
  continuously rotated, short-lived credentials.**

## 2. Live probes (2026-12-09)

1. `GET /api/config` → `web_session` as above — both v2 issuers ON (the W72-era
   "watch-and-ready" event fired).
2. Guest mint: `GET /auths/` → flat SessionUser, `expires_at: null`, JWT has **no `exp`**
   + `Set-Cookie: token=<JWT>; HttpOnly; SameSite=lax` — guests unaffected.
3. Legacy Bearer validation (no `session_mode` param) → 200 both with and without the
   param; token rotates per call but old guest tokens stay valid.
4. `POST /auths/refresh` + legacy guest Bearer + `X-WebUI-CSRF: 1` +
   `Origin: https://chat.z.ai` → **409 `SESSION_MODE_UNSUPPORTED`** — refresh is only
   for v2-issued sessions; the endpoint DID resolve the session from the Bearer alone
   (it classified the mode), so Bearer-only refresh is the expected success path for a
   token_v2 session.
5. `POST /auths/refresh` with `Origin: http://localhost:3000` → **403
   `CSRF_ORIGIN_REJECTED`** — the Origin the server sees must be chat.z.ai. RN fetch can
   set it (no forbidden-header rules); Chromium renderers cannot (the Windows port routes
   its refresh through the Electron main process for exactly this reason).

## 3. Root cause of the reported bug

AuthBottomSheet captures `localStorage('token')` after the user signs in on the real
chat.z.ai/auth page → that token is now a token_v2 rotating JWT → stored once in
SecureStore, never refreshed → expires while the app is closed → boot validation 401 →
the 12-G9 dead-token branch clears credentials + jar + captcha cache, account marked
stale → signed out on every restart.

## 4. The fix (W77 mobile) — refresh-first, validation-stays-authoritative

- `lib/api.ts` — `api.refreshSession()`: `POST /api/v1/auths/refresh` with
  `{Content-Type, X-WebUI-CSRF: '1', Origin: CHAT_BASE, Referer}` + Bearer stored token
  (10 s timeout, AbortController parity with request()); parses `{data: {token,
  expires_in}}`; throws with `status` attached on ANY failure.
- `lib/session.tsx` — boot() / refresh() / switchAccount() attempt the refresh FIRST
  (best-effort): a returned token is stored before validation; every failure (409 =
  legacy/guest token, 401/403, transport, timeout) is non-fatal — the UNCHANGED
  getSession() validation decides life/death exactly as before. Guest boot sessions
  are untouched (refresh answers 409 for them → straight to the legacy path).

## 5. Known limits / follow-ups

- If the server ever requires the cookie context for token_v2 refresh, the mobile
  fallback is the WebView CookieManager channel (react-native-webview exports
  CookieManager; the z.ai `token` cookie is HttpOnly but native cookie stores expose it)
  — next step if Bearer-only refresh ever 401s.
- Full web-parity keepalive (expiry-120 s timer + mid-request refresh interceptor) not
  ported; boot/refresh/switch-time refresh covers the persistence bug.
- `expires_in` is observed (logged) but not yet persisted for scheduling.
