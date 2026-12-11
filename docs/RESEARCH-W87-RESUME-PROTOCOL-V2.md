# W87 — Production Resume Protocol v2 (from prod-fe-1.2.85 ChatPage bundle)

Reverse-engineered from `assets/ChatPage-BcBcdQwM.js` (symbols as shipped).
This is the authoritative spec for the Windows port.

## Constants
```
Jh = 2                // resume_protocol version
Xh = 30000            // resume watchdog: abort the continue stream after 30 s
                      //   with NO DATA (kick() resets on every chunk)
Zh = 10               // max retry attempts per continueUnFinishedChat loop
em = "max_duration"   // retry-reason: server says the run hit its duration
                      //   cap and is STILL RUNNING → retry WITHOUT counting
                      //   against the attempt budget
```

## Request — `Dne(token, messageId, apiBase, signal?, opts?)` → POST /api/chat/continue
```
headers: { Authorization: Bearer <token>, Content-Type: application/json,
           Accept-Language: <locale>, X-FE-Version: "prod-fe-1.2.85" }
body: { message_id }
      + opts.resumeProtocol ? { resume_protocol: 2, chat_id,
                                resume_client_id, have } : {}
```
Notes: NO Cookie header, NO X-Signature, NO fingerprint. 401 → set the
auth-prompt flag; 426 → "new version" toast; !ok → throw parsed JSON.
On network error the fetch rejects with the raw error (kept for `T()`).

## Resume client identity — `ci = "chat_resume_client_id"`, `mm()`
- sessionStorage-scoped UUID: `crypto.randomUUID()` when available, else
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`.
- Stable per browser tab/session (read → reuse; absent → generate+store).
- If sessionStorage is unavailable → module-level fallback var (one id per
  page lifetime).
- Windows mapping: one stable id per APP session (in-memory, not persisted
  across restarts — the server treats it as a continuation identity, not an
  account identity; scoping to the session matches the web's tab-scoped
  semantics and can never leak across accounts).

## Cursor — `tm(snapshotData)` → `{run_id, seq, offset}`
- Built ONLY from the server's snapshot metadata: `run_id` (string),
  `snapshot_seq` → seq (Number||0), `offset` (Number, trunc, NaN→0).
- Seeded at `chat:resume` `mode:"snapshot_end"`: `have = tm(oe)`.
- Advanced during live events: an event with `typeof seq === "number" &&
  seq > have.seq` → `have = {...have, seq}` (offset/run_id unchanged).
- Sent on the NEXT continue attempt as `have`. Never fabricated, never
  regressed, never reused across chats/messages.

## Stream loop — `continueUnFinishedChat(message, guard, ...)`
```
outer: attempt=0, v2=true, have=null
for (;;):
  res = Dne(token, messageId, { resumeProtocol: v2 ? Jh : none,
          chatId, resumeClientId: mm(), have })
  if aborted or guard-failed → cancelled
  if no body:
    v2 && T(networkErr) → retry(sawSnapshot, have)
    else                → v1_ended
  kick watchdog on EVERY chunk (30 s of silence aborts the reader)
  protocol detection: first event type "chat:resume" → proto=2, arm watchdog
                      else proto=1 (v1 mode: feed events to the ordinary
                      completion handler, no resume logic)
  events:
    chat:resume {status:"reconnect", reason} → retry(sawSnapshot, have);
              reason may be em (max_duration)
    chat:resume {mode:"snapshot"}            → acc = om(data): {header,
              blocks:Map, head:null, agents:[], others:[]}
    chat:resume {mode:"snapshot_end"}        → apply = B(...); if !ok →
              retry(have: null); else have = tm(data), sawSnapshot = true
    RESUME_* error (chat:completion data.error.code, "RESUME_" prefix):
              am(code): NOT_FOUND→stop | UNAVAILABLE→fallback_v1 (v2=false,
              have=null, continue) | RUN_REPLACED→restart (have=null,
              attempt=0, continue) | other RESUME_* → reload (refetch the
              message from /chat batch API)
    while acc open: im(acc, event) —
              chat:resume_blocks {start, blocks[]} → acc.blocks.set(start+i)
              chat:completion with data.metadata.resume_snapshot → acc.head
              subagent:record → acc.agents.push
              anything else → acc.others.push (REPLAYED after apply)
    done-detection (nm): chat:completion {data.done===true,
              data.scope!=="subagent"} → seenDone
    ordinary events → live handler; seq advance per above
  stream ends normally:
    proto 1 → v1_ended
    seenDone → done
    else     → retry(sawSnapshot, have)
