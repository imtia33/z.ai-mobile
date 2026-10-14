/**
 * FileTree.tsx — VS Code Explorer file tree, recreated 1:1 (user: "recreate
 * exact file tree exactly as VS Code … 100% accuracy, no improvise").
 *
 * SPEC SOURCE: microsoft/vscode @ 45dd7fa (sparse clone; every number cited in
 * explorer-theme.ts). The behavior below is VS Code's default configuration:
 *
 *  · Rows 34px (markdown-matched scale, user 2026-09-23 — VS Code exact: 22,
 *    first bump: 26, 2×: 52), flex, center
 *    (ExplorerDelegate.ITEM_HEIGHT, explorerViewer.ts:80).
 *    NOTE: intentionally NOT the 44px RULES.md touch target — this screen is a
 *    deliberate VS Code replica (user directive overrides house rule).
 *  · Indent 10px/level (VS Code exact: 8 — markdown-matched scale); row at
 *    depth d (0-based) starts at 10×(d+1)
 *    (workbench.tree.indent, listService.ts:1417; abstractTree.ts:345,440).
 *  · Seti theme (VS Code's default) has file icons but NO folder icons → the
 *    workbench adds `align-icons-and-twisties`: FILE rows have NO twistie slot
 *    and their Seti icon starts exactly at indentSize; FOLDER rows keep the
 *    chevron (views.css:8-16, explorerView.ts:1088-1099).
 *  · Twistie = codicon treeItemExpanded (\uEAB4 "chevron-down"), 16px, rotated
 *    -90° when collapsed, translateX(3px), 6px gap to the label
 *    (tree.css:45-68, codicons.ts:26).
 *  · Seti glyph font-size = 150% × label (VS Code: 19.5px = 150% × 13px,
 *    fileIconThemeData.ts:412) — scaled with the markdown-matched tree scale
 *    (see explorer-theme.ts),
 *    glyph color from the theme and UNAFFECTED by selection (the selection
 *    recolors text + .codicon only — listWidget.ts:928-953 vs
 *    fileIconThemeData.ts:430-448; dark_vs.json:35 recolors the twistie).
 *  · Labels at the markdown answer-body size (18px — user: "same size as the
 *    markdown text font"; VS Code exact: 13px), NORMAL weight for files AND
 *    folders (the explorer never
 *    passes bold — explorerViewer.ts:1013-1020), single line, ellipsis.
 *  · collapseByDefault: true — folders start CLOSED (explorerView.ts:552-562).
 *  · compactFolders: true — single-child folder chains compress to one "a/b/c"
 *    row (files.contribution.ts:577-581); tapping a middle segment splits the
 *    compression there (explorerViewer compression reveal), tapping the last
 *    segment toggles expansion.
 *  · explorer.sortOrder 'default': folders before files, case-insensitive
 *    name order with a case-sensitive tiebreak (files.contribution.ts:520-545).
 *  · Bottom padding = one extra row (explorerView.ts:575).
 *  · Selection = activeSelection (a tap focuses the tree): bg #04395E dark /
 *    #E8E8E8 light, text #FFFFFF/#000000, 1px inset focusAndSelectionOutline
 *    (listWidget.ts:980-1007; dark_modern/light_modern + fallbacks).
 *  · Indent guides — renderIndentGuides is 'always' for this port (the
 *    sanctioned 'onHover' default needs a mouse; on touch it meant the guides
 *    only flashed while pressing — user 2026-09-23: "the vertical line …
 *    should be always visible if open"). ACTIVE (full-stroke) rails follow
 *    abstractTree.ts:567-602 _onDidChangeActiveNodes: an EXPANDED folder owns
 *    its own rail, a file/collapsed node's PARENT owns its rail. This port
 *    lights the expanded folder's rail for as long as it stays open (the
 *    touch analog of focus) plus the selected file's parent rail; every
 *    other guide renders at the 40% inactive stroke.
 *  · Tapping a folder row toggles expansion and NEVER opens (explorerView.ts:
 *    599-612); tapping a file opens it (:613-620).
 *
 * I7 PORT (Windows WAVE14-S7 + WAVE13-S3 + comparers — A11 findings 1-3):
 *  · files.exclude IS the row-visibility source (WAVE14-S7): the old
 *    DEFAULT_HIDDEN_FILES regex list became the FILES_EXCLUDE_DEFAULT glob
 *    object compiled through excludePatternToRegExp / createFilesExcludeMatcher
 *    with SEGMENT-EXACT tails — the double-star "dist" pattern hides dist/ and
 *    dist/… but NOT dist.txt (the old '/\.next' prefix regexes also hid
 *    '.nextx'; that bug is gone). [WAVE-59 HIDE-NOTHING] the default is now
 *    EXACTLY VS Code's own desktop default — the six VCS/OS-junk patterns
 *    and NOTHING else (see the FILES_EXCLUDE_DEFAULT block below). The
 *    desktop useRawSetting persistence hook is NOT ported (mobile has no
 *    settings bridge — the default object binds statically).
 *  · Sort: VS Code comparers.ts:14-21 — one shared Intl.Collator with numeric
 *    ordering (file2 < file10; the old toLowerCase() lexical compare sorted
 *    file10 < file2) + shorter-first disambiguation + case-sensitive
 *    tiebreak. Hermes (RN 0.86) ships Intl with numeric collation.
 *  · Tree type-to-filter (WAVE13-S3, list.find): a compact search row above
 *    the tree (TreeSearchBar.tsx) filters via the vendored VS Code quick-pick
 *    scorer (lib/fuzzy.ts — byte-identical to Windows src/lib/fuzzy.ts):
 *    non-matching rows HIDE while ancestors stay and are force-revealed;
 *    matched label slices render in list.highlightForeground (#2AAAFF /
 *    #0066BF) incl. per-segment clipping for compressed "a/b/c" chains;
 *    no-matches flips the widget border to #BE1100 + "No files found";
 *    clear/X (or hardware-keyboard Escape) resets. Fuzzy↔contiguous toggle
 *    rides the row (TreeFindMatchType.Fuzzy default). `expanded` is never
 *    VISUALLY mutated while filtering — the user's collapse state restores
 *    when the pattern clears. Keyboard match navigation is desktop-only.
 *  · [WAVE18 affordance #2] file rows carry a trailing download button when
 *    the host passes onFileDownload (Windows FileTree.tsx:1529-1544 — the
 *    hover download icon; RN has no hover, so it renders as a compact
 *    always-visible trailing icon that stops propagation — tapping it never
 *    opens the file).
 *
 * Data source (PORT CHARTER): R8 `POST /workspaces/files/ls-tree` string[] —
 * the server sandbox is authoritative; read-only.
 */

