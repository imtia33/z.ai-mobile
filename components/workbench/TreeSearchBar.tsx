/**
 * TreeSearchBar.tsx — the file-tree type-to-filter row (I7 port of Windows
 * WAVE13-S3, VS Code `list.find`).
 *
 * Windows renders VS Code's `.monaco-tree-type-filter` OVERLAY
 * (base/browser/ui/tree/media/tree.css:77-98): absolute top-right over the
 * list, 23px input, 1px widget.border, bottom-only 4px radii, a fuzzy↔
 * contiguous toggle (abstractTree.ts:1190-1196, codicon `search-fuzzy`), and a
 * no-matches outline flip (#BE1100, listColors.ts:107-109). Escape closes +
 * resets the pattern (listCommands.ts:883-887 list.closeFind).
 *
 * MOBILE ADAPTATION (I7): there is no Ctrl+F and no overlay chrome on a phone,
 * so the sanctioned touch form is a COMPACT ALWAYS-AVAILABLE row rendered
 * ABOVE the tree (FileTree owns it — the files screen is out of this port's
 * file ownership). The VS Code widget chrome semantics are kept exactly:
 *  · 1px border (widget.border → #313131 / #E5E5E5), BOTTOM-only 4px radii
 *    (the widget "drops down" toward the tree it filters),
 *    editorWidget.background (#202020 / #F8F8F8).
 *  · no-matches → the border flips to listFilterWidget.noMatchesOutline
 *    #BE1100 (listColors.ts:107-109).
 *  · placeholder "Type to filter files" (task pin; the reference generic is
 *    "Type to filter", abstractTree.ts:1141).
 *  · the fuzzy↔contiguous toggle rides the row (codicons.ts has
 *    `search-fuzzy` on both platforms); dim when contiguous, foreground when
 *    fuzzy (the default — TreeFindMatchType.Fuzzy, abstractTree.ts:1176).
 *  · X (and hardware-keyboard Escape via onKeyPress) clears the pattern and
 *    blurs — the list.closeFind analog.
 *
 * Touch geometry is the sanctioned mobile divergence (RULES.md): 36px input
 * height / ≥36px icon buttons with hitSlop 6 → ≥42px effective targets —
 * NEVER Windows' 23px widget scale.
 *
 * INPUT BASE: plain RN `TextInput`, the repo-wide convention (files.tsx
 * path input :422, ChatInputBar, PublishSheet — HeroUI `TextField` is listed
 * in RULES.md §4 but used nowhere; this surface is a VS Code replica, and the
 * same screen's existing input is a styled TextInput).
 *
 * Colors are the exact VS Code hex the Windows explorer-theme carries for
 * these tokens (explorer-theme.ts Windows :304-307,342-345) — declared LOCALLY
 * because the mobile explorer-theme palette (9 tokens) is outside this port's
 * file ownership and the tokens are filter-widget-only.
 */

import React, { memo, useCallback, useRef } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { CodiconGlyph } from './SetiGlyph';
import type { VsScheme } from './explorer-theme';

/** Filter-widget palette — exact VS Code hex (Windows explorer-theme.ts). */
interface FilterPalette {
  /** listFilterWidget.background = editorWidget.background. */
  widgetBackground: string;
  /** var(--vscode-widget-border) (tree.css:85). */
  widgetBorder: string;
  /** input.foreground (workbench input font color). */
  inputForeground: string;
  /** input.placeholderForeground. */
  inputPlaceholderForeground: string;
  /** toolbar toggle hover/pressed wash (≈ list.hoverBackground). */
  togglePressedBackground: string;
}

const FILTER_DARK: FilterPalette = {
  widgetBackground: '#202020', // dark_modern.json:45
  widgetBorder: '#313131', // dark_modern.json:133
  inputForeground: '#CCCCCC', // dark_modern.json:55
  inputPlaceholderForeground: '#989898', // dark_modern.json:55
  togglePressedBackground: '#2A2D2E', // list.hoverBackground fallback
};

const FILTER_LIGHT: FilterPalette = {
  widgetBackground: '#F8F8F8', // light_modern.json:46
  widgetBorder: '#E5E5E5', // light_modern.json:152
  inputForeground: '#3B3B3B', // light_modern.json:55
  inputPlaceholderForeground: '#767676', // light_modern.json:54
  togglePressedBackground: '#F2F2F2', // list.hoverBackground (light_modern.json:63)
};

/** listFilterWidget.noMatchesOutline — same on both schemes
 *  (listColors.ts:107-109). */
