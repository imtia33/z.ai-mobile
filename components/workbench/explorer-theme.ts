/**
 * explorer-theme.ts — VS Code Explorer color/size spec.
 *
 * Sources (microsoft/vscode @ 45dd7fa, researched 1:1 — no approximations):
 *  · Sizes: ExplorerDelegate.ITEM_HEIGHT = 22 (workbench/contrib/files/browser/
 *    views/explorerViewer.ts:80); indent 8px/level, base 8 (platform/list/browser/
 *    listService.ts:1417-1423 + base/browser/ui/tree/abstractTree.ts:345,440);
 *    Seti icon font 150% × 13px = 19.5px (services/themes/browser/
 *    fileIconThemeData.ts:401,412 + workbench/browser/media/style.css:48-55);
 *    twistie chevron 16px, translateX(3px), 6px gap (base/browser/ui/tree/
 *    media/tree.css:45-55); icon box 16px + padding-right 6px (base/browser/
 *    ui/iconLabel/iconlabel.css:14-32); bottom pad = one 22px row
 *    (explorerView.ts:575).
 *  · Colors: Dark Modern / Light Modern (extensions/theme-defaults/themes/
 *    dark_modern.json, light_modern.json) resolved against registerColor
 *    fallbacks (platform/theme/common/colors/listColors.ts, baseColors.ts,
 *    miscColors.ts). Dark Modern defines NO list.* keys → fallbacks apply;
 *    Light Modern overrides selection/hover to greys.
 *
 * MOBILE LEGIBILITY SCALE (2026-09-23, user: "the font is too small, the icon
 * container is small as well — it's getting cut off"): the desktop px above are
 * unreadable at phone size and the 19.5px Seti glyph overflows its 16px box
 * inside a 22px row. Every constant below therefore carries the EXACT VS Code
 * value in a comment next to the shipped mobile value — colors stay exact,
 * sizes are the sanctioned mobile bump.
 *
 * 2× TREE SCALE (2026-09-23, user: "the workspace file tree fonts and icon —
 * make them 2 times the current size"): every tree geometry constant was
 * DOUBLED from the first mobile bump (row 26→52, label 14→28, icon box 20→40,
 * twistie 18→36, indent 8→16, gaps 6→12, translate 3→6).
 *
 * MARKDOWN-MATCH SCALE (2026-09-23, user: "the workspace fonts and icon size
 * are too big — same size as the markdown text font"): the tree now renders
 * at the chat markdown BODY size — NativeMarkdown.tsx answer paragraph/list
 * fontSize 18 (thinking panel: 14; block math: 16). All geometry is the 2×
 * design scaled by 18/28 (≈0.643), which also stays proportionate to VS Code
 * (18 ≈ 13px × 1.385): row 52→34, label 28→18, icon box 40→26, twistie
 * 36→22, indent 16→10, gaps 12→8, translate 6→4. The Seti glyph keeps the
 * VS Code 150%-of-label rule (fileIconThemeData.ts:412) → 27. Non-tree
 * consumers that share SetiGlyph pin their own boxSize/height (AgentOutput
 * artifact cards) — their glyph derives from (height/ROW_HEIGHT), so the
 * ROW_HEIGHT change shifts those glyphs by ~1.7% (imperceptible); their
 * pinned box/height values are untouched. FileBreadcrumb rides this scale.
 */

/** Light vs dark side of a VS Code theme pair. */
export type VsScheme = 'dark' | 'light';

/** Row geometry — VS Code explorer anatomy at the markdown-matched scale
 *  (2026-09-23, user: "same size as the markdown text font" — label = the
 *  18px chat answer body, rest scaled by 18/28 from the 2× design).
 *  VS Code exact: 22 (explorerViewer.ts:80 height & line-height); first mobile
 *  bump: 26; 2×: 52. */
export const ROW_HEIGHT = 34;
export const INDENT_PER_LEVEL = 10; // workbench.tree.indent default 8 (listService.ts:1417); bump 16
export const LABEL_FONT_SIZE = 18; // markdown answer body (NativeMarkdown paragraph); VS Code exact: 13; bump 14; 2×: 28
export const LABEL_LINE_HEIGHT = 34; // VS Code exact: 22 (explorerviewlet.css:17-21) = ROW_HEIGHT
/** Seti icon font-size: 150% of the label base (fileIconThemeData.ts:412). */
export const SETI_ICON_FONT_SIZE = LABEL_FONT_SIZE * 1.5; // 27 (VS Code: 19.5; bump: 21; 2×: 42)
/** .file-icon::before box: padding-right 6 (iconlabel.css:14-32). Width is the
 *  mobile bump — VS Code exact: 16; the glyph is centered with an explicit
 *  line-height so nothing clips (user: "icon container … getting cut off"). */
