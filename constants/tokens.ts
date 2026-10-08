/**
 * constants/tokens.ts — the single source of truth for design tokens.
 *
 * PROVENANCE (user directive, supersedes the round-6 Amplify charter):
 *   "set our ui theme to theme exactly same as hero ui's default theme".
 *
 * Source of truth: HeroUI Native's default theme —
 *   node_modules/heroui-native/lib/module/styles/variables.css (light/dark
 *   semantic palette) + theme.css (color-mix derivations). The sRGB hex
 *   values below are exact CSS Color 4 oklch→sRGB conversions of THOSE
 *   tokens (RN <Text>/<View> styles cannot consume oklch()):
 *     --snow      oklch(0.9911 0 0)              → #FCFCFC
 *     --eclipse   oklch(0.2103 0.0059 285.89)    → #18181B
 *     --accent    oklch(0.6204 0.195 253.83)     → #0485F7 (both schemes)
 *     dark --background  oklch(12% 0.005 285.823) → #060607
 *     light --background oklch(0.9702 0 0)       → #F5F5F5
 *     dark --surface-secondary oklch(0.257 0.0037 286.14) → #232325
 *     light --surface-secondary oklch(0.9524 0.0013 286.37) → #EFEFF0
 *     dark --default oklch(27.4% 0.006 286.033) → #27272A
 *     light --default oklch(94% 0.001 286.375)  → #EBEBEC
 *     --muted (text) dark oklch(70.5% 0.015 286.067) → #9F9FA9
 *                 light oklch(0.5517 0.0138 285.94)  → #71717A
 *     --border dark oklch(28% 0.006 286.033) → #28282C / light oklch(90% 0.004 286.32) → #DEDEE0
 *     --success oklch(0.7329 0.1935 150.81) → #17C964
 *     --warning dark oklch(0.8203 0.1388 76.34) → #F7B750 / light oklch(0.7819 0.1585 72.33) → #F5A524
 *     --danger dark oklch(0.594 0.1967 24.63) → #DB3B3E / light oklch(0.6532 0.2328 25.74) → #FF383C
 *
 * Hover/soft hexes mirror HeroUI's own theme.css formulas computed in oklab:
 *   accent-hover  = color-mix(in oklab, accent 90%, accent-foreground 10%) → #3592F9
 *   default-hover = color-mix(in oklab, default 96%, default-foreground 4%)
 *   danger-hover  = color-mix(in oklab, danger 90%, danger-foreground 10%)
 *   *-soft        = 15% alpha of the base color (…26 suffix)
 *
 * Legacy key names from the Amplify era (primary/card/popover/muted/
 * destructive/…) are KEPT as aliases so existing consumers keep compiling —
 * each now carries the corresponding HeroUI default value. The ONLY keys
 * with no HeroUI equivalent are the terminal (xterm) palette and the
 * generateAlphaPalette primitives — kept verbatim as leaves.
 *
 * THE ONLY sanctioned accessor is theme() / paletteFor() — dark-first
 * (RULES.md Rule 5: dark is the default). Never hardcode hex elsewhere.
 * global.css stays var()-based: HeroUI's own variables.css resolves there.
 */

import { Platform } from 'react-native';

export type SchemeName = 'light' | 'dark';
export type ThemeMode = SchemeName | 'system';

/** Resolve a RN useColorScheme() value to a scheme — dark-first default. */
export function resolveScheme(scheme: string | null | undefined): SchemeName {
  return scheme === 'light' ? 'light' : 'dark';
}

/* ══════════════════════════════════════════════════════════════════════
 * 1. PRIMITIVES — generic UI scales (kept verbatim; not theme-owned) plus
 *    the brand accent scale RE-ANCHORED to HeroUI's --accent (#0485F7):
 *    steps are oklab mixes of #0485F7 with white/black (tints 92/84/68/52/30%
 *    white for 50–400, shades 12/28/45/62/78% black for 600–950).
 * ══════════════════════════════════════════════════════════════════════ */

