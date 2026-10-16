import '../global.css';

import React, { Component, Fragment, useEffect, type ErrorInfo, type ReactNode } from 'react';
import {
  View,
  StatusBar,
  Platform,
  Text,
  Pressable,
  ActivityIndicator,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Stack, SplashScreen } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import { HeroUINativeProvider } from 'heroui-native';
import { BottomSheetModalProvider } from '@expo/ui/community/bottom-sheet';
import * as Clipboard from 'expo-clipboard';

import { SessionProvider } from '@/lib/session';
import { ThemeProvider as AppThemeProvider, useAppTheme } from '@/lib/theme';
import { FontPrefsProvider, useFontPrefs } from '@/lib/font-prefs';
import { ToastHost, sanitizeDisplayedErrorText } from '@/lib/toast';
import { WorkspaceLimitHost } from '@/components/workbench/limit-modal';
import { theme } from '@/constants/tokens';
// FX-5 — device licensing (port of desktop electron/license.cjs):
// the gate sits ABOVE SessionProvider so an unlicensed phone boots NO product
// services (session restore, chat API, polling all stay cold — desktop
// main.cjs:1042-1055), and a licensed phone gets the mid-session heartbeat
// + brick sweep + crash-recovery boundary.
import { useLicenseGate, isLicenseEnforced, getAppVersion } from '@/lib/license';
import { LicenseScreen } from '@/app/license';
import { formatRecentCrashesForCopy, persistCrash } from '@/lib/crash-log';

SplashScreen.preventAutoHideAsync();

/** Token-derived navigation themes — expo-router's stock DarkTheme/DefaultTheme
 *  are non-HeroUI palettes; these re-anchor every nav slot to constants/tokens. */
const navDark = {
  ...DarkTheme,
  primary: theme('dark').accent,
  background: theme('dark').background,
  card: theme('dark').surface,
  text: theme('dark').foreground,
  border: theme('dark').border,
  notification: theme('dark').danger,
};
const navLight = {
  ...DefaultTheme,
  primary: theme('light').accent,
  background: theme('light').background,
  card: theme('light').surface,
  text: theme('light').foreground,
  border: theme('light').border,
  notification: theme('light').danger,
};

/**
 * RootLayout — provider stack only. The theme context (AppThemeProvider)
 * must wrap everything that CONSUMES it, so the shell that reads
 * useAppTheme() lives below it (RootShell) — a component cannot consume a
 * context it renders itself.
 *
 * FX-5: LicenseGate wraps SessionProvider — until the gate opens, the whole
 * product tree (session, theme consumers, router stack) stays unmounted.
 */
export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <LicenseGate>
          <SessionProvider>
            <AppThemeProvider>
              {/* [round 45] font prefs — app font + markdown font (two
                  independent user picks). Must wrap RootShell so the shell
                  can gate on fontsReady + re-key the navigator on fontEpoch. */}
              <FontPrefsProvider>
                <RootShell />
              </FontPrefsProvider>
            </AppThemeProvider>
          </SessionProvider>
        </LicenseGate>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

// ─── FX-5: root license gate (desktop main.cjs:1042-1055 THE GATE) ───────────

/**
 * LicenseGate — decides what renders at the app root.
 *
 *   checking        → keep the splash (nothing else may flash);
 *   open            → product tree, wrapped in the crash-recovery boundary
 *                     (dev-bypass when unenforced, exactly like desktop's
 *                     ZAI_LICENSE_ENFORCE=1 dev gate);
 *   locked          → ONLY the license screen (activation or brick). No
 *                     SessionProvider, no router stack, no crash boundary —
 *                     brick mode must keep working even when the product UI
 *                     is what crashed.
 *
 * Mid-session brick (heartbeat/watchdog deny): the gate flips to `locked`,
 * which unmounts the ENTIRE product tree in one render — the RN analog of
 * desktop's licenseBrickHandler (open the license window FIRST, then
 * destroy() every product window, main.cjs:893-900).
 */
