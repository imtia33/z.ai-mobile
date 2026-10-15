/**
 * StreamLoader — I18 RN port of the Windows in-flow dot-grid stream loader
 * (z.ai.windows/src/components/chat/Loader.tsx + loader.module.css, WAVE16).
 *
 * The turn's "latest part of the chat" while a stream is in flight: a bare
 * 8×8 radial-bullseye dot grid whose dots scale 1→0→1 (2s ease-in-out) on a
 * per-cell delay ladder — NO pill, NO "Responding" text, the loader alone
 * (Windows user directive 2026-10, quoted in MessageList.tsx:198-207). Agent
 * I1 mounts this as the INVERTED list's ListHeaderComponent (visual bottom)
 * while streaming:
 *
 *     <StreamLoader visible={isStreaming} />
 *
 * CONTRACT: default export, props EXACTLY `{ visible: boolean }` — the
 * component self-gates (null when hidden), so the mount site can render it
 * unconditionally or conditionally.
 *
 * VERBATIM PORT CONTRACT ("do not improvise", Loader.tsx:1-2): the grid
 * cells, the size classes and the delay ladder below are byte-identical to
 * the Windows source (see the per-row comments). The RN adaptations:
 *   · CSS grid → 8 flexbox rows of fixed 3.2px cells (place-items: center →
 *     alignItems/justifyContent on the cell).
 *   · framer mount fade (opacity 0→1, 0.5s) → Reanimated FadeIn.
 *   · The CSS radial mask (transparent 2.8px circle at the grid center) is
 *     NOT ported: the A12 approximation (an opaque background-colored circle
 *     painted ABOVE the dots) read on-device as a solid "black dot" overlay —
 *     user directive 2026-10-14: "the black dot is not needed — that's making
 *     it look weird". Exact Windows parity = the bare 64-dot grid itself
 *     (sizes, tints, delay ladder, cell pitch — all verbatim); no overlay.
 *   · backgroundSquare is display:none in CSS — not ported.
 *
 * Animation note (the ONE deliberate deviation from A12's sketch): the CSS
 * `animation-delay` is a PHASE offset — it delays the first cycle only, and
 * the phase offset then persists forever. `withRepeat(withDelay(...))` would
 * re-apply the delay EVERY iteration and drift the stagger, so the delay
 * wraps OUTSIDE the repeat: `withDelay(delay, withRepeat(...))` — cycle k of
 * every dot starts at delay + k×2s, exactly the CSS semantics.
 *
 * Worklet conventions (repo / A20): shared values written only inside
 * effects, no explicit 'worklet' directives (the babel
 * react-native-worklets/plugin marks them; no remend is imported so the
 * import-forwarding fragility does not apply), module-constant animation
 * configs. 60 animated dots (the 4 grid corners are empty cells) = 60
 * UI-thread nodes — A12 blessed this budget; every dot is a memo'd child
 * with ONE Animated loop started on mount and released on unmount.
 *
 * NATIVE THREAD (user question 2026-10-14): YES — runs on the UI thread.
 * Every dot is a Reanimated shared value (withDelay/withRepeat/withTiming)
 * read via useAnimatedStyle; after the one-shot mount start (a JS effect),
 * the whole 2s loop + stagger ladder execute on the UI thread — no JS
 * involvement per frame, immune to stream-burst JS load.
 */
import React, { memo, useEffect } from 'react';
import { StyleSheet, View, useColorScheme } from 'react-native';
import Reanimated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { resolveScheme } from '@/constants/tokens';

export interface StreamLoaderProps {
  visible: boolean;
  /** [WAVE66-CPU] "grid" = the 64-dot wave (waiting phase — nothing on
   *  screen yet); "dots" = the 4-dot mini loader swapped in once the
   *  streaming row renders content (Windows parity: the wave otherwise
   *  burns the UI thread for the ENTIRE stream, stacking with the stream
   *  render work). Default "grid" keeps every existing mount untouched. */
  variant?: 'grid' | 'dots';
}

