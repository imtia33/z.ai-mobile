/**
 * CsvView — the workspace viewer's parsed CSV table (A11 finding 5; Windows
 * Task 4-a port).
 *
 * Windows reference: src/components/workbench/screens/viewer-screen.tsx
 *   · parseCsv (:615-668) — hand-rolled parser: quoted fields, `""` escapes,
 *     newlines inside quotes, CRLF/CR/LF terminators. Ported with VERBATIM
 *     field semantics, extended with two mobile render guards (maxRows /
 *     maxChars — see parseCsv below).
 *   · CsvTable (:583-610) — header row + grid, mono font, scheme-aware
 *     colors (csvStyles :801-835). Ported as RN Views (no <table> in RN):
 *     header row on surfaceSecondary, per-cell borderRight/borderBottom
 *     hairlines, nowrap cells, whole-table horizontal + vertical pan.
 *
 * Mobile additions (no Windows counterpart — phone realities):
 *   · row cap (CSV_MAX_ROWS) with an EXACT "+N more rows" footer;
 *   · parse cap (CSV_MAX_CHARS) for huge files — the tail is still counted
 *     by the same scan (no field building), so the footer count stays exact
 *     and a row cut mid-field is never shown as complete;
 *   · cell cap (CSV_MAX_CELLS) per row with a trailing "+N more columns"
 *     cell for pathological wide exports;
 *   · cell text cap (CSV_CELL_TEXT_MAX) with ellipsis.
 *
 * Colors: the sanctioned theme() palette via resolveScheme(useColorScheme())
 * — the same scheme-aware factory every workbench surface uses
 * (WorkspaceStates.tsx / PreviewPane.tsx). The explorer-theme.ts palette is
 * tree/sidebar-specific (VS Code Dark/Light Modern sidebar hex) and would
 * clash with the viewer's HeroUI-derived chrome; Windows styles its CsvTable
 * through the app theme palette too (csvStyles(c)).
 */

import React, { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { EmptyState } from './WorkspaceStates';
import { resolveScheme, theme, type ColorPalette } from '@/constants/tokens';

/** Render guard: rows kept in the grid (header row included). */
const CSV_MAX_ROWS = 200;
/** Render guard: characters parsed into fields; the remainder is only counted. */
const CSV_MAX_CHARS = 512 * 1024;
/** Render guard: cells rendered per row — extras collapse into "+N more columns". */
const CSV_MAX_CELLS = 64;
/** Render guard: characters shown per cell — ellipsized beyond. */
const CSV_CELL_TEXT_MAX = 500;

export interface CsvParseResult {
  /** Parsed rows (≤ maxRows; row 0 is the header). */
  rows: string[][];
  /** Rows that exist in the file but were not rendered — exact count. */
  moreRows: number;
  /** True when parsing stopped at the maxChars guard (huge file). */
  charCapped: boolean;
}

/**
 * Bounded CSV parser — Windows parseCsv semantics (quoted fields, `""`
 * escapes, newlines inside quotes, CRLF normalized to one terminator),
 * single-pass and render-guarded:
 *
 *   · maxRows: once the grid is full the SAME scan switches to count-only
 *     mode and walks to EOF, so `moreRows` is exact even for giant files
 *     (quote state carries over mid-field — no second pass, no re-parse).
 *   · maxChars: phase-1 field building stops at the cap; the in-progress
 *     row is dropped (a row cut mid-field must never display as complete)
 *     and its terminator is still counted, keeping the footer exact.
 *
 * For inputs under both caps the output is byte-for-byte the Windows grid
 * (including the trailing-row rule: a final line is a row only when it has
 * content — `field.length > 0 || row.length > 0`).
 */
export function parseCsv(
  text: string,
  maxRows: number = CSV_MAX_ROWS,
  maxChars: number = CSV_MAX_CHARS,
): CsvParseResult {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  let counting = false; // maxRows/maxChars hit — count the rest, build nothing
  let moreRows = 0;
  let charCapped = false;
  let sawContent = false; // counting mode: non-terminator chars since the last row end

  while (i < text.length) {
    if (!counting && i >= maxChars) {
      // Huge-file guard: stop building rows. The in-progress row is dropped
      // (it may be cut mid-field); its terminator is counted below.
      counting = true;
      charCapped = true;
      row = [];
      field = '';
      // inQuotes carries over — the same scan keeps the quote state.
    }
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          if (!counting) field += '"'; // "" escape → literal "
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        if (!counting) field += ch; // quoted chars are field content (incl. \n/,)
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      if (counting) sawContent = true;
      else {
        row.push(field);
        field = '';
      }
      i += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1; // CRLF = one terminator
      if (!counting) {
        row.push(field);
        field = '';
        if (rows.length < maxRows) {
          rows.push(row);
          row = [];
        } else {
          // Row maxRows+1 just ended — count-only from here on.
          counting = true;
          moreRows = 1;
          row = [];
        }
      } else {
        moreRows += 1;
        sawContent = false;
      }
      continue;
    }
    if (counting) sawContent = true;
    else field += ch;
    i += 1;
  }
  // EOF — final unterminated row (only when it has content — Windows parity).
  if (!counting && (field.length > 0 || row.length > 0)) {
    if (rows.length < maxRows) {
      row.push(field);
      rows.push(row);
    } else {
      moreRows = 1; // final unterminated row beyond the row cap
    }
  }
  if (counting && sawContent) moreRows += 1; // trailing row without a terminator
  return { rows, moreRows, charCapped };
}

