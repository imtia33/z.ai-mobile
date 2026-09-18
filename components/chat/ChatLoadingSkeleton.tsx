/**
 * ChatLoadingSkeleton — instant placeholder that covers the chat area while
 * a selected chat's messages load (user report: "changing chat and loading
 * a previous chat should show skeleton or loader so that the user waits
 * instead of screen freeze. When switched chat, unrender previous chat
 * messages, show loader asap, cover the chat area with something, then
 * load the selected chat messages").
 *
 * Anatomy mirrors the real rail (assistant blocks left, user bubble right,
 * bubble radius 16/top-right 2 like ChatMessageBubble) so the swap to real
 * content reads as a continuation, not a teleport. One shared Animated loop
 * (native-driver opacity pulse) drives every block — zero JS work per frame.
 */
import React, { memo, useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useColorScheme } from 'react-native';

import { getAmplifyTokens } from './markdown/amplifyTokens';

/** One row of assistant "text" bars. */
function AssistantBars({ widths, bar, pulse }: { widths: number[]; bar: string; pulse: Animated.Value }) {
  return (
    <View style={styles.assistantRow}>
      <View style={styles.assistantBars}>
        {widths.map((w, i) => (
          <Animated.View key={i} style={[styles.bar, { width: `${w}%`, backgroundColor: bar, opacity: pulse }]} />
        ))}
      </View>
    </View>
  );
}

function ChatLoadingSkeletonImpl() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);

  // Stable driver via state initializer (same pattern as Shimmer — the
  // react-hooks compiler forbids ref .current writes during render).
  const [pulse] = useState(() => new Animated.Value(0.45));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 750, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 750, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const bar = tokens.bgDepth3;
  const bubbleBg = tokens.bgDepth2;
  const bubbleBorder = tokens.border;

  return (
    <View style={styles.root} accessibilityRole="progressbar" accessibilityLabel="Loading messages">
      {/* turn 1 — user asked, assistant answering */}
      <View style={styles.userRow}>
        <Animated.View
          style={[styles.userBubble, { width: '44%', backgroundColor: bubbleBg, borderColor: bubbleBorder, opacity: pulse }]}
        />
      </View>
      <AssistantBars widths={[72, 58, 36]} bar={bar} pulse={pulse} />

      {/* turn 2 — user asked, assistant answering with a wide block */}
      <View style={styles.userRow}>
        <Animated.View
          style={[styles.userBubble, { width: '58%', backgroundColor: bubbleBg, borderColor: bubbleBorder, opacity: pulse }]}
        />
      </View>
      <AssistantBars widths={[84, 64]} bar={bar} pulse={pulse} />
      <AssistantBars widths={[48]} bar={bar} pulse={pulse} />

      {/* turn 3 — trailing user bubble (the chat is about to continue) */}
      <View style={styles.userRow}>
        <Animated.View
          style={[styles.userBubble, { width: '36%', backgroundColor: bubbleBg, borderColor: bubbleBorder, opacity: pulse }]}
        />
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
  bar: {
    height: 13,
    borderRadius: 7,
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
    borderWidth: 1,
  },
});

export const ChatLoadingSkeleton = memo(ChatLoadingSkeletonImpl);
ChatLoadingSkeleton.displayName = 'ChatLoadingSkeleton';
