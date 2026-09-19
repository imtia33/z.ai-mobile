/**
 * constants/theme.ts — legacy NON-COLOR exports only (theme-fix-F).
 *
 * This file used to be the app's color source: a hardcoded `Colors`
 * light/dark palette + the `ThemeColor` type, consumed by themed-*,
 * hooks/use-theme and app-tabs.web. The hardcoded-color elimination pass
 * re-anchored every consumer onto `@/constants/tokens`
 * (theme()/resolveScheme()), so those exports are DELETED:
 *   - colors come exclusively from '@/constants/tokens' now;
 *   - the `import '@/global.css'` side-effect is gone too — global.css is
 *     imported once in app/_layout.tsx.
 *
 * KEPT (still imported by components/, non-color):
 *   - Fonts      — system faces (incl. serif/rounded, which tokens.fonts
 *                  deliberately lacks); themed-text code style uses it.
 *   - Spacing    — 4pt scale (byte-identical to tokens.spacing; kept for the
 *                  existing importers).
 *   - BottomTabInset / MaxContentWidth — layout constants.
 */

import { Platform } from 'react-native';

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
