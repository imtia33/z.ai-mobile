/**
 * [WAVE57 port] Render-only display filter for the user's chat bubble.
 * Ported from z.ai.windows src/lib/message-display.ts (wave 57) — see
 * analysis/A4-bubbles.md finding 1 (P0) + analysis/A16-bridge-artifacts.md F1.
 *
 * USER DIRECTIVE (wave 57, live session): "hide the bridge and upload
 * instructions from the users chat bubble. so that user can see their
 * prompt only. … just dont strip out of render. but they will be there in
 * the prompt."
 *
 * Mobile sees the SAME artifacts from both directions: histories authored
 * on the Windows app/web carry the bridge directive block (up to ~73 KB of
 * CLI source in legacy notes) and <!-- file-relay-note --> blocks, and
 * mobile's OWN send path appends the [attached-files-fallback] note to
 * every file-attached turn (app/(chat)/index.tsx → lib/file-fallback.ts).
 * The bubble must not display them; the agent still receives every byte.
 *
 * CONTRACT (the whole point):
 *   - RENDER-ONLY: string in → string out, pure. No storage, no wire, no
 *     persistence, no side effects. Only display paths may call this —
 *     never a send/regenerate/export path (mobile's send path must keep
 *     staging the fallback note byte-exact; the raw copy button copies the
 *     STORED bytes). Only the user bubble's render changes.
 *   - IDENTITY FAST PATH: artifact-free content (the overwhelming
 *     majority) returns the SAME string — memo comparisons stay stable
 *     (FlatList row memo compares message identity), nothing re-renders
 *     or re-measures.
 *   - BYTE GUARD: a gate hit without a match (a marker word quoted in
 *     prose) returns the input untouched — user text is never edited.
 *
 * RN-safe by construction: pure module, zero React/React-Native imports,
 * no 'use client' (that is Windows web-mode hygiene). The regexes use only
 * character classes, [\s\S], non-greedy *?, \n{0,2} and one lookahead —
 * all Hermes-supported (no lookbehind); they are copied BYTE-IDENTICAL
 * from the Windows sources so the two platforms can never drift.
 */

/* ── Bridge directive strip (INLINED — do NOT port bridge-instructions.ts) ──
 *
 * z.ai.windows src/lib/bridge-instructions.ts is Electron/IPC-heavy
 * (localStorage relay memory, window.zai coupling) and mobile runs no
 * bridges by mission. Only the strip subset below is needed here, inlined
 * verbatim. KEEP IN SYNC with z.ai.windows:
 *   src/lib/bridge-instructions.ts:117-133 (markers + the three regexes)
 *   src/lib/bridge-instructions.ts:830-835 (stripBridgeBlock)
 * — the same discipline Windows uses for its module-private literals. */

/** ONE full block (start → end, non-greedy) + up to the two glue newlines
 *  the injector appends. Global — a healthy draft carries exactly one. */
const BLOCK_RE =
  /<!-- agent-bridge-instructions[\s\S]*?<!-- \/agent-bridge-instructions -->\n{0,2}/g;

/** Damaged-block variants the strip must also catch, or a re-click would
 *  append a fresh block next to the husk (the duplicate bug):
 *  · the IM gateway HTML-escapes `-->` → the end marker becomes `--&gt;`;
 *  · a partial user edit can leave the start marker with NO end marker —
 *    that husk runs to the end of the draft. */
const BLOCK_RE_ESCAPED_END = /<!-- agent-bridge-instructions[\s\S]*?--&gt;\n{0,2}/g;
const BLOCK_RE_UNTERMINATED = /\n?<!-- agent-bridge-instructions[\s\S]*$/;

/** Remove the bridge block (and its glue newlines) from `text` — the
 *  display counterpart of Windows stripBridgeBlock (also strips the
 *  damaged variants: escaped end marker, unterminated husk). */
function stripBridgeBlock(text: string): string {
  return text
    .replace(BLOCK_RE, '')
    .replace(BLOCK_RE_ESCAPED_END, '')
    .replace(BLOCK_RE_UNTERMINATED, '');
}

/** [attached-files-fallback] … [/attached-files-fallback] — the upload
 * fallback note. lib/file-fallback.ts NOTE_OPEN/NOTE_CLOSE are
 * module-private there (same literals on both platforms); this literal
 * stays in sync — the same contract as the Windows copy. */
const FALLBACK_NOTE_RE = /\[attached-files-fallback\][\s\S]*?\[\/attached-files-fallback\]/g;

/** <!-- file-relay-note --> … <!-- /file-relay-note --> — the self-hosted
 * relay note for >50 MB files (built inline in the Windows ChatScreen
 * handleSend; inner spacing tolerated). Mobile never stages one but
 * renders cross-device histories that carry them. */
const RELAY_NOTE_RE = /<!--\s*file-relay-note\s*-->[\s\S]*?<!--\s*\/file-relay-note\s*-->/g;

/** True when the text carries (or may carry) any hidden artifact class —
 * the cheap gate for the identity fast path. A marker word quoted in
 * prose trips the gate, but the byte guard in displayUserText keeps the
 * text untouched. */
export function userTextHasArtifacts(content: string): boolean {
  const src = String(content ?? '');
  return (
    src.includes('<!-- agent-bridge-instructions') ||
    src.includes('[attached-files-fallback]') ||
    src.includes('file-relay-note')
  );
}

/** The user-bubble display text: the stored content minus the transport
 * artifacts, seams tidied (no triple blank lines, no trailing spaces).
 * RENDER-ONLY — see the module contract above. */
export function displayUserText(content: string): string {
  const src = String(content ?? '');
  if (!src) return src;
  if (!userTextHasArtifacts(src)) return src;
  const stripped = stripBridgeBlock(src)
    .replace(FALLBACK_NOTE_RE, '')
    .replace(RELAY_NOTE_RE, '');
  if (stripped === src) return src; // gate tripped, nothing matched — untouched
  return stripped
    .replace(/[ \t]+(?=\n)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
