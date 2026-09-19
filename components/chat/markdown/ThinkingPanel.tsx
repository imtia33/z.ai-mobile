/**
 * ThinkingPanel — z.ai web thinking-chain block, 1:1 visual port of the
 * captured web HTML (thoughtblockidea.txt, origin/main b4b9983):
 *
 *   <div class="w-full thinking-chain-container my-4" data-direct="false">
 *     <button class="flex items-center gap-1 pl-1 text-[#0D0D0D] dark:text-[#fff]/30"> <!-- leaf: quoted capture -->
 *       [sparkle svg 16 · text-text-tertiary]
 *       <span class="text-sm text-text-tertiary capitalize">Thought Process</span>
 *       [chevron svg 16 · transition-transform]
 *     </button>
 *     <div class="w-full overflow-hidden h-auto mb-4">
 *       <div class="w-full max-h-[306px] overflow-y-auto scrollbar-none">
 *         <div class="thinking-block w-full flex pl-1 gap-2 max-w-4/5">
 *           <div class="flex flex-col items-center mx-2">
 *             <div class="min-h-2.5 flex-1 w-[1px] border-l border-[#0d0d0d]/12 dark:border-[#fff]/12"/> <!-- leaf: quoted capture -->
 *           </div>
 *           <blockquote class="text-sm leading-6 text-black/40 dark:text-white/40">…md…</blockquote>
 *         </div>
 *       </div>
 *     </div>
 *   </div>
 *
 * NO card/surface — the chain flows inline under the message exactly like
 * the web (user directive: "the thought process should not be in a card").
 * Header + chevron are the web's exact stroke SVGs (react-native-svg).
 * (The hexes quoted in the capture above are leaf: verbatim provenance of
 * the web classes — the runtime colors read theme(scheme) tokens.)
 *
 * CRASH FIX (this file previously caused `stod: no conversion`
 * CppExceptions on Android — app died on toggle/close + scroll): the old
 * chevron animated `rotate` through a template literal wrapping withTiming
 * — `${withTiming(x)}deg` stringifies the Reanimated animation object to
 * "[object Object]" and the UI thread dies parsing it on the next
 * non-layout flush (any scroll event). The rotation now goes through
 * useDerivedValue → numeric `.value` → template literal of a REAL number
 * (the documented Reanimated pattern).
 *
 * Behavior (Task 32 override of the old web h8 semantics): COLLAPSED while
 * streaming — the user explicitly asked "while tokens are being streamed for
 * reasoning tokens lets not keep it open... so that it does not take render
 * cost, but when we open it should stream and render as well". Tapping open
 * renders the live stream; a manual toggle sticks. Collapsed + done shows
 * the header chrome only (no reasoning leak — Task 31). While collapsed,
 * every flush runs remend+parse in the BACKGROUND (prewarm effect below)
 * so the tap-open mounts pre-parsed blocks instantly — no 2-3s freeze.
 *
 * [CHAIN] `steps` renders multiple reasoning blocks as contiguous rail rows
 * inside ONE panel (web thinking_chain_container chain-grouping).
 *
 * [LEGACY] `content` renders a single step (thinkingContent / <details
 * type="reasoning"> tokens; "code_interpreter" → Analyzing/Analyzed labels).
 *
 * Shimmer is exported for the shared pending row in ChatMessageBubble.
 */