/* ─── VERBATIM grid data (Loader.tsx rows 1-8 + loader.module.css) ──────── */

/** Circle size CLASS per cell (Loader.tsx; 0 = the empty corner cells). */
const SIZE_CLASSES: number[][] = [
  [0, 1, 2, 3, 3, 2, 1, 0], // Row 1
  [2, 3, 4, 5, 5, 4, 3, 2], // Row 2
  [3, 4, 8, 8, 8, 8, 4, 3], // Row 3
  [3, 5, 8, 9, 9, 8, 5, 3], // Row 4
  [3, 5, 8, 9, 9, 8, 5, 3], // Row 5
  [3, 4, 8, 8, 8, 8, 4, 3], // Row 6
  [2, 3, 4, 5, 5, 4, 3, 2], // Row 7
  [0, 1, 2, 3, 3, 2, 1, 0], // Row 8
];

/** .sizeN → px (loader.module.css .size1/.size2/.size3/.size4/.size5/.size8/.size9). */
const SIZE_PX: Record<number, number> = { 1: 0.3, 2: 0.6, 3: 1.3, 4: 1.9, 5: 2.6, 8: 3.5, 9: 5.9 };

/** Per-cell animation-delay ladder, seconds — loader.module.css
 *  `:nth-child(2…65)` verbatim (rows are grid children 2-9, 10-17, … 58-65;
 *  child 1 is the display:none backgroundSquare). */
const DELAYS: number[][] = [
  [0, 0, 0.1, 0.2, 0.2, 0.1, 0, 0], // Row 1 (nth-child 2-9)
  [0.1, 0.2, 0.3, 0.3, 0.3, 0.2, 0.1, 0], // Row 2 (10-17)
  [0.1, 0.2, 0.3, 0.4, 0.4, 0.3, 0.2, 0.1], // Row 3 (18-25)
  [0.2, 0.3, 0.4, 0.5, 0.5, 0.4, 0.3, 0.2], // Row 4 (26-33)
  [0.2, 0.3, 0.4, 0.5, 0.5, 0.4, 0.3, 0.2], // Row 5 (34-41)
  [0.1, 0.2, 0.3, 0.4, 0.4, 0.3, 0.2, 0.1], // Row 6 (42-49)
  [0, 0.1, 0.2, 0.3, 0.3, 0.2, 0.1, 0], // Row 7 (50-57)
  [0, 0, 0.1, 0.2, 0.2, 0.1, 0, 0], // Row 8 (58-65)
];

interface DotSpec {
  size: number;
  delay: number;
}

/** The 64-entry [size, delay] table, precomputed once at module scope. */
const GRID: DotSpec[][] = SIZE_CLASSES.map((row, r) =>
  row.map((cls, c) => ({ size: cls ? SIZE_PX[cls] : 0, delay: DELAYS[r][c] })),
);

/* ─── Animation ─────────────────────────────────────────────────────────── */

/** scaleInOut half-cycle: 1s each half, CSS `ease-in-out` =
 *  cubic-bezier(0.42, 0, 0.58, 1). Module constant — stable identity. */
const HALF_CYCLE = { duration: 1000, easing: Easing.bezier(0.42, 0, 0.58, 1) } as const;

/** One dot: scale 1→0→1 (2s ease-in-out) infinite, staggered by its delay
 *  ladder entry (phase offset — see the header note for why the delay wraps
 *  OUTSIDE withRepeat). Memo'd on primitives; the loop starts on mount and
 *  dies with the shared value on unmount. */
const Dot = memo(function Dot({ size, delay, tint }: { size: number; delay: number; tint: string }) {
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = withDelay(
      delay * 1000,
      withRepeat(withSequence(withTiming(0, HALF_CYCLE), withTiming(1, HALF_CYCLE)), -1, false),
    );
  }, [scale, delay]);

  const dotStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <View style={styles.cell}>
      <Reanimated.View
        style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: tint }, dotStyle]}
      />
    </View>
  );
});

