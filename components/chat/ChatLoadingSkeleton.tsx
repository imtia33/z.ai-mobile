/**
 * ChatLoadingSkeleton — instant placeholder that covers the chat area while
 * a selected chat's messages load (Task 31 UX).
 *
 * Round 34: the bars are now the OFFICIAL heroui-native <Skeleton> (user:
 * "skeleton — HeroUI native has one — you don't have to DIY on that").
 * The library owns the placeholder surface and the shimmer:
 *   - .skeleton__root bg = color-mix(in oklab, var(--color-muted) 30%,
 *     transparent) → theme-aware light/dark via the app's HeroUI tokens;
 *   - continuous border curve; overflow hidden clips its own sweep;
 *   - shimmer = react-native-svg linear-gradient band
 *     (transparent → white@50% → transparent) swept by Reanimated
 *     (default 1500ms linear) — no DIY Animated band, no expo-linear-gradient.
 *
 * Only the chat ANATOMY is ours: assistant bars left, user bubbles right
 * (radius 16 / top-right 2 like the real bubble) so the swap to real
 * content reads as a continuation.
 */
import { Skeleton } from 'heroui-native';
import React, { memo } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';

const BAR_HEIGHT = 13;

function ChatLoadingSkeletonImpl() {
  const bar = (w: DimensionValue, extra?: object) => (
    <Skeleton style={[styles.bar, { width: w }, extra]} />
  );

  return (
    <View style={styles.root} accessibilityRole="progressbar" accessibilityLabel="Loading messages">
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
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  assistantRow: {
    flexDirection: 'row',
    marginBottom: 20,
  },
  assistantBars: {
    flex: 1,
    gap: 10,
  },
  // bar shape only — background/shimmer/clip come from .skeleton__root
  bar: {
    height: BAR_HEIGHT,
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
});

export const ChatLoadingSkeleton = memo(ChatLoadingSkeletonImpl);
ChatLoadingSkeleton.displayName = 'ChatLoadingSkeleton';
