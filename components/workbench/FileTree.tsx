/**
 * FileTree.tsx — RN port of Amplify `app/components/workbench/FileTree.tsx`.
 *
 * Amplify anatomy kept:
 *   · folders-first tree with collapsible folders (i-ph:caret-right/down → chevron-right/down)
 *   · depth indentation: 6 + depth * NODE_PADDING_LEFT (NODE_PADDING_LEFT = 8)
 *   · per-node icon via getFileTypeIconClass() (file-icon-map.ts port)
 *   · DEFAULT_HIDDEN_FILES filter: node_modules, .next, .astro
 *   · selected file row highlighted
 * Data source differs (PORT CHARTER): Amplify reads the in-browser WebContainer FileMap;
 * here the tree is built from R8 `POST /workspaces/files/ls-tree` string[] (server-side
 * sandbox is authoritative). Read-only — no create/rename/delete (no z.ai write API).
 */

import React, { memo, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { getFileTypeIconClass, getFileTypeIconColor } from './file-icon-map';
import { resolveScheme, theme, type ColorPalette } from '@/constants/tokens';

export const NODE_PADDING_LEFT = 8;
const DEFAULT_HIDDEN_FILES = [/\/node_modules\//, /^node_modules\//, /\/\.next/, /^\.next/, /\/\.astro/];

export interface TreeNode {
  kind: 'folder' | 'file';
  name: string;
  fullPath: string;
  depth: number;
  children: TreeNode[];
}

function isHidden(path: string): boolean {
  return DEFAULT_HIDDEN_FILES.some((re) => re.test(`/${path}`) || re.test(path));
}

/** Build a folder/file tree from R8 ls-tree paths (folders sorted first, alpha). */
export function buildFileTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { kind: 'folder', name: '/', fullPath: '', depth: -1, children: [] };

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
          children: [],
        };
        node.children.push(child);
      }
      node = child;
    });
  }

  const sortChildren = (node: TreeNode): void => {
    node.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    node.children.forEach(sortChildren);
  };
  sortChildren(root);

  return root.children;
}

/** DFS flatten honoring expanded folders (Amplify's collapsed-folder logic). */
export function flattenVisible(tree: TreeNode[], expanded: Set<string>, openDirs: boolean): TreeNode[] {
  const out: TreeNode[] = [];
  const walk = (nodes: TreeNode[]): void => {
    nodes.forEach((node) => {
      out.push(node);
      if (node.kind === 'folder' && (expanded.has(node.fullPath) || openDirs)) walk(node.children);
    });
  };
  walk(tree);
  return out;
}

interface FileTreeProps {
  paths: string[]; // R8 ls-tree output
  selectedFile?: string;
  onFileSelect?: (filePath: string) => void;
  /** Pre-expanded folders (e.g. the folder of the selected file). */
  initialExpanded?: string[];
}

export const FileTree = memo(({ paths, selectedFile, onFileSelect, initialExpanded = [] }: FileTreeProps) => {
  const scheme = resolveScheme(useColorScheme());
  const t = theme(scheme);
  const styles = useMemo(() => createStyles(t), [t]);
  const tree = useMemo(() => buildFileTree(paths), [paths]);
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const init = new Set<string>(initialExpanded);
    // Default-open top-level folders (Amplify expand folders at depth < 1)
    tree.forEach((n) => {
      if (n.kind === 'folder') init.add(n.fullPath);
    });
    return init;
  });

  const nodes = useMemo(() => flattenVisible(tree, expanded, false), [tree, expanded]);

  const toggleFolder = (fullPath: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(fullPath)) next.delete(fullPath);
      else next.add(fullPath);
      return next;
    });
  };

  const renderNode = ({ item }: { item: TreeNode }) => {
    if (item.kind === 'folder') {
      const isOpen = expanded.has(item.fullPath);
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Folder ${item.name}`}
          onPress={() => toggleFolder(item.fullPath)}
          style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        >
          <View style={{ paddingLeft: 6 + item.depth * NODE_PADDING_LEFT }} />
          <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size={16} color={t.muted} />
          <Icon name="folder" size={18} color={t.warning} style={styles.iconGap} />
          <Text style={[styles.name, styles.folderName]} numberOfLines={1}>
            {item.name}
          </Text>
        </Pressable>
      );
    }

    const selected = selectedFile === item.fullPath;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`File ${item.name}`}
        onPress={() => onFileSelect?.(item.fullPath)}
        style={({ pressed }) => [styles.row, pressed && styles.rowPressed, selected && styles.rowSelected]}
      >
        <View style={{ paddingLeft: 6 + (item.depth + 1) * NODE_PADDING_LEFT }} />
        {/* vscode-style per-type accent (user: colored icons, not bland) */}
        <Icon name={getFileTypeIconClass(item.name)} size={18} color={getFileTypeIconColor(item.name)} />
        <Text style={[styles.name, selected && styles.nameSelected]} numberOfLines={1}>
          {item.name}
        </Text>
      </Pressable>
    );
  };

  return (
    <FlatList
      data={nodes}
      keyExtractor={(item) => `${item.kind}:${item.fullPath}`}
      renderItem={renderNode}
      initialNumToRender={24}
      windowSize={10}
      contentContainerStyle={{ paddingVertical: 4, paddingBottom: 24 }}
      ListEmptyComponent={
        <Text style={styles.emptyText}>No files yet — the agent writes files server-side.</Text>
      }
    />
  );
});

FileTree.displayName = 'FileTree';

const createStyles = (t: ColorPalette) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 44, // RULES.md touch target
      paddingRight: 12,
    },
    rowPressed: { backgroundColor: t.elements.itemBackgroundActive },
    rowSelected: { backgroundColor: t.elements.itemBackgroundAccent },
    iconGap: { marginLeft: 4 },
    name: { color: t.foreground, fontSize: 13.5, marginLeft: 8, flex: 1 },
    folderName: { fontWeight: '600' },
    // Selected-row text: the workbench accent at 70% alpha (B3) — token-derived
    // selection tint, no raw literal.
    nameSelected: { color: `${t.workbenchAccent}B3` },
    emptyText: { color: t.muted, fontSize: 12.5, textAlign: 'center', paddingVertical: 24 },
  });
