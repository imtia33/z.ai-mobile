#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * qa-w71-mobile-wave70.cjs — [WAVE71 mobile] the WAVE70/WAVE69 ports +
 * the long-press text-selection bug fix + the no-auto-model-switch guard.
 *
 *   A. Model switching (fe-1.2.38 enable_switch_model_in_session): picker
 *      always interactive, modelLocked prop gone, selected_model_id echo.
 *   B. Long-press selection: in-list selectable REMOVED (the inverted-list
 *      scroll-jump root cause) + SelectTextSheet long-press surface.
 *   C. Plugins port: catalog + selection + plugin_refs on send + OAuth
 *      connect via Linking.openURL (system browser) + poll.
 *   D. NO auto model switch: the busy retry re-sends the SAME spec — the
 *      model NEVER changes on retry (user directive).
 *
 * Prints `SUMMARY: <n> passed, <n> failed`; exit non-zero on any failure.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0;
let failed = 0;

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function readRel(p) {
  return fs.readFileSync(path.join(ROOT, p), 'utf8');
}

/* ── A. Model switching ──────────────────────────────────────────────── */

console.log('A. mid-chat model switching');
const bar = readRel('components/chat/ChatInputBar.tsx');
const index = readRel('app/(chat)/index.tsx');
const types = readRel('lib/types.ts');

check(
  'A1 modelLocked prop GONE (interface + destructure + call site)',
  !/modelLocked/.test(bar) && !/modelLocked=\{/.test(index),
);
check(
  'A2 ModelPicker always interactive (no locked prop at the call site)',
  /Model picker trigger — \[WAVE70-PORT\] ALWAYS interactive/.test(bar) && !/locked=\{modelLocked/.test(bar),
);
check('A3 types: ChatCompletionData carries selected_model_id', /selected_model_id\?: string/.test(types));
check(
  'A4 BOTH onCompletion paths stamp the echo (send + attach) with the latch',
  (index.match(/serverModelEchoRef\.current = \{ id:/g) || []).length === 2 &&
    /const serverModelEchoRef = useRef/.test(index),
);

/* ── B. Long-press selection fix ─────────────────────────────────────── */

console.log('B. long-press text selection (scroll-jump fix)');
const bubble = readRel('components/chat/ChatMessageBubble.tsx');
const md = readRel('components/chat/markdown/MarkdownRenderer.tsx');
const nmd = readRel('components/chat/markdown/NativeMarkdown.tsx');
const sheet = readRel('components/chat/SelectTextSheet.tsx');

check(
  'B1 user bubble text is NOT natively selectable (inverted-list bug root)',
  !/style=\{styles\.userText\}\s*\n?\s*selectable/.test(bubble),
);
check('B2 markdown ctx.selectable is always false in-list', /selectable: false,/.test(md));
check('B3 NativeMarkdown stream text is not selectable', !/streamingAnimation=\{streaming \?\? false\}\s*\n?\s*selectable/.test(nmd));
check(
  'B4 long-press opens the SelectTextSheet (both rails wrapped)',
  /onLongPress=\{longPress\}/.test(bubble) && /onRequestTextSelection\?: \(message: Message\) => void/.test(bubble),
);
check(
  'B5 the sheet is a NON-inverted ScrollView with selectable text',
  /<ScrollView[\s\S]{0,400}keyboardShouldPersistTaps/.test(sheet) && /style=\{styles\.selectable\}\s*\n?\s*selectable/.test(sheet),
);
check(
  'B6 the screen wires the sheet + passes the callback',
  /<SelectTextSheet message=\{selectTextTarget\}/.test(index) && /onRequestTextSelection=\{handleRequestTextSelection\}/.test(index),
);

/* ── C. Plugins port ─────────────────────────────────────────────────── */

console.log('C. plugins + OAuth connect (system browser)');
const api = readRel('lib/plugins-api.ts');
const store = readRel('lib/plugin-store.ts');
const picker = readRel('components/chat/PluginPicker.tsx');

check(
  'C1 the API client rides api.request (auth/base/timeout inherited)',
  /api\.request<T>\(`\/api\/v1\/plugins/.test(api) && /authorization_url\?: string/.test(api),
);
check(
  'C2 OAuth connect opens the SYSTEM browser (Linking.openURL), NEVER a webview',
  /Linking\.openURL\(url\)/.test(store) && !/AuthWebView/.test(store) && !/authSession/.test(store),
);
check(
  'C3 the poll loop: 2.5 s interval, 10-min cap, connected/failed terminal',
  /CONNECT_POLL_INTERVAL_MS = 2_500/.test(store) && /CONNECT_POLL_TIMEOUT_MS = 10 \* 60_000/.test(store) &&
    /status === 'connected'/.test(store) && /status === 'failed'/.test(store),
);
check('C4 pending polls persist + resume', /PLUGIN_OAUTH_PENDING_KEY/.test(store) && /resumePendingConnects/.test(store));
check(
  'C5 the picker sheet renders Connect + cancel + plugin selection',
  /connectExternal\(p\.plugin_id\)/.test(picker) && /cancelConnect\(p\.plugin_id\)/.test(picker) && /toggleSelected/.test(picker),
);
check('C6 the composer has the plug button + sheet', /setPluginsOpen\(true\)/.test(bar) && /<PluginPicker visible=\{pluginsOpen\}/.test(bar));
check(
  'C7 plugin_refs ride the send body (both spec sites)',
  /pluginRefs: getSelectedPluginRefs\(\)/.test(index) && /plugin_refs: spec\.pluginRefs/.test(index) &&
    (index.match(/pluginRefs: getSelectedPluginRefs\(\)/g) || []).length === 2,
);
check('C8 the request type documents plugin_refs', /plugin_refs\?: string\[\]/.test(types));

/* ── D. NO auto model switch (user directive) ────────────────────────── */

console.log('D. no auto model switch');
check(
  'D1 the busy retry re-runs the SAME spec — model: spec.activeModel, no fallback assignment',
  /model: spec\.activeModel/.test(index) && !/fallbackModel|switchModel/.test(index),
);
check(
  'D2 no server-suggested model switch logic anywhere (the web degrade dialog is NOT ported)',
  !/model_degrade|Switch to \$\{\w*[Mm]odel/.test(index) && !/model_degrade/.test(readRel('lib/chat-api.ts')),
);
check(
  'D3 the selected_model_id echo only STAMPS DISPLAY (never changes the next turn\'s request model)',
  (index.match(/selectedModel\(/g) || []).length === 0 && /m\.id === spec\.assistantId \? \{ \.\.\.m, model: serverModelId, modelName: display \}/.test(index),
);

/* ── SUMMARY ─────────────────────────────────────────────────────────── */

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
