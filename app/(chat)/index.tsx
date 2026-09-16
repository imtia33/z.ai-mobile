import { View, Text, Pressable, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';
import { ScreenContainer } from '@/components/ScreenContainer';

export default function ChatHome() {
  const router = useRouter();
  const { user, isGuest, signOut } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';

  return (
    <ScreenContainer>
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 pb-3 border-b border-border">
        <View className="flex-row items-center gap-2">
          <View className="w-8 h-8 rounded-lg bg-accent items-center justify-center">
            <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#fff' }}>Z</Text>
          </View>
          <Text style={{ fontSize: 18, fontWeight: 'bold', color: textColor }}>Zai</Text>
        </View>
        <Pressable
          onPress={() => router.push('/(chat)/workspace')}
          className="w-9 h-9 rounded-lg bg-surface items-center justify-center"
        >
          <Text style={{ fontSize: 12, fontWeight: 'bold', color: textColor }}>{'</>'}</Text>
        </Pressable>
      </View>

      {/* Body */}
      <View className="flex-1 items-center justify-center px-6">
        <Text style={{ fontSize: 24, fontWeight: 'bold', color: textColor, marginBottom: 8 }}>
          Welcome, {user?.name || 'User'}
        </Text>
        <Text style={{ fontSize: 14, color: mutedColor, marginBottom: 4 }}>
          {user?.email}
        </Text>
        <Text style={{ fontSize: 12, color: mutedColor, marginBottom: 32 }}>
          {isGuest ? 'Guest session' : `Role: ${user?.role}`}
        </Text>

        <Button variant="outline" size="md" onPress={signOut}>
          <Icon name="logout" size={16} color={textColor} />
          <Text style={{ color: textColor, marginLeft: 8 }}>Sign out</Text>
        </Button>
      </View>
    </ScreenContainer>
  );
}
