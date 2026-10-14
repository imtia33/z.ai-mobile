/**
 * StatusHistoryGroup — React Native port of Amplify's tool-invocation rows
 * for z.ai status events (Message.statusHistory — R2 §5.1, opaque
 * { action, ... } payloads pushed verbatim by the server).
 *
 * [FORM] ToolInvocationGroup.tsx (bordered group container) +
 * ToolInvocationItem.tsx (row anatomy):
 *   ┌────────────────────────────────────────────────┐
 *   │ [icon] Searching the web…          Running...  │ ← pending: shimmer + "…"
 *   │ [icon] Read file  src/index.ts         Done    │ ← result: green/red
 *   └────────────────────────────────────────────────┘
 *   - group: my-2 border borderColor rounded-md overflow-hidden (Group.tsx:16)
 *   - row: p-2, bg depth-2, text-sm; summary in mono textSecondary truncated
 *     (Item.tsx:216-241); tap toggles a mono details drawer
 *     (Item.tsx:243-277, p-3 text-xs font-mono bg depth-3) — here the drawer
 *     shows the raw status JSON (payload is opaque per R2 §5.1), truncated
 *     with the same 400/1200-char guard spirit as Item.tsx renderResult().
 *   - streaming: the LAST row shimmers ("Running...") per the build order —
 *     W3-SHIM: the exact TextShimmer sweep (desktop StatusChips.tsx:218);
 *     completed rows show Done/Failed with --icon-success / --icon-error
 *     (Item.tsx:231-240).
 *   - 44px tap targets: rows are minHeight 40 + hitSlop.
 */
import React, { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import type { MessageStatusHistory } from '@/lib/types';
import { theme, resolveScheme, fonts, type ColorPalette } from '@/constants/tokens';
import { TextShimmer } from '../TextShimmer';

export interface StatusHistoryGroupProps {
  statuses: MessageStatusHistory[];
  isStreaming?: boolean;
}

const DETAILS_MAX_CHARS = 1200; // ToolInvocationItem.tsx:170 result truncation

/** ToolInvocationItem TOOL_FRIENDLY_NAMES spirit → z.ai action vocabulary. */
function prettifyAction(action: string): string {
  if (!action) return 'Working';
  const words = action.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function friendlyLabel(entry: MessageStatusHistory): string {
  // R2 §5.1: additional label-ish fields pass through opaquely — surface the
  // first human-readable one if the server sent it.
  for (const key of ['label', 'text', 'title', 'content', 'message']) {
    const v = entry[key];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return prettifyAction(typeof entry.action === 'string' ? entry.action : '');
}

/** ToolInvocationItem TOOL_ICONS mapping, keyword-based for the z.ai vocabulary. */
function iconForAction(action: string): string {
  const a = (action || '').toLowerCase();
  if (a.includes('search') || a.includes('web') || a.includes('brows')) return 'magnify';
  if (a.includes('file') || a.includes('read') || a.includes('document')) return 'file-document-outline';
  if (a.includes('terminal') || a.includes('exec') || a.includes('command') || a.includes('shell')) return 'console';
  if (a.includes('think') || a.includes('reason')) return 'brain';
  if (a.includes('image') || a.includes('vision')) return 'image-outline';
  if (a.includes('code')) return 'code-tags';
  return 'wrench'; // Item.tsx:198 default
}

const styles = StyleSheet.create({
  group: {
    // ToolInvocationGroup: my-2 border rounded-md overflow-hidden
    // (border/bg are themed inline — borderColor c.border / bg c.elements.bgDepth2)
    marginTop: 8,
    marginBottom: 8,
    borderWidth: 1,
    borderRadius: 6,
    overflow: 'hidden',
  },
  row: {
    // ToolInvocationItem row: flex items-center gap-2 p-2 text-sm bg depth-2
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  rowLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  rowStatus: {
    fontSize: 12,
  },
  details: {
    // Item.tsx details drawer: p-3 text-xs font-mono bg depth-3
    padding: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  detailsText: {
    fontFamily: fonts.mono,
    fontSize: 11,
    lineHeight: 16,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});

type ChipStyles = typeof styles;

function StatusRow({
  entry,
  pending,
  failed,
  showDivider,
  c,
  styles,
}: {
  entry: MessageStatusHistory;
  pending: boolean;
  failed: boolean;
  showDivider: boolean;
  c: ColorPalette;
  styles: ChipStyles;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const label = friendlyLabel(entry);
  const details = useMemo(() => {
    try {
      const json = JSON.stringify(entry, null, 2);
      return json.length > DETAILS_MAX_CHARS ? json.slice(0, DETAILS_MAX_CHARS) + '…' : json;
    } catch {
      return String(entry.action ?? '');
    }
  }, [entry]);

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={showDetails ? `Hide details for ${label}` : `Show details for ${label}`}
        onPress={() => setShowDetails(!showDetails)}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: c.elements.bgDepth3 }]}
        hitSlop={{ top: 2, bottom: 2 }}
      >
        <MaterialCommunityIcons
          name={iconForAction(typeof entry.action === 'string' ? entry.action : '')}
          size={16}
          color={c.elements.iconSecondary}
        />
        <Text style={[styles.rowLabel, { color: c.elements.textPrimary }]} numberOfLines={1}>
          {pending ? `${label}...` : label}
        </Text>
        {pending ? (
          // W3-SHIM: the "Running" status shimmers with the exact gradient
          // sweep (desktop StatusChips.tsx:218 — rowStatus 12px rides the
          // style; the sweep owns the color via its zinc pair).
          <TextShimmer style={styles.rowStatus}>Running</TextShimmer>
        ) : (
          <Text style={[styles.rowStatus, { color: failed ? c.elements.iconError : c.elements.iconSuccess }]}>
            {failed ? 'Failed' : 'Done'}
          </Text>
        )}
      </Pressable>

      {showDetails && (
        <View style={[styles.details, { backgroundColor: c.elements.bgDepth3, borderTopColor: c.border }]}>
          <Text style={[styles.detailsText, { color: c.elements.textSecondary }]} selectable>
            {details}
          </Text>
        </View>
      )}
      {showDivider && <View style={[styles.divider, { backgroundColor: c.border }]} />}
    </View>
  );
}

function StatusHistoryGroupImpl({ statuses, isStreaming = false }: StatusHistoryGroupProps) {
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const c = theme(scheme);

  if (!statuses || statuses.length === 0) return null;

  return (
    <View style={[styles.group, { borderColor: c.border, backgroundColor: c.elements.bgDepth2 }]}>
      {statuses.map((entry, i) => {
        const isLast = i === statuses.length - 1;
        // R2 §5.1 payloads are opaque; an explicit error-ish field wins,
        // otherwise the last row is "running" while the message streams and
        // everything historical is Done.
        const failed =
          entry.status === 'error' ||
          entry.status === 'failed' ||
          entry.error !== undefined;
        const pending = isLast && isStreaming && !failed && entry.status === undefined;
        return (
          <StatusRow
            key={`status-${i}`}
            entry={entry}
            pending={pending}
            failed={failed}
            showDivider={!isLast}
            c={c}
            styles={styles}
          />
        );
      })}
    </View>
  );
}

export const StatusHistoryGroup = memo(
  StatusHistoryGroupImpl,
  (a, b) => a.statuses === b.statuses && a.isStreaming === b.isStreaming,
);
