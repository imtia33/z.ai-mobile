/**
 * ToolDetailModal — the press-to-inspect dialog for tool rows (Task 32:
 * "make the tools pressable so that when we click on it a dialogue from
 * hero ui pops up and we can see the contents").
 *
 * ROUND 39 REWORK (user: "the tool calls and result cant you show it better
 * aesthetic way? Like the json struc into good looking ui.") — the raw
 * JSON.stringify blocks are replaced by a structured renderer:
 *
 *   header   HeroModal header (tool icon chip + label) plus a status row:
 *            Running/Done/Error pill and the execution duration from the
 *            result metadata (ToolResultItem.duration — assumed ms).
 *   Inputs   key-value rows over parsed_arguments — humanized keys
 *            (camelCase/snake_case → Title Case), file paths / urls in
 *            monospace with a copy affordance, long strings clamped with
 *            expand-on-tap, arrays/objects as compact inline summaries that
 *            expand into nested key-value rows (2 levels deep, then JSON).
 *   Result   JSON object → key-value card; array → indexed item rows
 *            (index chips, capped at 20 + "+N more"); plain string →
 *            wrapped paragraph (mono when it looks like code or a path);
 *            error tone when isError.
 *   Raw JSON collapsed disclosure at the bottom — the old pretty JSON
 *            blocks for power users (nothing is lost).
 *
 * Shell stays HeroModal (HeroUI v3 Modal slot values).
 */
import { BottomSheetModal, BottomSheetView, type BottomSheetMethods } from '@expo/ui/community/bottom-sheet';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Clipboard, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { Easing } from 'react-native-reanimated';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import {
    AlertCircleIcon,
    CheckIcon,
    ChevronDownIcon,
    LoaderIcon,
} from '@/components/icons/amplify-icons';
import { fonts, resolveScheme, theme, type ColorPalette } from '@/constants/tokens';
import { getToolMeta } from '@/lib/blocks';
import { ToolIconChip } from './ToolCallCard';

export interface ToolDetail {
  name: string;
  label: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  /** Extra context line under the heading (e.g. tool_call_id). */
  meta?: string;
  /** Round 39: execution duration from the result metadata (ms). */
  duration?: number;
}

// Shiki dark-plus leaf (lib/highlight.ts loads dark-plus only): the raw-JSON
// <pre> keeps the dark-plus token color in both schemes until light-plus is
// added there.
const codeFg = '#d4d4d4';

type PillState = 'running' | 'done' | 'error';

// ─── Value-shaping helpers ───────────────────────────────────────────────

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

/** A string that IS serialized JSON renders as its parsed structure. */
function normalizeResult(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      return JSON.parse(t);
    } catch {
      return value;
    }
  }
  return value;
}

/** camelCase / snake_case / kebab-case → "Title Case" (id/URL kept upper). */
function humanizeKey(key: string): string {
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const lower = w.toLowerCase();
      if (lower === 'id') return 'ID';
      if (lower === 'url') return 'URL';
      if (lower === 'api') return 'API';
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(' ');
}

/** Unix / Windows / project-relative paths and URLs — rendered monospace
 *  with a copy affordance (round 39: file paths readable + copyable). */
function isPathLike(v: string): boolean {
  if (!v || v.length > 300 || v.includes('\n')) return false;
  if (/^(?:~\/|\.{1,2}\/|\/|[a-zA-Z]:\\)/.test(v)) return true;
  if (/^https?:\/\//i.test(v)) return true;
  return !/\s/.test(v) && (v.includes('/') || /\.[a-z0-9]{1,6}$/i.test(v));
}

function looksLikeCode(v: string): boolean {
  if (isPathLike(v)) return true;
  if (!v.includes('\n') && v.length < 80) return false;
  return (
    /(?:^|\n)\s*(?:function |const |let |var |class |def |import |export |async |SELECT )|=>|<\/[a-zA-Z]|;\s*$/m.test(v)
  );
}

/** Wire duration is milliseconds (ToolResultItem metadata duration). */
function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
}

// ─── Small building blocks ───────────────────────────────────────────────

function SpinningLoader({ size, color }: { size: number; color: string }) {
  const [spin] = useState(() => new Animated.Value(0));
  React.useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [spin]);
  return (
    <Animated.View
      style={{
        transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }],
      }}
    >
      <LoaderIcon size={size} color={color} />
    </Animated.View>
  );
}

