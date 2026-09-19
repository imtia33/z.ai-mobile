/**
 * ChatShell — the mobile port of Amplify's `BaseChat` (app/components/chat/BaseChat.tsx).
 *
 * PORT CHARTER: Amplify provides the FORM (structure, logic, visual identity);
 * z.ai documented APIs (zai-docs R1–R12) provide the SUBSTANCE (network calls).
 * This file ports BaseChat's layout skeleton, scroll-behavior logic and the
 * home/empty state 1:1, adapted to React Native touch-first interaction:
 * no hover (pressed state instead), sheets/popovers live in the composer slot,
 * every text sits inside <Text> (RULES.md §6), StatusBar stays with the parent
 * ScreenContainer (RULES.md §1–2), touch targets ≥ 44px.
 *
 * Amplify structure → ChatShell mapping (source in BaseChat.tsx):
 *
 *   <div className={classNames(styles.BaseChat, 'relative flex h-full w-full overflow-hidden')}>
 *     → root KeyboardAvoidingView (flex 1, bg theme(scheme).background, overflow hidden)
 *
 *   _index.tsx: <header className="flex h-12 shrink-0 items-center px-4 w-full">
 *     → `header` slot in a 48px-high, paddingHorizontal 16, shrink-0 row
 *
 *   <div className={classNames(styles.Chat, 'flex flex-col flex-grow h-full')}>
 *     → the `chat` column (flex: 1, flexDirection: 'column')
 *
 *   {!chatStarted && (
 *     <div id="intro" className="mt-[16vh] max-w-2xl mx-auto text-center px-4 lg:px-0">
 *       …glow (small viewport: w-[280px] h-[80px] purple/fuchsia/pink @ 20%,
 *        blur-3xl, rounded-full)…
 *       <h1 className="text-3xl … bg-gradient-to-r from-purple-600 via-fuchsia-600
 *          to-purple-600 dark:from-purple-400 dark:via-fuchsia-400 dark:to-purple-400
 *          bg-clip-text text-transparent">Where ideas begin</h1>
 *       <p className="text-md lg:text-xl mb-6 text-amplify-elements-textSecondary
 *          animate-fade-in animation-delay-200">Bring ideas to life in seconds…</p>
 *       <ExamplePrompts sendMessage={sendMessage} />
 *     </div>
 *   )}
 *     → `isEmpty` branch: <Intro> (16vh top inset via useWindowDimensions,
 *       gradient headline via react-native-svg Text fill, IntroGlow,
 *       <ExamplePrompts> port fed by `suggestions` — R11 §4 suggestion_prompts
 *       content model, with Amplify's EXAMPLE_PROMPTS as documented fallback)
 *
 *   <StickToBottom className="pt-2 px-2 …" resize="instant" initial="smooth">
 *     <StickToBottom.Content className="flex flex-col gap-4 relative">
 *       {chatStarted && <Messages … />}
 *       <ScrollToBottom />   ← "Go to last message" + bouncing arrow
 *     </StickToBottom.Content>
 *   </StickToBottom>
 *     → ScrollShadow-wrapped Reanimated FlatList (inverted=false) with the
 *       useStickToBottom.tsx port: STICK_TO_BOTTOM_OFFSET_PX=70 near-bottom
 *       threshold, scroll-up escape, positive-resize instant stick
 *       (preserveScrollPosition), smooth initial stick, `!isAtBottom` →
 *       pill button (mobile: absolute overlay instead of CSS sticky).
 *       HeroUI ScrollShadow renders the `from-card to-transparent h-20`
 *       bottom gradient of ScrollToBottom, so only the pill is rendered.
 *       NOTE: ScrollShadow composes the child's onScroll through reanimated's
 *       useComposedEventHandler, which silently drops plain-JS handlers —
 *       therefore the stick logic lives in a useAnimatedScrollHandler worklet
 *       and flips React state via runOnJS only when the value changes.
 *
 *   <div className="my-auto flex flex-col gap-2 w-full max-w-chat mx-auto z-prompt
 *        mb-6 {chatStarted: 'sticky bottom-2'}">
 *     {alerts…}
 *     <ChatBox … />
 *   </div>
 *     → `composer` slot + `alerts` slot in the prompt zone (gap 8,
 *       paddingBottom: isEmpty ? 24 (mb-6) : 8 (sticky bottom-2))
 *
 * Slots: header / messages (or data+renderItem FlatList) / composer / alerts,
 * so app/(chat)/index.tsx adopts the shell without duplication.
 *
 * SUBSTANCE (network) lives in the caller — this shell never fetches.
 */
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
  type FlatList as FlatListInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Reanimated, {
  runOnJS,
  useAnimatedScrollHandler,
  useSharedValue,
} from 'react-native-reanimated';
import { ScrollShadow } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Svg, {
  Defs,
  Ellipse,
  Rect,
  Stop,
  LinearGradient as SvgLinearGradient,
  RadialGradient,
  Text as SvgText,
} from 'react-native-svg';
import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';