export const primitives = {
  white: '#FFFFFF',
  gray: {
    50: '#FAFAFA',
    100: '#F5F5F5',
    200: '#E5E5E5',
    300: '#D4D4D4',
    400: '#A3A3A3',
    500: '#737373',
    600: '#525252',
    700: '#404040',
    800: '#262626',
    900: '#171717',
    950: '#0A0A0A',
  },
  /** HeroUI --accent anchored scale — oklch(0.6204 0.195 253.83) = #0485F7. */
  accent: {
    50: '#EEF6FF',
    100: '#DDEDFF',
    200: '#BBDAFF',
    300: '#99C7FF',
    400: '#69ACFD',
    500: '#0485F7',
    600: '#036FD0',
    700: '#01539F',
    800: '#01386E',
    900: '#001E40',
    950: '#000819',
  },
  green: {
    50: '#F0FDF4',
    100: '#DCFCE7',
    200: '#BBF7D0',
    300: '#86EFAC',
    400: '#4ADE80',
    500: '#22C55E',
    600: '#16A34A',
    700: '#15803D',
    800: '#166534',
    900: '#14532D',
    950: '#052E16',
  },
  orange: {
    50: '#FFFAEB',
    100: '#FEEFC7',
    200: '#FEDF89',
    300: '#FEC84B',
    400: '#FDB022',
    500: '#F79009',
    600: '#DC6803',
    700: '#B54708',
    800: '#93370D',
    900: '#792E0D',
  },
  red: {
    50: '#FEF2F2',
    100: '#FEE2E2',
    200: '#FECACA',
    300: '#FCA5A5',
    400: '#F87171',
    500: '#EF4444',
    600: '#DC2626',
    700: '#B91C1C',
    800: '#991B1B',
    900: '#7F1D1D',
    950: '#450A0A',
  },
} as const;

/**
 * Alpha palettes — generateAlphaPalette() ported verbatim (same
 * hex-alpha suffix math). Example consumers:
 * rgba(4,133,247,0.1) → alpha.accent[10] = '#0485F71A'.
 *
 * Step list: the Windows port kept the original 15 steps and merely
 * DOCUMENTED the gaps (A8 latent bug — the SCRIM_35/SCRIM_55 constants
 * in CaptchaModal/ChatInputBar indexed missing steps and got
 * `undefined` → transparent modal backdrop / preview scrims). Mobile is
 * the origin, so the steps are ADDED here (15 + 35 + 55). 15 is the
 * canonical soft-fill step (the `…26` suffix convention — round(.15*255)
 * = 0x26) and is indexed by chatAccent[15] (CaptchaModal, ConfigSheet)
 * and workbenchAccent[15] (ChatInputBar agent chip), which were silently
 * `undefined` before. Purely additive: every pre-existing step value is
 * unchanged.
 */
export function generateAlphaPalette(hex: string): Record<number, string> {
  return [1, 2, 3, 4, 5, 10, 15, 20, 30, 35, 40, 50, 55, 60, 70, 80, 90, 100].reduce(
    (acc, opacity) => {
      const alphaHex = Math.round((opacity / 100) * 255)
        .toString(16)
        .padStart(2, '0');
      acc[opacity] = `${hex}${alphaHex}`;
      return acc;
    },
    {} as Record<number, string>,
  );
}

export const alpha = {
  white: generateAlphaPalette(primitives.white),
  gray: generateAlphaPalette(primitives.gray[900]),
  red: generateAlphaPalette(primitives.red[500]),
  accent: generateAlphaPalette(primitives.accent[500]),
  /** Soft fills of the ratified brand accents (chat/workbench identities).
   *  12-F16: workbenchAccent is re-anchored to the Modern themes'
   *  focusBorder (#0078D4 — the dark/default scheme; light resolves to
   *  #005FB8 via colors.light.workbenchAccent). No more #4099FF drift. */
  chatAccent: generateAlphaPalette('#0D9FFF'),
  workbenchAccent: generateAlphaPalette('#0078D4'),
};

/* ══════════════════════════════════════════════════════════════════════
 * 2. SEMANTIC COLORS — HeroUI Native default theme (variables.css), light +
 *    dark, converted to sRGB hex. Legacy Amplify/shadcn key names are kept
 *    as documented aliases revalued to their HeroUI counterparts.
 * ══════════════════════════════════════════════════════════════════════ */