/* ─── Component ─────────────────────────────────────────────────────────── */

/* [WAVE66-CPU] 4-dot mini loader ("dots" variant) — one mini dot:
 * translateY 0 -> -5 -> 0 (1.2s ease-in-out) infinite, staggered 0.15s per
 * dot; transform-only on the UI thread, 4 nodes instead of 60. */
const MiniDot = memo(function MiniDot({ delay, tint }: { delay: number; tint: string }) {
  const y = useSharedValue(0);

  useEffect(() => {
    y.value = withDelay(
      delay * 1000,
      withRepeat(
        withSequence(withTiming(-5, HALF_CYCLE), withTiming(0, HALF_CYCLE)),
        -1,
        false,
      ),
    );
  }, [y, delay]);

  const dotStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));

  return (
    <Reanimated.View
      style={[{ width: 4, height: 4, borderRadius: 2, backgroundColor: tint, marginHorizontal: 2 }, dotStyle]}
    />
  );
});

/** Stagger for the 4 mini dots (0 / 0.15 / 0.3 / 0.45s). */
const MINI_DELAYS = [0, 0.15, 0.3, 0.45];

function StreamLoaderImpl({ visible, variant = 'grid' }: StreamLoaderProps) {
  const scheme = resolveScheme(useColorScheme());
  // Loader.tsx tint classes: dark:bg-[#EDEDF0] bg-[#2D2D31].
  const tint = scheme === 'dark' ? '#EDEDF0' : '#2D2D31';

  if (!visible) return null;

  if (variant === 'dots') {
    return (
      <Reanimated.View entering={FadeIn.duration(500)} style={styles.row} aria-hidden pointerEvents="none">
        <View style={styles.miniWrap}>
          {MINI_DELAYS.map((d, i) => (
            <MiniDot key={i} delay={d} tint={tint} />
          ))}
        </View>
      </Reanimated.View>
    );
  }

  return (
    // loaderRow (MessageList.tsx:820-824): padding '6px 0 4px 2px',
    // width: fit-content → alignSelf flex-start. Decorative → aria-hidden.
    <Reanimated.View entering={FadeIn.duration(500)} style={styles.row} aria-hidden pointerEvents="none">
      {/* gridContainer: repeat(8, 3.2px) cells, gap 0, padding 1.6px,
          border-radius 0.8px, place-items center, position relative. */}
      <View style={styles.grid}>
        {GRID.map((row, r) => (
          <View key={r} style={styles.gridRow}>
            {row.map((dot, c) =>
              dot.size > 0 ? (
                <Dot key={c} size={dot.size} delay={dot.delay} tint={tint} />
              ) : (
                <View key={c} style={styles.cell} />
              ),
            )}
          </View>
        ))}
        {/* No center overlay — the Windows radial-mask hole is not ported
            (see header): the bare 64-dot grid is the exact parity target. */}
      </View>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  // MessageList.tsx loaderRow — a hair of padding separates the grid from
  // the last bubble's own rhythm; fit-content so the header row never
  // paints a full-width touch plane.
  row: {
    paddingTop: 6,
    paddingBottom: 4,
    paddingLeft: 2,
    alignSelf: 'flex-start',
  },
  grid: {
    padding: 1.6,
    borderRadius: 0.8,
    position: 'relative',
  },
  gridRow: {
    flexDirection: 'row',
  },
  // [WAVE66-CPU] mini loader wrap — 4 dots in a 14px-high row.
  miniWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 14,
    paddingHorizontal: 2,
  },
  // One 3.2px grid cell, centering its dot (place-items: center).
  cell: {
    width: 3.2,
    height: 3.2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

const StreamLoader = memo(StreamLoaderImpl);
StreamLoader.displayName = 'StreamLoader';
export default StreamLoader;
