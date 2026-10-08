#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
/* qa-port-wave.cjs — I20 QA harness for the Windows→Mobile port wave.
 *
 * Verifies the implementation wave's ported contracts against the SPEC
 * (analysis/A*.md + the orchestrator's pinned cross-agent contracts) with
 * PURE STATIC checks: fs + regex + extract-and-eval on source text.
 * NO emulator, NO npm install, NO react-native imports — a node binary is
 * the only dependency (the Windows qa-wNN.cjs contract, mirrored).
 *
 * Written to tolerate an in-flight tree: every check fails LOUDLY (with a
 * reason) rather than crashing when a file is missing or half-landed; the
 * suite is re-run by the orchestrator after the wave lands.
 *
 * Sections:
 *   A. DISPLAY FILTER     — lib/message-display.ts + bubble wiring (w57 port)
 *   B. CHAT ROBUSTNESS    — ongoing class + fresh-start family in the engine
 *   C. TRANSPORT          — workspace-api SSE framing + 0-timeout guard
 *   D. HIGHLIGHT          — semantic-tokens + markup.italic + langForFile
 *   E. BLOCKS             — fence guard / streaming hold-back / tool_call_id
 *   F. ICONS              — CubeIcon workspace glyph + docs-set additions
 *   G. NOTIFICATIONS      — lib/notifications.ts notifyRunFinished contract
 *   H. TOKENS             — workbenchAccent / overlay / SCRIM steps
 *   I. SAFETY             — verified-parity regression guards + RULES scan
 *   J. FILE-FALLBACK      — per-file curl download commands
 *   K. HISTORY            — showFullLoading gate + memoized HistoryRow
 *   L. WINDOWS GUARD      — ../z.ai.windows modified = icon files ONLY
 *   M. VERSION FLOOR      — 1.1.0 bump (WARN until the orchestrator lands it)
 *   N. HARNESS            — run-all registration self-check
 *
 * Prints `SUMMARY: <n> passed, <n> failed, <m> warned`; exit code 1 on any
 * FAILED check (warnings never fail the run).
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');                                  // z.ai-mobile
const WIN_ROOT = path.resolve(ROOT, '..', 'z.ai.windows');                // reference repo

let passed = 0;
let failed = 0;
let warned = 0;

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('  [PASS] ' + name);
  } else {
    failed++;
    console.log('[FAIL] ' + name + (detail ? ' — ' + detail : ''));
  }
}

/* WARN semantics: a failed expectation that is EXPECTED to be transient
 * (the orchestrator lands it after the wave). Counts as warned, never
 * fails the run, does not affect the exit code. */
function warnCheck(name, cond, detail) {
  if (cond) {
    passed++;
    console.log('  [PASS] ' + name);
  } else {
    warned++;
    console.log(' [WARN] ' + name + (detail ? ' — ' + detail : ''));
  }
}

function readRel(rel) {
  try {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
  } catch {
    return null;
  }
}

function readWin(rel) {
  try {
    return fs.readFileSync(path.join(WIN_ROOT, rel), 'utf8');
  } catch {
    return null;
  }
}

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function count(hay, needle) {
  return hay ? hay.split(needle).length - 1 : 0;
}

/* Strip JS comments (block + line) so comment TEXT that documents an API
 * or an old hex never trips a source-scan — only real code does. Line
 * comments are only stripped when `//` starts a token (preceded by line
 * start or whitespace), so `https://…` inside strings survives. */
function stripComments(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1');
}

/* Extract `const NAME = /…/flags;` regex SOURCES from a module's text and
 * eval them into live RegExp objects — the no-drift mirror (qa-w57
 * pattern): a source edit re-flows into the tests. */
function extractRegexes(srcText, names) {
  const out = {};
  for (const name of names) {
    const m = new RegExp('const ' + name + ' =\\s*(\\/[^\\n]+\\/[a-z]*);').exec(srcText);
    if (!m) throw new Error('regex const not found in source: ' + name);
    // eslint-disable-next-line no-eval
    out[name] = eval(m[1]);
  }
  return out;
}

