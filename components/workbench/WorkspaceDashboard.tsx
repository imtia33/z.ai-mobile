/**
 * WorkspaceDashboard — mobile port of the z.ai web's workspace dashboard
 * ("Active workspace management", live bundle `my` @ ~byte 554000,
 * prod-fe-1.1.96):
 *
 *   · data      GET /api/v1/web-dev/workspaces/user-fc → {workspaces:[…]}
 *               (workspace-api.listUserWorkspaces)
 *   · release   DELETE /api/v1/web-dev/workspaces/{chatId} (chat- prefix
 *               stripped — workspace-api.releaseWorkspace)
 *   · columns   Name (chat_title || function_name || chat_id) · id
 *               (chat- stripped) · "Last Conversation" (chat_updated_at,
 *               absolute) · TTL (chat_created_at, relative) · Release
 *   · states    loading spinner / error + Retry / empty + Refresh — the
 *               web's exact three-way switch
 *   · toasts    "Workspace released" on success, the server message on
 *               failure (web zt.success / error surface)
 *
 * Used by BOTH the settings Workspace pane (inline card) and the workspace
 * limit popup (inside HeroModal — limit-modal.tsx). The `onReleaseSucceeded`
 * hook lets the limit popup resolve its retry promise (web `onReleased` →
 * o.resolve(!0) → vy re-issues workspaces/up); the default no-op keeps the
 * inline settings usage self-contained (list refreshes in place).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';
import { showToast } from '@/lib/toast';
import { listUserWorkspaces, releaseWorkspace, type UserWorkspace } from './workspace-api';

// ─── Web-parity time helpers (bundle `my`: f = absolute, p = relative) ──────

/** Web f(): chat_updated_at (unix SECONDS) → locale string; invalid → "-". */
export function formatLastConversation(unixSec?: number): string {
  if (!unixSec) return '-';
  const d = new Date(unixSec * 1000);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString();
}

/** Web p(): chat_created_at (unix SECONDS) → "N minutes/hours/days ago". */
export function formatTtl(unixSec?: number): string {
  if (!unixSec) return '-';
  const d = new Date(unixSec * 1000);
  if (Number.isNaN(d.getTime())) return '-';
  const diffMs = Date.now() - d.getTime();
  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  if (diffMs >= DAY) return `${Math.max(1, Math.floor(diffMs / DAY))} day${Math.floor(diffMs / DAY) > 1 ? 's' : ''} ago`;
  if (diffMs >= HOUR) return `${Math.floor(diffMs / HOUR)} hour${Math.floor(diffMs / HOUR) > 1 ? 's' : ''} ago`;
  const mins = Math.max(1, Math.floor(Math.abs(diffMs) / MIN));
  return `${mins} minute${mins > 1 ? 's' : ''} ago`;
}

/** Web h(): row name = chat_title || function_name || chat_id. */
export function workspaceName(ws: UserWorkspace): string {
  return ws.chat_title || ws.function_name || ws.chat_id;
}

/** Web x0e(): display id = chat_id with the leading "chat-" stripped. */
export function workspaceIdLabel(ws: UserWorkspace): string {
  return ws.chat_id.replace(/^chat-/, '');
}

// ─── Dashboard body ─────────────────────────────────────────────────────────

export interface WorkspaceDashboardProps {
  /** Palette (token-anchored). Omitted → theme(useColorScheme()). */
  t?: ColorPalette;
  /** Fired after a SUCCESSFUL release (web onReleased). The limit popup
   * resolves its retry promise here; the settings pane defaults to a plain
   * in-place refresh. */
  onReleaseSucceeded?: () => void;
  /** Fired whenever the busy flag flips (web closeDisabled while releasing). */
  onReleasingChange?: (releasing: boolean) => void;
}

