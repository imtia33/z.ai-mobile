import { useRef, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, useColorScheme, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { AuthBottomSheet, type AuthBottomSheetRef } from '@/components/AuthWebView';
import { ScreenContainer } from '@/components/ScreenContainer';

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { signInWithToken, refresh } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const authRef = useRef<AuthBottomSheetRef>(null);

  // Called when the auth WebView closes (success or cancel)
  const handleAuthClose = async (success: boolean) => {
    console.log('[login] handleAuthClose — success:', success);
    if (success) {
      // Token was stored by the WebView — refresh the session
      setLoading(true);
      console.log('[login] refreshing session...');
      try {
        await refresh();
        console.log('[login] refresh done — redirecting to /');
        router.replace('/');
      } catch (err) {
        console.error('[login] refresh failed:', err);
        setError('Login succeeded but session refresh failed. Please restart the app.');
      } finally {
        setLoading(false);
      }
    } else {
      console.log('[login] auth cancelled by user');
      setLoading(false);
    }
  };

  // Tap "Sign in" → opens the real z.ai auth page in a bottom sheet
  const handleSignIn = () => {
    setError(null);
    setLoading(true);
    authRef.current?.present();
  };

  const handleGuest = async () => {
    setLoading(true);
    setError(null);
    try {
      const guest = await api.getSession();
      await signInWithToken(guest.token, 'guest');
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Guest mode failed');
    } finally { setLoading(false); }
  };

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
        {/* Logo */}
        <View style={{ alignItems: 'center', marginBottom: 40, marginTop: 60 }}>
          <View style={{
            width: 64, height: 64, borderRadius: 16,
            backgroundColor: '#0d9fff', alignItems: 'center', justifyContent: 'center',
            marginBottom: 16,
          }}>
            <Text style={{ fontSize: 30, fontWeight: 'bold', color: '#fff' }}>Z</Text>
          </View>
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: textColor }}>Welcome to Zai</Text>
          <Text style={{ fontSize: 14, color: mutedColor, marginTop: 4 }}>Sign in to continue</Text>
        </View>

        {/* Form */}
        <View style={{ gap: 16, marginBottom: 32 }}>
          {error && <Text style={{ fontSize: 14, color: '#ef4444' }}>{error}</Text>}

          {/* Sign in — opens z.ai's real auth page */}
          <Button variant="primary" size="lg" onPress={handleSignIn} isDisabled={loading}>
            {loading ? <ActivityIndicator color="#fff" /> : 'Sign in'}
          </Button>

          {/* Divider */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 8 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: borderColor }} />
            <Text style={{ fontSize: 12, color: mutedColor, marginHorizontal: 12 }}>or</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: borderColor }} />
          </View>

          {/* Guest mode */}
          <Button variant="ghost" size="md" onPress={handleGuest} isDisabled={loading}>
            Continue as guest
          </Button>
        </View>

        {/* Footer */}
        <View style={{ flexDirection: 'row', justifyContent: 'center', marginBottom: 40 }}>
          <Text style={{ fontSize: 14, color: mutedColor }}>New to Zai? </Text>
          <Pressable onPress={handleSignIn}>
            <Text style={{ fontSize: 14, color: '#0d9fff', fontWeight: '500' }}>Create account</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* Auth bottom sheet — loads the real z.ai/auth page */}
      <AuthBottomSheet ref={authRef} onClose={handleAuthClose} />
    </ScreenContainer>
  );
}
