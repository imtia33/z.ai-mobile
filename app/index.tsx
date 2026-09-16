/**
 * Startup screen — just a loading indicator while the session boot runs.
 * The auth gate in _layout.tsx redirects to /(auth)/login or /(chat) once
 * the session is resolved.
 */
import { View, ActivityIndicator } from 'react-native';

export default function Index() {
  return (
    <View className="flex-1 bg-background items-center justify-center">
      <ActivityIndicator size="large" color="#0d9fff" />
    </View>
  );
}
