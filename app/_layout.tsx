import '../global.css';

import { useEffect, useState } from 'react';
import {
  View,
  StatusBar,
  useColorScheme,
  ActivityIndicator,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  SafeAreaView,
} from 'react-native-safe-area-context';
import { Stack, useRouter, useSegments } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { HeroUINativeProvider } from 'heroui-native';
import { BottomSheetModalProvider } from '@expo/ui/community/bottom-sheet';

import { SessionProvider, useSession } from '@/lib/session';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  // Load react-native-vector-icons fonts (per RULES.md + expo-font docs).
  // Must load before rendering any icon.
  const [fontsLoaded] = useFonts({
    MaterialCommunityIcons: require('react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf'),
    MaterialIcons: require('react-native-vector-icons/Fonts/MaterialIcons.ttf'),
  });

  const [appReady, setAppReady] = useState(false);

  useEffect(() => {
    if (fontsLoaded) {
      setAppReady(true);
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded]);

  if (!appReady) {
    return (
      <View style={{ flex: 1, backgroundColor: isDark ? '#0a0a0c' : '#fff', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#0d9fff" />
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <HeroUINativeProvider>
          <BottomSheetModalProvider>
          <SessionProvider>
            <ThemeProvider
              value={isDark ? DarkTheme : DefaultTheme}
            >
              {/* Full-screen View — sets the background + holds the SafeAreaView */}
              <View style={{ flex: 1, width: '100%', backgroundColor: isDark ? '#0a0a0c' : '#fff' }}>
                <StatusBar
                  translucent
                  backgroundColor="transparent"
                  barStyle={isDark ? 'light-content' : 'dark-content'}
                />
                <RootNavigator />
              </View>
            </ThemeProvider>
          </SessionProvider>
          </BottomSheetModalProvider>
        </HeroUINativeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Auth gate. While session is loading, render a loading screen.
 * Once loaded, redirect to /(auth)/login if not authenticated, or /(chat)
 * if authenticated.
 */
function RootNavigator() {
  const { isLoading, isAuthenticated } = useSession();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (isLoading) return;

    const inAuthGroup = segments[0] === '(auth)';

    if (!isAuthenticated && !inAuthGroup) {
      router.replace('/(auth)/login');
    } else if (isAuthenticated && inAuthGroup) {
      router.replace('/(chat)');
    }
  }, [isLoading, isAuthenticated, segments, router]);

  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#0d9fff" />
      </View>
    );
  }

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(chat)" />
    </Stack>
  );
}
