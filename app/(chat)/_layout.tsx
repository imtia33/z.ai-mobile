import { Tabs } from 'expo-router';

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
        // FREEZE ON ALL PLATFORMS (perf round — user: "push it more towards
        // performance"): the blurred tab (chat vs workspace) freezes its
        // React tree — no re-renders, no timers, no WebView message pumping —
        // so the workbench preview and the chat list never fight for the JS
        // thread. The old Android exemption kept three web environments live
        // simultaneously (chat + engine + preview) during agent runs.
        freezeOnBlur: true,
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="workspace" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
