/**
 * usage-api — [W73 mobile port] the usage/dashboard REST surface (the
 * Windows app's W69/W73 client, same fixed shapes):
 *   GET /users/user/plan-usage            → {data: {limits: [5h, weekly]}}
 *   GET /dashboard/feature-quota/summary  → {data: {items, reset_at}}
 *   GET /dashboard/token-usage/summary    → {today, month, today_compare}
 *   GET /users/user/plan/credit-usage     → {data: {modelCreditDetail,
 *                                             creditActivity}} (+ range query)
 *   GET /users/user/subscription          → {data: {selectedPlan}} — the
 *                                             web's Wk() free default.
 * All calls ride api.request (Bearer, base URL, timeout). All 401 for
 * guests — callers gate on the session.
 */


// [W75 CRITICAL FIX] api.request fetches `${base}${path}` with NO /api/v1
// auto-prefix — the paths MUST carry it themselves (unprefixed routes
// serve the SPA HTML shell → json() throws → catch → null → the whole
// usage surface silently hid; live-verified against chat.z.ai).
import { api } from '@/lib/api';

// ─── Types (wire shapes — web consumer parity) ────────────────────────────

/** One limit meter from plan-usage. `percentage` is the USED share. */
export interface PlanLimit {
  type: 'TOKENS_LIMIT' | 'CREDIT_LIMIT' | string;
  /** 3 = five-hour window (with number 5), 6 = weekly window. */
  unit: number;
  /** Window size — 5 for the five-hour meter. */
  number: number;
  /** Used percentage 0..100 (display shows 100 - percentage, clamped). */
  percentage: number;
  /** ISO timestamp / epoch (web formats with dayjs .format("HH:mm")). */
  nextResetTime?: string | number | null;
}

export interface PlanUsage {
  limits?: PlanLimit[];
  [k: string]: unknown;
}

/** One feature credit row from feature-quota summary. */
export interface FeatureQuotaItem {
  feature: string;
  status: 'available' | 'exhausted' | string;
  remaining: number;
  [k: string]: unknown;
}

export interface TokenUsageSummary {
  today?: { total_tokens?: number } | null;
  month?: { total_tokens?: number } | null;
  today_compare?: { delta_ratio?: number | null; trend?: string | null } | null;
  [k: string]: unknown;
}

/** Credit usage detail (dashboard credit table) — shape is table-driven on
 *  the web; kept loose here until the port needs the full table. */
export interface CreditUsage {
  [k: string]: unknown;
}

/** Subscription/plan record — the web's plan store reads `selectedPlan`
 * {planType, level, organizationId, projectId} out of it (bundle B7 row:
 * planId/subscriptionId/expiresAt/isFallback/keyAvailable ride along). */
export interface SubscriptionInfo {
  planId?: string;
  planType?: 'personal' | 'team' | string;
  level?: string;
  organizationId?: string | null;
  projectId?: string | null;
  subscriptionId?: string | null;
  expiresAt?: string | null;
  isFallback?: boolean;
  [k: string]: unknown;
}

// ─── Team context (query params for team plans) ───────────────────────────

export interface TeamContext {
  org_id?: string;
  project_id?: string;
}

function teamQuery(t?: TeamContext): string {
  if (!t?.org_id || !t?.project_id) return '';
  return `?org_id=${encodeURIComponent(t.org_id)}&project_id=${encodeURIComponent(t.project_id)}`;
}

// ─── Endpoint wrappers (all Bearer; all 401 for guests) ───────────────────

/** GET /api/v1/users/user/plan-usage — the 5-hour + weekly limit meters. */
export async function fetchPlanUsage(team?: TeamContext): Promise<PlanUsage | null> {
  try {
    const res = await api.request<PlanUsage | { data?: PlanUsage }>(
      `/api/v1/users/user/plan-usage${teamQuery(team)}`,
      { auth: true, timeoutMs: 10000 },
    );
    // The typed client returns the body; the web reads `.data` on one shape —
    // accept both defensively (guest/error → null, web's own pattern).
    if (res && typeof res === 'object' && 'limits' in (res as object)) return res as PlanUsage;
    const inner = (res as { data?: PlanUsage } | null)?.data;
    return inner ?? (res as PlanUsage | null) ?? null;
  } catch {
    return null;
  }
}

