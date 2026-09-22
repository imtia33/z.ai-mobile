/**
 * MarkdownTable — HeroUI v3 `<Table>` DEFAULT look, rebuilt natively 1:1
 * from the USER-PROVIDED replica (repo root `table.tsx` + `diy-table.css`,
 * a scoped port of @heroui/styles 3.2.6 table.css). Zero improvisation:
 * every value below is the literal CSS value from that file.
 *
 * LAYOUT MAP (diy-table.css → RN):
 *   .table-root--primary   bg surface-secondary, padding-inline/bottom 4px
 *                          (NO top padding), radius min(32px, r*2.5)=20,
 *                          overflow clip → gray frame around a white card.
 *   .table__scroll-container  overflow-x auto (horizontal ScrollView).
 *   .table__content        font 14/20 (text-sm), min-w-[600px] (user's JSX).
 *   .table__header         bg surface-secondary (gray band, blends with the
 *                          root frame); the 1px border-bottom was removed
 *                          (user directive — the body card edge separates).
 *   .table__column (th)    padding 10px 16px (py-2.5 px-4), text 12/16,
 *                          weight 500, color muted, nowrap; ::after = 1px×16
 *                          vertical separator on the right edge, radius 4,
 *                          last column none.
 *   .table__body cells     bg surface (the white card), corner cells radius
 *                          min(32px, r*2)=16 (first/last row × first/last
 *                          cell rounds the card).
 *   .table__row            border-bottom 1px separator@50% — UNDER the cell
 *                          border; the cell border paints on top in CSS, so
 *                          the native port carries ONLY the cell border.
 *   .table__cell (td)      padding 12px 16px (py-3 px-4), text 14/20, color
 *                          foreground, border-bottom 1px separator-tertiary
 *                          @50% (last row none), vertical-align middle.
 *
 * COLUMN SIZING — same engine as v2 (HTML table-auto has no RN equivalent
 * and flex weights collapse inside a horizontal ScrollView): each column's
 * natural width = min(longestCell,48)·charW + padding, floor = longest word.
 *   Σnatural ≤ W   → stretch proportionally to exactly W (w-full fill)
 *   Σmin ≤ W < Σnatural → water-fill squeeze with min-content floors
 *   Σmin > W       → keep naturals; the scroll container carries the rest
 * The user's example mounts the card with `min-w-[600px]`, so the measuring
 * width W = max(innerWidth, 600) — narrow chat viewports scroll horizontally
 * exactly like the HeroUI scroll container does.
 */
import React, { memo, useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View, useColorScheme } from 'react-native';

import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';

export interface MarkdownTableProps {
  /** Longest CELL character count per column (caller-computed). */
  colWeights: number[];
  /** Longest word character count per column — the min-content floor.
   *  Codespan characters arrive pre-weighted ×1.2 (mono advance > the
   *  proportional CHAR_W estimate) so long code tokens never overflow. */
  colWordWeights: number[];
  /** Header row cells (caller-rendered Texts with textAlign applied). */
  headerCells: React.ReactNode[];
  /** Body rows, each an array of caller-rendered Texts. */
  rows: React.ReactNode[][];
}

/** px-4 → 16 + 16 (both th and td carry px-4 in v3). */
const CELL_PAD_X = 32;
/** Average advance width of the 14px body face (SF/Roboto) in px/char. */
const CHAR_W = 7.4;
/** Cells longer than this stop widening their column and wrap instead —
 *  the same behavior as HTML auto layout under pressure. */
const MAX_CONTRIB_CHARS = 48;
/** Absolute floor so a 1-char column can never collapse below its padding. */
const MIN_COL_W = 64;
/** The user's example JSX mounts the table with `min-w-[600px]`. */
const TABLE_MIN_W = 600;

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
  // the scroll container carries the overflow (HeroUI overflow-x: auto).
  if (availW <= 0 || totalMin > availW) {
    return { widths: natural, overflow: true };
  }

  // Fits with room to spare → stretch proportionally to exactly fill the
  // card (table w-full + min-w-[600px]).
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