/* ── recursive source walk for the RULES violations scan ── */
function walkSources(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkSources(p, out);
    else if (/\.(ts|tsx|js|jsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

/* ════════════════════════════ A. DISPLAY FILTER ════════════════════════════ */

function sectionA() {
  console.log('\n── A. display filter (wave-57 port: clean user bubbles) ──');
  const displaySrc = readRel('lib/message-display.ts');
  const bubbleSrc = readRel('components/chat/ChatMessageBubble.tsx');

  check('A1 lib/message-display.ts exists', displaySrc !== null,
    'file missing — display-filter port (A4 finding 1, P0) not landed');
  if (displaySrc === null) return;

  check('A2 exports displayUserText',
    /export function displayUserText\(|export const displayUserText\s*=/.test(displaySrc));
  check('A3 exports userTextHasArtifacts (gate for the identity fast path)',
    /export function userTextHasArtifacts\(|export const userTextHasArtifacts\s*=/.test(displaySrc));

  /* The three bridge-strip regexes must be present and BYTE-IDENTICAL to
   * z.ai.windows src/lib/bridge-instructions.ts (inlined per A4 RN-port
   * note 1 — never import the Electron-heavy module). */
  const winBridgeSrc = readWin('src/lib/bridge-instructions.ts');
  const winDisplaySrc = readWin('src/lib/message-display.ts');
  let mob = null;
  try {
    mob = extractRegexes(displaySrc,
      ['BLOCK_RE', 'BLOCK_RE_ESCAPED_END', 'BLOCK_RE_UNTERMINATED', 'FALLBACK_NOTE_RE', 'RELAY_NOTE_RE']);
  } catch (e) {
    check('A4 all five strip regexes extractable from the module', false, e.message);
  }
  if (mob) {
    check('A4a bridge strip regex BLOCK_RE present (full block)',
      /const BLOCK_RE =/.test(displaySrc));
    check('A4b bridge strip regex BLOCK_RE_ESCAPED_END present (IM-escaped end)',
      /const BLOCK_RE_ESCAPED_END =/.test(displaySrc));
    check('A4c bridge strip regex BLOCK_RE_UNTERMINATED present (husk to end)',
      /const BLOCK_RE_UNTERMINATED =/.test(displaySrc));
    if (winBridgeSrc) {
      let winb = null;
      try { winb = extractRegexes(winBridgeSrc, ['BLOCK_RE', 'BLOCK_RE_ESCAPED_END', 'BLOCK_RE_UNTERMINATED']); } catch { /* checked below */ }
      check('A5 bridge trio byte-identical to z.ai.windows bridge-instructions.ts (no drift)',
        !!winb &&
        mob.BLOCK_RE.source === winb.BLOCK_RE.source &&
        mob.BLOCK_RE_ESCAPED_END.source === winb.BLOCK_RE_ESCAPED_END.source &&
        mob.BLOCK_RE_UNTERMINATED.source === winb.BLOCK_RE_UNTERMINATED.source,
        winb ? 'regex sources diverged from the Windows reference' : 'Windows reference unreadable');
    } else {
      check('A5 windows bridge-instructions.ts readable (reference)', false, 'reference repo missing?');
    }
    if (winDisplaySrc) {
      let wind = null;
      try { wind = extractRegexes(winDisplaySrc, ['FALLBACK_NOTE_RE', 'RELAY_NOTE_RE']); } catch { /* below */ }
      check('A6 FALLBACK_NOTE_RE + RELAY_NOTE_RE byte-identical to Windows message-display.ts',
        !!wind &&
        mob.FALLBACK_NOTE_RE.source === wind.FALLBACK_NOTE_RE.source &&
        mob.RELAY_NOTE_RE.source === wind.RELAY_NOTE_RE.source,
        wind ? 'note/relay regex drifted' : 'Windows reference unreadable');
    }
    check('A7 identity fast path present (memo stability)',
      displaySrc.includes('if (!userTextHasArtifacts(src)) return src;'));
    check('A8 byte guard present (prose marker mention changes nothing)',
      displaySrc.includes('if (stripped === src) return src;'));
    const purity = ['localStorage', 'sessionStorage', 'fetch(', 'XMLHttpRequest', 'document.', 'window.'];
    const hits = purity.filter((p) => stripComments(displaySrc).includes(p));
    check('A9 purity: no storage/wire/DOM API in the module', hits.length === 0, 'found: ' + hits.join(','));

    /* Behavior — the no-drift mirror (qa-w57 layer B). */
    const mirrorStripBridge = (t) =>
      t.replace(mob.BLOCK_RE, '').replace(mob.BLOCK_RE_ESCAPED_END, '').replace(mob.BLOCK_RE_UNTERMINATED, '');
    const mirrorHasArtifacts = (t) =>
      t.includes('<!-- agent-bridge-instructions') ||
      t.includes('[attached-files-fallback]') ||
      t.includes('file-relay-note');
    const mirrorDisplay = (t) => {
      if (!t) return t;
      if (!mirrorHasArtifacts(t)) return t;
      const stripped = mirrorStripBridge(t).replace(mob.FALLBACK_NOTE_RE, '').replace(mob.RELAY_NOTE_RE, '');
      if (stripped === t) return t;
      return stripped.replace(/[ \t]+(?=\n)/g, '').replace(/\n{3,}/g, '\n\n').trim();
    };
    const DIRECTIVE = [
      '<!-- agent-bridge-instructions (directive-only bootstrap; do not repeat) -->',
      '```bridge-pair',
      'chat-id: b46b1829-test',
      '---',
      'Bridge bootstrap — start the hub.',
      '```',
      '<!-- /agent-bridge-instructions -->'
    ].join('\n');
    const USER_TEXT = ['ok', 'on the latest version.', 'and installing it again and again seems tedious'].join('\n');
    const FALLBACK = [
      '[attached-files-fallback]',
      'If the attached files did not arrive, download them:',
      'download: curl -L --fail -o "kit.zip" "https://example.com/kit.zip"',
      '[/attached-files-fallback]'
    ].join('\n');
    check('A10 real shape (directive+text+fallback) → user text only, byte-exact',
      mirrorDisplay(DIRECTIVE + '\n\n' + USER_TEXT + '\n\n' + FALLBACK + '\n') === USER_TEXT);
    check('A11 artifacts-only → empty (the placeholder case)',
      mirrorDisplay(DIRECTIVE + '\n\n') === '');
    const plain = 'just a normal message\nsecond line';
    check('A12 artifact-free → identity (fast path)', mirrorDisplay(plain) === plain);
    const prose = 'I will mention file-relay-note and [attached-files-fallback] in prose';
    check('A13 marker words in prose → byte-identical (byte guard)', mirrorDisplay(prose) === prose);
    check('A14 unterminated husk hides to the end',
      mirrorDisplay('before\n<!-- agent-bridge-instructions\nhusk') === 'before');
    check('A15 gateway-escaped end marker stripped',
      mirrorDisplay('x<!-- agent-bridge-instructions\nbody\n--&gt;\ny') === 'xy');
    const relay = 'a\n<!-- file-relay-note -->\n- "big.bin" (self-hosted, public): https://x/y\n<!-- /file-relay-note -->\nb';
    check('A16 relay note stripped', mirrorDisplay(relay) === 'a\n\nb');
    check('A17 seam tidy: no triple blank lines, trimmed',
      mirrorDisplay('top\n\n' + FALLBACK + '\n\n\nbottom') === 'top\n\nbottom');
  }

  /* Bubble wiring — displayUserText rendered, raw path GONE. */
  check('A18 ChatMessageBubble imports displayUserText',
    !!bubbleSrc && /import\s*\{[^}]*displayUserText[^}]*\}\s*from\s*['"][^'"]*lib\/message-display['"]/.test(bubbleSrc));
  check('A19 displayContent memo on message.content',
    !!bubbleSrc && /const displayContent = useMemo\(\(\) => displayUserText\(message\.content\)/.test(bubbleSrc));
  check('A20 the raw-content render path is GONE (no >{message.content}< text child)',
    !!bubbleSrc && !/>\s*\{message\.content\}\s*</.test(bubbleSrc),
    'raw message.content still rendered as a text child');
  check('A21 artifacts-only placeholder present ("Bridge instructions sent")',
    !!bubbleSrc && count(bubbleSrc, 'Bridge instructions sent') >= 1);
  check('A22 artifacts-only gate wired (contentHiddenOnly-style check)',
    !!bubbleSrc && /contentHiddenOnly|displayContent\.length === 0/.test(bubbleSrc));
}

/* ═══════════════════════════ B. CHAT ROBUSTNESS ═══════════════════════════ */

function sectionB() {
  console.log('\n── B. chat robustness (ongoing class + wave-48 fresh-start family) ──');
  const apiSrc = readRel('lib/chat-api.ts');
  const idxSrc = readRel('app/(chat)/index.tsx');

  check('B1 lib/chat-api.ts exports isMessageOngoingRejection',
    !!apiSrc && /export function isMessageOngoingRejection\(|export const isMessageOngoingRejection\s*=/.test(apiSrc),
    'classifier missing — the double-send poison (A2 #1, P0) is unguarded');

  /* The two classifier regexes must be byte-identical to Windows (A2 #1). */
  const winApiSrc = readWin('src/lib/chat-api.ts');
  if (apiSrc && /const ONGOING_CODE_RE =/.test(apiSrc)) {
    try {
      const mob = extractRegexes(apiSrc, ['ONGOING_CODE_RE', 'ONGOING_TEXT_RE']);
      let win = null;
      if (winApiSrc) { try { win = extractRegexes(winApiSrc, ['ONGOING_CODE_RE', 'ONGOING_TEXT_RE']); } catch { /* below */ } }
      check('B2 ONGOING_CODE_RE/ONGOING_TEXT_RE byte-identical to Windows chat-api.ts',
        !!win && mob.ONGOING_CODE_RE.source === win.ONGOING_CODE_RE.source &&
        mob.ONGOING_TEXT_RE.source === win.ONGOING_TEXT_RE.source,
        win ? 'classifier regexes drifted from the Windows reference' : 'Windows reference unreadable');
    } catch (e) {
      check('B2 ONGOING_CODE_RE/ONGOING_TEXT_RE extractable', false, e.message);
    }
  } else {
    check('B2 ONGOING_CODE_RE/ONGOING_TEXT_RE present in chat-api.ts', false,
      'const ONGOING_CODE_RE not found');
  }

  check('B3 SSECallbacks declares onMessageOngoing',
    !!apiSrc && /onMessageOngoing\?\s*:\s*\(code: string, message: string\) => void/.test(apiSrc),
    'no onMessageOngoing slot in SSECallbacks (A2 #2)');
  check('B4 classifier consulted at BOTH failure sites (fail() + handleSSEEvent)',
    !!apiSrc && count(apiSrc, 'isMessageOngoingRejection(') >= 3,
    'got ' + count(apiSrc || '', 'isMessageOngoingRejection(') + ' occurrences (need def + 2 routing sites)');

  /* fetchRunningTasks: 401 must fall through to `null` (truth unknown);
   * only the guest 403 is a definitive empty list (A2 #8, P0). */
  const frt = apiSrc || '';
  check('B5 fetchRunningTasks 401 → null (403-only returns [])',
    /if \(status === 403\) return \[\];/.test(frt) &&
    !/status === 403 \|\| status === 401/.test(frt) &&
    /return null;/.test(frt),
    'still treats 401 as a definitive [] — can settle LIVE turns (A2 #8)');

  const idx = idxSrc || '';
  check('B6 NEW_CHAT_BUSY_RETRY_CAP present (new-chat budget, A2 #7)',
    /NEW_CHAT_BUSY_RETRY_CAP/.test(idx));
  check('B7 resendPreFlight present (server-truth gate before ANY resend, A2 #5)',
    /resendPreFlight/.test(idx));
  check('B8 resumeOrRestartTurn present (quiet-close restart split, A2 #6)',
    /resumeOrRestartTurn/.test(idx));
  check('B9 sawStreamLife present (lived vs never-started split, A2 #6)',
    /sawStreamLife/.test(idx));
  check('B10 markFirstAnswerSeen called in the engine (I19→I1 contract)',
    /markFirstAnswerSeen\s*\(/.test(idx));
  check('B11 notifyRunFinished called in the engine (I2→I1 contract)',
    /notifyRunFinished\s*\(/.test(idx));
  check('B12 StreamLoader imported in the engine (I18→I1 contract)',
    /import\s+StreamLoader\s+from/.test(idx) && /<StreamLoader/.test(idx));
  check('B13 busy-retry delay corrected to 10 s (WAVE47 spec fix, A2 #13)',
    /BUSY_RETRY_DELAY_MS = 10_000/.test(idx),
    'BUSY_RETRY_DELAY_MS not 10_000 (old 7 s transcription slip)');
}

/* ═════════════════════════════ C. TRANSPORT ═══════════════════════════════ */

function sectionC() {
  console.log('\n── C. transport (workspace-api SSE framing + 0-timeout guard) ──');
  const src = readRel('components/workbench/workspace-api.ts');
  if (src === null) {
    check('C0 components/workbench/workspace-api.ts readable', false, 'file missing');
    return;
  }
  /* SSE framing must tolerate `data:<json>` (no space) — an exact-space
   * match silently dropped every event of a space-less build (A10 #1). */
  const tolerant = /startsWith\('data:'\)/.test(src) && /slice\(5\)/.test(src) && /\.trim\(\)/.test(src);
  const exactSpace = /startsWith\('data: '\)/.test(src);
  check('C1 SSE split tolerates space-less data: lines (startsWith + slice(5).trim())',
    tolerant && !exactSpace,
    exactSpace ? "still requires the exact 'data: ' prefix" : 'tolerant framing not found');
  check('C2 authedFetch guards timeoutMs > 0 (0 = no timer, never a 0 ms abort)',
    /timeoutMs > 0 \? setTimeout/.test(src),
    'unconditional setTimeout abort arms a 0 ms timer against the up-SSE (A10 #2)');
  check('C3 403 hard-stop releases the reader',
    /reader\.cancel\(\)/.test(src), 'missing void reader.cancel() (A10 #3)');
}

/* ═════════════════════════════ D. HIGHLIGHT ═══════════════════════════════ */

function sectionD() {
  console.log('\n── D. highlight (semantic tokens + markup.italic + langForFile) ──');
  const semSrc = readRel('lib/semantic-tokens.ts');
  const hiSrc = readRel('lib/highlight.ts');

  check('D1 lib/semantic-tokens.ts exists (wave-58 port, A5 #1)',
    semSrc !== null, 'file missing — semantic approximation not landed');
  check('D2 exports applySemanticApproximation',
    !!semSrc && /export function applySemanticApproximation\(|export const applySemanticApproximation\s*=/.test(semSrc));
  check('D3 exports syntaxSegments (diff-merge helper rides along)',
    !!semSrc && /export function syntaxSegments\(|export const syntaxSegments\s*=/.test(semSrc));
  check('D4 lib/highlight.ts wires applySemanticApproximation into the tokenize path',
    !!hiSrc && /from ['"][^'"]*semantic-tokens['"]/.test(hiSrc) &&
    /applySemanticApproximation\(/.test(hiSrc),
    'import or call missing — every consumer misses the fix (A5 #3)');
  check('D5 lib/highlight.ts exports langForFile (I5→I8 contract)',
    !!hiSrc && /export function langForFile\(|export const langForFile\s*=/.test(hiSrc));
  check('D6 markup.italic fix present, dark table (#C586C0)',
    !!hiSrc && hiSrc.includes('markup.italic') && hiSrc.includes("'#C586C0'"));
  check('D7 markup.italic fix present, light table (#800080)',
    !!hiSrc && hiSrc.includes("'#800080'"),
    'MARKUP_ITALIC_FIX_LIGHT missing (future-proofing for scheme-aware switch)');
  check('D8 markup.italic constants byte-identical to Windows shiki-shared.ts',
    !!hiSrc &&
    hiSrc.includes("{ scope: 'markup.italic', settings: { fontStyle: 'italic', foreground: '#C586C0' } }") &&
    hiSrc.includes("{ scope: 'markup.italic', settings: { fontStyle: 'italic', foreground: '#800080' } }"),
    'fix-rule object literals drifted from the Windows reference');
}

/* ═══════════════════════════════ E. BLOCKS ════════════════════════════════ */

function sectionE() {
  console.log('\n── E. blocks engine (fence guard + streaming hold-back + tool_call_id) ──');
  const src = readRel('lib/blocks.ts');
  if (src === null) {
    check('E0 lib/blocks.ts readable', false, 'file missing');
    return;
  }
  check('E1a fence guard: FenceSpan + FENCE_LINE_RE + collectFenceSpans + fenceSpanAt present',
    /interface FenceSpan/.test(src) && /const FENCE_LINE_RE =/.test(src) &&
    /function collectFenceSpans\(/.test(src) && /function fenceSpanAt\(/.test(src));
  check('E1b BOTH token walkers consult the fence guard (scanner + reasoning strip)',
    count(src, 'collectFenceSpans(content)') >= 2,
    'got ' + count(src, 'collectFenceSpans(content)') + ' consults (need 2)');
  check('E2a streaming hold-back: incomplete <glm_block … held, not leaked',
    /if \(openEnd === -1 \|\| closeAt === -1\) \{[\s\S]{0,600}?\bbreak;/.test(src),
    'an unclosed glm_block still leaks raw tag text mid-stream (A15 4b)');
  check('E2b streaming hold-back: unclosed <details open tag held',
    /indexOf\('>', next\);[\s\S]{0,120}?if \(openEnd === -1\) \{[\s\S]{0,500}?\bbreak;/.test(src),
    'raw <details text still leaks (A15 4b)');
  check('E2c streaming placeholder: reasoning body renders done:false while open',
    /done: closeAt === -1 \? false/.test(src),
    'no streaming placeholder segment for an unclosed reasoning block');
  check('E3 tool_call_id-keyed pairing (W3-SHIM): results matched by call id across blocks',
    /findIndex\(\s*\(c\)\s*=>\s*c\?\s*\.\s*id\s*===\s*callId\s*\)/.test(src) &&
    /meta\.tool_call_id/.test(src),
    'tool_response still paired by arrival order (parallel calls corrupt states, A15 5)');
}

/* ═══════════════════════════════ F. ICONS ════════════════════════════════ */

function sectionF() {
  console.log('\n── F. icons (cube workspace glyph + docs-set additions) ──');
  const headerSrc = readRel('components/chat/ChatHeader.tsx');
  const iconsSrc = readRel('components/icons/amplify-icons.tsx');

  check('F1 ChatHeader renders CubeIcon (user directive: workspace button)',
    !!headerSrc && /<CubeIcon/.test(headerSrc) &&
    /import\s*\{[^}]*CubeIcon[^}]*\}\s*from\s*['"][^'"]*amplify-icons['"]/.test(headerSrc),
    'workspace button still renders the old glyph');
  check('F2 "</>" text glyph GONE from ChatHeader',
    !!headerSrc && !headerSrc.includes("{'</>'}"),
    "literal '</>' text glyph still present");
  const exports = ['CubeIcon', 'SlidersIcon', 'ChatModeIcon', 'GitIcon', 'DownloadIcon'];
  for (const name of exports) {
    check('F3 amplify-icons exports ' + name,
      !!iconsSrc && new RegExp('export function ' + name + '\\(|export const ' + name + '\\s*=').test(iconsSrc));
  }
  check('F4 cube path data is the verbatim ant-design cube (contains "m709.6 210")',
    !!iconsSrc && iconsSrc.includes('m709.6 210'),
    'the 1024-viewBox cube path from the user\'s SVG set is not byte-present');
}

/* ═════════════════════════════ G. NOTIFICATIONS ═══════════════════════════ */

function sectionG() {
  console.log('\n── G. notifications (turn-done local notification, mission-critical) ──');
  const notifSrc = readRel('lib/notifications.ts');
  const pkgSrc = readRel('package.json');
  const appJsonSrc = readRel('app.json');
  const idxSrc = readRel('app/(chat)/index.tsx');

  check('G1 lib/notifications.ts exists', notifSrc !== null,
    'file missing — zero notifications is the #1 mobile-mission gap (A3 F11)');
  check('G2 exports notifyRunFinished (I2→I1 pinned contract)',
    !!notifSrc && /export (?:async )?function notifyRunFinished\(|export const notifyRunFinished\s*=/.test(notifSrc));
  check('G3 copy contract: "Agent run finished" / "Your response is ready." (Windows-verbatim)',
    !!notifSrc && notifSrc.includes('Agent run finished') && notifSrc.includes('Your response is ready.'));
  check('G4 uses expo-notifications (local scheduling)',
    !!notifSrc && /from ['"]expo-notifications['"]/.test(notifSrc));
  check('G5 focus gate: AppState !== \'active\' suppression (the Slack rule)',
    !!notifSrc && /AppState/.test(notifSrc) && /'active'/.test(notifSrc),
    'no AppState focus gate — would ping while the user is looking at the app');

  let pkg = null;
  try { pkg = JSON.parse(pkgSrc || 'null'); } catch { /* below */ }
  check('G6 package.json declares expo-notifications',
    !!pkg && !!pkg.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, 'expo-notifications'));

  let appJson = null;
  try { appJson = JSON.parse(appJsonSrc || 'null'); } catch { /* below */ }
  const plugins = appJson && Array.isArray(appJson.expo && appJson.expo.plugins) ? appJson.expo.plugins : [];
  const reg = plugins.some((p) => (typeof p === 'string' && p === 'expo-notifications') ||
    (Array.isArray(p) && p[0] === 'expo-notifications'));
  check('G7 app.json registers the expo-notifications plugin', reg,
    'plugins array: ' + JSON.stringify(plugins.map((p) => (Array.isArray(p) ? p[0] : p))));

  check('G8 engine calls notifyRunFinished (settle-path wiring)',
    !!idxSrc && /notifyRunFinished\s*\(/.test(idxSrc));
}

/* ═══════════════════════════════ H. TOKENS ════════════════════════════════ */

function sectionH() {
  console.log('\n── H. theme tokens (workbenchAccent / overlay / SCRIM steps) ──');
  const src = readRel('constants/tokens.ts');
  if (src === null) {
    check('H0 constants/tokens.ts readable', false, 'file missing');
    return;
  }
  check('H1 dark workbenchAccent re-pinned to VS Code Modern #0078D4',
    src.includes("workbenchAccent: '#0078D4'"),
    'dark colors.workbenchAccent not #0078D4 (A14 #1)');
  check('H2 light workbenchAccent re-pinned to #005FB8',
    src.includes("workbenchAccent: '#005FB8'"),
    'light colors.workbenchAccent not #005FB8 (A14 #1)');
  check('H3 alpha base for workbenchAccent follows (#0078D4)',
    /generateAlphaPalette\('#0078D4'\)/.test(src),
    'alpha.workbenchAccent base not #0078D4');
  check('H4 old #4099FF workbench accent fully gone from tokens.ts (code, not comments)',
    !stripComments(src).includes('#4099FF'), 'stale #4099FF still present in code');
  check('H5 dark overlay elevated to #2E2E31 (modals lift off the page)',
    src.includes("overlay: '#2E2E31'"),
    'colors.dark.overlay not #2E2E31 (A14 #3)');

  /* SCRIM_35/SCRIM_55 are consumed (ChatInputBar:152-153, CaptchaModal:70-71)
   * via generateAlphaPalette(...)[35]/[55] — undefined until the step list
   * grows the two steps (A8 #5). Extract-and-eval the REAL step list. */
  try {
    const m = /\[([0-9,\s]+)\]\.reduce/.exec(src);
    if (!m) throw new Error('step list not found');
    // eslint-disable-next-line no-eval
    const steps = eval('[' + m[1] + ']');
    check('H6 SCRIM_35/SCRIM_55 defined (alpha step list includes 35 and 55)',
      steps.includes(35) && steps.includes(55),
      'step list lacks 35/55 — both scrim constants stay undefined (A8 #5)');
  } catch (e) {
    check('H6 SCRIM_35/SCRIM_55 defined (step list extractable)', false, e.message);
  }
}

/* ═════════════════════════════ I. SAFETY (regression guards) ══════════════ */

function sectionI() {
  console.log('\n── I. safety (verified-parity guards + RULES violations scan) ──');
  const idxSrc = readRel('app/(chat)/index.tsx');
  const idx = idxSrc || '';

  /* The verified-parity items from A2 — they must NOT have been regressed
   * by the robustness port touching the same 4.2k-line engine file. */
  check('I1 completion_version v2 protocol markers intact (persist gates)',
    idx.includes('persistTurn skipped: completion_version 2') &&
    idx.includes('persistBeforeClear skipped: completion_version 2') &&
    idx.includes("chat.completion_version === '1' || chat.completion_version === '2'"),
    'a v2-protocol marker vanished — regression in the server-owned-persistence gate');
  check('I2 persistBeforeClear intact (mid-stream-switch capture)',
    /const persistBeforeClear = useCallback\(/.test(idx));
  check('I3 workspace-up gating intact (upWorkspace before every agent completions)',
    /import\s*\{[^}]*\bupWorkspace\b[^}]*\}\s*from\s*['"][^'"]*workspace-api['"]/.test(idx) &&
    /import\s*\{[^}]*\bWORKSPACE_SCENES\b[^}]*\}\s*from/.test(idx) &&
    idx.includes('WORKSPACE_SCENES.includes('),
    'the afe89f9-parity up-gate markers are gone');

  /* RULES.md violations scan over app source. */
  const srcDirs = ['app', 'components', 'lib', 'hooks', 'types'].map((d) => path.join(ROOT, d));
  const files = srcDirs.flatMap((d) => walkSources(d, []));
  const herouiSheet = [];
  const statusBar = [];
  for (const f of files) {
    let txt;
    try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(ROOT, f);
    for (const line of txt.split('\n')) {
      if (line.includes('heroui-native') && line.includes('BottomSheet')) herouiSheet.push(rel);
      if (line.includes("expo-status-bar")) statusBar.push(rel);
    }
  }
  check('I4 RULES §4.5: no BottomSheet imported from heroui-native anywhere',
    herouiSheet.length === 0, 'violations: ' + [...new Set(herouiSheet)].join(', '));
  check('I5 RULES §2: no expo-status-bar imports in app code',
    statusBar.length === 0, 'violations: ' + [...new Set(statusBar)].join(', '));
}

/* ═════════════════════════════ J. FILE-FALLBACK ═══════════════════════════ */

function sectionJ() {
  console.log('\n── J. file-fallback note (per-file curl download commands) ──');
  const src = readRel('lib/file-fallback.ts');
  check('J1 note builder carries per-file "curl -L --fail -o" download lines',
    !!src && count(src, 'curl -L --fail -o') >= 2 &&
    src.includes('download: curl -L --fail -o'),
    'the note still sends bare URLs — the agent gets the WHERE, not the HOW (A15 #14)');
  check('J2 auth variant carries the Cookie header hint (-H "Cookie: token=…")',
    !!src && src.includes('-H "Cookie: token='),
    'auth-required entries lack the header hint');
}

/* ═══════════════════════════════ K. HISTORY ═══════════════════════════════ */

function sectionK() {
  console.log('\n── K. history drawer (loading gate + row memoization) ──');
  const drawerSrc = readRel('components/history/ChatHistoryDrawer.tsx');
  const rowSrc = readRel('components/history/HistoryRow.tsx');
  check('K1 showFullLoading gate present (background refresh keeps rows visible)',
    !!drawerSrc && count(drawerSrc, 'showFullLoading') >= 2,
    'full-area spinner still replaces the list on every loading state (A9 #1)');
  check('K2 React.memo(HistoryRow) with custom comparator present',
    !!rowSrc && /export const HistoryRow = (?:React\.)?memo\(/.test(rowSrc),
    'HistoryRow is still a plain function — every row re-renders on menu open (A9 #4)');
}

/* ═════════════════════════ L. WINDOWS ICON-ONLY GUARD ═════════════════════ */

function sectionL() {
  console.log('\n── L. windows repo guard (icon updates ONLY — user directive) ──');
  const ALLOWED = new Set([
    'src/components/icons/amplify-icons.tsx',
    'src/components/chat/ChatHeader.tsx',
    'src/components/chat/ChatInputBar.tsx',
  ]);
  const r = spawnSync('git', ['-C', WIN_ROOT, 'status', '--porcelain'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    check('L1 git status of ../z.ai.windows readable', false,
      'git failed: ' + (r.error ? r.error.message : 'exit ' + r.status));
    return;
  }
  const lines = (r.stdout || '').split('\n').filter(Boolean);
  const violations = [];
  const iconHits = [];
  for (const line of lines) {
    const raw = line.slice(3).trim();                       // strip XY status
    const paths = raw.split(' -> ');                        // renames: old + new
    for (const p of paths) {
      const norm = p.trim().replace(/"(.*)"/, '$1');
      if (ALLOWED.has(norm)) iconHits.push(norm);
      else violations.push(line);
    }
  }
  check('L1 windows tree modifies ONLY the three icon files (or is clean)',
    violations.length === 0,
    'ILLEGAL WINDOWS EDITS (user directive: icon updates only): ' + violations.join(' | '));
  console.log('        (icon files currently modified: ' +
    (iconHits.length ? [...new Set(iconHits)].join(', ') : 'none yet — wave not landed') + ')');
}

/* ═════════════════════════════ M. VERSION FLOOR ═══════════════════════════ */

function versionAtLeast(v, want) {
  const a = String(v || '').split('.').map(Number);
  return a[0] > want[0] || (a[0] === want[0] && a[1] >= want[1]);
}

function sectionM() {
  console.log('\n── M. version floor (orchestrator bumps to 1.1.0 after the wave) ──');
  let pkg = null;
  let appJson = null;
  try { pkg = JSON.parse(readRel('package.json') || 'null'); } catch { /* below */ }
  try { appJson = JSON.parse(readRel('app.json') || 'null'); } catch { /* below */ }
  warnCheck('M1 package.json version >= 1.1.0',
    versionAtLeast(pkg && pkg.version, [1, 1, 0]), 'got ' + (pkg ? pkg.version : '?'));
  warnCheck('M2 app.json expo.version >= 1.1.0',
    versionAtLeast(appJson && appJson.expo && appJson.expo.version, [1, 1, 0]),
    'got ' + (appJson && appJson.expo ? appJson.expo.version : '?'));
  warnCheck('M3 package.json / app.json versions agree',
    !!pkg && !!appJson && appJson.expo && pkg.version === appJson.expo.version,
    'the two version locations must never diverge (A20 §4.1)');
}

/* ═══════════════════════════ N. HARNESS SELF-CHECK ════════════════════════ */

function sectionN() {
  console.log('\n── N. harness (run-all registration) ──');
  const runAllSrc = readRel('scripts/qa-run-all.cjs');
  check('N1 scripts/qa-run-all.cjs exists and registers qa-port-wave.cjs',
    !!runAllSrc && runAllSrc.includes('qa-port-wave.cjs'));
}

/* ═════════════════════════════════ main ══════════════════════════════════ */

function main() {
  console.log('qa-port-wave.cjs — Windows→Mobile port wave QA (static, node-only)');
  console.log('mobile: ' + ROOT + '\nwindows: ' + WIN_ROOT);

  const sections = [
    ['A', sectionA], ['B', sectionB], ['C', sectionC], ['D', sectionD],
    ['E', sectionE], ['F', sectionF], ['G', sectionG], ['H', sectionH],
    ['I', sectionI], ['J', sectionJ], ['K', sectionK], ['L', sectionL],
    ['M', sectionM], ['N', sectionN],
  ];
  for (const [, fn] of sections) {
    try {
      fn();
    } catch (e) {
      // A crashing section must fail LOUDLY, never silently green.
      check('section ' + fn.name + ' executed without internal error', false,
        e && e.message ? e.message : String(e));
    }
  }

  console.log('\nSUMMARY: ' + passed + ' passed, ' + failed + ' failed, ' + warned + ' warned');
  process.exit(failed ? 1 : 0);
}

main();
