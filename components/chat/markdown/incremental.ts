/**
 * incremental.ts — [WAVE67-CPU] frozen-prefix incremental streaming parse.
 * Mobile port of the Windows zai-windows/src/components/chat/markdown/
 * incremental.ts (verified there by 59 adversarial equivalence suites vs the
 * full-string pipeline; this file is the same state machine minus the
 * Windows-only code-refs/code-targets walk — the mobile renderer has no
 * code-block "Open in editor" targets).
 *
 * WHY: WAVE66 made the React side cheap (per-block memo + sig fast path) but
 * every stream flush still ran the FULL repair+parse pipeline over the whole
 * message: remend O(n) + closeDisplayMath O(n) + parseBlocks O(n) with all
 * fresh allocations, n = everything streamed so far. Per-flush cost grew with
 * answer length — the remaining architectural gap vs the web's ~1%.
 *
 * WHAT: while a message streams (append-only growth), everything before the
 * last safe boundary is FROZEN: parsed once, its Block objects kept by
 * identity. Each flush only repairs + parses the tail (the block currently
 * growing). Per-flush cost drops from O(total message) to O(new tokens).
 *
 * ─── EXACT-EQUIVALENCE CONTRACT (same proof as the Windows port) ──────────
 *
 * The full pipeline is:  blocks(full) = parseBlocks(closeDisplayMath(
 * remend(full, {linkMode:'text-only'}))).  We split `full = seg + tail` at a
 * blank line and claim parseFrozen(seg) ++ parseTail(tail) produces the SAME
 * Block[] as blocks(full), under four guards:
 *
 * G1 (clean scanner state at the cut). The line scanner tracks exactly what
 *    parseBlocks/closeDisplayMath track: fences (FENCE_RE opens, only
 *    FENCE_CLOSE_RE closes), `$$` parity OUTSIDE fences (closeDisplayMath's
 *    own counting — including inside \[...\] blocks, mirroring it verbatim),
 *    and open `\[` display math. A cut happens only where inFence=false,
 *    parity=0, bracket=false ⇒ the segment cannot end inside a fence or math
 *    block, and closeDisplayMath(seg) === seg.
 *
 * G2 (remend repair classification). remend's handlers are: (a) end-anchored
 *    closers — bold/italic/code/strike/KaTeX append synthesized closers at
 *    end-of-input only; (b) end-anchored strippers — links/htmlTags remove
 *    unclosed constructs that extend to end-of-input; (c) prefix-stable
 *    position-global escapes — singleTilde (`5~10` → `5\~10`) and
 *    comparisonOperators (`1. >5` → `1. \>5`) transform position p using
 *    only text ≤ p. A commit is allowed when remend(seg) is EITHER the
 *    identity OR differs solely by inserted `\` before `~`/`>` (escape-only
 *    — the same escapes land at the same positions in remend(full), so
 *    committing the REPAIRED text is exact). Any other modification means an
 *    end-anchored repair fired at seg's end — the cut is refused and the
 *    region stays in the tail (always parsed full-equivalent). The same
 *    argument covers remend's internal codespan state: an open ` span
 *    straddling the cut forces an odd tick count, which fires the
 *    end-anchored inline-code append → refused; a passing cut therefore
 *    never straddles a codespan.
 *
 * G3 (parseBlocks prefix property). parseBlocks is a line grammar whose only
 *    construct that can ABSORB text across a blank line is a list (blank +
 *    list-marker/indented line continues it — parseBlocks' one-line
 *    lookahead). Everything else terminates hard at a blank line; fences and
 *    math are excluded by G1. Enforced by a cheap raw-line check plus the
 *    parsed-last-block authority check, mirroring parseBlocks' lookahead
 *    regexes exactly.
 *
 * G4 (tail equivalence). The tail is repaired + parsed by the same pipeline
 *    the full string would take: remend's end-anchored repairs land at the
 *    tail's end == the full string's end; closeDisplayMath(tail) parity ==
 *    full parity (the segment contributed 0 by G1); parseBlocks(tail) starts
 *    at a block boundary. The one context-sensitive case — remend's
 *    block-KaTeX closer choosing "$$" vs "\n$$" from the FIRST "$$" of the
 *    whole string — is handled by KATEX_SEED below. On stream settle the
 *    renderer runs the FULL pipeline once more (streaming=false path), so
 *    the final render is bit-exact regardless of any transient.
 *
 * The frozen Block objects keep their identity across flushes, which is what
 * lets BlockView's memo comparator (blockEq sig fast path) and CodeBlock's
 * own memo hold for the whole stable prefix.
 */

