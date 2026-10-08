import { useEffect, useState } from 'react';
import { useColorScheme as useRNColorScheme } from 'react-native';

/**
 * To support static rendering, this value needs to be re-calculated on the
 * client side for web
 */
export function useColorScheme() {
  const [hasHydrated, setHasHydrated] = useState(false);

  useEffect(() => {
    setHasHydrated(true);
  }, []);

  const colorScheme = useRNColorScheme();

  if (hasHydrated) {
    return colorScheme;
  }

  // Pre-hydration: null, NOT 'light' (the Expo starter default this
  // replaces). The app is dark-first (RULES.md Rule 5):
  // resolveScheme(null) → 'dark', which matches the dark boot default and
  // the ThemeProvider's pre-boot state — stored-dark users never see a
  // light-palette first frame. (Parity with the native contract: RN's own
  // useColorScheme also returns null before mount.)
  return null;
}