interface CsvViewProps {
  /** Parsed grid (row 0 = header) — computed by the parent so re-renders stay cheap. */
  grid: string[][];
  /** Exact count of file rows beyond `grid` (row/char caps). */
  moreRows: number;
  /** True when the parse hit the maxChars guard (huge file). */
  charCapped: boolean;
}

/** The parsed CSV table — header row + body rows, horizontally pannable. */
export function CsvView({ grid, moreRows, charCapped }: CsvViewProps) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const styles = useMemo(() => createStyles(c), [c]);

  if (grid.length === 0) {
    return <EmptyState icon="table-outline" title="This CSV file is empty." />;
  }

  return (
    // Same pan nesting as the code view: horizontal outer + vertical inner,
    // so the whole table (rows share column offsets) pans as one block.
    <ScrollView horizontal style={styles.scroll} contentContainerStyle={styles.tableWrap}>
      <ScrollView style={styles.tableScroll} contentContainerStyle={styles.tableBody}>
        {grid.map((row, ri) => {
          const header = ri === 0;
          const cells = row.length > CSV_MAX_CELLS ? row.slice(0, CSV_MAX_CELLS) : row;
          return (
            <View key={ri} style={header ? styles.headerRow : styles.row}>
              {cells.map((cell, ci) => (
                <View key={ci} style={header ? styles.headerCell : styles.bodyCell}>
                  <Text numberOfLines={1} style={header ? styles.headerText : styles.bodyText}>
                    {cell.length > CSV_CELL_TEXT_MAX
                      ? `${cell.slice(0, CSV_CELL_TEXT_MAX)}…`
                      : cell}
                  </Text>
                </View>
              ))}
              {row.length > CSV_MAX_CELLS ? (
                <View style={styles.moreCell}>
                  <Text numberOfLines={1} style={styles.moreText}>
                    +{row.length - CSV_MAX_CELLS} more columns
                  </Text>
                </View>
              ) : null}
            </View>
          );
        })}
        {moreRows > 0 || charCapped ? (
          <View style={styles.footer}>
            {moreRows > 0 ? (
              <Text style={styles.footerText}>+{moreRows} more rows not shown</Text>
            ) : null}
            {charCapped ? (
              <Text style={styles.footerText}>
                Large file — parsed the first {Math.round(CSV_MAX_CHARS / 1024)} KB.
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
    </ScrollView>
  );
}

/** Scheme-aware styles — factory over the sanctioned token palette
 *  (Windows csvStyles mapped 1:1 to RN: surfaceSecondary header wash,
 *  border hairlines per cell, mono 13 = the viewer's codeText size). */
const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    scroll: { flex: 1 },
    tableWrap: { minWidth: '100%' },
    tableScroll: { flex: 1, paddingVertical: 10 },
    tableBody: { paddingHorizontal: 12 },
    row: { flexDirection: 'row' },
    headerRow: { flexDirection: 'row', backgroundColor: c.surfaceSecondary },
    headerCell: {
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderBottomWidth: 1,
      borderRightWidth: 1,
      borderColor: c.border,
    },
    bodyCell: {
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderBottomWidth: 1,
      borderRightWidth: 1,
      borderColor: c.border,
    },
    headerText: { fontFamily: 'monospace', fontSize: 13, fontWeight: '600', color: c.foreground },
    bodyText: { fontFamily: 'monospace', fontSize: 13, color: c.foreground },
    moreCell: {
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderBottomWidth: 1,
      borderRightWidth: 1,
      borderColor: c.border,
      justifyContent: 'center',
    },
    moreText: { color: c.muted, fontSize: 12, fontStyle: 'italic' },
    footer: { paddingVertical: 10, gap: 2 },
    footerText: { color: c.muted, fontSize: 12, fontStyle: 'italic' },
  });
