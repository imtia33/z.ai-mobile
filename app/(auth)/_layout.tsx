/**
 * Auth group — login + signup screens.
 * No header, full-screen: each screen owns its background via ScreenContainer
 * (RULES.md §1 structure — StatusBar + SafeAreaView live there).
 * slide_from_right mirrors the Amplify auth → app flow direction.
 */
import { Platform } from 'react-native';
import { Stack } from 'expo-router';

export default function AuthLayout() {
  // FABRIC CRASH FIX (2026-09-26, reanimated #9785): slide_from_right is
  // one of the transitions named in the SurfaceMountingManager crash on
  // Android (RN 0.86 + reanimated 4.5 + Fabric). Disabled on Android;
  // iOS keeps the slide.
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: Platform.OS === 'android' ? 'none' : 'slide_from_right',
      }}
    >
      <Stack.Screen name="login" />
      <Stack.Screen name="signup" />
    </Stack>
  );
}
