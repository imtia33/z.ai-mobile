import '../global.css';

import { useEffect } from 'react';
import {
  View,
  StatusBar,
  Platform,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Stack, SplashScreen } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import { HeroUINativeProvider } from 'heroui-native';
import { BottomSheetModalProvider } from '@expo/ui/community/bottom-sheet';

import { SessionProvider } from '@/lib/session';
import { ThemeProvider as AppThemeProvider, useAppTheme } from '@/lib/theme';
import { ToastHost } from '@/lib/toast';
import { WorkspaceLimitHost } from '@/components/workbench/limit-modal';
import { theme } from '@/constants/tokens';

SplashScreen.preventAutoHideAsync();

/** Token-derived navigation themes — expo-router's stock DarkTheme/DefaultTheme
 *  are non-HeroUI palettes; these re-anchor every nav slot to constants/tokens. */
const navDark = {
  ...DarkTheme,
  primary: theme('dark').accent,
  background: theme('dark').background,
  card: theme('dark').surface,
  text: theme('dark').foreground,
  border: theme('dark').border,
  notification: theme('dark').danger,
};
const navLight = {
  ...DefaultTheme,
  primary: theme('light').accent,
  background: theme('light').background,
  card: theme('light').surface,
  text: theme('light').foreground,
  border: theme('light').border,
  notification: theme('light').danger,
};

/**
 * RootLayout — provider stack only. The theme context (AppThemeProvider)
 * must wrap everything that CONSUMES it, so the shell that reads
 * useAppTheme() lives below it (RootShell) — a component cannot consume a
 * context it renders itself.
 */
export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <SessionProvider>
          <AppThemeProvider>
            <RootShell />
          </AppThemeProvider>
        </SessionProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function RootShell() {
  // Theme override (lib/theme): the stored pref applied via
  // Appearance.setColorScheme — every useColorScheme() below reflects it.
  const { isDark } = useAppTheme();
  const c = theme(isDark ? 'dark' : 'light');

  // Load fonts — don't block the app (per Keystone reference pattern)
  const [fontsLoaded, fontError] = useFonts({
    MaterialCommunityIcons: require('react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf'),
    MaterialIcons: require('react-native-vector-icons/Fonts/MaterialIcons.ttf'),
    // VS Code file-representation icons (workbench): the Seti file-icon font
    // (vs-seti theme, from microsoft/vscode) + codicons (folders/twisties/
    // chevrons — VS Code's own UI font). Families referenced by
    // components/workbench/{seti-icons,codicons,SetiGlyph}.tsx.
    'vscode-seti': require('../assets/fonts/seti.ttf'),
    'vscode-codicon': require('../assets/fonts/codicon.ttf'),
  });

  useEffect(() => {
    // Hide splash when fonts are ready OR font loading failed
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  // If fonts still loading and no error, show nothing (splash still visible)
  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
      <ToastHost />
      {/* Workspace limit dashboard host — renders the module-level limit
          modal (429 → release dashboard → up-retry; usage-quota popup).
          Mounted at the ROOT so the chat screen's workspace up-gate, the
          workbench hook AND the settings pane can all drive it. */}
      <WorkspaceLimitHost />
      <BottomSheetModalProvider>
        <ThemeProvider value={isDark ? navDark : navLight}>
          <View style={{ flex: 1, width: '100%', backgroundColor: c.background }}>
            <StatusBar
              translucent
              backgroundColor="transparent"
              barStyle={isDark ? 'light-content' : 'dark-content'}
            />
            {/* FABRIC CRASH FIX (2026-09-26, reanimated #9785): RN 0.86 +
                reanimated 4.5.x + worklets 0.10.x + Fabric crashes with
                java.lang.AssertionError in SurfaceMountingManager when a
                stack transition runs on Android (default AND named
                animations). The startup index -> replace('/(auth)|/(chat)')
                navigation is the FIRST transition — the app died before the
                first screen appeared. Workaround per the issue: no stack
                animations on Android. iOS keeps them. */}
            <Stack
              screenOptions={{
                headerShown: false,
                animation: Platform.OS === 'android' ? 'none' : 'default',
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="(auth)" />
              <Stack.Screen name="(chat)" />
            </Stack>
          </View>
        </ThemeProvider>
      </BottomSheetModalProvider>
    </HeroUINativeProvider>
  );
}