import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useColorScheme, type StyleProp, type TextStyle } from 'react-native';
import { CodiconGlyph, SetiGlyph } from './SetiGlyph';
import { resolveSetiIcon, type IconScheme } from './seti-icons';
import { DownloadIcon } from '@/components/icons/amplify-icons';
import {
  INDENT_PER_LEVEL,
  ROW_HEIGHT,
  TREE_BOTTOM_PADDING,
  TWISTIE_TRANSLATE_X,
  TWISTIE_WIDTH,
  explorerPalette,
  indentSizeForDepth,
  LABEL_FONT_SIZE,
  LABEL_LINE_HEIGHT,
  type VsScheme,
} from './explorer-theme';
import { resolveScheme } from '@/constants/tokens';
import { TreeSearchBar } from './TreeSearchBar';
// WAVE13-S3 tree filter scorer — VS Code's quick-pick chain, vendored verbatim
// from Windows src/lib/fuzzy.ts (pure TS, import-free, RN/Metro-safe).
import { createMatches, prepareQuery, scoreFuzzy, type IMatch, type IPreparedQuery } from '@/lib/fuzzy';

// ── files.exclude (WAVE14-S7 — A11 finding 1) ────────────────────────────────
// VS Code's row-visibility model (files.contribution.ts:152-181): a
// Record<string, boolean> of glob patterns where only `true` rules hide.
// Desktop reads the setting through the settings bridge (useRawSetting);
// mobile has no settings model, so the INLINE DEFAULT below applies
// statically.
//
// [WAVE-59 — VS CODE PARITY, USER DIRECTIVE: "parity with VS Code, not to
// hide anything; if it's hidden from the workspace it cannot be worked on."
// — Windows 4a1c1ce] The shipped default is now EXACTLY VS Code's own
// desktop default (files.contribution.ts:156-158) — the six VCS/OS-junk
// patterns and NOTHING else. The ~28 app-shipped hide patterns this port
// used to carry (node_modules, dist, build, out, bin, obj, vendor, venv,
// coverage, Pods, .idea, .expo, .astro, …) are REMOVED: VS Code's explorer
// shows every one of those by default, and a hidden folder cannot be
// opened, edited or worked on. The SAME cloud workspace now shows the SAME
// rows on both platforms.
export const FILES_EXCLUDE_SETTING_KEY = 'files.exclude';

/** Shipped default for `files.exclude` — VS Code's EXACT desktop default
 *  (files.contribution.ts:156-158): VCS internals + OS junk ONLY. Every
 *  build/dependency/editor folder (node_modules, dist, build, bin, vendor,
 *  …) stays VISIBLE — parity with the VS Code explorer.
 *  Plain (non-frozen) object — the const is a shared fallback identity that
 *  must stay referentially stable, and mutation is not a supported path. */
export const FILES_EXCLUDE_DEFAULT: Record<string, boolean> = {
  // VS Code desktop defaults (files.contribution.ts:156-158) — nothing else.
  '**/.git': true,
  '**/.svn': true,
  '**/.hg': true,
  '**/.jj': true,
  '**/.DS_Store': true,
  '**/Thumbs.db': true,
};

