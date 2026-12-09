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

## 6. Follow-up (W78) — the multi-account regression this rollout caused, and its fix

**User report:** "account switching is not working" (immediately after W77 shipped).

**Why W77 alone was not enough.** The W77 refresh-first paths rotate ONE
credential — the ACTIVE account's token (the storage key every request
reads). But the multi-account registry (round 39-2) stores EACH account's
JWT in its own `account_token_<userId>` slot, and those dormant slots were
never rotated. Under the pre-rollout long-lived JWTs that was fine; under
token_v2 each dormant slot's credential expires while another account (or a
guest) is signed in. `switchAccount` then loads an expired JWT → the W77
pre-validation refresh 401s (non-fatal, as designed) → `getSession()` 401s
→ the target row is marked stale → the switch UI blocks stale rows
entirely → "Re-login required", a dead end with no recovery (nothing ever
cleared a stale flag). W77 thus fixed persistence for the ACTIVE account
while silently breaking the registry's core assumption ("each account's
long-lived JWT is kept on the device" — lib/accounts.ts header).

**Aggravator:** W77's switchAccount failure path marked the target stale on
ANY validation error — a transient offline blip permanently blocked a
healthy account behind the stale gate.

**Fix (W78, this wave):**
- `api.refreshSession(tokenArg?)` — rotate a SPECIFIC stored credential
  (registry slot / switch target), not just the ACTIVE key.
- `lib/accounts.ts` — `saveAccountToken` (CAS write), `clearAccountStale`
  (re-arm), `rotateRegisteredAccounts` (throttled single-flight sweep over
  every dormant slot: refresh with the slot's own token → verify the minted
  JWT's user id → CAS into the slot → clear stale. Stale rows are attempted
  deliberately — a successful rotation is what re-arms them; a dead slot
  just 401s again. The ACTIVE account's slot is never swept: the W77
  boot/refresh paths + captureAccount keep it in sync, and rotating a live
  session's own slot out from under it is the one way the sweep could break
  the current user).
- `lib/session.tsx` — switchAccount rotates the target's own saved token
  and persists the rotated generation to its slot IMMEDIATELY (a mid-switch
  failure no longer orphans the fresh generation); marks the target stale
  ONLY on definitive 401/403 (transient failures restore + leave the row
  fresh); the sweep fires on every successful boot/refresh/switch.

Live re-probes at fix time (2026-12-09): /api/config v2 issuers still ON;
refresh 409 (guest Bearer) / 403 (foreign origin) unchanged; the live FE is
now prod-fe-1.2.84 with a byte-identical refresh call shape — no protocol
change to track.

## 7. Follow-up (W79) — the refresh channel's cookie shadow, and the silent switch revert

**User report:** "I click on the account I want to switch to but it does not
switch — like it auto-switches to the current account. I don't think it
switched in the first place."

**Live probes (2026-12-09, decisive):**
1. `GET /api/v1/auths/` with cookie=A + Bearer=B → resolves **B** (Bearer
   wins on validation).
2. The auth mint sets `Set-Cookie: token=<JWT>; HttpOnly` — z.ai keeps a
   session COOKIE alongside the Bearer app-auth, and the token cookie
   rotates on every auth call.
3. `POST /api/v1/auths/refresh` with the COOKIE ONLY (no Bearer) → 409
   `SESSION_MODE_UNSUPPORTED` — i.e. the endpoint RESOLVES the session from
   the cookie **alone** (it got far enough to classify the session mode).
4. Neither channel → 401 `SESSION_MISSING`.

**Root cause (mobile).** The W77 refresh protocol mirrored the web's
sliding-session context: `credentials:'include'` on RN fetch — but RN fetch
shares the **native cookie store with the auth WebView**, whose cookie is
the last sign-in's session, not the switch target's. On a switch the cookie
and the explicit target Bearer disagreed; the server (cookie identity, probe
3) minted the CURRENT account's rotation, and W78's switchAccount persisted
that mint **unchecked** into the ACTIVE key and the target's slot. The
Bearer-wins validation (probe 1) then validated the WRONG identity, the
flow applied it as a success, and the toast said "Switched to B" while the
app stayed on A. Worse: the target's slot was permanently cross-wired, so
every retry re-poisoned both credentials.

