/**
 * Workspace screen — placeholder. Will become the code workspace (file tree +
 * editor + preview) for the full-stack agent mode.
 */
import { View, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

export default function WorkspaceScreen() {
  const router = useRouter();

  return (
    <View className="flex-1 bg-background">
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 pt-12 pb-3 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          className="w-9 h-9 rounded-lg items-center justify-center"
        >
          <Icon name="arrow-left" size={22} color="#fff" />
        </Pressable>
        <Text className="text-base font-semibold text-foreground">Workspace</Text>
        <View className="w-9" />
      </View>

      {/* Body */}
      <View className="flex-1 items-center justify-center px-6">
        <Icon name="code-braces" size={48} color="#0d9fff" />
        <Text className="text-lg font-semibold text-foreground mt-4">
          Code Workspace
        </Text>
        <Text className="text-sm text-muted mt-1 text-center">
          File tree, editor, and live preview will go here.
        </Text>
      </View>
    </View>
  );
}