function LicenseGate({ children }: { children: ReactNode }) {
  const { status, recheck, activate } = useLicenseGate();

  if (status.phase === 'checking') {
    // Startup ping in flight (or storage read) — splash stays up; a dark
    // placeholder keeps the window background correct if the splash lags.
    return <View style={{ flex: 1, backgroundColor: '#060607' }} />;
  }

  if (status.phase === 'open') {
    return <LicenseCrashBoundary>{children}</LicenseCrashBoundary>;
  }

  return <LicenseScreen controller={{ status, recheck, activate }} />;
}

// ─── FX-5: crash-recovery boundary (desktop commit 761d7de, RN-adapted) ──────

interface CrashBoundaryState {
  error: Error | null;
  /** Bumped by "Reload app" — remounts the whole product tree (state-driven
   * reload; no expo-updates dependency by design). */
  reloadCount: number;
  reportSaved: boolean;
  copying: boolean;
}

/** On-screen crash message cap — the full report (message + stack) stays in
 *  what "Copy crash details" exports (lib/crash-log). */
const CRASH_MESSAGE_MAX_CHARS = 160;

/** [WAVE66-UI] On-screen crash copy is SANITIZED + CLIPPED: first line of
 *  the message only, URLs/paths folded to placeholders (lib/toast
 *  sanitizer), capped at ~160 chars — no stacks, no raw endpoints. The
 *  copy button still exports the full unsanitized crash details. */
function crashScreenMessage(error: Error | null): string {
  const raw = (error?.message || String(error ?? '')).trim();
  const firstLine = (raw.split('\n')[0] ?? '').trim();
  const sanitized = sanitizeDisplayedErrorText(firstLine);
  if (!sanitized) return 'An unexpected error occurred.';
  return sanitized.length > CRASH_MESSAGE_MAX_CHARS
    ? `${sanitized.slice(0, CRASH_MESSAGE_MAX_CHARS - 1)}…`
    : sanitized;
}

/**
 * Root ErrorBoundary for the licensed product tree. Render errors are
 * persisted on-device (lib/crash-log.ts — the repo root carries REAL phone
 * crash logs, this failure class is live for the owner), then a recovery
 * screen offers: Reload (remount) and Copy crash details (expo-clipboard).
 *
 * Deliberately OUTSIDE the crash risk it guards, and deliberately NOT around
 * the license screen — brick/activation mode must survive a product crash.
 */
class LicenseCrashBoundary extends Component<{ children: ReactNode }, CrashBoundaryState> {
  state: CrashBoundaryState = { error: null, reloadCount: 0, reportSaved: false, copying: false };