const light = {
  /* --- HeroUI core (variables.css @variant light) --- */
  background: '#F5F5F5', // oklch(0.9702 0 0)
  foreground: '#18181B', // --eclipse
  surface: '#FFFFFF', // --surface: var(--white)
  surfaceForeground: '#18181B',
  surfaceSecondary: '#EFEFF0', // oklch(0.9524 0.0013 286.37)
  surfaceSecondaryForeground: '#18181B',
  surfaceTertiary: '#EAEAEB', // oklch(0.9373 0.0013 286.37)
  surfaceTertiaryForeground: '#18181B',
  overlay: '#FFFFFF', // --overlay: var(--white)
  overlayForeground: '#18181B',
  backdrop: '#00000033', // oklch(0% 0 0 / 20%)
  /** HeroUI --muted is a muted TEXT color (oklch 0.5517). */
  muted: '#71717A',
  default: '#EBEBEC', // oklch(94% 0.001 286.375)
  defaultForeground: '#18181B',
  accent: '#0485F7', // oklch(0.6204 0.195 253.83) — HeroUI brand tone
  accentForeground: '#FCFCFC', // --snow
  segment: '#FFFFFF',
  segmentForeground: '#18181B',
  border: '#DEDEE0', // oklch(90% 0.004 286.32)
  separator: '#AAAAAD', // oklch(74% 0.004 286.32)
  separatorTertiary: '#CDCDCE', // theme.css --color-separator-tertiary
  focus: '#0485F7', // --focus: var(--accent)
  link: '#18181B', // --link: var(--foreground)

  /* --- ratified brand extensions (documented deliberate identities, NOT
         HeroUI variables): chatAccent = the Amplify chat-surface identity
         (premium-pass ae97835, mirrors the web chat surface);
         workbenchAccent = the VS CODE workbench accent — 12-F16 pinned it
         to the Modern themes' focusBorder/button.background (#005FB8 in
         Light Modern; #0078D4 in Dark Modern). Matches explorer-theme.ts
         focusAndSelectionOutline in both schemes. --- */
  chatAccent: '#0D9FFF',
  workbenchAccent: '#005FB8',

  /* --- HeroUI theme.css derived soft tokens (15% alpha convention) --- */
  defaultSoft: '#EBEBEC26', // --color-default-soft
  successSoft: '#17C96426', // --color-success-soft (both schemes)
  warningSoft: '#F5A52426', // --color-warning-soft
  dangerSoft: '#FF383C26', // --color-danger-soft (mirrors elements.itemBackgroundDanger)

  /* --- form fields (HeroUI borderless default) --- */
  fieldBackground: '#FFFFFF',
  fieldForeground: '#18181B',
  fieldPlaceholder: '#71717A', // --field-placeholder: var(--muted)
  fieldBorder: 'transparent' as const,

  /* --- status --- */
  success: '#17C964', // oklch(0.7329 0.1935 150.81)
  successForeground: '#18181B',
  warning: '#F5A524', // oklch(0.7819 0.1585 72.33)
  warningForeground: '#18181B',
  danger: '#FF383C', // oklch(0.6532 0.2328 25.74)
  dangerForeground: '#FCFCFC',

  /* --- legacy alias keys (Amplify/shadcn names → HeroUI values) --- */
  card: '#FFFFFF', // → surface
  cardForeground: '#18181B',
  popover: '#FFFFFF', // → overlay
  popoverForeground: '#18181B',
  primary: '#0485F7', // → accent (HeroUI brand)
  primaryForeground: '#FCFCFC',
  secondary: '#EBEBEC', // → default
  secondaryForeground: '#18181B',
  mutedForeground: '#71717A', // → HeroUI --muted (the muted text color)
  destructive: '#FF383C', // → danger
  destructiveForeground: '#FCFCFC',
  input: '#DEDEE0', // → border
  ring: '#0485F7', // → focus

  /* --- amplify-elements compat layer resolved to HeroUI tokens
         (mirrors global.css @layer theme one-to-one) --- */
  elements: {
    background: 'transparent' as const, // leaf — kept (no HeroUI equivalent)
    bgDepth1: '#F5F5F5', // → --background
    bgDepth2: '#FFFFFF', // → --surface
    bgDepth3: '#EFEFF0', // → --surface-secondary
    bgDepth4: '#FFFFFF', // → --overlay
    textPrimary: '#18181B',
    textSecondary: '#71717A',
    textTertiary: '#71717A',
    codeBackground: '#EFEFF0',
    codeText: '#18181B',
    buttonPrimaryBackground: '#0485F7', // → --accent
    buttonPrimaryBackgroundHover: '#3592F9', // accent-hover mix
    buttonPrimaryText: '#FCFCFC',
    buttonSecondaryBackground: '#EBEBEC', // → --default
    buttonSecondaryBackgroundHover: '#E1E1E2', // default-hover mix
    buttonSecondaryText: '#18181B',
    buttonDangerBackground: '#FF383C', // → --danger
    buttonDangerBackgroundHover: '#FF5551', // danger-hover mix
    buttonDangerText: '#FCFCFC',
    itemContentDefault: '#71717A',
    itemContentActive: '#18181B',
    itemContentAccent: '#0485F7',
    itemContentDanger: '#FF383C',
    itemBackgroundDefault: 'transparent' as const,
    itemBackgroundActive: '#EBEBEC', // → --default
    itemBackgroundAccent: '#0485F726', // accent-soft (15%)
    itemBackgroundDanger: '#FF383C26', // danger-soft (15%)
    iconSuccess: '#17C964',
    iconError: '#FF383C',
    iconPrimary: '#18181B',
    iconSecondary: '#71717A',
    iconTertiary: '#71717A',
    dividerColor: '#DEDEE0',
    promptBackground: '#FFFFFF', // → --overlay
    loaderBackground: '#EFEFF0',
    loaderProgress: '#0485F7',
    focus: '#0485F7',
    focusHover: '#3592F9',
    focusForeground: '#FCFCFC',
    messagesBackground: '#EFEFF0',
    messagesLinkColor: '#0485F7',
    messagesCodeBackground: '#FFFFFF',
    messagesInlineCodeBackground: '#EFEFF0',
    messagesInlineCodeText: '#18181B',
    // ==mark== span — user: the library default #FEF08A is "too bright".
    // Light: muted pastel amber (amber-100), keeps the mark readable.
    messagesHighlightBackground: '#FEF3C7',
    artifactsBackground: '#FFFFFF',
    artifactsBackgroundHover: '#EBEBEC',
    artifactsBorderColor: '#DEDEE0',
    artifactsInlineCodeBackground: '#EFEFF0',
    artifactsInlineCodeText: '#18181B',
    actionsBackground: '#FFFFFF',
    actionsCodeBackground: '#EFEFF0',
    ctaBackground: '#EFEFF0',
    ctaText: '#18181B',
  },

  /* --- shadow color (HeroUI light --overlay-shadow peak alpha ≈ 0.06) --- */
  dropdownShadow: 'rgba(0, 0, 0, 0.06)',

  /* --- terminal palette — verbatim leaf (xterm colors; the ONLY Amplify
         survivor: HeroUI defines no terminal colors). background follows
         --background per --amplify-terminal-background. --- */
  terminal: {
    background: '#F5F5F5',
    foreground: '#333333',
    selectionBackground: '#00000040',
    black: '#000000',
    red: '#CD3131',
    green: '#00BC00',
    yellow: '#949800',
    blue: '#0451A5',
    magenta: '#BC05BC',
    cyan: '#0598BC',
    white: '#555555',
    brightBlack: '#686868',
    brightRed: '#CD3131',
    brightGreen: '#00BC00',
    brightYellow: '#949800',
    brightBlue: '#0451A5',
    brightMagenta: '#BC05BC',
    brightCyan: '#0598BC',
    brightWhite: '#A5A5A5',
  },
};

