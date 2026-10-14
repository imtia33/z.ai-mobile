/**
 * BrandLogo — the Zynx brand mark.
 *
 * Task 5-b: this component previously ported Amplify's sidebar logo block
 * verbatim (amplify.jsx SVG glyph path on the #131415 / #EAEAEA tiles with
 * the #FF6149 "hover" glyph) — i.e. it rendered the AMPLIFY logo. That was
 * replaced with a DIY accent tile + "Z" <Text> glyph.
 *
 * Task 10 (user: "in the sidebar use the actual z ai icon that is used as
 * app icon"): the DIY tile is REPLACED by the real app icon asset
 * (`assets/images/icon.png` — the same file app.json registers as the app's
 * icon), so the sidebar brand row shows the identical mark the launcher
 * does. The icon PNG carries its own dark rounded-square background, so no
 * tile frame / accent fill is layered under it anymore; a small borderRadius
 * only keeps the clip crisp across sizes.
 *
 *   - an optional wordmark: "Zynx" + optional subtitle line (unchanged).
 *
 * Sizes: `sizeVariant` sm(28) / md(40) / lg(56). md matches the history
 * drawer's brand row (the login tile is the lg-class 64 box built inline
 * there). Consumers are free to pass `children` to replace the wordmark.
 */
import { Image, View, Text, useColorScheme } from 'react-native';
import type { ReactNode } from 'react';
import { theme, resolveScheme, type SchemeName } from '@/constants/tokens';

/** Tile sizes — md (40) is the sidebar/brand-row reference size. */
const SIZE_VARIANTS = { sm: 28, md: 40, lg: 56 } as const;
type SizeVariant = keyof typeof SIZE_VARIANTS;

export type BrandLogoProps = {
  /** Tile size variant — md (40) fits the history drawer's brand row. */
  sizeVariant?: SizeVariant;
  /** Render the wordmark next to the tile (default true). */
  showWordmark?: boolean;
  /** Optional second line under "Zynx" (rendered only when provided). */
  subtitle?: string;
  /** Force a scheme (defaults to the device scheme, resolved dark-first). */
  scheme?: SchemeName;
  /** Replace the wordmark block entirely. */
  children?: ReactNode;
};

export function BrandLogo({
  sizeVariant = 'md',
  showWordmark = true,
  subtitle,
  scheme: schemeProp,
  children,
}: BrandLogoProps) {
  const deviceScheme = resolveScheme(useColorScheme());
  const scheme = schemeProp ?? deviceScheme;
  const c = theme(scheme);

  const size = SIZE_VARIANTS[sizeVariant];

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {/* The ACTUAL app icon (app.json "icon") — the launcher mark itself,
          exactly as the user directed. The PNG has its own dark
          rounded-square background; borderRadius only keeps the clip crisp
          at the small sidebar sizes. */}
      <Image
        source={require('@/assets/images/icon.png')}
        alt="Zynx"
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.22) }}
      />

      {showWordmark &&
        (children ?? (
          <View style={{ flex: 1 }}>
            <Text
              numberOfLines={1}
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: '600',
                color: c.foreground,
              }}
            >
              Zynx
            </Text>
            {subtitle ? (
              <Text
                numberOfLines={1}
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  color: c.mutedForeground,
                }}
              >
                {subtitle}
              </Text>
            ) : null}
          </View>
        ))}
    </View>
  );
}

export default BrandLogo;
