/**
 * lib/font-prefs.tsx — the user-selectable font preferences (round 45,
 * user directive: "I have added some fonts which I want to use for app and
 * markdown. I want to give users flexibility so that in settings they can
 * pick app font, markdown font etc. — their choice. They can have one font
 * for markdown and another for app").
 *
 * TWO INDEPENDENT knobs:
 *   · APP FONT       — every RN <Text>/<TextInput> that does not pin its
 *                      own family. Applied by swapping the react-native
 *                      Text/TextInput exports for weight-aware wrappers
 *                      (below): the CURRENT family is read from module
 *                      state at render time, so it also covers streams
 *                      and future renders. RN has no global CSS font —
 *                      patching the component exports IS the idiom on
 *                      RN 0.8x+ (function components; the old class-era
 *                      .render monkey-patch no longer applies).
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
import { Platform, StyleSheet, type StyleProp, type TextStyle } from 'react-native';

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

// ─── Global Text/TextInput font patch (native only) ─────────────────────

/**
 * Override style for one rendered Text element — null when the app font is
 * off or the element already pins its own family (mono code, icon fonts,
 * markdown prose with an explicit family — those are respected verbatim).
 *
 * The override is APPENDED (wins over the original): the resolved FACE
 * carries the weight, so the numeric fontWeight is neutralized to avoid
 * iOS double-matching (family 'Manrope-SemiBold' + trait 600 has no
 * matching face and can fall back to the system font).
 *
 * NESTED runs (a <Text> inside a <Text>, detected via RN's
 * unstable_TextAncestorContext) need different semantics: the family flows
 * down from the patched ancestor through native trait inheritance, so a
 * nested run must NOT stamp a family of its own UNLESS it carries a numeric
 * fontWeight — that weight is redirected to the matching registered FACE
 * (else iOS falls back to the system font for the inherited custom family
 * + numeric weight). Color-only / style-less nested runs stay untouched:
 * they inherit the ancestor's face AND weight (a bold parent keeps its
 * nested runs bold — stamping the regular face would silently un-bold them).
 */
function fontOverrideFor(
  style: unknown,
  nested: boolean,
): { fontFamily: string; fontWeight: 'normal' } | null {
  if (!appFontFamily) return null;
  const flat =
    style == null
      ? undefined
      : (StyleSheet.flatten(style as StyleProp<TextStyle>) as TextStyle | undefined);
  if (nested) {
    if (!flat || flat.fontFamily || flat.fontWeight == null) {
      return null;
    }
    return {
      fontFamily: resolveFontFamily(appFontFamily, flat.fontWeight),
      fontWeight: 'normal',
    };
  }
  if (!flat || !flat.fontFamily) {
    return {
      fontFamily: resolveFontFamily(appFontFamily, flat?.fontWeight),
      fontWeight: 'normal',
    };
  }
  return null;
}

type PatchableElement = React.ReactElement<{ style?: StyleProp<TextStyle> }>;

/** Legacy (< RN 0.8x, class components) render-output patch. */
function patchRenderOutput(origin: PatchableElement): PatchableElement {
  const extra = fontOverrideFor(origin.props?.style, false);
  if (!extra) return origin;
  return React.cloneElement(origin, { style: [origin.props.style, extra] });
}

// The react-native package index. Required (not imported) on purpose: this
// file MUTATES the index's Text/TextInput exports, and a raw require keeps
// a live handle to the module.exports object the getters live on.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const RNIndex = require('react-native') as {
  Text?: AnyComponent;
  TextInput?: AnyComponent;
  /** Exported at runtime; deliberately absent from RN's public types. */
  unstable_TextAncestorContext?: React.Context<boolean>;
} & Record<string, unknown>;

type AnyComponent = React.ComponentType<Record<string, unknown>>;

/** True for legacy class components with a patchable static .render. */
function hasRenderStatic(component: unknown): component is {
  render: (this: unknown, ...args: unknown[]) => PatchableElement;
} {
  return typeof (component as { render?: unknown } | undefined)?.render === 'function';
}

/** Replace one (configurable) export property on a module namespace. */
function swapExport(target: object, key: string, replacement: unknown): boolean {
  try {
    if (!(key in target)) return false;
    Object.defineProperty(target, key, {
      value: replacement,
      writable: true,
      configurable: true,
      enumerable: true,
    });
    return true;
  } catch {
    return false;
  }
}