import remend from 'remend';

import {
  BLANK_RE,
  FENCE_CLOSE_RE,
  FENCE_RE,
  LIST_RE,
  MATH_BRACKET_OPEN_RE,
  MATH_BRACKET_SINGLE_RE,
  closeDisplayMath,
  parseBlocks,
  type Block,
} from './parser';

// ─── Frozen-prefix state machine ───────────────────────────────────────────

interface ScanState {
  /** Offset of the first not-yet-processed line start. Lines are processed
   *  only once complete (a trailing line without \n may still grow). */
  pos: number;
  inFence: boolean;
  /** `$$` parity outside fences — mirrors closeDisplayMath's counter. */
  parity: 0 | 1;
  /** Inside an open `\[ ... \]` display-math block (parseBlocks semantics:
   *  MATH_BRACKET_SINGLE_RE is complete in one line, MATH_BRACKET_OPEN_RE
   *  opens until a line containing `\]`). */
  bracket: boolean;
}

interface FreezeCandidate {
  /** Offset of the blank line's start — the segment ends right before it. */
  offset: number;
  /** The line immediately after the blank (parseBlocks' list lookahead), or
   *  null while the blank is the last complete line (EOF — unknown yet). */
  nextLine: string | null;
}

export interface IncrementalParseState {
  /** Last content this state processed (idempotency for same-content
   *  re-renders — React StrictMode double-render, concurrent discards). */
  lastContent: string;
  /** Blocks result for lastContent (frozen ++ tail). */
  lastBlocks: Block[];
  /** Offset into the content where the frozen region ends (block boundary,
   *  always the start of a blank line or 0). */
  frozenEnd: number;
  /** Committed blocks — identity-stable FOREVER (the whole point). */
  frozenBlocks: Block[];
  /** [WAVE67 katex-context] True when the frozen region contains a RAW "$$"
   *  substring — remend's block-KaTeX closer picks its append branch from
   *  the FIRST "$$" of the whole string (see KATEX_SEED). */
  frozenHasDollar: boolean;
  /** Line scanner (persists across flushes — O(new lines) per flush). */
  scan: ScanState;
  /** Blank-line cut candidates at/after frozenEnd, in document order. */
  candidates: FreezeCandidate[];
}

export interface IncrementalResult {
  state: IncrementalParseState;
  blocks: Block[];
}

/** Cap remend identity attempts per flush — pathological content (an
 *  unclosed `**` early in a long tail) must not turn the commit loop into a
 *  quadratic scan. Real streams need 0-1 attempts. */
const MAX_REMEND_ATTEMPTS_PER_FLUSH = 3;

function createEmptyState(): IncrementalParseState {
  return {
    lastContent: '',
    lastBlocks: [],
    frozenEnd: 0,
    frozenBlocks: [],
    frozenHasDollar: false,
    scan: { pos: 0, inFence: false, parity: 0, bracket: false },
    candidates: [],
  };
}

/** closeDisplayMath's $$ counter for one line (verbatim semantics: escaped
 *  `\$\$` skipped, occurrences overlap-skipped by +2). */
function countLineDollars(scan: ScanState, line: string): void {
  for (let c = line.indexOf('$$'); c !== -1; c = line.indexOf('$$', c + 2)) {
    if (line[c - 1] !== '\\') scan.parity = (scan.parity ^ 1) as 0 | 1;
  }
}

/** Process ONE complete line at `offset`, updating scanner state and
 *  recording freeze candidates (see G1/G3 in the file header). */
