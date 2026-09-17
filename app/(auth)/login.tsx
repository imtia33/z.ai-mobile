import { useRef } from 'react';
import { useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, useColorScheme, TextInput, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button, Checkbox, ControlField, Label } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSession } from '@/lib/session';
import { api, oauth } from '@/lib/api';
import { CaptchaBottomSheet } from '@/components/CaptchaWebView';
import { ScreenContainer } from '@/components/ScreenContainer';
import type { BottomSheetMethods } from '@expo/ui/community/bottom-sheet';

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { signInWithToken } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const inputBg = isDark ? '#1a1a1f' : '#f4f4f5';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const successColor = '#22c55e';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const captchaRef = useRef<BottomSheetMethods>(null);

  // Captcha solved → IMMEDIATELY send signin (zero delay, token expires fast)
  const handleCaptcha = async (token: string | null) => {
    if (!token) {
      setLoading(false);
      return;
    }
    // Send signin INSTANTLY — the token from Aliyun expires within seconds
    setLoading(true);
    setError(null);
    try {
      const session = await api.signin({
        email: email.trim(),
        password,
        captcha_verify_param: token,
      });
      await signInWithToken(session.token);
      router.replace('/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign in failed';
      if (msg.toLowerCase().includes('captcha')) {
        // Token expired — re-open captcha for another try
        captchaRef.current?.present();
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Tap "Sign in" → opens captcha, which on solve immediately sends the request
  const handleSignIn = () => {
    setError(null);
    captchaRef.current?.present();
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
    } finally { setLoading(false); }
  };

  const handleOAuth = async (provider: 'google' | 'github') => {
    setLoading(true);
    setError(null);
    try {
      const token = await oauth.signInWithProvider(provider);
      if (token) { await signInWithToken(token); router.replace('/'); }
      else setError('OAuth cancelled or failed. z.ai may need to whitelist the redirect URI.');
    } catch (err) {
      setError(err instanceof Error ? err.message : `${provider} OAuth failed`);
    } finally { setLoading(false); }
  };

  const canSubmit = email.trim() && password.trim() && !loading;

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
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: textColor }}>Welcome back</Text>
          <Text style={{ fontSize: 14, color: mutedColor, marginTop: 4 }}>Sign in to continue to Zai</Text>
        </View>

        {/* Form */}
        <View style={{ gap: 16, marginBottom: 32 }}>
          {/* Email */}
          <View>
            <Text style={{ fontSize: 14, fontWeight: '500', color: textColor, marginBottom: 6 }}>Email</Text>
            <View style={{
              flexDirection: 'row', alignItems: 'center',
              height: 52, borderRadius: 12,
              backgroundColor: inputBg, borderWidth: 1, borderColor: borderColor,
              paddingHorizontal: 14,
            }}>
              <View style={{ width: 24, marginRight: 10, alignItems: 'center' }}>
                <Icon name="email-outline" size={20} color={mutedColor} />
              </View>
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={mutedColor}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                style={{ flex: 1, fontSize: 16, color: textColor, paddingVertical: 0 }}
              />
            </View>
          </View>

          {/* Password */}
          <View>
            <Text style={{ fontSize: 14, fontWeight: '500', color: textColor, marginBottom: 6 }}>Password</Text>
            <View style={{
              flexDirection: 'row', alignItems: 'center',
              height: 52, borderRadius: 12,
              backgroundColor: inputBg, borderWidth: 1, borderColor: borderColor,
              paddingHorizontal: 14,
            }}>
              <View style={{ width: 24, marginRight: 10, alignItems: 'center' }}>
                <Icon name="lock-outline" size={20} color={mutedColor} />
              </View>
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder="••••••••"
                placeholderTextColor={mutedColor}
                secureTextEntry={!showPassword}
                autoComplete="password"
                style={{ flex: 1, fontSize: 16, color: textColor, paddingVertical: 0 }}
              />
              <Pressable onPress={() => setShowPassword(!showPassword)} style={{ width: 24, marginLeft: 10, alignItems: 'center' }}>
                <Icon name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={mutedColor} />
              </Pressable>
            </View>
          </View>

          {/* Remember me [✓] text + Forgot password — HeroUI ControlField */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <ControlField isSelected={remember} onSelectedChange={setRemember} style={{ flex: 1 }}>
              <ControlField.Indicator variant="checkbox" />
              <Label style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, color: textColor }}>Remember me</Text>
              </Label>
            </ControlField>
            <Pressable>
              <Text style={{ fontSize: 14, color: '#0d9fff' }}>Forgot password?</Text>
            </Pressable>
          </View>

          {error && <Text style={{ fontSize: 14, color: '#ef4444' }}>{error}</Text>}

          {/* Sign in — opens captcha, on solve immediately sends the request */}
          <Button variant="primary" size="lg" onPress={handleSignIn} isDisabled={!canSubmit}>
            {loading ? <ActivityIndicator color="#fff" /> : 'Sign in'}
          </Button>

          {/* Divider */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 8 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: borderColor }} />
            <Text style={{ fontSize: 12, color: mutedColor, marginHorizontal: 12 }}>or continue with</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: borderColor }} />
          </View>

          {/* OAuth */}
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Button variant="outline" size="md" style={{ flex: 1 }} onPress={() => handleOAuth('google')} isDisabled={loading}>
              <Icon name="google" size={18} color={textColor} />
              <Text style={{ color: textColor, marginLeft: 8 }}>Google</Text>
            </Button>
            <Button variant="outline" size="md" style={{ flex: 1 }} onPress={() => handleOAuth('github')} isDisabled={loading}>
              <Icon name="github" size={18} color={textColor} />
              <Text style={{ color: textColor, marginLeft: 8 }}>GitHub</Text>
            </Button>
          </View>

          <Button variant="ghost" size="md" onPress={handleGuest} isDisabled={loading}>
            Continue as guest
          </Button>
        </View>

        {/* Footer */}
        <View style={{ flexDirection: 'row', justifyContent: 'center', marginBottom: 40 }}>
          <Text style={{ fontSize: 14, color: mutedColor }}>New to Zai? </Text>
          <Pressable onPress={() => router.push('/(auth)/signup')}>
            <Text style={{ fontSize: 14, color: '#0d9fff', fontWeight: '500' }}>Create account</Text>
          </Pressable>
        </View>
      </ScrollView>

      <CaptchaBottomSheet ref={captchaRef} onClose={handleCaptcha} />
    </ScreenContainer>
  );
}
