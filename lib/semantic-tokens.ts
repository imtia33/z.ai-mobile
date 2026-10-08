/**
 * semantic-tokens — VS Code semantic-highlighting approximation for the
 * Shiki chat-code pipeline (WAVE58).
 *
 * WHY THIS EXISTS (user directive 2026-10-07: "I have the same theme as vs
 * code but the code color is not same as vs code. like the tokens color are
 * not same … make sure the tokens are colored well"):
 * the app's chat code blocks tokenize with Shiki TextMate grammars +
 * dark-plus/light-plus. Research (r11/r12/r13, bridge-agent/research/)
 * proved three facts:
 *   1. The bundled @shikijs/themes dark-plus/light-plus are FAITHFUL ports
 *      of VS Code's dark_plus.json/light_plus.json (r12: 65/65 + 64/64
 *      rules, identical order; the single drift — markup.italic — is fixed
 *      in shiki-shared.ts, not here).
 *   2. Dark Modern ships Dark+'s token palette verbatim (r11: zero
 *      tokenColors of its own), so the theme choice was never the cause.
 *   3. The user's real VS Code runs with semantic highlighting ON (VS Code
 *      default). Shiki is TextMate-only. Empirically (probe, shiki 4.4.3 +
 *      JS engine) the grammars already color nearly every identifier —
 *      the remaining GRAMMAR-vs-SEMANTIC deltas are specific mis-colored
 *      constructs, dominated by `new`-expressions:
 *        new Widget(      → grammar #DCDCAA (entity.name.function)
 *        new Foo.Bar(     → grammar Foo #9CDCFE / Bar #DCDCAA
 *      while VS Code's tsserver classifier (verified against the real
 *      2020 classifier, research/probe/classifier-out.txt) resolves them
 *      as class/namespace → #4EC9B0 teal (dark_plus.json rule: entity.name
 *      .type/.namespace, support.class — r11 table §semantic-parity).
 *
 * So this module is a pure, line-local post-tokenization pass with two
 * layers:
 *   · NEW-CHAIN REPAIR — the visible fix: identifier runs between the
 *     keyword `new` and its `(` are reclassified to the TYPE color when the
 *     grammar painted them variable/constant/function (new Widget, new
 *     Foo.Bar — both segments teal, exactly like the user's VS Code).
 *   · DEFAULT-FOREGROUND INSURANCE — the r13 design's classification rules
 *     for tokens the grammar leaves at the theme default foreground.
 *     Empirically ~never fires with shiki 4.4.3 (0 default-fg identifiers
 *     in the 237-token census); it exists for grammar drift and for code
 *     shapes the census did not cover. Deliberately compact: the fuller
 *     r13 rules that only matter under a disproven "colors normalized"
 *     hypothesis (declaration-name rules, generic-bracket depth) are
 *     omitted — the probe shows the grammar already colors those correctly.
 *
 * Color contract (tokenClassificationRegistry.ts L545-597 default scope
 * mappings → dark_plus.json/light_plus.json winning rules, r13 §1a):
 *   variable/parameter/property → variable.other*  → #9CDCFE / #001080
 *   const/enumMember            → variable.other.constant / .enummember
 *                                                     → #4FC1FF / #0070C1
 *   function/method             → entity.name.function(.member) → #DCDCAA / #795E26
 *   class/interface/enum/namespace/type → entity.name.type* / support.class
 *                                                     → #4EC9B0 / #267F99
 *   this/super (variable.language)        → #569CD6 / #0000FF
 *
 * ALSO EXPORTED: syntaxSegments — the diff-review pane's merge helper that
 * overlays Shiki token colors with word-diff tint regions (WAVE58 syntax
 * coloring of DiffReviewPane lines; the pane renders the same tokens the
 * chat code blocks render).
 *
 * PURITY: no imports, no globals, no DOM/storage/wire APIs; never mutates
 * its input (touched tokens are cloned; untouched arrays pass through
 * unchanged). Line-local by design: no cross-line state, so multi-line
 * constructs a line-local pass cannot understand (template literals, block
 * comments) are protected by the fact that their CONTENTS arrive
 * string/comment-colored and never qualify as candidates.
 */

/* ── token shape (structural — mirrors lib/shiki-html.ts HighlightTokenLite;
 *    a local alias keeps this module import-free so BOTH the web worker and
 *    the main thread can use it, and so QA can execute the source directly) ── */
interface Token {
  content: string;
  color?: string;
  fontStyle?: number;
}

/** A word-diff part as DiffReviewPane produces them (structural). */
interface WordLike {
  t: string;
  w: boolean;
}

/** Per-theme palette — the color contract above. */
interface Palette {
  defaultFg: string;
  keyword: string;
  variable: string;
  constant: string;
  func: string;
  type: string;
  thisToken: string;
}