function processLine(state: IncrementalParseState, line: string, offset: number): void {
  const scan = state.scan;

  // Fill the pending candidate's nextLine (parseBlocks' one-line lookahead).
  // Candidates are recorded after the fill, so the "last element" during the
  // fill is always the candidate whose blank immediately precedes this line.
  const pending = state.candidates[state.candidates.length - 1];
  if (pending && pending.nextLine === null) pending.nextLine = line;

  if (scan.inFence) {
    if (FENCE_CLOSE_RE.test(line)) scan.inFence = false;
    return;
  }
  if (scan.bracket) {
    // closeDisplayMath does NOT track bracket math — its $$ counter keeps
    // counting inside \[...\] (quirk mirrored for equivalence, G1).
    countLineDollars(scan, line);
    if (line.indexOf('\\]') !== -1) scan.bracket = false;
    return;
  }
  if (FENCE_RE.test(line)) {
    scan.inFence = true;
    return;
  }
  countLineDollars(scan, line);
  if (MATH_BRACKET_SINGLE_RE.test(line)) return; // complete one-liner
  if (MATH_BRACKET_OPEN_RE.test(line)) {
    scan.bracket = true;
    return;
  }
  if (scan.parity === 0 && BLANK_RE.test(line)) {
    state.candidates.push({ offset, nextLine: null });
  }
}

/** Scan the region of newly COMPLETE lines (up to the last \n). O(new). */
function scanNewLines(state: IncrementalParseState, content: string): void {
  const hardEnd = content.lastIndexOf('\n') + 1; // exclusive: partial last line excluded
  let pos = state.scan.pos;
  if (pos > hardEnd) {
    // Defensive: state from a longer content — rescan is driven by the
    // caller's append check, so this is unreachable.
    pos = 0;
    state.scan.inFence = false;
    state.scan.parity = 0;
    state.scan.bracket = false;
  }
  while (pos < hardEnd) {
    const nl = content.indexOf('\n', pos);
    if (nl === -1 || nl >= hardEnd) break;
    processLine(state, content.slice(pos, nl), pos);
    pos = nl + 1;
  }
  state.scan.pos = pos;
}

/** Cheap G3 pre-check WITHOUT parsing: the segment's last non-blank line. */
function lastNonBlankLine(seg: string): string | null {
  let end = seg.length;
  let start = seg.lastIndexOf('\n', end - 1) + 1;
  while (start <= end) {
    const line = seg.slice(start, end);
    if (!BLANK_RE.test(line)) return line;
    end = start - 1;
    if (end < 0) return null;
    start = seg.lastIndexOf('\n', end - 1) + 1;
  }
  return null;
}

/** True when `repaired` can be produced from `seg` solely by INSERTING a
 * backslash immediately before a `~` or `>` character — remend's two
 * prefix-stable position-global escapes (singleTilde, comparisonOperators).
 * Everything else must match verbatim; a trailing escape pair may dangle.
 * Such a repair bakes into the frozen region exactly. */
function isEscapeOnlyRepair(seg: string, repaired: string): boolean {
  let i = 0;
  let j = 0;
  while (i < seg.length && j < repaired.length) {
    if (seg[i] === repaired[j]) {
      i += 1;
      j += 1;
      continue;
    }
    if (
      repaired[j] === '\\' &&
      (repaired[j + 1] === '~' || repaired[j + 1] === '>') &&
      seg[i] === repaired[j + 1]
    ) {
      j += 1; // skip the inserted backslash; seg[i] matches repaired[j+1] next
      continue;
    }
    return false;
  }
  while (j < repaired.length) {
    if (repaired[j] === '\\' && (repaired[j + 1] === '~' || repaired[j + 1] === '>')) {
      j += 2;
      continue;
    }
    return false;
  }
  return i === seg.length;
}

/** True when the line after a cut blank would continue a list across it
 *  (parseBlocks' lookahead regexes, verbatim). */
function lineContinuesList(nextLine: string): boolean {
  return LIST_RE.test(nextLine) || /^\s{2,}\S/.test(nextLine);
}

/** The tail's repair+parse — the exact full-pipeline stages scoped to the
 *  tail (G4): remend (linkMode text-only) → closeDisplayMath → parseBlocks,
 *  raw-parse fallback on repair failure (runPipeline parity).
 *
 *  KATEX SEED: when the frozen region contains a raw "$$", remend's
 *  block-KaTeX closer would (on the full string) see that frozen "$$" as
 *  the first occurrence — always followed by a newline (the segment's
 *  trailing \n) — and take the "\n$$" append branch. A bare tail would
 *  instead see the tail's own first "$$" and could take the "$$" branch.
 *  Prepending an inert balanced "$$\n$$\n" restores the exact context: it is
 *  inert against every other remend handler (no * _ ` ~ [ ]( < chars; its
 *  two "$$" occurrences shift the KaTeX counter by an even amount; the
 *  endsWith checks are end-anchored and unaffected). The seed is sliced
 *  back off before closeDisplayMath/parseBlocks — downstream stages never
 *  see it. (Regression: "katex context: $$ in frozen + unclosed $$ at EOF" —
 *  caught by the Windows equivalence suite, fixed there, ported here.) */
