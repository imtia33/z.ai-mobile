/**
 * MarkdownTable — HeroUI `<Table>` default look, rebuilt natively for the
 * markdown surface.
 *
 * Provenance (node_modules/@heroui/theme/dist — table tv() slots, defaults
 * radius=lg · shadow=sm · fullWidth · no stripes · align=start):
 *   wrapper  "p-4 z-0 flex flex-col gap-4 shadow-small bg-content1 overflow-auto"
 *            + radius lg (14px)          → card: bgDepth2, r=14, p-3*
 *   thead    "[&>tr]:first:rounded-lg after:h-[5px]" → header band r=8 + 5px gap
 *   th       "px-3 h-10 bg-default-100 text-foreground-500 text-tiny font-semibold
 *             first:rounded-s-lg last:rounded-e-lg whitespace-nowrap"
 *                                     → header cells: 12px semibold muted,
 *                                       bgDepth3 band, px-12/py-11, 1-line
 *   td       "py-2 px-3 text-small font-normal whitespace-normal"
 *                                     → body cells: 14px, px-12/py-8, wraps
 *   No default zebra/dividers (isStriped=false) — rows float on the card.
 *
 * Token mapping (HeroUI semantic → Amplify surface tokens, same palette as
 * every other markdown block):
 *   bg-content1      → tokens.bgDepth2      (card surface)
 *   bg-default-100   → tokens.bgDepth3      (header band)
 *   text-foreground-500 → tokens.textSecondary (th)
 *   text-foreground  → tokens.textPrimary   (td)
 *   shadow-small     → iOS shadow / Android elevation 1 (+ hairline border —
 *                      the card must read against bgDepth1 in LIGHT theme
 *                      where content1 and background are both white)
 *
 * *p-4→12 adaptation: HeroUI's 16px wrapper padding is desktop-tuned; on a
 * phone the table already sits inside the 16px message rail, so 12px keeps
 * the same inset hierarchy without eating half the column budget.
 *
 * Column sizing: HTML `<table>` auto-layout doesn't exist in RN, so columns
 * take flex weights from the caller (max character length per column,
 * clamped) — a zero-measurement approximation of auto layout. Each column
 * keeps minWidth 88 and the whole card scrolls horizontally when the sum
 * overflows (HeroUI wrapper is overflow-auto).
 */
import React, { memo } from 'react';
import { Platform, ScrollView, StyleSheet, View, useColorScheme } from 'react-native';

import { getAmplifyTokens, type AmplifyTokens } from './amplifyTokens';

export interface MarkdownTableProps {
  /** Per-column flex weight — max cell character length (caller-computed). */
  colWeights: number[];
  /** Header row cells (caller-rendered Texts with textAlign applied). */
  headerCells: React.ReactNode[];
  /** Body rows, each an array of caller-rendered Texts. */
  rows: React.ReactNode[][];
}

function makeStyles(tokens: AmplifyTokens) {
  return StyleSheet.create({
    // HeroUI wrapper: bg-content1 + rounded-large + shadow-small (p-3*)
    card: {
      backgroundColor: tokens.bgDepth2,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: tokens.border,
      overflow: 'hidden',
      padding: 12,
      ...Platform.select({
        ios: {
          shadowColor: '#000000',
          shadowOpacity: 0.06,
          shadowRadius: 5,
          shadowOffset: { width: 0, height: 2 },
        },
        android: { elevation: 1 },
        default: {},
      }),
    },
    // HeroUI thead: [&>tr]:first:rounded-lg — gray band with 8px corners
    headerRow: {
      flexDirection: 'row',
      backgroundColor: tokens.bgDepth3,
      borderRadius: 8,
      overflow: 'hidden',
    },
    // thead after:table-row h-[5px] — the 5px gap between header and body
    headerGap: {
      height: 5,
    },
    cell: {
      paddingHorizontal: 12,
      justifyContent: 'center',
    },
    headerCell: {
      paddingVertical: 11, // th h-10 (40px) with 12px text
    },
    bodyCell: {
      paddingVertical: 8, // td py-2
    },
    bodyRow: {
      flexDirection: 'row',
    },
  });
}

function MarkdownTableImpl({ colWeights, headerCells, rows }: MarkdownTableProps) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);
  const s = makeStyles(tokens);

  if (headerCells.length === 0) return null;

  const count = Math.max(headerCells.length, ...rows.map((r) => r.length));
  const weight = (i: number) => Math.max(6, Math.min(42, colWeights[i] ?? 12));

  return (
    <View style={s.card}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ minWidth: '100%' }}>
          <View style={s.headerRow}>
            {headerCells.map((node, i) => (
              <View
                key={`h-${i}`}
                style={[
                  s.cell,
                  s.headerCell,
                  i === 0 && { paddingLeft: 14 }, // first:rounded-s-lg inset feel
                  i === count - 1 && { paddingRight: 14 },
                  { flex: weight(i), minWidth: 88 },
                ]}
              >
                {node}
              </View>
            ))}
          </View>
          <View style={s.headerGap} />
          {rows.map((row, ri) => (
            <View key={`r-${ri}`} style={s.bodyRow}>
              {row.map((node, ci) => (
                <View
                  key={`r-${ri}-${ci}`}
                  style={[
                    s.cell,
                    s.bodyCell,
                    ci === 0 && { paddingLeft: 14 },
                    ci === count - 1 && { paddingRight: 14 },
                    { flex: weight(ci), minWidth: 88 },
                  ]}
                >
                  {node}
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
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
