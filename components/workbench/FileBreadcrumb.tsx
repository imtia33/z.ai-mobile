/**
 * FileBreadcrumb.tsx — RN port of Amplify `app/components/workbench/FileBreadcrumb.tsx`.
 *
 * Amplify anatomy kept: path segments split on "/", chevron separators (i-ph:caret-right
 * → chevron-right), file icon on the LAST segment only, last segment styled as current.
 * Mobile adaptation: Amplify opens a folder DropdownMenu per segment (Radix); on RN a
 * segment tap calls onSegmentPress(path) — the workbench jumps the Code tab tree to that
 * folder (no popover layer exists in this pass).
 */

import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { getFileTypeIconClass } from './file-icon-map';
import { resolveScheme, theme } from '@/constants/tokens';

interface FileBreadcrumbProps {
  /** Full workspace-relative path, e.g. "app/page.tsx". */
  path: string;
  onSegmentPress?: (pathUpToSegment: string) => void;
}

export const FileBreadcrumb = memo(({ path, onSegmentPress }: FileBreadcrumbProps) => {
  const scheme = resolveScheme(useColorScheme());
  const t = theme(scheme);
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
                <Icon name={getFileTypeIconClass(segment)} size={14} color={t.workbenchAccent} />
                <Text style={[styles.lastText, { color: t.foreground }]} numberOfLines={1}>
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
                <Text style={[styles.segmentText, { color: t.muted }]}>{segment}</Text>
              </Pressable>
            )}
            {!isLast && <Icon name="chevron-right" size={14} color={t.muted} style={styles.chevron} />}
          </View>
        );
      })}
    </View>
  );
});

FileBreadcrumb.displayName = 'FileBreadcrumb';

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', overflow: 'hidden', flex: 1 },
  segmentRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  lastSegment: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  // text colors ride inline — t.muted (segment) / t.foreground (last segment)
  segmentText: { fontSize: 12 },
  lastText: { fontSize: 12.5, fontWeight: '700', marginLeft: 4 },
  chevron: { marginHorizontal: 2 },
});
