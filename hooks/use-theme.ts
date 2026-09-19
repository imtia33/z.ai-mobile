/**
 * useTheme — thin legacy-shape ADAPTER over the sanctioned tokens palette.
 *
 * theme-fix-F re-anchor: this hook used to return the hardcoded Colors
 * palette from constants/theme.ts with an 'unspecified' → 'light' default
 * that contradicted the app's dark-first rule (RULES.md Rule 5). Both are
 * gone: the legacy key names (text / textSecondary / background /
 * backgroundElement / backgroundSelected) are now sourced from
 * theme(resolveScheme(scheme)) in '@/constants/tokens'.
 *
 * The 3 remaining themed-* / collapsible consumers are re-anchored to
 * tokens directly too; new code should import { theme, resolveScheme }
 * from '@/constants/tokens' instead of this adapter.
 */

import { theme, resolveScheme } from '@/constants/tokens';
import { useColorScheme } from '@/hooks/use-color-scheme';

export function useTheme() {
  const scheme = useColorScheme();
  const c = theme(resolveScheme(scheme));

  return {
    text: c.foreground,
    textSecondary: c.muted,
    background: c.background,
    backgroundElement: c.surfaceSecondary,
    backgroundSelected: c.default,
  };
}