  static getDerivedStateFromError(error: Error): Partial<CrashBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    void (async () => {
      const saved = await persistCrash({
        source: 'react-error-boundary',
        message: error?.message || String(error),
        stack: error?.stack ?? null,
        componentStack: info?.componentStack ?? null,
        os: `${Platform.OS} ${String(Platform.Version ?? '')}`.trim(),
        appVersion: getAppVersion(),
      });
      this.setState({ reportSaved: saved !== null });
    })();
  }

  private handleReload = () => {
    // State-driven remount: clearing the error re-renders children; the
    // reloadCount key change forces React to unmount + remount the whole
    // product tree (fresh SessionProvider boot, fresh screen state).
    this.setState((s) => ({ error: null, reloadCount: s.reloadCount + 1, reportSaved: false }));
  };

  private handleCopy = () => {
    this.setState({ copying: true });
    void (async () => {
      try {
        await Clipboard.setStringAsync(formatRecentCrashesForCopy(3));
      } catch {
        // clipboard unavailable — non-fatal
      } finally {
        this.setState({ copying: false });
      }
    })();
  };

  render() {
    if (this.state.error) {
      const e = this.state.error;
      return (
        <View style={{ flex: 1, backgroundColor: '#060607', padding: 24, justifyContent: 'center' }}>
          <StatusBar barStyle="light-content" backgroundColor="#060607" />
          <View style={{ maxWidth: 460, width: '100%', alignSelf: 'center' }}>
            <Text style={{ color: '#fca5a5', fontSize: 12, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>
              SOMETHING WENT WRONG
            </Text>
            <Text style={{ color: '#e4e4e7', fontSize: 20, fontWeight: '700', marginBottom: 10 }}>
              Zynx hit an unexpected error
            </Text>
            <Text style={{ color: '#8b8b93', fontSize: 13, lineHeight: 19, marginBottom: 6 }} numberOfLines={4}>
              {crashScreenMessage(e)}
            </Text>
            <Text style={{ color: '#4c4c53', fontSize: 11, lineHeight: 16, marginBottom: 18 }}>
              {this.state.reportSaved
                ? 'A crash report was saved on this device.'
                : 'The crash could not be written to disk, but you can still copy the details below.'}
            </Text>
            <Pressable
              onPress={this.handleReload}
              style={({ pressed }) => ({
                backgroundColor: pressed ? '#2a5ae0' : '#2e63f6',
                borderRadius: 9,
                paddingVertical: 13,
                alignItems: 'center',
              })}
            >
              <Text style={{ color: '#ffffff', fontSize: 14, fontWeight: '600' }}>Reload app</Text>
            </Pressable>
            <Pressable
              onPress={this.handleCopy}
              disabled={this.state.copying}
              style={({ pressed }) => ({
                marginTop: 10,
                borderWidth: 1,
                borderColor: '#27272a',
                borderRadius: 9,
                paddingVertical: 13,
                alignItems: 'center',
                flexDirection: 'row',
                justifyContent: 'center',
                opacity: pressed ? 0.85 : 1,
              })}
            >
              {this.state.copying ? (
                <ActivityIndicator size="small" color="#a1a1aa" />
              ) : null}
              <Text style={{ color: '#a1a1aa', fontSize: 14, fontWeight: '500', marginLeft: this.state.copying ? 8 : 0 }}>
                {this.state.copying ? 'Copying…' : 'Copy crash details'}
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }
    return <Fragment key={this.state.reloadCount}>{this.props.children}</Fragment>;
  }
}

function RootShell() {
  // Theme override (lib/theme): the stored pref applied via
  // Appearance.setColorScheme — every useColorScheme() below reflects it.
  const { isDark } = useAppTheme();
  const c = theme(isDark ? 'dark' : 'light');

  // [round 45] font prefs — fontsReady gates the first paint on the STORED
  // font pick (no boot flash); fontEpoch re-keys the navigator when the user
  // changes a font in Settings so every mounted <Text> re-renders once with
  // the new family (RN resolves fontFamily at render time).
  const { fontsReady, fontEpoch } = useFontPrefs();

  // Load fonts — don't block the app (per Keystone reference pattern)
  const [fontsLoaded, fontError] = useFonts({
    MaterialCommunityIcons: require('react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf'),
    MaterialIcons: require('react-native-vector-icons/Fonts/MaterialIcons.ttf'),
    // VS Code file-representation icons (workbench): the Seti file-icon font
    // (vs-seti theme, from microsoft/vscode) + codicons (folders/twisties/
    // chevrons — VS Code's own UI font). Families referenced by
    // components/workbench/{seti-icons,codicons,SetiGlyph}.tsx.
    'vscode-seti': require('../assets/fonts/seti.ttf'),
    'vscode-codicon': require('../assets/fonts/codicon.ttf'),
    // [round 45] user-bundled text families (assets/fonts/**) — the app-font
    // + markdown-font pickers (lib/font-prefs.tsx) resolve faces from these
    // registrations. Exact static names: iOS cannot synthesize weights for
    // custom families, so each needed weight is its own registered face
    // (Lato/Almarai/Inria ship no 500/600 — those tiers degrade to the
    // nearest face, see resolveFontFamily).
    'Lato': require('../assets/fonts/Lato/Lato-Regular.ttf'),
    'Lato-Bold': require('../assets/fonts/Lato/Lato-Bold.ttf'),
    'Almarai': require('../assets/fonts/Almarai/Almarai-Regular.ttf'),
    'Almarai-Bold': require('../assets/fonts/Almarai/Almarai-Bold.ttf'),
    'InstrumentSans': require('../assets/fonts/Instrument_Sans/static/InstrumentSans-Regular.ttf'),
    'InstrumentSans-Medium': require('../assets/fonts/Instrument_Sans/static/InstrumentSans-Medium.ttf'),
    'InstrumentSans-SemiBold': require('../assets/fonts/Instrument_Sans/static/InstrumentSans-SemiBold.ttf'),
    'InstrumentSans-Bold': require('../assets/fonts/Instrument_Sans/static/InstrumentSans-Bold.ttf'),
    'Manrope': require('../assets/fonts/Manrope/static/Manrope-Regular.ttf'),
    'Manrope-Medium': require('../assets/fonts/Manrope/static/Manrope-Medium.ttf'),
    'Manrope-SemiBold': require('../assets/fonts/Manrope/static/Manrope-SemiBold.ttf'),
    'Manrope-Bold': require('../assets/fonts/Manrope/static/Manrope-Bold.ttf'),
    'InriaSerif': require('../assets/fonts/Inria_Serif/InriaSerif-Regular.ttf'),
    'InriaSerif-Bold': require('../assets/fonts/Inria_Serif/InriaSerif-Bold.ttf'),
    'Outfit': require('../assets/fonts/Outfit/static/Outfit-Regular.ttf'),
    'Outfit-Medium': require('../assets/fonts/Outfit/static/Outfit-Medium.ttf'),
    'Outfit-SemiBold': require('../assets/fonts/Outfit/static/Outfit-SemiBold.ttf'),
    'Outfit-Bold': require('../assets/fonts/Outfit/static/Outfit-Bold.ttf'),
  });

  useEffect(() => {
    // Hide splash when fonts are ready OR font loading failed
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, fontError]);

  // FX-5: dev-bypass note — when licensing is not enforced the splash is
  // hidden by this shell; when the gate locks, LicenseScreen hides it itself.
  useEffect(() => {
    if (!isLicenseEnforced()) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, []);

  // If fonts still loading and no error, show nothing (splash still visible)
  if (!fontsLoaded || (!fontsReady && !fontError)) {
    return null;
  }

  return (
    <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
      <ToastHost />
      {/* Workspace limit dashboard host — renders the module-level limit
          modal (429 → release dashboard → up-retry; usage-quota popup).
          Mounted at the ROOT so the chat screen's workspace up-gate, the
          workbench hook AND the settings pane can all drive it. */}
      <WorkspaceLimitHost />
      <BottomSheetModalProvider>
        <ThemeProvider value={isDark ? navDark : navLight}>
          <View style={{ flex: 1, width: '100%', backgroundColor: c.background }}>
            <StatusBar
              translucent
              backgroundColor="transparent"
              barStyle={isDark ? 'light-content' : 'dark-content'}
            />
            {/* FABRIC CRASH FIX (2026-09-26, reanimated #9785): RN 0.86 +
                reanimated 4.5.x + worklets 0.10.x + Fabric crashes with
                java.lang.AssertionError in SurfaceMountingManager when a
                stack transition runs on Android (default AND named
                animations). The startup index -> replace('/(auth)|/(chat)')
                navigation is the FIRST transition — the app died before the
                first screen appeared. Workaround per the issue: no stack
                animations on Android. iOS keeps them. */}
            <Stack
              key={`font-${fontEpoch}`}
              screenOptions={{
                headerShown: false,
                animation: Platform.OS === 'android' ? 'none' : 'default',
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Screen name="(auth)" />
              <Stack.Screen name="(chat)" />
              {/* FX-5 — /license manage route (Settings → manage/rebind entry).
                  Reachable only while licensed: the gate keeps the router
                  stack cold until activation succeeds. */}
              <Stack.Screen name="license" />
            </Stack>
          </View>
        </ThemeProvider>
      </BottomSheetModalProvider>
    </HeroUINativeProvider>
  );
}
