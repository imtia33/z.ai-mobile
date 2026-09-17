/**
 * ScreenContainer — the standard full-screen wrapper for every screen.
 * Per RULES.md:
 *   - Outer View: full screen + full width, sets background color
 *   - SafeAreaView (from react-native-safe-area-context): holds content
 *   - StatusBar (from react-native): translucent, transparent, theme-aware
 *
 * Colors come from constants/tokens (Amplify visual identity, round-6
 * charter): background = Amplify's --background (dark #0A0A0A / light
 * #FFFFFF), resolved dark-first via the theme() helper.
 */
import { View, StatusBar, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ReactNode } from 'react';
import { theme, resolveScheme } from '@/constants/tokens';

export function ScreenContainer({
  children,
  edges = ['top', 'bottom'],
}: {
  children: ReactNode;
  edges?: ('top' | 'bottom' | 'left' | 'right')[];
}) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);

  return (
    <View style={{ flex: 1, width: '100%', backgroundColor: c.background }}>
      <StatusBar
        translucent
        backgroundColor="transparent"
        barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'}
      />
      <SafeAreaView style={{ flex: 1, width: '100%' }} edges={edges}>
        {children}
      </SafeAreaView>
    </View>
  );
}