import React, { memo, useEffect, useMemo, useState } from 'react';
import {
  Animated,
  InteractionManager,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Reanimated, {
  Easing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from 'react-native-reanimated';

import { MarkdownRenderer, prewarmMarkdownPipeline } from './MarkdownRenderer';

import { theme, resolveScheme } from '@/constants/tokens';

// ─── Shimmer (ai-elements/shimmer.tsx — pulse opacity loop) ──────────────

export interface ShimmerProps {
  duration?: number; // seconds, default 2 (tailwind animate-pulse)
  children: React.ReactNode;
}

export const Shimmer = memo(({ duration = 2, children }: ShimmerProps) => {
  // Stable Animated.Value via state initializer — the react-hooks compiler
  // forbids reading/writing ref .current during render, and a sharedValue
  // write would trip react-hooks/immutability. useState(() => …) creates
  // the driver exactly once; the effect only calls its methods.
  const [opacity] = useState(() => new Animated.Value(0.5));

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: (duration * 1000) / 2, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.5, duration: (duration * 1000) / 2, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, [opacity, duration]);

  return <Animated.Text style={{ opacity }}>{children}</Animated.Text>;
});

Shimmer.displayName = 'Shimmer';

// ─── Web-exact icons (thoughtblockidea.txt header SVGs) ──────────────────

/** The 8 stroke paths of the web sparkle/bulb thinking icon (svg0). */
const SPARKLE_PATHS = [
  'M8 11.9999V3.33325',
  'M10 8.66667C9.4232 8.49806 8.91656 8.14708 8.556 7.66633C8.19544 7.18558 8.00036 6.60094 8 6C7.99964 6.60094 7.80456 7.18558 7.444 7.66633C7.08344 8.14708 6.5768 8.49806 6 8.66667',
  'M11.732 4.33334C11.8854 4.06767 11.9756 3.77026 11.9957 3.46414C12.0158 3.15801 11.9652 2.85137 11.8478 2.56794C11.7304 2.2845 11.5494 2.03187 11.3187 1.82959C11.0881 1.62731 10.814 1.4808 10.5176 1.4014C10.2213 1.322 9.91069 1.31183 9.6098 1.37168C9.30891 1.43154 9.02583 1.55981 8.78244 1.74657C8.53906 1.93333 8.3419 2.17358 8.20623 2.44873C8.07055 2.72388 7.99999 3.02656 8 3.33334C8.00001 3.02656 7.92945 2.72388 7.79377 2.44873C7.6581 2.17358 7.46094 1.93333 7.21756 1.74657C6.97417 1.55981 6.69109 1.43154 6.3902 1.37168C6.08931 1.31183 5.77868 1.322 5.48236 1.4014C5.18603 1.4808 4.91193 1.62731 4.68129 1.82959C4.45064 2.03187 4.26961 2.2845 4.15222 2.56794C4.03483 2.85137 3.98421 3.15801 4.00429 3.46414C4.02436 3.77026 4.11459 4.06767 4.268 4.33334',
  'M11.998 3.41675C12.3899 3.51751 12.7537 3.70611 13.0619 3.96829C13.3701 4.23046 13.6146 4.55933 13.7768 4.92998C13.9391 5.30063 14.0149 5.70334 13.9985 6.10762C13.982 6.5119 13.8738 6.90714 13.682 7.26341',
  'M12 11.9999C12.587 11.9999 13.1576 11.8062 13.6233 11.4488C14.089 11.0915 14.4238 10.5905 14.5757 10.0235C14.7276 9.45645 14.6882 8.85516 14.4636 8.31284C14.239 7.77051 13.8417 7.31745 13.3333 7.02393',
  'M13.3112 11.6553C13.3579 12.0168 13.33 12.384 13.2292 12.7343C13.1285 13.0846 12.957 13.4105 12.7253 13.6919C12.4937 13.9733 12.2068 14.2043 11.8824 14.3704C11.5579 14.5366 11.2029 14.6346 10.8392 14.6582C10.4755 14.6818 10.1107 14.6306 9.76758 14.5077C9.42441 14.3848 9.11008 14.1929 8.844 13.9438C8.57791 13.6947 8.36572 13.3937 8.22053 13.0593C8.07533 12.725 8.00022 12.3644 7.99984 11.9999C7.99945 12.3644 7.92434 12.725 7.77914 13.0593C7.63395 13.3937 7.42176 13.6947 7.15568 13.9438C6.88959 14.1929 6.57526 14.3848 6.23209 14.5077C5.88893 14.6306 5.52422 14.6818 5.16049 14.6582C4.79675 14.6346 4.44172 14.5366 4.11732 14.3704C3.79291 14.2043 3.50602 13.9733 3.27436 13.6919C3.0427 13.4105 2.87119 13.0846 2.77043 12.7343C2.66966 12.384 2.64178 12.0168 2.6885 11.6553',
  'M4.00005 11.9999C3.41304 11.9999 2.84245 11.8062 2.37676 11.4488C1.91106 11.0915 1.57629 10.5905 1.42436 10.0235C1.27243 9.45645 1.31184 8.85516 1.53646 8.31284C1.76108 7.77051 2.15837 7.31745 2.66671 7.02393',
  'M4.00212 3.41675C3.61025 3.51751 3.24645 3.70611 2.93827 3.96829C2.63009 4.23046 2.38561 4.55933 2.22335 4.92998C2.06108 5.30063 1.98529 5.70334 2.00171 6.10762C2.01813 6.5119 2.12633 6.90714 2.31812 7.26341',
];

function SparkleIcon({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
      {SPARKLE_PATHS.map((d, i) => (
        <Path key={i} d={d} stroke={color} strokeWidth={1.33} strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </Svg>
  );
}

/** Web chevron (svg1): M4 6L8 10L12 6 — rotates 180° when open. */
const CHEVRON_PATH = 'M4 6L8 10L12 6';

function ChevronIcon({ color }: { color: string }) {
  return (
    <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
      <Path d={CHEVRON_PATH} stroke={color} strokeWidth={1.33} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// ─── ThinkingPanel (web thinking-chain) ──────────────────────────────────

export interface ThinkingPanelProps {
  /** Single reasoning text (legacy path — becomes the only rail step). */
  content?: string;
  /** Multiple reasoning blocks chain-grouped into one panel (web
   *  thinking_chain_container — contiguous rail rows, one header). */
  steps?: string[];
  /** The enclosing assistant message is still streaming — panel is forced
   *  open (unless the user toggled) and the header shimmers. */
  isStreaming?: boolean;
  /** Legacy details-token family ("code_interpreter" → Analyzing/Analyzed). */
  variant?: 'reasoning' | 'code_interpreter';
}

/** First non-empty line, markdown decorations stripped — REMOVED from the
 *  collapsed header per user report ("I can partially see the reasoning
 *  contents when collapsed — I want it visible ONLY in opened mode"): the
 *  first-line preview WAS reasoning content leaking into the collapsed
 *  state. Collapsed now renders header chrome only. */

const CHEVRON_TIMING = { duration: 200, easing: Easing.out(Easing.cubic) };

function ThinkingPanelImpl({ content, steps, isStreaming = false, variant = 'reasoning' }: ThinkingPanelProps) {
  const scheme = resolveScheme(useColorScheme()); // Rule 5: dark-first default
  const c = theme(scheme);

  // Task 32 (user: "while tokens are being streamed for reasoning tokens
  // lets not keep it open... but when we open it should stream and render as
  // well"): the panel is ALWAYS collapsed by default — during streaming
  // (zero render cost) and when done. A manual toggle opens it; an open
  // panel renders the live stream (streaming flows into the renderer).
  const [userOpen, setUserOpen] = useState(false);
  const isOpen = userOpen;

  const stepList = useMemo(() => {
    if (steps && steps.length > 0) return steps.filter((s) => typeof s === 'string' && s.length > 0);
    return typeof content === 'string' && content ? [content] : [];
  }, [steps, content]);

  // FLASH-OPEN prewarm (Task 32: "when I open a thought block I need to
  // wait like 2-3 seconds — make it like flash"): while the panel is
  // collapsed, every content flush runs remend+parse in the BACKGROUND
  // (after interactions settle) so the module parse cache already holds the
  // current content when the user taps. The open then mounts parsed blocks
  // directly — no parse, no remend, just element creation.
  useEffect(() => {
    if (isOpen || stepList.length === 0) return;
    const joined = stepList.join('\n\n');
    const handle = InteractionManager.runAfterInteractions(() => {
      prewarmMarkdownPipeline(joined, isStreaming);
    });
    return () => handle.cancel();
  }, [stepList, isStreaming, isOpen]);

  // CRASH-SAFE rotation: withTiming runs INSIDE useDerivedValue (numeric
  // target); the style worklet reads the numeric .value and only THEN
  // stringifies into "Ndeg". Never interpolate an animation object into a
  // string — that is what produced the stod: no conversion native crash.
  const chevronRotation = useDerivedValue(() => withTiming(isOpen ? 180 : 0, CHEVRON_TIMING));
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronRotation.value}deg` }],
  }));

  if (stepList.length === 0) return null;

  const label = isStreaming ? (
    <Shimmer duration={1}>
      <Text style={[styles.label, { color: c.elements.textTertiary }]}>
        {variant === 'code_interpreter' ? 'Analyzing...' : 'Thinking...'}
      </Text>
    </Shimmer>
  ) : (
    <Text style={[styles.label, { color: c.elements.textTertiary }]}>
      {variant === 'code_interpreter' ? 'Analyzed' : 'Thought Process'}
    </Text>
  );

  return (
    <View style={styles.root}>
      {/* Header — web: flex items-center gap-1 pl-1, sparkle + label + chevron */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isOpen ? 'Collapse thought process' : 'Expand thought process'}
        onPress={() => setUserOpen(!isOpen)}
        style={styles.trigger}
        hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
      >
        <SparkleIcon color={c.elements.textTertiary} />
        {label}
        {/* (collapsed first-line summary REMOVED — user: reasoning content
            must be visible only in the opened state) */}
        <Reanimated.View style={chevronStyle}>
          <ChevronIcon color={c.elements.textTertiary} />
        </Reanimated.View>
      </Pressable>

      {isOpen && (
        <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
          {/* web: w-full overflow-hidden h-auto mb-4 → max-h-[306px] scroll */}
          <View style={styles.content}>
            <ScrollView
              style={styles.scroll}
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.chain}
            >
              {stepList.map((step, i) => (
                // round-36 "reduce vertical line space": inter-step gap 12→6
                <View key={i} style={[styles.step, i > 0 && { marginTop: 6 }]}>
                  {/* rail — web: flex flex-col items-center mx-2 → 1px 12% line */}
                  <View style={styles.railCol}>
                    <View style={[styles.rail, { backgroundColor: `${c.foreground}1F` }]} />
                  </View>
                  {/* step body — web blockquote text-sm leading-6 black/40|white/40
                      via MarkdownRenderer variant="thought" */}
                  <View style={styles.stepBody}>
                    <MarkdownRenderer content={step} streaming={isStreaming} variant="thought" />
                  </View>
                </View>
              ))}
            </ScrollView>
          </View>
        </Reanimated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    // round-36 "reduce vertical line space": outer rhythm halved 4/8 → 2/4
    marginTop: 2,
    marginBottom: 4,
  },
  // button: flex items-center gap-1 pl-1 — 44pt touch target via hitSlop
  // (round-36 "reduce vertical line space": paddingVertical 6→3; hitSlop
  // 10 keeps the target — 26px row + 20px slop = 46pt)
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 4,
    paddingVertical: 3,
  },
  // span: text-sm leading-5
  label: {
    fontSize: 14,
    lineHeight: 20,
  },
  // web content wrapper: w-full overflow-hidden h-auto mb-4 — round-36
  // "reduce vertical line space" supersedes: marginBottom 16→8
  content: {
    marginBottom: 8,
  },
  // web: max-h-[306px] overflow-y-auto scrollbar-none
  scroll: {
    maxHeight: 306,
  },
  chain: {
    width: '100%',
  },
  // thinking-block: w-full flex pl-1 gap-2 — the web capture caps at
  // max-w-4/5, but the user overrode it ("thought block does not have full
  // width needs full width dont limit it") → full-bleed.
  step: {
    flexDirection: 'row',
    paddingLeft: 4,
    gap: 8,
  },
  // rail column: flex flex-col items-center mx-2
  railCol: {
    flexDirection: 'column',
    alignItems: 'center',
    marginHorizontal: 8,
  },
  // rail: min-h-2.5 flex-1 w-[1px] border-l (12% ink)
  rail: {
    minHeight: 10,
    flex: 1,
    width: 1,
  },
  stepBody: {
    flex: 1,
  },
});

export const ThinkingPanel = memo(
  ThinkingPanelImpl,
  (a, b) =>
    a.content === b.content &&
    a.steps === b.steps &&
    a.isStreaming === b.isStreaming &&
    a.variant === b.variant,
);
ThinkingPanel.displayName = 'ThinkingPanel';