const dark = {
  /* --- HeroUI core (variables.css @variant dark) --- */
  background: '#060607', // oklch(12% 0.005 285.823)
  foreground: '#FCFCFC', // --snow
  surface: '#18181B', // --eclipse
  surfaceForeground: '#FCFCFC',
  surfaceSecondary: '#232325', // oklch(0.257 0.0037 286.14)
  surfaceSecondaryForeground: '#FCFCFC',
  surfaceTertiary: '#262728', // oklch(0.2721 0.0024 247.91)
  surfaceTertiaryForeground: '#FCFCFC',
  // ELEVATED: HeroUI dark --overlay (#18181B, oklch 21%) is nearly identical
  // to --background (#060607) — dialogs/sheets/toasts merged with the page.
  // #2E2E31 = HeroUI dark overlay mixed 12% toward snow — mirrors the
  // global.css @variant dark { --overlay: #2e2e31 } override so JS-token
  // inline surfaces match HeroUI overlay slots.
  overlay: '#2E2E31',
  overlayForeground: '#FCFCFC',
  backdrop: '#00000033', // oklch(0% 0 0 / 20%)
  /** HeroUI --muted is a muted TEXT color (oklch 0.705). */
  muted: '#9F9FA9',
  default: '#27272A', // oklch(27.4% 0.006 286.033)
  defaultForeground: '#FCFCFC',
  accent: '#0485F7', // oklch(0.6204 0.195 253.83)
  accentForeground: '#FCFCFC',
  segment: '#46464C', // oklch(0.3964 0.01 285.93)
  segmentForeground: '#FCFCFC',
  border: '#28282C', // oklch(28% 0.006 286.033)
  separator: '#47474B', // oklch(40% 0.006 286.033)
  separatorTertiary: '#3C3C3F', // theme.css --color-separator-tertiary
  focus: '#0485F7',
  link: '#FCFCFC',

  /* --- ratified brand extensions (see light palette note — 12-F16:
         workbenchAccent = Default Dark Modern focusBorder) --- */
  chatAccent: '#0D9FFF',
  workbenchAccent: '#0078D4',

  /* --- HeroUI theme.css derived soft tokens --- */
  defaultSoft: '#27272A26', // --color-default-soft
  successSoft: '#17C96426', // --color-success-soft (both schemes)
  warningSoft: '#F7B75026', // --color-warning-soft
  dangerSoft: '#DB3B3E26', // --color-danger-soft (mirrors elements.itemBackgroundDanger)

  /* --- form fields --- */
  fieldBackground: '#18181B',
  fieldForeground: '#FCFCFC',
  fieldPlaceholder: '#9F9FA9',
  fieldBorder: 'transparent' as const,

  /* --- status --- */
  success: '#17C964',
  successForeground: '#18181B',
  warning: '#F7B750', // oklch(0.8203 0.1388 76.34)
  warningForeground: '#18181B',
  danger: '#DB3B3E', // oklch(0.594 0.1967 24.63)
  dangerForeground: '#FCFCFC',

  /* --- legacy alias keys (Amplify/shadcn names → HeroUI values) --- */
  card: '#18181B',
  cardForeground: '#FCFCFC',
  popover: '#18181B',
  popoverForeground: '#FCFCFC',
  primary: '#0485F7',
  primaryForeground: '#FCFCFC',
  secondary: '#27272A',
  secondaryForeground: '#FCFCFC',
  mutedForeground: '#9F9FA9',
  destructive: '#DB3B3E',
  destructiveForeground: '#FCFCFC',
  input: '#28282C',
  ring: '#0485F7',

  /* --- amplify-elements compat layer resolved to HeroUI tokens --- */
  elements: {
    background: 'transparent' as const,
    bgDepth1: '#060607',
    bgDepth2: '#18181B',
    bgDepth3: '#232325',
    bgDepth4: '#18181B',
    textPrimary: '#FCFCFC',
    textSecondary: '#9F9FA9',
    textTertiary: '#9F9FA9',
    codeBackground: '#232325',
    codeText: '#FCFCFC',
    buttonPrimaryBackground: '#0485F7',
    buttonPrimaryBackgroundHover: '#3592F9',
    buttonPrimaryText: '#FCFCFC',
    buttonSecondaryBackground: '#27272A',
    buttonSecondaryBackgroundHover: '#2E2E31', // default-hover mix
    buttonSecondaryText: '#FCFCFC',
    buttonDangerBackground: '#DB3B3E',
    buttonDangerBackgroundHover: '#E15451', // danger-hover mix
    buttonDangerText: '#FCFCFC',
    itemContentDefault: '#9F9FA9',
    itemContentActive: '#FCFCFC',
    itemContentAccent: '#0485F7',
    itemContentDanger: '#DB3B3E',
    itemBackgroundDefault: 'transparent' as const,
    itemBackgroundActive: '#27272A',
    itemBackgroundAccent: '#0485F726',
    itemBackgroundDanger: '#DB3B3E26',
    iconSuccess: '#17C964',
    iconError: '#DB3B3E',
    iconPrimary: '#FCFCFC',
    iconSecondary: '#9F9FA9',
    iconTertiary: '#9F9FA9',
    dividerColor: '#28282C',
    promptBackground: '#18181B',
    loaderBackground: '#232325',
    loaderProgress: '#0485F7',
    focus: '#0485F7',
    focusHover: '#3592F9',
    focusForeground: '#FCFCFC',
    messagesBackground: '#232325',
    messagesLinkColor: '#0485F7',
    messagesCodeBackground: '#18181B',
    messagesInlineCodeBackground: '#232325',
    messagesInlineCodeText: '#FCFCFC',
    // ==mark== span — dark: translucent yellow-400 tint, a soft warm wash
    // instead of the glaring opaque marker yellow.
    messagesHighlightBackground: 'rgba(250, 204, 21, 0.24)',
    artifactsBackground: '#18181B',
    artifactsBackgroundHover: '#27272A',
    artifactsBorderColor: '#28282C',
    artifactsInlineCodeBackground: '#232325',
    artifactsInlineCodeText: '#FCFCFC',
    actionsBackground: '#18181B',
    actionsCodeBackground: '#232325',
    ctaBackground: '#232325',
    ctaText: '#FCFCFC',
  },

  /* --- shadow color: HeroUI dark has NO drop shadow (inset hairline only);
         RN still needs a real shadow for elevation, so a dim black is used. --- */
  dropdownShadow: 'rgba(0, 0, 0, 0.3)',

  /* --- terminal palette (dark, verbatim leaf) --- */
  terminal: {
    background: '#060607',
    foreground: '#EFF0EB',
    selectionBackground: '#97979B33',
    black: '#000000',
    red: '#FF5C57',
    green: '#5AF78E',
    yellow: '#F3F99D',
    blue: '#57C7FF',
    magenta: '#FF6AC1',
    cyan: '#9AEDFE',
    white: '#F1F1F0',
    brightBlack: '#686868',
    brightRed: '#CD3131',
    brightGreen: '#00BC00',
    brightYellow: '#F3F99D',
    brightBlue: '#0451A5',
    brightMagenta: '#FF6AC1',
    brightCyan: '#9AEDFE',
    brightWhite: '#F1F1F0',
  },
};

