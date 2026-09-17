/**
 * Auth group — login + signup screens.
 * No header, full-screen: each screen owns its background via ScreenContainer
 * (RULES.md §1 structure — StatusBar + SafeAreaView live there).
 * slide_from_right mirrors the Amplify auth → app flow direction.
 */
import { Stack } from 'expo-router';

export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right' }}>
      <Stack.Screen name="login" />
      <Stack.Screen name="signup" />
    </Stack>
  );
}
