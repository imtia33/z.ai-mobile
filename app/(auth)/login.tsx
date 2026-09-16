import { useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import {
  Button,
  Checkbox,
  InputGroup,
  Label,
  TextField,
} from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';
import { api, oauth } from '@/lib/api';
import { CaptchaWebView } from '@/components/CaptchaWebView';
import { ScreenContainer } from '@/components/ScreenContainer';

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { signInWithToken } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const iconColor = isDark ? '#9aa' : '#666';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaVisible, setCaptchaVisible] = useState(false);

  const handleCaptcha = async (captchaParam: string | null) => {
    setCaptchaVisible(false);
    if (!captchaParam) {
      setLoading(false);
      return;
    }
    await doSignIn(captchaParam);
  };

  const doSignIn = async (captchaParam?: string) => {
    setLoading(true);
    setError(null);
    try {
      const session = await api.signin({
        email: email.trim(),
        password,
        captcha_verify_param: captchaParam,
      });
      await signInWithToken(session.token);
      router.replace('/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign in failed';
      if (msg.toLowerCase().includes('captcha')) {
        setCaptchaVisible(true);
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = () => doSignIn();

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
    <ScreenContainer>
      <View className="flex-1 px-6 justify-center">
        {/* Logo */}
        <View className="items-center mb-10">
          <View className="w-16 h-16 rounded-2xl bg-accent items-center justify-center mb-4">
            <Text style={{ fontSize: 30, fontWeight: 'bold', color: '#fff' }}>Z</Text>
          </View>
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: textColor }}>Welcome back</Text>
          <Text style={{ fontSize: 14, color: mutedColor, marginTop: 4 }}>Sign in to continue to Zai</Text>
        </View>

        {/* Form */}
        <View className="gap-4">
          <TextField isRequired>
            <Label>Email</Label>
            <InputGroup>
              <InputGroup.Prefix isDecorative>
                <Icon name="email-outline" size={18} color={iconColor} />
              </InputGroup.Prefix>
              <InputGroup.Input
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
              />
            </InputGroup>
          </TextField>

          <TextField isRequired>
            <Label>Password</Label>
            <InputGroup>
              <InputGroup.Prefix isDecorative>
                <Icon name="lock-outline" size={18} color={iconColor} />
              </InputGroup.Prefix>
              <InputGroup.Input
                value={password}
                onChangeText={setPassword}
                placeholder="••••••••"
                secureTextEntry={!showPassword}
                autoComplete="password"
              />
              <InputGroup.Suffix>
                <Pressable onPress={() => setShowPassword(!showPassword)}>
                  <Icon
                    name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                    size={18}
                    color={iconColor}
                  />
                </Pressable>
              </InputGroup.Suffix>
            </InputGroup>
          </TextField>

          <View className="flex-row items-center justify-between">
            <Checkbox isSelected={remember} onSelectedChange={setRemember}>
              <Text style={{ fontSize: 14, color: textColor }}>Remember me</Text>
            </Checkbox>
            <Pressable>
              <Text style={{ fontSize: 14, color: '#0d9fff' }}>Forgot password?</Text>
            </Pressable>
          </View>

          {error && <Text style={{ fontSize: 14, color: '#ef4444' }}>{error}</Text>}

          <Button
            variant="primary"
            size="lg"
            onPress={handleSignIn}
            isDisabled={loading || !email.trim() || !password.trim()}
          >
            {loading ? <ActivityIndicator color="#fff" /> : 'Sign in'}
          </Button>

          <View className="flex-row items-center gap-3 my-2">
            <View className="flex-1 h-px bg-border" />
            <Text style={{ fontSize: 12, color: mutedColor }}>or continue with</Text>
            <View className="flex-1 h-px bg-border" />
          </View>

          <View className="flex-row gap-3">
            <Button
              variant="outline"
              size="md"
              className="flex-1"
              onPress={() => handleOAuth('google')}
              isDisabled={loading}
            >
              <Icon name="google" size={18} color={textColor} />
              <Text style={{ color: textColor, marginLeft: 8 }}>Google</Text>
            </Button>
            <Button
              variant="outline"
              size="md"
              className="flex-1"
              onPress={() => handleOAuth('github')}
              isDisabled={loading}
            >
              <Icon name="github" size={18} color={textColor} />
              <Text style={{ color: textColor, marginLeft: 8 }}>GitHub</Text>
            </Button>
          </View>

          <Button variant="ghost" size="md" onPress={handleGuest} isDisabled={loading}>
            Continue as guest
          </Button>
        </View>

        <View className="flex-row justify-center mt-8">
          <Text style={{ fontSize: 14, color: mutedColor }}>New to Zai? </Text>
          <Pressable onPress={() => router.push('/(auth)/signup')}>
            <Text style={{ fontSize: 14, color: '#0d9fff', fontWeight: '500' }}>Create account</Text>
          </Pressable>
        </View>
      </View>

      <CaptchaWebView visible={captchaVisible} onClose={handleCaptcha} />
    </ScreenContainer>
  );
}
