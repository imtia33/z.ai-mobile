/**
 * Index — the redirect screen.
 * Checks session state and redirects to (auth) or (chat).
 * Per the Keystone reference app pattern (NOT Stack.Protected).
 */
import { useEffect } from 'react';
import { View, ActivityIndicator, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import { useSession } from '@/lib/session';
import { theme, resolveScheme } from '@/constants/tokens';

export default function Index() {
  const router = useRouter();
  const { user, isLoading } = useSession();
  const c = theme(resolveScheme(useColorScheme()));

  useEffect(() => {
    if (isLoading) return;

    if (user) {
      console.log('[index] authenticated → redirect to /(chat)');
      router.replace('/(chat)');
    } else {
      console.log('[index] not authenticated → redirect to /(auth)/login');
      router.replace('/(auth)/login');
    }
  }, [user, isLoading, router]);

  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: c.background }}>
      <ActivityIndicator size="large" color={c.chatAccent} />
    </View>
  );
}
