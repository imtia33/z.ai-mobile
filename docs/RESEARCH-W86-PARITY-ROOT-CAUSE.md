# W86 — Root-Cause Report & Web-vs-Windows Auth Parity Matrix

Task framing: *"Windows must behave like the production web client (chat.z.ai,
prod-fe-1.2.85) for login, renewal, restoration, expiry and logout — including
after PC-off periods of 1–2h, overnight, or longer."*

Sources: the actual 1.2.85 bundle (index-DfXFZJj0.js + AuthPage chunk + the
UNMINIFIED inline boot script in index.html) vs the W84-era Windows sources
(api.ts / session.tsx / session-keepalive.ts / accounts.ts / electron/auth.cjs).

## The one-sentence root cause

The Windows port implements the web's *mechanisms* (rotate, persist, validate)
but not the web's *decision table*: it guesses what a refresh failure means
from HTTP status alone, has no concept of the session-mode the server actually
issued, and schedules/retains credentials by its own inference instead of the
server's word — so any failure that isn't a plain 401 falls into a default
branch, and the default branch either wipes a live credential or keeps a dead
one, depending on which wave last patched it.

## Parity matrix

W = web (bundle-verified), A = app (current). ✓ parity, ✗ gap, ◐ partial.

| # | Behavior | Web (1.2.85) | Windows (1.25.11) | Parity |
|---|---|---|---|---|
| 1 | Session-mode awareness | `web_session_mode` marker beside token; every request decorated by mode (`a1/bm`); mode selected from `/api/config` (`c$/l$/o$`) | `auth_method` is guest/email only; no protocol-mode concept; requests never carry `session_mode` | ✗ |
| 2 | Boot order for token_v2 | refresh FIRST (server decides freshness: "still-fresh → same token returned"), then config/session | refreshes only when a stored token exists, treats every refresh failure as non-fatal noise, then validates | ◐ |
| 3 | Refresh definitive-failure set | exact code sets: `AS` (5 codes) → clear+re-auth; `p$` (4 codes) → surface, no identity games; unknown → keep | `DEATH_CODES` regex ≈ AS+USER_BLOCKED, `MODE_CODES` ≈ p$+LEGACY_TOKEN_INVALID — close but applied only in the keepalive; boot/refresh paths classify by HTTP status only | ◐ |
| 4 | Transient failures | `I8`: 429/503/5xx/network → keep credential, backoff `b$` = Retry-After ?? [2s,6s,18s] | keeps credential (W82), but no Retry-After and no boot-time retry ladder | ◐ |
| 5 | Blocked accounts | `cf()` USER_BLOCKED → keep credentials, blocked page, never guest | `onExpired('blocked')` re-boots; boot may then absorb a guest mint while the user is blocked | ✗ |
| 6 | 409 upgrade-declined | marks `web_session_upgrade_declined` (24h), keeps token, stops upgrading | treats 409 as "legacy — non-fatal", re-tries the same doomed refresh every boot/30s | ✗ |
| 7 | Expiry authority | server `expires_in` only (`CS`); `receivedAt+expiresIn`; timer at −120s, floor 30s, cap 2³¹−1; NO timer for null TTL | same constants (W81 ✓), but `note()` drops state on null TTL and boot's validation path never learns a TTL when refresh was unavailable | ◐ |
| 8 | Timer triggers | visibilitychange→visible & online → check-if-due only (fresh-window shortcut) | identical (`poke` + fresh-window gate) | ✓ |
| 9 | Cross-context single-flight | in-proc shared promise + `navigator.locks("web-session-refresh")` + adopt-newer-token at `B$` entry | in-proc `inflight` flag only; no adoption: a stale in-flight response that resolves AFTER a newer write can overwrite it (guard is presented-token equality, which helps, but a *timer* and a *401-recovery* can interleave: `recoverFor401` returns null when `inflight` — losing the recovery) | ◐ |
| 10 | 401 interception | retry-once for replayable (GET/HEAD/string/FormData/URLSearchParams body), auth-endpoints excluded (`G$`), blocked→surface, unavailable→fail request, expired→sign-out | GET-only retry (helper has no HEAD/other bodies) — functionally ✓ for this app's surface; `recoverFor401` gives up when a rotation is already in flight instead of adopting its result | ◐ |
| 11 | Resolved-token persistence | `localStorage.token = P.token` before publish (W84, verified) | `persistResolvedSessionToken` — wired into all 4 paths | ✓ |
| 12 | Identity fencing | boot compares resolved identity against expected account; mismatch → protocol-invalid, never applied | `expectedUserId` fences + JWT-subject check | ✓ |
| 13 | Sign-out | mode-aware (token_v2 POST / cookie_v2 POST / legacy GET), credential clear mode-consistent (`vm()` conditional) | single GET signout for all; clears token+auth_method unconditionally | ◐ |
| 14 | Guest mint on dead credential | web NEVER receives a guest mint on a Bearer'd resolve (requests carry the credential; a dead one 401s or mode-conflicts) — the app's guest-mint absorption is compensating for the missing cookie-context of ITS OWN channel | W82 absorption is correct given the app's channel, but it must never fire when the failure was TRANSIENT or BLOCKED | ◐ |
| 15 | Multi-account | n/a (web has one session) | slot sync (W83) + dormant sweep (W78) — must be preserved; per-account MODE must ride each slot so a dormant token_v2 slot refresh can be classified correctly | ◐ |

