/**
 * ScreenContainer — the standard full-screen wrapper for every screen.
 * Per RULES.md:
 *   - Outer View: full screen + full width, sets background color
 *   - SafeAreaView (from react-native-safe-area-context): holds content
 *   - StatusBar (from react-native): translucent, transparent, theme-aware
 */
import { View, StatusBar, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ReactNode } from 'react';

export function ScreenContainer({
  children,
  edges = ['top', 'bottom'],
}: {
  children: ReactNode;
  edges?: ('top' | 'bottom' | 'left' | 'right')[];
}) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const bg = isDark ? '#0a0a0c' : '#ffffff';

  return (
    <View style={{ flex: 1, width: '100%', backgroundColor: bg }}>
      <StatusBar
        translucent
        backgroundColor="transparent"
        barStyle={isDark ? 'light-content' : 'dark-content'}
      />
      <SafeAreaView style={{ flex: 1, width: '100%' }} edges={edges}>
        {children}
      </SafeAreaView>
    </View>
  );
}
