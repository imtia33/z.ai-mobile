/**
 * constants/tokens.ts — the single source of truth for design tokens.
 *
 * PROVENANCE (round-6 charter, binding):
 *   "Amplify provides the FORM including its VISUAL IDENTITY — the exact
 *    palette, radii, shadows, typography scale. z.ai documented APIs = SUBSTANCE."
 *
 * Every value below is extracted EXACTLY from Amplify (READ-ONLY sources):
 *   - app/styles/variables.scss  → semantic palette (light + dark), radius,
 *                                  layout lengths, terminal palette, scrollbar
 *   - uno.config.ts              → primitive scales (accent/gray/green/orange/
 *                                  red 50–950) + generateAlphaPalette()
 *   - app/components/chat/Markdown.module.scss → typography (17px/1.6 body,
 *                                  13px code, heading ratios)
 *   - app/components/sidebar/amplify.jsx → brand mark colors
 *   - app/root.tsx + index.scss  → font stacks (Almarai body, Geist Mono code)
 *
 * oklch() literals are preserved verbatim in comments; RN styles consume the
 * exact sRGB hex equivalents (CSS Color 4 oklch→sRGB conversion, channel-clamped).
 * Verified anchors: oklch(0.145 0 0)=#0A0A0A, oklch(0.269 0 0)=#262626,
 * oklch(0.2301 0.0025 247.93)=#1C1D1E, oklch(0.1906 0.0026 247.96)=#131415.
 *
 * THE ONLY sanctioned accessor is theme() / paletteFor() — dark-first
 * (RULES.md Rule 5: dark is the default). Never hardcode hex elsewhere.
 * global.css must mirror these values for the HeroUI/uniwind layer.
 */

import { Platform } from 'react-native';

export type SchemeName = 'light' | 'dark';
export type ThemeMode = SchemeName | 'system';

/** Resolve a RN useColorScheme() value to a scheme — dark-first default. */
export function resolveScheme(scheme: string | null | undefined): SchemeName {
  return scheme === 'light' ? 'light' : 'dark';
}

