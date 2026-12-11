# W86 — Web Auth Lifecycle Spec (from prod-fe-1.2.85 bundle)

Authoritative reconstruction of the production web authentication lifecycle,
extracted from the actual bundle (`assets/index-DfXFZJj0.js` + the unminified
inline prefetch script in `index.html`). Minified names are given with their
decoded semantics. This is the parity reference for the Windows port.

## 1. Session-mode selection (`/api/config`)

```
o$(cfg): cfg.web_session.cookie_v2_issue_enabled === true
         && cfg.web_session.supported_modes.includes("cookie_v2")
l$(cfg): cfg.web_session.token_v2_issue_enabled === true
         && cfg.web_session.supported_modes.includes("token_v2")
c$(cfg): l$(cfg) ? "token_v2" : o$(cfg) ? "cookie_v2" : "legacy"
```

Mode precedence: **token_v2 > cookie_v2 > legacy**, decided per /api/config
response, not hardcoded.

Request mode for a given session:
```
a1(mode?) = mode ?? (Ji() ? "cookie_v2" : "legacy")
Ji()      = d$() === "cookie_v2"
d$()      = in-memory gm ? "cookie_v2"
            : localStorage.web_session_mode === "cookie_v2" ? "cookie_v2" : "legacy"
qi()      = localStorage.web_session_mode === "token_v2"   // active token_v2?
mv()      = sessionStorage.web_session_pending_mode ∈ {"cookie_v2","token_v2"} || null
bm(url, mode) = mode === "legacy" ? url
              : `${url}${url.includes("?") ? "&" : "?"}session_mode=${mode}`
```

## 2. Persistent storage contract

| Key | Where | Written | Cleared |
|---|---|---|---|
| `token` | localStorage | `SS()` (any mode except during `_S()` cookie-v2 activation) | `vm()`, `ES()`, `_S()` (cookie_v2 activation) |
| `web_session_mode` | localStorage | `SS()` → `"token_v2"`; `_S()` → `"cookie_v2"` | `vm()` (only if marker says token_v2), `ES()`, `Ig()`-driven `ES()` |
| `web_session_upgrade_declined` | localStorage | boot refresh 409 (timestamp) | `SS()` on successful token_v2 login |
| `web_session_pending_mode` | sessionStorage | OAuth sign-in start | `_S()` / `r1()` |
| `oauth_provider` | sessionStorage | OAuth sign-in start | callback consumption |

```
SS(token, expiresIn): localStorage.token = token
                      localStorage.web_session_mode = "token_v2"
                      localStorage.removeItem("web_session_upgrade_declined")
                      in-memory listeners P3 receive {token, expiresIn, receivedAt: Date.now()}
vm(): remove token; remove web_session_mode ONLY if it currently equals "token_v2"
ES(): r1() then remove token — full sign-out clear
gm:  in-memory "cookie_v2 active this page load" latch
```

Invariants:
- A token is never stored without its mode marker, and never cleared while
  its marker claims another mode ("Do not clear the mode marker while
  preserving a token, or vice versa" — enforced by vm()'s conditional).
- `SS()` also **publishes to in-process listeners** (the W$ timer subscribes
  via `u$`), so expiry state tracks the LATEST token, not just storage.

## 3. Sign-in (`Hne` — email/password)

```
mode = a1()                    // from config + markers
if mode === "token_v2":
    POST /api/v1/auths/signin?session_mode=token_v2
    headers: {"Content-Type": "application/json", "X-WebUI-CSRF": "1"}
    credentials: "include"
    body: {email, password, captcha_verify_param}
    → w4(resp):
        data = resp.data
        require data.user && typeof data.token === "string" && data.token
          else throw {code: "SESSION_PROTOCOL_INVALID"}
        SS(data.token, CS(data))            // persist + mode marker + notify listeners
        return {...data, user: {...data.user, token: data.token, expires_at: data.expires_at}}
if mode === "cookie_v2": CSRF header on POST, credentials per Jl(), no Bearer
if legacy: plain JSON POST, credentials include
```

OAuth callback (AuthPage chunk): token_v2 provider flow exchanges the callback
via `Ae()`; the resulting token lands via `localStorage.token = n` + Re()
validation (`"legacy"` session resolve), and pending mode markers are
consumed. cookie_v2 callback keeps provider until session confirmed.

## 4. Session resolution (`MG(token?, mode?)`)

```
mode = a1(modeArg)
if cookie_v2: GET /api/v1/auths/?session_mode=cookie_v2, CSRF on GET, no Bearer, credentials per Jl()
else:         GET /api/v1/auths/?session_mode=token_v2 (or plain when a1()==legacy)
              Authorization: Bearer <token || localStorage.token>
              credentials: "include"
if !ok: cookie_v2 → T6(res) (Retry-After aware); then throw resp json
Ym(mode, data): if mode==="cookie_v2" && data.session_mode !== "cookie_v2"
                  throw {code:"SESSION_PROTOCOL_INVALID"}
cookie_v2 only: _S(data) — marker, remove token, gm latch
```

The response's identity is consumed by the caller (boot compares against
expectations; account flows fence by user id).

