/**
 * UsageDashboardScreen — [W73 mobile port] the web's SettingsDashboardPage
 * (the Windows app's UsageDashboardScreen, RN edition). The user's report:
 * "I don't see the dashboard screen like the website which shows current
 * usage, total usage etc" — this is that screen.
 *
 * Sections (web parity, bundle-recovered):
 *   · KPI cards — "Tokens used today" (+ "vs. last time" delta, up-red /
 *     down-green) and "Total tokens used" (Month to date, MTD).
 *   · "Usage consumption" — 7/30-day segmented range + stacked per-model
 *     daily bars (normalizeCreditUsageChart = the web's Le; >8 models fold
 *     into "Other"); "Total consumed N tokens".
 *   · "Daily Trial Quota" — the four feature rows (Work tasks, Advanced
 *     Search, Long-term task, Cron Trigger) with percent meters,
 *     Unlimited / Not activated, and the agent_mode
 *     "Quota resets at HH:mm tomorrow" hint (reset_at).
 *   · "Usage remaining" — the 5-hour / weekly plan meters (+ HH:mm resets).
 *   · Plan + "Usage stats cover the whole API account, not only this app."
 *
 * Every section degrades independently (Loading / Error + Retry rows —
 * the web's per-card states). Back via router.back() (the routed screen
 * app/(chat)/usage.tsx wraps this in ScreenContainer).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { theme, type ColorPalette } from '@/constants/tokens';
import { useAppTheme } from '@/lib/theme';
import {
  fetchSubscription,
  fetchTokenUsageSummary,
  fetchCreditUsage,
  fetchFeatureQuotaSummary,
  fetchPlanUsage,
  normalizeCreditUsageChart,
  pickFiveHourLimit,
  pickWeeklyLimit,
  limitRemainingPercent,
  formatResetTime,
  type FeatureQuotaItem,
  type TeamContext,
  type UsageChartData,
} from '@/lib/usage-api';

/** The web chart's series palette (8 saturated distinct hues). */
const SERIES_COLORS = ['#4099FF', '#E05252', '#3FBF7F', '#E0912F', '#9B6EF3', '#2FBFC4', '#E066AB', '#8A93A6'];

/** Feature row labels (web dashboard order). */
const FEATURE_LABELS: Record<string, string> = {
  agent_mode: 'Work tasks',
  advanced_search: 'Advanced Search',
  long_task: 'Long-term task',
  cron_trigger: 'Cron Trigger',
};
const FEATURE_ORDER = ['agent_mode', 'advanced_search', 'long_task', 'cron_trigger'];

