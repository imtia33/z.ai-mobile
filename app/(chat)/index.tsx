/**
 * Chat home — placeholder for now. Will become the chat list / conversation.
 * Shows the session state so we can verify auth + session persistence works.
 */
import { View, Text, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';

export default function ChatHome() {
  const router = useRouter();
  const { user, isGuest, signOut } = useSession();

  return (
    <View className="flex-1 bg-background">
      {/* Header */}
      <View className="flex-row items-center justify-between px-4 pt-12 pb-3 border-b border-border">
        <View className="flex-row items-center gap-2">
          <View className="w-8 h-8 rounded-lg bg-accent items-center justify-center">
            <Text className="text-base font-bold text-accent-foreground">Z</Text>
          </View>
          <Text className="text-lg font-bold text-foreground">Zai</Text>
        </View>
        <Pressable
          onPress={() => router.push('/(chat)/workspace')}
          className="w-9 h-9 rounded-lg bg-surface items-center justify-center"
        >
          <Text className="text-xs font-bold text-foreground">{'</>'}</Text>
        </Pressable>
      </View>

      {/* Body — session info placeholder */}
      <View className="flex-1 items-center justify-center px-6">
        <Text className="text-2xl font-bold text-foreground mb-2">
          Welcome, {user?.name || 'User'}
        </Text>
        <Text className="text-sm text-muted mb-1">
          {user?.email}
        </Text>
        <Text className="text-xs text-muted mb-8">
          {isGuest ? 'Guest session' : `Role: ${user?.role}`}
        </Text>

        <Button variant="outline" size="md" onPress={signOut}>
          <Icon name="logout" size={16} color="#fff" />
          <Text className="text-foreground ml-2">Sign out</Text>
        </Button>
      </View>
    </View>
  );
}
