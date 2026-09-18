/**
 * HeroModal — HeroUI v3 `<Modal>` rebuilt natively for RN (component CSS
 * extracted verbatim from @heroui/styles 3.2.6 dist + the official stories).
 *
 * Slot mapping (modal.css → RN):
 *   .modal__backdrop   fixed inset-0 center; bg-backdrop rgba(0,0,0,.5)
 *                      light / .6 dark; fade-in 150ms ease-out.
 *   .modal__container  p-4 (16px) mobile (sm:p-10 skipped — phones); column,
 *                      justify-end on phones (placement auto → the dialog
 *                      parks near the bottom). ROUND 37 (user: tool-detail
 *                      popup "needs to be more top like push it up a bit more
 *                      and needs to be less height"): paddingBottom 48 lifts
 *                      the dialog off the bottom edge.
 *   .modal__dialog     bg-overlay (light #fff / dark #18181b), radius
 *                      min(32px, r3xl)=24, p-6 (24), column; enter = fade +
 *                      slide-from-bottom (v3: fade-in-0 zoom-in-105 +
 *                      slide-in-from-bottom-1 — the 4px slide reads as a
 *                      bottom-sheet nudge on phones). ROUND 37: maxHeight
 *                      88% → 72% (shorter dialog).
 *   .modal__header     column gap-3; heading text-base (16) font-medium
 *                      foreground; icon slot 40px rounded-3xl (r24) bg-default.
 *   .modal__body       text-sm (14) leading-[1.43] muted; scroll-inside
 *                      (overflow-y auto, overscroll contain). ROUND 37:
 *                      body scroll cap 460 → 320 (less height).
 *   .modal__close-trigger  absolute end-4 top-4 → 16px; renders CloseButton:
 *                      24×24 r12 bg-default text-muted, 16px icon, active
 *                      scale 0.93; CloseIcon = the v3 16×16 evenodd path.
 *   .modal__footer     row justify-end gap-2 (8px), mt-5 (20px).
 */
import React, { memo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Reanimated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';

import { getHeroV3Tokens } from '../markdown/amplifyTokens';

/** CloseIcon — the verbatim HeroUI v3 close-button glyph (16×16, evenodd). */
function CloseIcon({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
      <Path
        d="M3.47 3.47a.75.75 0 0 1 1.06 0L8 6.94l3.47-3.47a.75.75 0 1 1 1.06 1.06L9.06 8l3.47 3.47a.75.75 0 1 1-1.06 1.06L8 9.06l-3.47 3.47a.75.75 0 0 1-1.06-1.06L6.94 8 3.47 4.53a.75.75 0 0 1 0-1.06Z"
        fill={color}
        fillRule="evenodd"
        clipRule="evenodd"
      />
    </Svg>
  );
}

export interface HeroModalProps {
  visible: boolean;
  onClose: () => void;
  /** .modal__heading — 16/500 foreground. */
  title?: string;
  /** .modal__icon slot content (glyph node) — renders the 40px r24 chip. */
  icon?: React.ReactNode;
  /** .modal__body content (scrollable inside). */
  children: React.ReactNode;
  /** .modal__footer — right-aligned action row. */
  footer?: React.ReactNode;
  /** Accessibility label for the dismiss affordance. */
  dismissLabel?: string;
}

function HeroModalImpl({ visible, onClose, title, icon, children, footer, dismissLabel = 'Dismiss' }: HeroModalProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const hero = getHeroV3Tokens(isDark);

  return (
    <Modal
      transparent
      visible={visible}
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
    >
      {/* .modal__backdrop — dim + fade (opaque variant) */}
      <View style={[styles.backdrop, { backgroundColor: hero.backdrop }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={dismissLabel}
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
      </View>

      {/* .modal__container — p-4, column, dialog parks at the bottom (auto) */}
      <View style={styles.container} pointerEvents="box-none">
        <Reanimated.View
          entering={FadeInDown.duration(250)}
          exiting={FadeOut.duration(100)}
          style={[
            styles.dialog,
            { backgroundColor: isDark ? '#18181b' : '#ffffff' },
          ]}
        >
          {/* .modal__close-trigger > CloseButton (24×24 r12 bg-default) */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={dismissLabel}
            onPress={onClose}
            style={({ pressed }) => [styles.closeBtn, { backgroundColor: hero.default, transform: [{ scale: pressed ? 0.93 : 1 }] }]}
            hitSlop={6}
          >
            <CloseIcon color={hero.muted} />
          </Pressable>

          {(title || icon) && (
            <View style={styles.header}>
              {icon != null && (
                <View style={[styles.iconChip, { backgroundColor: hero.default }]}>{icon}</View>
              )}
              {!!title && (
                <Text style={[styles.heading, { color: hero.foreground }]} numberOfLines={2}>
                  {title}
                </Text>
              )}
            </View>
          )}

          {/* .modal__body — scroll inside; string children get the body type
              (14/1.43 muted), richer nodes render as-is (Views cannot nest
              in RN <Text>). */}
          <ScrollView
            style={[styles.body, { maxHeight: 320 }]}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
          >
            {typeof children === 'string' ? (
              <Text style={[styles.bodyText, { color: hero.muted }]}>{children}</Text>
            ) : (
              children
            )}
          </ScrollView>

          {footer != null && <View style={styles.footer}>{footer}</View>}
        </Reanimated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  container: {
    flex: 1,
    padding: 16, // .modal__container p-4 (phone)
    paddingBottom: 48, // ROUND 37: push the dialog up off the bottom edge
    justifyContent: 'flex-end', // placement auto on phones → bottom
    pointerEvents: 'box-none',
  },
  dialog: {
    borderRadius: 24, // min(32px, --radius-3xl)
    padding: 24, // p-6
    maxHeight: '72%', // ROUND 37: less height (was 88%)
  },
  closeBtn: {
    position: 'absolute',
    top: 16,
    right: 16,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8, // .modal__header + .modal__body mt-2
    paddingRight: 32,
  },
  iconChip: {
    width: 40,
    height: 40,
    borderRadius: 24, // rounded-3xl
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '500',
    lineHeight: 22,
  },
  body: {
    flexGrow: 0,
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 20, // leading-[1.43] of 14 ≈ 20
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 20, // .modal__body + .modal__footer mt-5
  },
});

export const HeroModal = memo(HeroModalImpl);
HeroModal.displayName = 'HeroModal';
