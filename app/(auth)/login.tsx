import { useState } from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import {
  Button,
  Checkbox,
  InputGroup,
  Input,
  Label,
  TextField,
  FieldError,
} from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';
import { api, oauth } from '@/lib/api';
import { CaptchaWebView } from '@/components/CaptchaWebView';

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { signInWithToken } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaVisible, setCaptchaVisible] = useState(false);

  // Called when the captcha WebView solves or is dismissed
  const handleCaptcha = async (captchaParam: string | null) => {
    setCaptchaVisible(false);
    if (!captchaParam) {
      setLoading(false);
      return;
    }
    // Retry signin now WITH the captcha token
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
      // If captcha is required, show the captcha modal
      if (msg.toLowerCase().includes('captcha')) {
        setCaptchaVisible(true);
        return; // keep loading state — handleCaptcha will continue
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
    <View className="flex-1 bg-background px-6 justify-center">
      {/* Logo */}
      <View className="items-center mb-10">
        <View className="w-16 h-16 rounded-2xl bg-accent items-center justify-center mb-4">
          <Text className="text-3xl font-bold text-accent-foreground">Z</Text>
        </View>
        <Text className="text-2xl font-bold text-foreground">Welcome back</Text>
        <Text className="text-sm text-muted mt-1">Sign in to continue to Zai</Text>
      </View>

      {/* Form */}
      <View className="gap-4">
        {/* Email */}
        <TextField isRequired>
          <Label>Email</Label>
          <InputGroup>
            <InputGroup.Prefix isDecorative>
              <Icon name="email-outline" size={18} color="#888" />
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

        {/* Password */}
        <TextField isRequired>
          <Label>Password</Label>
          <InputGroup>
            <InputGroup.Prefix isDecorative>
              <Icon name="lock-outline" size={18} color="#888" />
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
                  color="#888"
                />
              </Pressable>
            </InputGroup.Suffix>
          </InputGroup>
        </TextField>

        {/* Remember + Forgot */}
        <View className="flex-row items-center justify-between">
          <Checkbox isSelected={remember} onSelectedChange={setRemember}>
            <Text className="text-sm text-foreground">Remember me</Text>
          </Checkbox>
          <Pressable>
            <Text className="text-sm text-accent">Forgot password?</Text>
          </Pressable>
        </View>

        {/* Error */}
        {error && <Text className="text-sm text-danger">{error}</Text>}

        {/* Sign in */}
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

        {/* OAuth */}
        <View className="flex-row gap-3">
          <Button
            variant="outline"
            size="md"
            className="flex-1"
            onPress={() => handleOAuth('google')}
            isDisabled={loading}
          >
            <Icon name="google" size={18} color="#fff" />
            <Text className="text-foreground ml-2">Google</Text>
          </Button>
          <Button
            variant="outline"
            size="md"
            className="flex-1"
            onPress={() => handleOAuth('github')}
            isDisabled={loading}
          >
            <Icon name="github" size={18} color="#fff" />
            <Text className="text-foreground ml-2">GitHub</Text>
          </Button>
        </View>

        {/* Guest */}
        <Button variant="ghost" size="md" onPress={handleGuest} isDisabled={loading}>
          Continue as guest
        </Button>
      </View>

      {/* Footer */}
      <View className="flex-row justify-center mt-8">
        <Text className="text-sm text-muted">New to Zai? </Text>
        <Pressable onPress={() => router.push('/(auth)/signup')}>
          <Text className="text-sm text-accent font-medium">Create account</Text>
        </Pressable>
      </View>

      {/* CAPTCHA modal */}
      <CaptchaWebView visible={captchaVisible} onClose={handleCaptcha} />
    </View>
  );
}