/** Compile ONE files.exclude pattern into a segment-boundary PREFIX regex
 *  over folder-relative paths ('/' separators). Minimal glob, documented:
 *  · `*` inside a segment  → any run of non-separator chars.
 *  · a LEADING double-star-slash de-anchors: the pattern matches at ANY
 *    depth; a bare multi-segment pattern anchors at the workspace root
 *    (VS Code: patterns containing a separator match the path from the
 *    root). An INTERIOR double-star segment means "zero or more whole middle
 *    segments" without changing the anchor.
 *  · a pattern WITHOUT a separator matches the basename at any depth
 *    (VS Code name-matching rule) — so 'dist' equals the double-star 'dist'.
 *  · a match hides the node AND everything under it (the caller tests whole
 *    relative paths, so the unanchored tail is what makes 'a/dist/x.js'
 *    match the double-star 'dist' pattern).
 *  · NOT supported (deliberately minimal, per the task pin): brace
 *    expansion, character classes, `when` sibling-clause objects (any
 *    non-true value is skipped — VS Code disables the pattern then too).
 */
function excludePatternToRegExp(pattern: string): RegExp | null {
  let p = pattern.trim();
  if (!p) return null;
  let rootAnchored = true;
  if (p.startsWith('**/')) {
    rootAnchored = false;
    p = p.replace(/^(?:\*\*\/)+/, '');
  }
  // A trailing '/**' (or a bare '**') is redundant for hide-subtree prefix
  // semantics — 'a/**' ≡ 'a' — so strip it; what remains of the pattern is
  // empty → the pattern was pure double-star → matches everything.
  if (p === '**') return /(?:)/;
  if (p.endsWith('/**')) p = p.slice(0, -3);
  if (!p) return /(?:)/;
  const segs = p.split('/').filter((s) => s.length > 0);
  if (segs.length === 0) return /(?:)/; // '/'-only pattern — treat as all
  const parts: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg === '**') {
      // interior '**' — zero or more whole middle segments (its own leading
      // '/' bridges the previous segment)
      parts.push('/(?:[^/]+/)*');
      continue;
    }
    if (i > 0 && segs[i - 1] !== '**') parts.push('/');
    parts.push(seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*'));
  }
  // Segment-exact tail: the pattern must stop at a segment boundary —
  // '**/dist' hides dist and dist/… but NOT dist.txt (the old
  // DEFAULT_HIDDEN_FILES prefix-regexes did hide '.nextx'; that was a bug
  // this port fixes, matching VS Code's glob behavior).
  parts.push('(?=/|$)');
  // Single-segment patterns match the basename anywhere; de-anchored ones
  // match at any segment boundary; bare multi-segment ones match from root.
  const anchor = segs.length === 1 || !rootAnchored ? '(?:^|/)' : '^';
  try {
    return new RegExp(`${anchor}${parts.join('')}`);
  } catch {
    return null; // malformed pattern — never hide on a broken rule
  }
}

/** Build the exclusion predicate for a files.exclude value. Only patterns
 *  mapped to literal `true` hide (false = explicitly re-shown, VS Code
 *  additionalProperties enum). Empty/absent rules → nothing hides. */
export function createFilesExcludeMatcher(
  rules: Record<string, boolean> | null | undefined,
): (relPath: string) => boolean {
  const regexes: RegExp[] = [];
  if (rules && typeof rules === 'object') {
    for (const [pattern, enabled] of Object.entries(rules)) {
      if (enabled !== true) continue; // false / when-objects / junk — skip
      const re = excludePatternToRegExp(pattern);
      if (re) regexes.push(re);
    }
  }
  if (regexes.length === 0) return () => false;
  return (relPath: string): boolean => {
    const p = relPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!p) return false; // the workspace root itself is never hidden
    return regexes.some((re) => re.test(p));
  };
}

/** Default predicate (the shipped default object) — module-scope identity so
 *  buildRawTree's optional parameter never allocates. Desktop swaps this via
 *  the useFilesExclude settings hook; mobile has no settings bridge (I7 pin:
 *  bind the default statically). */
const defaultFilesExclude = createFilesExcludeMatcher(FILES_EXCLUDE_DEFAULT);

/** VS Code comparers.ts:14-21 base collation — numeric ordering ON (file2 <
 *  file10; the previous toLowerCase() lexical compare gave file10 < file2) and
 *  sensitivity 'base' (case/accent-insensitive primary). Hoisted once per
 *  comparers.ts:10-12: a shared Collator beats per-call localeCompare on
 *  large trees. Hermes (RN 0.86 / Expo 57) ships Intl with numeric
 *  collation — RN-safe. */
const fileNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** VS Code 'default' explorer name order (compareFileNamesDefault +
 *  compareAndDisambiguateByLength, comparers.ts:54,201-213): collator compare,
 *  then numeric-collation equalities (foo1 == foo01) go shorter-first, then a
 *  case-sensitive unicode tiebreak keeps case-only variants (README vs
 *  readme) deterministic. The SORT GROUPING (folders before files) lives in
 *  buildRawTree's sortChildren — this comparator is name-order only and is
 *  the ONE sort source for every listing path (initial load, expand via
 *  flattenVisible which preserves this order, and refresh re-renders which
 *  rebuild through buildRawTree). */
export function compareNames(a: string, b: string): number {
  const result = fileNameCollator.compare(a, b);
  if (result !== 0) return result;
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface TreeNode {
  kind: 'folder' | 'file';
  /** Display name — joined "a/b/c" for compressed folder chains. */
  name: string;
  /** Full path of the LAST segment (the row's own node). */
  fullPath: string;
  /** 0-based depth (VS Code depth = depth + 1). */
  depth: number;
  /** Compressed chain segments (files: exactly one). */
  segments: { name: string; fullPath: string }[];
  children: TreeNode[];
  /** Sort key — the FIRST segment name (VS Code sorts the pre-compression nodes). */
  sortName: string;
}

/** Raw (uncompressed) tree — folders sorted first, VS Code name order. The
 *  4th-generation signature threads the files.exclude predicate (WAVE14-S7);
 *  mobile pins it to the static default matcher (no settings bridge). */
function buildRawTree(
  paths: string[],
  isHidden: (path: string) => boolean = defaultFilesExclude,
): TreeNode[] {
  const root: TreeNode = {
    kind: 'folder',
    name: '/',
    fullPath: '',
    depth: -1,
    segments: [],
    children: [],
    sortName: '',
  };

  for (const filePath of paths) {
    if (isHidden(filePath)) continue;
    const segs = filePath.split('/').filter(Boolean);
    let node = root;
    segs.forEach((seg, i) => {
      const isLast = i === segs.length - 1;
      const childPath = segs.slice(0, i + 1).join('/');
      let child = node.children.find((c) => c.name === seg && c.kind === (isLast ? 'file' : 'folder'));
      if (!child) {
        child = {
          kind: isLast ? 'file' : 'folder',
          name: seg,
          fullPath: childPath,
          depth: i,
          segments: [{ name: seg, fullPath: childPath }],
          children: [],
          sortName: seg,
        };
        node.children.push(child);
      }
      node = child;
    });
  }

  const sortChildren = (node: TreeNode): void => {
    node.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1; // sortOrder 'default'
      return compareNames(a.sortName, b.sortName);
    });
    node.children.forEach(sortChildren);
  };
  sortChildren(root);

  return root.children;
}

/** explorer.compactFolders (default true): merge single-child folder chains
 * into one row. `noCompress` paths stay standalone (middle-segment taps and
 * autoReveal split the chain there — VS Code compression reveal). */
function compressChains(nodes: TreeNode[], noCompress: Set<string>): TreeNode[] {
  const walk = (list: TreeNode[]): TreeNode[] =>
    list.map((node) => {
      if (node.kind !== 'folder') return node;
      // compress bottom-up so long chains collapse in one pass
      node.children = walk(node.children);
      if (noCompress.has(node.fullPath)) return node;
      let merged = node;
      while (
        merged.children.length === 1 &&
        merged.children[0].kind === 'folder' &&
        !noCompress.has(merged.children[0].fullPath)
      ) {
        const only = merged.children[0];
        merged = {
          ...only,
          depth: merged.depth,
          name: `${merged.name}/${only.name}`,
          segments: [...merged.segments, ...only.segments],
          sortName: merged.sortName, // first segment keeps the sort position
        };
      }
      return merged;
    });
  return walk(nodes);
}

/** DFS flatten honoring expanded folders (collapsed by default). */
export function flattenVisible(tree: TreeNode[], expanded: Set<string>): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (nodes: TreeNode[]): void => {
    nodes.forEach((node) => {
      out.push(node);
      if (node.kind === 'folder' && expanded.has(node.fullPath)) walk(node.children);
    });
  };
  walk(tree);
  return out;
}

/** Filter empty-state label (WAVE13-S3 task pin; the reference generic is
 *  "No results found." — abstractTree.ts:1106). */
const FILTER_EMPTY_LABEL = 'No files found';

/** list.highlightForeground (listColors.ts:82-84) + descriptionForeground —
 *  VS Code exact hex declared LOCALLY: the mobile explorer-theme palette
 *  (9 tokens) is outside this port's file ownership; values mirror Windows
 *  explorer-theme.ts EXPLORER_DARK/LIGHT (:285,297 / :323,335). */
const FILTER_HIGHLIGHT_FOREGROUND: Record<VsScheme, string> = {
  dark: '#2AAAFF',
  light: '#0066BF',
};
const DIM_FOREGROUND: Record<VsScheme, string> = {
  dark: '#9D9D9D',
  light: '#3B3B3B',
};

