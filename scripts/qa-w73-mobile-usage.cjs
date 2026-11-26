#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * qa-w73-mobile-usage.cjs — [W73 mobile] the usage widget + dashboard port.
 *
 *   A. lib/usage-api — the FIXED body shapes (subscription
 *      {data:{selectedPlan}} + the Wk() free default, feature-quota
 *      {data:{items, reset_at}}, credit-usage range query + the Le chart
 *      normalizer) riding api.request.
 *   B. DrawerUserBar — the USAGE REMAINING widget (snapshot-gated header,
 *      Free/Credits or 5h/Weekly meters) + the "Usage dashboard" menu row
 *          that pushes /(chat)/usage.
 *   C. The routed dashboard screen — web SettingsDashboardPage parity.
 *
 * Prints `SUMMARY: <n> passed, <n> failed`; exit non-zero on any failure.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0;
let failed = 0;

function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${name}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function readRel(p) {
  return fs.readFileSync(path.join(ROOT, p), 'utf8');
}

/* ── A. usage-api ─────────────────────────────────────────────────────── */

console.log('A. usage-api (the fixed shapes)');
const api = readRel('lib/usage-api.ts');

check(
  'A1 subscription: {data:{selectedPlan}} unwrap + the web Wk() FREE default',
  /selectedPlan\?: SubscriptionInfo/.test(api) && /planId: 'free', planType: 'personal', level: 'free', isFallback: true/.test(api),
);
check(
  'A2 feature-quota: {data:{items, reset_at}} → {items, resetAt}',
  /resetAt: string \| null/.test(api) && /Array\.isArray\(items\) \? items : \[\]/.test(api),
);
check(
  'A3 credit-usage range query + the Le chart normalizer (Other fold, Total fallback)',
  /start_time', `\$\{range\.startTime\} 00:00:00`/.test(api) && /normalizeCreditUsageChart/.test(api) && /CHART_MODEL_CAP = 8/.test(api),
);
check('A4 rides the mobile api.request (auth + base + timeout)', /api\.request</.test(api));

/* ── B. the user-bar widget + entry ───────────────────────────────────── */

console.log('B. the drawer user bar');
const bar = readRel('components/history/DrawerUserBar.tsx');

check(
  'B1 the usage snapshot loads on popup open (session-gated, degrade-to-null)',
  /menuOpen \|\| !user/.test(bar) && /setUsageSnapshot\(null\)/.test(bar),
);
check(
  'B2 the widget renders Free/Upgrade/Credits OR the 5h/Weekly meters with HH:mm resets',
  /USAGE REMAINING/.test(bar) && /Upgrade/.test(bar) && /Credits/.test(bar) && /5 hours/.test(bar) && /formatResetTime/.test(bar),
);
check(
  'B3 the "Usage dashboard" menu row pushes /(chat)/usage',
  /Usage dashboard/.test(bar) && /router\.push\('\/\(chat\)\/usage'\)/.test(bar),
);

/* ── C. the dashboard screen ──────────────────────────────────────────── */

console.log('C. the dashboard screen');
const screen = readRel('components/dashboard/UsageDashboardScreen.tsx');
const route = readRel('app/(chat)/usage.tsx');

check(
  'C1 web-parity KPI cards (Tokens used today + vs. last time / Total tokens used + MTD)',
  /Tokens used today/.test(screen) && /vs\. last time/.test(screen) && /Total tokens used/.test(screen) && /Month to date \(MTD\)/.test(screen),
);
check(
  'C2 Usage consumption: 7/30-day segmented + stacked model bars + legend',
  /Usage consumption/.test(screen) && /\['7', '30'\] as const/.test(screen) && /SERIES_COLORS/.test(screen) && /Daily token usage by model/.test(screen),
);
check(
  'C3 Daily Trial Quota: the 4 feature rows + the reset hint + Unlimited/Not activated',
  /Daily Trial Quota/.test(screen) && /Work tasks/.test(screen) && /Advanced Search/.test(screen) && /Long-term task/.test(screen) && /Cron Trigger/.test(screen) && /Quota resets at/.test(screen) && /Unlimited/.test(screen) && /Not activated/.test(screen),
);
check('C4 plan meters ride along (Usage remaining + resets)', /Usage remaining/.test(screen) && /pickFiveHourLimit/.test(screen) && /formatResetTime/.test(screen));
check('C5 the data-source note (web copy)', /Usage stats cover the whole API account, not only this app\./.test(screen));
check('C6 the route wraps the screen in ScreenContainer', /ScreenContainer/.test(route) && /UsageDashboardScreen/.test(route));

/* ── SUMMARY ─────────────────────────────────────────────────────────── */

console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
