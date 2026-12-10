## 10. Follow-up (W82) — the missing LONG-TERM persistence: the cold-revival chain, analyzed API by API

**The user's report:** *"it's been 12 hours, the PC was off… the session expired
long ago… there is a missing functionality of the actual long-term
persistence… analyze every API."* The W81 table (keepalive timer,
visibility/online triggers, 401 interceptor, boot refresh-first) is the
RUNTIME chain — it keeps a session alive while SOMETHING is alive to
refresh it. It does nothing for the 12h-cold case: nobody was running to
rotate anything, and boot must resurrect the session from whatever
credential survived on disk. This section is that analysis — every auth
API the bundle uses, each one's cold-credential behavior (live-probed),
and the two app bugs the analysis exposed.

### 10.1 The web's credential model, restated for the cold case

The 1.2.84 bundle + SSR boot script define THREE session modes
(`Ul='web_session_mode'`, `Jr='cookie_v2'`, `Ql='token_v2'`), resolved
per-request by config flags (`oV`/`lV` → `cV`):

- **token_v2** (what a real web sign-in issues now): a SHORT-LIVED (~1 h)
  rotating access JWT. The LONG-TERM credential is the server-side
  session record, not the JWT: every boot, the SSR script calls
  POST `/auths/refresh` FIRST (Bearer = stored JWT, cookies included,
  `X-WebUI-CSRF`) and the server hands back a fresh access (or the SAME
  token when still fresh). The chain survives arbitrary downtime as
  long as the ROTATION CHAIN is unbroken — each mint supersedes the
  previous generation and the client must PERSIST every mint.
- **cookie_v2**: the `token` cookie (session cookie, no Max-Age —
  browser-lifetime) is the sole credential; `_S` (restore) literally
  REMOVES the localStorage token. Cold revival = the cookie store
  surviving; the apps' WebView cookie stores are partitionable and
  unreliable, so the apps ride token_v2.
- **legacy** (guest): a self-contained JWT minted by GET `/auths/`
  itself (no `exp` claim, `expires_at: null`). Nothing rotates: refresh
  answers 409.

### 10.2 EVERY auth API, its cold-credential behavior (live-probed 2026-12-10)

The probes used the ~24h-old W80-era guest JWTs as cold specimens, plus
garbage/dead variants. Key results (`chat.z.ai`, all with the web's
exact headers incl. `X-WebUI-CSRF` + `Origin` where POSTed):

