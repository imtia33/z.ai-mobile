import { useRef, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, useColorScheme, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { Button } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';
import { AuthBottomSheet, type AuthBottomSheetRef } from '@/components/AuthWebView';
import { ScreenContainer } from '@/components/ScreenContainer';

export default function SignupScreen() {
  const router = useRouter();
  const { refresh } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const authRef = useRef<AuthBottomSheetRef>(null);

  const handleAuthClose = async (success: boolean) => {
    if (success) {
      setLoading(true);
      try {
        await refresh();
        router.replace('/');
      } catch (err) {
        setError('Signup succeeded but session refresh failed. Please restart.');
      } finally {
        setLoading(false);
      }
    } else {
      setLoading(false);
    }
  };

  const handleSignUp = () => {
    setError(null);
    setLoading(true);
    authRef.current?.present();
  };

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
        {/* Back */}
        <Pressable onPress={() => router.back()} style={{ position: 'absolute', top: 16, left: 24, zIndex: 10 }}>
          <Icon name="arrow-left" size={24} color={textColor} />
        </Pressable>

        {/* Logo */}
        <View style={{ alignItems: 'center', marginBottom: 32, marginTop: 60 }}>
          <View style={{
            width: 64, height: 64, borderRadius: 16,
            backgroundColor: '#0d9fff', alignItems: 'center', justifyContent: 'center',
            marginBottom: 16,
          }}>
            <Text style={{ fontSize: 30, fontWeight: 'bold', color: '#fff' }}>Z</Text>
          </View>
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: textColor }}>Create your account</Text>
          <Text style={{ fontSize: 14, color: mutedColor, marginTop: 4 }}>Join Zai in seconds</Text>
        </View>

        <View style={{ gap: 16, marginBottom: 32 }}>
          {error && <Text style={{ fontSize: 14, color: '#ef4444' }}>{error}</Text>}

          <Button variant="primary" size="lg" onPress={handleSignUp} isDisabled={loading}>
            {loading ? <ActivityIndicator color="#fff" /> : 'Create account'}
          </Button>
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'center', marginBottom: 40 }}>
          <Text style={{ fontSize: 14, color: mutedColor }}>Already have an account? </Text>
          <Pressable onPress={() => router.push('/(auth)/login')}>
            <Text style={{ fontSize: 14, color: '#0d9fff', fontWeight: '500' }}>Sign in</Text>
          </Pressable>
        </View>
      </ScrollView>

      <AuthBottomSheet ref={authRef} onClose={handleAuthClose} />
    </ScreenContainer>
  );
}
