/**
 * WorkspaceStates.tsx — shared workbench state surfaces, ported from Amplify:
 *   · Veil           — "Initializing project…" full-panel veil (Workbench.client showVeil,
 *                      streamed && !hasFiles) with spinner + pulse text
 *   · LoadingState   — "Loading workspace…" center state (Workbench.client !hasFiles body)
 *   · EmptyState     — folder-open + title + hint (FileTree/Preview empty parity),
 *                      [12-F14 restyle] geometry mirrors VS Code's
 *                      editorplaceholder.css (container gap 10 + padding 0 16,
 *                      48px icon, 14px label fontWeight 400 max-width 450,
 *                      13px hint) — Windows 53e7a54 port
 *   · ErrorState     — message + Retry (Amplify toast.error contexts, surfaced inline)
 *   · StatusDot      — workspace-up indicator for the header
 * Dark-first, 44px touch targets on interactive rows. Colors come from the
 * sanctioned theme() palette (scheme-aware via resolveScheme).
 *
 * [12-F14] The `hints` keybinding-watermark rows and `actions` placeholder
 * button container the Windows restyle added are keyboard-only UX / local
 * editor affordances — N/A on touch (documented deviation; the geometry
 * values below are the ported half).
 */

import React, { useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  generateAlphaPalette,
  primitives,
  resolveScheme,
  theme,
  type ColorPalette,
} from '@/constants/tokens';

/** Full-panel veil scrim — gray[950] alpha ramp @ 60% (Amplify bg-depth-2/60 parity). */
const VEIL_60 = generateAlphaPalette(primitives.gray[950])[60];

const createStyles = (t: ColorPalette) =>
  StyleSheet.create({
    veil: {
      position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      backgroundColor: VEIL_60, // Amplify: bg-depth-2/60 + backdrop blur
      zIndex: 10,
    },
    veilText: { color: t.muted, fontSize: 14, fontWeight: '500', fontStyle: 'italic' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
    centerText: { color: t.foreground, fontSize: 14, fontWeight: '600' },
    mutedTop: { marginTop: 10, color: t.muted, fontWeight: '500' },
    // [12-F14] editorplaceholder.css:6-14 — EmptyState root: flex column,
    // centered, gap 10px, padding 0 16px, text-align center.
    placeholder: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      paddingHorizontal: 16,
      textAlign: 'center',
    },
    // [12-F14] editorplaceholder.css:42-49 — label 14px, max-width 450px,
    // centered, word-break; the VS Code label carries NO bold (was 600 here).
    emptyTitle: {
      color: t.foreground,
      fontSize: 14,
      fontWeight: '400',
      maxWidth: 450,
      textAlign: 'center',
    },
    // [12-F14 / mission §5] the dim line under the label — 13px, muted
    // (was 12px pre-restyle; lineHeight 18 kept for readability).
    emptyHint: { color: t.muted, fontSize: 13, textAlign: 'center', lineHeight: 18 },
    retryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 16,
      height: 44,
      paddingHorizontal: 18,
      borderRadius: 10,
      backgroundColor: t.elements.ctaBackground,
    },
    retryText: { color: t.foreground, fontSize: 13, fontWeight: '600' },
    dot: { width: 8, height: 8, borderRadius: 4 },
  });

/** Zone-D scaffold: sanctioned palette + memoized styles (dark-first). */
function useWorkbenchStyles(): { t: ColorPalette; styles: ReturnType<typeof createStyles> } {
  const scheme = resolveScheme(useColorScheme());
  const t = theme(scheme);
  const styles = useMemo(() => createStyles(t), [t]);
  return { t, styles };
}

export function Veil({ label = 'Initializing project…' }: { label?: string }) {
  const { t, styles } = useWorkbenchStyles();
  return (
    <View style={styles.veil}>
      <ActivityIndicator size="large" color={t.workbenchAccent} />
      <Text style={styles.veilText}>{label}</Text>
    </View>
  );
}

export function LoadingState({ label = 'Loading workspace…' }: { label?: string }) {
  const { t, styles } = useWorkbenchStyles();
  return (
    <View style={styles.center}>
      <ActivityIndicator size="small" color={t.workbenchAccent} />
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
  const { t, styles } = useWorkbenchStyles();
  return (
    // [12-F14] the restyled placeholder container (gap rhythm, not margins).
    <View style={styles.placeholder}>
      <Icon name={icon} size={48} color={t.muted} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t, styles } = useWorkbenchStyles();
  return (
    <View style={styles.center}>
      <Icon name="alert-circle-outline" size={40} color={t.danger} />
      <Text style={[styles.emptyTitle, { marginTop: 10 }]} numberOfLines={3}>
        {message}
      </Text>
      {onRetry ? (
        <Pressable
          onPress={onRetry}
          accessibilityRole="button"
          style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.7 }]}
        >
          <Icon name="refresh" size={16} color={t.foreground} />
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function StatusDot({ ok }: { ok: boolean }) {
  const { t, styles } = useWorkbenchStyles();
  return (
    <View
      accessibilityLabel={ok ? 'Workspace running' : 'Workspace offline'}
      style={[styles.dot, { backgroundColor: ok ? t.success : t.muted }]}
    />
  );
}
