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

export default function SignupScreen() {
  const router = useRouter();
  const { signInWithToken } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const iconColor = isDark ? '#9aa' : '#666';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaVisible, setCaptchaVisible] = useState(false);

  const handleCaptcha = async (captchaParam: string | null) => {
    setCaptchaVisible(false);
    if (!captchaParam) {
      setLoading(false);
      return;
    }
    await doSignUp(captchaParam);
  };

  const doSignUp = async (captchaParam?: string) => {
    setLoading(true);
    setError(null);
    try {
      const session = await api.signup({
        name: name.trim(),
        email: email.trim(),
        password,
        captcha_verify_param: captchaParam,
      });
      await signInWithToken(session.token);
      router.replace('/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign up failed';
      if (msg.toLowerCase().includes('captcha')) {
        setCaptchaVisible(true);
        return;
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = () => doSignUp();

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
        {/* Back */}
        <Pressable
          onPress={() => router.back()}
          style={{ position: 'absolute', top: 16, left: 24 }}
        >
          <Icon name="arrow-left" size={24} color={textColor} />
        </Pressable>

        {/* Logo */}
        <View className="items-center mb-8">
          <View className="w-16 h-16 rounded-2xl bg-accent items-center justify-center mb-4">
            <Text style={{ fontSize: 30, fontWeight: 'bold', color: '#fff' }}>Z</Text>
          </View>
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: textColor }}>Create your account</Text>
          <Text style={{ fontSize: 14, color: mutedColor, marginTop: 4 }}>Join Zai in seconds</Text>
        </View>

        {/* Form */}
        <View className="gap-4">
          <TextField isRequired>
            <Label>Name</Label>
            <InputGroup>
              <InputGroup.Prefix isDecorative>
                <Icon name="account-outline" size={18} color={iconColor} />
              </InputGroup.Prefix>
              <InputGroup.Input
                value={name}
                onChangeText={setName}
                placeholder="Your name"
                autoComplete="name"
              />
            </InputGroup>
          </TextField>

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
                autoComplete="password-new"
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

          {/* Terms checkbox — HeroUI */}
          <Checkbox isSelected={agreeTerms} onSelectedChange={setAgreeTerms}>
            <Text style={{ fontSize: 14, color: mutedColor, flex: 1 }}>
              I agree to the{' '}
              <Text style={{ color: '#0d9fff' }}>Terms of Service</Text> and{' '}
              <Text style={{ color: '#0d9fff' }}>Privacy Policy</Text>
            </Text>
          </Checkbox>

          {error && <Text style={{ fontSize: 14, color: '#ef4444' }}>{error}</Text>}

          <Button
            variant="primary"
            size="lg"
            onPress={handleSignUp}
            isDisabled={loading || !name.trim() || !email.trim() || !password.trim() || !agreeTerms}
          >
            {loading ? <ActivityIndicator color="#fff" /> : 'Create account'}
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
        </View>

        <View className="flex-row justify-center mt-8">
          <Text style={{ fontSize: 14, color: mutedColor }}>Already have an account? </Text>
          <Pressable onPress={() => router.push('/(auth)/login')}>
            <Text style={{ fontSize: 14, color: '#0d9fff', fontWeight: '500' }}>Sign in</Text>
          </Pressable>
        </View>
      </View>

      <CaptchaWebView visible={captchaVisible} onClose={handleCaptcha} />
    </ScreenContainer>
  );
}
