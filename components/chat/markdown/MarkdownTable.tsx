/**
 * MarkdownTable — HeroUI `<Table>` DEFAULT look, rebuilt natively for the
 * markdown surface. v2: column alignment is exact because every cell is
 * given an explicit pixel width computed once from the measured card width.
 *
 * PROVENANCE — node_modules/@heroui/theme/dist/components/table.js, slot
 * classes with defaultVariants { layout:auto, shadow:sm, radius:lg,
 * color:default, isCompact:false, hideHeader:false, isStriped:false,
 * fullWidth:true, align:start } (read verbatim from the dist, no guessing):
 *
 *   wrapper: "p-4 z-0 flex flex-col relative justify-between gap-4
 *             shadow-small bg-content1 overflow-auto" + radius lg →
 *             rounded-large = 14px (theme plugin radius scale).
 *   thead:   "[&>tr]:first:rounded-lg after:content-[''] after:table-row
 *             after:h-[5px]" → gray band with 8px ends + a 5px spacer row.
 *   th:      "px-3 h-10 text-start align-middle bg-default-100
 *             whitespace-nowrap text-foreground-500 text-tiny font-semibold
 *             first:rounded-s-lg last:rounded-e-lg" →
 *             40px-tall cells, 12px horizontal padding, 12px/16px semibold
 *             muted text, single line (nowrap).
 *   td:      "py-2 px-3 relative align-middle whitespace-normal text-small
 *             font-normal" (NO color class — inherits the surface's primary
 *             text ink) → 14px/20px normal text, 12/8 padding, wraps,
 *             vertically centered (align-middle).
 *   tr:      "group/tr" only — NO dividers, NO zebra in the default variant.
 *
 * Tailwind values behind the classes: px-3=12, py-2=8, h-10=40, p-4=16,
 * h-[5px]=5, text-tiny=12/16, text-small=14/20 (theme font-size scale).
 * shadow-small ≈ tailwind shadow-sm → iOS shadow(0,1,2,5%)/Android elev 2.
 *
 * Token mapping (HeroUI semantic → Amplify surface tokens, same palette as
 * every other markdown block):
 *   bg-content1        → tokens.bgDepth2 (card surface)
 *   bg-default-100     → tokens.bgDepth3 (header band)
 *   text-foreground-500→ tokens.textSecondary (th ink)
 *   td inherited ink   → tokens.textPrimary
 *
 * COLUMN SIZING — the actual fix for "columns are not alligned": HTML
 * table-auto does not exist in RN, and flex weights collapse to minWidth
 * inside a horizontal ScrollView (unbounded parent → flex has no free space
 * to distribute), which is what shredded v1. v2 measures the card's inner
 * width (onLayout) and computes EXPLICIT pixel widths per column from the
 * caller's char metrics:
 *   natural   = min(longestCell, 48)·charW + 24   (px-3 both sides)
 *   minContent= min(longestWord, 48)·charW + 24   (longest word never breaks)
 *   Σnatural ≤ W  → stretch proportionally to exactly W (table w-full fill)
 *   Σmin ≤ W < Σnatural → water-fill squeeze with minContent floors (HTML
 *                         wraps long cells; columns never under their
 *                         longest word)
 *   Σmin > W  → keep naturals; the card's overflow-auto scrolls horizontally
 * Rows missing cells (ragged GFM input) are padded so the grid stays
 * rectangular. Identical widths on th and every td row ⇒ perfect alignment.
 */
import React, { memo, useCallback, useMemo, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View, useColorScheme } from 'react-native';

import { getAmplifyTokens, type AmplifyTokens } from './amplifyTokens';

export interface MarkdownTableProps {
  /** Longest CELL character count per column (caller-computed). */
  colWeights: number[];
  /** Longest WORD character count per column — the min-content floor. */
  colWordWeights: number[];
  /** Header row cells (caller-rendered Texts with textAlign applied). */
  headerCells: React.ReactNode[];
  /** Body rows, each an array of caller-rendered Texts. */
  rows: React.ReactNode[][];
}

/** px-3 → 12 + 12 */
const CELL_PAD_X = 24;
/** Average advance width of the 14px body face (SF/Roboto) in px/char. */
const CHAR_W = 7.4;
/** Cells longer than this stop widening their column and wrap instead —
 *  the same behavior as HTML auto layout under pressure. */
const MAX_CONTRIB_CHARS = 48;
/** Absolute floor so a 1-char column can never collapse below its padding. */
const MIN_COL_W = 64;