/** Clip match ranges (offsets in the JOINED compressed label "a/b/c") to one
 *  segment's [offset, offset+length) window — per-segment highlight slices
 *  (WAVE13-S3). */
function clipMatchRanges(
  ranges: readonly IMatch[] | undefined,
  offset: number,
  length: number,
): IMatch[] {
  if (!ranges || ranges.length === 0 || length <= 0) return [];
  const out: IMatch[] = [];
  for (const r of ranges) {
    const start = Math.max(r.start, offset);
    const end = Math.min(r.end, offset + length);
    if (end > start) out.push({ start: start - offset, end: end - offset });
  }
  return out;
}

/** Label text with matched ranges highlighted in list.highlightForeground
 *  (listColors.ts:82-84) — the Filter-mode analog of VS Code's
 *  HighlightedLabel, as nested RN <Text> spans (the same pattern the viewer
 *  uses for Shiki tokens). Plain single Text when no ranges (zero-cost for
 *  the unfiltered tree). */
function HighlightedLabel({
  text,
  ranges,
  style,
  highlightColor,
}: {
  text: string;
  ranges: readonly IMatch[] | null | undefined;
  style: StyleProp<TextStyle>;
  highlightColor: string;
}): React.JSX.Element {
  if (!ranges || ranges.length === 0) {
    return (
      <Text numberOfLines={1} style={style}>
        {text}
      </Text>
    );
  }
  const parts: React.ReactNode[] = [];
  let pos = 0;
  ranges.forEach((r, i) => {
    if (r.start > pos) parts.push(text.slice(pos, r.start));
    if (r.end > r.start) {
      parts.push(
        <Text key={`h${i}`} style={{ color: highlightColor }}>
          {text.slice(r.start, r.end)}
        </Text>,
      );
    }
    pos = Math.max(pos, r.end);
  });
  if (pos < text.length) parts.push(text.slice(pos));
  return (
    <Text numberOfLines={1} style={style}>
      {parts}
    </Text>
  );
}

interface FileTreeProps {
  paths: string[]; // R8 ls-tree output
  selectedFile?: string;
  onFileSelect?: (filePath: string) => void;
  /** [WAVE18 affordance #2] Row download — when provided, file rows render a
   *  trailing download icon (Windows FileTree.tsx:1529-1544). Tapping it
   * downloads WITHOUT selecting/opening the file. */
  onFileDownload?: (filePath: string) => void;
  /** Ancestor paths to reveal (explorer.autoReveal): decompress + expand. */
  initialExpanded?: string[];
}

