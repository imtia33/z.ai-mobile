/**
 * LoginHelpSheet — bottom sheet explaining the sign-in workflow.
 *
 * Covers:
 *   1. Authenticaton through z.ai
 *   2. Google and GitHub sign-in support
 *   3. New account registration + email verification link
 *   4. Returning to app after verification
 *   5. Automatic closure of the login portal
 *   6. Troubleshooting / app restart if portal doesn't close
 *   7. Multiple accounts and in-app account switching
 *
 * Per Rule 4.5: uses @expo/ui BottomSheetModal, NEVER HeroUI bottom sheet.
 */
import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import {
  View,
  Text,
  useColorScheme,
  StyleSheet,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import { Button } from 'heroui-native';

import { theme, resolveScheme } from '@/constants/tokens';

export interface LoginHelpSheetRef {
  present: () => void;
  close: () => void;
  dismiss: () => void;
}

interface LoginHelpSheetProps {
  onSignInPress?: () => void;
}

interface HelpItem {
  icon: string;
  badge: string;
  title: string;
  description: string;
  iconColor?: string;
}

export const LoginHelpSheet = forwardRef<LoginHelpSheetRef, LoginHelpSheetProps>(
  function LoginHelpSheet({ onSignInPress }, ref) {
    const sheetRef = useRef<BottomSheetMethods>(null);
    const scheme = resolveScheme(useColorScheme());
    const c = theme(scheme);

    useImperativeHandle(ref, () => ({
      present: () => sheetRef.current?.present(),
      close: () => sheetRef.current?.close(),
      dismiss: () => sheetRef.current?.dismiss(),
    }));

    const handleStartSignIn = () => {
      sheetRef.current?.close();
      onSignInPress?.();
    };

    const HELP_ITEMS: HelpItem[] = [
      {
        icon: 'shield-account-outline',
        badge: 'Authentication',
        title: 'Sign in with z.ai',
        description:
          'Zynx connects directly to z.ai for authentication. Tap "Sign in with z.ai" to launch the secure login portal.',
      },
      {
        icon: 'google',
        badge: 'Social Sign-In',
        title: 'Google & GitHub supported',
        description:
          'You can sign in using your existing Google or GitHub account on the z.ai portal for quick, one-tap access.',
      },
      {
        icon: 'email-check-outline',
        badge: 'New Users',
        title: 'Create account & verify email',
        description:
          'If you don\'t have an account, select "Create account". A verification link will be sent to your email. Click the link to verify, then return to this app to log in.',
      },
      {
        icon: 'check-decagram-outline',
        badge: 'Completion',
        title: 'Automatic portal close',
        description:
          'Once login is complete, the portal closes automatically and takes you straight into your chat.',
      },
      {
        icon: 'restart-alert',
        badge: 'Troubleshooting',
        title: 'If the portal doesn\'t close',
        description:
          'If the login screen remains open or does not dismiss after verifying, close the app from your app switcher and restart the login process.',
      },
      {
        icon: 'account-multiple-outline',
        badge: 'Flexibility',
        title: 'Multiple accounts & switching',
        description:
          'You can keep multiple accounts logged in simultaneously and switch between them anytime from the app settings.',
      },
    ];

    return (
      <BottomSheetModal
        ref={sheetRef}
        snapPoints={['75%', '92%']}
        enableDynamicSizing={false}
        enableOverDrag={false}
        enablePanDownToClose={true}
        backgroundStyle={{ backgroundColor: c.overlay }}
      >
        <BottomSheetScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={styles.header}>
            <View
              style={[
                styles.headerIconContainer,
                // accent-soft (15%) token — elements.itemBackgroundAccent
                // (c.accentSoft does not exist on the palette type).
                { backgroundColor: c.elements.itemBackgroundAccent, borderColor: c.border },
              ]}
            >
              <Icon name="help-circle-outline" size={26} color={c.chatAccent} />
            </View>
            <Text style={[styles.title, { color: c.foreground }]}>How to Log In</Text>
            <Text style={[styles.subtitle, { color: c.muted }]}>
              Step-by-step guide to signing in, email verification, and account management.
            </Text>
          </View>

          {/* Cards List */}
          <View style={styles.cardList}>
            {HELP_ITEMS.map((item) => (
              <View
                key={item.title}
                style={[
                  styles.card,
                  {
                    backgroundColor: c.surface,
                    borderColor: c.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.cardIconBox,
                    { backgroundColor: c.fieldBackground, borderColor: c.border },
                  ]}
                >
                  <Icon
                    name={item.icon}
                    size={20}
                    color={item.iconColor ?? c.chatAccent}
                  />
                </View>

                <View style={styles.cardContent}>
                  <View style={styles.cardHeaderRow}>
                    <Text style={[styles.cardTitle, { color: c.foreground }]}>
                      {item.title}
                    </Text>
                    <View
                      style={[
                        styles.badge,
                        { backgroundColor: c.fieldBackground, borderColor: c.border },
                      ]}
                    >
                      <Text style={[styles.badgeText, { color: c.muted }]}>
                        {item.badge}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.cardDescription, { color: c.muted }]}>
                    {item.description}
                  </Text>
                </View>
              </View>
            ))}
          </View>

          {/* Action buttons */}
          <View style={styles.actionBlock}>
            {onSignInPress && (
              <Button
                variant="primary"
                size="lg"
                onPress={handleStartSignIn}
              >
                Sign in with z.ai
              </Button>
            )}
            <Button
              variant="ghost"
              onPress={() => sheetRef.current?.close()}
              style={{ minHeight: 46 }}
            >
              <Text style={{ fontSize: 15, fontWeight: '500', color: c.foreground }}>
                Got it
              </Text>
            </Button>
          </View>
        </BottomSheetScrollView>
      </BottomSheetModal>
    );
  },
);

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 36,
  },
  header: {
    alignItems: 'center',
    marginBottom: 20,
    marginTop: 4,
  },
  headerIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    paddingHorizontal: 16,
    lineHeight: 18,
  },
  cardList: {
    gap: 12,
    marginBottom: 24,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  cardIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  cardContent: {
    flex: 1,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '600',
    flex: 1,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  cardDescription: {
    fontSize: 13,
    lineHeight: 18,
  },
  actionBlock: {
    gap: 10,
  },
});