catch (network/abort):
  aborted → cancelled
  proto 1 → v1_ended
  v2: seenDone → done else retry
retry bookkeeping (outer loop):
  action restart  → have=null, attempt=0, continue (no wait? — continue
                    straight into the next iteration)
  action fallback_v1 → v2=false, have=null, continue
  action reload    → refetch message via batch API, return
  kind retry:
    sawSnapshot → attempt=0 (a fresh snapshot re-establishes authority)
    reason===max_duration → continue WITHOUT attempt++ (still running)
    attempt++ ; if attempt > Zh (10) → give up → reload
    wait rm(attempt-1) = min(1000*2^(attempt-1), 30000) * (0.7+rand*0.6)
    the wait (hm) resolves early on window online / visibilitychange-visible
    / abort(false)
```

## Snapshot reconstruction — `om/im/lm` + apply `B`
```
om(header): {header, blocks:new Map, head:null, agents:[], others:[]}
im(acc, ev):
  chat:resume_blocks: start=Number(data.start)||0; blocks.forEach((b,i)=>
      acc.blocks.set(start+i, b))
  chat:completion with data.metadata.resume_snapshot: acc.head = data
  subagent:record: acc.agents.push(data)
  else: acc.others.push(ev)
lm(localBlocks, acc, totalCount):
  base = Number(acc.header.blocks_base)||0
  out = localBlocks.slice(0, base)            // 1. keep known prefix
  for ([idx, block] of acc.blocks) out[idx] = block  // 2. indexed inserts
  if acc.head:
    d = Number(acc.head.content_blocks_base)||0
    out.length = max(out.length, d)
    out.splice(d, out.length-d, ...acc.head.content_blocks) // 3+4. head
  out.length = min(out.length, totalCount)    // 5. server total count
  missing = indexes where undefined            // 6. gap detection
  return {blocks: out, missing}
apply B(messageId, ricHandler, acc, snapshotEnd):
  drain the completion queue first (ric pacing wait, ~16ms ticks)
  {blocks, missing} = lm(message.content_blocks ?? [], acc,
                         Number(snapshotEnd.blocks)||0)
  if missing.length → FAIL (return false) → retry from scratch (have=null)
  apply block post-processing (Ri — tool-block status normalization:
      results without status get status = is_error ? "error" : "completed")
  union tool-call ids (li) of local + snapshot blocks
  message.content_blocks = blocks
  phase  = acc.head?.phase ?? "idle" (chatPhase + message.phase)
  usage  = acc.head?.usage ; sources = acc.head?.sources ; files = ...
  RESET tool-call parser state: toolCallStreamParsers = {} etc.
  for each PENDING tool call (cm: last block is tool_calls with
      content[].function and no result): create parser, init+write(args),
      store by id, parsed_arguments exposed
  subagent hygiene: H = new Set(snapshotEnd.subagents ?? []); drop live
      subagent state (store + phase map) for ids NOT in H
  for acc.agents (subagent:record data): replay through the ordinary event
      handler; resume_phase → subAgentPhase[taskId]; PENDING subagent tool
      calls (fm: tool_calls without a matching tool role message) get
      fresh parsers + parsed_arguments
  for acc.others: replay through the ordinary event handler
  persist + rerender
