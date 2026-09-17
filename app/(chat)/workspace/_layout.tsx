import { Tabs } from 'expo-router';

export default function WorkspaceLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        // Hide the tab bar completely — navigation via buttons in headers
        tabBarStyle: { display: 'none', height: 0 },
      }}
    >
      <Tabs.Screen name="files" />
      <Tabs.Screen name="viewer" />
      <Tabs.Screen name="preview" />
    </Tabs>
  );
}