## 5. Refresh (`B$` core, `bv` locked entry)

```
bv(currentToken):
  if on /auth or /auth/oauth/authorize with a pending flow → unavailable
  if Jd (in-flight promise) → return it (single-flight)
  Jd = navigator.locks.request("web-session-refresh", () => B$(...))
       (falls back to direct call if locks unavailable)
  cleared in .finally

B$(presentedToken, cancelled()):
  if cancelled() → "unavailable"
  stored = wm()
  if stored && stored !== presentedToken && qi()  → "refreshed" {token: stored}
      // someone else already rotated; adopt their result
  POST /api/v1/auths/refresh
    headers: {"Content-Type": "application/json", "X-WebUI-CSRF": "1",
              Authorization: Bearer <stored>}    (only if stored)
    credentials: "include", body: "{}"
  network error → "unavailable"                 // NEVER clears credentials
  403 + cf(body) (USER_BLOCKED) → h0(body), "blocked" {response}
  !ok && !U$(status) && qi() → vm(), "expired"
      // definitive failure (<500, ≠429) on an ACTIVE token_v2 session
  !ok → "unavailable"                            // 5xx/429: keep credential
  data.token missing → "unavailable"
  SS(token, CS(data)) → "refreshed" {token, expiresIn}
```

`U$(status) = status >= 500 || status === 429` (retryable HTTP).
`cf(e)` = USER_BLOCKED code check (account banned ≠ credential dead).

## 6. Timer (`W$`) — expiry-driven scheduling

```
constants: Ug = 120_000 (refresh 2 min before expiry)
           B8 = 30_000  (minimum / fallback interval)
           K$ = 30_000  (retry floor after "unavailable")
           Q$ = 2**31-1 (timer cap)

state: t = {token, expiresIn, receivedAt} | null
arm(t): if expiresIn == null → NO TIMER (legacy/unknown never rotates blindly)
        fireAt = receivedAt + expiresIn*1000
        schedule max(fireAt - Ug - now, B8) capped at Q$
tick(): if in-flight (s) skip; if stored == t.token && now < fireAt-Ug → reschedule
        result = bv(stored)
        "refreshed" && expiresIn === null → re-arm at B8 (learn TTL later)
        "refreshed"                       → arm({token, expiresIn, receivedAt: now})
        "unavailable": if fireAt-known && remaining > 0 → retry min(K$, remaining)
                       else no timer (wait for online/visibility)
        "expired"     → Il() callback (app routes to sign-in; does NOT guest-mint)
visibilitychange(visible) → tick()      // check-if-due, not blind refresh
online                   → tick()
```

`W$(initial)` is armed at boot from `window.TOKEN_SESSION_EXPIRY`
({token, expiresIn, receivedAt} written by the inline prefetch after its
refresh), i.e. the timer starts from the SERVER-provided TTL, not a guess.

## 7. 401 recovery (fetch interception `Y$`)

```
Y$(fetchImpl, input, init):
  headers = new Headers(init.headers); stored = Z$(headers)   // current Bearer
  if !stored || G$(input) → null (skip: no credential, or auth-endpoint URL)
  G$(url) = /\/api\/v1\/auths\/(refresh|signin|signout|signup|phone\/|password\/|two-factor\/|wechat\/|email\/)/
  res = bv(stored)
  "blocked"   → return response.clone()   // surface the 403 body
  "expired"  → Il() (sign-out path), return null
  "unavailable" → throw TypeError (fail the request; do NOT retry with stale cred)
  q$(input, init)? (GET/HEAD or string/FormData/URLSearchParams body) →
        set new Bearer, retry ONCE
  else null (non-replayable request; caller sees original failure)
```

## 8. Boot sequence (RootLayout + inline prefetch)

