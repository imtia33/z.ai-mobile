/**
 * Amplify element tokens — exact values from Amplify/app/styles/variables.scss,
 * converted oklch → sRGB hex. This is the [FORM] visual identity for the
 * message surface (PORT CHARTER §1): the message bubble, markdown body,
 * code blocks, thinking panel and status chips all pull from here.
 *
 * Provenance (dark theme block at variables.scss:243+, light at :59+):
 *   background  oklch(0.145 0 0)          → #0a0a0a (dark)   / oklch(1 0 0)            → #ffffff (light)
 *   card        oklch(0.2301 .0025 247.9) → #1b1d1e          / oklch(1 0 0)            → #ffffff
 *   muted       oklch(0.269 0 0)          → #262626          / oklch(0.97 0 0)         → #f5f5f5
 *   foreground  oklch(0.985 0 0)          → #fafafa          / oklch(0.145 0 0)        → #0a0a0a
 *   muted-fg    oklch(0.708 0 0)          → #a3a3a3          / oklch(0.556 0 0)        → #737373
 *   border      oklch(0.269 0 0)          → #262626          / oklch(0.922 0 0)        → #e5e5e5
 *   primary     #0d9fff (both — Amplify accent; z.ai R12 accent #4099ff stays
 *               out of the message surface per review-4f token mapping)
 *   destructive oklch(0.396 .141 25.7)    → #82181a (dark)   / oklch(0.577 .245 27.3)  → #e7000b
 *   success     oklch(0.627 .196 145.0)   → #0ba52d (both)
 *
 * Rule 5: dark is the default theme.
 */
import { Platform } from 'react-native';

export interface AmplifyTokens {
  /** --amplify-elements-bg-depth-1 (var(--background)) */
  bgDepth1: string;
  /** --amplify-elements-bg-depth-2 (var(--card)) — bubble / chip surface */
  bgDepth2: string;
  /** --amplify-elements-bg-depth-3 (var(--muted)) */
  bgDepth3: string;
  /** --amplify-elements-textPrimary (var(--foreground)) */
  textPrimary: string;
  /** --amplify-elements-textSecondary (var(--muted-foreground)) */
  textSecondary: string;
  /** --amplify-elements-textTertiary (same var as Secondary in Amplify) */
  textTertiary: string;
  /** --amplify-elements-borderColor (var(--border)) */
  border: string;
  /** --amplify-elements-messages-linkColor (var(--primary)) */
  link: string;
  /** --amplify-elements-messages-inlineCode-background (var(--muted)) */
  inlineCodeBg: string;
  /** --amplify-elements-messages-inlineCode-text (var(--foreground)) */
  inlineCodeText: string;
  /** --amplify-elements-icon-error (var(--destructive)) */
  iconError: string;
  /** --amplify-elements-icon-success */
  iconSuccess: string;
  /** Shiki dark-plus theme background (the <pre> bg Amplify's codeToHtml emits) */
  codeBg: string;
  codeFg: string;
  /** 50%-alpha derivatives used by ai-elements/reasoning content box */
  bgDepth2Soft: string;
  borderSoft: string;
  /** z.ai web thought-block body: blockquote text-sm text-black/40 dark:text-white/40
   *  (thoughtblockidea.txt capture — exact colors, NOT the Amplify palette). */
  thoughtText: string;
  /** z.ai web thought-block rail: border-[#0d0d0d]/12 dark:border-[#fff]/12. */
  thoughtRail: string;
}

export const AMPLIFY_DARK: AmplifyTokens = {
  bgDepth1: '#0a0a0a',
  bgDepth2: '#1b1d1e',
  bgDepth3: '#262626',
  textPrimary: '#fafafa',
  textSecondary: '#a3a3a3',
  textTertiary: '#a3a3a3',
  border: '#262626',
  link: '#0d9fff',
  inlineCodeBg: '#262626',
  inlineCodeText: '#fafafa',
  iconError: '#82181a',
  iconSuccess: '#0ba52d',
  codeBg: '#1e1e1e',
  codeFg: '#d4d4d4',
  bgDepth2Soft: 'rgba(27, 29, 30, 0.6)',
  borderSoft: 'rgba(38, 38, 38, 0.5)',
  thoughtText: 'rgba(255, 255, 255, 0.4)',
  thoughtRail: 'rgba(255, 255, 255, 0.12)',
};

