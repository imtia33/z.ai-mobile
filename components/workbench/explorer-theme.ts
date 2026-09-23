/**
 * explorer-theme.ts — VS Code Explorer color/size spec, exact values.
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
 */

/** Light vs dark side of a VS Code theme pair. */
export type VsScheme = 'dark' | 'light';

/** Row geometry — VS Code explorer, exact px. */
export const ROW_HEIGHT = 22; // explorerViewer.ts:80 (height & line-height)
export const INDENT_PER_LEVEL = 8; // workbench.tree.indent default (listService.ts:1417)
export const LABEL_FONT_SIZE = 13; // workbench shell font-size (style.css:48-55)
export const LABEL_LINE_HEIGHT = 22; // explorerviewlet.css:17-21
/** Seti icon font-size: 150% of the 13px base (fileIconThemeData.ts:412). */
export const SETI_ICON_FONT_SIZE = LABEL_FONT_SIZE * 1.5; // 19.5
/** .file-icon::before box: width 16, height 22, padding-right 6 (iconlabel.css:14-32). */
export const ICON_BOX = 16;
export const ICON_GAP = 6;
/** Twistie: 16px chevron slot, visually shifted +3px (tree.css:45-55). */
export const TWISTIE_WIDTH = 16;
export const TWISTIE_TRANSLATE_X = 3;
/** Tree bottom padding: one extra blank row (explorerView.ts:575). */
export const TREE_BOTTOM_PADDING = 22;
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
