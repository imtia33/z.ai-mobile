/**
 * FileBreadcrumb.tsx — RN port of Amplify `app/components/workbench/FileBreadcrumb.tsx`.
 *
 * Amplify anatomy kept: path segments split on "/", chevron separators (i-ph:caret-right
 * → chevron-right), file icon on the LAST segment only, last segment styled as current.
 * Mobile adaptation: Amplify opens a folder DropdownMenu per segment (Radix); on RN a
 * segment tap calls onSegmentPress(path) — the workbench jumps the Code tab tree to that
 * folder (no popover layer exists in this pass).
 */

import React, { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { CodiconGlyph, SetiGlyph } from './SetiGlyph';
import { resolveSetiIcon, type IconScheme } from './seti-icons';
import { resolveScheme, theme } from '@/constants/tokens';

interface FileBreadcrumbProps {
  /** Full workspace-relative path, e.g. "app/page.tsx". */
  path: string;
  onSegmentPress?: (pathUpToSegment: string) => void;
}

export const FileBreadcrumb = memo(({ path, onSegmentPress }: FileBreadcrumbProps) => {
  const scheme = resolveScheme(useColorScheme()) as IconScheme;
  const t = theme(scheme);
  const styles = useMemo(() => createStyles(t), [t]);
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  return (
    <View style={styles.row}>
      {segments.map((segment, index) => {
        const isLast = index === segments.length - 1;
        const pathUpTo = segments.slice(0, index + 1).join('/');
        return (
          <View key={index} style={styles.segmentRow}>
            {isLast ? (
              <View style={styles.lastSegment}>
                {/* VS Code file representation: Seti glyph keeps its own
                    theme color (breadcrumbs never recolor the file icon). */}
                <SetiGlyph def={resolveSetiIcon(segment, scheme)} />
                <Text style={styles.lastText} numberOfLines={1}>
                  {segment}
                </Text>
              </View>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Folder ${segment}`}
                hitSlop={6}
                onPress={() => onSegmentPress?.(pathUpTo)}
              >
                <Text style={styles.segmentText}>{segment}</Text>
              </Pressable>
            )}
            {!isLast && <CodiconGlyph name="chevron-right" size={18} color={t.muted} style={styles.chevron} />}
          </View>
        );
      })}
    </View>
  );
});

FileBreadcrumb.displayName = 'FileBreadcrumb';

const createStyles = (t: ReturnType<typeof theme>) =>
  StyleSheet.create({
    row: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', overflow: 'hidden', flex: 1 },
    segmentRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
    lastSegment: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
    // text colors ride inline — t.muted (segment) / t.foreground (last segment)
    // 2026-09-23: bumped with the tree's mobile legibility scale (was 12 / 12.5),
    // then 2× with the tree scale (was 13 / 13.5), now the markdown-matched
    // scale (user: "same size as the markdown text font") — 26/27 × 18/28.
    // The Seti glyph rides SetiGlyph's defaults (markdown-matched tree scale).
    segmentText: { fontSize: 17, color: t.muted },
    // SetiGlyph carries the trailing gap (VS Code .file-icon::before)
    lastText: { fontSize: 18, fontWeight: '700', color: t.foreground },
    chevron: { marginHorizontal: 4 },
  });