/**
 * GET /api/v1/dashboard/feature-quota/summary — per-feature credit rows +
 * the trial-quota reset stamp. W73 FIX: the real body is
 * {data: {items: [...], reset_at}} (the dashboard chunk reads
 * `(await vW()).data` then `.items`/`.reset_at`); bare arrays and
 * `{items}` are accepted defensively. The old client expected a BARE
 * array — on live accounts it parsed [] and the sidebar widget's credits
 * row silently vanished.
 */
export interface FeatureQuotaSummary {
  items: FeatureQuotaItem[];
  /** ISO date — the "Quota resets at HH:mm tomorrow" stamp (agent_mode). */
  resetAt: string | null;
}

export async function fetchFeatureQuotaSummary(): Promise<FeatureQuotaSummary> {
  try {
    const res = await api.request<
      | FeatureQuotaItem[]
      | { items?: FeatureQuotaItem[]; reset_at?: string }
      | { data?: { items?: FeatureQuotaItem[]; reset_at?: string } }
    >('/api/v1/dashboard/feature-quota/summary', { auth: true, timeoutMs: 10000 });
    if (Array.isArray(res)) return { items: res, resetAt: null };
    const wrapped = (res as { data?: { items?: FeatureQuotaItem[]; reset_at?: string } } | null)?.data;
    const holder = wrapped ?? (res as { items?: FeatureQuotaItem[]; reset_at?: string } | null);
    const items = holder?.items;
    return {
      items: Array.isArray(items) ? items : [],
      resetAt: typeof holder?.reset_at === 'string' ? holder.reset_at : null,
    };
  } catch {
    return { items: [], resetAt: null };
  }
}

/** GET /api/v1/dashboard/token-usage/summary — tokens today / month / trend. */
export async function fetchTokenUsageSummary(team?: TeamContext): Promise<TokenUsageSummary | null> {
  try {
    const res = await api.request<TokenUsageSummary | { data?: TokenUsageSummary }>(
      `/api/v1/dashboard/token-usage/summary${teamQuery(team)}`,
      { auth: true, timeoutMs: 10000, headers: { 'Cache-Control': 'no-store' } },
    );
    const inner = (res as { data?: TokenUsageSummary } | null)?.data;
    return inner ?? (res as TokenUsageSummary | null) ?? null;
  } catch {
    return null;
  }
}

/**
 * GET /api/v1/users/user/plan/credit-usage — the usage-consumption source.
 * W73: accepts the DASHBOARD's range query (web Ae/Me):
 * {start_time: "YYYY-MM-DD 00:00:00", end_time: "YYYY-MM-DD 23:59:59"}
 * + team org/project params. The body is {data: {modelCreditDetail:
 * {modelUsage: {xTime[], modelDataList[]}}, creditActivity: {series[]}}}
 * (dashboard chunk Le/Me).
 */
export interface CreditUsageRange {
  /** Inclusive start day (local) — "YYYY-MM-DD 00:00:00" is sent. */
  startTime: string;
  /** Inclusive end day (local) — "YYYY-MM-DD 23:59:59" is sent. */
  endTime: string;
  team?: TeamContext;
}

export async function fetchCreditUsage(range?: CreditUsageRange): Promise<CreditUsage | null> {
  try {
    const params = new URLSearchParams();
    if (range) {
      params.set('start_time', `${range.startTime} 00:00:00`);
      params.set('end_time', `${range.endTime} 23:59:59`);
      if (range.team?.org_id) params.set('org_id', range.team.org_id);
      if (range.team?.project_id) params.set('project_id', range.team.project_id);
    }
    const qs = params.toString();
    const res = await api.request<CreditUsage | { data?: CreditUsage }>(
      `/api/v1/users/user/plan/credit-usage${qs ? `?${qs}` : ''}`,
      { auth: true, timeoutMs: 10000 },
    );
    const inner = (res as { data?: CreditUsage } | null)?.data;
    return inner ?? (res as CreditUsage | null) ?? null;
  } catch {
    return null;
  }
}