## Concrete defects to fix (each maps to a row)

1. **No session-mode store** (row 1): the app can't know whether a credential
   is token_v2 (rotating, TTL-authoritative, refreshable) or legacy/guest
   (non-rotating). Every classification currently infers it from 409 codes —
   AFTER the fact. Fix: persist a mode marker beside every credential (active
   key + each account slot), mirroring `web_session_mode`, plus the server's
   `expires_in` at mint time (`receivedAt`), so boot/classification reads
   intent, not tea leaves. Includes a v1.25.11→1.26.0 migration (rows I-9:
   existing users' credentials gain `mode:unknown` and are upgraded on first
   successful refresh/resolve).

2. **Refresh classification by status-code alone** (rows 3–6): implement the
   web's exact classifier as a shared module (`classifyAuthError`):
   definitive (AS set) → clear + visible re-auth; conflict (p$ set) → surface,
   keep credential, no identity mutation; blocked (cf) → keep credential,
   blocked state, never guest; transient (I8/U$ + Retry-After/b$ backoff
   [2s,6s,18s]) → keep, retry. `LEGACY_TOKEN_INVALID` stays in the
   nothing-to-rotate class. Wire it into boot, keepalive, switch, refresh.

3. **Boot is not refresh-first for the right reason** (row 2): for a
   token_v2-credential, boot must refresh BEFORE validation unconditionally
   (server-freshness contract) and record `expires_in` even when the token
   comes back unchanged (idempotent mint). A 409 on a token_v2-marked
   credential is a protocol conflict to SURFACE, not noise; a 409 on
   legacy-marked marks upgrade-declined (24h) and stops re-trying.

4. **recoverFor401 drops recovery when a rotation is in flight** (row 9/10):
   adopt the web's `B$` entry contract — if storage already holds a newer
   token than the one presented by the failing request, return THAT
   immediately (no network); if a rotation is in flight, await it (the web's
   shared-promise), then decide.

5. **Blocked → guest risk** (row 5): a USER_BLOCKED classification must pin
   a blocked state that guest-absorption cannot override (the web routes to a
   block page; the app keeps the credential and shows the notice).

6. **Sign-out mode-awareness** (row 13): token_v2 credentials POST the
   signout (CSRF+Bearer) exactly like the web, then clear token+mode-marker
   together.

Non-changes (explicitly preserved): the Electron main-process refresh channel
with matched Bearer+Cookie pair and `credentials:'omit'` (W79/W80/W82 —
proven necessary for THIS app's multi-account cookie isolation; the web sends
ambient cookies, but the app's partition jar holds the LAST auth-window
sign-in's session, which is exactly the shadow the waves fixed); the W82
guest-downgrade absorption (compensates the gateway's never-401 behavior on
this channel); W83 slot sync; W84 resolved-token persistence; the dormant
sweep; all captcha/OAuth flows.

## Why this closes the 1–2h/overnight scenario

The web survives PC-off because at every startup it (a) refreshes FIRST with
the latest persisted credential — the server's refresh token chain, not the
access JWT, is the durable session — and (b) NEVER lets a non-definitive
failure destroy that credential. The app has (a) only accidentally and (b)
only for plain 401/403. With the exact classifier + mode store + refresh-first
boot, every failure class lands in the web's branch, and the latest persisted
generation is always the server's own mint — the same guarantee the browser
gives.
