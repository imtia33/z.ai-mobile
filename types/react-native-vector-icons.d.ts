/**
 * Type declarations for react-native-vector-icons — the package ships no
 * TypeScript types for its per-font entry points (repo-wide TS7016 × 25).
 * Minimal typed surface actually used by this repo: default Icon component
 * with `name` (loose string — each font's glyph set differs) + common props.
 */
declare module 'react-native-vector-icons/MaterialCommunityIcons' {
  import type { ComponentType } from 'react';
  import type { TextProps, StyleProp, TextStyle } from 'react-native';

  const Icon: ComponentType<
    Omit<TextProps, 'style'> & {
      name?: string;
      size?: number;
      color?: string;
      style?: StyleProp<TextStyle>;
    }
  >;
  export default Icon;
}