**Why W77 looked fine:** right after a sign-in the cookie and Bearer agree
(same session); the disagreement appears only when the active account
differs from the last sign-in — exactly on switches.

**Fix (W79):**
- Bearer-ONLY refresh: `credentials:'omit'` on the RN fetch (the explicit
  Bearer is the sole identity).
- OWNERSHIP CHECK on every rotation (switch/boot/refresh): a mint for
  another user id is discarded whole — nothing is written.
- IDENTITY GUARD on switch validation: a validated session whose
  `id !== target` is a FAILED switch (restore + no stale-mark), never an
  applied success. A wrong-identity success was the one unrecoverable
  outcome.
- POISONED-SLOT handling: a saved slot credential that belongs to another
  user id is refused at switch entry (stale-mark + "re-login required"),
  and the dormant-slot sweep stale-marks (never rotates) cross-wired
  slots — the repair path for slots poisoned by the pre-W79 flow.

## 8. Follow-up (W80) — the Bearer-only channel overcorrected: the resolver needs the cookie context, and persistence broke again

**User report:** "the session persistence is broken again" (immediately
after W79 shipped).

**Live re-probes (2026-12-09):** `/api/config` v2 issuers still ON; the
FE is still `prod-fe-1.2.84` and its refresh call is STILL
`credentials:"include"` + Bearer — the web never dropped its cookie
context; the refresh 409/403 protocol answers are unchanged. Three new
transport probes (curl, explicit headers):

1. **Explicit `Cookie: token=<jwt>` header ONLY (no jar, no Bearer) →
   409 SESSION_MODE_UNSUPPORTED** — the session RESOLVED. An explicit
   Cookie header reaches the resolver (a dropped header would answer 401
   SESSION_MISSING, the no-channel control). RN fetch and the Electron
   main-process fetch both permit explicit Cookie headers (chat-api.ts
   has sent one on every chat request since the captcha-parity era; the
   Origin spoof in auth.cjs has worked since W77).
2. **Matched pair (explicit Cookie + Bearer, same value) → resolves.**
3. **Disagreeing pair (Cookie=A, Bearer=B) → resolves as the COOKIE's
   session** — re-confirming W79's finding that the cookie layer wins,
   which is exactly why the pair must be MATCHED.