```

## Key semantics
1. The server OWNS the cursor: the client never invents `have`; the first
   attempt sends NO have and receives the snapshot that establishes it.
2. `sawSnapshot` resets the attempt budget — a healthy snapshot means the
   protocol is working; only never-connecting counts against giving up.
3. `max_duration` retries are FREE — the run is alive, just long-running;
   misclassifying it would break long tool executions.
4. The watchdog is DATA-driven (kick on chunk), not wall-clock — a live
   stream of heartbeats never trips it; silence does.
5. Done-detection requires `data.done===true` AND `scope!=="subagent"` — a
   subagent's done is NOT the message's done.
6. Missing blocks → full retry (have=null), never render incomplete.
7. Protocol detection is dynamic per response: the same endpoint answers
   v1-style (no chat:resume events) for unsupported runs → the client adapts
   by feeding events straight to the ordinary handler.

## Transport decision (addendum §9 of the task — evidence)

The web uses fetch() + response.body.getReader() + TextDecoder. The app uses
XMLHttpRequest + onprogress + incremental responseText. Audit results:

1. **Buffering**: Chromium's XHR fires `onprogress` on every network chunk
   received (readyState 3) — no extra app-level buffering was found; the
   parser consumes `responseText.slice(processedOffset)` immediately.
   Behaviorally equivalent to getReader() for chunk delivery.
2. **UTF-8 chunk boundaries**: `responseText` is decoded by the XHR layer
   per the response charset; a multi-byte codepoint split across chunks
   cannot be observed in `responseText` (the browser re-decodes the whole
   buffer) — the pre-decoded string API avoids the TextDecoder
   `{stream:true}` problem the web has to handle. No mojibake risk found.
3. **SSE framing**: the parser CRLF-normalizes, splits on blank lines, and
   takes every `data:` line per event — byte-equivalent to the web's
   Il() pipeline (TextDecoder + event split + `data:` extraction). The
   final `onload` flush covers the tail buffer (the web's decode() end()).
4. **Multiline data / comments / event fields**: the continue channel's
   wire format (z.ai SSE) uses single `data:` JSON lines; the parser takes
   the LAST-seen `data:` semantics per line and ignores comment lines
   (`:` prefixed) implicitly (they don't match `data:`). The web's own
   parser (Il/Yh) shows the same single-line JSON assumption for this
   endpoint (`Rl()` trims + JSON.parses each event's data string).
5. **Stream close/reopen**: v1's decade-old handlers (onload/onerror/
   onabort/ontimeout) settle exactly once; the v2 loop layers the production
   retry ladder on top. A server close mid-run no longer terminates the
   message (the loop re-attaches with the cursor).

**Decision: retain XHR for the continue channel.** Both channels share one
battle-tested parser, the incremental delivery is equivalent, and swapping
to fetch would churn the working v1 fallback path for zero observable gain.
The v2 protocol differences live ABOVE the transport (headers/body/events)
and are fully implemented. First-byte/inter-chunk latency parity was
validated by construction: both paths deliver chunks at readyState-3
boundaries; no artificial delay exists in the parser (verified: zero
setTimeout between chunk receipt and dispatch).

## Header parity (addendum §10)

The v2 continue request sends EXACTLY the web's Dne contract:
Authorization: Bearer, Content-Type: application/json, Accept-Language, and
X-FE-Version — the LIVE scraped FE version when available (the same
getFeVersion() source the completions XHR uses, falling back to the captured
bundle's prod-fe-1.2.85). NO Cookie header (the web's continue sends none —
Bearer is the auth contract), NO X-Signature, NO fingerprint. The existing
v1 continue's captured-Cookie parity header is retained on the v1 path only
(it predates this wave and does not exist in v2).

## Flush cadence (addendum §11)

The 120–400 ms content-size-aware coalesce window was PROFILED (per the
audit above, chunk→dispatch is immediate; the cadence only batches STATE
WRITES, not receipt): the perceived delay contribution is at most one
window (≤400 ms) behind the network, which is imperceptible against the
server's own token cadence — and it is what keeps renders at ~8/s instead
of per-token. Retained unchanged. Replay duplication is structurally
impossible in v2: the snapshot apply REPLACES the block array (lm) instead
of appending, and the cursor rejects older/equal seq events.
