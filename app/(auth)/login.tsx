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
  Image,
  ActivityIndicator,
  useColorScheme,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Button } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { AuthBottomSheet, type AuthBottomSheetRef } from '@/components/AuthWebView';
import { LoginHelpSheet, type LoginHelpSheetRef } from '@/components/LoginHelpSheet';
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
  const helpSheetRef = useRef<LoginHelpSheetRef>(null);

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
        {/* Help icon button (top right) */}
        <Pressable
          onPress={() => helpSheetRef.current?.present()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityLabel="How to log in"
          style={({ pressed }) => ({
            position: 'absolute',
            top: 8,
            right: 0,
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: t.surface,
            borderWidth: 1,
            borderColor: t.border,
            zIndex: 10,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Icon name="help-circle-outline" size={20} color={t.muted} />
        </Pressable>

        {/* Brand block — the actual Zynx app icon (same asset as the launcher /
            sidebar brand row; the PNG carries its own dark rounded-square mark). */}
        <View style={{ alignItems: 'center', marginBottom: 36, marginTop: 48 }}>
          <Image
            source={require('@/assets/images/icon.png')}
            alt="Zynx"
            style={{ width: 64, height: 64, borderRadius: 14, marginBottom: 16 }}
          />
          <Text style={{ fontSize: 24, fontWeight: 'bold', color: t.text }}>Welcome to Zynx</Text>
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
            <Text style={{ fontSize: 12, color: t.muted, marginHorizontal: 12 }}></Text>
            <View style={{ flex: 1, height: 1, backgroundColor: t.border }} />
          </View>

          

          {/* How to login button — triggers instructions bottom sheet */}
          <Pressable
            onPress={() => helpSheetRef.current?.present()}
            disabled={loading}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              minHeight: 46,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.border,
              backgroundColor: t.surface,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Icon name="information-outline" size={18} color={t.primary} />
            <Text style={{ fontSize: 14, fontWeight: '600', color: t.text }}>How to log in</Text>
          </Pressable>
        </View>

        
      </ScrollView>

      {/* Auth bottom sheet — loads the real z.ai/auth page (keep-as-is component) */}
      <AuthBottomSheet ref={authRef} onClose={handleAuthClose} />

      {/* Help bottom sheet — explains z.ai login, verification, auto-close, social OAuth & multi-account */}
      <LoginHelpSheet ref={helpSheetRef} onSignInPress={handleSignIn} />
    </ScreenContainer>
  );
}
