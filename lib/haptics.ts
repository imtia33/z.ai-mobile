/**
 * lib/haptics.ts — safe haptics facade (Apple-style tactile feedback).
 *
 * expo-haptics is installed but the CURRENT dev build predates it (same
 * situation as the pickers — lib/native-caps): the JS ships, the native
 * module may be missing, and every call MUST silently no-op instead of
 * throwing. After the next dev-build rebuild these light up for real.
 *
 * Vocabulary (Apple HIG — restrained):
 *   · hapticLight()      — taps, toggles, selections (ImpactFeedback .light)
 *   · hapticSuccess()    — publish/deploy success (NotificationFeedback .success)
 */

type HapticsModule = typeof import('expo-haptics');

let cache: HapticsModule | null | undefined;

function get(): HapticsModule | null {
  if (cache !== undefined) return cache;
  try {
    // Lazy require — must not evaluate at bundle time (native-caps contract).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cache = require('expo-haptics') as HapticsModule;
  } catch {
    cache = null;
  }
  return cache;
}

/** Light impact — taps, toggles, selections. */
export function hapticLight(): void {
  try {
    const haptics = get();
    void haptics?.impactAsync(haptics.ImpactFeedbackStyle.Light);
  } catch {
    // Native module missing on this build — silent no-op (never crash).
  }
}

/** Success notification — completed deployments, published work. */
export function hapticSuccess(): void {
  try {
    const haptics = get();
    void haptics?.notificationAsync(haptics.NotificationFeedbackType.Success);
  } catch {
    // Silent no-op.
  }
}
