/**
 * Signup — mobile-adapted Amplify auth form anatomy, z.ai-substance content.
 *
 * FORM (Amplify): brand block, clean card rows, primary button, secondary links —
 * same variables.scss intent as the login screen (brand tile, chatAccent primary,
 * bordered surfaces, 44px+ targets).
 *
 * SUBSTANCE (z.ai documented APIs): there is no mobile-native signup endpoint in the
 * app's contract — POST /api/v1/auths/signup exists (R1 §6) but requires the Aliyun
 * captcha widget (R1 §14), which only runs on the real z.ai page. So this screen:
 *   1. explains what a z.ai account unlocks (R1 §4.1/§4.3 permissions, R8 workspaces),
 *   2. links out to https://chat.z.ai (expo-web-browser, Linking fallback) where the
 *      captcha-protected signup lives,
 *   3. offers the existing AuthBottomSheet (real z.ai /auth page — handles both
 *      sign-in and signup links) as the in-app path.
 * No auth flow is invented; the token-exchange flow stays untouched.
 */
import { useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  ActivityIndicator,
  useColorScheme,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import { openBrowserAsync, WebBrowserPresentationStyle } from 'expo-web-browser';
import { Button } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useSession } from '@/lib/session';
import { AuthBottomSheet, type AuthBottomSheetRef } from '@/components/AuthWebView';
import { ScreenContainer } from '@/components/ScreenContainer';
import { theme, resolveScheme, type SchemeName } from '@/constants/tokens';

interface AuthPalette {
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  primary: string;
  danger: string;
  accentForeground: string;
}

// Palette sourced from the sanctioned token sheet (constants/tokens.ts) —
// same mapping as login's makePalette; the brand identity stays via
// c.chatAccent (the ratified chat-accent token), NO visual shift.
const makePalette = (scheme: SchemeName): AuthPalette => {
  const c = theme(scheme);
  return {
    bg: c.fieldBackground,
    surface: c.surface,
    border: c.border,
    text: c.foreground,
    muted: c.muted,
    primary: c.chatAccent,
    danger: c.danger,
    accentForeground: c.accentForeground,
  };
};

// What an account unlocks — every claim is a documented permission (R1 §4.1/§4.3, R8).
const ACCOUNT_BENEFITS: Array<{ icon: string; label: string; detail: string }> = [
  {
    icon: 'content-save-outline',
    label: 'Persistent chat history',
    detail: 'Guest chats are temporary and never saved server-side (R1 §4.1). An account keeps them.',
  },
  {
    icon: 'server',
    label: 'Agent workspaces',
    detail: 'Full-stack agent runs get server-side containers with live preview URLs (R8).',
  },
  {
    icon: 'share-variant-outline',
    label: 'Publishing & shares',
    detail: 'Guests cannot publish; accounts unlock sharing permissions (R1 §4.3).',
  },
];

export default function SignupScreen() {
  const router = useRouter();
  const { refresh } = useSession();
  const t = makePalette(resolveScheme(useColorScheme()));

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const authRef = useRef<AuthBottomSheetRef>(null);

  // Same R1 flow as login: the sheet exchanged + stored the token; refresh re-reads it.
  const handleAuthClose = async (success: boolean) => {
    if (success) {
      setLoading(true);
      try {
        await refresh();
        router.replace('/(chat)');
      } catch {
        setError('Account created, but session refresh failed. Please restart the app.');
      } finally {
        setLoading(false);
      }
    } else {
      setLoading(false);
    }
  };

  // Account creation happens on the real site (captcha-gated, R1 §6 + §14).
  const openChatZai = async () => {
    setError(null);
    setLoading(true);
    try {
      await openBrowserAsync('https://chat.z.ai', {
        presentationStyle: WebBrowserPresentationStyle.AUTOMATIC,
      });
    } catch {
      try {
        await Linking.openURL('https://chat.z.ai');
      } catch {
        setError('Could not open the browser. Visit https://chat.z.ai to create an account.');
      }
    } finally {
      setLoading(false);
    }
  };

  // The real z.ai /auth page handles sign-in AND has signup links — present the sheet.
  const handleSignInSheet = () => {
    setError(null);
    setLoading(true);
    authRef.current?.present();
  };

  return (
    <ScreenContainer>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, justifyContent: 'center' }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Back */}
        <Pressable
          onPress={() => router.back()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={{ position: 'absolute', top: 8, left: 12, width: 44, height: 44, alignItems: 'center', justifyContent: 'center', zIndex: 10 }}
        >
          <Icon name="arrow-left" size={24} color={t.text} />
        </Pressable>

        {/* Brand block */}
        <View style={{ alignItems: 'center', marginBottom: 28, marginTop: 48 }}>
          <View
            style={{
              width: 64,
              height: 64,
              borderRadius: 16,
              backgroundColor: t.primary,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 16,
            }}
          >
            <Text style={{ fontSize: 30, fontWeight: 'bold', color: t.accentForeground }}>Z</Text>
          </View>
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: t.text }}>Create your account</Text>
          <Text style={{ fontSize: 14, color: t.muted, marginTop: 4 }}>Account creation happens on chat.z.ai</Text>
        </View>

        {/* What an account unlocks — R1/R8 documented entitlements */}
        <View
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: t.border,
            backgroundColor: t.surface,
            paddingHorizontal: 14,
            paddingVertical: 6,
            marginBottom: 20,
          }}
        >
          {ACCOUNT_BENEFITS.map((b, i) => (
            <View
              key={b.label}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 12,
                minHeight: 48,
                borderBottomWidth: i === ACCOUNT_BENEFITS.length - 1 ? 0 : 1,
                borderBottomColor: t.border,
              }}
            >
              <Icon name={b.icon} size={20} color={t.primary} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={{ fontSize: 15, fontWeight: '500', color: t.text }}>{b.label}</Text>
                <Text style={{ fontSize: 12, color: t.muted, marginTop: 2, lineHeight: 17 }}>{b.detail}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={{ gap: 14, marginBottom: 28 }}>
          {error ? <Text style={{ fontSize: 14, color: t.danger, textAlign: 'center' }}>{error}</Text> : null}

          {/* Primary — link out to the captcha-gated signup on the real site */}
          <Button variant="primary" size="lg" onPress={() => void openChatZai()} isDisabled={loading}>
            {loading ? <ActivityIndicator color={t.accentForeground} /> : 'Open chat.z.ai to sign up'}
          </Button>

          {/* Secondary — the in-app path: the real z.ai auth page in the sheet */}
          <Button variant="ghost" onPress={handleSignInSheet} isDisabled={loading} style={{ minHeight: 48 }}>
            <Text style={{ fontSize: 15, fontWeight: '500', color: t.text }}>I already have an account — sign in</Text>
          </Button>
        </View>

        {/* Footer */}
        <View style={{ flexDirection: 'row', justifyContent: 'center', marginBottom: 32 }}>
          <Text style={{ fontSize: 14, color: t.muted }}>Prefer the full form? </Text>
          <Pressable onPress={() => router.push('/(auth)/login')} hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}>
            <Text style={{ fontSize: 14, color: t.primary, fontWeight: '500' }}>Go to sign in</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* Auth bottom sheet — real z.ai/auth page (sign-in + signup links, captcha included) */}
      <AuthBottomSheet ref={authRef} onClose={handleAuthClose} />
    </ScreenContainer>
  );
}