function StatusPill({ state, p }: { state: PillState; p: ColorPalette }) {
  if (state === 'running') {
    return (
      <View style={[styles.pill, { backgroundColor: p.elements.bgDepth3 }]}>
        <SpinningLoader size={11} color={p.muted} />
        <Text style={[styles.pillText, { color: p.muted }]}>Running</Text>
      </View>
    );
  }
  if (state === 'error') {
    return (
      <View style={[styles.pill, { backgroundColor: p.elements.itemBackgroundDanger }]}>
        <AlertCircleIcon size={11} color={p.elements.iconError} />
        <Text style={[styles.pillText, { color: p.elements.iconError }]}>Error</Text>
      </View>
    );
  }
  return (
    <View style={[styles.pill, { backgroundColor: p.successSoft }]}>
      <CheckIcon size={11} color={p.elements.iconSuccess} />
      <Text style={[styles.pillText, { color: p.elements.iconSuccess }]}>Done</Text>
    </View>
  );
}

/** Copy affordance for path/url values (RN core Clipboard — the same module
 *  app/(chat)/workspace/viewer.tsx uses; no clipboard package in the build). */
function CopyPathButton({ value, p }: { value: string; p: ColorPalette }) {
  const [copied, setCopied] = useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Copy value`}
      onPress={() => {
        try {
          Clipboard.setString(value);
        } catch {
          // clipboard unavailable — the text stays selectable anyway
        }
        setCopied(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1600);
      }}
      style={styles.copyBtn}
      hitSlop={4}
    >
      <MaterialCommunityIcons
        name={copied ? 'check' : 'content-copy'}
        size={12}
        color={copied ? p.elements.iconSuccess : p.elements.textTertiary}
      />
    </Pressable>
  );
}

const LONG_STRING = 160; // clamp threshold (chars)
const CLAMP_LINES = 3;
const MAX_ITEMS = 20; // indexed result rows cap (+ "N more" line)
const MAX_DEPTH = 2; // nested key-value expansion depth, then pretty JSON

/** String value cell: paths/code mono + copy; long strings clamp with
 *  expand-on-tap ("line-truncated with expand-on-tap"). */
function StringValue({ text, p, error }: { text: string; p: ColorPalette; error?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const mono = looksLikeCode(text);
  const clampable = text.length > LONG_STRING || text.split('\n').length > 4;
  const color = error ? p.elements.iconError : p.elements.textPrimary;
  const body = (
    <Text
      selectable
      style={[mono ? styles.monoValue : styles.stringValue, { color }, clampable && styles.clampableText]}
      numberOfLines={clampable && !expanded ? CLAMP_LINES : undefined}
    >
      {text}
    </Text>
  );
  if (mono) {
    return (
      <View style={styles.pathRow}>
        {clampable ? (
          <Pressable accessibilityRole="button" onPress={() => setExpanded((v) => !v)} style={styles.flexText}>
            {body}
            <Text style={[styles.expandHint, { color: p.elements.textTertiary }]}>
              {expanded ? 'Tap to collapse' : 'Tap to expand'}
            </Text>
          </Pressable>
        ) : (
          <View style={styles.flexText}>{body}</View>
        )}
        <CopyPathButton value={text} p={p} />
      </View>
    );
  }
  if (!clampable) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={expanded ? 'Collapse value' : 'Expand value'}
      onPress={() => setExpanded((v) => !v)}
    >
      {body}
      <Text style={[styles.expandHint, { color: p.elements.textTertiary }]}>
        {expanded ? 'Tap to collapse' : 'Tap to expand'}
      </Text>
    </Pressable>
  );
}

/** Array / object value cell — compact inline summary ("N items" / "N
 *  fields") that expands into nested key-value rows. Past MAX_DEPTH the
 *  node degrades to clamped pretty JSON so recursion stays bounded. */
function NodeSummary({
  label,
  value,
  p,
  error,
  depth,
}: {
  label: string;
  value: unknown;
  p: ColorPalette;
  error?: boolean;
  depth: number;
}) {
  const [open, setOpen] = useState(false);
  if (depth >= MAX_DEPTH) {
    return <StringValue text={pretty(value)} p={p} error={error} />;
  }
  return (
    <View style={styles.nodeWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? `Collapse ${label}` : `Expand ${label}`}
        onPress={() => setOpen((v) => !v)}
        style={styles.nodeToggle}
        hitSlop={4}
      >
        <Text style={[styles.nodeLabel, { color: p.muted }]}>{label}</Text>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }], opacity: 0.7 }}>
          <ChevronDownIcon size={12} color={p.muted} />
        </View>
      </Pressable>
      {open && (
        <View style={[styles.nodeCard, { backgroundColor: p.elements.bgDepth1, borderColor: `${p.border}80` }]}>
          {Array.isArray(value) ? (
            <IndexedRows items={value} p={p} error={error} depth={depth + 1} />
          ) : (
            <KeyValueEntries
              entries={Object.entries(value as Record<string, unknown>)}
              p={p}
              error={error}
              depth={depth + 1}
            />
          )}
        </View>
      )}
    </View>
  );
}

function ValueCell({
  value,
  p,
  error,
  depth = 0,
}: {
  value: unknown;
  p: ColorPalette;
  error?: boolean;
  depth?: number;
}) {
  if (value === null || value === undefined) {
    return <Text style={[styles.monoValue, { color: p.elements.textTertiary }]}>null</Text>;
  }
  if (typeof value === 'string') return <StringValue text={value} p={p} error={error} />;
  if (typeof value === 'number' || typeof value === 'boolean') {
    return <Text style={[styles.monoValue, { color: p.elements.textPrimary }]}>{String(value)}</Text>;
  }
  if (Array.isArray(value)) {
    return (
      <NodeSummary
        label={`${value.length} item${value.length === 1 ? '' : 's'}`}
        value={value}
        p={p}
        error={error}
        depth={depth}
      />
    );
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as Record<string, unknown>);
    return (
      <NodeSummary
        label={`${keys.length} field${keys.length === 1 ? '' : 's'}`}
        value={value}
        p={p}
        error={error}
        depth={depth}
      />
    );
  }
  return <Text style={[styles.monoValue, { color: p.elements.textPrimary }]}>{String(value)}</Text>;
}

/** One key-value card body: key line (humanized, small caps) + value cell,
 *  hairline separators between rows. */
function KeyValueEntries({
  entries,
  p,
  error,
  depth = 0,
}: {
  entries: Array<[string, unknown]>;
  p: ColorPalette;
  error?: boolean;
  depth?: number;
}) {
  if (entries.length === 0) {
    return <Text style={[styles.emptyText, { color: p.elements.textTertiary }]}>No fields</Text>;
  }
  return (
    <View>
      {entries.map(([k, v], i) => (
        <View
          key={`${k}-${i}`}
          style={[
            styles.kvRow,
            i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border },
          ]}
        >
          <Text style={[styles.kvKey, { color: p.elements.textTertiary }]}>{humanizeKey(k)}</Text>
          <ValueCell value={v} p={p} error={error} depth={depth} />
        </View>
      ))}
    </View>
  );
}

/** Array result body — item rows with index chips (capped at MAX_ITEMS). */
function IndexedRows({
  items,
  p,
  error,
  depth = 0,
}: {
  items: unknown[];
  p: ColorPalette;
  error?: boolean;
  depth?: number;
}) {
  const shown = items.slice(0, MAX_ITEMS);
  return (
    <View>
      {shown.map((item, i) => (
        <View
          key={`item-${i}`}
          style={[
            styles.kvRow,
            styles.itemRow,
            i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border },
          ]}
        >
          <View style={[styles.indexChip, { backgroundColor: p.elements.bgDepth3 }]}>
            <Text style={[styles.indexText, { color: p.elements.textTertiary }]}>{i + 1}</Text>
          </View>
          <View style={styles.flexText}>
            <ValueCell value={item} p={p} error={error} depth={depth} />
          </View>
        </View>
      ))}
      {items.length > MAX_ITEMS && (
        <Text style={[styles.moreText, { color: p.elements.textTertiary }]}>
          +{items.length - MAX_ITEMS} more item{items.length - MAX_ITEMS === 1 ? '' : 's'}
        </Text>
      )}
    </View>
  );
}

/** Structured section surface — soft card, error tone on isError. */
function DetailCard({
  children,
  p,
  error,
}: {
  children: React.ReactNode;
  p: ColorPalette;
  error?: boolean;
}) {
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: error ? p.elements.itemBackgroundDanger : p.elements.bgDepth2,
          borderColor: error ? p.elements.iconError : p.border,
        },
      ]}
    >
      {children}
    </View>
  );
}

function JsonBlock({ text, tone, p }: { text: string; tone: 'default' | 'error'; p: ColorPalette }) {
  return (
    <View
      style={[styles.jsonBlock, tone === 'error' && { backgroundColor: p.elements.itemBackgroundDanger }]}
    >
      <Text style={[styles.jsonText, { color: tone === 'error' ? p.elements.iconError : codeFg }]} selectable>
        {text}
      </Text>
    </View>
  );
}

/** Round 39: collapsed-by-default raw JSON disclosure — the old pretty
 *  blocks live one tap away so power users lose nothing. */
function RawJsonDisclosure({
  argsJson,
  resultJson,
  hasResult,
  isError,
  p,
}: {
  argsJson: string;
  resultJson: string;
  hasResult: boolean;
  isError: boolean;
  p: ColorPalette;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.rawWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={open ? 'Hide raw JSON' : 'Show raw JSON'}
        onPress={() => setOpen((v) => !v)}
        style={styles.rawToggle}
        hitSlop={{ top: 6, bottom: 6 }}
      >
        <Text style={[styles.rawLabel, { color: p.elements.textTertiary }]}>Raw JSON</Text>
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
          <ChevronDownIcon size={12} color={p.elements.textTertiary} />
        </View>
      </Pressable>
      {open && (
        <View style={styles.rawBody}>
          <Text style={[styles.rawSection, { color: p.elements.textTertiary }]}>Arguments</Text>
          <JsonBlock text={argsJson} tone="default" p={p} />
          {hasResult && (
            <>
              <Text style={[styles.rawSection, { color: p.elements.textTertiary }]}>Result</Text>
              <JsonBlock text={resultJson} tone={isError ? 'error' : 'default'} p={p} />
            </>
          )}
        </View>
      )}
    </View>
  );
}

// ─── Bottom sheet ────────────────────────────────────────────────────────

function ToolDetailModalImpl({ detail, onClose }: { detail: ToolDetail | null; onClose: () => void }) {
  const colorScheme = useColorScheme();
  const p = theme(resolveScheme(colorScheme));
  const sheetRef = useRef<BottomSheetMethods>(null);

  useEffect(() => {
    if (detail) sheetRef.current?.present();
    else sheetRef.current?.dismiss();
  }, [detail]);

  const argsJson = useMemo(() => pretty(detail?.args), [detail?.args]);
  const resultJson = useMemo(() => pretty(detail?.result), [detail?.result]);
  const state: PillState = detail?.isError ? 'error' : detail?.result === undefined ? 'running' : 'done';
  const tone = detail ? getToolMeta(detail.name).tone : 'neutral';

  // Inputs: plain-object args → key-value entries; string args → paragraph.
  const argsInfo = useMemo(() => {
    const a = detail?.args;
    if (a && typeof a === 'object' && !Array.isArray(a)) {
      return { kind: 'entries' as const, entries: Object.entries(a as Record<string, unknown>) };
    }
    if (typeof a === 'string' && a.trim().length > 0) return { kind: 'text' as const, text: a };
    return null;
  }, [detail?.args]);

  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose
      onDismiss={onClose}
      backgroundStyle={{ backgroundColor: p.overlay }}
    >
      <BottomSheetView style={styles.sheet}>
        <View style={styles.sheetHeader}>
          {detail && <ToolIconChip name={detail.name} tone={tone} size={36} />}
          <Text style={[styles.sheetTitle, { color: p.foreground }]} numberOfLines={2}>
            {detail?.label ?? 'Tool'}
          </Text>
        </View>

        <ScrollView
          style={styles.sheetBody}
          nestedScrollEnabled
          showsVerticalScrollIndicator
        >
          <View style={styles.gap}>
            {!!detail?.meta && <Text style={[styles.meta, { color: p.muted }]}>{detail.meta}</Text>}

            {/* status row — Running / Done / Error pill + duration (ms metadata) */}
            <View style={styles.statusRow}>
              <StatusPill state={state} p={p} />
              {typeof detail?.duration === 'number' && Number.isFinite(detail.duration) && (
                <Text style={[styles.duration, { color: p.elements.textTertiary }]}>{formatDuration(detail.duration)}</Text>
              )}
            </View>

            {argsInfo && (
              <>
                <Text style={[styles.sectionLabel, { color: p.muted }]}>Inputs</Text>
                <DetailCard p={p}>
                  {argsInfo.kind === 'entries' ? (
                    <KeyValueEntries entries={argsInfo.entries} p={p} />
                  ) : (
                    <StringValue text={argsInfo.text} p={p} />
                  )}
                </DetailCard>
              </>
            )}

            <Text style={[styles.sectionLabel, { color: p.muted }]}>Result</Text>
            {detail?.result !== undefined ? (
              <DetailCard p={p} error={detail.isError === true}>
                <ResultValue result={detail.result} isError={detail.isError === true} p={p} />
              </DetailCard>
            ) : (
              <Text style={[styles.pendingText, { color: p.muted }]}>Still running…</Text>
            )}

            <RawJsonDisclosure
              argsJson={argsJson}
              resultJson={resultJson}
              hasResult={detail?.result !== undefined}
              isError={detail?.isError === true}
              p={p}
            />
          </View>
        </ScrollView>
      </BottomSheetView>
    </BottomSheetModal>
  );
}

/** The structured Result body (inside its DetailCard): object → key-value
 *  rows, array → indexed rows, string → paragraph (mono for code/paths). */
function ResultValue({
  result,
  isError,
  p,
}: {
  result: unknown;
  isError: boolean;
  p: ColorPalette;
}) {
  const parsed = useMemo(() => normalizeResult(result), [result]);
  if (parsed === null || parsed === undefined) {
    return <Text style={[styles.emptyText, { color: p.elements.textTertiary }]}>—</Text>;
  }
  if (typeof parsed === 'string') {
    if (!parsed.trim()) {
      return <Text style={[styles.emptyText, { color: p.elements.textTertiary }]}>(empty)</Text>;
    }
    return <StringValue text={parsed} p={p} error={isError} />;
  }
  if (Array.isArray(parsed)) {
    return <IndexedRows items={parsed} p={p} error={isError} />;
  }
  if (typeof parsed === 'object') {
    return (
      <KeyValueEntries
        entries={Object.entries(parsed as Record<string, unknown>)}
        p={p}
        error={isError}
      />
    );
  }
  return <Text style={[styles.monoValue, { color: isError ? p.elements.iconError : p.elements.textPrimary }]}>{String(parsed)}</Text>;
}

const styles = StyleSheet.create({
  sheet: {
    width: '100%',
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 28,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
    paddingRight: 4,
  },
  sheetTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 22,
  },
  sheetBody: {
    flexGrow: 0,
    maxHeight: 520,
  },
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
  // ── status row ──
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 100,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  duration: {
    fontSize: 11,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  // ── cards ──
  card: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
  },
  kvRow: {
    paddingVertical: 7,
    gap: 3,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  kvKey: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  flexText: {
    flexShrink: 1,
  },
  stringValue: {
    fontSize: 13,
    lineHeight: 19,
  },
  monoValue: {
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 18,
  },
  clampableText: {
    flexShrink: 1,
  },
  pathRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  copyBtn: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
  },
  expandHint: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 2,
  },
  // ── node summaries ──
  nodeWrap: {
    gap: 4,
  },
  nodeToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 20,
  },
  nodeLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  nodeCard: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  indexChip: {
    minWidth: 20,
    height: 18,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    marginTop: 1,
  },
  indexText: {
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  moreText: {
    fontSize: 11,
    paddingVertical: 6,
  },
  emptyText: {
    fontSize: 12,
    paddingVertical: 4,
  },
  // ── raw JSON disclosure ──
  rawWrap: {
    marginTop: 12,
    gap: 6,
  },
  rawToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    minHeight: 24,
  },
  rawLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  rawBody: {
    gap: 6,
  },
  rawSection: {
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginTop: 4,
  },
  jsonBlock: {
    backgroundColor: '#1e1e1e', // Shiki dark-plus <pre> surface
    borderRadius: 8,
    padding: 12,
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
