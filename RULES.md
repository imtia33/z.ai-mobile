# Project Rules (MUST FOLLOW)

These rules are saved per user request. Every screen must follow them.

## 1. Safe Area + Full-screen layout

Every screen MUST use this structure:

```tsx
import { StatusBar } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

export default function Screen() {
  return (
    <View style={{ flex: 1, width: '100%', backgroundColor: theme.bg }}>
      <StatusBar translucent backgroundColor="transparent" barStyle={isDark ? 'light-content' : 'dark-content'} />
      <SafeAreaView style={{ flex: 1, width: '100%' }} edges={['top', 'bottom']}>
        {/* screen content here */}
      </SafeAreaView>
    </View>
  );
}
```

- Outer `<View>` = full screen + full width, sets the background color.
- `<SafeAreaView>` (from `react-native-safe-area-context`, NOT RN's built-in) = contains the screen content, respects notches/home indicator.
- `<StatusBar>` = from `react-native` (NOT `expo-status-bar`), `translucent`, `backgroundColor="transparent"`, `barStyle` switches with theme.

## 2. StatusBar

- Use `StatusBar` from `react-native`, never `expo-status-bar`.
- `translucent` prop, `backgroundColor="transparent"`.
- `barStyle`: `'light-content'` for dark themes, `'dark-content'` for light themes.

## 3. Icons

- Use `react-native-vector-icons` (NOT `@expo/vector-icons` — it's being deprecated).
- Fonts MUST be loaded via `expo-font`'s `useFonts` hook before rendering any icon.
- The font loader is in `app/_layout.tsx` — don't render the app until fonts are loaded.

## 4. HeroUI components

- Use HeroUI Native components (`Button`, `Checkbox`, `TextField`, `InputGroup`, `Card`, etc.) instead of DIY.
- Don't build custom checkboxes, inputs, buttons when HeroUI has them.

## 4.5. Bottom Sheet — ALWAYS use @expo/ui, NEVER HeroUI

**NEVER use `BottomSheet` from `heroui-native`.**
**ALWAYS use `BottomSheet` from `@expo/ui`.**

```tsx
// ❌ WRONG — HeroUI bottom sheet
import { BottomSheet } from 'heroui-native';

// ✅ CORRECT — Expo UI bottom sheet
import { BottomSheet } from '@expo/ui';
```

The `@expo/ui` `BottomSheet` is the native platform bottom sheet (Jetpack Compose on Android, UIKit on iOS). It's smoother, respects system gestures, and is the official Expo solution.

## 5. Theme

- Dark mode is the default (z.ai theme from R12 research).
- Theme tokens are in `global.css` (HeroUI + Uniwind).
- `useColorScheme()` from `react-native` to detect light/dark.

## 6. Text must be inside a Text component

**Every piece of text MUST be rendered inside a `<Text>` component.** React Native does not render bare strings inside `<View>`, `<Pressable>`, or other non-Text containers — they will be invisible or cause errors.

```tsx
// ❌ WRONG — bare string inside a View, will not render
<View>
  Hello world
</View>

// ❌ WRONG — bare string inside a Pressable
<Pressable>
  Click me
</Pressable>

// ✅ CORRECT — text inside a Text component
<View>
  <Text>Hello world</Text>
</View>

// ✅ CORRECT — HeroUI Label/Text components also work
<ControlField>
  <Label>Remember me</Label>
  <ControlField.Indicator variant="checkbox" />
</ControlField>
```

This applies to:
- Button labels: use `<Text>` or HeroUI's `<Button.Label>`
- Pressable labels: wrap text in `<Text>`
- View contents: wrap text in `<Text>`
- Nested text with different styles: use nested `<Text>` inside a parent `<Text>`