/* ══════════════════════════════════════════════════════════════════════
 * 1. PRIMITIVES — uno.config.ts BASE_COLORS verbatim (hex case normalized)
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
  /** THE brand accent — variables.scss `--primary`, uno accent.500. */
  accent: {
    50: '#EBF8FF',
    100: '#D6F0FF',
    200: '#ADE4FF',
    300: '#7AD4FF',
    400: '#3DBFFF',
    500: '#0D9FFF',
    600: '#0088E6',
    700: '#006BBF',
    800: '#004D8A',
    900: '#003566',
    950: '#001F3D',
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
 * Alpha palettes — uno.config.ts generateAlphaPalette() ported verbatim
 * (same step list, same hex-alpha suffix math). Example consumers:
 * rgba(13,159,255,0.1) → alpha.accent[10] = '#0D9FFF1A'.
 */
export function generateAlphaPalette(hex: string): Record<number, string> {
  return [1, 2, 3, 4, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].reduce(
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
};

/* ══════════════════════════════════════════════════════════════════════
 * 2. SEMANTIC COLORS — variables.scss, 1:1, light + dark
 * ══════════════════════════════════════════════════════════════════════ */

const light = {
  /* --- shadcn core (variables.scss :root) --- */
  background: '#FFFFFF', // --background: oklch(1 0 0)
  foreground: '#0A0A0A', // --foreground: oklch(0.145 0 0)
  card: '#FFFFFF', // --card: oklch(1 0 0)
  cardForeground: '#0A0A0A', // --card-foreground: oklch(0.145 0 0)
  popover: '#FFFFFF', // --popover: oklch(1 0 0)
  popoverForeground: '#0A0A0A', // --popover-foreground: oklch(0.145 0 0)
  primary: '#0D9FFF', // --primary: #0d9fff
  primaryForeground: '#FAFAFA', // --primary-foreground: oklch(0.985 0 0)
  secondary: '#F5F5F5', // --secondary: oklch(0.97 0 0)
  secondaryForeground: '#171717', // --secondary-foreground: oklch(0.205 0 0)
  muted: '#F5F5F5', // --muted: oklch(0.97 0 0)
  mutedForeground: '#737373', // --muted-foreground: oklch(0.556 0 0)
  accent: '#F5F5F5', // --accent: oklch(0.97 0 0)   (shadcn hover-accent, NOT brand)
  accentForeground: '#171717', // --accent-foreground: oklch(0.205 0 0)
  destructive: '#E7000B', // --destructive: oklch(0.577 0.245 27.325)
  destructiveForeground: '#E7000B', // --destructive-foreground (same oklch)
  border: '#E5E5E5', // --border: oklch(0.922 0 0)
  input: '#E5E5E5', // --input: oklch(0.922 0 0)
  ring: '#A1A1A1', // --ring: oklch(0.708 0 0)
  sidebar: '#FAFAFA', // --sidebar: oklch(0.985 0 0)
  sidebarForeground: '#0A0A0A', // --sidebar-foreground: oklch(0.145 0 0)
  sidebarPrimary: '#0D9FFF', // --sidebar-primary: #0d9fff
  sidebarPrimaryForeground: '#FAFAFA', // --sidebar-primary-foreground: oklch(0.985 0 0)
  sidebarAccent: '#F3F5F8', // --sidebar-accent: oklch(0.97 0.005 250)
  sidebarAccentForeground: '#171717', // --sidebar-accent-foreground: oklch(0.205 0 0)
  sidebarBorder: '#E5E5E5', // --sidebar-border: oklch(0.922 0 0)
  sidebarRing: '#0D9FFF', // --sidebar-ring: #0d9fff

  /* --- charts (variables.scss --chart-1..5) --- */
  chart1: '#F54900', // oklch(0.646 0.222 41.116)
  chart2: '#009689', // oklch(0.6 0.118 184.704)
  chart3: '#104E64', // oklch(0.398 0.07 227.392)
  chart4: '#FFB900', // oklch(0.828 0.189 84.429)
  chart5: '#FE9A00', // oklch(0.769 0.188 70.08)

  /* --- status (variables.scss icon-success + warning via chart-5) --- */
  success: '#04A52D', // oklch(0.627 0.196 145.03)
  warning: '#FE9A00', // oklch(0.769 0.188 70.08)

  /* --- HeroUI semantic layer (heroui-native theme.css consumers) --- */
  surface: '#FFFFFF', // heroui --surface  → Amplify card
  surfaceForeground: '#0A0A0A',
  surfaceSecondary: '#F5F5F5', // → Amplify secondary
  surfaceSecondaryForeground: '#0A0A0A',
  surfaceTertiary: '#F5F5F5', // → Amplify secondary
  surfaceTertiaryForeground: '#0A0A0A',
  overlay: '#FFFFFF', // heroui --overlay → Amplify popover
  overlayForeground: '#0A0A0A',
  default: '#F5F5F5', // heroui --default → Amplify secondary
  defaultForeground: '#0A0A0A',
  segment: '#F5F5F5', // heroui --segment → Amplify secondary
  segmentForeground: '#0A0A0A',
  /** Brand accent for HeroUI components = Amplify --primary. */
  brandAccent: '#0D9FFF',
  brandAccentForeground: '#FAFAFA',
  danger: '#E7000B', // heroui --danger → Amplify destructive
  dangerForeground: '#E7000B',
  focus: '#0D9FFF', // --amplify-elements-focus: #0d9fff
  link: '#0D9FFF', // --amplify-elements-messages-linkColor → --primary
  /** heroui scrim — no Amplify counterpart (kept from HeroUI form). */
  backdrop: '#00000033', // oklch(0% 0 0 / 20%)

  /* --- amplify-elements resolution layer (variables.scss var graph) --- */
  elements: {
    background: 'transparent' as const, // --amplify-elements-background
    bgDepth1: '#FFFFFF', // → --background
    bgDepth2: '#FFFFFF', // → --card
    bgDepth3: '#F5F5F5', // → --muted
    bgDepth4: '#FFFFFF', // → --popover
    textPrimary: '#0A0A0A',
    textSecondary: '#737373',
    textTertiary: '#737373',
    codeBackground: '#F5F5F5',
    codeText: '#0A0A0A',
    buttonPrimaryBackground: '#0D9FFF',
    buttonPrimaryBackgroundHover: '#0C8FE6', // color-mix(primary, black 10%)
    buttonPrimaryText: '#FAFAFA',
    buttonSecondaryBackground: '#F5F5F5',
    buttonSecondaryBackgroundHover: '#DDDDDD', // color-mix(secondary, black 10%)
    buttonSecondaryText: '#171717',
    buttonDangerBackground: '#E7000B',
    buttonDangerBackgroundHover: '#D0000A', // color-mix(destructive, black 10%)
    buttonDangerText: '#E7000B',
    itemContentDefault: '#737373',
    itemContentActive: '#0A0A0A',
    itemContentAccent: '#0D9FFF',
    itemContentDanger: '#E7000B',
    itemBackgroundDefault: 'transparent' as const,
    itemBackgroundActive: '#F5F5F5',
    itemBackgroundAccent: '#F5F5F5',
    itemBackgroundDanger: '#E7000B33', // color-mix(destructive, transparent 80%)
    iconSuccess: '#04A52D',
    iconError: '#E7000B',
    iconPrimary: '#0A0A0A',
    iconSecondary: '#737373',
    iconTertiary: '#737373',
    dividerColor: '#E5E5E5',
    promptBackground: '#FFFFFF', // → --popover
    loaderBackground: '#F5F5F5',
    loaderProgress: '#0D9FFF',
    focus: '#0D9FFF',
    focusHover: '#0C8FE6', // color-mix(#0d9fff, black 10%)
    focusForeground: '#FAFAFA',
    messagesBackground: '#F5F5F5',
    messagesLinkColor: '#0D9FFF',
    messagesCodeBackground: '#FFFFFF',
    messagesInlineCodeBackground: '#F5F5F5',
    messagesInlineCodeText: '#0A0A0A',
    artifactsBackground: '#FFFFFF',
    artifactsBackgroundHover: '#F5F5F5',
    artifactsBorderColor: '#E5E5E5',
    artifactsInlineCodeBackground: '#F5F5F5',
    artifactsInlineCodeText: '#0A0A0A',
    actionsBackground: '#FFFFFF',
    actionsCodeBackground: '#F5F5F5',
    ctaBackground: '#F5F5F5',
    ctaText: '#0A0A0A',
  },

  /* --- shadows: Amplify's ONLY shadow token (dropdown, color-mix 10%) --- */
  dropdownShadow: 'rgba(0, 0, 0, 0.1)', // color-mix(black, transparent 90%)

  /* --- terminal palette (variables.scss --amplify-terminal-*) --- */
  terminal: {
    background: '#FFFFFF', // → --amplify-elements-terminals-background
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

  /* --- scrollbar (variables.scss --modern-scrollbar-*) --- */
  scrollbarThumb: 'rgba(100, 100, 100, 0.3)',
  scrollbarThumbHover: 'rgba(74, 74, 74, 0.8)',
};

const dark = {
  /* --- shadcn core (variables.scss :root[data-theme='dark']) --- */
  background: '#0A0A0A', // --background: oklch(0.145 0 0)
  foreground: '#FAFAFA', // --foreground: oklch(0.985 0 0)
  card: '#1C1D1E', // --card: oklch(0.2301 0.0025 247.93)
  cardForeground: '#FAFAFA', // --card-foreground: oklch(0.985 0 0)
  popover: '#0A0A0A', // --popover: oklch(0.145 0 0)
  popoverForeground: '#FAFAFA', // --popover-foreground: oklch(0.985 0 0)
  primary: '#0D9FFF', // --primary: #0d9fff
  primaryForeground: '#171717', // --primary-foreground: oklch(0.205 0 0)
  secondary: '#262626', // --secondary: oklch(0.269 0 0)
  secondaryForeground: '#FAFAFA', // --secondary-foreground: oklch(0.985 0 0)
  muted: '#262626', // --muted: oklch(0.269 0 0)
  mutedForeground: '#A1A1A1', // --muted-foreground: oklch(0.708 0 0)
  accent: '#262626', // --accent: oklch(0.269 0 0)   (shadcn hover-accent, NOT brand)
  accentForeground: '#FAFAFA', // --accent-foreground: oklch(0.985 0 0)
  destructive: '#82181A', // --destructive: oklch(0.396 0.141 25.723)
  destructiveForeground: '#FB2C36', // --destructive-foreground: oklch(0.637 0.237 25.331)
  border: '#262626', // --border: oklch(0.269 0 0)
  input: '#262626', // --input: oklch(0.269 0 0)
  ring: '#525252', // --ring: oklch(0.439 0 0)
  sidebar: '#131415', // --sidebar: oklch(0.1906 0.0026 247.96)
  sidebarForeground: '#FAFAFA', // --sidebar-foreground: oklch(0.985 0 0)
  sidebarPrimary: '#0D9FFF', // --sidebar-primary: #0d9fff
  sidebarPrimaryForeground: '#FAFAFA', // --sidebar-primary-foreground: oklch(0.985 0 0)
  sidebarAccent: '#242629', // --sidebar-accent: oklch(0.269 0.005 250)
  sidebarAccentForeground: '#FAFAFA', // --sidebar-accent-foreground: oklch(0.985 0 0)
  sidebarBorder: '#262626', // --sidebar-border: oklch(0.269 0 0)
  sidebarRing: '#0D9FFF', // --sidebar-ring: #0d9fff

  /* --- charts (variables.scss --chart-1..5) --- */
  chart1: '#1447E6', // oklch(0.488 0.243 264.376)
  chart2: '#00BC7D', // oklch(0.696 0.17 162.48)
  chart3: '#FE9A00', // oklch(0.769 0.188 70.08)
  chart4: '#AD46FF', // oklch(0.627 0.265 303.9)
  chart5: '#FF2056', // oklch(0.645 0.246 16.439)

  /* --- status --- */
  success: '#04A52D', // oklch(0.627 0.196 145.03) (same both modes)
  warning: '#FE9A00', // oklch(0.769 0.188 70.08) (same both modes)

  /* --- HeroUI semantic layer --- */
  surface: '#1C1D1E',
  surfaceForeground: '#FAFAFA',
  surfaceSecondary: '#262626',
  surfaceSecondaryForeground: '#FAFAFA',
  surfaceTertiary: '#262626',
  surfaceTertiaryForeground: '#FAFAFA',
  overlay: '#0A0A0A',
  overlayForeground: '#FAFAFA',
  default: '#262626',
  defaultForeground: '#FAFAFA',
  segment: '#262626',
  segmentForeground: '#FAFAFA',
  brandAccent: '#0D9FFF',
  brandAccentForeground: '#171717', // dark --primary-foreground (exact)
  danger: '#82181A',
  dangerForeground: '#FB2C36',
  focus: '#0D9FFF',
  link: '#0D9FFF',
  backdrop: '#00000099', // oklch(0% 0 0 / 60%)

  /* --- amplify-elements resolution layer --- */
  elements: {
    background: 'transparent' as const,
    bgDepth1: '#0A0A0A',
    bgDepth2: '#1C1D1E',
    bgDepth3: '#262626',
    bgDepth4: '#0A0A0A',
    textPrimary: '#FAFAFA',
    textSecondary: '#A1A1A1',
    textTertiary: '#A1A1A1',
    codeBackground: '#262626',
    codeText: '#FAFAFA',
    buttonPrimaryBackground: '#0D9FFF',
    buttonPrimaryBackgroundHover: '#25A9FF', // color-mix(primary, white 10%)
    buttonPrimaryText: '#171717',
    buttonSecondaryBackground: '#262626',
    buttonSecondaryBackgroundHover: '#3C3C3C', // color-mix(secondary, white 10%)
    buttonSecondaryText: '#FAFAFA',
    buttonDangerBackground: '#82181A',
    buttonDangerBackgroundHover: '#8F2F31', // color-mix(destructive, white 10%)
    buttonDangerText: '#FB2C36',
    itemContentDefault: '#A1A1A1',
    itemContentActive: '#FAFAFA',
    itemContentAccent: '#0D9FFF',
    itemContentDanger: '#82181A',
    itemBackgroundDefault: 'transparent' as const,
    itemBackgroundActive: '#262626',
    itemBackgroundAccent: '#262626',
    itemBackgroundDanger: '#82181A33',
    iconSuccess: '#04A52D',
    iconError: '#82181A',
    iconPrimary: '#FAFAFA',
    iconSecondary: '#A1A1A1',
    iconTertiary: '#A1A1A1',
    dividerColor: '#262626',
    promptBackground: '#0A0A0A',
    loaderBackground: '#262626',
    loaderProgress: '#0D9FFF',
    focus: '#0D9FFF',
    focusHover: '#25A9FF', // color-mix(#0d9fff, white 10%)
    focusForeground: '#FAFAFA',
    messagesBackground: '#262626',
    messagesLinkColor: '#0D9FFF',
    messagesCodeBackground: '#1C1D1E',
    messagesInlineCodeBackground: '#262626',
    messagesInlineCodeText: '#FAFAFA',
    artifactsBackground: '#1C1D1E',
    artifactsBackgroundHover: '#262626',
    artifactsBorderColor: '#262626',
    artifactsInlineCodeBackground: '#262626',
    artifactsInlineCodeText: '#FAFAFA',
    actionsBackground: '#1C1D1E',
    actionsCodeBackground: '#262626',
    ctaBackground: '#262626',
    ctaText: '#FAFAFA',
  },

  /* --- shadows --- */
  dropdownShadow: 'rgba(255, 255, 255, 0.1)', // color-mix(white, transparent 90%)

  /* --- terminal palette (dark) --- */
  terminal: {
    background: '#0A0A0A',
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

  /* --- scrollbar --- */
  scrollbarThumb: 'rgba(100, 100, 100, 0.3)',
  scrollbarThumbHover: 'rgba(10, 10, 10, 0.8)',
};

export const colors = { light, dark } as const;

export type ColorPalette = typeof dark;

/* Compile-time guarantee: light exposes the identical token set as dark
 * (bidirectional KEY parity — values include nested elements/terminal
 * objects, so only keys are compared).
 * Round-7 fix: the previous assertion mapped keys to `keyof typeof light`
 * (key NAMES as value types), which no palette could ever satisfy. */
type _PaletteParityCheck = Record<keyof ColorPalette, unknown>;
const _parity: _PaletteParityCheck = light;
void _parity;
const _parityReverse: Record<keyof typeof light, unknown> = dark;
void _parityReverse;

/* ══════════════════════════════════════════════════════════════════════
 * 3. RADIUS — variables.scss `--radius: 0.625rem` (corrects the app's 0.5rem)
 * ══════════════════════════════════════════════════════════════════════ */

export const radius = {
  /** --radius: 0.625rem — Amplify's single base radius (10px). */
  base: 10,
  /** --field-radius: calc(var(--radius) * 1.5) — HeroUI form (15px). */
  field: 15,
  /** UnoCSS preset defaults used throughout Amplify components. */
  sm: 2,
  md: 6,
  lg: 8,
  xl: 12,
  '2xl': 16,
  '3xl': 24,
  full: 9999,
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 4. SPACING — Amplify defines no custom spacing (uno 4pt grid); the app's
 * ratified 4pt scale (constants/theme.ts Spacing) is kept 1:1 for drop-in.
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
 * 5. TYPOGRAPHY — Markdown.module.scss + variables.scss @font-face
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * Amplify-exact family names. NOT yet loadable in this app: _layout.tsx only
 * loads MaterialCommunityIcons/MaterialIcons via useFonts today.
 * INTEGRATION NOTE (next round — do NOT edit _layout from tokens work):
 *   1. Copy from Amplify/public/fonts into z.ai-mobile/assets/fonts/:
 *      Almarai-Regular.ttf, Almarai-Bold.ttf (UI),
 *      GeistMono-Regular.ttf, GeistMono-Bold.ttf (code). Optional: Outfit.
 *   2. In app/_layout.tsx extend the existing useFonts map:
 *        Almarai: require('@/assets/fonts/Almarai-Regular.ttf'),
 *        AlmaraiBold: require('@/assets/fonts/Almarai-Bold.ttf'),
 *        GeistMono: require('@/assets/fonts/GeistMono-Regular.ttf'),
 *        GeistMonoBold: require('@/assets/fonts/GeistMono-Bold.ttf'),
 *   3. Then switch fonts.sans → 'Almarai' and fonts.mono → 'GeistMono'.
 * (Amplify's web truth: body = 'Almarai' via index.scss; code/pre =
 *  'Geist Mono'; root.tsx additionally loads Inter + Roboto Mono from
 *  Google Fonts — there is NO plain 'Geist' sans face in Amplify.)
 */
export const brandFonts = {
  sans: 'Almarai',
  sansBold: 'Almarai-Bold',
  mono: 'GeistMono',
  monoBold: 'GeistMono-Bold',
  display: 'Outfit',
} as const;

/** RN-safe families to use TODAY (until the useFonts note above lands). */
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
  /** Headings: weight 650 (no 650 face in Almarai → renders bold), h1 1.5em / h2 1.3em / h3 1.15em / h4 1em */
  headings: {
    weight: '700' as const,
    h1: 26, // 17 * 1.5 ≈ 25.5
    h2: 22, // 17 * 1.3 ≈ 22.1
    h3: 20, // 17 * 1.15 ≈ 19.6
    h4: 17,
  },
  /** Uno text scale (text-xs..text-xl, the sizes Amplify classes use). */
  sizes: { xs: 12, sm: 14, base: 16, lg: 18, xl: 20 } as const,
  /** Weights available as Almarai faces: 300/400/700/800. */
  weights: { light: '300', regular: '400', medium: '500', semibold: '600', bold: '700', extrabold: '800' } as const,
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 6. SHADOWS — Amplify defines exactly ONE shadow token
 * (--amplify-elements-sidebar-dropdownShadow = color-mix 10%). Its color is
 * exact; the RN geometry below (radius 8 / elevation 3) is the mobile
 * rendering of a soft dropdown and is the ONLY non-Amplify-literal here.
 * ══════════════════════════════════════════════════════════════════════ */

export function dropdownShadowStyle(scheme: SchemeName) {
  return scheme === 'dark'
    ? { shadowColor: '#FFFFFF', shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 }
    : { shadowColor: '#000000', shadowOpacity: 0.1, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 };
}

/* ══════════════════════════════════════════════════════════════════════
 * 7. LAYOUT — variables.scss lengths + BaseChat.module.scss
 * ══════════════════════════════════════════════════════════════════════ */

export const layout = {
  /** --header-height: 44px (light) / 48px (dark) */
  headerHeight: { light: 44, dark: 48 } as const,
  /** --chat-max-width: 700px */
  chatMaxWidth: 700,
  /** BaseChat --chat-min-width: 32rem (web split layout reference) */
  chatMinWidthWeb: 512,
  /** App constant kept for compatibility (constants/theme.ts). */
  maxContentWidth: 800,
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 8. BRAND MARK — Amplify/app/components/sidebar/amplify.jsx, exact colors
 * ══════════════════════════════════════════════════════════════════════ */

export const brand = {
  /** Dark tile bg — coincides exactly with dark --sidebar (#131415). */
  markBackground: '#131415',
  /** Light-mask portal tile (Amplify hover variant). */
  markBackgroundHover: '#EAEAEA',
  /** Glyph fill on the dark tile. */
  markGlyph: '#FFFFFF',
  /** Glyph fill on the hover/light portal tile — rgb(255, 97, 73). */
  markGlyphHover: '#FF6149',
  /** Wordmark (Amplify sidebar: name + "AI agent platform" subtitle). */
  name: 'Zai',
  tagline: 'AI agent platform',
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 9. AGENT SCENE COLORS — z.ai SUBSTANCE (R5 §7 via FEATURES.md), NOT part
 * of the Amplify palette. Exempt from the visual-identity charter on
 * purpose: these identify z.ai platform agent scenes.
 * ══════════════════════════════════════════════════════════════════════ */

export const agentScenes = {
  general_agent: '#0D9FFF',
  web_dev: '#8945E9',
  write: '#F59E0B',
  analysis: '#9C27B0',
  ppt_composer: '#F07010',
} as const;

/* ══════════════════════════════════════════════════════════════════════
 * 10. THE tokens OBJECT + theme() helper (dark-first, app default)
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
  layout,
  brand,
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