/** Reanimated's Animated.FlatList — kept as the ScrollShadow child so the
 * heroui cloneElement path (AnimatedComponent check) preserves our ref. */
const ReanimatedFlatList = Reanimated.FlatList;

// ─── Linear-gradient shim (re-exported for app-wide reuse) ───────────────────

/**
 * Pure-JS LinearGradient shim so HeroUI ScrollShadow (and the gradients in
 * this file) work without the native expo-linear-gradient package, which
 * would require a dev-client rebuild. Built on react-native-svg, already
 * installed as a heroui-native peer.
 *
 * Shared usage: `import { SvgLinearGradientShim } from '@/components/chat/ChatShell';`
 * then `<ScrollShadow LinearGradientComponent={SvgLinearGradientShim} …>`.
 * (Same implementation that used to live inline in app/(chat)/index.tsx.)
 */
let gradientSeq = 0;
export function SvgLinearGradientShim({
  colors,
  locations,
  start,
  end,
  style,
}: {
  colors?: string[];
  locations?: number[];
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  style?: object;
}) {
  // Lazy useState (not useRef().current) — the id is render data; reading it
  // off a ref during render trips react-hooks/refs.
  const [id] = useState(() => `scroll-shadow-grad-${++gradientSeq}`);
  // leaf: gradient shadow fallback
  const list = colors && colors.length > 0 ? colors : ['transparent', '#000'];
  const last = locations ? locations[locations.length - 1] : 1;
  return (
    <Svg style={style} pointerEvents="none">
      <Defs>
        <SvgLinearGradient
          id={id}
          x1={start?.x ?? 0}
          y1={start?.y ?? 0}
          x2={end?.x ?? 0}
          y2={end?.y ?? last}
        >
          {list.map((c, i) => (
            <Stop
              key={`${id}-${i}`}
              offset={locations ? String(locations[i]) : `${i / Math.max(list.length - 1, 1)}`}
              stopColor={c}
              stopOpacity={1}
            />
          ))}
        </SvgLinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}

// ─── Suggestion content model (z.ai R11 §4 + R4 models meta) ─────────────────

/**
 * z.ai home renders clickable suggestion chips sourced from
 * `bot.info.meta.suggestion_prompts ?? model.info.meta.suggestion_prompts`
 * (R11 §4), filtered by mode flags (e.g. `flags.includes(scene)`) with
 * per-group `hidden` gating — see R4-models-live.json, where each visible
 * group is keyed by agent-scene flags ([] = chat, web_dev/write/analysis/ppt…).
 *
 * The caller flattens that payload into SuggestionItem[]; the icon/category
 * vocabulary is Amplify's ExamplePrompts so the visual identity stays exact.
 */
export type SuggestionCategory = 'build' | 'design' | 'learn' | 'automate';

export interface SuggestionItem {
  /** Prompt text sent to the composer (R11: `prompts[].prompt`). */
  text: string;
  /** Optional short label shown on the chip; defaults to `text`. */
  label?: string;
  /** MaterialCommunityIcons glyph name. Unicode glyph payloads from the
   *  server are ignored (tofu on some Android fonts — user: "use actual
   *  icons instead of emojis") and fall back to the category default. */
  icon?: string;
  /** Amplify category → tint mapping. Defaults to 'build'. */
  category?: SuggestionCategory;
  /** Optional hex override (e.g. an R5 §7.2 scene color like #8945E9). */
  tint?: string;
}

/** Category → real icon glyph (replaces the Amplify unicode dingbats). */
const CATEGORY_GLYPHS: Record<SuggestionCategory, string> = {
  build: 'code-tags',
  design: 'palette-outline',
  learn: 'school-outline',
  automate: 'robot-outline',
};

/** Server glyphs may be unicode dingbats (tofu on Android) — accept ONLY
 *  valid MaterialCommunityIcons names (lowercase + dashes). */
function resolveChipGlyph(suggestion: SuggestionItem): string {
  if (suggestion.icon && /^[a-z0-9-]+$/.test(suggestion.icon)) return suggestion.icon;
  return CATEGORY_GLYPHS[suggestion.category ?? 'build'];
}

/** EXACT port of Amplify ExamplePrompts.tsx EXAMPLE_PROMPTS — real glyphs. */
export const EXAMPLE_PROMPTS: SuggestionItem[] = [
  { text: 'Build a todo app with React and Tailwind', icon: 'format-list-checks', category: 'build' },
  { text: 'Create a landing page with a hero section', icon: 'page-layout-header', category: 'design' },
  { text: 'Make a Tic Tac Toe game in HTML, CSS and JS', icon: 'gamepad-variant-outline', category: 'build' },
  { text: 'Build a blog using Astro', icon: 'pencil-outline', category: 'build' },
  { text: 'Create a dashboard with charts and tables', icon: 'view-dashboard-outline', category: 'design' },
  { text: 'Build a weather app with API integration', icon: 'weather-sunny', category: 'automate' },
];

/** EXACT port of Amplify CATEGORY_ICON_STYLES / CATEGORY_STYLES (dark + light).
 *  leaf: decorative identity palette (theme-agnostic brand port) */
const CATEGORY_TINTS: Record<SuggestionCategory, { dark: string; light: string }> = {
  build: { dark: '#60a5fa', light: '#2563eb' }, // blue-400 / blue-600
  design: { dark: '#22d3ee', light: '#0891b2' }, // cyan-400 / cyan-600
  learn: { dark: '#2dd4bf', light: '#0d9488' }, // teal-400 / teal-600
  automate: { dark: '#38bdf8', light: '#0284c7' }, // sky-400 / sky-600
};

// ─── Theme tokens — resolved per call site via theme(scheme) (tokens.ts);
// the former ShellColors {bg,surface,surface2,border,textPrimary,
// textSecondary,accent} table mapped 1:1 onto background/surface/default/
// border/foreground/muted/workbenchAccent and was dissolved.

// ─── Public props ────────────────────────────────────────────────────────────

export interface ChatShellProps<T = unknown> {
  /** Zone 1 — `_index.tsx` header row (h-12 shrink-0 px-4). e.g. <ChatHeader …/> */
  header?: ReactNode;
  /** Zone 3 — the prompt-zone content. e.g. <ChatInputBar …/> (Amplify's ChatBox position). */
  composer?: ReactNode;
  /** Rendered inside the prompt zone, gap-2 above the composer (Amplify alerts row position). */
  alerts?: ReactNode;
  /** `!chatStarted` — renders the #intro block (headline, subtitle, ExamplePrompts). */
  isEmpty?: boolean;
  /** Chip content (R11 suggestion_prompts flattened); falls back to EXAMPLE_PROMPTS. */
  suggestions?: SuggestionItem[];
  /** Called with `suggestion.text` — wire to the same handler as onSend. */
  onSuggestionPress?: (text: string) => void;
  /** #intro headline (Amplify: "Where ideas begin"). */
  introTitle?: string;
  /** #intro subtitle (Amplify: "Bring ideas to life in seconds or get help on existing projects."). */
  introSubtitle?: string;

  /** Message-list path A: ChatShell-owned FlatList (recommended). */
  data?: readonly T[];
  /** Renders one message row (Amplify Messages rows: flex gap-4 py-3, mt-4 between). */
  renderItem?: (item: T, index: number) => ReactNode;
  keyExtractor?: (item: T, index: number) => string;
  /** Passed to FlatList.extraData (bump while streaming if data identity stays equal). */
  extraData?: unknown;
  /** Message-list path B: render your own list content inside the shared scroll container. */
  messages?: ReactNode;

  /** StickToBottom near-bottom threshold. Amplify constant: STICK_TO_BOTTOM_OFFSET_PX = 70. */
  stickToBottomThreshold?: number;
  /** FlatList scrollEventThrottle (default 16ms). */
  scrollEventThrottle?: number;
  /** HeroUI ScrollShadow gradient size (default 40, as already used by the app). */
  scrollShadowSize?: number;

  /** Overrides. `composerContainerStyle` also lets callers re-pin the prompt zone. */
  style?: StyleProp<ViewStyle>;
  messagesContentContainerStyle?: StyleProp<ViewStyle>;
  composerContainerStyle?: StyleProp<ViewStyle>;
}

// ─── Constants (exact values from BaseChat / useStickToBottom) ───────────────

/** Amplify useStickToBottom.tsx: `const STICK_TO_BOTTOM_OFFSET_PX = 70;` */
const STICK_TO_BOTTOM_OFFSET_PX = 70;
/** BaseChat.tsx small-viewport (mobile) StickToBottom paddings: `pt-2 px-2`. */
const MESSAGES_PADDING = { top: 8, horizontal: 8, bottom: 16 } as const;
/** StickToBottom.Content message gap: `flex flex-col gap-4`. */
const MESSAGE_GAP = 16;
/** Prompt zone: `gap-2` between alerts and composer; `mb-6` / sticky `bottom-2`. */
const PROMPT_ZONE_GAP = 8;
const PROMPT_ZONE_BOTTOM_IDLE = 24; // mb-6 (empty state)
const PROMPT_ZONE_BOTTOM_STARTED = 8; // sticky bottom-2 (conversation)
/** uno `animate-fade-in` / ExamplePrompts animation: `.25s ease-out`. */
const FADE_IN_MS = 250;
/** uno `animation-delay-200` on the intro subtitle. */
const SUBTITLE_DELAY_MS = 200;

// ─── Tiny mount animations (uno animate-fade-in / _fade-and-move-in) ─────────

function FadeIn({
  children,
  delay = 0,
  move = false,
  style,
}: {
  children: ReactNode;
  delay?: number;
  move?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  // Lazy useState (not useRef().current) — the Animated.Value is render data;
  // reading it off a ref during render trips react-hooks/refs.
  const [anim] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(anim, {
      toValue: 1,
      duration: FADE_IN_MS,
      delay,
      easing: move ? Easing.out(Easing.ease) : Easing.ease,
      useNativeDriver: true,
    }).start();
  }, [anim, delay, move]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: anim,
          transform: move
            ? [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }]
            : [],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

// ─── Intro visuals ───────────────────────────────────────────────────────────

/** Unique-id helper for in-file SVG gradients.
 *  Lazy useState (not useRef().current) — the id is render data; reading it
 *  off a ref during render trips react-hooks/refs. */
function useSvgId(prefix: string): string {
  const [id] = useState(() => `${prefix}-${++gradientSeq}`);
  return id;
}

/**
 * BaseChat intro glow (small-viewport variant):
 * `w-[280px] h-[80px] bg-gradient-to-r from-purple-500/20 via-fuchsia-500/20
 *  to-pink-500/20 blur-3xl rounded-full`
 * → three overlapping radial-gradient ellipses at 20% opacity (blur analog).
 */
function IntroGlow() {
  const purple = useSvgId('glow-purple');
  const fuchsia = useSvgId('glow-fuchsia');
  const pink = useSvgId('glow-pink');
  // leaf: decorative identity palette (theme-agnostic brand port)
  const stops = [
    { id: purple, color: '#a855f7' }, // purple-500
    { id: fuchsia, color: '#d946ef' }, // fuchsia-500
    { id: pink, color: '#ec4899' }, // pink-500
  ];
  return (
    <Svg width={280} height={80} style={styles.glow} pointerEvents="none">
      <Defs>
        {stops.map(({ id, color }) => (
          <RadialGradient key={id} id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={color} stopOpacity={0.2} />
            <Stop offset="0.7" stopColor={color} stopOpacity={0.12} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        ))}
      </Defs>
      <Ellipse cx="70" cy="40" rx="90" ry="40" fill={`url(#${purple})`} />
      <Ellipse cx="140" cy="40" rx="90" ry="40" fill={`url(#${fuchsia})`} />
      <Ellipse cx="210" cy="40" rx="90" ry="40" fill={`url(#${pink})`} />
    </Svg>
  );
}

/**
 * BaseChat intro headline:
 * `text-3xl font-bold … bg-gradient-to-r from-purple-600 via-fuchsia-600 to-purple-600
 *  dark:from-purple-400 dark:via-fuchsia-400 dark:to-purple-400 bg-clip-text text-transparent`
 * → react-native-svg <Text> with a gradient fill replicates bg-clip-text exactly.
 * (SvgText is a real text host component, honoring RULES.md §6's intent.)
 */
function GradientHeadline({ text, isDark }: { text: string; isDark: boolean }) {
  const id = useSvgId('headline-gradient');
  // leaf: decorative identity palette (theme-agnostic brand port)
  const from = isDark ? '#c084fc' : '#9333ea'; // purple-400 / purple-600
  const via = isDark ? '#e879f9' : '#c026d3'; // fuchsia-400 / fuchsia-600
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={text}>
      <Svg pointerEvents="none" style={styles.headlineSvg}>
        <Defs>
          <SvgLinearGradient id={id} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={from} />
            <Stop offset="0.5" stopColor={via} />
            <Stop offset="1" stopColor={from} />
          </SvgLinearGradient>
        </Defs>
        <SvgText
          fill={`url(#${id})`}
          fontSize={30}
          fontWeight="700"
          textAnchor="middle"
          x="50%"
          y="26"
        >
          {text}
        </SvgText>
      </Svg>
    </View>
  );
}