const PALETTES: Record<string, Palette> = {
  'dark-plus': {
    defaultFg: '#d4d4d4', // dark_vs.json editor.foreground (theme default token color)
    keyword: '#569cd6', // keyword / storage (dark_vs.json) — gates the `new` detection
    variable: '#9CDCFE',
    constant: '#4FC1FF',
    func: '#DCDCAA',
    type: '#4EC9B0',
    thisToken: '#569CD6',
  },
  'light-plus': {
    defaultFg: '#000000', // light_vs.json editor.foreground
    keyword: '#0000ff',
    variable: '#001080',
    constant: '#0070C1',
    func: '#795E26',
    type: '#267F99',
    thisToken: '#0000FF',
  },
};

/** Languages the approximation applies to (r13 §2.0 — the TS/JS family;
 * vue/svelte/html embedded islands are excluded on purpose: their token
 * shapes differ per island and line-local heuristics misfire there). */
const APPROX_LANGS = ['typescript', 'javascript', 'tsx', 'jsx'];

/** VS Code's own semantic pass stops at 100k chars (semanticTokens.ts:13
 * CONTENT_LENGTH_LIMIT); the token-count guard mirrors that precedent. */
const MAX_TOKENS = 100000;

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const UPPER_CAMEL_RE = /^[A-Z][A-Za-z0-9_$]+$/;
const UPPER_SNAKE_RE = /^[A-Z][A-Z0-9_]*$/;

/** Hard-stop literal words (r13 R0) — grammar colors these already; the
 * rule is insurance so they can never drift to another bucket. */
const LITERAL_WORDS: Record<string, number> = {
  this: 1, super: 1, true: 1, false: 1, null: 1, undefined: 1, NaN: 1, Infinity: 1,
};

/** Contextual keywords that must stay untouched even at the default
 * foreground (r13 §2.2 stop-list — liberal, defense-in-depth). */
const STOP_LIST: Record<string, number> = {
  as: 1, async: 1, await: 1, from: 1, of: 1, get: 1, set: 1, type: 1,
  static: 1, readonly: 1, public: 1, private: 1, protected: 1, declare: 1,
  infer: 1, keyof: 1, satisfies: 1, namespace: 1, module: 1, abstract: 1,
  in: 1, is: 1, asserts: 1,
};

/** Global value singletons that stay variable-colored (r13 R9 — the
 * registry maps variable.defaultLibrary → support.variable → #9CDCFE). */
const VALUE_SINGLETONS: Record<string, number> = { Math: 1, Reflect: 1, Intl: 1, Atomics: 1 };

/** Declaration words for the ':' type-position guard (r13 R7b). */
const DECL_WORDS: Record<string, number> = {
  let: 1, const: 1, var: 1, function: 1, class: 1, interface: 1, enum: 1,
  type: 1, namespace: 1, module: 1, readonly: 1, public: 1, private: 1,
  protected: 1, static: 1, declare: 1, get: 1, set: 1,
};

/* ── significant-token helpers (r13 §2.3: shiki glues runs — neighbor tests
 *    use trimmed contents and prefix/suffix shapes, never single chars) ── */

function isSignificant(tok: Token): boolean {
  return tok.content != null && tok.content.trim().length > 0;
}

/** Indices of significant tokens in a line (O(n), reused by both layers). */
function significantIndices(line: Token[]): number[] {
  const idx: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (isSignificant(line[i])) idx.push(i);
  }
  return idx;
}

/** Trimmed content of the significant token `delta` slots away from `slot`. */
function sigNeighbor(line: Token[], sigIdx: number[], slot: number, delta: number): string {
  const j = slot + delta;
  if (j < 0 || j >= sigIdx.length) return '';
  return line[sigIdx[j]].content.trim();
}

