import '../global.css';

import { useEffect, useState } from 'react';
import {
  View,
  StatusBar,
  useColorScheme,
  ActivityIndicator,
  Text,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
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

  // Load fonts in parallel — don't block the app on fonts
  const [fontsLoaded] = useFonts({
    MaterialCommunityIcons: require('react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf'),
    MaterialIcons: require('react-native-vector-icons/Fonts/MaterialIcons.ttf'),
  });

  // Hide splash screen as soon as possible (don't wait for fonts)
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  // If fonts aren't loaded yet, render the app anyway — icons just won't
  // show until fonts are ready. This prevents the app from being stuck.
  // (Previously: appReady gate blocked EVERYTHING including session boot)

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <HeroUINativeProvider>
          <BottomSheetModalProvider>
            <SessionProvider>
              <ThemeProvider value={isDark ? DarkTheme : DefaultTheme}>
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
 * Hard timeout: if loading takes more than 15 seconds, force-stop
 * and show an error (prevents infinite loading).
 */
function RootNavigator() {
  const { isLoading, isAuthenticated } = useSession();
  const segments = useSegments();
  const router = useRouter();
  const [forceStop, setForceStop] = useState(false);

  // Debug logging
  useEffect(() => {
    console.log('[layout] isLoading:', isLoading, '| isAuthenticated:', isAuthenticated, '| segments:', segments[0]);
  }, [isLoading, isAuthenticated, segments]);

  // Hard timeout — if loading takes more than 15s, force-stop
  useEffect(() => {
    if (!isLoading) return;
    console.log('[layout] loading started — 15s timeout armed');
    const timer = setTimeout(() => {
      console.warn('[layout] LOADING TIMEOUT — force stopping');
      setForceStop(true);
    }, 15000);
    return () => clearTimeout(timer);
  }, [isLoading]);

  useEffect(() => {
    if (isLoading || forceStop) return;

    // Wait for segments to be available (router ready)
    if (!segments || segments.length === 0) {
      console.log('[layout] segments not ready yet, waiting...');
      return;
    }

    const inAuthGroup = segments[0] === '(auth)';

    console.log('[layout] routing — authGroup:', inAuthGroup, '| authenticated:', isAuthenticated, '| segments:', JSON.stringify(segments));

    if (!isAuthenticated && !inAuthGroup) {
      console.log('[layout] → redirect to /(auth)/login');
      router.replace('/(auth)/login');
    } else if (isAuthenticated && inAuthGroup) {
      console.log('[layout] → redirect to /(chat)');
      router.replace('/(chat)');
    } else if (isAuthenticated && !inAuthGroup) {
      // Already authenticated and not on auth screen — make sure we're on a valid route
      console.log('[layout] already authenticated, staying on current route');
    } else {
      // Not authenticated and on auth screen — stay
      console.log('[layout] not authenticated, staying on auth screen');
    }
  }, [isLoading, isAuthenticated, segments, router, forceStop]);

  if (isLoading && !forceStop) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#0d9fff" />
      </View>
    );
  }

  // If force-stopped (timeout), show error screen
  if (forceStop && isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 40 }}>
        <Text style={{ fontSize: 16, color: '#ef4444', textAlign: 'center', marginBottom: 16 }}>
          Unable to connect to Zai. Check your network and try again.
        </Text>
        <Text
          style={{ fontSize: 14, color: '#0d9fff', textAlign: 'center' }}
          onPress={() => { setForceStop(false); router.replace('/(auth)/login'); }}
        >
          Go to login
        </Text>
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