export const ICON_BOX = 26; // VS Code exact: 16; bump 20; 2×: 40
export const ICON_GAP = 8; // exact 6; 2×: 12
/** Twistie: chevron slot, visually shifted +3px (tree.css:45-55).
 *  VS Code exact: 16 — scaled with the row (bump: 18; 2×: 36). */
export const TWISTIE_WIDTH = 22;
export const TWISTIE_TRANSLATE_X = 4; // exact 3; 2×: 6
/** Tree bottom padding: one extra blank row (explorerView.ts:575). */
export const TREE_BOTTOM_PADDING = ROW_HEIGHT;
/** codicon twistie glyph — codicon.treeItemExpanded ≡ \uEAB4 (chevron-down shape;
 *  collapsed state rotates it -90°, tree.css:66-68). */
export const TWISTIE_CODEPOINT = 0xeab4;

export interface ExplorerPalette {
  /** sideBar.background (dark_modern.json:82 / light_modern.json:97). */
  sidebarBackground: string;
  /** Row text: sideBar.foreground → #CCCCCC / #3B3B3B
   *  (dark_modern.json:84 / light_modern.json:99). */
  rowForeground: string;
  /** list.hoverBackground — dark: registerColor fallback #2A2D2E
   *  (listColors.ts:65-67; Dark Modern sets nothing), light: #F2F2F2
   *  (light_modern.json:63). */
  hoverBackground: string;
  /** list.activeSelectionBackground — dark: fallback #04395E
   *  (listColors.ts:33-35), light: #E8E8E8 (light_modern.json:60). */
  activeSelectionBackground: string;
  /** list.activeSelectionForeground — dark: fallback #FFFFFF
   *  (listColors.ts:37-39), light: #000000 (light_modern.json:61). */
  activeSelectionForeground: string;
  /** list.activeSelectionIconForeground — recolors .codicon (the twistie) on
   *  selected rows; dark #FFFFFF (dark_vs.json:35), light #000000
   *  (light_modern.json:62). Seti FILE glyphs are NOT .codicon and keep
   *  their theme color (fileIconThemeData.ts:430-448 emits color: on
   *  .file-icon::before — different selector than the list's .codicon rule). */
  activeSelectionIconForeground: string;
  /** list.focusAndSelectionOutline → focusBorder: dark #0078D4
   *  (dark_modern.json:47 via listColors.ts:25-31), light #005FB8
   *  (light_modern.json:64,49). Drawn 1px inset (listWidget.ts:980-1007). */
  focusAndSelectionOutline: string;
  /** tree.indentGuidesStroke — fallback #585858 / #a9a9a9
   *  (listColors.ts:130-132). */
  indentGuidesStroke: string;
  /** tree.inactiveIndentGuidesStroke = 40% transparent active stroke
   *  (listColors.ts:134-136; Color.transparent ×0.4 → alpha 66). */
  inactiveIndentGuidesStroke: string;
}

/** Dark Modern (defaults where the theme is silent) — exact hex. */
export const EXPLORER_DARK: ExplorerPalette = {
  sidebarBackground: '#181818',
  rowForeground: '#CCCCCC',
  hoverBackground: '#2A2D2E',
  activeSelectionBackground: '#04395E',
  activeSelectionForeground: '#FFFFFF',
  activeSelectionIconForeground: '#FFFFFF',
  focusAndSelectionOutline: '#0078D4',
  indentGuidesStroke: '#585858',
  inactiveIndentGuidesStroke: '#58585866',
};

/** Light Modern — exact hex. */
export const EXPLORER_LIGHT: ExplorerPalette = {
  sidebarBackground: '#F8F8F8',
  rowForeground: '#3B3B3B',
  hoverBackground: '#F2F2F2',
  activeSelectionBackground: '#E8E8E8',
  activeSelectionForeground: '#000000',
  activeSelectionIconForeground: '#000000',
  focusAndSelectionOutline: '#005FB8',
  indentGuidesStroke: '#a9a9a9',
  inactiveIndentGuidesStroke: '#a9a9a966',
};

export function explorerPalette(scheme: VsScheme): ExplorerPalette {
  return scheme === 'light' ? EXPLORER_LIGHT : EXPLORER_DARK;
}

/** indentSize for a row at VS Code depth (root children = depth 1):
 *  8 + (depth − 1) × 8 (abstractTree.ts:345,440 — DefaultIndent 8). */
export function indentSizeForDepth(depth: number): number {
  return INDENT_PER_LEVEL + Math.max(0, depth - 1) * INDENT_PER_LEVEL;
}
