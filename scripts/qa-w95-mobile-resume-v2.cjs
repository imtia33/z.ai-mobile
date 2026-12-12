#!/usr/bin/env node
/* eslint-disable */
/**
 * qa-w95-mobile-resume-v2.cjs — W87-mobile + W95-mobile suite: the resumable
 * streaming protocol v2 on the RN transport, with the W95 snapshot-window
 * semantics.
 *
 * WAVE: W87 mobile (ported from Windows 3ed9b8c) + W95 (the rejoin fix):
 * the Windows app's two user-reported bugs were (1) the wrong streaming
 * API for the platform and (2) "streaming continuation only shows chunks
 * sent AFTER I opened the app — the parts streamed before are missing."
 * On RN the XHR transport IS the platform idiom (W95's fetch/getReader
 * switch was a browser-engine fix); what mobile NEVER had is the v2 resume
 * protocol at all — its rejoin spoke v1 whole-replay only. This suite
 * verifies the ported protocol + the W95 window semantics that make the
 * pre-attach prefix render.
 *
 * VERIFIES:
 *   A. BEHAVIOR (executed): chat-resume.ts protocol — cursor seeding/
 *      advancement, snapshot accumulation (im — the W95-fixed route that
 *      indexes chat:resume_blocks), reconstruction (lm) with gap detection,
 *      decision map, backoff band, client-id stability + process-only
 *      lifetime (the RN adaptation: NO persistent storage).
 *   B. TRANSPORT CONTRACTS (chat-api.ts): streamChatContinueV2 exists with
 *      the Dne body shape, the W95 window flag + onResumeWindowEvent route
 *      (chat:resume_blocks MUST buffer, not drop), failed-apply → retry
 *      have:null, watchdog aborts the XHR, v1 fallback preserved.
 *   C. REJOIN BACKFILL (executed, mocked XHR): a mid-conversation attach
 *      receives snapshot + resume_blocks + head + live delta — the window
 *      buffers both batches, the reconstruction fills every index with the
 *      PRE-ATTACH PREFIX INTACT, the cursor seeds, and the post-attach live
 *      token still flows through the same wiring.
 *   D. SCREEN CONTRACTS (app/(chat)/index.tsx): v2-first attach order,
 *      shared event wiring (v1 fallback identical), flush-before-splice,
 *      detach resets the cursor, replay gates preserved.
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function check(name, ok, why) {
  if (ok) { pass++; console.log("  PASS  " + name); }
  else { fail++; console.log("  FAIL  " + name + (why ? "  — " + why : "")); }
}
function readRel(p) { return fs.readFileSync(path.join(ROOT, p), "utf8"); }

const ts = require("typescript");
function transpile(rel) {
  return ts.transpileModule(readRel(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
}
function loadModule(rel, requireShim) {
  const m = { exports: {} };
  new Function("require", "module", "exports", transpile(rel))(requireShim, m, m.exports);
  return m.exports;
}

/* ── A. chat-resume protocol behavior (executed) ────────────────────────── */
console.log("A. chat-resume protocol (executed — the RN adaptation)");
const R = loadModule("lib/chat-resume.ts", (name) => {
  if (name === "./uuid") return { uuidv4: () => "uuid-fixed" };
  if (name === "react-native") return { AppState: { addEventListener: () => ({ remove() {} }) } };
  return require(name);
});
{
  check("A1 RESUME_PROTOCOL === 2 (Jh)", R.RESUME_PROTOCOL === 2);
  check("A2 watchdog 30 s (Xh)", R.RESUME_WATCHDOG_MS === 30000);
  check("A3 max attempts 10 (Zh)", R.RESUME_MAX_ATTEMPTS === 10);
  check("A4 max_duration free-retry reason (em)", R.RESUME_REASON_MAX_DURATION === "max_duration");

  const c1 = R.cursorFromSnapshot({ run_id: "run-1", snapshot_seq: "7", offset: 123.9 });
  check("A5 cursor seeds {run_id, seq, offset} (tm)", c1 && c1.run_id === "run-1" && c1.seq === 7 && c1.offset === 123);
  check("A6 cursor rejects metadata without run_id", R.cursorFromSnapshot({ snapshot_seq: 3 }) === null);

  const cur = { run_id: "run-1", seq: 5, offset: 100 };
  check("A7 newer seq advances", R.advanceCursor(cur, { seq: 9 }).seq === 9);
  check("A8 same/older seq does NOT regress", R.advanceCursor(cur, { seq: 3 }).seq === 5);
  check("A9 foreign run_id rejected", R.advanceCursor(cur, { run_id: "run-2", seq: 9 }).seq === 5);
  check("A10 non-number seq ignored", R.advanceCursor(cur, { seq: "6" }).seq === 5);

  // snapshot accumulation — the W95-fixed route: chat:resume_blocks INDEXED
  const acc = R.createSnapshotAccumulator({ blocks_base: 2 });
  R.feedSnapshotEvent(acc, { type: "chat:resume_blocks", data: { start: 2, blocks: [{ id: "b2" }, { id: "b3" }] } });
  R.feedSnapshotEvent(acc, { type: "chat:resume_blocks", data: { start: 4, blocks: [{ id: "b4" }] } });
  R.feedSnapshotEvent(acc, { type: "chat:completion", data: { metadata: { resume_snapshot: true }, content_blocks_base: 5, content_blocks: [{ id: "b5" }], phase: "tool_call" } });
  R.feedSnapshotEvent(acc, { type: "subagent:record", data: { task_id: "sa1" } });
  R.feedSnapshotEvent(acc, { type: "chat:completion", data: { phase: "status", status: {} } });
  check("A11 resume_blocks indexed by start+i (im — the W95 route)",
    acc.blocks.get(2).id === "b2" && acc.blocks.get(3).id === "b3" && acc.blocks.get(4).id === "b4");
  check("A12 head captured from metadata.resume_snapshot", acc.head && acc.head.content_blocks_base === 5);
  check("A13 subagent:record collected", acc.agents.length === 1 && acc.agents[0].task_id === "sa1");
  check("A14 non-snapshot events deferred to others", acc.others.length === 1 && acc.others[0].type === "chat:completion");

  // reconstruction (lm)
  const local = [{ id: "b0" }, { id: "b1" }, { id: "b2-old" }, { id: "stale" }];
  const rec = R.reconstructBlocks(local, acc, 6);
  check("A15 prefix kept to blocks_base + indexed inserts + head splice",
    rec.blocks.map((b) => b && b.id).join(",") === "b0,b1,b2,b3,b4,b5" && rec.missing.length === 0);
  const accGap = R.createSnapshotAccumulator({ blocks_base: 2 });
  R.feedSnapshotEvent(accGap, { type: "chat:resume_blocks", data: { start: 4, blocks: [{ id: "b4" }] } });
  check("A16 gap detected (missing index 3)", R.reconstructBlocks(local, accGap, 6).missing.includes(3));

  check("A17 RESUME_NOT_FOUND → stop", R.resumeErrorDecision("RESUME_NOT_FOUND") === "stop");
  check("A18 RESUME_UNAVAILABLE → fallback_v1", R.resumeErrorDecision("RESUME_UNAVAILABLE") === "fallback_v1");
  check("A19 RESUME_RUN_REPLACED → restart", R.resumeErrorDecision("RESUME_RUN_REPLACED") === "restart");
  const bo = R.resumeBackoffMs(0, () => 0.5);
  check("A20 backoff attempt 0 ≈ 1 s (jitter band)", bo >= 700 && bo <= 1300);
  check("A21 backoff caps at 30 s base (jitter band 21 s–39 s — the Windows shape)",
    (() => {
      const lo = R.resumeBackoffMs(20, () => 0);
      const hi = R.resumeBackoffMs(20, () => 1);
      return lo === 21000 && hi === 39000;
    })());
  check("A22 done-detect (nm): done:true + scope!=='subagent'",
    R.isMessageDoneEvent({ type: "chat:completion", data: { done: true } }) === true &&
    R.isMessageDoneEvent({ type: "chat:completion", data: { done: true, scope: "subagent" } }) === false);

  // RN client-id adaptation: stable within process, NO persistent storage API touched
  const id1 = R.getResumeClientId();
  const id2 = R.getResumeClientId();
  check("A23 resume client id stable within the process", id1 === id2 && typeof id1 === "string" && id1.length > 0);
  const resumeSrc = readRel("lib/chat-resume.ts");
  check("A24 client id NEVER persisted (no storage API in CODE — comments aside)",
    (() => {
      const code = resumeSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      return !/AsyncStorage|SecureStore|sessionStorage\.|localStorage\./.test(code);
    })());
}