export const colors = { light, dark } as const;

export type ColorPalette = typeof dark;

/* Compile-time guarantee: light exposes the identical token set as dark
 * (bidirectional KEY parity — values include nested elements/terminal
 * objects, so only keys are compared). */
type _PaletteParityCheck = Record<keyof ColorPalette, unknown>;
const _parity: _PaletteParityCheck = light;
void _parity;
const _parityReverse: Record<keyof typeof light, unknown> = dark;
void _parityReverse;

/* ══════════════════════════════════════════════════════════════════════
 * 3. RADIUS — HeroUI-owned scale (global.css must never override --radius /
 *    --field-radius). px conversions of variables.css:
 *    --radius: 0.5rem (8px) · --field-radius: calc(--radius * 1.75) (14px)
 *    --radius-xs..3xl: calc(--radius * 0.25|0.5|0.75|1|1.5|2|3)
 * ══════════════════════════════════════════════════════════════════════ */

export const radius = {
  xs: 2,
  /** --radius-sm: calc(var(--radius) * 0.5) */
  sm: 4,
  /** --radius-md: calc(var(--radius) * 0.75) */
  md: 6,
  /** --radius (base): 0.5rem = 8px */
  base: 8,
  /** --radius-lg: calc(var(--radius) * 1) */
  lg: 8,
  /** --radius-xl: calc(var(--radius) * 1.5) */
  xl: 12,
  /** --field-radius: calc(var(--radius) * 1.75) = 14px */
  field: 14,
  /** --radius-2xl: calc(var(--radius) * 2) */
  '2xl': 16,
  /** --radius-3xl: calc(var(--radius) * 3) */
  '3xl': 24,
  full: 9999,
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 4. SPACING — Amplify defines no custom spacing (uno 4pt grid); the app's
 *    ratified 4pt scale (constants/theme.ts Spacing) is kept 1:1 for drop-in.
 * ══════════════════════════════════════════════════════════════════════ */

export const spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 5. TYPOGRAPHY — Markdown scale kept from the port; fonts stay SYSTEM
 *    (no Inter/Almarai/Geist web fonts are bundled — BrandLogo note and
 *    global.css stacks fall through to system faces).
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * Legacy family names from the Amplify port. NOT loadable in this app:
 * _layout.tsx only loads MaterialCommunityIcons/MaterialIcons today, and
 * the HeroUI-default directive keeps fonts system — do not add font deps.
 */
export const brandFonts = {
  sans: 'Almarai',
  sansBold: 'Almarai-Bold',
  mono: 'GeistMono',
  monoBold: 'GeistMono-Bold',
  display: 'Outfit',
} as const;

/** RN-safe families to use TODAY (system faces; the HeroUI example app's
 *  'Inter-*' faces were deliberately NOT adopted — no new font deps). */
export const fonts = Platform.select({
  ios: { sans: 'system-ui', mono: 'ui-monospace' },
  default: { sans: 'normal', mono: 'monospace' },
  web: { sans: 'var(--font-display)', mono: 'var(--font-mono)' },
}) as { sans: string; mono: string };

export const typography = {
  fonts,
  brandFonts,
  /** Markdown.module.scss .MarkdownContent: 17px / 1.6 */
  markdown: { fontSize: 17, lineHeight: 27, lineHeightRatio: 1.6 },
  /** Markdown.module.scss $code-font-size: 13px */
  code: { fontSize: 13 },
  /** Paragraph gap: > *:not(:last-child) margin-block-end 16px */
  paragraphSpacing: 16,
  /** Headings: h1 1.5em / h2 1.3em / h3 1.15em / h4 1em of the 17px body */
  headings: {
    weight: '700' as const,
    h1: 26, // 17 * 1.5 ≈ 25.5
    h2: 22, // 17 * 1.3 ≈ 22.1
    h3: 20, // 17 * 1.15 ≈ 19.6
    h4: 17,
  },
  /** Uno text scale (text-xs..text-xl). */
  sizes: { xs: 12, sm: 14, base: 16, lg: 18, xl: 20 } as const,
  weights: { light: '300', regular: '400', medium: '500', semibold: '600', bold: '700', extrabold: '800' } as const,
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 6. SHADOWS — HeroUI light shadows: --overlay-shadow peaks at
 *    rgba(0,0,0,0.06); dark mode uses no drop shadow (inset hairline).
 *    The RN geometry (radius 8 / elevation 3) is unchanged from the port.
 *    boxShadow twin: RN ≥0.76 New Architecture (this app is RN 0.86 /
 *    Fabric) supports the CSS-style `boxShadow` string natively, so the
 *    same object now serves native AND web consumers — the legacy RN
 *    shadow fields are kept verbatim for shape parity.
 * ══════════════════════════════════════════════════════════════════════ */

export interface DropdownShadowStyle {
  /** RN shadow fields — kept verbatim for shape parity (web consumers use `boxShadow`). */
  shadowColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffset: { width: number; height: number };
  /** RN Android elevation — inert on the web, kept for parity. */
  elevation: number;
  /** Web twin: the same geometry/opaque color as a CSS box-shadow string. */
  boxShadow: string;
}

export function dropdownShadowStyle(scheme: SchemeName): DropdownShadowStyle {
  return scheme === 'dark'
    ? {
        shadowColor: '#000000',
        shadowOpacity: 0.3,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)',
      }
    : {
        shadowColor: '#000000',
        shadowOpacity: 0.06,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.06)',
      };
}