/** Wrap the original <Text> with the app-font override. */
function makePatchedText(OriginalText: AnyComponent): AnyComponent {
  const ancestorCtx = RNIndex.unstable_TextAncestorContext;
  if (!ancestorCtx) {
    function PatchedText(props: Record<string, unknown>) {
      const extra = fontOverrideFor(props.style, false);
      if (!extra) return <OriginalText {...props} />;
      return <OriginalText {...props} style={[props.style as StyleProp<TextStyle>, extra]} />;
    }
    PatchedText.displayName = 'Text(font-prefs)';
    return PatchedText;
  }
  // With the ancestor context available, nested runs get the inheritance
  // semantics documented on fontOverrideFor.
  const Ctx: React.Context<boolean> = ancestorCtx;
  function PatchedTextWithContext(props: Record<string, unknown>) {
    const nested = useContext(Ctx);
    const extra = fontOverrideFor(props.style, nested);
    if (!extra) return <OriginalText {...props} />;
    return <OriginalText {...props} style={[props.style as StyleProp<TextStyle>, extra]} />;
  }
  PatchedTextWithContext.displayName = 'Text(font-prefs)';
  return PatchedTextWithContext;
}

/** Wrap the original <TextInput>; attached statics (TextInput.State, …)
 *  are copied across so consumers reaching them off the export keep working. */
function makePatchedTextInput(OriginalTextInput: AnyComponent): AnyComponent {
  function PatchedTextInput(props: Record<string, unknown>) {
    const extra = fontOverrideFor(props.style, false);
    if (!extra) return <OriginalTextInput {...props} />;
    return <OriginalTextInput {...props} style={[props.style as StyleProp<TextStyle>, extra]} />;
  }
  PatchedTextInput.displayName = 'TextInput(font-prefs)';
  const originalStatics = OriginalTextInput as unknown as Record<string, unknown>;
  for (const key of Object.keys(originalStatics)) {
    if (key !== 'displayName' && !(key in PatchedTextInput)) {
      (PatchedTextInput as unknown as Record<string, unknown>)[key] = originalStatics[key];
    }
  }
  return PatchedTextInput;
}

/** Legacy class-component path: replace the static .render in place. */
function patchClassRender(component: {
  render: (this: unknown, ...args: unknown[]) => PatchableElement;
}): void {
  const originalRender = component.render;
  component.render = function (this: unknown, ...args: unknown[]) {
    return patchRenderOutput(originalRender.apply(this, args));
  };
}

/**
 * Install once (module import); the wrappers read live module state.
 *
 * RN 0.8x: Text and TextInput are FUNCTION components — the class-era
 * `.render` monkey-patch silently no-ops (no such static). The working
 * patch point is the react-native package index: its exports are lazy
 * getters that re-read the inner module's .default on every access
 * (`get Text() { return require('./Libraries/Text/Text').default; }`),
 * and Babel/Metro compile `import {Text} from 'react-native'` to a
 * property access at each USE SITE — so replacing the property (any time
 * before the first render; this module loads from app/_layout.tsx)
 * swaps the component for the app AND every third-party library. As belt
 * and suspenders the inner component modules' .default is swapped too
 * (covers deep importers); every swap is individually guarded so a future
 * RN restructure can never brick startup — worst case the knob goes inert
 * again, never a crash.
 */
function installGlobalFontPatch(): void {
  const OriginalText = RNIndex.Text;
  const OriginalTextInput = RNIndex.TextInput;

  if (OriginalText) {
    if (hasRenderStatic(OriginalText)) {
      patchClassRender(OriginalText);
    } else {
      const patched = makePatchedText(OriginalText);
      try {
        // Inner module .default — the index getter re-reads it, and deep
        // importers (rare, but some libs do) resolve to it as well.
        (
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          require('react-native/Libraries/Text/Text') as { default?: unknown }
        ).default = patched;
      } catch {
        // path moved in a future RN — the index swap below still covers consumers
      }
      swapExport(RNIndex, 'Text', patched);
    }
  }

  if (OriginalTextInput) {
    if (hasRenderStatic(OriginalTextInput)) {
      patchClassRender(OriginalTextInput);
    } else {
      const patched = makePatchedTextInput(OriginalTextInput);
      try {
        (
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          require('react-native/Libraries/Components/TextInput/TextInput') as {
            default?: unknown;
          }
        ).default = patched;
      } catch {
        // path moved in a future RN — the index swap below still covers consumers
      }
      swapExport(RNIndex, 'TextInput', patched);
    }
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
