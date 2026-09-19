/**
 * WorkbenchSlider.tsx — RN port of Amplify `app/components/ui/Slider.tsx`
 * (the exact slider Amplify's Header renders for the workbench Code | Preview
 * toggle; the Render tab is intentionally NOT ported — user directive).
 *
 * Faithful property map (Amplify → RN):
 *   · container `inline-flex gap-1 p-0.5 rounded-full border` bg=depth-3
 *     (--muted) + inset shadow — RN has no inset shadows and the shadow is
 *     2% opacity: visually omitted (noted, not approximated elsewhere)
 *   · option button `h-8 px-2.5 rounded-full` (32dp tall, 10dp side padding)
 *   · icon `w-3.5` (14dp); active = --primary (t.chatAccent), inactive = --muted-foreground
 *     (t.muted — scheme-aware)
 *   · active pill: Amplify's framer-motion `layoutId` morph — one absolute
 *     pill animating x + width between options with the SAME spring physics:
 *     `{ stiffness: 160, damping: 24 }` (Amplify: "Slower, elegant luxury
 *     spring physics for a deliberate premium transition"); bg white (light)
 *     / zinc-700/50 (dark), shadow `0 1px 3px rgba(0,0,0,0.06), 0 1px 1px rgba(0,0,0,0.04)`
 *   · label (active only): width 0→auto, opacity 0→1, marginLeft 0→6 with the
 *     same spring; `text-[10px] font-semibold tracking-wide uppercase` in
 *     --primary (text-[10px] → 10, tracking-wide → 0.25px @ 10px)
 *   · transition-colors duration-200 → icon/label colors interpolate 200ms
 *
 * Reanimated drives x/width/opacity/color on the UI thread — the RN
 * equivalent of the framer layoutId morph. No LayoutAnimation, no CSS.
 *
 * ─── Morph glitch (expand-then-collapse) — ROOT CAUSE + FIX ───────────────
 * Symptom (user report): on a switch the pill "suddenly expands in 2 sides
 * and then collapses to the required width".
 *
 * Cause: the pill retargeted from LIVE onLayout metrics. During a switch the
 * previous option's label collapses (spring), so its option width is
 * transient for every animation frame — yet it was recorded as the
 * "collapsed" base width (the !isActiveNow gate is true for the WHOLE
 * collapse), and each record bumped geoVersion → re-render → the target
 * effect re-ran with polluted inputs → the dedupe key changed → withSpring
 * RESTARTED mid-flight (velocity 0) toward the option's current mid-flight
 * box. The pill overshot far past the final box and only settled once the
 * label spring ended — bloat out, then collapse back.
 * framer-motion `layoutId` never does this: it measures the FINAL layout
 * once and runs ONE spring.
 *
 * Fix — every geometry input is animation-immutable, so the computed target
 * is exact, stable, and identical whenever it is recomputed:
 *   · baseW[v] = iconW[v] + 2·OPTION_PAD — the ICON's layout is constant
 *     whether its option is active or not (only the label animates), so it
 *     can be measured at ANY time with no transition pollution.
 *   · labelW[v] — natural label width from the off-flow measurer (stable).
 *   · Final box = pure arithmetic over STYLE CONSTANTS (no live layout):
 *       wT = baseW[sel] + labelW[sel] + LABEL_MARGIN
 *       xT = TRACK_PAD + Σ_{j<sel} (baseW[j] + GAP)
 *     (final layout = every option collapsed except the selection expanded —
 *     exactly the state the label springs converge to). Exact even for rapid
 *     mid-flight taps: inputs never depend on the animation state.
 *   · Measurements bump geoVersion only on FIRST record (mount); mid-flight
 *     there are ZERO state updates → the effect runs exactly once per
 *     selection change — one spring, no retargets. And if it ever re-runs,
 *     the recomputed target is IDENTICAL (dedupe key equal) → still no
 *     restart. Idempotent — the actual layoutId contract.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  resolveScheme,
  theme,
  type ColorPalette,
  type SchemeName,
} from '@/constants/tokens';


/** Amplify smoothSpring — verbatim physics (mass defaults to 1 in both libs). */
const SPRING = { stiffness: 160, damping: 24, mass: 1 } as const;
/** Amplify label marginLeft when expanded (ml-1.5 → 6). */
const LABEL_MARGIN = 6;
/** Track `p-0.5`. */
const TRACK_PAD = 2;
/** Track `gap-1`. */
const GAP = 4;
/** Option `px-2.5`. */
const OPTION_PAD = 10;

export interface SliderOption<V extends string> {
  value: V;
  label: string;
  /** MaterialCommunityIcons glyph name (Amplify passes a phosphor icon component). */
  icon: string;
}

interface WorkbenchSliderProps<V extends string> {
  selected: V;
  options: readonly SliderOption<V>[];
  onSelect: (value: V) => void;
}

interface OptionMetrics {
  x: number;
  width: number;
}

/** Slider colors — one source derived from the sanctioned theme tokens (the
 *  old LIGHT/DARK hex tables are gone; both schemes read the same keys). */