/** r13 R5 call-shape test on the NEXT significant token's trimmed text. */
function isCallShaped(next: string): boolean {
  if (!next) return false;
  if (next.charAt(0) === '(') return true; // foo(
  if (/^\??\.\s*\(/.test(next)) return true; // a?.b?.( — the glued "?.(" token
  if (next.charAt(0) === '`') return true; // tagged template tag`tpl`
  return false;
}

function colorOf(tok: Token): string {
  return (tok.color || '').toLowerCase();
}

/** True when the token sits at the theme default foreground (the
 * unclassified-identifier signal — undefined color renders as default). */
function isDefaultFg(tok: Token, pal: Palette): boolean {
  return !tok.color || colorOf(tok) === pal.defaultFg.toLowerCase();
}

/* ─────────────────────────────────────────────────────────────────────────
 * LAYER 1 — default-foreground insurance (r13 rules, compact set)
 * ───────────────────────────────────────────────────────────────────────── */

/** Declaration-zone guard for the ':' rule: a decl word earlier in the line
 * with no `=` between it and this token (r13 R7b — object-literal values
 * glue their `key:` so they never match the exact-':' test in the first
 * place; this guard separates `let s: string` from `cond ? a : b`). */
function declGuardHolds(line: Token[], sigIdx: number[], slot: number): boolean {
  let sawDecl = false;
  for (let j = 0; j < slot; j++) {
    const c = line[sigIdx[j]].content.trim();
    if (c === '=') sawDecl = false; // assignment ends the annotation zone
    else if (DECL_WORDS[c]) sawDecl = true;
  }
  return sawDecl;
}

/** Classify one default-fg candidate (first hit wins — r13 §2.4 order). */
function classifyCandidate(content: string, prev: string, next: string, line: Token[], sigIdx: number[], slot: number, pal: Palette): string {
  if (LITERAL_WORDS[content]) return pal.thisToken; // R0
  if (STOP_LIST[content]) return ''; // hard stop — leave at default
  if (prev === 'function' || prev === 'get' || prev === 'set') return pal.func; // R3
  if (prev === 'class' || prev === 'interface' || prev === 'enum' || prev === 'type' ||
      prev === 'namespace' || prev === 'module') return pal.type; // R3
  if (prev === 'new' || prev === 'extends' || prev === 'implements' ||
      prev === 'instanceof' || prev === 'keyof' || prev === 'infer' || prev === 'typeof') {
    return pal.type; // R4
  }
  if (isCallShaped(next)) return pal.func; // R5
  if (prev === '.' || prev === '?.') { // R6 (call-shape already taken above)
    if (UPPER_CAMEL_RE.test(content) && !VALUE_SINGLETONS[content]) return pal.type;
    return pal.variable;
  }
  if (prev === 'as' || prev === 'satisfies') return pal.type; // R7
  if (prev === ':' && (UPPER_CAMEL_RE.test(content) || declGuardHolds(line, sigIdx, slot))) {
    return pal.type; // R7b
  }
  if (UPPER_SNAKE_RE.test(content) && content.length >= 2) return pal.constant; // R8
  if (UPPER_CAMEL_RE.test(content) && !VALUE_SINGLETONS[content]) return pal.type; // R9
  return pal.variable; // R11 catch-all — VS Code colors plain variables blue
}

/** Apply the insurance layer to one line (clone-on-write). */
function classifyDefaultFgLine(line: Token[], pal: Palette): Token[] {
  const sigIdx = significantIndices(line);
  const patched: Token[] = line.slice();
  let changed = false;
  for (let slot = 0; slot < sigIdx.length; slot++) {
    const i = sigIdx[slot];
    const tok = line[i];
    if (!isDefaultFg(tok, pal)) continue;
    const content = tok.content.trim();
    if (!IDENT_RE.test(content)) continue;
    const prev = sigNeighbor(line, sigIdx, slot, -1);
    const next = sigNeighbor(line, sigIdx, slot, 1);
    const target = classifyCandidate(content, prev, next, line, sigIdx, slot, pal);
    if (target) {
      patched[i] = { content: tok.content, color: target, fontStyle: tok.fontStyle };
      changed = true;
    }
  }
  return changed ? patched : line;
}

/* ─────────────────────────────────────────────────────────────────────────
 * LAYER 2 — new-chain repair (the visible VS Code-parity fix)
 *
 * `new Foo.Bar(` — the grammar paints Foo variable-blue and Bar yellow
 * (entity.name.function); the tsserver classifier resolves both as
 * class/namespace → teal. The repair walks each keyword-colored `new`
 * forward over identifier / `.` / `?.` runs and recolors the
 * variable/constant/function-colored identifiers to the TYPE color.
 * Generic tails (new Map<string, T>()) stop the walk at `<` — the head
 * segment is already recolored, and the grammar already colors generic
 * arguments as types.
 * ───────────────────────────────────────────────────────────────────────── */

/** Colors the repair may overwrite (the grammar's mis-paints). */
function isRepairableColor(hex: string, pal: Palette): boolean {
  const c = hex.toLowerCase();
  return c === pal.variable.toLowerCase() || c === pal.constant.toLowerCase() ||
         c === pal.func.toLowerCase();
}

function repairNewChainsLine(line: Token[], pal: Palette): Token[] {
  const sigIdx = significantIndices(line);
  // Pass 1 — find targets without mutating (clone-on-write below).
  const targets: number[] = [];
  for (let slot = 0; slot < sigIdx.length; slot++) {
    const i = sigIdx[slot];
    const tok = line[i];
    if (tok.content.trim() !== 'new') continue;
    if (colorOf(tok) !== pal.keyword.toLowerCase()) continue; // strings named "new" never match
    for (let j = slot + 1; j < sigIdx.length; j++) {
      const i2 = sigIdx[j];
      const c = line[i2].content.trim();
      if (c === '.' || c === '?.') continue; // qualifier separator
      if (IDENT_RE.test(c)) {
        const hex = colorOf(line[i2]);
        if (hex === pal.type.toLowerCase()) continue; // already right — keep walking
        if (isRepairableColor(hex, pal)) { targets.push(i2); continue; }
        break; // any other color ends the chain
      }
      break; // '(' , '<' , anything else — chain complete/aborted
    }
  }
  if (targets.length === 0) return line;
  const patched = line.slice();
  for (const i of targets) {
    patched[i] = { content: line[i].content, color: pal.type, fontStyle: line[i].fontStyle };
  }
  return patched;
}

/* ─────────────────────────────────────────────────────────────────────────
 * PUBLIC API
 * ───────────────────────────────────────────────────────────────────────── */

/** Languages the approximation runs for (exported for QA + callers). */
export const SEMANTIC_APPROX_LANGS = APPROX_LANGS.slice();

/**
 * Approximate VS Code's default semantic-highlighted rendering on a Shiki
 * token stream. Pure: returns the input array unchanged when the language
 * is not in the family, the token budget is exceeded, or nothing needed
 * recoloring; otherwise returns new arrays with cloned touched tokens.
 *
 * @param lines  tokenized lines (HighlightTokenLite shape)
 * @param lang   shiki language id
 * @param theme  'dark-plus' | 'light-plus' (unknown ids fall back to dark)
 */
export function applySemanticApproximation(lines: Token[][], lang: string, theme: string): Token[][] {
  if (APPROX_LANGS.indexOf(lang) < 0) return lines;
  const pal: Palette = PALETTES[theme] || PALETTES['dark-plus'];
  let count = 0;
  for (const line of lines) {
    count += line.length;
    if (count > MAX_TOKENS) return lines;
  }
  let changed = false;
  const out: Token[][] = [];
  for (const line of lines) {
    const patched = repairNewChainsLine(classifyDefaultFgLine(line, pal), pal);
    if (patched !== line) changed = true; // clone-on-write at the array level too
    out.push(patched);
  }
  return changed ? out : lines;
}

/* ─────────────────────────────────────────────────────────────────────────
 * Diff-review merge helper (WAVE58 — DiffReviewPane syntax coloring)
 * ───────────────────────────────────────────────────────────────────────── */

/** One rendered segment: text with an optional token color and an optional
 * word-diff tint background. */
interface Segment {
  text: string;
  color?: string;
  bg?: string;
}

/**
 * Overlay Shiki token colors with word-diff tint regions on one diff line.
 * Splits at every boundary where either the token color or the tint state
 * changes, so neither layer can erase the other. Returns null — and the
 * caller falls back to the plain rendering — when the token run does not
 * reassemble the line text byte-for-byte (exact-match-or-fail-loudly).
 *
 * @param lineText   the diff row's text (old side or new side)
 * @param tokens     the Shiki tokens for that line (from the full-document
 *                   tokenization of originalText / modifiedText)
 * @param wordParts  the pane's word-diff parts for that side (null when the
 *                   row has no word diff)
 * @param tint       the word-diff tint hex ('' / undefined disables)
 */
export function syntaxSegments(lineText: string, tokens: Token[], wordParts: WordLike[] | null, tint: string | undefined): Segment[] | null {
  if (!tokens || tokens.length === 0) return null;
  // Coverage check — the tokens must spell the line exactly.
  let joined = '';
  for (const tok of tokens) joined += tok.content;
  if (joined !== lineText) return null;
  // Word-tint char ranges (sequential by construction).
  const ranges: number[][] = [];
  if (wordParts && tint) {
    let pos = 0;
    for (const part of wordParts) {
      if (part.w) ranges.push([pos, pos + part.t.length]);
      pos += part.t.length;
    }
  }
  const segs: Segment[] = [];
  let pos = 0; // char cursor over the line
  let wi = 0; // range cursor (ranges are sorted, non-overlapping)
  for (const tok of tokens) {
    const start = pos;
    const end = pos + tok.content.length;
    pos = end;
    let s = start;
    while (s < end) {
      while (wi < ranges.length && ranges[wi][1] <= s) wi++;
      const inTint = wi < ranges.length && ranges[wi][0] <= s;
      const boundary = inTint
        ? Math.min(end, ranges[wi][1])
        : Math.min(end, wi < ranges.length ? ranges[wi][0] : end);
      const seg: Segment = { text: lineText.slice(s, boundary), color: tok.color };
      if (inTint) seg.bg = tint;
      segs.push(seg);
      s = boundary;
    }
  }
  return segs;
}