export const FileTree = memo(({ paths, selectedFile, onFileSelect, onFileDownload, initialExpanded = [] }: FileTreeProps) => {
  const scheme = resolveScheme(useColorScheme()) as IconScheme;
  const p = explorerPalette(scheme);
  const styles = useMemo(() => createStyles(p), [p]);

  /** explorer.autoReveal: the selected file's ancestor folders decompress and
   *  expand; they stay user-collapsible afterwards. */
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(initialExpanded));
  const [noCompress, setNoCompress] = useState<Set<string>>(() => new Set(initialExpanded));

  useEffect(() => {
    if (!selectedFile) return;
    const segs = selectedFile.split('/').filter(Boolean);
    const ancestors: string[] = segs
      .slice(0, -1)
      .map((_, i) => segs.slice(0, i + 1).join('/'));
    setExpanded((prev) => {
      const next = new Set(prev);
      ancestors.forEach((a) => next.add(a));
      return next;
    });
    setNoCompress((prev) => {
      const next = new Set(prev);
      ancestors.forEach((a) => next.add(a));
      return next;
    });
  }, [selectedFile]);

  const tree = useMemo(() => compressChains(buildRawTree(paths), noCompress), [paths, noCompress]);
  const nodes = useMemo(() => flattenVisible(tree, expanded), [tree, expanded]);

  /** Toggle the row's own node (last segment) — folder rows never open. */
  const toggleFolder = useCallback((fullPath: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(fullPath)) next.delete(fullPath);
      else next.add(fullPath);
      return next;
    });
  }, []);

  /** Middle compressed-segment tap — split the chain at that folder
   *  (VS Code compression reveal: the tapped folder becomes its own row). */
  const splitCompression = useCallback((fullPath: string): void => {
    setNoCompress((prev) => {
      if (prev.has(fullPath)) return prev;
      const next = new Set(prev);
      next.add(fullPath);
      return next;
    });
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(fullPath);
      return next;
    });
  }, []);

  // ── WAVE13-S3 / I7: tree find/filter (list.find — the mobile trigger is
  // the always-available TreeSearchBar row instead of Ctrl+F) ───────────────
  // Filter mode: non-matching rows HIDE while their ancestors stay (VS Code
  // TreeFindMode.Filter); matched label slices render in
  // list.highlightForeground; clear/X (the Escape/list.closeFind analog)
  // resets. The fuzzy↔contiguous toggle defaults to FUZZY
  // (TreeFindMatchType.Fuzzy, abstractTree.ts:1176). The pattern resets on
  // close (abstractTree dispose/close).
  const [filterValue, setFilterValue] = useState('');
  const [filterFuzzy, setFilterFuzzy] = useState(true);
  const closeFilter = useCallback((): void => {
    setFilterValue('');
  }, []);
  const filtering = filterValue.trim().length > 0;
  const filterQuery = useMemo<IPreparedQuery | null>(
    () => (filtering ? prepareQuery(filterValue.trim()) : null),
    [filtering, filterValue],
  );
  /** path → matched ranges over the row's DISPLAY label (joined for
   *  compressed chains); [] = passes via descendants (no highlight) — the
   *  three-state (undefined/null/array) contract the segment clipping
   *  consumes. */
  const filterMatches = useMemo(() => {
    const matches = new Map<string, IMatch[]>();
    if (!filterQuery) return matches;
    const allowNonContiguous = filterFuzzy; // TreeFindMatchType.Fuzzy ↔ Contiguous
    const matchNode = (node: TreeNode): boolean => {
      const [score, offsets] = scoreFuzzy(
        node.name,
        filterQuery.normalized,
        filterQuery.normalizedLowercase,
        allowNonContiguous,
      );
      const own: IMatch[] | null = score > 0 ? createMatches(offsets) : null;
      let any = own !== null;
      if (node.kind === 'folder') {
        for (const child of node.children) {
          if (matchNode(child)) any = true;
        }
      }
      if (any) matches.set(node.fullPath, own ?? []);
      return any;
    };
    for (const node of tree) matchNode(node);
    return matches;
  }, [filterQuery, filterFuzzy, tree]);
  /** The filtered row list — matching nodes + their ancestors, all revealed
   *  regardless of the user's collapse state (VS Code refilter semantics).
   *  `expanded` itself is never mutated while filtering — the original
   *  collapse state restores when the pattern clears. */
  const filteredNodes = useMemo(() => {
    if (!filterQuery) return nodes; // empty pattern → normal view
    const out: TreeNode[] = [];
    const walk = (list: TreeNode[]): void => {
      list.forEach((node) => {
        if (!filterMatches.has(node.fullPath)) return;
        out.push(node);
        if (node.kind === 'folder') walk(node.children);
      });
    };
    walk(tree);
    return out;
  }, [filterQuery, filterMatches, tree, nodes]);
  /** The row list the renderer addresses (filtered while the pattern
   *  matches, the expansion view otherwise). */
  const visibleNodes = filterQuery ? filteredNodes : nodes;
  const filterNoMatches = !!filterQuery && visibleNodes.length === 0;

  /** ACTIVE indent-guide rails (abstractTree.ts:567-602): every OPEN folder
   *  owns its own vertical rail for as long as it is open (user: "should be
   *  always visible if open"), plus the selected file's parent (the VS Code
   *  focus rule for a non-collapsed node's parent). */
  const activeRails = useMemo(() => {
    const rails = new Set<string>(expanded);
    if (selectedFile) {
      const segs = selectedFile.split('/').filter(Boolean);
      if (segs.length > 1) rails.add(segs.slice(0, -1).join('/'));
    }
    return rails;
  }, [expanded, selectedFile]);

  const highlightColor = FILTER_HIGHLIGHT_FOREGROUND[scheme];

  const renderNode = useCallback(
    ({ item }: { item: TreeNode }) => {
      const depth = item.depth;
      const indentSize = indentSizeForDepth(depth + 1); // VS Code depth = depth+1
      const isSelected = item.kind === 'file' && selectedFile === item.fullPath;
      const rowBg = isSelected ? p.activeSelectionBackground : undefined;
      const labelColor = isSelected ? p.activeSelectionForeground : p.rowForeground;
      // twistie recolors on selection (list.activeSelectionIconForeground);
      // Seti file glyphs keep their theme color.
      const twistieColor = isSelected ? p.activeSelectionIconForeground : p.rowForeground;
      // WAVE13-S3: while the filter pattern matches, ancestors of matches
      // render EXPANDED (the reference filter reveals matches regardless of
      // the user's collapse state; the original state restores when the box
      // closes — `expanded` is never visually mutated while filtering).
      const rowExpanded = filterQuery
        ? item.kind === 'folder' && item.children.some((child) => filterMatches.has(child.fullPath))
        : expanded.has(item.fullPath);
      // matched ranges over the row's display label; [] = ancestor pass
      // (visible via descendants, no highlight).
      const filterRanges = filterQuery ? filterMatches.get(item.fullPath) ?? null : undefined;

      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${item.kind === 'folder' ? 'Folder' : 'File'} ${item.name}`}
          onPress={() => {
            if (item.kind === 'folder') toggleFolder(item.fullPath);
            else onFileSelect?.(item.fullPath);
          }}
          style={({ pressed }) => [
            styles.row,
            rowBg !== undefined && { backgroundColor: rowBg },
            !isSelected && pressed && { backgroundColor: p.hoverBackground },
            isSelected && styles.rowSelectedOutline,
          ]}
        >
          {/* .monaco-tl-indent — 1px guides at x = 2×indent + k×indent, one
              per ancestor level (abstractTree.ts:546; none for root children).
              Derived from INDENT_PER_LEVEL (NOT hardcoded) so the tree scale
              keeps guide ↔ content alignment: guide k sits exactly at
              depth k+1's indentSize. ALWAYS rendered ('always' mode); full
              stroke when this level's ancestor folder is an active rail (open
              folder / selected file's parent), 40% stroke otherwise
              (tree.css:28-34 + theme tokens). */}
          {depth >= 1 &&
            Array.from({ length: depth }, (_, k) => {
              const pathSegs = item.fullPath.split('/');
              const railOwner = pathSegs.slice(0, k + 1).join('/');
              const railActive = activeRails.has(railOwner);
              return (
                <View
                  key={`guide-${k}`}
                  style={[
                    styles.indentGuide,
                    { left: INDENT_PER_LEVEL * 2 + k * INDENT_PER_LEVEL },
                    !railActive && styles.indentGuideInactive,
                  ]}
                />
              );
            })}

          {item.kind === 'folder' ? (
            <>
              {/* Folder twistie: paddingLeft = indentSize, chevron rotated
                  -90° when collapsed, translateX(3px), 6px gap (tree.css:45-68). */}
              <View
                style={[
                  styles.twistie,
                  { width: indentSize + TWISTIE_WIDTH, paddingLeft: indentSize },
                ]}
              >
                <CodiconGlyph
                  name="chevron-down"
                  size={TWISTIE_WIDTH}
                  color={twistieColor}
                  style={rowExpanded ? undefined : styles.twistieCollapsed}
                />
              </View>
              {/* Compressed chains render "a/b/c" with .5-opacity separators
                  (iconlabel.css:56-59); middle segments split the compression.
                  WAVE13-S3: while the filter box is active, each segment
                  renders its slice of the joined-label match ranges in
                  list.highlightForeground (clipMatchRanges). */}
              <View style={styles.labelWrap}>
                {(() => {
                  let segOffset = 0; // running offset in the joined "a/b/c" label
                  return item.segments.map((seg, i) => {
                    const isLast = i === item.segments.length - 1;
                    const segRanges = filterRanges
                      ? clipMatchRanges(filterRanges, segOffset, seg.name.length)
                      : undefined;
                    segOffset += seg.name.length + 1; // + the '/' separator
                    return (
                      <React.Fragment key={seg.fullPath}>
                        {i > 0 && <Text style={styles.compressionSeparator}>/</Text>}
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Folder ${seg.name}`}
                          hitSlop={4}
                          onPress={(e) => {
                            e.stopPropagation();
                            // last segment = the row's own node → toggle;
                            // middle segment = compression reveal → split ONLY
                            // (the post-split folder keeps VS Code's collapsed
                            // default until the user expands it)
                            if (isLast) toggleFolder(item.fullPath);
                            else splitCompression(seg.fullPath);
                          }}
                          android_ripple={{ color: 'transparent' }}
                        >
                          {({ pressed }) => (
                            <HighlightedLabel
                              text={seg.name}
                              ranges={segRanges}
                              style={[styles.label, { color: labelColor }, pressed && styles.segmentPressed]}
                              highlightColor={highlightColor}
                            />
                          )}
                        </Pressable>
                      </React.Fragment>
                    );
                  });
                })()}
              </View>
            </>
          ) : (
            <>
              {/* align-icons-and-twisties: file rows have NO twistie slot —
                  the Seti icon starts exactly at indentSize. */}
              <View style={{ paddingLeft: indentSize }} />
              <SetiGlyph def={resolveSetiIcon(item.name, scheme)} />
              <View style={styles.labelWrap}>
                <HighlightedLabel
                  text={item.name}
                  ranges={filterRanges}
                  style={[styles.label, { color: labelColor }]}
                  highlightColor={highlightColor}
                />
              </View>
              {/* [WAVE18 affordance #2] Row download (Windows hover-action
                  pattern — RN renders it always; stopPropagation so the tap
                  never opens the file). */}
              {onFileDownload ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Download ${item.name}`}
                  hitSlop={6}
                  onPress={(e) => {
                    e.stopPropagation();
                    onFileDownload(item.fullPath);
                  }}
                  style={styles.downloadBtn}
                >
                  <DownloadIcon size={15} color={labelColor} />
                </Pressable>
              ) : null}
            </>
          )}
        </Pressable>
      );
    },
    [
      activeRails,
      expanded,
      filterMatches,
      filterQuery,
      highlightColor,
      onFileDownload,
      onFileSelect,
      p,
      scheme,
      selectedFile,
      splitCompression,
      styles,
      toggleFolder,
    ],
  );

  return (
    <View style={styles.container}>
      {/* WAVE13-S3 / I7 — the tree type-to-filter row (compact always-on
          mobile form of VS Code's .monaco-tree-type-filter overlay). */}
      <TreeSearchBar
        value={filterValue}
        onChangeText={setFilterValue}
        onReset={closeFilter}
        fuzzy={filterFuzzy}
        onToggleFuzzy={() => setFilterFuzzy((v) => !v)}
        noMatches={filterNoMatches}
        scheme={scheme}
      />
      <FlatList
        data={visibleNodes}
        keyExtractor={(item) => `${item.kind}:${item.fullPath}`}
        renderItem={renderNode}
        initialNumToRender={24}
        windowSize={10}
        // touch analogs of the reference filter focus semantics: taps on
        // rows act WITHOUT first dismissing the keyboard, and dragging the
        // list dismisses it while the pattern stays live.
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: TREE_BOTTOM_PADDING }} // one blank row (explorerView.ts:575)
        ListEmptyComponent={
          filterNoMatches ? (
            // WAVE13-S3 filter empty state — the reference renderMessage
            // warning row (abstractTree.ts:1104-1109), dim descriptionForeground.
            <Text style={[styles.filterEmptyText, { color: DIM_FOREGROUND[scheme] }]}>
              {FILTER_EMPTY_LABEL}
            </Text>
          ) : (
            <Text style={styles.emptyText}>No files yet — the agent writes files server-side.</Text>
          )
        }
      />
    </View>
  );
});

FileTree.displayName = 'FileTree';

const createStyles = (p: ReturnType<typeof explorerPalette>) =>
  StyleSheet.create({
    // wrapper for the search row + the list (the list itself keeps the
    // ScrollView base flexGrow:1 → fills the remaining wrapper height)
    container: {
      flex: 1,
      minWidth: 0,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      height: ROW_HEIGHT, // markdown-matched explorer row (VS Code exact: 22; bump: 26; 2×: 52)
      // NO overflow:'hidden' here — the Seti glyph's font box is as tall as the
      // row and must be allowed to draw edge-to-edge (clipping it was the
      // "icon getting cut off" bug; labelWrap clips the LABEL instead).
    },
    // 1px inset outline — list.focusAndSelectionOutline (listWidget.ts:980-1007)
    rowSelectedOutline: { borderWidth: 1, borderColor: p.focusAndSelectionOutline },
    indentGuide: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: 1,
      backgroundColor: p.indentGuidesStroke, // tree.indentGuidesStroke (ACTIVE rail)
    },
    indentGuideInactive: {
      backgroundColor: p.inactiveIndentGuidesStroke, // 40% — tree.inactiveIndentGuidesStroke
    },
    twistie: {
      height: ROW_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 8, // twistie padding-right 6 (tree.css:50) — markdown-matched scale
      transform: [{ translateX: TWISTIE_TRANSLATE_X }],
    },
    // collapsed = rotate(-90deg) (tree.css:66-68 — collapsed rotates the
    // chevron-down "treeItemExpanded" glyph)
    twistieCollapsed: { transform: [{ rotate: '-90deg' }] },
    labelWrap: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      overflow: 'hidden',
    },
    label: {
      fontSize: LABEL_FONT_SIZE,
      lineHeight: LABEL_LINE_HEIGHT,
      color: p.rowForeground,
      includeFontPadding: false,
    },
    // focused compressed segment underlines (explorerviewlet.css:77-88)
    segmentPressed: { textDecorationLine: 'underline' },
    // [WAVE18 affordance #2] Row-right download target (Windows .ftx-dl —
    // 28px square icon slot at the row's trailing edge; opacity 0.65 keeps
    // it quieter than the label until pressed).
    downloadBtn: {
      width: 28,
      height: ROW_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',
      opacity: 0.65,
    },
    compressionSeparator: {
      fontSize: LABEL_FONT_SIZE,
      lineHeight: LABEL_LINE_HEIGHT,
      color: p.rowForeground,
      opacity: 0.5,
      marginHorizontal: 3, // iconlabel.css:56-59 (2px — markdown-matched scale)
      includeFontPadding: false,
    },
    emptyText: {
      color: p.rowForeground,
      fontSize: LABEL_FONT_SIZE,
      textAlign: 'center',
      paddingVertical: 24,
    },
    // WAVE13-S3 filter empty state — the reference renderMessage warning row
    // (abstractTree.ts:1104-1109), dim descriptionForeground, centered
    // (color passed inline — DIM_FOREGROUND is scheme-keyed).
    filterEmptyText: {
      fontSize: LABEL_FONT_SIZE,
      textAlign: 'center',
      paddingVertical: 22,
    },
  });

// TWISTIE_WIDTH re-exported for documentation consumers; the twistie itself
// renders via CodiconGlyph 'chevron-down' — codicon.treeItemExpanded is an
// alias of the same \uEAB4 glyph (codicons.ts:26).
export { TWISTIE_WIDTH };