/* ── B. transport contracts (chat-api.ts static) ─────────────────────────── */
console.log("B. streamChatContinueV2 transport contracts");
const apiTs = readRel("lib/chat-api.ts");
{
  check("B1 streamChatContinueV2 exported",
    /export async function streamChatContinueV2/.test(apiTs));
  check("B2 the Dne body: resume_protocol + chat_id + resume_client_id + have",
    /body\.resume_protocol = RESUME_PROTOCOL/.test(apiTs) &&
    /body\.resume_client_id = getResumeClientId\(\)/.test(apiTs) &&
    /body\.have = haveCursor/.test(apiTs) &&
    /message_id: messageId/.test(apiTs));
  check("B3 header parity: Authorization/Content-Type/Accept-Language/X-FE-Version, NO X-Signature on continue",
    (() => {
      const i = apiTs.indexOf("streamChatContinueV2");
      const body = apiTs.slice(i, i + 8000);
      return /setRequestHeader\('Authorization', `Bearer \$\{token\}`\)/.test(body) &&
        /setRequestHeader\('X-FE-Version'/.test(body) &&
        !/setRequestHeader\('X-Signature'/.test(body);
    })());
  check("B4 the W95 window flag exists (snapshotWindowOpen)",
    /snapshotWindowOpen/.test(apiTs));
  check("B5 window events route to onResumeWindowEvent (im parity — NOT dropped)",
    /if \(snapshotWindowOpen\) \{[\s\S]{0,200}callbacks\.onResumeWindowEvent\?\.\(ev/.test(apiTs));
  check("B6 failed apply settles retry have:null (web parity)",
    /settle\(\{ kind: 'retry', sawSnapshot, have: null \}\)/.test(apiTs));
  check("B7 watchdog aborts the XHR (30 s silence)",
    /watchdogFired = true[\s\S]{0,120}xhr\.abort\(\)/.test(apiTs) && /RESUME_WATCHDOG_MS/.test(apiTs));
  check("B8 caller abort classifies cancelled",
    /if \(signal\?\.aborted\) settle\(\{ kind: 'cancelled'/.test(apiTs));
  check("B9 v1 fallback preserved (streamChatContinue retained)",
    /export async function streamChatContinue\(/.test(apiTs));
  check("B10 onResumeEvent returns the apply result (false → stop reading)",
    /const applied = callbacks\.onResumeEvent\?\.\(data\);/.test(apiTs) &&
    /if \(applied === false\)/.test(apiTs));
  check("B11 the RN transport idiom kept (XHR — the correct platform transport)",
    /const xhr = new XMLHttpRequest\(\)/.test(apiTs));
}

/* ── C. rejoin backfill executed against a mocked XHR ────────────────────── */
console.log("C. v2 rejoin backfill — mocked XHR (executed)");
{
  const A = loadModule("lib/chat-api.ts", (name) => {
    if (name === "./api") return { api: { getToken: async () => "tok" }, getServerTimeMs: () => 123 };
    if (name === "./uuid") return { uuidv4: () => "id-1" };
    if (name === "./fingerprint") return { buildCompletionsQuery: () => "q=1" };
    if (name === "./cookie-jar") return { getCookieHeader: () => "" };
    if (name === "./site-persona") return { CHAT_ORIGIN: "https://chat.z.ai", SITE_USER_AGENT: "UA", sitePersonaHeaders: () => ({}), withSitePersona: (h) => h };
    if (name === "./device-id") return { getDeviceId: async () => "dev" };
    if (name === "./captcha-engine") return { getFeVersion: () => "prod-fe-1.2.87" };
    if (name === "./chat-resume") return R;
    if (name === "./signature") return {
      buildSortedPayload: () => "", computeXSignature: () => "sig",
      extractUserIdFromToken: () => "u", ZAI_FE_VERSION: "prod-fe-1.2.87",
    };
    if (name === "./types") return {};
    return require(name);
  });

  // Mock XHR: serves a scripted SSE stream through the RN transport shape
  // (incremental onprogress delivery of responseText).
  let lastXhr = null;
  class MockXHR {
    constructor() {
      this.readyState = 0; this.status = 0; this.responseText = ""; this._responseText = "";
      this.onprogress = null; this.onload = null; this.onerror = null; this.onabort = null; this.ontimeout = null;
      this._headers = {}; this._sent = null; this._aborted = false;
      lastXhr = this;
    }
    open(m, u) { this._url = u; this.readyState = 1; }
    setRequestHeader(k, v) { this._headers[k] = v; }
    abort() { if (this._aborted) return; this._aborted = true; this.onabort?.(); }
    send(body) {
      this._sent = body;
      const events = MockXHR.script;
      const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
      // deliver in slices to prove incremental parsing (not full-body)
      let pos = 0;
      const step = () => {
        if (this._aborted) return;
        if (pos >= text.length) {
          this.status = MockXHR.status ?? 200;
          this.onload?.();
          return;
        }
        const slice = text.slice(pos, pos + 40); pos += 40;
        this.responseText = this._responseText += slice;
        this.onprogress?.();
        setTimeout(step, 1);
      };
      setTimeout(step, 1);
    }
  }
  MockXHR.script = [];
  MockXHR.status = 200;

  const g = globalThis;
  g.XMLHttpRequest = MockXHR;

  const snapshotEvents = [
    { type: "chat:resume", data: { mode: "snapshot", blocks_base: 2 } },
    { type: "chat:resume_blocks", data: { start: 2, blocks: [
      { id: "b2", type: "text", content: "wor" },
      { id: "b3", type: "text", content: "ld " },
    ] } },
    { type: "chat:resume_blocks", data: { start: 4, blocks: [
      { id: "b4", type: "text", content: "from " },
    ] } },
    { type: "chat:completion", data: {
      metadata: { resume_snapshot: true },
      content_blocks_base: 5,
      content_blocks: [{ id: "b5", type: "text", content: "BEFORE" }],
      phase: "answer",
    } },
    { type: "chat:resume", data: { mode: "snapshot_end", blocks: 6, run_id: "r1", snapshot_seq: 3, offset: 100 } },
    { type: "chat:completion", data: { phase: "answer", delta_content: " LIVE" } },
    { type: "chat:completion", data: { done: true } },
  ];
  const blocksBefore = [
    { id: "b0", type: "text", content: "Hel" },
    { id: "b1", type: "text", content: "lo " },
  ];

  const run = async () => {
    const windowEvents = [];
    const resumeEvents = [];
    const tokens = [];
    const callbacks = {
      onToken: (d) => tokens.push(d),
      onStatus: () => {}, onSource: () => {},
      onResumeEvent: (data) => { resumeEvents.push(data); if (data.mode === "snapshot_end") return true; },
      onResumeWindowEvent: (ev) => windowEvents.push(ev),
      onCursorAdvance: () => {},
      onDone: () => {}, onError: (e) => { throw e; },
    };
    MockXHR.script = snapshotEvents;
    const step = await A.streamChatContinueV2("msg-1", callbacks, undefined, { chatId: "chat-1", have: null });

    // C1: the wire (Dne parity)
    const sentBody = JSON.parse(lastXhr._sent);
    check("C1 v2 body: message_id + resume_protocol 2 + chat_id + resume_client_id",
      sentBody.message_id === "msg-1" && sentBody.resume_protocol === 2 &&
      sentBody.chat_id === "chat-1" && typeof sentBody.resume_client_id === "string");
    check("C2 wire url is the continue endpoint",
      /\/api\/chat\/continue$/.test(lastXhr._url));
    check("C3 headers: Authorization/Accept-Language/X-FE-Version, NO X-Signature",
      lastXhr._headers.Authorization === "Bearer tok" &&
      lastXhr._headers["Accept-Language"] === "en-US" &&
      lastXhr._headers["X-FE-Version"] === "prod-fe-1.2.87" &&
      !("X-Signature" in lastXhr._headers));

    // C4: THE REJOIN BACKFILL — the window buffered everything
    const winTypes = windowEvents.map((e) => e.type);
    check("C4 snapshot window buffered BOTH resume_blocks batches",
      winTypes.filter((t) => t === "chat:resume_blocks").length === 2,
      "got: " + JSON.stringify(winTypes));
    check("C5 head completion captured inside the window (not dispatched live)",
      winTypes.includes("chat:completion") && winTypes.includes("chat:resume_blocks"));

    // apply like the screen does
    const acc = R.createSnapshotAccumulator({ blocks_base: 2 });
    for (const ev of windowEvents) R.feedSnapshotEvent(acc, ev);
    const recr = R.reconstructBlocks(blocksBefore, acc, 6);
    check("C6 reconstruction fills EVERY index (apply succeeds)",
      recr.missing.length === 0 && recr.blocks.length === 6,
      "missing: " + JSON.stringify(recr.missing));
    const text = recr.blocks.map((b) => b.content).join("");
    check("C7 the PRE-ATTACH PREFIX is present (the user's missing parts)",
      text === "Hello world from BEFORE", "got: " + JSON.stringify(text));

    check("C8 snapshot_end metadata reached the sink", !!resumeEvents.find((d) => d.mode === "snapshot_end"));
    check("C9 step resolves done with the seeded cursor",
      step.kind === "done" && step.have && step.have.run_id === "r1" && step.have.seq === 3);
    check("C10 post-attach live token delivered through the SAME wiring",
      tokens.length === 1 && tokens[0] === " LIVE");

    /* C11: GAP → failed apply → retry with have:null */
    {
      const gapWindow = [];
      MockXHR.script = [
        { type: "chat:resume", data: { mode: "snapshot", blocks_base: 2 } },
        { type: "chat:resume_blocks", data: { start: 4, blocks: [{ id: "b4", type: "text", content: "x" }] } },
        { type: "chat:resume", data: { mode: "snapshot_end", blocks: 6, run_id: "r2", snapshot_seq: 0, offset: 0 } },
      ];
      const cbGap = {
        onToken: () => {}, onStatus: () => {}, onSource: () => {},
        onResumeEvent: (d) => { if (d.mode === "snapshot_end") return false; },
        onResumeWindowEvent: (ev2) => { gapWindow.push(ev2); },
        onDone: () => {}, onError: () => {},
      };
      const stepGap = await A.streamChatContinueV2("msg-1", cbGap, undefined, { chatId: "chat-1", have: null });
      check("C11 failed apply settles retry with have:null (web parity)",
        stepGap.kind === "retry" && stepGap.have === null,
        "got: " + JSON.stringify(stepGap));
    }

    /* C12: reconnect status settles retry WITH the cursor */
    {
      MockXHR.script = [
        { type: "chat:resume", data: { status: "reconnect", reason: "max_duration" } },
      ];
      const cbRe = {
        onToken: () => {}, onStatus: () => {}, onSource: () => {},
        onResumeEvent: () => {}, onResumeWindowEvent: () => {},
        onDone: () => {}, onError: () => {},
      };
      const stepRe = await A.streamChatContinueV2("msg-1", cbRe, undefined, { chatId: "chat-1", have: { run_id: "r1", seq: 3, offset: 100 } });
      check("C12 reconnect settles retry with the carried cursor + reason",
        stepRe.kind === "retry" && stepRe.reason === "max_duration" && stepRe.have && stepRe.have.seq === 3,
        "got: " + JSON.stringify(stepRe));
    }

    /* C13: caller abort classifies cancelled */
    {
      MockXHR.script = [];
      const ac = new AbortController();
      ac.abort();
      const cbCancel = {
        onToken: () => {}, onStatus: () => {}, onSource: () => {},
        onResumeEvent: () => {}, onResumeWindowEvent: () => {},
        onDone: () => {}, onError: () => {},
      };
      const stepCancel = await A.streamChatContinueV2("msg-1", cbCancel, ac.signal, { chatId: "chat-1" });
      check("C13 pre-aborted signal settles cancelled (never hits the wire)",
        stepCancel.kind === "cancelled", "got: " + JSON.stringify(stepCancel));
    }

    /* C14: v1-shaped answer → v1_ended */
    {
      MockXHR.script = [
        { type: "chat:completion", data: { phase: "answer", delta_content: "hi" } },
        { type: "chat:completion", data: { done: true } },
      ];
      const cbV1 = {
        onToken: () => {}, onStatus: () => {}, onSource: () => {},
        onResumeEvent: () => {}, onResumeWindowEvent: () => {},
        onDone: () => {}, onError: () => {},
      };
      const stepV1 = await A.streamChatContinueV2("msg-1", cbV1, undefined, { chatId: "chat-1" });
      check("C14 a v1-shaped stream settles v1_ended (the fallback signal)",
        stepV1.kind === "v1_ended", "got: " + JSON.stringify(stepV1));
    }
    delete g.XMLHttpRequest;
  };
  run().then(() => {
    /* ── D. screen wiring contracts ──────────────────────────────────────── */
    console.log("D. screen wiring (app/(chat)/index.tsx)");
    const screenTs = readRel("app/(chat)/index.tsx");
    {
      check("D1 v2-first attach order (runResumeV2Loop before streamChatContinue)",
        screenTs.indexOf("runResumeV2Loop") < screenTs.indexOf("await streamChatContinue(attachId"));
      check("D2 the screen wires the snapshot window via feedSnapshotEvent",
        /onResumeWindowEvent: \(ev\) => \{[\s\S]{0,160}feedSnapshotEvent\(acc, ev\)/.test(screenTs));
      check("D3 applySnapshot returns success and drains coalesced writes FIRST",
        /const ok = applySnapshot\(attachId, acc, callbacks\);/.test(screenTs) &&
        /return ok;/.test(screenTs) &&
        (() => {
          const i = screenTs.indexOf("Apply one snapshot");
          return /flushStreamWriteNow\(\);/.test(screenTs.slice(i, i + 800));
        })());
      check("D4 gap wipes the cursor (retry with have=null)",
        /cursorRef\.current = null;[\s\S]{0,120}return false;/.test(screenTs));
      check("D5 shared event wiring (v1OnToken/v1OnCompletion reused by BOTH paths)",
        /onToken: v1OnToken/.test(screenTs) && /onCompletion: v1OnCompletion/.test(screenTs));
      check("D6 v1 fallback resets the replay buffers on handoff",
        (() => {
          const i = screenTs.indexOf("server answered v1-style or fell back");
          return i > 0 && /replayAnswerStarted = false;/.test(screenTs.slice(i, i + 600));
        })());
      check("D7 detach resets the v2 cursor (no cross-chat run resume)",
        (() => {
          const i = screenTs.indexOf("const detachStream = useCallback");
          return /resumeV2CursorRef\.current = null;/.test(screenTs.slice(i, i + 1400));
        })());
      check("D8 v2 retries respect the ladder (RESUME_MAX_ATTEMPTS + waitResumeBackoff)",
        screenTs.includes("RESUME_MAX_ATTEMPTS") && screenTs.includes("waitResumeBackoff"));
      check("D9 max_duration retries free", screenTs.includes("RESUME_REASON_MAX_DURATION"));
      check("D10 run-finished notification fires on the v2 done path too",
        (() => {
          const i = screenTs.indexOf("v2Result === 'done'");
          return /notifyRunFinished/.test(screenTs.slice(i, i + 900));
        })());
    }

    console.log(`\nW95 mobile resume-v2 suite: ${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }).catch((e) => {
    check("C-run threw", false, String(e));
    console.log(`\nW95 mobile resume-v2 suite: ${pass} passed, ${fail} failed`);
    process.exit(1);
  });
}
