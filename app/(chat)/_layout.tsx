import { Tabs } from 'expo-router';
import { Platform } from 'react-native';

/**
 * Chat + Workspace as tabs — but NO tab bar (user directive).
 * Navigation between chat and workspace happens via buttons in the app
 * (e.g. the </> workspace toggle in the chat header).
 *
 * Hidden via tabBarStyle display:none — also avoids the react-navigation
 * `tabBar` custom-component type error that `tabBar: () => null` produced.
 */
export default function ChatLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        // Hide the tab bar entirely — navigation is via buttons, not tabs
        tabBarStyle: { display: 'none' },
        // Android back gesture still works within the tabs
        freezeOnBlur: Platform.OS === 'ios',
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="workspace" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