const KATEX_SEED = '$$\n$$\n';

function parseTailBlocks(tail: string, seedKatex: boolean): Block[] {
  try {
    const repaired = remend(seedKatex ? KATEX_SEED + tail : tail, { linkMode: 'text-only' });
    const deSeeded = seedKatex ? repaired.slice(KATEX_SEED.length) : repaired;
    return parseBlocks(closeDisplayMath(deSeeded));
  } catch {
    return parseBlocks(tail);
  }
}

/** Try to advance the freeze boundary. Farthest candidate first (a passing
 *  far cut subsumes nearer ones); rejected candidates are dropped — their
 *  rejection reasons are content-immutable, so retrying can never flip them.
 *  Dropping only costs freeze eagerness, never correctness: whatever stays
 *  unfrozen is parsed by the tail path every flush. */
function commitCandidates(state: IncrementalParseState, content: string): void {
  let remendAttempts = 0;
  while (state.candidates.length > 0) {
    const cand = state.candidates[state.candidates.length - 1];
    if (cand.offset <= state.frozenEnd) {
      state.candidates.pop(); // consumed by an earlier commit
      continue;
    }
    const seg = content.slice(state.frozenEnd, cand.offset);

    // G3 cheap guard: last non-blank line looks like a list item.
    const tailLine = lastNonBlankLine(seg);
    if (tailLine !== null && LIST_RE.test(tailLine)) {
      if (cand.nextLine === null || lineContinuesList(cand.nextLine)) {
        state.candidates.pop(); // would absorb across the blank (or EOF-unknown)
        continue;
      }
    }

    // G2: classify remend's repair on the segment. Identity or escape-only
    // (the two prefix-stable position-global escapes) may be BAKED IN; any
    // end-anchored repair refuses the cut.
    let segToParse = seg;
    if (remendAttempts < MAX_REMEND_ATTEMPTS_PER_FLUSH) {
      remendAttempts += 1;
      let repaired: string;
      try {
        repaired = remend(seg, { linkMode: 'text-only' });
      } catch {
        repaired = seg;
      }
      if (repaired === seg) {
        segToParse = seg;
      } else if (isEscapeOnlyRepair(seg, repaired)) {
        segToParse = repaired; // exact under prefix-stability — see G2
      } else {
        state.candidates.pop(); // end-anchored repair at seg end — not freezable
        continue;
      }
    } else {
      break; // work cap — keep the candidate for a later flush
    }

    // Commit: parse the segment, adopt its blocks (identity-stable).
    const segBlocks = parseBlocks(segToParse);
    // G3 authority: the PARSED last block is a list → same lookahead guard.
    const lastBlock = segBlocks[segBlocks.length - 1];
    if (lastBlock && lastBlock.type === 'list' && (cand.nextLine === null || lineContinuesList(cand.nextLine))) {
      state.candidates.pop();
      continue;
    }
    for (const b of segBlocks) state.frozenBlocks.push(b);
    if (!state.frozenHasDollar && seg.includes('$$')) state.frozenHasDollar = true;
    state.frozenEnd = cand.offset;
    state.candidates.pop();
  }
}

/**
 * The per-flush entry point. `prev` is this renderer instance's previous
 * state (or null on first mount); `content` is the new streaming content.
 * Append-only growth takes the incremental path; anything else (regenerate,
 * edit, remount) transparently resets — worst case equals the legacy full
 * parse, never worse.
 */
export function parseStreamingIncremental(
  prev: IncrementalParseState | null,
  content: string,
): IncrementalResult {
  if (prev && prev.lastContent === content) {
    return { state: prev, blocks: prev.lastBlocks };
  }

  let state: IncrementalParseState;
  if (!prev || !content.startsWith(prev.lastContent)) {
    state = createEmptyState();
  } else {
    state = prev;
  }

  scanNewLines(state, content);
  commitCandidates(state, content);

  const tail = content.slice(state.frozenEnd);
  const tailBlocks = tail ? parseTailBlocks(tail, state.frozenHasDollar) : [];

  const blocks = state.frozenBlocks.concat(tailBlocks);
  state.lastContent = content;
  state.lastBlocks = blocks;
  return { state, blocks };
}