const NO_MATCHES_OUTLINE = '#BE1100';

/** Filter-box placeholder (WAVE13-S3 task pin; reference generic is
 *  "Type to filter" — abstractTree.ts:1141). */
const FILTER_PLACEHOLDER = 'Type to filter files';

interface TreeSearchBarProps {
  /** Live pattern (controlled). */
  value: string;
  onChangeText: (text: string) => void;
  /** Clear + blur (the Escape / list.closeFind analog). */
  onReset: () => void;
  /** TreeFindMatchType: true = Fuzzy (default), false = Contiguous. */
  fuzzy: boolean;
  onToggleFuzzy: () => void;
  /** The pattern matches nothing → the border flips #BE1100. */
  noMatches: boolean;
  scheme: VsScheme;
}

export const TreeSearchBar = memo(
  ({ value, onChangeText, onReset, fuzzy, onToggleFuzzy, noMatches, scheme }: TreeSearchBarProps) => {
    const inputRef = useRef<TextInput>(null);
    const c = scheme === 'light' ? FILTER_LIGHT : FILTER_DARK;

    /** Escape on a hardware keyboard = list.closeFind (clears + blurs). */
    const handleKeyPress = useCallback(
      (e: { nativeEvent: { key: string } }): void => {
        if (e.nativeEvent.key === 'Escape') {
          onReset();
          inputRef.current?.blur();
        }
      },
      [onReset],
    );

    return (
      <View
        accessibilityRole="search"
        style={[
          styles.widget,
          { backgroundColor: c.widgetBackground, borderColor: noMatches ? NO_MATCHES_OUTLINE : c.widgetBorder },
        ]}
      >
        {/* leading magnifier — mobile affordance cue (the VS Code overlay has
            none; a bare 1px-bordered field reads as a text box on touch) */}
        <CodiconGlyph name="search" size={16} color={c.inputPlaceholderForeground} />
        <TextInput
          ref={inputRef}
          value={value}
          onChangeText={onChangeText}
          onKeyPress={handleKeyPress}
          placeholder={FILTER_PLACEHOLDER}
          placeholderTextColor={c.inputPlaceholderForeground}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="search"
          style={[styles.input, { color: c.inputForeground }]}
          // VS Code's filter input colors (workbench input font).
          selectionColor={c.inputForeground}
        />
        {/* clear/close — always mounted so the target never jumps (the
            pattern resets, the row stays available) */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear file filter"
          hitSlop={6}
          onPress={() => {
            onReset();
            inputRef.current?.blur();
          }}
          style={({ pressed }) => [styles.toggle, pressed && { backgroundColor: c.togglePressedBackground }]}
        >
          <CodiconGlyph name="close" size={16} color={c.inputForeground} />
        </Pressable>
        {/* fuzzy↔contiguous toggle (abstractTree.ts:1190-1196) — aria-pressed
            carries the TreeFindMatchType state */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fuzzy match"
          accessibilityState={{ selected: fuzzy }}
          hitSlop={6}
          onPress={onToggleFuzzy}
          style={({ pressed }) => [
            styles.toggle,
            fuzzy && styles.toggleActive,
            pressed && { backgroundColor: c.togglePressedBackground },
          ]}
        >
          <CodiconGlyph
            name="search-fuzzy"
            size={16}
            color={fuzzy ? c.inputForeground : c.inputPlaceholderForeground}
          />
        </Pressable>
      </View>
    );
  },
);

TreeSearchBar.displayName = 'TreeSearchBar';

const styles = StyleSheet.create({
  // .monaco-tree-type-filter chrome (tree.css:77-98): 1px widget border,
  // BOTTOM-only 4px radii, editorWidget background — at the touch scale
  // (Windows: 23px input in a 3px-padded overlay; mobile: 36px input).
  widget: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 40,
    paddingHorizontal: 8,
    marginHorizontal: 12,
    marginTop: 6,
    borderWidth: 1,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: 36,
    paddingHorizontal: 6,
    fontSize: 16,
    includeFontPadding: false,
  },
  // .monaco-tree-type-filter-actionbar (tree.css:116-122) — 36px touch
  // buttons (Windows 20px; hitSlop 6 lifts the effective target ≥42px).
  toggle: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2, // FLAT chrome — VS Code list widgets have no rounded affordances
  },
  toggleActive: {
    // pressed-in look while Fuzzy is ON (the reference shows the toggle at
    // full foreground only; the faint wash is the touch analog of its hover)
    opacity: 0.85,
  },
});