interface SliderColors {
  track: string;
  border: string;
  mutedFg: string;
  pill: string;
}

function deriveColors(scheme: SchemeName, t: ColorPalette): SliderColors {
  return {
    track: t.surfaceTertiary, // --muted
    border: t.border,
    mutedFg: t.muted, // --muted-foreground
    // Dark zinc-700/50 parity: the segment fill at 50% alpha; light keeps the
    // opaque segment pill.
    pill: scheme === 'dark' ? `${t.segment}80` : t.segment,
  };
}

export function WorkbenchSlider<V extends string>({
  selected,
  options,
  onSelect,
}: WorkbenchSliderProps<V>) {
  const scheme = resolveScheme(useColorScheme());
  const isDark = scheme === 'dark';
  const t = theme(scheme);
  // Stable per scheme — the animated styles read these strings, so the
  // interpolateColor inputs never churn between frames.
  const palette = useMemo(() => deriveColors(scheme, t), [scheme, t]);

  // ── Geometry — animation-immutable inputs ONLY ────────────────────────────
  /** Icon width per option (constant — the icon never animates). */
  const iconWRef = useRef<Partial<Record<string, number>>>({});
  /** Natural label width per option — measured off-flow, stable per font. */
  const labelWRef = useRef<Partial<Record<string, number>>>({});
  /** Bumps when a measurement FIRST becomes known → retries the mount snap. */
  const [geoVersion, setGeoVersion] = useState(0);

  const pillX = useSharedValue(0);
  const pillW = useSharedValue(0);
  const pillOpacity = useSharedValue(0);
  /** Mount placement done (snap, not spring — framer renders layoutId in place). */
  const snappedRef = useRef(false);
  /** Dedupe: never restart a spring toward the same target. */
  const lastTargetRef = useRef('');

  /** Collapsed option width (label hidden) — icon + horizontal padding. */
  const collapsedW = useCallback(
    (value: string): number | null => {
      const iconW = iconWRef.current[value];
      return iconW == null ? null : iconW + 2 * OPTION_PAD;
    },
    [],
  );

  /**
   * FINAL pill geometry for `sel` — pure arithmetic over animation-immutable
   * inputs and style constants (framer layoutId semantics: measure the final
   * layout once, spring once). Null until measurable.
   */
  const finalGeometry = useCallback(
    (sel: string): OptionMetrics | null => {
      const order: string[] = options.map((o) => o.value);
      const selIndex = order.indexOf(sel);
      if (selIndex < 0) return null;
      const selBase = collapsedW(sel);
      const selLabel = labelWRef.current[sel];
      if (selBase == null || selLabel == null) return null;
      let x = TRACK_PAD;
      for (let j = 0; j < selIndex; j++) {
        const base = collapsedW(order[j]);
        if (base == null) return null;
        x += base + GAP;
      }
      return { x, width: selBase + selLabel + LABEL_MARGIN };
    },
    [options, collapsedW],
  );

  useEffect(() => {
    const target = finalGeometry(selected);
    if (!target) return; // geometry not ready yet — geoVersion bump retries
    const key = `${selected}:${target.x.toFixed(1)}:${target.width.toFixed(1)}`;
    if (key === lastTargetRef.current) return; // same target — never restart
    lastTargetRef.current = key;
    if (!snappedRef.current) {
      // Mount: place instantly + fade in (no morph for the initial render).
      snappedRef.current = true;
      pillX.value = target.x;
      pillW.value = target.width;
      pillOpacity.value = withTiming(1, { duration: 80 });
      return;
    }
    // ONE spring per selection change — the layoutId morph.
    pillX.value = withSpring(target.x, SPRING);
    pillW.value = withSpring(target.width, SPRING);
  }, [selected, geoVersion, finalGeometry, pillX, pillW, pillOpacity]);

  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pillX.value }],
    width: pillW.value,
    opacity: pillOpacity.value,
  }));

  /** Icon intake — width is constant (never animates), so this is recorded
   *  once and never polluted by a label expand/collapse in flight. */
  const onIconMeasure = useCallback((value: string) => (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    const prev = iconWRef.current[value];
    iconWRef.current[value] = w;
    if (prev == null) setGeoVersion((v) => v + 1); // first record only
  }, []);

  /** labelW intake (measurer lives in OptionButton, state lives here). */
  const onLabelMeasure = useCallback((value: string, width: number) => {
    const prev = labelWRef.current[value];
    if (prev != null && Math.abs(prev - width) < 0.5) return;
    labelWRef.current[value] = width;
    setGeoVersion((v) => v + 1);
  }, []);

  return (
    <View
      style={[styles.track, { backgroundColor: palette.track, borderColor: palette.border }]}
      accessibilityRole="tablist"
    >
      {/* Active pill — one shared element morphing between options (layoutId) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.pill,
          { backgroundColor: palette.pill },
          isDark ? { elevation: 1 } : { shadowOpacity: 0.06, elevation: 1 },
          pillStyle,
        ]}
      />
      {options.map((option) => (
        <OptionButton
          key={option.value}
          value={option.value}
          label={option.label}
          icon={option.icon}
          isActive={option.value === selected}
          mutedFg={palette.mutedFg}
          accent={t.chatAccent}
          onSelect={() => onSelect(option.value)}
          onIconMeasure={onIconMeasure(option.value)}
          onLabelMeasure={onLabelMeasure}
        />
      ))}
    </View>
  );
}

interface OptionButtonProps {
  value: string;
  label: string;
  icon: string;
  isActive: boolean;
  mutedFg: string;
  /** Active accent — t.chatAccent (identical in both schemes). */
  accent: string;
  /** Pre-bound to the option's value by WorkbenchSlider. */
  onSelect: () => void;
  /** Report the icon's width up to the slider's geometry model. */
  onIconMeasure: (e: LayoutChangeEvent) => void;
  /** Report the natural label width up to the slider's geometry model. */
  onLabelMeasure: (value: string, width: number) => void;
}

function OptionButton({
  value,
  label,
  icon,
  isActive,
  mutedFg,
  accent,
  onSelect,
  onIconMeasure,
  onLabelMeasure,
}: OptionButtonProps) {
  // Label expand/collapse (Amplify Text Expand/Collapse Animation) — the
  // natural label width is measured once off-flow (state), then the visible
  // wrapper springs width 0 ↔ measured with the same luxury spring. Shared
  // values are only ever written INSIDE the effect (react-hooks/immutability).
  const [naturalW, setNaturalW] = useState(0);
  const targetW = useSharedValue(0);
  const labelOpacity = useSharedValue(isActive ? 1 : 0);
  const labelMargin = useSharedValue(isActive ? LABEL_MARGIN : 0);
  const colorPhase = useSharedValue(isActive ? 1 : 0); // 0 = mutedFg, 1 = accent
  // interpolateColor inputs — memoized so the worklet's color array is stable
  // between renders (rebuilt only when the token strings change).
  const colorInputs = useMemo(() => [mutedFg, accent], [mutedFg, accent]);

  useEffect(() => {
    targetW.value = withSpring(isActive ? naturalW : 0, SPRING);
    labelOpacity.value = withSpring(isActive ? 1 : 0, SPRING);
    labelMargin.value = withSpring(isActive ? LABEL_MARGIN : 0, SPRING);
    colorPhase.value = withTiming(isActive ? 1 : 0, { duration: 200 });
  }, [isActive, naturalW, targetW, labelOpacity, labelMargin, colorPhase]);

  const labelStyle = useAnimatedStyle(() => ({
    width: targetW.value,
    opacity: labelOpacity.value,
    marginLeft: labelMargin.value,
  }));

  const iconStyle = useAnimatedStyle(() => ({
    color: interpolateColor(colorPhase.value, [0, 1], colorInputs),
  }));

  const labelTextStyle = useAnimatedStyle(() => ({
    color: interpolateColor(colorPhase.value, [0, 1], colorInputs),
  }));

  const measureLabel = useCallback(
    (e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      onLabelMeasure(value, w);
      setNaturalW((prev) => (Math.abs(prev - w) < 0.5 ? prev : w));
    },
    [onLabelMeasure, value],
  );

  return (
    <Pressable
      onPress={onSelect}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: isActive }}
      style={styles.option}
    >
      {/* Icon — 14dp (w-3.5), color transition-colors duration-200; its layout
          is measured here because it NEVER animates (stable geometry anchor) */}
      <AnimatedIcon style={iconStyle} name={icon} size={14} onLayout={onIconMeasure} />
      {/* Label — active-only text, width spring 0 ↔ natural (overflow hidden) */}
      <Animated.View style={[styles.labelClip, labelStyle]}>
        <Animated.Text style={[styles.labelText, labelTextStyle]} numberOfLines={1}>
          {label}
        </Animated.Text>
      </Animated.View>
      {/* Off-flow measurer: the natural label width (text-[10px] uppercase) */}
      <Text style={styles.labelMeasure} onLayout={measureLabel}>
        {label}
      </Text>
    </Pressable>
  );
}

const AnimatedIcon = Animated.createAnimatedComponent(Icon);

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: GAP, // gap-1
    padding: TRACK_PAD, // p-0.5
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: 'center',
    // Amplify: shadow-[inset_0_1px_2px_rgba(0,0,0,0.02)] — inset shadows do
    // not exist in RN; at 2% black it is invisible, intentionally omitted.
  },
  pill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
    shadowColor: '#000', // leaf: dropdownShadow idiom (sanctioned shadow color)
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3, // 0 1px 3px rgba(0,0,0,0.06) (+ 0 1px 1px 4%, folded)
  },
  option: {
    height: 32, // h-8
    paddingHorizontal: OPTION_PAD, // px-2.5
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelClip: {
    overflow: 'hidden',
    justifyContent: 'center',
    minWidth: 0,
  },
  labelText: {
    fontSize: 10, // text-[10px]
    fontWeight: '600', // font-semibold
    textTransform: 'uppercase',
    letterSpacing: 0.25, // tracking-wide @ 10px
  },
  labelMeasure: {
    position: 'absolute',
    opacity: 0,
    fontSize: 10,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.25,
  },
});
