import '../global.css';

import { useEffect } from 'react';
import {
  View,
  StatusBar,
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

SplashScreen.preventAutoHideAsync();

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

  // Load fonts — don't block the app (per Keystone reference pattern)
  const [fontsLoaded, fontError] = useFonts({
    MaterialCommunityIcons: require('react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf'),
    MaterialIcons: require('react-native-vector-icons/Fonts/MaterialIcons.ttf'),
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
      <BottomSheetModalProvider>
        <ThemeProvider value={isDark ? DarkTheme : DefaultTheme}>
          <View style={{ flex: 1, width: '100%', backgroundColor: isDark ? '#0a0a0c' : '#fff' }}>
            <StatusBar
              translucent
              backgroundColor="transparent"
              barStyle={isDark ? 'light-content' : 'dark-content'}
            />
            <Stack screenOptions={{ headerShown: false }}>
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