// ─── Chart normalizer (the web dashboard's Le transform) ──────────────────

/** One per-model stacked-bar series. */
export interface UsageChartSeries {
  label: string;
  values: number[];
}

/** Normalized chart data: day labels + per-model series + per-day totals. */
export interface UsageChartData {
  labels: string[];
  series: UsageChartSeries[];
  totals: number[];
}

/** The web chart's model cap (D) — beyond it the tail folds into "Other". */
const CHART_MODEL_CAP = 8;

/** Web Le parity: modelCreditDetail.modelUsage → per-model day series; the
 *  top (cap−1) models + an "Other" bucket; empty detail falls back to
 *  creditActivity.series totals as a single "Total" series. */
export function normalizeCreditUsageChart(data: CreditUsage | null | undefined): UsageChartData | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as {
    modelCreditDetail?: {
      modelUsage?: {
        xTime?: string[];
        modelDataList?: {
          modelName?: string;
          modelCode?: string;
          sortOrder?: number;
          values?: number[];
          usageList?: { date?: string; totalTokens?: number }[];
          [k: string]: unknown;
        }[];
      };
    };
    creditActivity?: { series?: { date?: string; totalTokens?: number }[] };
  };
  const usage = d.modelCreditDetail?.modelUsage;
  const labels =
    Array.isArray(usage?.xTime) && usage.xTime.length > 0
      ? usage.xTime.map(String)
      : (d.creditActivity?.series ?? []).map((s) => String(s.date ?? ''));
  const n = labels.length;
  if (n === 0) return null;

  // Per-model values: usageList (date → tokens) or a plain values array.
  const rows = (usage?.modelDataList ?? [])
    .map((m) => {
      const values = Array.from({ length: n }, () => 0);
      if (Array.isArray(m.usageList)) {
        const byDate = new Map(
          m.usageList.map((u) => [String(u.date ?? ''), Number(u.totalTokens ?? 0) || 0]),
        );
        labels.forEach((label, i) => {
          values[i] = byDate.get(String(label)) ?? byDate.get(String(label).slice(0, 10)) ?? 0;
        });
      } else if (Array.isArray(m.values) && m.values.length === n) {
        for (let i = 0; i < n; i++) values[i] = Number(m.values[i]) || 0;
      }
      return {
        label: m.modelName || m.modelCode || 'Other',
        values,
        sortOrder: typeof m.sortOrder === 'number' ? m.sortOrder : Number.MAX_SAFE_INTEGER,
      };
    })
    .filter((r) => r.values.some((v) => v > 0))
    .sort((a, b) => {
      const bySort = a.sortOrder - b.sortOrder;
      if (bySort !== 0) return bySort;
      const sumA = a.values.reduce((x, y) => x + y, 0);
      const sumB = b.values.reduce((x, y) => x + y, 0);
      return sumB - sumA;
    });

  let series: UsageChartSeries[] = rows;
  if (rows.length > CHART_MODEL_CAP) {
    const head = rows.slice(0, CHART_MODEL_CAP - 1);
    const tail = rows.slice(CHART_MODEL_CAP - 1);
    const folded = Array.from({ length: n }, (_, i) => tail.reduce((sum, r) => sum + r.values[i], 0));
    series = [...head, { label: 'Other', values: folded }];
  }
  if (series.length === 0) {
    // Fallback (web parity): the creditActivity totals as one series.
    const totals = (d.creditActivity?.series ?? []).map((s) => Number(s.totalTokens ?? 0) || 0);
    if (totals.length !== n || !totals.some((t) => t > 0)) return null;
    series = [{ label: 'Total', values: totals }];
  }
  const totalsOut = Array.from({ length: n }, (_, i) =>
    series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0),
  );
  return { labels, series, totals: totalsOut };
}

