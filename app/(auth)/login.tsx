import { useState } from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button, Input } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';
import { api, oauth } from '@/lib/api';

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { signInWithToken } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    if (!email.trim() || !password.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const session = await api.signin({ email: email.trim(), password });
      await signInWithToken(session.token);
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleGuest = async () => {
    setLoading(true);
    setError(null);
    try {
      const guest = await api.getSession();
      await signInWithToken(guest.token);
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Guest mode failed');
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'github') => {
    setLoading(true);
    setError(null);
    try {
      const token = await oauth.signInWithProvider(provider);
      if (token) {
        await signInWithToken(token);
        router.replace('/');
      } else {
        setError('OAuth cancelled or failed. z.ai may need to whitelist the redirect URI.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `${provider} OAuth failed`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View className="flex-1 bg-background px-6 justify-center">
      {/* Logo */}
      <View className="items-center mb-10">
        <View className="w-16 h-16 rounded-2xl bg-accent items-center justify-center mb-4">
          <Text className="text-3xl font-bold text-accent-foreground">Z</Text>
        </View>
        <Text className="text-2xl font-bold text-foreground">
          Welcome back
        </Text>
        <Text className="text-sm text-muted mt-1">
          Sign in to continue to Zai
        </Text>
      </View>

      {/* Form */}
      <View className="gap-4">
        <View>
          <Text className="text-sm font-medium text-foreground mb-1.5">Email</Text>
          <Input
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
          />
        </View>

        <View>
          <Text className="text-sm font-medium text-foreground mb-1.5">Password</Text>
          <Input
            value={password}
            onChangeText={setPassword}
            placeholder="••••••••"
            secureTextEntry={!showPassword}
            autoComplete="password"
          />
          <Pressable
            onPress={() => setShowPassword(!showPassword)}
            className="self-end mt-1.5"
          >
            <Text className="text-xs text-accent">
              {showPassword ? 'Hide' : 'Show'} password
            </Text>
          </Pressable>
        </View>

        {error && (
          <Text className="text-sm text-danger">{error}</Text>
        )}

        <Button
          variant="primary"
          size="lg"
          onPress={handleSignIn}
          isDisabled={loading || !email.trim() || !password.trim()}
        >
          {loading ? <ActivityIndicator color="#fff" /> : 'Sign in'}
        </Button>

        {/* Divider */}
        <View className="flex-row items-center gap-3 my-2">
          <View className="flex-1 h-px bg-border" />
          <Text className="text-xs text-muted">or continue with</Text>
          <View className="flex-1 h-px bg-border" />
        </View>

        {/* OAuth buttons */}
        <View className="flex-row gap-3">
          <Button
            variant="outline"
            size="md"
            className="flex-1"
            onPress={() => handleOAuth('google')}
          >
            <Icon name="google" size={18} color="#fff" />
            <Text className="text-foreground ml-2">Google</Text>
          </Button>
          <Button
            variant="outline"
            size="md"
            className="flex-1"
            onPress={() => handleOAuth('github')}
          >
            <Icon name="github" size={18} color="#fff" />
            <Text className="text-foreground ml-2">GitHub</Text>
          </Button>
        </View>

        {/* Guest mode */}
        <Button variant="ghost" size="md" onPress={handleGuest} isDisabled={loading}>
          Continue as guest
        </Button>
      </View>

      {/* Footer */}
      <View className="flex-row justify-center mt-8">
        <Text className="text-sm text-muted">New to Zai? </Text>
        <Pressable onPress={() => router.push('/signup')}>
          <Text className="text-sm text-accent font-medium">Create account</Text>
        </Pressable>
      </View>
    </View>
  );
}
