/**
 * BrandLogo — mobile port of Amplify's sidebar logo block:
 *   - Amplify/app/components/sidebar/amplify.jsx (the mark component)
 *   - Amplify/app/components/sidebar/ProjectSidebar.tsx:706-712 (tile +
 *     two-line wordmark: name / "AI agent platform")
 *
 * Structure and colors are ported faithfully; only the name changes to the
 * product's ("Zai" per the round-6 port of the sidebar block). The glyph is
 * Amplify's exact SVG mark (viewBox 0 0 1080 1080) on the exact tile colors:
 * dark tile #131415 + white glyph; the Amplify hover variant ("Hover" mask
 * state) becomes the light portal tile #EAEAEA + glyph rgb(255, 97, 73).
 * The web variant animates a radial-gradient mask via framer-motion — not
 * portable to RN — so the variant is a static prop here.
 *
 * Colors come from tokens.brand (never hardcoded elsewhere).
 */
import { View, Text, useColorScheme } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { ReactNode } from 'react';
import { brand, radius, theme, resolveScheme, type SchemeName } from '@/constants/tokens';

/** Amplify's exact glyph path (amplify.jsx, viewBox 0 0 1080 1080). */
const GLYPH_PATH =
  'M883.298 822H643.396V468.006L500.374 581.424L197 820.746V549.975L332.349 443.244H646.476L882.619 257L883.298 449.095L883.298 822Z';

/** Tile sizes for the sidebar size-10 (40) reference and its scaled uses. */
const SIZE_VARIANTS = { sm: 28, md: 40, lg: 56 } as const;
type SizeVariant = keyof typeof SIZE_VARIANTS;

export type BrandLogoProps = {
  /** Tile size variant — md matches Amplify's sidebar `size-10`. */
  sizeVariant?: SizeVariant;
  /** Amplify's two mask states: 'default' (dark tile) | 'hover' (light portal). */
  variant?: 'default' | 'hover';
  /** Render the two-line wordmark next to the mark (default true). */
  showWordmark?: boolean;
  /** Override the subtitle line (default: brand.tagline). */
  subtitle?: string;
  /** Force a scheme (defaults to the device scheme, resolved dark-first). */
  scheme?: SchemeName;
  /** Replace the wordmark block entirely. */
  children?: ReactNode;
};

export function BrandLogo({
  sizeVariant = 'md',
  variant = 'default',
  showWordmark = true,
  subtitle,
  scheme: schemeProp,
  children,
}: BrandLogoProps) {
  const deviceScheme = resolveScheme(useColorScheme());
  const scheme = schemeProp ?? deviceScheme;
  const c = theme(scheme);

  const size = SIZE_VARIANTS[sizeVariant];
  // amplify.jsx: rounded-[23%] tile, glyph at 84% of the tile.
  const tileRadius = Math.round(size * 0.23);
  const glyphSize = Math.round(size * 0.84);

  const tileBackground = variant === 'hover' ? brand.markBackgroundHover : brand.markBackground;
  const glyphFill = variant === 'hover' ? brand.markGlyphHover : brand.markGlyph;

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {/* amplify.jsx: p-[2%] container → rounded-[23%] bg tile → 84% glyph */}
      <View style={{ padding: size * 0.02 }}>
        <View
          style={{
            width: size,
            height: size,
            borderRadius: tileRadius,
            backgroundColor: tileBackground,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <Svg width={glyphSize} height={glyphSize} viewBox="0 0 1080 1080" fill="none">
            <Path d={GLYPH_PATH} fill={glyphFill} />
          </Svg>
        </View>
      </View>

      {showWordmark &&
        (children ?? (
          /* ProjectSidebar.tsx:709-712 — text-sm font-medium name over text-xs tagline */
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: '500',
                color: c.foreground,
              }}
            >
              {brand.name}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: c.mutedForeground,
              }}
            >
              {subtitle ?? brand.tagline}
            </Text>
          </View>
        ))}
    </View>
  );
}

export default BrandLogo;
