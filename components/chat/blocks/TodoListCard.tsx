/**
 * TodoListCard — the plan/todo card, web QD/BY parity (bundle renderers in
 * /tmp/zaiweb/z.ai/index-BjHUnlhR.js). The web NEVER puts TodoWrite/TodoRead
 * inside the tool accordion (`filter(A.name!=="TodoWrite"&&A.name!=="TodoRead")`)
 * and the persisted inline card (QD) is OPEN BY DEFAULT — the user directive
 * is the same: the plan sits "open on plain sight", never inside a
 * collapsible tool row. The header toggle stays (web parity) but starts open.
 *
 * Web verbatim pieces ported here:
 *   · header: icon (check when finished, else the list glyph) + title
 *     `text-sm font-medium` + count badge `px-1.5 h-4.5 rounded
 *     bg-default text-xs` + chevron `transition-all rotate-180` — body
 *     shown whenever items exist, default open.
 *   · item states (BY):
 *       completed   → 24×24 circle, fill successSoft + ring success + green check
 *       in_progress → spinning arc (web `animate-spin`) while the message
 *                     streams; the active form ("Running tests…") is the label
 *       otherwise   → empty circle, strokeOpacity 0.24 pending / 1 in_progress
 *   · text: completed → secondary; in_progress → primary semibold.
 */
import React, { memo, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, {
  Easing as REasing,
  FadeIn,
  FadeOut,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';
import type { TodoItem } from '@/lib/blocks';

/** Spinning arc — web `animate-spin` arc icon (1s linear infinite). */
function InProgressSpin({ color }: { color: string }) {
  const [spin] = useState(() => new Animated.Value(0));
  React.useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);
  return (
    <Animated.View style={{ transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
      <MaterialCommunityIcons name="loading" size={18} color={color} />
    </Animated.View>
  );
}

function TodoStatusIcon({ status, messageDone, accent, muted }: {
  status: TodoItem['status'];
  messageDone: boolean;
  accent: string;
  muted: string;
}) {
  // Completed-circle colors read the sanctioned palette here (the web
  // hardcoded both-theme leaf pair maps to successSoft / success).
  const p = theme(resolveScheme(useColorScheme()));
  if (status === 'completed') {
    return (
      <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
        <Circle cx="12" cy="12" r="10.5" fill={p.successSoft} stroke={p.success} strokeWidth={1.6} />
        <Path d="M7.6 12.4l2.9 2.9 5.6-6.2" stroke={p.success} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    );
  }
  if (status === 'in_progress' && !messageDone) {
    return <InProgressSpin color={accent} />;
  }
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Circle
        cx="12"
        cy="12"
        r="10.5"
        stroke={muted}
        strokeWidth={1.6}
        strokeOpacity={status === 'in_progress' ? 1 : 0.24}
      />
      {status === 'in_progress' && (
        <Circle cx="12" cy="12" r="4" fill={accent} fillOpacity={0.9} />
      )}
    </Svg>
  );
}

function todoText(t: TodoItem, p: ColorPalette): { color: string; fontWeight?: '600' } {
  if (t.status === 'completed') return { color: p.muted };
  if (t.status === 'in_progress') return { color: p.elements.textPrimary, fontWeight: '600' };
  return { color: p.elements.textPrimary };
}

function TodoListCardImpl({ todos, messageDone = true }: { todos: TodoItem[]; messageDone?: boolean }) {
  const colorScheme = useColorScheme();
  const p = theme(resolveScheme(colorScheme));
  const [open, setOpen] = useState(true); // web QD: body open BY DEFAULT

  const completed = todos.filter((t) => t.status === 'completed').length;
  const allDone = todos.length > 0 && completed === todos.length;

  // Chevron rotate — same pattern as ThinkingPanel's animated chevron.
  const chevronProgress = useDerivedValue(() =>
    withTiming(open ? 1 : 0, { duration: 200, easing: REasing.out(REasing.cubic) }),
  );
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronProgress.value * 180}deg` }],
  }));

  if (todos.length === 0) return null;

  return (
    <View style={[styles.card, { backgroundColor: p.elements.bgDepth2, borderColor: p.border }]}>
      {/* Header — web QD: icon + "Todos" + count badge + chevron; pressable */}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Plan, ${completed} of ${todos.length} done`}
        onPress={() => setOpen((v) => !v)}
        style={({ pressed }) => [styles.header, pressed && { opacity: 0.85 }]}
      >
        {allDone ? (
          <MaterialCommunityIcons name="check-circle" size={16} color={p.success} />
        ) : (
          <MaterialCommunityIcons name="format-list-checks" size={16} color={p.muted} />
        )}
        <Text style={[styles.title, { color: p.elements.textPrimary }]}>Todos</Text>
        <View style={[styles.countBadge, { backgroundColor: p.default }]}>
          <Text style={[styles.countText, { color: p.muted }]}>
            {completed}/{todos.length}
          </Text>
        </View>
        <Reanimated.View style={chevronStyle}>
          <MaterialCommunityIcons name="chevron-down" size={16} color={p.muted} />
        </Reanimated.View>
      </Pressable>

      {/* Body — open on plain sight (web QD shows it whenever items exist) */}
      {open && (
        <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={styles.body}>
          {todos.map((t, i) => {
            const style = todoText(t, p);
            // In-progress shows its active form ("Running tests…") — the
            // z.ai/claude todo convention — falling back to the content.
            const label = t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content;
            return (
              <View key={`${i}-${t.content}`} style={styles.row}>
                <View style={styles.iconCol}>
                  <TodoStatusIcon
                    status={t.status}
                    messageDone={messageDone}
                    accent={p.accent}
                    muted={p.muted}
                  />
                </View>
                <Text
                  style={[styles.text, { color: style.color }, style.fontWeight ? { fontWeight: style.fontWeight } : null]}
                >
                  {label}
                </Text>
              </View>
            );
          })}
        </Reanimated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
    // [MARGIN-BALANCE] (desktop 66d9b2d): the card sits in the BlocksPipeline
    // beside markdown blocks that carry a 14px block margin-bottom — so the
    // VISUAL gap above the card is ~14px while the gap below was only ~2px
    // (desktop had sibling margins collapse under it; RN margins NEVER
    // collapse, so the asymmetry is even starker here). The bottom margin now
    // mirrors the top rhythm (user directive: "todo block needs margin bottom
    // same value as it has margin top") — desktop: marginTop 2 / marginBottom
    // 14 (TodoListCard.tsx:192-200).
    marginTop: 2,
    marginBottom: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  title: {
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20,
  },
  countBadge: {
    paddingHorizontal: 6,
    height: 18,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: {
    fontSize: 11,
    fontWeight: '500',
  },
  body: {
    paddingHorizontal: 12,
    paddingBottom: 10,
    paddingTop: 2,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  iconCol: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 1,
  },
});

export const TodoListCard = memo(TodoListCardImpl);
TodoListCard.displayName = 'TodoListCard';
