/**
 * Workspace layout — the Amplify workbench shell.
 *
 * Previously a hidden-explorer Tabs group (review-4d U8 flagged the broken back/deep-link
 * form). Now a Stack: the workbench is ONE screen (`files`) with Amplify's segmented
 * Code | Preview | Logs tab bar rendered in-screen (MobileWorkbenchTabBar port), and
 * `viewer`/`preview` remain pushable routes for deep links. Route names are preserved:
 * `index` still redirects to `files` (ChatHeader pushes '/(chat)/workspace').
 */
import { Stack } from 'expo-router';
import { useColorScheme } from 'react-native';
import { theme, resolveScheme } from '@/constants/tokens';

export default function WorkspaceLayout() {
  const c = theme(resolveScheme(useColorScheme()));
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'none',
        contentStyle: { backgroundColor: c.background },
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="files" />
      <Stack.Screen name="viewer" />
      <Stack.Screen name="preview" />
    </Stack>
  );
}
