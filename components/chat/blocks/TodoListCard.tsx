/**
 * TodoListCard — the plan/todo UI (Task 32). Renders ONE TodoWrite call's
 * snapshot: "the plan old state at a specific place of the message and the
 * new state at another new specific place" — every TodoWrite row carries
 * its own card at its own position (see extractTodoSnapshot in lib/blocks).
 *
 * Checkbox = HeroUI v3 Checkbox, display-only (user: "it should be disabled
 * to be clicked as it can be showed complete by the todo data only" — the
 * data decides the state, so there is no press handler; full opacity, not
 * the 0.5 disabled dim — that would wash out the whole plan).
 *
 * v3 checkbox.css → RN literal values:
 *   .checkbox__control   16×16, rounded-md (6), bg-field (#fff / #18181b),
 *                        border-width 0 (the field shadow differentiates on
 *                        light; on dark a 0.3-white hairline stands in for
 *                        the inset shadow so the unchecked box stays visible
 *                        on the card surface).
 *   selected             ::before bg-accent (#0485f7) full-scale fill +
 *                        checkmark stroke accent-foreground (#fcfcfc).
 *   checkmark SVG        viewBox "0 0 17 18", polyline "1 9 7 14 15 4",
 *                        strokeWidth 2.5 (css overrides 2), 10px (size-2.5),
 *                        round caps/joins.
 */
import React, { memo } from 'react';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import Svg, { Polyline } from 'react-native-svg';

import { getAmplifyTokens, getHeroV3Tokens, type AmplifyTokens, type HeroV3Tokens } from '../markdown/amplifyTokens';
import type { TodoItem } from '@/lib/blocks';

function TodoCheckbox({ checked, hero }: { checked: boolean; hero: HeroV3Tokens }) {
  return (
    <View
      style={[
        styles.checkbox,
        checked
          ? { backgroundColor: hero.accent }
          : {
              backgroundColor: hero.surface,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: 'rgba(255, 255, 255, 0.3)',
            },
      ]}
    >
      {checked && (
        <Svg width={10} height={10} viewBox="0 0 17 18" fill="none">
          <Polyline
            points="1,9 7,14 15,4"
            stroke="#fcfcfc" // --accent-foreground
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      )}
    </View>
  );
}

function todoText(t: TodoItem, tokens: AmplifyTokens): { color: string; fontWeight?: '600' } {
  if (t.status === 'completed') return { color: tokens.textSecondary };
  if (t.status === 'in_progress') return { color: tokens.textPrimary, fontWeight: '600' };
  return { color: tokens.textPrimary };
}

function TodoListCardImpl({ todos }: { todos: TodoItem[] }) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);
  const hero = getHeroV3Tokens(isDark);

  return (
    <View style={[styles.card, { backgroundColor: tokens.bgDepth2, borderColor: tokens.border }]}>
      {todos.map((t, i) => {
        const style = todoText(t, tokens);
        // In-progress shows its active form ("Running tests…") when present
        // — the z.ai/claude todo convention — falling back to the content.
        const label = t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content;
        return (
          <View key={`${i}-${t.content}`} style={styles.row}>
            <TodoCheckbox checked={t.status === 'completed'} hero={hero} />
            <Text style={[styles.text, { color: style.color }, style.fontWeight ? { fontWeight: style.fontWeight } : null]}>
              {label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  // .checkbox__control — 16×16 rounded-md(6)
  checkbox: {
    width: 16,
    height: 16,
    borderRadius: 6,
    marginTop: 2, // optical align with the 14px/20 text line
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
});

export const TodoListCard = memo(TodoListCardImpl);
TodoListCard.displayName = 'TodoListCard';