/* ══════════════════════════════════════════════════════════════════════
 * 7. AGENT SCENE COLORS — z.ai SUBSTANCE (R5 §7 via FEATURES.md), NOT part
 * of the theme palette. Exempt from the HeroUI-default directive on
 * purpose: these identify z.ai platform agent scenes. general_agent is
 * revalued to HeroUI --accent (#0485F7); the other scene hues are z.ai
 * platform identity and stay verbatim.
 * ══════════════════════════════════════════════════════════════════════ */

export const agentScenes = {
  general_agent: '#0485F7', // HeroUI --accent
  web_dev: '#8945E9',
  write: '#F59E0B',
  analysis: '#9C27B0',
  ppt_composer: '#F07010',
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 8. THE tokens OBJECT + theme() helper (dark-first, app default)
 * ══════════════════════════════════════════════════════════════════════ */

export const tokens = {
  primitives,
  alpha,
  colors,
  radius,
  spacing,
  typography,
  fonts,
  brandFonts,
  agentScenes,
} as const;

/**
 * Resolve the full palette for a scheme. Dark-first: RULES.md Rule 5 makes
 * dark the app default, so `theme()` with no argument returns dark.
 */
export function theme(scheme: SchemeName = 'dark'): ColorPalette {
  return colors[scheme];
}

/** Alias kept for review-4f Part D spec parity. */
export const paletteFor = theme;