export const AMPLIFY_LIGHT: AmplifyTokens = {
  bgDepth1: '#ffffff',
  bgDepth2: '#ffffff',
  bgDepth3: '#f5f5f5',
  textPrimary: '#0a0a0a',
  textSecondary: '#737373',
  textTertiary: '#737373',
  border: '#e5e5e5',
  link: '#0d9fff',
  inlineCodeBg: '#f5f5f5',
  inlineCodeText: '#0a0a0a',
  iconError: '#e7000b',
  iconSuccess: '#0ba52d',
  // NOTE: lib/highlight.ts loads ONLY the dark-plus theme (static import,
  // Metro-safe). Code blocks therefore keep the dark-plus surface in both
  // themes until light-plus is added there — documented follow-up.
  codeBg: '#1e1e1e',
  codeFg: '#d4d4d4',
  bgDepth2Soft: 'rgba(255, 255, 255, 0.6)',
  borderSoft: 'rgba(229, 229, 229, 0.5)',
  thoughtText: 'rgba(0, 0, 0, 0.4)',
  thoughtRail: 'rgba(13, 13, 13, 0.12)',
};

/**
 * HeroUI v3 (@heroui/styles 3.2.6) default-theme tokens — the palette the
 * user's diy-table.css replica sources. oklch → sRGB hex computed with the
 * standard CSSCMS-4 conversion (script verified against the diy file):
 *
 *   eclipse oklch(0.2103 0.0059 285.89)      → #18181b
 *   snow    oklch(0.9911 0 0)                → #fcfcfc
 *   surface-secondary  light oklch(0.9524…)  → #efeff0 / dark oklch(0.257…)  → #232325
 *   surface-tertiary    light oklch(0.9373…) → #eaeaeb / dark oklch(0.2721…) → #262728
 *   muted               light oklch(0.5517…) → #71717a / dark oklch(70.5%…)   → #9f9fa9
 *   default             light oklch(94%…)    → #ebebec / dark oklch(27.4%…)   → #27272a
 *   separator           light oklch(92%…)    → #e4e4e7 / dark oklch(25%…)     → #212124
 *   separator-tertiary  = color-mix(in oklab, surface 81%, surface-fg 19%)
 *                                              → #cdcdce (light) / #3c3c3f (dark)
 *   accent    oklch(0.6204 0.195 253.83)       → #0485f7
 *   backdrop  rgba(0,0,0,.5) light / rgba(0,0,0,.6) dark
 *   radius scale (× --radius 8px): sm 4 · md 6 · lg 8 · xl 12 · 2xl 16 · 3xl 24 · 4xl 32
 */
export interface HeroV3Tokens {
  surface: string;
  surfaceSecondary: string;
  surfaceTertiary: string;
  muted: string;
  default: string;
  separator: string;
  separatorTertiary: string;
  foreground: string;
  accent: string;
  backdrop: string;
}

export const HERO_V3_DARK: HeroV3Tokens = {
  surface: '#18181b',
  surfaceSecondary: '#232325',
  surfaceTertiary: '#262728',
  muted: '#9f9fa9',
  default: '#27272a',
  separator: '#212124',
  separatorTertiary: '#3c3c3f',
  foreground: '#fcfcfc',
  accent: '#0485f7',
  backdrop: 'rgba(0, 0, 0, 0.6)',
};

export const HERO_V3_LIGHT: HeroV3Tokens = {
  surface: '#ffffff',
  surfaceSecondary: '#efeff0',
  surfaceTertiary: '#eaeaeb',
  muted: '#71717a',
  default: '#ebebec',
  separator: '#e4e4e7',
  separatorTertiary: '#cdcdce',
  foreground: '#18181b',
  accent: '#0485f7',
  backdrop: 'rgba(0, 0, 0, 0.5)',
};

export function getHeroV3Tokens(isDark: boolean): HeroV3Tokens {
  return isDark ? HERO_V3_DARK : HERO_V3_LIGHT;
}

export function getAmplifyTokens(isDark: boolean): AmplifyTokens {
  return isDark ? AMPLIFY_DARK : AMPLIFY_LIGHT;
}

/**
 * $font-mono from Markdown.module.scss:
 *   ui-monospace, 'Fira Code', Menlo, Monaco, Consolas, …
 * RN ships the first platform font in that stack that exists: Menlo (iOS),
 * monospace (Android). $code-font-size = 13px.
 */
export const MONO_FONT = Platform.select({ ios: 'Menlo', default: 'monospace' }) as string;
export const CODE_FONT_SIZE = 13;
