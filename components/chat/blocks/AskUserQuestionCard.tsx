/**
 * AskUserQuestionCard — the interactive questionnaire tool call.
 *
 * FORENSICS (task 27-a): the "question card" the user remembers from the web
 * is the `AskUserQuestion` tool call (web renderer _W): the call's
 * parsed_arguments carry {questions:[{header,question,type,options:[{label,
 * recommended}]}]}; the result carries {"answers":[…]} or the string
 * "skipped". The web pre-selects `recommended` options, appends a remarks
 * input, and submits via a follow-up user message (extra.interrupt_resume —
 * v1 here sends the formatted answers as the message text).
 *
 * HeroUI design method: Surface shell + soft-token selection states
 * (bg-accent-soft / border-accent / accent-soft-foreground), Chip for
 * state badges, Button for actions, FadeIn/FadeOut motion.
 */
import React, { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Chip, Surface, useThemeColor } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';

import type { AskUserAnswer, AskUserQuestionItem } from '@/lib/blocks';

export interface AskUserQuestionCardProps {
  questions: AskUserQuestionItem[];
  /** Terminal state — result of the call (answers or 'skipped'). */
  answers?: AskUserAnswer[] | 'skipped';
  /** Streaming — the call has no result yet, the card is interactive. */
  pending: boolean;
  /** Submit the collected answers (index.tsx routes to handleSend). */
  onSubmit?: (text: string) => void;
  /** Skip = the web's Skip button ("continue with your best judgment"). */
  onSkip?: () => void;
}

interface Selection {
  [questionIndex: number]: string[];
}

function answersToSelection(questions: AskUserQuestionItem[], answers: AskUserAnswer[]): Selection {
  const sel: Selection = {};
  answers.forEach((a, i) => {
    const q = questions[i];
    const labels = (a.selected ?? []).map(String);
    if (q && q.type === 'input') {
      // Input questions surface through the text field state instead.
    }
    sel[i] = labels;
  });
  return sel;
}

