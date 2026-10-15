/**
 * AskUserQuestionCard — the interactive questionnaire tool call.
 *
 * FORENSICS (task 27-a): the "question card" the user remembers from the web
 * is the `AskUserQuestion` tool call (web renderer _W): the call's
 * parsed_arguments carry {questions:[{header,question,type,options:[{label,
 * recommended}]}]}; the result carries {"answers":[…]} or the string
 * "skipped".
 *
 * [WAVE64-askUser] WEB-PARITY REWORK (bundle MW, analysis/chatzai/
 * FINDINGS-askuser.md): single=radio (tap the selected label to clear),
 * multi=checkbox, input=textarea (maxLength 500); recommended pre-selected;
 * synthetic Remarks input once args complete; Skip + Continue with the
 * web's 60 s countdown (auto-submits the current selections); structured
 * callbacks (answers|skip, {messageId, toolCallId}) routed to the
 * interrupt-resume send (index.tsx handleAskUserResume — text "_" +
 * extra.interrupt_resume, the web composer contract).
 *
 * HeroUI design method: Surface shell + soft-token selection states
 * (bg-accent-soft / border-accent / accent-soft-foreground), Chip for
 * state badges, Button for actions, FadeIn/FadeOut motion.
 */
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Chip, Surface, useThemeColor } from 'heroui-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';

import type { AskUserAnswer, AskUserQuestionItem } from '@/lib/blocks';

/** [WAVE64-askUser] identity of the parked call the answers resume. */
export interface AskUserCallRef {
  messageId: string;
  toolCallId: string;
}

export interface AskUserQuestionCardProps {
  questions: AskUserQuestionItem[];
  /** Terminal state — result of the call (answers or 'skipped'). */
  answers?: AskUserAnswer[] | 'skipped';
  /** Streaming — the call has no result yet, the card is interactive. */
  pending: boolean;
  /** The tool call's arguments completed (gates the Remarks input). */
  argsComplete?: boolean;
  /** Call identity for the interrupt-resume payload. */
  callRef?: AskUserCallRef | null;
  /** Submit the collected answers — routes to handleAskUserResume. */
  onSubmit?: (answers: AskUserAnswer[], ref: AskUserCallRef) => void;
  /** Skip = the web's Skip button ("continue with your best judgment"). */
  onSkip?: (ref: AskUserCallRef) => void;
}

interface Selection {
  [questionIndex: number]: string[];
}

/** The web's countdown (bundle MW countDownTime: 6e4). */
const CONTINUE_COUNTDOWN_MS = 60_000;
/** The Remarks synthetic question (web appends it once args complete). */
const REMARKS_QUESTION: AskUserQuestionItem = {
  header: 'Remarks',
  question: 'Add anything else you need, optional',
  type: 'input',
  options: [],
};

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
  argsComplete = false,
  callRef,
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

  /** Effective question list: the real questions + the synthetic Remarks
   *  input once the args are complete (web parity). */
  const effectiveQuestions = useMemo(
    () => (argsComplete ? [...questions, REMARKS_QUESTION] : questions),
    [questions, argsComplete],
  );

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

  // ── [WAVE64-askUser] 60 s Continue countdown (web MW) ──────────────────
  const [countdownMs, setCountdownMs] = useState(CONTINUE_COUNTDOWN_MS);
  const submitRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (done || !onSubmit) return;
    const startedAt = Date.now();
    const initial = countdownMs;
    const iv = setInterval(() => {
      const left = initial - (Date.now() - startedAt);
      if (left <= 0) {
        clearInterval(iv);
        submitRef.current();
        return;
      }
      setCountdownMs(left);
    }, 250);
    return () => clearInterval(iv);
  }, [done, onSubmit, countdownMs]);

  const toggleOption = (qi: number, label: string, single: boolean) => {
    if (done) return;
    setSelection(prev => {
      const current = prev[qi] ?? [];
      if (single) {
        // Radio semantics: tapping the selected label CLEARS it (web _W).
        const next = current.includes(label) ? [] : [label];
        return { ...prev, [qi]: next };
      }
      const next = current.includes(label) ? current.filter(l => l !== label) : [...current, label];
      return { ...prev, [qi]: next };
    });
  };

  /** Structured payload (web contract): answers include ONLY questions
   *  with non-empty selections; free-text rides selected:[text]. */
  const buildAnswers = (): AskUserAnswer[] => {
    const out: AskUserAnswer[] = [];
    effectiveQuestions.forEach((q, i) => {
      const type = String(q.type ?? 'single');
      if (type === 'input') {
        const text = (inputs[i] ?? '').trim();
        if (text.length > 0) {
          out.push({ header: q.header, question: q.question, type, selected: [text] });
        }
        return;
      }
      const selected = selection[i] ?? [];
      if (selected.length > 0) {
        out.push({ header: q.header, question: q.question, type, selected });
      }
    });
    return out;
  };

  const handleSubmit = () => {
    if (!onSubmit || !callRef) return;
    onSubmit(buildAnswers(), callRef);
  };
  // Countdown auto-submit rides the same path (web onFinish = Continue).
  submitRef.current = () => {
    if (!onSubmit || !callRef) return;
    onSubmit(buildAnswers(), callRef);
  };

  const handleSkip = () => {
    if (!onSkip || !callRef) return;
    onSkip(callRef);
  };

  const countdownSec = Math.max(0, Math.ceil(countdownMs / 1000));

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
        {effectiveQuestions.map((q, qi) => {
          const isRemarks = q === REMARKS_QUESTION;
          const type = String(q.type ?? 'single');
          return (
            <View key={`q-${qi}`} style={styles.questionBlock}>
              {!!q.header && (
                <View style={styles.questionHeaderRow}>
                  <Chip size="sm" variant="soft" color="accent">{q.header}</Chip>
                  {type !== 'input' && (
                    <Chip size="sm" variant="tertiary" color="default">
                      {type === 'multi' ? 'Multiple' : 'Single'}
                    </Chip>
                  )}
                </View>
              )}
              {!!q.question && (
                <Text style={[styles.questionText, { color: foreground }]}>{q.question}</Text>
              )}
              {type === 'input' ? (
                <TextInput
                  style={[styles.input, { backgroundColor: field, color: foreground }]}
                  placeholder={isRemarks ? 'Anything else?' : 'Type your answer…'}
                  placeholderTextColor={muted}
                  maxLength={500}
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
                    const single = type !== 'multi';
                    return (
                      <Pressable
                        key={`q-${qi}-o-${oi}`}
                      accessibilityRole={single ? 'radio' : 'checkbox'}
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${label}${opt?.recommended ? ' (recommended)' : ''}`}
                      onPress={() => toggleOption(qi, label, single)}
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
                          single ? styles.radioOuter : styles.checkboxOuter,
                          { borderColor: selected ? accent : muted },
                        ]}
                      >
                        {selected && (
                          <View
                            style={[
                              single ? styles.radioInner : styles.checkboxInner,
                              { backgroundColor: accent },
                            ]}
                          />
                        )}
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
          );
        })}

        <View style={styles.footerRow}>
          <Button variant="ghost" onPress={handleSkip} style={styles.footerButton}>
            Skip
          </Button>
          <Button variant="primary" onPress={handleSubmit} style={styles.footerButton}>
            {countdownSec > 0 ? `Continue (${countdownSec}s)` : 'Continue'}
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
  questionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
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
  checkboxOuter: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxInner: {
    width: 10,
    height: 10,
    borderRadius: 2,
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
