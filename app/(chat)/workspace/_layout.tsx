import { Tabs } from 'expo-router';
import { Platform } from 'react-native';

export default function WorkspaceLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBar: () => null,
        freezeOnBlur: Platform.OS === 'ios',
      }}
    >
      <Tabs.Screen name="files" />
      <Tabs.Screen name="viewer" />
      <Tabs.Screen name="preview" />
    </Tabs>
  );
}
