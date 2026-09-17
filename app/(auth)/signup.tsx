import { useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, useColorScheme, TextInput } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button, Checkbox, ControlField, Label } from 'heroui-native';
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

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captchaVisible, setCaptchaVisible] = useState(false);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);

  // Captcha solved → store the token (don't submit yet)
  const handleCaptcha = (token: string | null) => {
    setCaptchaVisible(false);
    if (token) {
      setCaptchaToken(token);
      setError(null);
    } else {
      setCaptchaToken(null);
    }
  };

  // Submit — only fires when captcha is already verified
  const handleSignUp = async () => {
    if (!captchaToken) return;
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
        setError('Captcha expired. Please verify again.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const successColor = '#22c55e';
  const canSubmit = name.trim() && email.trim() && password.trim() && agreeTerms && captchaToken && !loading;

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

  // Reusable input field renderer — fixed-width icon containers, no cutoff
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
      <View style={{ flex: 1, paddingHorizontal: 24, justifyContent: 'center' }}>
        {/* Back */}
        <Pressable onPress={() => router.back()} style={{ position: 'absolute', top: 16, left: 24 }}>
          <Icon name="arrow-left" size={24} color={textColor} />
        </Pressable>

        {/* Logo */}
        <View style={{ alignItems: 'center', marginBottom: 32 }}>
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
        <View style={{ gap: 16 }}>
          {renderField('Name', 'account-outline', name, setName, 'Your name', { autoComplete: 'name' })}
          {renderField('Email', 'email-outline', email, setEmail, 'you@example.com', { keyboardType: 'email-address', autoComplete: 'email' })}
          {renderField('Password', 'lock-outline', password, setPassword, '••••••••', { secure: !showPassword, autoComplete: 'password-new', trailing: eyeTrailing })}

          {/* Terms — ControlField wraps checkbox + label in a pressable area */}
          <ControlField isSelected={agreeTerms} onSelectedChange={setAgreeTerms}>
            <Label style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, color: mutedColor }}>
                I agree to the{' '}
                <Text style={{ color: '#0d9fff' }}>Terms of Service</Text> and{' '}
                <Text style={{ color: '#0d9fff' }}>Privacy Policy</Text>
              </Text>
            </Label>
            <ControlField.Indicator variant="checkbox" />
          </ControlField>

          {/* CAPTCHA verification — separate from submit */}
          <Pressable
            onPress={() => { setCaptchaToken(null); setCaptchaVisible(true); }}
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

        <View style={{ flexDirection: 'row', justifyContent: 'center', marginTop: 32 }}>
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
