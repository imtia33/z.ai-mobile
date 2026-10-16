/**
 * lib/font-prefs.tsx — the user-selectable font preferences (round 45,
 * user directive: "I have added some fonts which I want to use for app and
 * markdown. I want to give users flexibility so that in settings they can
 * pick app font, markdown font etc. — their choice. They can have one font
 * for markdown and another for app").
 *
 * TWO INDEPENDENT knobs:
 *   · APP FONT       — every RN <Text>/<TextInput> that does not pin its
 *                      own family. Applied by the classic global-Text
 *                      render patch (below): the CURRENT family is read
 *                      from module state at render time, so it also covers
 *                      streams and future renders. RN has no global CSS
 *                      font — the render patch IS the established idiom.
 *   · MARKDOWN FONT  — chat markdown prose only (NativeMarkdown's
 *                      markdownStyle + the JS fallback's makeStyles read
 *                      getMarkdownFontFamily() at render). Default follows
 *                      the app font (mobile's built-in markdown face IS
 *                      the system font); an explicit pick overrides it.
 *                      Code/inline-code keeps the mono face on purpose.
 *
 * FACES: each family's statics are registered in app/_layout.tsx useFonts
 * under EXACT face names ('Manrope', 'Manrope-Medium', 'Manrope-SemiBold',
 * 'Manrope-Bold', …). iOS cannot synthesize weights for custom families, so
 * the patch resolves fontFamily+fontWeight → the matching registered FACE
 * and neutralizes the numeric weight (the face carries it). Families that
 * ship no 500/600 (Lato/Almarai/Inria) degrade to the nearest face.
 *
 * REMOUNT: native <Text> resolves fontFamily at render — already-mounted
 * trees won't repaint on a pick, so the provider exposes fontEpoch and the
 * root shell re-keys the navigator on it (Settings → pick → everything
 * re-renders once). Boot does NOT bump (RootShell gates on fontsReady, so
 * the first paint already carries the stored font — no boot remount, no
 * flash). Web skips the patch entirely (Platform guard).
 *
 * Persistence: the lib/theme.tsx pattern — SecureStore on native.
 */

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Platform, StyleSheet, Text, TextInput, type StyleProp, type TextStyle } from 'react-native';

import { SecureStore } from '@/lib/secure-store-weak';

// ─── Options ───────────────────────────────────────────────────────────

/** Preference ids — '' (default) or a registered base family name. */
export type FontId = string;

export interface FontOption {
  /** Preference value persisted to SecureStore ('' = default). */
  id: FontId;
  /** Human label rendered in the picker. */
  label: string;
  /** One-line description (shown muted under the label in the picker). */
  description: string;
  /** The registered expo-font BASE family ('Manrope'), or null for default. */
  family: string | null;
}

/** The six bundled families (assets/fonts/**) + the default. */
export const FONT_OPTIONS: FontOption[] = [
  {
    id: '',
    label: 'Default',
    description: 'System font for the app; markdown follows the app font',
    family: null,
  },
  { id: 'Lato', label: 'Lato', description: 'Warm, balanced sans', family: 'Lato' },
  { id: 'Almarai', label: 'Almarai', description: 'Modern geometric sans', family: 'Almarai' },
  {
    id: 'InstrumentSans',
    label: 'Instrument Sans',
    description: 'Slightly condensed grotesque',
    family: 'InstrumentSans',
  },
  { id: 'Manrope', label: 'Manrope', description: 'Rounded tech sans', family: 'Manrope' },
  { id: 'InriaSerif', label: 'Inria Serif', description: 'Contemporary serif', family: 'InriaSerif' },
  { id: 'Outfit', label: 'Outfit', description: 'Minimal geometric sans', family: 'Outfit' },
];

// ─── Face resolution (weight → registered static) ───────────────────────