Inline prefetch (index.html, runs before the module bundle):
```
tokenV2 = localStorage.web_session_mode === "token_v2"
refreshFirst = !cookieV2 && (pendingTokenV2OAuth || (tokenV2 && token))
if refreshFirst: refresh() FIRST, then config, session, models, settings
   — "a token_v2 session is refreshed at EVERY startup; freshness is
      decided by the server, which returns the same token if still fresh"
else (legacy/guest): config first; if config.web_session.token_v2_issue_enabled
   && !declined(within 24h) → attempt upgrade refresh (409 → mark declined)

refresh() response handling (inline):
  403 USER_BLOCKED  → throw (blocked page; credentials KEPT)
  tokenV2 && !ok && <500 && ≠429 → localStorage.removeItem('token'), remove marker
       // definitive death for an active token_v2 session
  409 → set web_session_upgrade_declined = now; keep token
  5xx/429/network    → keep credentials, continue with existing token
  ok && data.token   → localStorage.token = data.token; marker = token_v2;
                       window.TOKEN_SESSION_EXPIRY = {token, expiresIn, receivedAt}
```

RootLayout (bundle):
```
window.TOKEN_SESSION_READY (the refresh promise) → then W$(TOKEN_SESSION_EXPIRY)
config → on cf() (blocked) → block page
session,settings = Promise.allSettled(GLOBAL_FETCHES.session, ...settings)
session fulfilled:
  cookie_v2 expected but session_mode !== cookie_v2 → SESSION_PROTOCOL_INVALID → /auth
  else: B=_S(P); if(B||r1(), !B && P.token && (localStorage.token = P.token), Zt.set(P))
        // W84: persist resolved token for non-cookie_v2 BEFORE publish
session rejected:
  cf()   → block page
  z3()   → Ig(err) (sign-out clear) → /auth        // definitive + mode conflicts
  I8()   → retry x deferred (backoff Xq=[2s,6s,18s])  // 429/503/network
  else   → error toast w/ manual reload
no session expectations (fresh visitor) → Zt.set({role:"guest", id:""})
```

## 9. Sign-out

```
token_v2:  POST /auths/signout (CSRF+Bearer), then t && vm()   // keep mode-consistent clear
cookie_v2: POST /auths/signout (CSRF, no Bearer), t && m$()    // ES + signed-out event
legacy:    GET /auths/signout, then t && Ig-style clear
Ig(e): if Ji()||pending cookie_v2: ES(); if mode-conflict class (y$): gv("signed-out")
```

## 10. Failure classification (exact sets)

```
AS (definitive — session dead):  SESSION_MISSING, SESSION_INVALID,
                                 SESSION_REVOKED, SESSION_EXPIRED,
                                 SESSION_PROTOCOL_UNSUPPORTED
p$ (mode/protocol conflicts):    SESSION_MODE_CONFLICT, AUTH_CREDENTIAL_CONFLICT,
                                 SESSION_MODE_UNSUPPORTED, SESSION_PROTOCOL_INVALID
y$(e) = code ∈ AS            → sign-out clear
z3(e) = code ∈ AS ∪ p$       → no-retry, route to /auth (but NOT credential-clear unless cookie_v2)
I8(e) = z3(e) ? false
     : retryable flag (detail.retryable|retriable) if boolean
     : status 429|503 → true
     : status==null && code==null → true (network)
b$(err, attempt) = retry delay = Number(detail.retry_after_seconds|retry_after|Retry-After) ?? [2s,6s,18s][attempt]
cf(e) = USER_BLOCKED (403)   → blocked page, credentials preserved
```

## 11. Cross-tab concurrency

- In-process single-flight: `Jd` shared promise.
- Cross-tab: `navigator.locks.request("web-session-refresh", H$, fn)`.
- Adoption: `B$` starts by comparing stored vs presented token — if storage
  already holds a NEWER token, returns it immediately without a network call.
- Every async gap re-checks `cancelled()` (route/pending-flow changed).

## 12. What this means for Windows (parity requirements)

1. Mode marker must persist beside the token (`auth_method` exists but is
   guest/email-oriented; a `web_session_mode`-equivalent per-credential
   record is required for correct request decoration and death handling).
2. Boot must refresh FIRST for token_v2 credentials (server decides
   freshness), then resolve session — Windows currently refreshes only when
   its own JWT decode says it's stale.
3. Failure classes must be exact: definitive (clear + re-auth), conflict
   (surface, no identity games), transient (keep credential, retry backoff
   2s/6s/18s or Retry-After), blocked (keep credential, block page).
4. Timer: arm from server `expires_in` (receivedAt+expiresIn−120s, floor
   30s); never schedule for unknown TTL; visibility/online = check-if-due.
5. 401 interception: single-flight locked refresh, adopt-newer-token,
   retry-once only replayable requests, auth endpoints excluded.
6. Refresh never runs concurrently from multiple contexts; a newer stored
   token always wins over a stale in-flight response.
