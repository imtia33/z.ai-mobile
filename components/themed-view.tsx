import { View, useColorScheme, type ViewProps } from 'react-native';

import { theme, resolveScheme } from '@/constants/tokens';

/** Background roles (legacy ThemeColor subset — text roles live in
 *  ThemedText). Re-anchored from constants/theme.ts in theme-fix-F. */
type ViewThemeColor = 'background' | 'backgroundElement' | 'backgroundSelected';

export type ThemedViewProps = ViewProps & {
  lightColor?: string;
  darkColor?: string;
  type?: ViewThemeColor;
};

export function ThemedView({ style, lightColor, darkColor, type, ...otherProps }: ThemedViewProps) {
  const c = theme(resolveScheme(useColorScheme()));

  // Legacy key map: background → c.background, backgroundElement →
  // c.surfaceSecondary, backgroundSelected → c.default. lightColor/darkColor
  // stay declared as the leaf override escape hatch (as before).
  const backgroundColor =
    type === 'backgroundElement'
      ? c.surfaceSecondary
      : type === 'backgroundSelected'
        ? c.default
        : c.background;

  return <View style={[{ backgroundColor }, style]} {...otherProps} />;
}
