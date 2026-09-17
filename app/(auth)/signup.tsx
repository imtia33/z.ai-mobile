import { useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, useColorScheme, TextInput, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button } from 'heroui-native';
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
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const inputBg = isDark ? '#1a1a1f' : '#f4f4f5';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const successColor = '#22c55e';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaVisible, setCaptchaVisible] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaTime, setCaptchaTime] = useState<number | null>(null);

  const handleCaptcha = (token: string | null) => {
    setCaptchaVisible(false);
    if (token) {
      setCaptchaToken(token);
      setCaptchaTime(Date.now());
      setError(null);
    } else {
      setCaptchaToken(null);
      setCaptchaTime(null);
    }
  };

  // Check if captcha is still fresh — Aliyun tokens expire in ~10s
  const isCaptchaFresh = () => {
    if (!captchaToken || !captchaTime) return false;
    return Date.now() - captchaTime < 8000;
  };

  const handleSignUp = async () => {
    if (!captchaToken) return;
    if (!isCaptchaFresh()) {
      setCaptchaToken(null);
      setCaptchaTime(null);
      setCaptchaVisible(true);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const session = await api.signup({
        name: name.trim(), email: email.trim(), password,
        captcha_verify_param: captchaToken,
      });
      await signInWithToken(session.token);
      router.replace('/');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign up failed';
      if (msg.toLowerCase().includes('captcha')) {
        setCaptchaToken(null);
        setCaptchaTime(null);
        setCaptchaVisible(true);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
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

  const canSubmit = name.trim() && email.trim() && password.trim() && agreeTerms && captchaToken && !loading;

  // Custom checkbox: [✓] text  (checkbox first, then label)
  const renderCheckbox = (checked: boolean, onPress: () => void, label: React.ReactNode) => (
    <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{
        width: 22, height: 22, borderRadius: 6,
        backgroundColor: checked ? '#0d9fff' : 'transparent',
        borderWidth: 1.5, borderColor: checked ? '#0d9fff' : mutedColor,
        alignItems: 'center', justifyContent: 'center',
        marginTop: 2,
      }}>
        {checked && <Icon name="check" size={14} color="#fff" />}
      </View>
      <Text style={{ fontSize: 14, color: mutedColor, flexShrink: 1, flex: 1 }}>{label}</Text>
    </Pressable>
  );

  const renderField = (
    label: string, icon: string, value: string, onChange: (v: string) => void,
    placeholder: string, opts?: { secure?: boolean; keyboardType?: 'default' | 'email-address'; autoComplete?: string; trailing?: React.ReactNode }
  ) => (
    <View>
      <Text style={{ fontSize: 14, fontWeight: '500', color: textColor, marginBottom: 6 }}>{label}</Text>
      <View style={{
        flexDirection: 'row', alignItems: 'center', height: 52, borderRadius: 12,
        backgroundColor: inputBg, borderWidth: 1, borderColor: borderColor, paddingHorizontal: 14,
      }}>
        <View style={{ width: 24, marginRight: 10, alignItems: 'center' }}>
          <Icon name={icon} size={20} color={mutedColor} />
        </View>
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={mutedColor}
          secureTextEntry={opts?.secure}
          keyboardType={opts?.keyboardType || 'default'}
          autoComplete={opts?.autoComplete}
          style={{ flex: 1, fontSize: 16, color: textColor, paddingVertical: 0 }}
        />
        {opts?.trailing}
      </View>
    </View>
  );

  const eyeTrailing = (
    <Pressable onPress={() => setShowPassword(!showPassword)} style={{ width: 24, marginLeft: 10, alignItems: 'center' }}>
      <Icon name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={mutedColor} />
    </Pressable>
  );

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

        {/* Form */}
        <View style={{ gap: 16, marginBottom: 32 }}>
          {renderField('Name', 'account-outline', name, setName, 'Your name', { autoComplete: 'name' })}
          {renderField('Email', 'email-outline', email, setEmail, 'you@example.com', { keyboardType: 'email-address', autoComplete: 'email' })}
          {renderField('Password', 'lock-outline', password, setPassword, '••••••••', { secure: !showPassword, autoComplete: 'password-new', trailing: eyeTrailing })}

          {/* Terms: [✓] I agree to the Terms of Service and Privacy Policy */}
          {renderCheckbox(
            agreeTerms,
            () => setAgreeTerms(!agreeTerms),
            <>
              I agree to the{' '}
              <Text style={{ color: '#0d9fff' }}>Terms of Service</Text> and{' '}
              <Text style={{ color: '#0d9fff' }}>Privacy Policy</Text>
            </>
          )}

          {/* CAPTCHA verification — separate from submit */}
          <Pressable
            onPress={() => { setCaptchaToken(null); setCaptchaTime(null); setCaptchaVisible(true); }}
            style={{
              flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
              height: 52, borderRadius: 12,
              backgroundColor: captchaToken ? successColor + '15' : inputBg,
              borderWidth: 1,
              borderColor: captchaToken ? successColor : borderColor,
              paddingHorizontal: 14,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{
                width: 24, height: 24, borderRadius: 6,
                backgroundColor: captchaToken ? successColor : 'transparent',
                borderWidth: captchaToken ? 0 : 1.5,
                borderColor: mutedColor,
                alignItems: 'center', justifyContent: 'center',
              }}>
                {captchaToken && <Icon name="check" size={16} color="#fff" />}
              </View>
              <Text style={{ fontSize: 14, fontWeight: '500', color: captchaToken ? successColor : textColor }}>
                {captchaToken ? 'Verified' : 'Verify you\'re human'}
              </Text>
            </View>
            {!captchaToken && (
              <Text style={{ fontSize: 12, color: mutedColor }}>Tap to verify</Text>
            )}
          </Pressable>

          {error && <Text style={{ fontSize: 14, color: '#ef4444' }}>{error}</Text>}

          <Button variant="primary" size="lg" onPress={handleSignUp} isDisabled={!canSubmit}>
            {loading ? <ActivityIndicator color="#fff" /> : 'Create account'}
          </Button>

          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 8 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: borderColor }} />
            <Text style={{ fontSize: 12, color: mutedColor, marginHorizontal: 12 }}>or continue with</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: borderColor }} />
          </View>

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
        </View>

        {/* Footer */}
        <View style={{ flexDirection: 'row', justifyContent: 'center', marginBottom: 40 }}>
          <Text style={{ fontSize: 14, color: mutedColor }}>Already have an account? </Text>
          <Pressable onPress={() => router.push('/(auth)/login')}>
            <Text style={{ fontSize: 14, color: '#0d9fff', fontWeight: '500' }}>Sign in</Text>
          </Pressable>
        </View>
      </ScrollView>

      <CaptchaWebView visible={captchaVisible} onClose={handleCaptcha} />
    </ScreenContainer>
  );
}