function makeStyles(c: ColorPalette) {
  return StyleSheet.create({
    // .table-root--primary: gray frame, 4px inline/bottom padding, r20, clip
    root: {
      backgroundColor: c.surfaceSecondary,
      paddingHorizontal: 4,
      paddingBottom: 4,
      borderRadius: 20,
      overflow: 'hidden',
      marginBottom: 16,
    },
    // .table__header: gray band (blends with the frame). User directive: the
    // header row's border-bottom is REMOVED — the white body card starting
    // under the gray band already separates header from body.
    headerRow: {
      flexDirection: 'row',
      backgroundColor: c.surfaceSecondary,
    },
    // .table__column: py-2.5 px-4, text-xs 12/16 medium muted, nowrap
    th: {
      paddingVertical: 10,
      paddingHorizontal: 16,
      justifyContent: 'center',
    },
    // th::after — 1px×16 vertical separator, right edge, vertically centered
    thSep: {
      position: 'absolute',
      right: 0,
      top: '50%',
      marginTop: -8,
      width: 1,
      height: 16,
      borderRadius: 4,
      backgroundColor: c.separator,
    },
    // .table__cell: py-3 px-4, bg surface, separator-tertiary@50% rule
    td: {
      backgroundColor: c.surface,
      paddingVertical: 12,
      paddingHorizontal: 16,
      justifyContent: 'center',
      borderBottomWidth: 1,
      borderBottomColor: `${c.separatorTertiary}80`, // separator-tertiary @50% ink
    },
    tr: {
      flexDirection: 'row',
    },
  });
}

function MarkdownTableImpl({ colWeights, colWordWeights, headerCells, rows }: MarkdownTableProps) {
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const c = theme(scheme);
  const s = useMemo(() => makeStyles(c), [c]);

  // The gray frame is 4px each side → the root width the scroll area gets.
  const [rootW, setRootW] = useState(0);
  const onRootLayout = useCallback((e: { nativeEvent: { layout: { width: number } } }) => {
    const w = Math.max(0, e.nativeEvent.layout.width);
    setRootW((prev) => (Math.abs(prev - w) > 0.5 ? w : prev));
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

  // min-w-[600px]: columns distribute across at least 600px — narrower
  // viewports scroll horizontally inside the HeroUI scroll container.
  const innerW = Math.max(0, rootW - 8);
  const availW = Math.max(innerW, TABLE_MIN_W);
  const { widths, overflow } = useMemo(
    () => measureColumns(cellWeights, wordWeights, availW),
    [cellWeights, wordWeights, availW],
  );

  const totalW = widths.reduce((a, b) => a + b, 0);
  const lastRow = rows.length - 1;

  if (count === 0) return null;

  return (
    <View style={s.root} onLayout={onRootLayout}>
      {rootW > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          nestedScrollEnabled
          contentContainerStyle={{ width: overflow ? Math.max(totalW, availW) : availW }}
        >
          <View>
            {/* thead — gray band, nowrap th, 1px×16 column separators */}
            <View style={s.headerRow}>
              {headerCells.map((node, i) => (
                <View key={`h-${i}`} style={[s.th, { width: widths[i] }]}>
                  {node}
                  {i < count - 1 && <View style={s.thSep} />}
                </View>
              ))}
            </View>
            {rows.map((row, ri) => (
              <View key={`r-${ri}`} style={s.tr}>
                {Array.from({ length: count }, (_, ci) => {
                  const isFirstRow = ri === 0;
                  const isLastRow = ri === lastRow;
                  return (
                    <View
                      key={`r-${ri}-${ci}`}
                      style={[
                        s.td,
                        { width: widths[ci] },
                        isLastRow && { borderBottomWidth: 0 },
                        // .table__body corner cells round the white card (r16)
                        isFirstRow && ci === 0 && { borderTopLeftRadius: 16 },
                        isFirstRow && ci === count - 1 && { borderTopRightRadius: 16 },
                        isLastRow && ci === 0 && { borderBottomLeftRadius: 16 },
                        isLastRow && ci === count - 1 && { borderBottomRightRadius: 16 },
                      ]}
                    >
                      {row[ci] ?? null}
                    </View>
                  );
                })}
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
