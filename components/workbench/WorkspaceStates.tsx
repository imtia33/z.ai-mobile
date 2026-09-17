/**
 * WorkspaceStates.tsx — shared workbench state surfaces, ported from Amplify:
 *   · Veil           — "Initializing project…" full-panel veil (Workbench.client showVeil,
 *                      streamed && !hasFiles) with spinner + pulse text
 *   · LoadingState   — "Loading workspace…" center state (Workbench.client !hasFiles body)
 *   · EmptyState     — folder-open + title + hint (FileTree/Preview empty parity)
 *   · ErrorState     — message + Retry (Amplify toast.error contexts, surfaced inline)
 *   · StatusDot      — workspace-up indicator for the header
 * Dark-first, 44px touch targets on interactive rows.
 */

import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

export function Veil({ label = 'Initializing project…' }: { label?: string }) {
  return (
    <View style={styles.veil}>
      <ActivityIndicator size="large" color="#4099ff" />
      <Text style={styles.veilText}>{label}</Text>
    </View>
  );
}

export function LoadingState({ label = 'Loading workspace…' }: { label?: string }) {
  return (
    <View style={styles.center}>
      <ActivityIndicator size="small" color="#4099ff" />
      <Text style={[styles.centerText, styles.mutedTop]}>{label}</Text>
    </View>
  );
}

export function EmptyState({
  icon = 'folder-open-outline',
  title,
  hint,
  children,
}: {
  icon?: string;
  title: string;
  hint?: string;
  children?: React.ReactNode;
}) {
  return (
    <View style={styles.center}>
      <Icon name={icon} size={44} color="#5b6068" />
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.center}>
      <Icon name="alert-circle-outline" size={40} color="#ff5c57" />
      <Text style={[styles.emptyTitle, { marginTop: 10 }]} numberOfLines={3}>
        {message}
      </Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.7 }]}
        >
          <Icon name="refresh" size={16} color="#f5f5f7" />
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function StatusDot({ ok }: { ok: boolean }) {
  return (
    <View
      accessibilityLabel={ok ? 'Workspace running' : 'Workspace offline'}
      style={[styles.dot, { backgroundColor: ok ? '#5af78e' : '#686868' }]}
    />
  );
}

const styles = StyleSheet.create({
  veil: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: 'rgba(10, 10, 12, 0.6)', // Amplify: bg-depth-2/60 + backdrop blur
    zIndex: 10,
  },
  veilText: { color: '#b6bcc4', fontSize: 14, fontWeight: '500', fontStyle: 'italic' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  centerText: { color: '#f5f5f7', fontSize: 14, fontWeight: '600' },
  mutedTop: { marginTop: 10, color: '#9aa0a8', fontWeight: '500' },
  emptyTitle: { color: '#c8cdd4', fontSize: 14, fontWeight: '600', marginTop: 14, textAlign: 'center' },
  emptyHint: { color: '#7a8087', fontSize: 12, marginTop: 6, textAlign: 'center', lineHeight: 18 },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 16,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: '#1a1a1f',
  },
  retryText: { color: '#f5f5f7', fontSize: 13, fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
