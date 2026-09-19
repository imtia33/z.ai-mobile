/**
 * lib/motion.ts — the app's shared motion vocabulary (Apple-style, single
 * source of truth so every surface presses and springs the same way).
 *
 * Principles (HeroUI-native + Apple HIG):
 *   · press scale is SMALL and quick — 0.97 for row/cards, 0.92 for compact
 *     icon buttons, 150–200ms ease-out; never bouncy on press (springs are
 *     for geometry morphs, not touch feedback).
 *   · the width-adaptive coefficient of heroui PressableFeedback must be
 *     IGNORED for small controls (a 40dp button would otherwise scale by
 *     ~0.89 — cartoonishly large) — pass ignoreScaleCoefficient: true.
 *   · one gentle spring for layout transitions (sheet-adjacent, chips).
 */

/** Press scale for full-width rows / cards (≈300dp+ containers). */
export const PRESS_SCALE_ROW = 0.985;

/** Press scale for compact icon buttons (pass ignoreScaleCoefficient). */
export const PRESS_SCALE_ICON = 0.92;

/** Standard press timing (HeroUI default family). */
export const PRESS_TIMING = { duration: 200 } as const;

/** Built-in scale config for heroui PressableFeedback roots (rows/cards).
 *  The scale config is NESTED: animation={{ scale: { … } }}. */
export const pressScaleRow = { scale: { value: PRESS_SCALE_ROW, timingConfig: PRESS_TIMING } } as const;

/** Scale config for compact icon buttons (coefficient ignored). */
export const pressScaleIcon = {
  scale: {
    value: PRESS_SCALE_ICON,
    ignoreScaleCoefficient: true,
    timingConfig: PRESS_TIMING,
  },
} as const;

/** Gentle spring for layout transitions (Reanimated withSpring config). */
export const SPRING_GENTLE = { stiffness: 300, damping: 30, mass: 1 } as const;