/**
 * ExamplePrompts.tsx "Try asking" divider:
 * `h-px flex-1 max-w-[60px] bg-gradient-to-r from-transparent to-…borderColor`
 * (mirrored with bg-gradient-to-l on the right side).
 */
function DividerHairline({ borderColor, mirror }: { borderColor: string; mirror?: boolean }) {
  const id = useSvgId('hairline');
  return (
    <Svg width={60} height={1} pointerEvents="none">
      <Defs>
        <SvgLinearGradient id={id} x1={mirror ? 1 : 0} y1="0" x2={mirror ? 0 : 1} y2="0">
          <Stop offset="0" stopColor={borderColor} stopOpacity={0} />
          <Stop offset="1" stopColor={borderColor} stopOpacity={1} />
        </SvgLinearGradient>
      </Defs>
      <Rect x="0" y="0" width="60" height="1" fill={`url(#${id})`} />
    </Svg>
  );
}

// ─── ExamplePrompts port ─────────────────────────────────────────────────────

/**
 * Port of Amplify `ExamplePrompts.tsx`:
 *   <div id="examples" className="relative w-full max-w-3xl mx-auto mt-8">   → marginTop 32
 *   <div className="flex items-center justify-center gap-2 mb-4">…Try asking…</div>
 *   <div className="flex flex-wrap justify-center gap-2" style={animation: .25s ease-out …}>
 *   <button className="group inline-flex items-center gap-1.5 border … rounded-full …
 *      px-3.5 py-1.5 text-xs font-medium … ${CATEGORY_STYLES[category]}">
 *
 * Hover states (CATEGORY_STYLES/CATEGORY_ICON_STYLES + hover:bg-depth-1) become
 * pressed states — mobile has no hover. py-1.5 chips get hitSlop so the touch
 * target is ≥ 44px (RULES.md).
 */
