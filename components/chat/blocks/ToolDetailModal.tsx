/**
 * ToolDetailModal — the press-to-inspect dialog for tool rows (Task 32:
 * "make the tools pressable so that when we click on it a dialogue from
 * hero ui pops up and we can see the contents").
 *
 * Shell = HeroModal (HeroUI v3 Modal slot values). Body shows the call's
 * Arguments and Result as pretty-printed JSON in the Shiki dark-plus code
 * surface (the same <pre> palette CodeBlock uses), mono 12px. Error results
 * tint the result block with the destructive soft token.
 */
import React, { memo, useMemo } from 'react';
import { StyleSheet, Text, View, useColorScheme } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { HeroModal } from './HeroModal';
import { getAmplifyTokens, type AmplifyTokens } from '../markdown/amplifyTokens';
import { getToolMeta } from '@/lib/blocks';

export interface ToolDetail {
  name: string;
  label: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  /** Extra context line under the heading (e.g. tool_call_id). */
  meta?: string;
}

function pretty(value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'string') {
    // Result payloads are often already-serialized JSON — keep them as-is.
    const trimmed = value.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return trimmed;
      }
    }
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function JsonBlock({ text, tone, tokens }: { text: string; tone: 'default' | 'error'; tokens: AmplifyTokens }) {
  return (
    <View style={[styles.jsonBlock, tone === 'error' && styles.jsonBlockError]}>
      <Text style={[styles.jsonText, { color: tone === 'error' ? tokens.iconError : tokens.codeFg }]} selectable>
        {text}
      </Text>
    </View>
  );
}

function ToolDetailModalImpl({ detail, onClose }: { detail: ToolDetail | null; onClose: () => void }) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme !== 'light'; // Rule 5: dark-first default
  const tokens = getAmplifyTokens(isDark);

  const argsJson = useMemo(() => pretty(detail?.args), [detail?.args]);
  const resultJson = useMemo(() => pretty(detail?.result), [detail?.result]);

  return (
    <HeroModal
      visible={!!detail}
      onClose={onClose}
      title={detail?.label ?? 'Tool'}
      icon={
        detail ? (
          <MaterialCommunityIcons name={(detail.name && iconFor(detail.name)) || 'puzzle-outline'} size={20} color={tokens.textPrimary} />
        ) : null
      }
      dismissLabel="Close tool details"
    >
      <View style={styles.gap}>
        {!!detail?.meta && <Text style={[styles.meta, { color: tokens.textSecondary }]}>{detail.meta}</Text>}

        <Text style={[styles.sectionLabel, { color: tokens.textSecondary }]}>Arguments</Text>
        <JsonBlock text={argsJson} tone="default" tokens={tokens} />

        {detail?.result !== undefined && (
          <>
            <Text style={[styles.sectionLabel, { color: tokens.textSecondary }]}>Result</Text>
            <JsonBlock text={resultJson} tone={detail.isError ? 'error' : 'default'} tokens={tokens} />
          </>
        )}
        {detail?.result === undefined && (
          <>
            <Text style={[styles.sectionLabel, { color: tokens.textSecondary }]}>Result</Text>
            <Text style={[styles.pendingText, { color: tokens.textSecondary }]}>Still running…</Text>
          </>
        )}
      </View>
    </HeroModal>
  );
}

function iconFor(name: string): string {
  return getToolMeta(name).icon;
}

const styles = StyleSheet.create({
  gap: {
    gap: 6,
  },
  meta: {
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 4,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    marginTop: 10,
  },
  jsonBlock: {
    backgroundColor: '#1e1e1e', // Shiki dark-plus <pre> surface
    borderRadius: 8,
    padding: 12,
  },
  jsonBlockError: {
    backgroundColor: 'rgba(227, 0, 11, 0.08)',
  },
  jsonText: {
    fontFamily: 'Menlo',
    fontSize: 12,
    lineHeight: 18,
  },
  pendingText: {
    fontSize: 13,
    lineHeight: 18,
    fontStyle: 'italic',
  },
});

export const ToolDetailModal = memo(ToolDetailModalImpl);
ToolDetailModal.displayName = 'ToolDetailModal';
