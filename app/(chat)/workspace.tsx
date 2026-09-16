import { View, Text, Pressable, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';

export default function WorkspaceScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';

  return (
    <ScreenContainer>
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 pb-3 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          className="w-9 h-9 rounded-lg items-center justify-center"
        >
          <Icon name="arrow-left" size={22} color={textColor} />
        </Pressable>
        <Text style={{ fontSize: 16, fontWeight: '600', color: textColor }}>Workspace</Text>
        <View style={{ width: 36 }} />
      </View>

      {/* Body */}
      <View className="flex-1 items-center justify-center px-6">
        <Icon name="code-braces" size={48} color="#0d9fff" />
        <Text style={{ fontSize: 18, fontWeight: '600', color: textColor, marginTop: 16 }}>
          Code Workspace
        </Text>
        <Text style={{ fontSize: 14, color: mutedColor, marginTop: 4, textAlign: 'center' }}>
          File tree, editor, and live preview will go here.
        </Text>
      </View>
    </ScreenContainer>
  );
}