function measureColumns(
  colWeights: number[],
  colWordWeights: number[],
  availW: number,
): { widths: number[]; overflow: boolean } {
  const n = Math.max(colWeights.length, 1);
  const natural: number[] = new Array(n);
  const minContent: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const cell = Math.min(colWeights[i] ?? 0, MAX_CONTRIB_CHARS);
    const word = Math.min(colWordWeights[i] ?? 0, MAX_CONTRIB_CHARS);
    const nat = Math.max(cell * CHAR_W + CELL_PAD_X, MIN_COL_W);
    const min = Math.max(word * CHAR_W + CELL_PAD_X, MIN_COL_W);
    natural[i] = Math.max(nat, min);
    minContent[i] = Math.min(min, nat);
  }

  let totalNatural = 0;
  let totalMin = 0;
  for (let i = 0; i < n; i++) {
    totalNatural += natural[i];
    totalMin += minContent[i];
  }

  // Pre-measure (availW=0) or genuinely overflowing table → keep naturals;
  // the horizontal ScrollView carries the overflow (HeroUI wrapper
  // overflow-auto), and every column keeps at least its min-content.
  if (availW <= 0 || totalMin > availW) {
    return { widths: natural, overflow: true };
  }

  // Fits with room to spare → stretch proportionally to exactly fill the
  // card (HeroUI table slot: min-w-full w-full, fullWidth default).
  if (totalNatural <= availW) {
    return { widths: natural.map((w) => (w / totalNatural) * availW), overflow: false };
  }

  // Squeeze: water-fill down to availW with minContent floors — long cells
  // wrap (td whitespace-normal), words never break mid-glyph.
  const widths = natural.slice();
  let remaining = availW;
  let pool: number[] = [];
  for (let i = 0; i < n; i++) pool.push(i);
  for (let iter = 0; iter <= n && pool.length > 0; iter++) {
    let poolNatural = 0;
    for (const i of pool) poolNatural += natural[i];
    if (poolNatural <= 0) break;
    let clampedAny = false;
    const nextPool: number[] = [];
    for (const i of pool) {
      const share = (natural[i] / poolNatural) * remaining;
      if (share <= minContent[i]) {
        widths[i] = minContent[i];
        remaining -= minContent[i];
        clampedAny = true;
      } else {
        widths[i] = share;
        nextPool.push(i);
      }
    }
    pool = nextPool;
    if (!clampedAny) break;
  }
  return { widths, overflow: false };
}

function makeStyles(tokens: AmplifyTokens) {
  return StyleSheet.create({
    // HeroUI wrapper: p-4 + bg-content1 + rounded-large(14) + shadow-small
    card: {
      backgroundColor: tokens.bgDepth2,
      borderRadius: 14,
      padding: 16, // p-4 — the exact HeroUI wrapper padding
      ...Platform.select({
        ios: {
          shadowColor: '#000000',
          shadowOpacity: 0.05,
          shadowRadius: 2,
          shadowOffset: { width: 0, height: 1 },
        },
        android: { elevation: 2 },
        default: {},
      }),
    },
    // Clip the header band's rounded ends inside the horizontal scroller.
    tableZone: {
      overflow: 'hidden',
      borderRadius: 8, // thead [&>tr]:first:rounded-lg
    },
    // th: bg-default-100 band — first:rounded-s-lg / last:rounded-e-lg ends
    headerRow: {
      flexDirection: 'row',
      backgroundColor: tokens.bgDepth3,
      borderRadius: 8,
      overflow: 'hidden',
    },
    // thead after:table-row h-[5px]
    headerGap: {
      height: 5,
    },
    th: {
      // h-10 (40px) with align-middle; px-3 handled per-cell width budget
      height: 40,
      justifyContent: 'center',
      paddingHorizontal: 12,
    },
    td: {
      // py-2 px-3 + align-middle
      paddingVertical: 8,
      paddingHorizontal: 12,
      justifyContent: 'center',
    },
    tr: {
      flexDirection: 'row',
    },
  });
}

function MarkdownTableImpl({ colWeights, colWordWeights, headerCells, rows }: MarkdownTableProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);
  const s = useMemo(() => makeStyles(tokens), [tokens]);

  // p-4 on both sides of the measured card → the width the columns share.
  const [innerW, setInnerW] = useState(0);
  const onCardLayout = useCallback((e: { nativeEvent: { layout: { width: number } } }) => {
    const inner = Math.max(0, e.nativeEvent.layout.width - 32);
    setInnerW((prev) => (Math.abs(prev - inner) > 0.5 ? inner : prev));
  }, []);

  const count = headerCells.length;

  // Column metrics over the FULL grid (header + every body row), padded to
  // the header's column count so ragged rows cannot skew the weights.
  // (Hooks BEFORE any early return — rules-of-hooks.)
  const cellWeights = useMemo(() => {
    const w = colWeights.slice(0, count);
    while (w.length < count) w.push(0);
    return w;
  }, [colWeights, count]);
  const wordWeights = useMemo(() => {
    const w = colWordWeights.slice(0, count);
    while (w.length < count) w.push(0);
    return w;
  }, [colWordWeights, count]);

  const { widths, overflow } = useMemo(
    () => measureColumns(cellWeights, wordWeights, innerW),
    [cellWeights, wordWeights, innerW],
  );

  const totalW = widths.reduce((a, b) => a + b, 0);

  if (count === 0) return null;

  return (
    <View style={s.card} onLayout={onCardLayout}>
      {innerW > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled
          contentContainerStyle={overflow ? { width: Math.max(totalW, innerW) } : { width: innerW }}
        >
          <View style={s.tableZone}>
            {/* thead — bg-default-100 band, 8px rounded ends, nowrap th */}
            <View style={s.headerRow}>
              {headerCells.map((node, i) => (
                <View key={`h-${i}`} style={[s.th, { width: widths[i] }]}>
                  {node}
                </View>
              ))}
            </View>
            <View style={s.headerGap} />
            {rows.map((row, ri) => (
              <View key={`r-${ri}`} style={s.tr}>
                {Array.from({ length: count }, (_, ci) => (
                  <View key={`r-${ri}-${ci}`} style={[s.td, { width: widths[ci] }]}>
                    {row[ci] ?? null}
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

/**
 * Memo contract: cells/weights arrays must be referentially stable between
 * renders (MarkdownRenderer rebuilds them per parse — the surrounding
 * MarkdownRenderer memo on (content, streaming, variant) shields completed
 * rows, so this local memo is a belt-and-braces guard).
 */
export const MarkdownTable = memo(MarkdownTableImpl);
MarkdownTable.displayName = 'MarkdownTable';
