/**
 * Login — mobile-adapted Amplify auth form anatomy.
 *
 * FORM (Amplify):
 *   - Brand block (logo tile + welcome heading + subtitle) and clean input styles per
 *     app/styles/variables.scss intent (--primary = the chat accent, --radius 10, bordered inputs,
 *     focus ring → focused border), primary button + secondary links.
 *   - (API-key entry REMOVED — API-key mode was cut from the app; sign-in is
 *     the z.ai account sheet or guest mode only.)
 *   - The z.ai sign-in itself is the EXISTING AuthBottomSheet (R1 WebView token-exchange
 *     flow) — invoked, not modified. Amplify has no server auth to port; we do not invent one.
 *
 * SUBSTANCE (z.ai documented APIs):
 *   - Sign-in sheet → real https://chat.z.ai/auth page → #token exchange (R1 §13.3 step 6).
 *   - Guest mode → GET /api/v1/auths/ with no Bearer mints a guest JWT (R1 §4.1); the
 *     session provider's boot() does the same automatically on cold start — this button
 *     covers the explicit path after sign-out or a failed auto-mint.
 */
import { useRef, useState } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  ActivityIndicator,
  useColorScheme,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button } from 'heroui-native';

import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { AuthBottomSheet, type AuthBottomSheetRef } from '@/components/AuthWebView';
import { ScreenContainer } from '@/components/ScreenContainer';
import { theme, resolveScheme, type SchemeName } from '@/constants/tokens';

WebBrowser.maybeCompleteAuthSession();

interface AuthPalette {
  bg: string;
  surface: string;
  border: string;
  text: string;
  muted: string;
  primary: string;
  danger: string;
  success: string;
  accentForeground: string;
}

// Palette sourced from the sanctioned token sheet (constants/tokens.ts) —
// variables.scss intent preserved: the brand identity stays via c.chatAccent
// (the ratified chat-accent token), so there is NO visual shift.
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
    success: c.success,
    accentForeground: c.accentForeground,
  };
};

export default function LoginScreen() {
  const router = useRouter();
  const { signInWithToken, refresh } = useSession();
  const t = makePalette(resolveScheme(useColorScheme()));

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const authRef = useRef<AuthBottomSheetRef>(null);

  // Called when the auth WebView closes (success or cancel) — unchanged R1 flow:
  // the sheet stored the exchanged token, refresh() re-reads the session into context.
  const handleAuthClose = async (success: boolean) => {
    if (success) {
      setLoading(true);
      try {
        await refresh();
        router.replace('/(chat)');
      } catch {
        setError('Login succeeded but session refresh failed. Please restart the app.');
      } finally {
        setLoading(false);
      }
    } else {
      setLoading(false);
    }
  };

  // Tap "Sign in" → opens the real z.ai auth page in the bottom sheet.
  const handleSignIn = () => {
    setError(null);
    setLoading(true);
    authRef.current?.present();
  };

  // Guest mode: mint a guest JWT (R1 §4.1) and enter chat.
  const handleGuest = async () => {
    setLoading(true);
    setError(null);
    try {
      const guest = await api.getSession();
      if (!guest?.token) throw new Error('Guest session unavailable — try again.');
      await signInWithToken(guest.token, 'guest');
      router.replace('/(chat)');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Guest mode failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenContainer>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, justifyContent: 'center' }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Brand block */}
        <View style={{ alignItems: 'center', marginBottom: 36, marginTop: 48 }}>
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
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: t.text }}>Welcome to Zai</Text>
          <Text style={{ fontSize: 14, color: t.muted, marginTop: 4 }}>Sign in to continue</Text>
        </View>

        <View style={{ gap: 14, marginBottom: 28 }}>
          {error ? <Text style={{ fontSize: 14, color: t.danger, textAlign: 'center' }}>{error}</Text> : null}

          {/* Primary — presents the existing z.ai sign-in sheet (R1 token exchange) */}
          <Button variant="primary" size="lg" onPress={handleSignIn} isDisabled={loading}>
            {loading ? <ActivityIndicator color={t.accentForeground} /> : 'Sign in with z.ai'}
          </Button>

          {/* Divider */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 4 }}>
            <View style={{ flex: 1, height: 1, backgroundColor: t.border }} />
            <Text style={{ fontSize: 12, color: t.muted, marginHorizontal: 12 }}>or</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: t.border }} />
          </View>

          {/* Guest mode — auto-minted guest JWT (R1 §4.1) */}
          <Button variant="ghost" onPress={() => void handleGuest()} isDisabled={loading} style={{ minHeight: 48 }}>
            <Text style={{ fontSize: 15, fontWeight: '500', color: t.text }}>Continue as guest</Text>
          </Button>
        </View>

        {/* Footer */}
        <View style={{ flexDirection: 'row', justifyContent: 'center', marginBottom: 32 }}>
          <Text style={{ fontSize: 14, color: t.muted }}>New to Zai? </Text>
          <Pressable onPress={() => router.push('/(auth)/signup')} hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}>
            <Text style={{ fontSize: 14, color: t.primary, fontWeight: '500' }}>Create account</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* Auth bottom sheet — loads the real z.ai/auth page (keep-as-is component) */}
      <AuthBottomSheet ref={authRef} onClose={handleAuthClose} />
    </ScreenContainer>
  );
}
