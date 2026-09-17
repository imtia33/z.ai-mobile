import '../global.css';

import { useEffect } from 'react';
import {
  View,
  StatusBar,
  useColorScheme,
  ActivityIndicator,
  Text,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Stack, SplashScreen } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import { HeroUINativeProvider } from 'heroui-native';
import { BottomSheetModalProvider } from '@expo/ui/community/bottom-sheet';

import { SessionProvider, useSession } from '@/lib/session';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  // Load fonts in parallel — don't block the app
  useFonts({
    MaterialCommunityIcons: require('react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf'),
    MaterialIcons: require('react-native-vector-icons/Fonts/MaterialIcons.ttf'),
  });

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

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
 * Per Expo Router SDK 57 docs: use Stack.Protected with guard prop.
 * NO manual router.replace() — the router handles redirects automatically.
 * https://docs.expo.dev/router/reference/authentication/
 */
function RootNavigator() {
  const { isLoading, isAuthenticated } = useSession();

  // Show loading screen while session boots
  if (isLoading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#0d9fff" />
      </View>
    );
  }

  // Stack.Protected handles redirects automatically:
  // - If guard=true, only authenticated users can access the route
  // - If guard=false, only unauthenticated users can access the route
  return (
    <Stack screenOptions={{ headerShown: false }}>
      {/* Auth screens — only accessible when NOT authenticated */}
      <Stack.Protected guard={!isAuthenticated}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>

      {/* App screens — only accessible when authenticated */}
      <Stack.Protected guard={isAuthenticated}>
        <Stack.Screen name="(chat)" />
      </Stack.Protected>

      {/* Index — always accessible (loading/redirect screen) */}
      <Stack.Screen name="index" />
    </Stack>
  );
}