/** Faces registered per family in app/_layout.tsx useFonts. */
const FACES: Record<string, Partial<Record<'regular' | 'medium' | 'semibold' | 'bold', string>>> = {
  Lato: { regular: 'Lato', bold: 'Lato-Bold' },
  Almarai: { regular: 'Almarai', bold: 'Almarai-Bold' },
  InstrumentSans: {
    regular: 'InstrumentSans',
    medium: 'InstrumentSans-Medium',
    semibold: 'InstrumentSans-SemiBold',
    bold: 'InstrumentSans-Bold',
  },
  Manrope: {
    regular: 'Manrope',
    medium: 'Manrope-Medium',
    semibold: 'Manrope-SemiBold',
    bold: 'Manrope-Bold',
  },
  InriaSerif: { regular: 'InriaSerif', bold: 'InriaSerif-Bold' },
  Outfit: {
    regular: 'Outfit',
    medium: 'Outfit-Medium',
    semibold: 'Outfit-SemiBold',
    bold: 'Outfit-Bold',
  },
};

function weightTier(weight: string | number | undefined): 'regular' | 'medium' | 'semibold' | 'bold' {
  const n =
    typeof weight === 'number'
      ? weight
      : weight != null && weight !== ''
        ? Number.parseFloat(weight)
        : 400;
  if (!Number.isFinite(n) || n < 500) return 'regular';
  if (n < 600) return 'medium';
  if (n < 700) return 'semibold';
  return 'bold';
}

/**
 * Resolve (family, fontWeight) → the registered FACE name. Families without
 * a shipped weight degrade to the nearest static (Lato has no 500/600 →
 * medium/semibold resolve to Regular/Bold respectively).
 */
export function resolveFontFamily(
  family: string,
  weight?: string | number,
): string {
  const faces = FACES[family];
  if (!faces) return family;
  const tier = weightTier(weight);
  // Degrade to the nearest shipped static; the family id itself is the last
  // resort (a malformed FACES entry can never crash the render patch).
  return faces[tier] ?? faces.semibold ?? faces.medium ?? faces.regular ?? faces.bold ?? family;
}

// ─── Module state (read at render time by the patch + markdown styles) ──

let appFontFamily: string | null = null;
let mdFontFamily: string | null = null;

/** The registered base family for the APP font (null = system default). */
export function getAppFontFamily(): string | null {
  return appFontFamily;
}

/**
 * The registered base family for MARKDOWN prose (null = system). Default
 * (no explicit markdown pick) FOLLOWS the app font — the mobile's built-in
 * markdown face is the system font, so with no app font either, this stays
 * null (true status quo).
 */
export function getMarkdownFontFamily(): string | null {
  return mdFontFamily ?? appFontFamily;
}

/** Face for markdown prose text at a given weight (null = leave unset). */
export function markdownFontFace(weight?: string | number): string | null {
  const family = getMarkdownFontFamily();
  return family ? resolveFontFamily(family, weight) : null;
}

// ─── Global Text/TextInput render patch (native only) ───────────────────

/**
 * Override style for one rendered Text element — null when the app font is
 * off or the element already pins its own family (mono code, icon fonts,
 * markdown prose with an explicit family — those are respected verbatim).
 *
 * The override is APPENDED (wins over the original): the resolved FACE
 * carries the weight, so the numeric fontWeight is neutralized to avoid
 * iOS double-matching (family 'Manrope-SemiBold' + trait 600 has no
 * matching face and can fall back to the system font).
 */
function fontOverrideFor(style: unknown): { fontFamily: string; fontWeight: 'normal' } | null {
  if (!appFontFamily) return null;
  if (style == null) {
    return { fontFamily: resolveFontFamily(appFontFamily), fontWeight: 'normal' };
  }
  const flat = StyleSheet.flatten(style as StyleProp<TextStyle>) as TextStyle | undefined;
  if (!flat || !flat.fontFamily) {
    return {
      fontFamily: resolveFontFamily(appFontFamily, flat?.fontWeight),
      fontWeight: 'normal',
    };
  }
  return null;
}

type PatchableElement = React.ReactElement<{ style?: StyleProp<TextStyle> }>;

function patchRenderOutput(origin: PatchableElement): PatchableElement {
  const extra = fontOverrideFor(origin.props?.style);
  if (!extra) return origin;
  return React.cloneElement(origin, { style: [origin.props.style, extra] });
}

