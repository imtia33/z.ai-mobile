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
 *   · icon `w-3.5` (14dp); active = --primary #0d9fff, inactive = --muted-foreground
 *     (#737373 light / #a3a3a3 dark)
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
 * ─── End-of-animation glitch — ROOT CAUSE + FIX ───────────────────────────
 * Symptom (user report): the morph played fine but at the very end the pill
 * "got expanded a bit suddenly and collapsed to original width".
 *
 * Cause: the pill retargeted from LIVE onLayout metrics. While the labels
 * expand/collapse, every option's layout changes each frame; each metrics
 * update re-ran the effect and RESTARTED withSpring toward a mid-flight
 * width/x (velocity reset to 0 every time). The last measurements always
 * arrived AFTER the label springs had settled, so the pill made a final
 * catch-up jump (sudden expansion) and then settled back (collapse).
 * framer-motion `layoutId` never does this — it measures the FINAL layout
 * once and runs ONE spring.
 *
 * Fix (layoutId semantics, analytic targets — no chasing):
 *   · labelW[v] — natural label width, measured off-flow (stable per font).
 *   · baseW[v]  — option width with its label collapsed. Valid whenever the
 *     option is inactive, or before its label opens at mount (first layout
 *     pass has clip width 0) — collapsed widths never change otherwise.
 *   · On selection change the FINAL geometry is computed once, in measured
 *     space (convention-free):
 *         wT = baseW[sel] + labelW[sel] + LABEL_MARGIN
 *         xT = metrics[sel].x + Σ_{j<sel} (baseW[j] − metrics[j].width)
 *     (the Σ subtracts the collapse delta of every option before the target
 *     — only the previously-active option shrinks; exact even for rapid taps
 *     mid-flight: final = current + (final − current) per contributor).
 *   · ONE withSpring per selection change; metrics live in refs so mid-flight
 *     layout ticks can NEVER re-render or retrigger the effect.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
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

/** Amplify smoothSpring — verbatim physics (mass defaults to 1 in both libs). */
const SPRING = { stiffness: 160, damping: 24, mass: 1 } as const;
/** Amplify label marginLeft when expanded (ml-1.5 → 6). */
const LABEL_MARGIN = 6;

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

const ACCENT = '#0d9fff'; // --primary, both themes
const LIGHT = {
  track: '#f7f7f7', // --muted oklch(0.97 0 0)
  border: '#e5e5e5', // --border oklch(0.922 0 0)
  mutedFg: '#737373', // --muted-foreground oklch(0.556 0 0)
  pill: '#ffffff',
};
const DARK = {
  track: '#333333', // --muted oklch(0.269 0 0)
  border: '#333333', // --border oklch(0.269 0 0)
  mutedFg: '#a3a3a3', // --muted-foreground oklch(0.708 0 0)
  pill: 'rgba(63,63,70,0.5)', // zinc-700/50
};

export function WorkbenchSlider<V extends string>({
  selected,
  options,
  onSelect,
}: WorkbenchSliderProps<V>) {
  const isDark = useColorScheme() === 'dark';
  const palette = isDark ? DARK : LIGHT;

  // ── Geometry (refs — mid-flight layout ticks never re-render/retrigger) ──
  /** Latest measured {x, width} per option (transient during animations). */
  const metricsRef = useRef<Partial<Record<string, OptionMetrics>>>({});
  /** Collapsed (label-hidden) width per option — stable while inactive. */
  const baseWRef = useRef<Partial<Record<string, number>>>({});
  /** Natural label width per option — measured off-flow, stable per font. */
  const labelWRef = useRef<Partial<Record<string, number>>>({});
  /** Bumps when a measurement first becomes known → retries the mount snap. */
  const [geoVersion, setGeoVersion] = useState(0);

  const pillX = useSharedValue(0);
  const pillW = useSharedValue(0);
  const pillOpacity = useSharedValue(0);
  /** Mount placement done (snap, not spring — framer renders layoutId in place). */
  const snappedRef = useRef(false);
  /** Dedupe: never restart a spring toward the same target. */
  const lastTargetRef = useRef('');

  /**
   * FINAL pill geometry for `sel` — computed analytically from the pre-tap
   * snapshot; independent of any mid-flight layout. Null until measurable.
   */
  const finalGeometry = useCallback(
    (sel: string): OptionMetrics | null => {
      const order: string[] = options.map((o) => o.value);
      const selIndex = order.indexOf(sel);
      if (selIndex < 0) return null;
      const selMetrics = metricsRef.current[sel];
      const selBase = baseWRef.current[sel];
      const selLabel = labelWRef.current[sel];
      if (!selMetrics || selBase == null || selLabel == null) return null;
      let x = selMetrics.x;
      for (let j = 0; j < selIndex; j++) {
        const base = baseWRef.current[order[j]];
        const cur = metricsRef.current[order[j]];
        if (base == null || !cur) return null;
        x += base - cur.width; // collapse delta of every option before the target
      }
      return { x, width: selBase + selLabel + LABEL_MARGIN };
    },
    [options],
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

  const onOptionLayout = useCallback((value: string, isActiveNow: boolean) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    metricsRef.current[value] = { x, width };
    // baseW is the COLLAPSED width: valid while the option is inactive, or
    // before its label opens (the mount-active option's first layout pass has
    // clip width 0). Once active with a known label, the width is expanded —
    // never record it.
    if (!isActiveNow || labelWRef.current[value] == null) {
      const prev = baseWRef.current[value];
      if (prev == null || Math.abs(prev - width) > 0.5) {
        baseWRef.current[value] = width;
        setGeoVersion((v) => v + 1); // first record → retry mount snap
      }
    }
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
          onSelect={() => onSelect(option.value)}
          onLayout={onOptionLayout(option.value, option.value === selected)}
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
  /** Pre-bound to the option's value by WorkbenchSlider. */
  onSelect: () => void;
  onLayout: (e: LayoutChangeEvent) => void;
  /** Report the natural label width up to the slider's geometry model. */
  onLabelMeasure: (value: string, width: number) => void;
}

function OptionButton({
  value,
  label,
  icon,
  isActive,
  mutedFg,
  onSelect,
  onLayout,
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
    color: interpolateColor(colorPhase.value, [0, 1], [mutedFg, ACCENT]),
  }));

  const labelTextStyle = useAnimatedStyle(() => ({
    color: interpolateColor(colorPhase.value, [0, 1], [mutedFg, ACCENT]),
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
      onLayout={onLayout}
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected: isActive }}
      style={styles.option}
    >
      {/* Icon — 14dp (w-3.5), color transition-colors duration-200 */}
      <AnimatedIcon style={iconStyle} name={icon} size={14} />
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
    gap: 4, // gap-1
    padding: 2, // p-0.5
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
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowRadius: 3, // 0 1px 3px rgba(0,0,0,0.06) (+ 0 1px 1px 4%, folded)
  },
  option: {
    height: 32, // h-8
    paddingHorizontal: 10, // px-2.5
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