/**
 * GET /api/v1/users/user/subscription — the aggregated plan record. W73
 * FIX: the web (tZ) reads `Xk(e.data)` where the body is
 * {data: {selectedPlan: {planId, planType, level, organizationId,
 * projectId, ...}, allPlans, version, syncedAt}} — and Xk's fallback Wk()
 * is the FREE PLAN DEFAULT (planId 'free', personal/free). The old client
 * returned the RAW body (no unwrap) → planType undefined → the widget
 * could never tell free from paid. This wrapper normalizes to the
 * selectedPlan fields and mirrors the web's free default whenever the
 * record parses but has no plan fields. Only an actual request failure
 * (401 guest / network) returns null.
 */
export async function fetchSubscription(): Promise<SubscriptionInfo | null> {
  try {
    const res = await api.request<
      SubscriptionInfo | { data?: { selectedPlan?: SubscriptionInfo } | SubscriptionInfo }
    >('/api/v1/users/user/subscription', {
      auth: true,
      timeoutMs: 10000,
      headers: { 'Cache-Control': 'no-store' },
    });
    const data = (res as { data?: { selectedPlan?: SubscriptionInfo } | SubscriptionInfo } | null)?.data;
    const plan =
      data && typeof data === 'object' && 'selectedPlan' in (data as object)
        ? (data as { selectedPlan?: SubscriptionInfo }).selectedPlan
        : (data as SubscriptionInfo | undefined);
    const direct = plan ?? (res as SubscriptionInfo | null);
    if (direct && typeof direct === 'object' && (direct.planType || direct.level)) return direct;
    // Shape present but no plan fields — the web's Wk() free default.
    return { planId: 'free', planType: 'personal', level: 'free', isFallback: true };
  } catch {
    return null;
  }
}

// ─── Web-parity pickers (bundle xW/Bae/CW helpers) ────────────────────────

/** The FIVE-HOUR window meter: type TOKENS_LIMIT|CREDIT_LIMIT, unit 3, number 5. */
export function pickFiveHourLimit(limits: PlanLimit[] | undefined | null): PlanLimit | undefined {
  if (!Array.isArray(limits)) return undefined;
  return limits.find(l => (l?.type === 'TOKENS_LIMIT' || l?.type === 'CREDIT_LIMIT') && l?.unit === 3 && l?.number === 5);
}

/** The WEEKLY window meter: type TOKENS_LIMIT|CREDIT_LIMIT, unit 6. */
export function pickWeeklyLimit(limits: PlanLimit[] | undefined | null): PlanLimit | undefined {
  if (!Array.isArray(limits)) return undefined;
  return limits.find(l => (l?.type === 'TOKENS_LIMIT' || l?.type === 'CREDIT_LIMIT') && l?.unit === 6);
}

/** Remaining percent for display: clamp(0..100, round(100 - percentage)). */
export function limitRemainingPercent(limit: PlanLimit | undefined | null): number | null {
  if (!limit || typeof limit.percentage !== 'number' || !Number.isFinite(limit.percentage)) return null;
  return Math.max(0, Math.min(100, Math.round(100 - limit.percentage)));
}

/** The free-tier sidebar credit row: the feature-quota `agent_mode` item. */
export function pickAgentModeCredits(items: FeatureQuotaItem[]): FeatureQuotaItem | undefined {
  return items.find(i => i?.feature === 'agent_mode' && (i.status === 'available' || i.status === 'exhausted'));
}

/** nextResetTime → "HH:mm" (the web's dayjs format; null when absent). */
export function formatResetTime(limit: PlanLimit | undefined | null): string | null {
  const raw = limit?.nextResetTime;
  if (raw == null) return null;
  const d = typeof raw === 'number' ? new Date(raw < 1e12 ? raw * 1000 : raw) : new Date(String(raw));
  if (Number.isNaN(d.getTime())) return null;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
