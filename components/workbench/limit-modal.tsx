/**
 * limit-modal.tsx — mobile port of the z.ai web's workspace-limit UX, now with
 * the REAL dashboard (previously an RN Alert chain). Live-bundle parity
 * (prod-fe-1.1.96):
 *
 *   · 429 error_code on the workspaces/up SSE (vy wrapper, R8 §2.6) →
 *     "Limit Sandbox Concurrency" modal (`my`) — the ACTIVE WORKSPACE
 *     DASHBOARD: list user-fc workspaces, release one, the up request is
 *     re-issued (≤30 attempts). Resolves TRUE after a successful release.
 *   · error_type user_limit_reached | rate_limit_short → "Cycle management"
 *     popup (`gy`): "The current usage exceeds the personal limit. Please try
 *     again 1 hour later." (hard stop — resolves FALSE).
 *   · error_type global_limit_reached → toast "Global limit reached, please
 *     try again later" (resolves FALSE, never blocks).
 *
 * Driver contract (unchanged from the Alert-chain version, drives the
 * up-retry loop): `showWorkspaceLimitModal(reason) → Promise<boolean>`.
 * Rendering is a module-level host component `WorkspaceLimitHost` (mount ONCE
 * in the RootShell — app/_layout.tsx renders it beside ToastHost), exactly
 * like the Windows LimitModalHost pattern. While a release is in flight the
 * modal ignores dismissals (web `closeDisabled: !!releasing`).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { HeroModal } from '@/components/chat/blocks/HeroModal';
import { theme, resolveScheme } from '@/constants/tokens';
import { showToast } from '@/lib/toast';
import { WorkspaceDashboardBody } from './WorkspaceDashboard';

// ─── Reason vocabulary (the web's three families) ───────────────────────────

/** 'concurrency' = the 429 sandbox-concurrency signal (429 → dashboard). */
export type WorkspaceLimitReason =
  | 'concurrency'
  | 'user_limit_reached'
  | 'rate_limit_short'
  | 'global_limit_reached'
  | (string & {});

// ─── Module-level modal state (single pending modal at a time) ─────────────

interface ModalState {
  kind: 'dashboard' | 'personal';
  reason: string;
  resolve: (released: boolean) => void;
}

let modal: ModalState | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach(l => l());
}

/**
 * Surface the limit UX for `reason`. Resolves true ONLY after the user
 * released a workspace through the dashboard (→ the up-retry loop continues).
 */
export function showWorkspaceLimitModal(reason: WorkspaceLimitReason): Promise<boolean> {
  // Global limit → toast only (web: zt.error, no modal, no block).
  if (reason === 'global_limit_reached') {
    showToast({
      variant: 'danger',
      label: 'Global limit reached',
      description: 'Please try again later.',
    });
    return Promise.resolve(false);
  }

  // Replace any pending modal (its promise resolves false — stale flow).
  if (modal) {
    const stale = modal;
    modal = null;
    stale.resolve(false);
  }

  return new Promise<boolean>(resolve => {
    modal = {
      kind: reason === 'concurrency' ? 'dashboard' : 'personal',
      reason,
      resolve,
    };
    emit();
  });
}

// ─── Host — renders the module-level modal state ───────────────────────────

export function WorkspaceLimitHost(): React.ReactNode {
  const [, force] = useState(0);
  const [releasing, setReleasing] = useState(false);
  const colorScheme = useColorScheme();
  const t = theme(resolveScheme(colorScheme));

  useEffect(() => {
    const listener = () => force(n => n + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const settle = useCallback((released: boolean) => {
    const m = modal;
    if (!m) return;
    modal = null;
    emit();
    m.resolve(released);
  }, []);

  const handleReleasingChange = useCallback((busy: boolean) => {
    setReleasing(busy);
  }, []);

  // Close guard — web closeDisabled while a release is in flight.
  const requestClose = useCallback(() => {
    if (releasing) return;
    settle(false);
  }, [releasing, settle]);

  if (!modal) return null;

  // ── "Cycle management" popup (gy) — personal usage quota, hard stop ──
  if (modal.kind === 'personal') {
    return (
      <HeroModal
        visible
        onClose={() => settle(false)}
        title="Workspaces management"
        footer={
          <View style={styles.footerRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="OK"
              onPress={() => settle(false)}
              style={({ pressed }) => [
                styles.okBtn,
                { backgroundColor: t.accent, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={[styles.okBtnText, { color: t.accentForeground }]}>OK</Text>
            </Pressable>
          </View>
        }
      >
        The current usage exceeds the personal limit. Please try again 1 hour later.
      </HeroModal>
    );
  }

  // ── "Limit Sandbox Concurrency" dashboard modal (my) ──
  return (
    <HeroModal
      visible
      onClose={requestClose}
      title="Limit sandbox concurrency"
      footer={
        <View style={styles.footerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            disabled={releasing}
            onPress={() => settle(false)}
            style={({ pressed }) => [
              styles.cancelBtn,
              {
                borderColor: t.border,
                opacity: releasing ? 0.5 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[styles.cancelBtnText, { color: t.muted }]}>Cancel</Text>
          </Pressable>
        </View>
      }
    >
      <View>
        <Text style={[styles.subtitle, { color: t.muted }]}>
          Current active sandboxes exceed the limit, please release unnecessary
          sandboxes to continue using.
        </Text>
        <WorkspaceDashboardBody
          onReleaseSucceeded={() => settle(true)}
          onReleasingChange={handleReleasingChange}
        />
      </View>
    </HeroModal>
  );
}

const styles = StyleSheet.create({
  footerRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  subtitle: { fontSize: 13, lineHeight: 18, marginBottom: 10 },
  okBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 10, minHeight: 36 },
  okBtnText: { fontSize: 13, fontWeight: '600' },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    minHeight: 36,
  },
  cancelBtnText: { fontSize: 13, fontWeight: '600' },
});