const nf = new Intl.NumberFormat();

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function daysAgoYmd(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return ymd(d);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Day axis label — the web's "MMM D"; thinned on the 30-day range. */
function dayLabel(label: string, i: number, total: number): string {
  const d = new Date(label.length <= 10 ? `${label}T00:00:00` : label);
  if (Number.isNaN(d.getTime())) return '';
  if (total > 10 && i % 5 !== 0 && i !== total - 1) return '';
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

// ─── Section chrome ───────────────────────────────────────────────────────

function SectionCard({
  title,
  subtitle,
  c,
  s,
  children,
  action,
}: {
  title: string;
  subtitle?: string;
  c: ColorPalette;
  s: ReturnType<typeof makeStyles>;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <View style={[s.card, { backgroundColor: c.elements.bgDepth1, borderColor: c.border }]}>
      <View style={s.cardHeader}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[s.cardTitle, { color: c.elements.textPrimary }]} numberOfLines={1}>
            {title}
          </Text>
          {subtitle ? (
            <Text style={[s.cardSubtitle, { color: c.elements.textSecondary }]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {action}
      </View>
      {children}
    </View>
  );
}

function SectionState({ state, c, s, onRetry }: { state: 'loading' | 'error'; c: ColorPalette; s: ReturnType<typeof makeStyles>; onRetry?: () => void }) {
  return (
    <View style={s.stateRow}>
      {state === 'loading' ? (
        <ActivityIndicator size="small" color="#4099FF" />
      ) : null}
      <Text style={{ fontSize: 13, color: c.elements.textSecondary }}>
        {state === 'loading' ? 'Loading…' : 'Error loading usage data'}
      </Text>
      {state === 'error' && onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry"
          onPress={onRetry}
          style={[s.retryBtn, { borderColor: c.border }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={{ fontSize: 12.5, fontWeight: '600', color: c.elements.textPrimary }}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// ─── KPI cards ────────────────────────────────────────────────────────────

function KpiCard({
  label,
  value,
  note,
  trend,
  delta,
  c,
  s,
}: {
  label: string;
  value: number | null;
  note?: string;
  trend?: string | null;
  delta?: string | null;
  c: ColorPalette;
  s: ReturnType<typeof makeStyles>;
}) {
  const up = trend === 'up';
  const down = trend === 'down';
  return (
    <View style={[s.kpiCard, { backgroundColor: c.elements.bgDepth1, borderColor: c.border }]}>
      <Text style={[s.kpiLabel, { color: c.elements.textSecondary }]}>{label}</Text>
      <Text style={[s.kpiValue, { color: c.elements.textPrimary }]}>
        {value == null ? '--' : nf.format(Math.round(value))}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {delta ? (
          <Text
            style={{
              fontSize: 12,
              fontVariant: ['tabular-nums'] as const,
              color: up ? '#E05252' : down ? '#3FBF7F' : c.elements.textSecondary,
            }}
          >
            {delta}
          </Text>
        ) : null}
        {note ? (
          <Text style={{ fontSize: 12, color: c.elements.textTertiary }} numberOfLines={1}>
            {note}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

// ─── The stacked bar chart ────────────────────────────────────────────────

function UsageChart({ data, c, s }: { data: UsageChartData; c: ColorPalette; s: ReturnType<typeof makeStyles> }) {
  const max = Math.max(...data.totals, 1);
  const barAreaH = 140;
  return (
    <View style={{ gap: 8 }}>
      {/* Plot: one column per day, stacked segments. */}
      <View style={[s.chartPlot, { borderBottomColor: c.border }]}>
        {data.labels.map((label, i) => {
          const total = data.totals[i] ?? 0;
          const h = Math.max((total / max) * barAreaH, total > 0 ? 2 : 0);
          const segs = data.series.filter((ser) => (ser.values[i] ?? 0) > 0);
          return (
            <View
              key={`${label}-${i}`}
              accessibilityLabel={`${label}: ${nf.format(Math.round(total))} tokens`}
              style={{ flex: 1, minWidth: 0, height: h, flexDirection: 'column-reverse', borderRadius: 3, overflow: 'hidden' }}
            >
              {segs.map((ser, j) => (
                <View
                  key={`${ser.label}-${j}`}
                  style={{
                    width: '100%',
                    height: Math.max(((ser.values[i] ?? 0) / max) * barAreaH, 1.5),
                    backgroundColor: SERIES_COLORS[j % SERIES_COLORS.length],
                  }}
                />
              ))}
            </View>
          );
        })}
      </View>
      {/* Day axis */}
      <View style={{ flexDirection: 'row', gap: 3 }}>
        {data.labels.map((label, i) => (
          <View key={`ax-${label}-${i}`} style={{ flex: 1, minWidth: 0, alignItems: 'center' }}>
            <Text style={{ fontSize: 9.5, color: c.elements.textTertiary }} numberOfLines={1}>
              {dayLabel(label, i, data.labels.length)}
            </Text>
          </View>
        ))}
      </View>
      {/* Legend */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {data.series.map((ser, j) => (
          <View key={`lg-${ser.label}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View
              style={{
                width: 9,
                height: 9,
                borderRadius: 3,
                backgroundColor: SERIES_COLORS[j % SERIES_COLORS.length],
              }}
            />
            <Text style={{ fontSize: 11.5, color: c.elements.textSecondary }}>
              {ser.label} · {nf.format(Math.round(ser.values.reduce((x, y) => x + y, 0)))}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

// ─── Quota rows ───────────────────────────────────────────────────────────

function QuotaRow({ item, c, s, resetHint }: { item: FeatureQuotaItem; c: ColorPalette; s: ReturnType<typeof makeStyles>; resetHint?: string | null }) {
  const label = FEATURE_LABELS[item.feature] ?? (item.label as string | undefined) ?? item.feature;
  const status = item.status;
  const limit = typeof item.limit === 'number' ? item.limit : null;
  const remaining = typeof item.remaining === 'number' ? item.remaining : null;
  const meterable = (status === 'available' || status === 'exhausted') && limit != null && limit > 0;
  const ratio = meterable && remaining != null ? Math.max(0, Math.min(1, remaining / limit)) : null;
  const valueText =
    status === 'unlimited' ? 'Unlimited' : meterable && ratio != null ? `${Math.round(ratio * 100)}%` : 'Not activated';
  const pct = ratio == null ? 0 : ratio * 100;
  return (
    <View style={{ gap: 5 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <Text style={{ fontSize: 13, fontWeight: '500', color: c.elements.textPrimary, flex: 1 }} numberOfLines={1}>
          {label}
        </Text>
        <Text style={{ fontSize: 12, color: c.elements.textSecondary, flexShrink: 0 }}>
          {meterable && remaining != null ? `${nf.format(remaining)} / ${nf.format(limit ?? 0)} · ` : ''}
          {valueText}
        </Text>
      </View>
      <View
        accessibilityLabel={label}
        style={{ height: 6, borderRadius: 999, backgroundColor: c.elements.bgDepth3, overflow: 'hidden' }}
      >
        <View
          style={{
            height: '100%',
            width: `${pct}%`,
            borderRadius: 999,
            backgroundColor: pct <= 10 ? '#E05252' : '#4099FF',
          }}
        />
      </View>
      {resetHint ? (
        <Text style={{ fontSize: 11, color: c.elements.textTertiary }} numberOfLines={1}>
          {resetHint}
        </Text>
      ) : null}
    </View>
  );
}

// ─── The screen ───────────────────────────────────────────────────────────

type SectionStatus = 'loading' | 'error' | 'done' | 'empty';

export function UsageDashboardScreen() {
  const { isDark } = useAppTheme();
  const c = theme(isDark ? 'dark' : 'light');
  const s = useMemo(() => makeStyles(c), [c]);

  const [range, setRange] = useState<'7' | '30'>('7');
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof fetchTokenUsageSummary>> | null>(null);
  const [quota, setQuota] = useState<Awaited<ReturnType<typeof fetchFeatureQuotaSummary>> | null>(null);
  const [planUsage, setPlanUsage] = useState<Awaited<ReturnType<typeof fetchPlanUsage>> | null>(null);
  const [chart, setChart] = useState<UsageChartData | null>(null);
  const [cardsState, setCardsState] = useState<SectionStatus>('loading');
  const [chartState, setChartState] = useState<SectionStatus>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const loadSeq = useRef(0);

  const load = useCallback(async (which: 'all' | 'chart' = 'all') => {
    const seq = ++loadSeq.current;
    const live = () => seq === loadSeq.current;
    const sub = await fetchSubscription();
    if (!live()) return;
    const team: TeamContext | undefined =
      sub?.planType === 'team' && sub.organizationId && sub.projectId
        ? { org_id: sub.organizationId, project_id: sub.projectId }
        : undefined;

    if (which === 'all') {
      setCardsState('loading');
      const [sum, q, pu] = await Promise.all([
        fetchTokenUsageSummary(team),
        fetchFeatureQuotaSummary(),
        fetchPlanUsage(team),
      ]);
      if (!live()) return;
      setSummary(sum);
      setQuota(q);
      setPlanUsage(pu);
      setCardsState(sum ? 'done' : 'error');
    }

    setChartState('loading');
    const days = range === '7' ? 6 : 29;
    const credit = await fetchCreditUsage({ startTime: daysAgoYmd(days), endTime: ymd(new Date()), team });
    if (!live()) return;
    const normalized = normalizeCreditUsageChart(credit);
    setChart(normalized);
    setChartState(normalized ? 'done' : 'empty');
  }, [range]);

  const initialLoad = useRef(false);
  useEffect(() => {
    if (initialLoad.current) return;
    initialLoad.current = true;
    void load('all');
  }, [load]);

  const rangeRef = useRef(range);
  useEffect(() => {
    if (rangeRef.current === range) return;
    rangeRef.current = range;
    void load('chart');
  }, [range, load]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void load('all').finally(() => setRefreshing(false));
  }, [load]);

  const todayTokens = summary?.today?.total_tokens ?? null;
  const monthTokens = summary?.month?.total_tokens ?? null;
  const deltaRatio = summary?.today_compare?.delta_ratio;
  const trend = summary?.today_compare?.trend ?? 'flat';
  const deltaText =
    typeof deltaRatio === 'number' && Number.isFinite(deltaRatio) ? `${deltaRatio.toFixed(2)}%` : null;

  const quotaItems = useMemo(() => {
    const items = quota?.items ?? [];
    return FEATURE_ORDER.map((f) => items.find((i) => i.feature === f)).filter(
      (i): i is FeatureQuotaItem => !!i,
    );
  }, [quota]);
  const resetAtHint = useMemo(() => {
    const raw = quota?.resetAt;
    if (!raw) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return `Quota resets at ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} tomorrow`;
  }, [quota]);

  const limits = planUsage?.limits;
  const fiveHour = pickFiveHourLimit(limits);
  const weekly = pickWeeklyLimit(limits);

  return (
    <View style={s.root}>
      {/* Header */}
      <View style={s.header}>
        <Text style={[s.title, { color: c.elements.textPrimary }]}>Usage dashboard</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh usage data"
          onPress={handleRefresh}
          disabled={refreshing}
          style={[s.refreshBtn, { borderColor: c.border, opacity: refreshing ? 0.6 : 1 }]}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          {refreshing ? (
            <ActivityIndicator size="small" color="#4099FF" />
          ) : (
            <Icon name="refresh" size={14} color={c.elements.textSecondary} />
          )}
        </Pressable>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 32, gap: 14 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* KPI cards (web Y) */}
        {cardsState === 'loading' ? (
          <SectionState state="loading" c={c} s={s} />
        ) : cardsState === 'error' ? (
          <SectionState state="error" c={c} s={s} onRetry={() => void load('all')} />
        ) : (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <KpiCard
              label="Tokens used today"
              value={todayTokens}
              delta={deltaText}
              trend={trend}
              note={deltaText ? 'vs. last time' : undefined}
              c={c}
              s={s}
            />
            <KpiCard label="Total tokens used" value={monthTokens} note="Month to date (MTD)" c={c} s={s} />
          </View>
        )}

        {/* Usage consumption (web Qe + chart) */}
        <SectionCard
          title="Usage consumption"
          subtitle={
            chart && chart.totals.length > 0
              ? `Total consumed ${nf.format(Math.round(chart.totals.reduce((x, y) => x + y, 0)))} tokens`
              : 'Daily token usage by model'
          }
          c={c}
          s={s}
          action={
            <View
              accessibilityLabel="Range"
              style={{ flexDirection: 'row', gap: 3, padding: 3, borderRadius: 10, backgroundColor: c.elements.bgDepth3 }}
            >
              {(['7', '30'] as const).map((r) => (
                <Pressable
                  key={r}
                  accessibilityRole="button"
                  accessibilityLabel={`${r} days`}
                  onPress={() => setRange(r)}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 4,
                    borderRadius: 8,
                    backgroundColor: range === r ? c.elements.bgDepth1 : 'transparent',
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12.5,
                      fontWeight: '600',
                      color: range === r ? c.elements.textPrimary : c.elements.textSecondary,
                    }}
                  >
                    {r}d
                  </Text>
                </Pressable>
              ))}
            </View>
          }
        >
          {chartState === 'loading' ? (
            <SectionState state="loading" c={c} s={s} />
          ) : chartState === 'error' ? (
            <SectionState state="error" c={c} s={s} onRetry={() => void load('chart')} />
          ) : chart ? (
            <UsageChart data={chart} c={c} s={s} />
          ) : (
            <View style={s.emptyRow}>
              <Text style={{ fontSize: 13, color: c.elements.textSecondary }}>No usage data yet</Text>
            </View>
          )}
        </SectionCard>

        {/* Daily Trial Quota (web Ge) */}
        {quotaItems.length > 0 ? (
          <SectionCard
            title="Daily Trial Quota"
            subtitle="Daily free trial allowance does not use paid credits."
            c={c}
            s={s}
          >
            <View style={{ gap: 14 }}>
              {quotaItems.map((item) => (
                <QuotaRow
                  key={item.feature}
                  item={item}
                  c={c}
                  s={s}
                  resetHint={item.feature === 'agent_mode' ? resetAtHint : null}
                />
              ))}
            </View>
          </SectionCard>
        ) : null}

        {/* Usage remaining (plan meters — the sidebar widget parity) */}
        {fiveHour || weekly ? (
          <SectionCard title="Usage remaining" subtitle="The five-hour and weekly plan meters." c={c} s={s}>
            <View style={{ gap: 14 }}>
              {fiveHour ? (
                <QuotaRow
                  item={{ feature: 'five_hour', label: '5 hours', status: 'available', limit: 100, remaining: limitRemainingPercent(fiveHour) ?? 0 }}
                  c={c}
                  s={s}
                  resetHint={formatResetTime(fiveHour) ? `Resets at ${formatResetTime(fiveHour)}` : null}
                />
              ) : null}
              {weekly ? (
                <QuotaRow
                  item={{ feature: 'weekly', label: 'Weekly', status: 'available', limit: 100, remaining: limitRemainingPercent(weekly) ?? 0 }}
                  c={c}
                  s={s}
                  resetHint={formatResetTime(weekly) ? `Resets at ${formatResetTime(weekly)}` : null}
                />
              ) : null}
            </View>
          </SectionCard>
        ) : null}

        {/* Data source (web footer) */}
        <View style={[s.card, { backgroundColor: c.elements.bgDepth1, borderColor: c.border }]}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <Icon name="information-outline" size={14} color={c.elements.textSecondary} />
            <Text style={{ flex: 1, fontSize: 12, lineHeight: 18, color: c.elements.textSecondary }}>
              <Text style={{ fontWeight: '600', color: c.elements.textPrimary }}>Data source: </Text>
              Usage stats cover the whole API account, not only this app.
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function makeStyles(c: ColorPalette) {
  return StyleSheet.create({
    root: { flex: 1, width: '100%' },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 8,
    },
    title: { fontSize: 16, fontWeight: '600' },
    refreshBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 30,
      paddingLeft: 12,
      paddingRight: 12,
      borderRadius: 8,
      borderWidth: 1,
    },
    card: {
      borderRadius: 16,
      borderWidth: 1,
      padding: 16,
      gap: 12,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
    cardTitle: { fontSize: 14, fontWeight: '600' },
    cardSubtitle: { fontSize: 12, marginTop: 1 },
    kpiCard: {
      flex: 1,
      minWidth: 0,
      borderRadius: 16,
      borderWidth: 1,
      padding: 16,
      gap: 10,
    },
    kpiLabel: { fontSize: 12 },
    kpiValue: { fontSize: 24, fontWeight: '600', fontVariant: ['tabular-nums'] as const },
    chartPlot: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 4,
      height: 140,
      borderBottomWidth: 1,
    },
    stateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 88,
      justifyContent: 'center',
    },
    emptyRow: { minHeight: 72, alignItems: 'center', justifyContent: 'center' },
    retryBtn: {
      minHeight: 28,
      paddingLeft: 12,
      paddingRight: 12,
      borderRadius: 8,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}