function ExamplePrompts({
  suggestions,
  onSuggestionPress,
  c,
  isDark,
}: {
  suggestions: SuggestionItem[];
  onSuggestionPress?: (text: string) => void;
  c: ColorPalette;
  isDark: boolean;
}) {
  return (
    <View style={styles.examples}>
      {/* Divider row */}
      <View style={styles.examplesDividerRow}>
        <DividerHairline borderColor={c.border} />
        <Text
          style={[styles.examplesDividerLabel, { color: c.muted, opacity: 0.6 }]}
        >
          {'TRY ASKING'}
        </Text>
        <DividerHairline borderColor={c.border} mirror />
      </View>

      {/* Chips row (fade-and-move-in) */}
      <FadeIn move style={styles.examplesRow}>
        {suggestions.map((suggestion, index) => (
          <SuggestionChip
            key={`${suggestion.text}-${index}`}
            suggestion={suggestion}
            tint={
              suggestion.tint ?? CATEGORY_TINTS[suggestion.category ?? 'build'][isDark ? 'dark' : 'light']
            }
            c={c}
            onPress={onSuggestionPress}
          />
        ))}
      </FadeIn>
    </View>
  );
}

function SuggestionChip({
  suggestion,
  tint,
  c,
  onPress,
}: {
  suggestion: SuggestionItem;
  tint: string;
  c: ColorPalette;
  onPress?: (text: string) => void;
}) {
  const [pressed, setPressed] = useState(false);
  const label = suggestion.label ?? suggestion.text;
  return (
    <Pressable
      onPress={() => onPress?.(suggestion.text)}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      style={[
        styles.chip,
        { borderColor: pressed ? tint : c.border, backgroundColor: pressed ? c.surface : 'transparent' },
      ]}
    >
      <MaterialCommunityIcons
        name={resolveChipGlyph(suggestion)}
        size={15}
        color={tint}
        style={{ opacity: pressed ? 1 : 0.6 }}
      />
      <Text style={[styles.chipLabel, { color: pressed ? tint : c.muted }]} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
}

// ─── ScrollToBottom port ─────────────────────────────────────────────────────

/**
 * BaseChat `ScrollToBottom` (shown when `!isAtBottom`):
 *   gradient `from-card to-transparent h-20`  → HeroUI ScrollShadow bottom edge
 *   <button … bg-depth-2 border rounded-lg px-1.5 py-0.5 … text-sm>
 *     Go to last message <span className="i-ph:arrow-down animate-bounce" />
 *   </button>
 * Mobile: absolute pill centered at the bottom of the message zone (no CSS
 * sticky), bouncing arrow via Animated loop, minHeight 44 (RULES.md).
 */
function ScrollToBottomPill({
  c,
  onPress,
}: {
  c: ColorPalette;
  onPress: () => void;
}) {
  // Lazy useState (not useRef().current) — see FadeIn note.
  const [bounce] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(bounce, {
          toValue: -4,
          duration: 500,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(bounce, {
          toValue: 0,
          duration: 500,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [bounce]);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Go to last message"
      style={[styles.scrollPill, { backgroundColor: c.default, borderColor: c.border }]}
    >
      <Text style={[styles.scrollPillText, { color: c.foreground }]}>
        {'Go to last message'}
      </Text>
      <Animated.Text
        style={[
          styles.scrollPillIcon,
          { color: c.foreground, transform: [{ translateY: bounce }] },
        ]}
      >
        {/* Unicode ↓ rendered as tofu on some Android fonts — real icon glyph
            instead (user report: "the arrow ... does not render in android"). */}
        <MaterialCommunityIcons name="arrow-down" size={15} color={c.foreground} />
      </Animated.Text>
    </Pressable>
  );
}

// ─── ChatShell ───────────────────────────────────────────────────────────────

export function ChatShell<T = unknown>({
  header,
  composer,
  alerts,
  isEmpty = false,
  suggestions,
  onSuggestionPress,
  introTitle = 'Where ideas begin',
  introSubtitle = 'Bring ideas to life in seconds or get help on existing projects.',
  data,
  renderItem,
  keyExtractor,
  extraData,
  messages,
  stickToBottomThreshold = STICK_TO_BOTTOM_OFFSET_PX,
  scrollEventThrottle = 16,
  scrollShadowSize = 40,
  style,
  messagesContentContainerStyle,
  composerContainerStyle,
}: ChatShellProps<T>) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const isDark = scheme === 'dark';
  const { height: windowHeight } = useWindowDimensions();

  // ── StickToBottom port (Amplify useStickToBottom.tsx) ─────────────────────
  // state: isAtBottom / escapedFromLock / lastScrollTop; the ResizeObserver
  // analog rides onContentSizeChange. Worklet-driven because ScrollShadow
  // composes the child's onScroll via reanimated's useComposedEventHandler
  // (plain-JS handlers are dropped there).
  const listRef = useRef<FlatListInstance<unknown> | null>(null);
  const [isAtBottom, setIsAtBottomState] = useState(true);
  const isAtBottomRef = useRef(true);
  const lastOffsetSV = useSharedValue(0);
  const escapedFromLockSV = useSharedValue(false);
  const atBottomSV = useSharedValue(true);
  const previousContentHeightRef = useRef<number | null>(null);

  const setIsAtBottom = useCallback((value: boolean) => {
    if (isAtBottomRef.current !== value) {
      isAtBottomRef.current = value;
      setIsAtBottomState(value);
    }
  }, []);

  // handleScroll(): scroll-up escapes the lock, scroll-down re-arms it, and
  // while un-escaped + near the bottom (≤ STICK_TO_BOTTOM_OFFSET_PX) we stick.
  const scrollWorklet = useAnimatedScrollHandler(
    {
      onScroll: (event) => {
        'worklet';
        const y = event.contentOffset.y;
        const distanceFromBottom = Math.max(
          0,
          event.contentSize.height - event.layoutMeasurement.height - y,
        );
        const last = lastOffsetSV.value;
        lastOffsetSV.value = y;
        const isNearBottom = distanceFromBottom <= stickToBottomThreshold;
        if (y < last - 0.5) {
          escapedFromLockSV.value = true;
          atBottomSV.value = false;
          runOnJS(setIsAtBottom)(false);
        }
        if (y > last + 0.5) {
          escapedFromLockSV.value = false;
        }
        if (!escapedFromLockSV.value && isNearBottom && !atBottomSV.value) {
          atBottomSV.value = true;
          runOnJS(setIsAtBottom)(true);
        }
      },
    },
    [stickToBottomThreshold, setIsAtBottom],
  );

  // Rest-state sync after a flick (plain-JS; ScrollShadow only composes onScroll,
  // so momentum handlers survive as regular props on the child).
  const handleMomentumEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { y } = event.nativeEvent.contentOffset;
      const { height: contentHeight } = event.nativeEvent.contentSize;
      const { height: visibleHeight } = event.nativeEvent.layoutMeasurement;
      const distance = Math.max(0, contentHeight - visibleHeight - y);
      if (distance <= stickToBottomThreshold) {
        setIsAtBottom(true);
      }
    },
    [stickToBottomThreshold, setIsAtBottom],
  );

  // scrollToBottom(): Amplify sets isAtBottom(true) unless preserveScrollPosition.
  const scrollToBottom = useCallback(
    (animated: boolean = true) => {
      escapedFromLockSV.value = false; // eslint-disable-line react-hooks/immutability -- reanimated SharedValue mutation is the sanctioned write API
      atBottomSV.value = true; // eslint-disable-line react-hooks/immutability -- reanimated SharedValue mutation is the sanctioned write API
      setIsAtBottom(true);
      listRef.current?.scrollToEnd({ animated });
    },
    [escapedFromLockSV, atBottomSV, setIsAtBottom],
  );

  // ResizeObserver analog: positive resize with `resize="instant"` sticks only
  // when already at the bottom (preserveScrollPosition); the first observation
  // honors `initial="smooth"`.
  const handleContentSizeChange = useCallback(
    (_w: number, h: number) => {
      const previous = previousContentHeightRef.current;
      previousContentHeightRef.current = h;
      if (previous === null) {
        if (isAtBottomRef.current && h > 0) {
          listRef.current?.scrollToEnd({ animated: true });
        }
        return;
      }
      if (h > previous && isAtBottomRef.current) {
        listRef.current?.scrollToEnd({ animated: false });
      }
      if (h < previous && isAtBottomRef.current) {
        escapedFromLockSV.value = false; // eslint-disable-line react-hooks/immutability -- reanimated SharedValue mutation is the sanctioned write API
      }
    },
    [escapedFromLockSV],
  );

  // Reset stick state when the conversation empties/starts (list remount).
  useEffect(() => {
    if (isEmpty) {
      previousContentHeightRef.current = null;
      lastOffsetSV.value = 0;
      escapedFromLockSV.value = false; // eslint-disable-line react-hooks/immutability -- reanimated SharedValue mutation is the sanctioned write API
      atBottomSV.value = true; // eslint-disable-line react-hooks/immutability -- reanimated SharedValue mutation is the sanctioned write API
      setIsAtBottom(true);
    }
  }, [isEmpty, lastOffsetSV, escapedFromLockSV, atBottomSV, setIsAtBottom]);

  // ── Message list (FlatList path A / custom-content path B) ────────────────

  const renderItemWrapped = useCallback(
    (info: { item: unknown; index: number }): React.ReactElement | null => {
      if (!renderItem) {
        return null;
      }
      const node = renderItem(info.item as T, info.index);
      return React.isValidElement(node) ? node : null;
    },
    [renderItem],
  );

  const keyExtractorWrapped = useCallback(
    (item: unknown, index: number) => {
      if (keyExtractor) {
        return keyExtractor(item as T, index);
      }
      return String(index);
    },
    [keyExtractor],
  );

  const listContentContainer = useMemo(
    () =>
      StyleSheet.flatten([
        // StickToBottom `pt-2 px-2` + Content `gap-4` + Messages `pb-4`
        styles.listContent,
        messagesContentContainerStyle,
      ]),
    [messagesContentContainerStyle],
  );

  // Task 29-c (open-freeze): same virtualization burst tuning as the live
  // chat-screen list (app/(chat)/index.tsx) — defaults front-load ~10
  // full-markdown rows into the open commit and queue ~21 viewports of rows
  // on the JS thread. Timing-only: data, keys, scroll stick behavior and
  // inverted={false} are unchanged. (NOTE: index.tsx currently renders its
  // own plain FlatList, so this shell list is dormant — the knobs are
  // mirrored here so an adoption inherits the fix.)
  const flatListElement = (
    <ReanimatedFlatList
      ref={listRef}
      data={(data ?? []) as readonly unknown[]}
      renderItem={renderItemWrapped}
      keyExtractor={keyExtractorWrapped}
      extraData={extraData}
      inverted={false}
      onScroll={scrollWorklet}
      onMomentumScrollEnd={handleMomentumEnd}
      onContentSizeChange={handleContentSizeChange}
      scrollEventThrottle={scrollEventThrottle}
      contentContainerStyle={listContentContainer}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={6}
      maxToRenderPerBatch={8}
      updateCellsBatchingPeriod={50}
      windowSize={9}
    />
  );

  const scrollViewElement = (
    <ScrollView
      onScroll={scrollWorklet}
      onMomentumScrollEnd={handleMomentumEnd}
      onContentSizeChange={handleContentSizeChange}
      scrollEventThrottle={scrollEventThrottle}
      contentContainerStyle={listContentContainer}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {messages}
    </ScrollView>
  );

  const messageList: React.ReactElement | null =
    data || renderItem ? flatListElement : messages != null ? scrollViewElement : null;

  // ── #intro (`mt-[16vh] max-w-2xl mx-auto text-center px-4`) ────────────────

  const intro = (
    <ScrollView
      contentContainerStyle={[
        styles.introContainer,
        { paddingTop: Math.round(windowHeight * 0.16) },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <FadeIn style={styles.introTitleBlock}>
        <View style={styles.introGlowHost}>
          <IntroGlow />
        </View>
        <GradientHeadline text={introTitle} isDark={isDark} />
      </FadeIn>
      <FadeIn delay={SUBTITLE_DELAY_MS}>
        <Text style={[styles.introSubtitle, { color: c.muted }]}>
          {introSubtitle}
        </Text>
      </FadeIn>
      <ExamplePrompts
        suggestions={suggestions && suggestions.length > 0 ? suggestions : EXAMPLE_PROMPTS}
        onSuggestionPress={onSuggestionPress}
        c={c}
        isDark={isDark}
      />
    </ScrollView>
  );

  return (
    // BaseChat root: `relative flex h-full w-full overflow-hidden`
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.root, { backgroundColor: c.background }, style]}
    >
      {/* _index.tsx header row: `flex h-12 shrink-0 items-center px-4 w-full` */}
      {header != null && <View style={styles.headerZone}>{header}</View>}

      {/* styles.Chat column: `flex flex-col flex-grow h-full` */}
      <View style={styles.chatColumn}>
        {isEmpty ? (
          intro
        ) : (
          <View style={styles.messagesZone}>
            {/* StickToBottom → ScrollShadow (mobile): pt-2 px-2 message scroll area */}
            {messageList != null && (
              <ScrollShadow
                size={scrollShadowSize}
                style={styles.scrollShadow}
                LinearGradientComponent={SvgLinearGradientShim}
              >
                {messageList}
              </ScrollShadow>
            )}
            {/* BaseChat <ScrollToBottom />: rendered while `!isAtBottom` */}
            {!isAtBottom && messageList != null && (
              <ScrollToBottomPill c={c} onPress={() => scrollToBottom(true)} />
            )}
          </View>
        )}

        {/* Prompt zone: `my-auto flex flex-col gap-2 w-full max-w-chat mx-auto
            z-prompt mb-6 (+ sticky bottom-2 when chatStarted)` */}
        <View
          pointerEvents="box-none"
          style={[
            styles.promptZone,
            {
              paddingBottom: isEmpty ? PROMPT_ZONE_BOTTOM_IDLE : PROMPT_ZONE_BOTTOM_STARTED,
            },
            composerContainerStyle,
          ]}
        >
          {alerts != null && <View style={styles.alertsRow}>{alerts}</View>}
          {composer}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

// ─── Styles (BaseChat structural values → RN) ────────────────────────────────

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    overflow: 'hidden',
  },
  // `flex h-12 shrink-0 items-center px-4 w-full`
  headerZone: {
    height: 48,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    width: '100%',
  },
  // styles.Chat: `flex flex-col flex-grow h-full`
  chatColumn: {
    flex: 1,
    flexDirection: 'column',
  },
  // StickToBottom zone wrapper
  messagesZone: {
    flex: 1,
  },
  scrollShadow: {
    flex: 1,
  },
  // StickToBottom `pt-2 px-2` + Content `gap-4` + Messages `pb-4`
  listContent: {
    paddingTop: MESSAGES_PADDING.top,
    paddingHorizontal: MESSAGES_PADDING.horizontal,
    paddingBottom: MESSAGES_PADDING.bottom,
    gap: MESSAGE_GAP,
    flexGrow: 1,
  },
  // Prompt zone (see comment at usage)
  promptZone: {
    flexDirection: 'column',
    gap: PROMPT_ZONE_GAP,
    paddingHorizontal: 8, // px-2, aligned with the messages column
  },
  alertsRow: {
    flexDirection: 'column',
    gap: PROMPT_ZONE_GAP,
  },
  // #intro
  introContainer: {
    alignItems: 'center',
    paddingHorizontal: 16, // px-4
    paddingBottom: 24,
    flexGrow: 1,
  },
  // `relative mb-4 animate-fade-in` (title block with glow behind)
  introTitleBlock: {
    alignItems: 'center',
    marginBottom: 16, // mb-4
  },
  introGlowHost: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glow: {},
  // Svg host for the gradient headline (max-w-2xl on web → full width here)
  headlineSvg: {
    width: '100%',
    height: 44,
  },
  // `text-md mb-6` (small viewport)
  introSubtitle: {
    fontSize: 16,
    lineHeight: 24,
    textAlign: 'center',
    marginBottom: 24, // mb-6
  },
  // ExamplePrompts: `relative w-full max-w-3xl mx-auto mt-8`
  examples: {
    width: '100%',
    alignItems: 'center',
    marginTop: 32, // mt-8
  },
  // `flex items-center justify-center gap-2 mb-4`
  examplesDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8, // gap-2
    marginBottom: 16, // mb-4
  },
  // `text-[11px] font-medium uppercase tracking-wider text-…textSecondary/60`
  examplesDividerLabel: {
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.6,
  },
  // `flex flex-wrap justify-center gap-2`
  examplesRow: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8, // gap-2
  },
  // `inline-flex items-center gap-1.5 border rounded-full px-3.5 py-1.5 text-xs font-medium`
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6, // gap-1.5
    borderWidth: 1,
    borderRadius: 999, // rounded-full
    paddingHorizontal: 14, // px-3.5
    paddingVertical: 6, // py-1.5 (+ hitSlop → ≥44px touch target)
  },
  // `text-xs font-medium text-…textSecondary`
  chipLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    flexShrink: 1,
    maxWidth: 280,
  },
  // ScrollToBottom pill: `rounded-lg px-1.5 py-0.5 … bg-depth-2 border … text-sm`
  scrollPill: {
    position: 'absolute',
    bottom: 8,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8, // rounded-lg
    paddingHorizontal: 12,
    minHeight: 44, // RULES.md touch target
    // shadow: tokens dropdownShadow idiom
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  scrollPillText: {
    fontSize: 14, // text-sm
  },
  scrollPillIcon: {
    fontSize: 14,
    lineHeight: 16,
  },
});
