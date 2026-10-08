/**
 * lib/theme.tsx — the app-wide theme preference (light / dark / system).
 *
 * WHY: every surface reads `useColorScheme()` (RN's Appearance) — the
 * Settings Appearance pane persisted a pref (SecureStore 'theme-pref') but
 * nothing APPLIED it (the old "groundwork only" note). This provider makes
 * the pref real: it loads the stored choice at boot and applies it via
 * `Appearance.setColorScheme()` (RN 0.76+), which overrides what EVERY
 * `useColorScheme()` hook in the app returns — zero per-component changes
 * needed (dark-first still holds: the stored default is 'dark').
 *
 *   'system'      → setColorScheme(null) — follow the OS
 *   'dark' | 'oled-dark' → setColorScheme('dark') (oled shares the dark
 *                  palette today; the deep-black palette is a future token
 *                  pass — R12 §5.2 keeps the value reserved)
 *   'light'       → setColorScheme('light')
 *
 * The toggle UI: HeroUI <Switch> in the drawer's user-menu popup
 * (DrawerUserBar — user directive) and the Settings Appearance pane, both
 * through the same context so they can never disagree.
 */

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Appearance, Platform } from 'react-native';

import { SecureStore } from '@/lib/secure-store-weak';

export type ThemePref = 'light' | 'dark' | 'oled-dark' | 'system';

const THEME_PREF_KEY = 'theme-pref';
/** z.ai web defaults to light (R12 §5.2); RULES.md dark-first overrides here. */
const DEFAULT_THEME_PREF: ThemePref = 'dark';

async function loadThemePref(): Promise<ThemePref> {
  try {
    if (Platform.OS === 'web') {
      const v = localStorage.getItem(THEME_PREF_KEY);
      return (v as ThemePref) || DEFAULT_THEME_PREF;
    }
    const v = await SecureStore.getItemAsync(THEME_PREF_KEY);
    return (v as ThemePref) || DEFAULT_THEME_PREF;
  } catch {
    return DEFAULT_THEME_PREF;
  }
}

export async function saveThemePref(v: ThemePref): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      localStorage.setItem(THEME_PREF_KEY, v);
      return;
    }
    await SecureStore.setItemAsync(THEME_PREF_KEY, v);
  } catch {
    // Storage unavailable — the pref still applies for this session.
  }
}

interface ThemeContextValue {
  /** The stored preference ('dark' default — RULES.md dark-first). */
  pref: ThemePref;
  /** What the OS reports right now (respected only under 'system'). */
  systemScheme: 'light' | 'dark' | null;
  /** Effective scheme AFTER the pref override (what the UI should render). */
  isDark: boolean;
  setPref: (next: ThemePref) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Map a pref to the Appearance override ('system' → null = follow OS). */
function schemeOverrideFor(pref: ThemePref): 'light' | 'dark' | null {
  if (pref === 'system') return null;
  if (pref === 'light') return 'light';
  return 'dark'; // 'dark' and 'oled-dark' share the dark palette today
}

/** RN's ColorSchemeName includes 'unspecified' — normalize to our 3-state. */
function normalizeScheme(c: ReturnType<typeof Appearance.getColorScheme>): 'light' | 'dark' | null {
  return c === 'light' || c === 'dark' ? c : null;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(DEFAULT_THEME_PREF);
  const [systemScheme, setSystemScheme] = useState<'light' | 'dark' | null>(() =>
    normalizeScheme(Appearance.getColorScheme()),
  );
  /** True once the stored pref has been read (the first apply is the
   *  authoritative one — never stomp Appearance with the boot default).
   *  Without it the mount-time apply forces the 'dark' default and every
   *  stored-LIGHT user sees a dark flash until SecureStore resolves. */
  const [booted, setBooted] = useState(false);

  // Boot: load the stored pref (async — render with the dark-first default
  // in the meantime; SecureStore resolves in milliseconds).
  useEffect(() => {
    let alive = true;
    void loadThemePref().then((v) => {
      if (alive) {
        setPrefState(v);
        setBooted(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  // Track the OS scheme (only visible under 'system').
  useEffect(() => {
    const sub = Appearance.addChangeListener((e) => setSystemScheme(normalizeScheme(e.colorScheme)));
    return () => sub.remove();
  }, []);

  // APPLY the pref — this is what every useColorScheme() in the app sees.
  // Gated on `booted` (Windows parity): until the stored pref is read, RN's
  // Appearance follows the OS — no forced write of the boot default, so a
  // stored pref is never stomped mid-boot (the splash screen covers the
  // interim frame).
  useEffect(() => {
    if (!booted) return; // wait for the stored pref — no boot-time stomp
    const override = schemeOverrideFor(pref);
    try {
      // 'unspecified' = follow the OS (RN 0.8x setColorScheme contract).
      Appearance.setColorScheme(override ?? 'unspecified');
    } catch (e) {
      // Older runtimes without setColorScheme — degrade to OS-following.
      console.warn('[theme] setColorScheme unavailable:', e);
    }
  }, [pref, booted]);

  const value = useMemo<ThemeContextValue>(() => {
    const override = schemeOverrideFor(pref);
    const effective = override ?? systemScheme ?? 'dark';
    return {
      pref,
      systemScheme,
      isDark: effective === 'dark',
      setPref: (next: ThemePref) => {
        setPrefState(next);
        void saveThemePref(next);
      },
    };
  }, [pref, systemScheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** Read/patch the app theme. Throws outside <ThemeProvider> (programming error). */
export function useAppTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useAppTheme must be used within <ThemeProvider> (app/_layout.tsx)');
  return ctx;
}
