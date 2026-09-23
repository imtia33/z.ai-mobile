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
 * Data source (PORT CHARTER): R8 `POST /workspaces/files/ls-tree` string[] —
 * the server sandbox is authoritative; read-only.
 */

import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { CodiconGlyph, SetiGlyph } from './SetiGlyph';
import { resolveSetiIcon, type IconScheme } from './seti-icons';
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
} from './explorer-theme';
import { resolveScheme } from '@/constants/tokens';

const DEFAULT_HIDDEN_FILES = [/\/node_modules\//, /^node_modules\//, /\/\.next/, /^\.next/, /\/\.astro/];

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

function isHidden(path: string): boolean {
  return DEFAULT_HIDDEN_FILES.some((re) => re.test(`/${path}`) || re.test(path));
}

/** VS Code compareFileNamesDefault: case-insensitive, case-sensitive tiebreak. */
function compareNames(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Raw (uncompressed) tree — folders sorted first, VS Code name order. */
function buildRawTree(paths: string[]): TreeNode[] {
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

interface FileTreeProps {
  paths: string[]; // R8 ls-tree output
  selectedFile?: string;
  onFileSelect?: (filePath: string) => void;
  /** Ancestor paths to reveal (explorer.autoReveal): decompress + expand. */
  initialExpanded?: string[];
}

export const FileTree = memo(({ paths, selectedFile, onFileSelect, initialExpanded = [] }: FileTreeProps) => {
  const scheme = resolveScheme(useColorScheme()) as IconScheme;
  const p = explorerPalette(scheme);
  const styles = useMemo(() => createStyles(p), [p]);

  /** explorer.autoReveal: the selected file's ancestor folders decompress and
   * expand; they stay user-collapsible afterwards. */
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
   * (VS Code compression reveal: the tapped folder becomes its own row). */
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
                  style={expanded.has(item.fullPath) ? undefined : styles.twistieCollapsed}
                />
              </View>
              {/* Compressed chains render "a/b/c" with .5-opacity separators
                  (iconlabel.css:56-59); middle segments split the compression. */}
              <View style={styles.labelWrap}>
                {item.segments.map((seg, i) => {
                  const isLast = i === item.segments.length - 1;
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
                          <Text
                            numberOfLines={1}
                            style={[styles.label, { color: labelColor }, pressed && styles.segmentPressed]}
                          >
                            {seg.name}
                          </Text>
                        )}
                      </Pressable>
                    </React.Fragment>
                  );
                })}
              </View>
            </>
          ) : (
            <>
              {/* align-icons-and-twisties: file rows have NO twistie slot —
                  the Seti icon starts exactly at indentSize. */}
              <View style={{ paddingLeft: indentSize }} />
              <SetiGlyph def={resolveSetiIcon(item.name, scheme)} />
              <View style={styles.labelWrap}>
                <Text numberOfLines={1} style={[styles.label, { color: labelColor }]}>
                  {item.name}
                </Text>
              </View>
            </>
          )}
        </Pressable>
      );
    },
    [activeRails, expanded, onFileSelect, p, scheme, selectedFile, splitCompression, styles, toggleFolder],
  );

  return (
    <FlatList
      data={nodes}
      keyExtractor={(item) => `${item.kind}:${item.fullPath}`}
      renderItem={renderNode}
      initialNumToRender={24}
      windowSize={10}
      contentContainerStyle={{ paddingBottom: TREE_BOTTOM_PADDING }} // one blank row (explorerView.ts:575)
      ListEmptyComponent={
        <Text style={styles.emptyText}>No files yet — the agent writes files server-side.</Text>
      }
    />
  );
});

FileTree.displayName = 'FileTree';

const createStyles = (p: ReturnType<typeof explorerPalette>) =>
  StyleSheet.create({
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
  });

// TWISTIE_WIDTH re-exported for documentation consumers; the twistie itself
// renders via CodiconGlyph 'chevron-down' — codicon.treeItemExpanded is an
// alias of the same \uEAB4 glyph (codicons.ts:26).
export { TWISTIE_WIDTH };