| # | API | Call | Cold/dead credential behavior (live) |
|---|-----|------|---------------------------------------|
| 1 | `GET /api/v1/auths/` | session resolve / guest mint | **Never 401s.** Dead/stale/garbage Bearer, dead Cookie, or bare — ALL answer **200 with a FRESH GUEST MINT** (new guest id + new JWT; Set-Cookie `token` + WAF `acw_tc`/`cdn_sec_tc`, Max-Age 3600/1800). This is the gateway's silent **downgrade-to-guest**. |
| 2 | `POST /api/v1/auths/refresh` | rotate a token_v2 access | Fresh guest token → **409 `SESSION_MODE_UNSUPPORTED`** (session resolves; nothing to rotate). **24h-old guest token → 409 `LEGACY_TOKEN_INVALID`** (different code — the server-side generation was GC'd). Cookie-only with a dead token → same 409. Matched pair (Cookie=Bearer, `credentials:'omit'`) resolves the session; the resolver reads the **cookie layer first**. |
| 3 | `GET /api/config` | boot flags | Public; carries `web_session.{supported_modes, cookie_v2_issue_enabled, token_v2_issue_enabled}` — the mode matrix the boot script branches on. |
| 4 | `GET /api/v1/auths/?session_mode=cookie_v2` | cookie_v2 resolve | The `bm()` URL decoration; the app never uses it (token_v2 path). |
| 5 | `POST /auths/signin` / `signup` / `phone/*` | real sign-in | Not cold-relevant (user-driven); the apps mint via the auth WebView and capture the JWT. |
| 6 | `POST /auths/signout` | destroy session | Explicit `X-WebUI-CSRF:1` (+ `qm()` headers under token_v2). |
| 7 | `*` (any Bearer'd data call, e.g. `/api/v1/chats/`) | app data | A dead access 401s — the web's `YV` interceptor rotates once and retries (W81 port), and at boot the refresh-first ordering prevents the state entirely. |
| 8 | SSR boot prefetch (`config/session/models/settings`) | cold boot | token_v2 → **refresh FIRST**, then everything else with the fresh Bearer; a 409 upgrade-decline (guest token) arms a 24 h `web_session_upgrade_declined` backoff; 5xx/429 keep the credential; non-retryable clears it. |

**Conclusion of the API analysis:** the platform's cold-revival design is
(a) refresh-first with the stored generation for token_v2, (b) an
idempotent refresh (still-fresh → same token), (c) a silent
downgrade-to-guest on any dead resolve so the client is never locked
out, and (d) the server's `expires_in` as the only TTL authority. The
apps had (a) since W77. The cold-case failures were app-side:

### 10.3 Bug 1 (fatal, W81): the era-guard inversion broke the rotation CHAIN

The W81 keepalive delegate captured `eraAtMount = eraRef.current` ONCE at
provider mount and rejected every rotation when `eraRef.current !== eraAtMount`.
But EVERY identity transition bumps the era — `signInWithToken`,
`switchAccount`, `signOut`. So the sequence on a real device was:

1. app boots, keepalive registered with era 0;
2. user signs in (era → 1): the keepalive now discards **every** rotation;
3. each discarded mint **superseded the stored generation server-side**;
4. the next refresh presents a superseded credential → rejected → dead
   chain. Nothing on the device could ever mint a live access again;
5. hours later (PC off), the cold boot's refresh-first founds a doomed
   chain and the "expired" session falls to the wall.

The chain was broken **at the first discarded rotation**, not by the 12
hours — the 12h cold start merely revealed it. **Fix:** the guard is now
credential identity, not epoch counting — `onRotated(token, expiresIn,
presentedToken)` receives the credential the rotation was INITIATED with
and compares it to the CURRENT stored credential (a mismatch = a
transition superseded the rotation mid-flight = discard; a match = live,
regardless of era bumps). Sign-out clears storage → automatic mismatch →
automatic discard. The keepalive's `clearSession()` also resets the
one-shot expired latch now (it previously leaked across sign-in, leaving
the NEXT session without mid-run protection).

### 10.4 Bug 2: the guest-downgrade HALF-STATE made the app unusable

Because of the API-1 downgrade, a cold boot with a dead real-user
credential never 401s — `getSession()` answers 200 with a fresh guest
mint. The W81 boot applied the mint to CONTEXT while storage KEPT the
dead real-user token and `auth_method='email'`: every subsequent request
presented the dead credential, 401'd, and the app became unusable (the
exact "I cannot even use the app" report) while the UI still showed the
real account. **Fix (W82 "downgrade absorption")** in boot AND refresh:

- detect: `role === 'guest'` mint + a non-guest stored method + a real
  stored user id;
- absorb: store the mint as the ACTIVE credential (requests go live),
  stale-mark the real account's registry row (Accounts pane offers
  "Re-login required"), clear the jar + captcha cache (the dead
  account's cookies must not ride the guest mint), land IN the app with
  a session notice ("Your sign-in expired — you are using a guest
  session…"), never a hard wall;
- skip `captureAccount`/`rotateRegisteredAccounts` for the mint (it is
  not the real account's credential);
- `switchAccount` treats a guest-mint answer as DEFINITIVE evidence the
  dormant target died and stale-marks the row (it previously left a
  perpetually-fresh row that fails on every retry).

### 10.5 Bug 3: `LEGACY_TOKEN_INVALID` misclassification

The 24h-old cold specimen answered refresh **409 `LEGACY_TOKEN_INVALID`**
— not `SESSION_MODE_UNSUPPORTED` (which only a still-live legacy/guest
generation answers). The W81 keepalive's mode-regex missed it, so a
cold-booted app's first keepalive check fell into the unavailable-branch
and retried every 30 s forever against a credential that could never
rotate. **Fix:** the code joined the mode-class (disarm). Relatedly, the
W78 dormant-slot sweep now stale-marks a slot whose rotation is
**definitively rejected** (401/403) — previously a dead dormant row
stayed "fresh" forever.

### 10.6 Bug 4: the ambient cookie shadow on EVERY auth'd request

W80 fixed the matched-pair channel **on refresh only**; `getSession()`
and every other `request()` auth'd call still rode the ambient
native/WebView (Electron partition) cookie store — where a 12h-dead
`token` cookie (the last auth-WebView visit's) shadows the Bearer
because the gateway reads the cookie layer FIRST. **Fix:** one shared
channel — `getMatchedPairCookieHeader(activeToken)` (jar's WAF cookies +
`token` FORCED to the active credential) on every auth'd request and on
refresh, with `credentials:'omit'` everywhere (the W79/W80 shadowing
lesson applied to the whole request surface).

### 10.7 The cold-start sequence as of W82 (the full chain)

```
cold start (12h+)
├─ boot reads stored token/method
├─ refresh-first (POST /auths/refresh, matched pair, omit)
│   ├─ 200 → persist rotated access; keepalive.note(expires_in)
│   ├─ 409 SESSION_MODE_UNSUPPORTED → live legacy/guest; fall through
│   ├─ 409 LEGACY_TOKEN_INVALID → dead legacy generation; fall through
│   └─ 401/403/transport → non-fatal; fall through
├─ getSession() (matched pair, omit)
│   ├─ real session → apply; keepalive.poke
│   ├─ GUEST MINT + stored real user → DOWNGRADE ABSORPTION
│   │     (store mint, stale-mark account, jar/captcha hygiene,
│   │      land usable with session notice)
│   ├─ 401/403 → definitive: clear, stale-mark, login wall (last resort)
│   └─ transient → keep credential, sessionError, retry next boot
└─ runtime: keepalive timer (expiry−120s) + foreground/online pokes +
   401-recover-once — all rotation persists survive identity transitions
```

**Verification, honestly:** the guest/legacy half of the matrix is
live-probed end-to-end (the cold specimens above). The token_v2 rotation
chain itself cannot be exercised without a real signed-in account; its
semantics are byte-derived from the live bundle + SSR script (idempotent
mint, supersession, `expires_in` authority) and the era-guard regression
is proven by construction (the failing W81 check was removed with the
guard). The 12h-cold scenario is exactly reproducible with the guest
specimens: dead stored credential → refresh 409 → downgrade absorption →
usable app.