export const AskUserQuestionCard = memo(function AskUserQuestionCard({
  questions,
  answers,
  pending,
  onSubmit,
  onSkip,
}: AskUserQuestionCardProps) {
  const [foreground, muted, accent, danger, field] = useThemeColor([
    'foreground',
    'muted',
    'accent',
    'danger',
    'field',
  ]);

  const done = !pending;
  const skipped = answers === 'skipped';
  const answerList = answers && answers !== 'skipped' ? answers : undefined;

  // Pre-select recommended options (web _W behavior).
  const initialSelection = useMemo<Selection>(() => {
    if (answerList) return answersToSelection(questions, answerList);
    const sel: Selection = {};
    questions.forEach((q, i) => {
      const recommended = (q.options ?? []).filter(o => o?.recommended).map(o => String(o.label));
      if (recommended.length > 0) sel[i] = recommended;
    });
    return sel;
  }, [questions, answerList]);

  const [selection, setSelection] = useState<Selection>(initialSelection);
  const [inputs, setInputs] = useState<Record<number, string>>(() => {
    if (!answerList) return {};
    const map: Record<number, string> = {};
    answerList.forEach((a, i) => {
      if (a.text) map[i] = a.text;
    });
    return map;
  });

  const toggleOption = (qi: number, label: string) => {
    if (done) return;
    setSelection(prev => {
      const current = prev[qi] ?? [];
      const next = current.includes(label) ? current.filter(l => l !== label) : [...current, label];
      return { ...prev, [qi]: next };
    });
  };

  const buildAnswers = (): AskUserAnswer[] =>
    questions.map((q, i) => ({
      header: q.header,
      question: q.question,
      selected: selection[i] ?? [],
      text: q.type === 'input' ? inputs[i] ?? '' : undefined,
    }));

  const handleSubmit = () => {
    if (!onSubmit) return;
    const answersOut = buildAnswers();
    const lines = answersOut.map(a => {
      const header = a.header ? `${a.header}: ` : '';
      const value =
        a.text && a.text.length > 0
          ? a.text
          : a.selected && a.selected.length > 0
            ? a.selected.join(', ')
            : '(no answer)';
      return `- ${header}${value}`;
    });
    onSubmit(['(answers to your questions)', ...lines].join('\n'));
  };

  // ── Terminal states ────────────────────────────────────────────────────
  if (done) {
    return (
      <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
        <Surface variant="secondary" className="gap-2 rounded-2xl p-3.5">
          <View style={styles.statusRow}>
            <MaterialCommunityIcons
              name={skipped ? 'skip-next-circle-outline' : 'check-circle-outline'}
              size={16}
              color={skipped ? muted : accent}
            />
            <Text style={[styles.statusLabel, { color: foreground }]}>
              {skipped ? 'Questions skipped' : 'Answers submitted'}
            </Text>
            <Chip size="sm" variant="soft" color={skipped ? 'default' : 'success'}>
              {skipped ? 'Skipped' : 'Completed'}
            </Chip>
          </View>
          {answerList?.map((a, i) => (
            <View key={`ans-${i}`} style={styles.answerRow}>
              {!!a.header && <Text style={[styles.answerHeader, { color: muted }]}>{a.header}</Text>}
              <Text style={[styles.answerValue, { color: foreground }]} numberOfLines={2}>
                {a.text && a.text.length > 0
                  ? a.text
                  : a.selected && a.selected.length > 0
                    ? a.selected.join(', ')
                    : '—'}
              </Text>
            </View>
          ))}
        </Surface>
      </Reanimated.View>
    );
  }

  // ── Pending (interactive) ──────────────────────────────────────────────
  return (
    <Reanimated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
      <Surface variant="secondary" className="gap-3 rounded-2xl p-3.5">
        {questions.map((q, qi) => (
          <View key={`q-${qi}`} style={styles.questionBlock}>
            {!!q.header && <Chip size="sm" variant="soft" color="accent">{q.header}</Chip>}
            {!!q.question && (
              <Text style={[styles.questionText, { color: foreground }]}>{q.question}</Text>
            )}
            {q.type === 'input' ? (
              <TextInput
                style={[styles.input, { backgroundColor: field, color: foreground }]}
                placeholder="Type your answer…"
                placeholderTextColor={muted}
                value={inputs[qi] ?? ''}
                onChangeText={t => setInputs(prev => ({ ...prev, [qi]: t }))}
                multiline
                editable={!done}
              />
            ) : (
              <View style={styles.optionsWrap}>
                {(q.options ?? []).map((opt, oi) => {
                  const label = String(opt?.label ?? `Option ${oi + 1}`);
                  const selected = (selection[qi] ?? []).includes(label);
                  return (
                    <Pressable
                      key={`q-${qi}-o-${oi}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${label}${opt?.recommended ? ' (recommended)' : ''}`}
                      onPress={() => toggleOption(qi, label)}
                      style={[
                        styles.optionRow,
                        {
                          borderColor: selected ? accent : 'transparent',
                          backgroundColor: selected ? 'transparent' : field,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.radioOuter,
                          { borderColor: selected ? accent : muted },
                        ]}
                      >
                        {selected && <View style={[styles.radioInner, { backgroundColor: accent }]} />}
                      </View>
                      <Text
                        style={[styles.optionLabel, { color: selected ? accent : foreground }]}
                        numberOfLines={2}
                      >
                        {label}
                      </Text>
                      {opt?.recommended && !selected && (
                        <Chip size="sm" variant="tertiary" color="default">
                          Recommended
                        </Chip>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        ))}

        <View style={styles.footerRow}>
          <Button variant="ghost" onPress={onSkip} style={styles.footerButton}>
            Skip
          </Button>
          <Button variant="primary" onPress={handleSubmit} style={styles.footerButton}>
            Submit
          </Button>
        </View>
      </Surface>
    </Reanimated.View>
  );
});
AskUserQuestionCard.displayName = 'AskUserQuestionCard';

const styles = StyleSheet.create({
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  answerRow: {
    gap: 1,
    paddingLeft: 24,
  },
  answerHeader: {
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  answerValue: {
    fontSize: 13,
  },
  questionBlock: {
    gap: 8,
  },
  questionText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  input: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    minHeight: 44,
    textAlignVertical: 'top',
  },
  optionsWrap: {
    gap: 8,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  radioOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  optionLabel: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 2,
  },
  footerButton: {
    minHeight: 40,
  },
});