export function WorkspaceDashboardBody({
  t: tProp,
  onReleaseSucceeded,
  onReleasingChange,
}: WorkspaceDashboardProps) {
  const colorScheme = resolveScheme(useColorScheme());
  const t = tProp ?? theme(colorScheme);

  const [workspaces, setWorkspaces] = useState<UserWorkspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [releasing, setReleasing] = useState<string | null>(null);
  const reqId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const list = await listUserWorkspaces(); // GET /workspaces/user-fc
      if (id !== reqId.current) return; // stale response
      setWorkspaces(list);
    } catch (err) {
      if (id !== reqId.current) return;
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to get active workspaces',
      );
      setWorkspaces([]);
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, []);

  // Load on mount (web Vt effect: show → refresh). Deferred one tick so the
  // first setState lands outside the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) void refresh();
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [refresh]);

  // Busy flag → parent (web: v(y,!!s(c)) drives closeDisabled).
  useEffect(() => {
    onReleasingChange?.(releasing !== null);
  }, [releasing, onReleasingChange]);

  const handleRelease = useCallback(
    async (ws: UserWorkspace) => {
      setReleasing(ws.chat_id);
      setError(null);
      try {
        await releaseWorkspace(ws.chat_id); // DELETE /workspaces/{chatId}
        showToast({ label: 'Workspace released' });
        onReleaseSucceeded?.();
        await refresh(); // settings context stays live (modal closes itself)
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Failed to release active workspace';
        showToast({ variant: 'danger', label: 'Release failed', description: msg });
        setError(msg);
        await refresh();
      } finally {
        setReleasing(null);
      }
    },
    [refresh, onReleaseSucceeded],
  );

  // ── loading ──
  if (loading) {
    return (
      <View style={styles.stateRow}>
        <ActivityIndicator size="small" color={t.accent} />
        <Text style={[styles.stateText, { color: t.muted }]}>Loading active workspaces…</Text>
      </View>
    );
  }

  // ── error + Retry (web O branch) ──
  if (error && workspaces.length === 0) {
    return (
      <View style={styles.stateCol}>
        <Text style={[styles.errorText, { color: t.danger }]}>{error}</Text>
        <ActionButton
          label="Retry"
          icon="refresh"
          accent
          t={t}
          onPress={() => void refresh()}
        />
      </View>
    );
  }

  // ── empty + Refresh (web F branch: "No active workspaces found. …") ──
  if (workspaces.length === 0) {
    return (
      <View style={styles.stateCol}>
        <Text style={[styles.stateText, { color: t.muted }]}>
          No active workspaces found. Please retry in a moment.
        </Text>
        <ActionButton
          label="Refresh"
          icon="refresh"
          accent
          t={t}
          onPress={() => void refresh()}
        />
      </View>
    );
  }

  // ── the table (web z branch — mobile-adapted rows) ──
  return (
    <View style={styles.table}>
      {/* header row — the web's 4 columns collapsed to two slots */}
      <View style={[styles.headRow, { borderBottomColor: t.border }]}>
        <Text style={[styles.headText, { color: t.muted }]}>NAME</Text>
        <Text style={[styles.headText, { color: t.muted }]}>LAST CONVERSATION · TTL</Text>
      </View>
      {error ? (
        <Text style={[styles.errorText, { color: t.danger, paddingTop: 8 }]}>{error}</Text>
      ) : null}
      {workspaces.map(ws => {
        const busy = releasing === ws.chat_id;
        return (
          <View key={ws.chat_id} style={[styles.row, { borderBottomColor: t.border }]}>
            <View style={styles.rowMain}>
              <Text style={[styles.nameText, { color: t.foreground }]} numberOfLines={1}>
                {workspaceName(ws)}
              </Text>
              <Text style={[styles.idText, { color: t.muted }]} numberOfLines={1}>
                {workspaceIdLabel(ws)}
              </Text>
              <Text style={[styles.metaText, { color: t.muted }]} numberOfLines={1}>
                {formatLastConversation(ws.chat_updated_at)} · {formatTtl(ws.chat_created_at)}
              </Text>
            </View>
            <ActionButton
              label={busy ? 'Releasing…' : 'Release'}
              icon={busy ? undefined : 'open-in-new'}
              danger={!busy}
              disabled={busy || releasing !== null}
              t={t}
              onPress={() => void handleRelease(ws)}
            />
          </View>
        );
      })}
      <View style={[styles.footRow, { borderTopColor: t.border }]}>
        <Text style={[styles.countText, { color: t.muted }]}>
          {workspaces.length} active workspace{workspaces.length > 1 ? 's' : ''}
        </Text>
        <ActionButton
          label="Refresh"
          icon="refresh"
          accent
          disabled={releasing !== null}
          t={t}
          onPress={() => void refresh()}
        />
      </View>
    </View>
  );
}

/** Small pill button (web's inline table button / Retry / Refresh). */
function ActionButton({
  label,
  icon,
  t,
  onPress,
  accent = false,
  danger = false,
  disabled = false,
}: {
  label: string;
  icon?: string;
  t: ColorPalette;
  onPress: () => void;
  accent?: boolean;
  danger?: boolean;
  disabled?: boolean;
}) {
  const color = danger ? t.danger : accent ? t.accent : t.muted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        styles.pill,
        { borderColor: t.border, opacity: disabled ? 0.5 : pressed ? 0.7 : 1 },
      ]}
    >
      {icon ? <MaterialCommunityIcons name={icon} size={14} color={color} /> : null}
      <Text style={[styles.pillText, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stateRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 14 },
  stateCol: { flexDirection: 'column', alignItems: 'flex-start', gap: 10, paddingVertical: 10 },
  stateText: { fontSize: 13, lineHeight: 18, flex: 1 },
  errorText: { fontSize: 13, lineHeight: 18 },
  table: { flexDirection: 'column' },
  headRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headText: { fontSize: 10, letterSpacing: 0.8, fontWeight: '600' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: { flex: 1, flexDirection: 'column', gap: 2 },
  nameText: { fontSize: 14, fontWeight: '600', lineHeight: 19 },
  idText: { fontSize: 11, lineHeight: 14, fontFamily: undefined },
  metaText: { fontSize: 11, lineHeight: 14 },
  footRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  countText: { fontSize: 11, lineHeight: 14 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 30,
  },
  pillText: { fontSize: 12, fontWeight: '600' },
});
