/**
 * ChatLoadingSkeleton — instant placeholder that covers the chat area while
 * a selected chat's messages load (Task 31 UX), RESTYLED to the HeroUI v3
 * Skeleton (Task 32: "the skeleton you made by diy looks good but should
 * have used skeleton from hero ui").
 *
 * v3 skeleton.css → RN literal values (no new native modules — the shimmer
 * sweep band replaces ::after translateX; expo-linear-gradient would need a
 * dev-build rebuild, so the band is a soft low-alpha white like the v3
 * parent-container sweep):
 *   .skeleton                 rounded-sm (4px), bg surface-tertiary @70%
 *                             → light rgba(234,234,235,.7) / dark rgba(38,39,40,.7)
 *   .skeleton--shimmer        sweep 2000ms LINEAR infinite, travels
 *                             translateX(-100% → 200% of its own width);
 *   parent-container variant  ONE synchronized band over all children:
 *                             linear-gradient(90deg, transparent, white 50%,
 *                             transparent) — the RN band is the same sweep
 *                             at the overlay-blend's effective alpha.
 *
 * Anatomy still mirrors the real rail (assistant blocks left, user bubble
 * right, bubble radius 16/top-right 2) so the swap to real content reads as
 * a continuation.
 */
import React, { memo, useCallback, useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useColorScheme, type DimensionValue } from 'react-native';

import { getHeroV3Tokens } from './markdown/amplifyTokens';

const SKELETON_BG_LIGHT = 'rgba(234, 234, 235, 0.7)'; // surface-tertiary @70%
const SKELETON_BG_DARK = 'rgba(38, 39, 40, 0.7)';

function ChatLoadingSkeletonImpl() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const hero = getHeroV3Tokens(isDark);
  const barBg = isDark ? SKELETON_BG_DARK : SKELETON_BG_LIGHT;

  // Synchronized sweep band (v3 parent-container variant): translateX runs
  // from -width to +width across the whole skeleton, 2s linear, forever.
  const [sweep] = useState(() => new Animated.Value(0));
  const [width, setWidth] = useState(0);
  const onLayout = useCallback((e: { nativeEvent: { layout: { width: number } } }) => {
    setWidth((prev) => (Math.abs(prev - e.nativeEvent.layout.width) > 0.5 ? e.nativeEvent.layout.width : prev));
  }, []);

  useEffect(() => {
    if (width <= 0) return;
    sweep.setValue(0);
    const loop = Animated.loop(
      Animated.timing(sweep, { toValue: 1, duration: 2000, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [sweep, width]);

  const bandWidth = Math.max(width * 0.6, 80);
  const translateX = sweep.interpolate({
    inputRange: [0, 1],
    outputRange: [-bandWidth, width + bandWidth],
  });

  const bar = (w: DimensionValue, extra?: object) => (
    <View style={[styles.bar, { width: w, backgroundColor: barBg }, extra]} />
  );

  return (
    <View style={styles.root} onLayout={onLayout} accessibilityRole="progressbar" accessibilityLabel="Loading messages">
      {/* turn 1 — user asked, assistant answering */}
      <View style={styles.userRow}>
        {bar('44%', styles.userBubble)}
      </View>
      <View style={styles.assistantRow}>
        <View style={styles.assistantBars}>
          {bar('72%')}
          {bar('58%')}
          {bar('36%', { marginBottom: 0 })}
        </View>
      </View>

      {/* turn 2 — user asked, assistant answering with a wide block */}
      <View style={styles.userRow}>
        {bar('58%', styles.userBubble)}
      </View>
      <View style={styles.assistantRow}>
        <View style={styles.assistantBars}>
          {bar('84%')}
          {bar('64%', { marginBottom: 0 })}
        </View>
      </View>

      {/* turn 3 — trailing user bubble (the chat is about to continue) */}
      <View style={styles.userRow}>
        {bar('36%', styles.userBubble)}
      </View>

      {/* the synchronized v3 shimmer band sweeping over every bar */}
      {width > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.sweepBand,
            { width: bandWidth, transform: [{ translateX }], backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.5)' },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
    overflow: 'hidden', // .skeleton overflow-hidden — clips the sweep band
  },
  assistantRow: {
    flexDirection: 'row',
    marginBottom: 20,
  },
  assistantBars: {
    flex: 1,
    gap: 10,
  },
  // .skeleton — rounded-sm (4px), surface-tertiary @70%
  bar: {
    height: 13,
    borderRadius: 4,
    marginBottom: 10,
  },
  userRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: 16,
  },
  // matches the real user bubble: radius 16, top-right 2, min height 38
  userBubble: {
    height: 38,
    borderRadius: 16,
    borderTopRightRadius: 2,
    marginBottom: 0,
  },
  sweepBand: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
});

export const ChatLoadingSkeleton = memo(ChatLoadingSkeletonImpl);
ChatLoadingSkeleton.displayName = 'ChatLoadingSkeleton';
