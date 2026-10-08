/**
 * TextShimmer — RN port of the Windows gradient-mask shimmer
 * (z.ai.windows/src/components/chat/TextShimmer.tsx, W3-SHIM / I18).
 *
 * Windows renders a moving highlight band masked by the glyphs
 * (`bg-clip-text` + `text-transparent` over a 250%-wide tiled two-layer
 * background panned linearly forever). RN has NO `background-clip: text` and
 * no glyph masking without `@react-native-masked-view/masked-view` (a new
 * dependency this port may not add), and a LinearGradient rect cannot be
 * clipped to glyph shapes natively — so the pan is restated in COLOR SPACE:
 *
 *   · the label is split into per-character nested <Text> children (nested
 *     text keeps the parent's single layout pass — kerning/wrapping are
 *     preserved, unlike a row of sibling Texts),
 *   · ONE linear shared phase sweeps 0→1 per period (the Windows `ease
 *     linear` + one-tile pan), each character reading it with a
 *     left-to-right positional offset — the wave front travels across the
 *     glyphs exactly like the Windows band (background-position 100% →
 *     −66.6667% pans the layer left→right),
 *   · the 11-d SEAMLESS-LOOP RULE is preserved structurally: color(phase 0)
 *     === color(phase 1) === base AND every character's local phase is taken
 *     modulo 1, so the withRepeat restart frame is pixel-identical to the
 *     frame before it — the sweep never visibly restarts.
 *
 * Windows' reduced-motion fallback (the legacy gentle opacity pulse) is
 * ported too via Reanimated's useReducedMotion().
 *
 * Repo worklet conventions (A20 / WorkbenchSlider / ThinkingPanel): shared
 * values are written ONLY inside effects (react-hooks/immutability), colors
 * animate through interpolateColor on a numeric shared value (never a
 * stringified animation object — the `stod: no conversion` crash family), no
 * explicit 'worklet' directives (babel react-native-worklets/plugin marks
 * them), and every animation config is a module constant (wave-12 hardening:
 * a re-render can never hand Reanimated a fresh target).
 */
import React, { memo, useEffect, useMemo } from 'react';
import { Text, useColorScheme, type StyleProp, type TextStyle } from 'react-native';
import Reanimated, {
  Easing,
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import { resolveScheme } from '@/constants/tokens';

export interface TextShimmerProps {
  /** Status text (Windows contract: string only — every consumer renders
   *  inline running-text labels). */
  children: string;
  /** Seconds per full sweep across the text (Windows default 2). */
  duration?: number;
  /** Band-width tuning in ≈em (Windows default 2; --spread =
   *  children.length * spread on the gradient band). */
  spread?: number;
  /** Geometry only (fontSize/lineHeight/fontWeight…). COLOR IS OWNED by the
   *  shimmer (Windows: the className rides geometry, the zinc pair supplies
   *  the color) — a `color` in here is overridden. */
  style?: StyleProp<TextStyle>;
}

/* Windows zinc pair: --base-color #a1a1aa light / #71717a dark, highlight
 * --base-gradient-color #000 light / #fff dark. */
const PALETTE = {
  light: { base: '#a1a1aa', highlight: '#000000' },
  dark: { base: '#71717a', highlight: '#ffffff' },
} as const;

/* Linear sweep timing (Windows: ease linear) + the reduced-motion pulse
 * (Windows falls back to the legacy gentle opacity pulse). Module constants
 * so a re-render never restarts the infinite runs. */
const SWEEP_EASING = Easing.linear;
const PULSE_EASING = Easing.inOut(Easing.quad);

/** One character of the sweep — a separate component because hooks cannot
 *  live in a loop. Reads the SHARED phase (one driver for the whole label)
 *  with its own positional offset; memo'd on primitives + the stable
 *  SharedValue ref so streaming re-renders never rebuild it. */
const ShimmerChar = memo(function ShimmerChar({
  ch,
  phase,
  offset,
  band,
  base,
  highlight,
}: {
  ch: string;
  phase: SharedValue<number>;
  offset: number;
  band: number;
  base: string;
  highlight: string;
}) {
  const charStyle = useAnimatedStyle(() => {
    // 11-d rule: local phase wraps mod 1, and color(0) === color(1), so the
    // withRepeat restart is invisible — the sweep is seamlessly infinite.
    const local = (phase.value - offset + 1) % 1;
    return {
      color: interpolateColor(local, [0, band / 2, band, 1], [base, highlight, base, base]),
    };
  });
  return <Reanimated.Text style={charStyle}>{ch}</Reanimated.Text>;
});

function TextShimmerImpl({ children, duration = 2, spread = 2, style }: TextShimmerProps) {
  const scheme = resolveScheme(useColorScheme());
  const { base, highlight } = scheme === 'dark' ? PALETTE.dark : PALETTE.light;
  const reduceMotion = useReducedMotion();

  const chars = useMemo(() => Array.from(children), [children]);
  const n = Math.max(chars.length, 1);

  // Band width as a fraction of the period: ≈ spread em ≈ 2 × spread average
  // glyphs brightening at once (Windows: the gradient band is spread em wide
  // on the 250% tile). Clamped so single-glyph labels still read as a pulse.
  const band = Math.min(0.6, Math.max(0.12, (spread * 2) / n));

  const phase = useSharedValue(0);
  const opacity = useSharedValue(1);

  useEffect(() => {
    if (reduceMotion) {
      // Windows reduced-motion branch: sweep frozen, legacy opacity pulse.
      phase.value = 0; // cancel any running sweep (assignment stops the repeat)
      opacity.value = 0.5;
      opacity.value = withRepeat(
        withSequence(
          withTiming(1, { duration: (duration * 1000) / 2, easing: PULSE_EASING }),
          withTiming(0.5, { duration: (duration * 1000) / 2, easing: PULSE_EASING }),
        ),
        -1,
        false,
      );
    } else {
      // One linear 0→1 sweep per period, infinite. The wrap 1→0 lands on the
      // same base color (and the mod in each char worklet), so the loop
      // boundary is frame-identical — the RN restatement of panning the
      // 250%-wide band by exactly one tile.
      opacity.value = 1;
      phase.value = 0;
      phase.value = withRepeat(withTiming(1, { duration: duration * 1000, easing: SWEEP_EASING }), -1, false);
    }
  }, [reduceMotion, duration, phase, opacity]);

  const fadeStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Reanimated.Text style={[style, { color: base }, fadeStyle]}>
      {reduceMotion
        ? children
        : chars.map((ch, i) => (
            <ShimmerChar
              key={i}
              ch={ch}
              phase={phase}
              offset={i / n}
              band={band}
              base={base}
              highlight={highlight}
            />
          ))}
    </Reanimated.Text>
  );
}

export const TextShimmer = memo(TextShimmerImpl);
TextShimmer.displayName = 'TextShimmer';
