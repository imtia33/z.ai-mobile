/**
 * BrandLogo — the Z.ai brand mark (vector-free, asset-free, network-free).
 *
 * Task 5-b: this component previously ported Amplify's sidebar logo block
 * verbatim (amplify.jsx SVG glyph path on the #131415 / #EAEAEA tiles with
 * the #FF6149 "hover" glyph) — i.e. it rendered the AMPLIFY logo. That is
 * wrong for this app: the product is Z.ai, the accent is #0d9fff (--primary
 * in global.css / tokens) and the wordmark is "Z.ai".
 *
 * New design (matches the brand block already shipped on the login screen):
 *   - a rounded square tile filled with the z.ai brand accent (#0D9FFF,
 *     = theme(scheme).primary in BOTH schemes, so the mark is identical on
 *     dark #0a0a0c and light backgrounds);
 *   - a bold white "Z" glyph rendered as plain <Text> (RULES.md: every
 *     string inside <Text>; no SVG path, no image asset, no fetch);
 *   - an optional wordmark: "Z.ai" + optional subtitle line.
 *
 * Radius: the tile uses the `rounded-lg` tailwind utility (uniwind) so the
 * corner radius comes from the HeroUI radius scale (--radius-lg =
 * calc(var(--radius) * 1), --radius: 0.5rem) instead of a hardcoded pixel
 * value — HeroUI owns the rounding system, per the global.css directive.
 *
 * Sizes: `sizeVariant` sm(28) / md(40) / lg(56). md matches the history
 * drawer's brand row (the login tile is the lg-class 64 box built inline
 * there). Consumers are free to pass `children` to replace the wordmark.
 */
import { View, Text, useColorScheme } from 'react-native';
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
  /** Optional second line under "Z.ai" (rendered only when provided). */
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
  // Bold "Z" fills ~55% of the tile (login screen brand tile: 30/64 ≈ 47%
  // visually — 0.55 reads slightly better at the smaller sidebar size).
  const glyphSize = Math.round(size * 0.55);

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {/* Tile — z.ai accent (#0D9FFF via --primary in both schemes) + white
          "Z". Radius comes from the HeroUI scale via the rounded-lg utility
          (uniwind), NOT a hardcoded borderRadius. */}
      <View
        className="rounded-lg"
        style={{
          width: size,
          height: size,
          backgroundColor: c.primary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: glyphSize, fontWeight: '700', color: c.accentForeground }}>Z</Text>
      </View>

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
              Z.ai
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