/** Install once (module import); the patch reads live module state. */
function installGlobalFontPatch(): void {
  const textRender = (Text as unknown as { render?: unknown }).render as
    | ((this: unknown, ...args: unknown[]) => PatchableElement)
    | undefined;
  if (typeof textRender === 'function') {
    const patchedText = function (this: unknown, ...args: unknown[]) {
      return patchRenderOutput(textRender.apply(this, args));
    };
    (Text as unknown as { render: unknown }).render = patchedText;
  }

  const inputRender = (TextInput as unknown as { render?: unknown }).render as
    | ((this: unknown, ...args: unknown[]) => PatchableElement)
    | undefined;
  if (typeof inputRender === 'function') {
    const patchedInput = function (this: unknown, ...args: unknown[]) {
      return patchRenderOutput(inputRender.apply(this, args));
    };
    (TextInput as unknown as { render: unknown }).render = patchedInput;
  }
}

if (Platform.OS !== 'web') {
  installGlobalFontPatch();
}

// ─── Persistence (lib/theme.tsx pattern) ─────────────────────────────────

const APP_FONT_PREF_KEY = 'app-font-pref';
const MD_FONT_PREF_KEY = 'md-font-pref';

function optionById(id: FontId): FontOption {
  return FONT_OPTIONS.find((o) => o.id === id) ?? FONT_OPTIONS[0];
}

async function loadFontPref(key: string): Promise<FontId> {
  try {
    const v = await SecureStore.getItemAsync(key);
    if (v !== null && FONT_OPTIONS.some((o) => o.id === v)) return v;
  } catch {
    // unreadable/corrupt — the default stays
  }
  return '';
}

async function saveFontPref(key: string, id: FontId): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, id);
  } catch {
    // preference persistence is best-effort
  }
}

// ─── Provider ───────────────────────────────────────────────────────────

interface FontPrefsContextValue {
  /** Current app-font choice ('' = default/system). */
  appFont: FontId;
  /** Current markdown-font choice ('' = default/follow app). */
  markdownFont: FontId;
  /** True once the stored prefs are read (gate the first paint on this). */
  fontsReady: boolean;
  /** Bumped ONLY by user picks (not boot) — re-key the navigator on it. */
  fontEpoch: number;
  /** All available options (for the picker UI). */
  options: FontOption[];
  setAppFont: (id: FontId) => void;
  setMarkdownFont: (id: FontId) => void;
}

const FontPrefsContext = createContext<FontPrefsContextValue | null>(null);

export function FontPrefsProvider({ children }: { children: ReactNode }) {
  const [appFont, setAppFontState] = useState<FontId>('');
  const [markdownFont, setMarkdownFontState] = useState<FontId>('');
  const [fontsReady, setFontsReady] = useState(false);
  const [fontEpoch, setFontEpoch] = useState(0);

  // Boot: load the stored prefs, then push them into the module state the
  // render patch + markdown style builders read. RootShell gates the first
  // paint on fontsReady, so the boot apply needs NO remount.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [app, md] = await Promise.all([
        loadFontPref(APP_FONT_PREF_KEY),
        loadFontPref(MD_FONT_PREF_KEY),
      ]);
      if (!alive) return;
      appFontFamily = optionById(app).family;
      mdFontFamily = optionById(md).family;
      setAppFontState(app);
      setMarkdownFontState(md);
      setFontsReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const value = useMemo<FontPrefsContextValue>(
    () => ({
      appFont,
      markdownFont,
      fontsReady,
      fontEpoch,
      options: FONT_OPTIONS,
      setAppFont: (id: FontId) => {
        appFontFamily = optionById(id).family;
        setAppFontState(id);
        setFontEpoch((e) => e + 1); // remount → every mounted Text re-renders
        void saveFontPref(APP_FONT_PREF_KEY, id);
      },
      setMarkdownFont: (id: FontId) => {
        mdFontFamily = optionById(id).family;
        setMarkdownFontState(id);
        setFontEpoch((e) => e + 1);
        void saveFontPref(MD_FONT_PREF_KEY, id);
      },
    }),
    [appFont, markdownFont, fontsReady, fontEpoch],
  );

  return <FontPrefsContext.Provider value={value}>{children}</FontPrefsContext.Provider>;
}

/** Read/patch the font prefs. Throws outside <FontPrefsProvider>. */
export function useFontPrefs(): FontPrefsContextValue {
  const ctx = useContext(FontPrefsContext);
  if (!ctx) {
    throw new Error('useFontPrefs must be used within <FontPrefsProvider> (app/_layout.tsx)');
  }
  return ctx;
}