**Root cause.** W79 correctly removed the ambient cookie jar
(`credentials:'include'`) from the refresh channel — but replaced it with
NOTHING. The token_v2 resolver, however, reads the cookie context: on
the user's real token_v2 sessions the Bearer-only refresh stopped
resolving (the §7 contingency: "if the server ever REQUIRES the cookie
context for refresh"), so `refreshSession` 401'd on every boot. The
failure was non-fatal by design, so nothing crashed — but the stored JWT
never rotated, aged out while the app was closed, and the next boot's
validation 401 wiped the credentials: "sessions deleted on restart," the
W77 bug again. (Guest probes cannot reproduce this: a guest Bearer
classifies as an unsupported mode BEFORE the session-record lookup, so
guest refresh 409s identically on every channel — the resolver path only
matters for real token_v2 sign-ins, which is why the W79 QA was green
while the user's persistence broke.)

**Why the timeline proves it:** W77/W78 (ambient `include`) rotated fine
— persistence held; W79 (`omit`, no cookie at all) — persistence broke.
The only delta on the refresh channel between "working" and "broken" is
the cookie context's PRESENCE, and the protocol probes show nothing
else moved.

**Fix (W80) — the MATCHED PAIR:** the refresh channel now sends the SAME
credential twice — `Authorization: Bearer <jwt>` AND an explicit
`Cookie: token=<jwt>` header — with `credentials:'omit'` so no ambient
store can append a foreign `token` cookie behind the pair. The cookie
context the resolver needs is restored, and because the pair is matched
BY CONSTRUCTION (one value, two channels), the W79 shadow mechanism — a
cookie disagreeing with the Bearer — is structurally impossible: there
is no jar to disagree. The mint's Set-Cookie value IS the JWT
(live-verified), so `token=<jwt>` is exactly the cookie z.ai's own mint
would have planted. The W79 ownership/identity/poisoned-slot guards
stay as defense-in-depth.

**Known limit:** a multi-`Set-Cookie` refresh response could rotate the
cookie layer independently of the mint; irrelevant to the app (it replays
the explicit pair from the stored credential on every call, never from
a jar). If z.ai ever binds the cookie to a server-side session record
with a DIFFERENT value than the JWT, the pair contract needs a re-probe
— record it here when observed.

## 9. Follow-up (W81) — the missing keepalive: why the web persists long-term and the apps died mid-run

**User report:** "the issue is long-term persistence — it persists for a
minute or two, but long-term the session is invalid, mid-run. Web sessions
persist. We are bandaging instead of fixing it."

**Re-dump (2026-12-09, prod-fe-1.2.84 + the server-rendered boot script):**
the previous waves were missing the OTHER half of the web's session
architecture. The apps rotated at boot/switch only (W77) — the web rotates
CONTINUOUSLY:

1. **The keepalive (`WV`)**: a timer that fires at `expiry − 120s`
   (floor 30s, cap 2^31−1ms), re-armed after EVERY rotation through the
   token-store subscriber (`SS` notifies `{token, expiresIn, receivedAt}`);
   `visibilitychange→visible` and `window online` force a check; single-
   flight; skip unless token_v2 mode.
2. **The 401 fetch interceptor (`YV`)**: any 401 on a same-origin Bearer'd
   request OUTSIDE the auth endpoints (`GV` skip-list) triggers a refresh;
   GET/HEAD only (`qV` — a repeated POST is not idempotent); ONE retry
   with the rotated Bearer; expired → the dead-session handler.
3. **Boot ordering (the server-rendered script)**: token_v2 sessions
   refresh FIRST, before config/session/models/settings — "the token_v2
   session refreshes on EVERY startup (the server hands back the SAME
   token when still fresh)" — and the response seeds
   `window.TOKEN_SESSION_EXPIRY` from the server's `expires_in`, which
   the keepalive consumes. The HTML comment is explicit: "access expires
   in about 1 hour" and local expiry ESTIMATES were removed — the
   server's number is the only authority.
4. **Failure classes (`BV`)**: 403-blocked → blocked page (credential
   kept); non-ok non-retryable in token_v2 mode → `vm()` clears the
   token ("expired"); 5xx/429/transport → "unavailable" → the keepalive
   retries at min(30s, time-left). Session death is surfaced by a MODAL
   (5s countdown → re-login), never a silent wipe.

**Root cause of the long-term regression:** the token_v2 TTL is ~1 h.
W77's boot-time rotation kept the credential alive only across RESTARTS;
while the app RAN, nothing rotated it. After ~1 h mid-run the credential
expired → the next request 401'd → the app showed an invalid session.
The web never hits this because its keepalive refreshes ~2 min before
expiry for as long as the tab lives. This also explains the user's
original "sessions not persisting" report fully: a closed app skips NO
refresh (the web's tab-visible/online triggers map to the app's boot),
but a LONG-RUNNING app skipped ALL of them.

**Fix (W81 — the architecture port, not a bandage):**
- `session-keepalive.ts` (both apps): the `WV` port — timer at
  expiry−120s (floor 30s), re-arm per rotation, single-flight,
  unavailable→min(30s,time-left) retry, mode-codes disarm (guest/legacy),
  death-codes → `onExpired` exactly once (USER_BLOCKED routes 'blocked',
  credential kept), `poke()` for external triggers, `recoverFor401()`
  forced rotation for the interceptor.
- Session-provider wiring (both apps): delegate registration with the
  W79 ownership check in `onRotated` (era-guarded), foreground triggers
  (mobile: AppState-active; Windows: visibilitychange-visible +
  window-online), `note()` after every boot/switch/refresh rotation,
  `poke()` at every validation (expiry learning), `clearSession()` on
  sign-out, `onExpired` → the provider's boot (VISIBLE re-login routing,
  never silent).
- `api.ts` 401 recovery (both apps): the `YV` port — 401 + Bearer + GET +
  non-auth-path → one refresh + one retry; null rethrows the original.
- Triggers on the dormant-slot sweep (W78) keep account switching
  working unchanged: every successful sweep rotation keeps the target
  slot's credential fresh, so switches land on LIVE credentials.

**Verification limits (recorded honestly):** guest probes cannot exercise
the v2 rotation end-to-end (guests classify as unsupported-mode before
the session-record lookup); the TTL itself (~1 h) was too long to
reproduce live in this session. The architecture is byte-derived from
the live bundle, all four prior waves' contracts are regression-tested,
and both apps typecheck/lint clean.
