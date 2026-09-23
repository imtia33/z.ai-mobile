/**
 * SetiGlyph.tsx — renders VS Code's file-representation icons as font glyphs,
 * the same way VS Code renders them: the Seti file-icon font (fontCharacter +
 * fontColor from vs-seti-icon-theme.json) and the codicon UI font.
 *
 * Box model mirrors VS Code CSS exactly:
 *  · .file-icon::before { width:16px; height:22px; padding-right:6px;
 *    line-height: inherit; vertical-align: top; font-smoothing: antialiased }
 *    (base/browser/ui/iconLabel/iconlabel.css:14-32) → ICON_BOX/ICON_GAP.
 *  · Seti glyph font-size = 150% × 13px = 19.5px (fileIconThemeData.ts:412).
 *  · codicons render at 16px/1 (codicon.css:12-23).
 *
 * The fonts are loaded via useFonts in app/_layout.tsx under the family
 * names below (expo-font aliasing) — RULES.md font-loading contract.
 */

import React, { memo } from 'react';
import { StyleSheet, Text, TextStyle, View } from 'react-native';
import {
  CODICON_FONT_FAMILY,
  CODICON_SIZE_RATIO,
  codicon,
} from './codicons';
import {
  ICON_BOX,
  ICON_GAP,
  ROW_HEIGHT,
  SETI_ICON_FONT_SIZE,
} from './explorer-theme';
import {
  SETI_FONT_FAMILY,
  SETI_SIZE_RATIO,
  type SetiIcon as SetiIconDef,
} from './seti-icons';

interface SetiGlyphProps {
  /** Resolved theme definition (resolveSetiIcon / SETI_DEFS). */
  def: SetiIconDef;
  /** Icon box width (VS Code .file-icon::before = 16px). */
  boxSize?: number;
  /** Row height the glyph centers in (VS Code: 22px, line-height inherited). */
  height?: number;
}

/** Seti file icon: box + trailing gap, glyph at 150% of the label base, theme
 *  color. The Text carries an explicit lineHeight = row height — the glyph
 *  font inside that line box centers like VS Code's `line-height: inherit`
 *  and can NOT be clipped by the row (user: "icon container … getting cut
 *  off"); the box width is the roomier mobile ICON_BOX.
 *
 *  The glyph FONT SIZE derives from the `height` prop, not a global constant:
 *  fontSize = (height / ROW_HEIGHT) × SETI_ICON_FONT_SIZE × SETI_SIZE_RATIO.
 *  At the default height the ratio is 1 → the tree renders the full
 *  markdown-matched scale (2026-09-23, user: "same size as the markdown text
 *  font"; previously the 2× scale); consumers that pin a smaller height
 *  (AgentOutput artifact cards) shrink the glyph proportionally and keep
 *  their rendering pixel-identical. */
export const SetiGlyph = memo(({ def, boxSize = ICON_BOX, height = ROW_HEIGHT }: SetiGlyphProps) => {
  const glyphFontSize = (height / ROW_HEIGHT) * SETI_ICON_FONT_SIZE * SETI_SIZE_RATIO;
  return (
    <View style={[styles.box, { width: boxSize, height, marginRight: ICON_GAP }]}>
      <Text style={[styles.setiText, { color: def.color, lineHeight: height, fontSize: glyphFontSize }]}>
        {String.fromCodePoint(def.cp)}
      </Text>
    </View>
  );
});
SetiGlyph.displayName = 'SetiGlyph';

interface CodiconGlyphProps {
  /** codicon.csv name (e.g. 'chevron-right', 'folder', 'folder-opened'). */
  name: string;
  /** Visual glyph size (codicons fill ~1em → size ≈ px). */
  size?: number;
  color: string;
  style?: TextStyle;
}

/** Bare codicon glyph (no box) — callers own spacing (tree twistie, chevrons). */
export const CodiconGlyph = memo(({ name, size = 16, color, style }: CodiconGlyphProps) => {
  const cp = codicon(name);
  if (cp === undefined) return null;
  return (
    <Text
      style={[
        styles.codiconText,
        style,
        { fontSize: size * CODICON_SIZE_RATIO, color },
      ]}
    >
      {String.fromCodePoint(cp)}
    </Text>
  );
});
CodiconGlyph.displayName = 'CodiconGlyph';

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  setiText: {
    fontFamily: SETI_FONT_FAMILY,
    // fontSize is injected per-instance — derived from the `height` prop so
    // the glyph scales with the row it lives in (see SetiGlyph docblock).
    includeFontPadding: false,
    // lineHeight is injected per-instance (= row height) so the font's tall
    // line box can never exceed the visible row and get clipped.
  },
  codiconText: {
    fontFamily: CODICON_FONT_FAMILY,
    includeFontPadding: false,
    lineHeight: undefined,
  },
});
