#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';
/* qa-run-all.cjs — mobile QA driver (I20).
 *
 * Runs every registered mobile QA suite sequentially, foreground only.
 * Per-step timeout 30s. Prints each suite's output, then a summary table;
 * exits non-zero on any FAIL or TIMEOUT. No emulator, no network, no npm —
 * plain node child procs (the z.ai.windows scripts/qa-w12-run-all.cjs
 * pattern, mirrored for the mobile repo's fresh registry).
 *
 * Suite contract (Windows qa-wNN parity): each script prints a final
 * `SUMMARY: <n> passed, <n> failed[, <m> warned]` line and exits non-zero
 * on failure. Warnings never fail a step.
 *
 * Options: --quiet (table + failing steps only), --only=<step>.
 */

const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const STEP_TIMEOUT_MS = 30000;

function argVal(name) {
  const inline = process.argv.find((a) => a.startsWith('--' + name + '='));
  if (inline) return inline.slice(name.length + 3);
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : undefined;
}

const STEPS = [
  { name: 'port-wave', script: 'qa-port-wave.cjs' },
];

function main() {
  const quiet = process.argv.includes('--quiet');
  const only = argVal('only');
  const steps = only ? STEPS.filter((s) => s.name === only) : STEPS;
  if (!steps.length) {
    console.error(`unknown --only='${only}' — steps: ${STEPS.map((s) => s.name).join(', ')}`);
    process.exit(2);
  }

  const rows = [];
  for (const step of steps) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', step.script)], {
      timeout: STEP_TIMEOUT_MS,
      encoding: 'utf8',
    });
    const timedOut = r.signal === 'SIGTERM' || !!(r.error &&
      (r.error.code === 'ETIMEDOUT' || r.error.code === 'ABORT'));
    const status = timedOut ? 'TIMEOUT' : r.status === 0 ? 'PASS' : 'FAIL';
    const out = (r.stdout || '');
    const sum = /SUMMARY:\s*(\d+)\s+passed,\s*(\d+)\s+failed(?:,\s*(\d+)\s+warned)?/.exec(out);
    rows.push({
      name: step.name,
      status,
      ms: Date.now() - t0,
      passed: sum ? Number(sum[1]) : '?',
      failed: sum ? Number(sum[2]) : '?',
      warned: sum && sum[3] !== undefined ? Number(sum[3]) : 0,
    });
    if (!quiet || status !== 'PASS') {
      console.log(`\n────── ${step.name} (${status}, ${rows[rows.length - 1].ms}ms) ──────`);
      if (out) process.stdout.write(out.trimEnd() + '\n');
      if (r.stderr) process.stdout.write(r.stderr.trimEnd() + '\n');
      if (timedOut) console.log(`[FAIL] step exceeded ${STEP_TIMEOUT_MS}ms — killed`);
    }
  }

  console.log('\n════════ MOBILE QA — SUMMARY ════════');
  console.log('step'.padEnd(14) + 'result'.padEnd(9) + 'checks'.padEnd(26) + 'time');
  let bad = 0;
  for (const row of rows) {
    console.log(row.name.padEnd(14) + row.status.padEnd(9) +
      `${row.passed} pass / ${row.failed} fail / ${row.warned} warn`.padEnd(26) + `${row.ms}ms`);
    if (row.status !== 'PASS') bad++;
  }
  console.log('────────────────────────────────────');
  console.log(`${rows.length - bad}/${rows.length} steps PASSED${bad ? ` — ${bad} step(s) NOT green` : ' — all green'}`);
  process.exit(bad ? 1 : 0);
}

main();
