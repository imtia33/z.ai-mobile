/**
 * lib/crash-log.ts — on-device crash report persistence (FX-5).
 *
 * RN port of the desktop crash-recovery layer (commit 761d7de family —
 * electron/main.cjs [F-02] process-level safety net, crash-marker.json
 * breadcrumb). The repo root carries REAL crash logs from the owner's phone
 * (zai-phone-crash-log.txt / crash-log.txt: `ai.zai.mobile` dying in a
 * SoLoader libfbjni storm while the whole system crashed around it) — this
 * failure class is live, and a phone that reboots mid-crash loses everything
 * that was only in memory. Persisting render-crash reports to the app's
 * document directory gives the owner the same breadcrumb the desktop has:
 * "previous session crashed at <time> — origin=<…> message=<…>".
 *
 * Contract:
 *   · NEVER THROWS — a crash logger that throws inside componentDidCatch
 *     would eat the original error. Every FS operation is guarded; a failure
 *     degrades to "report not persisted" (the UI still shows the error).
 *   · Timestamped one-JSON-file-per-crash under <document>/crash-logs/
 *     (crash-YYYYMMDD-HHMMSS-mmm-R.json) so files sort lexically by time.
 *   · Capped rotation: at most MAX_CRASH_FILES files survive; on every write
 *     the oldest files beyond the cap are deleted (bounded disk usage).
 *   · expo-file-system NEW API (File/Directory/Paths — SDK 54+; the legacy
 *     writeAsStringAsync API no longer exists in SDK 57).
 *   · No secrets: crash reports carry error text + stacks + app/os version
 *     only. Credential material (keys, tokens, device secrets) is NEVER
 *     written here.
 */

import { Directory, File, Paths } from 'expo-file-system';

/** Subdirectory of the app document directory holding crash reports. */
const CRASH_DIR_NAME = 'crash-logs';

/** Rotation cap — the N most recent crash files are kept, older ones deleted. */
export const MAX_CRASH_FILES = 20;

/** One persisted crash report (the exact JSON shape on disk). */
export interface CrashReport {
  /** ISO timestamp of when the crash was captured. */
  at: string;
  /** Short human-readable origin (e.g. 'react-error-boundary'). */
  source: string;
  /** Error message (String(error.message)). */
  message: string;
  /** Error.stack, when available. */
  stack?: string | null;
  /** React componentStack from error boundaries, when available. */
  componentStack?: string | null;
  /** App version (expo-constants expoConfig.version) for triage. */
  appVersion?: string | null;
  /** `${Platform.OS} ${Platform.Version}` for triage. */
  os?: string | null;
}

function crashDirectory(): Directory {
  return new Directory(Paths.document, CRASH_DIR_NAME);
}

/** Lexically-sortable timestamp: 20261010-213012-482 → sorts == chronological. */
function timestampForFilename(d = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const date = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  const time = `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  return `${date}-${time}-${p(d.getMilliseconds(), 3)}`;
}

function randomSuffix(): string {
  let out = '';
  try {
    const c = (globalThis as { crypto?: { getRandomValues?: (b: Uint8Array) => Uint8Array } }).crypto;
    if (typeof c?.getRandomValues === 'function') {
      const b = new Uint8Array(2);
      c.getRandomValues(b);
      out = ((b[0] << 8) | b[1]).toString(36);
    }
  } catch {
    // Fall through to Math.random — the suffix only avoids name collisions.
  }
  if (!out) out = Math.floor(Math.random() * 0xffff).toString(36);
  return out;
}

/** Crash files sorted newest-first (timestamped names sort lexically). */
export function listCrashFiles(): File[] {
  try {
    const dir = crashDirectory();
    if (!dir.exists) return [];
    const entries = dir.list();
    return entries
      .filter((e): e is File => e instanceof File && e.name.startsWith('crash-'))
      .sort((a, b) => (a.name < b.name ? 1 : -1));
  } catch {
    return [];
  }
}

/** Delete the oldest files beyond MAX_CRASH_FILES. Never throws. */
function rotate(): void {
  try {
    const files = listCrashFiles();
    for (const f of files.slice(MAX_CRASH_FILES)) {
      try {
        f.delete();
      } catch {
        // A stuck file must not break the rotation loop.
      }
    }
  } catch {
    // Never propagate.
  }
}

/**
 * Persist a crash report. Resolves with the file name (e.g.
 * 'crash-20261010-213012-482-3f.json') or null when persistence was not
 * possible (storage failure — the caller still has the in-memory error).
 * Never throws.
 */
export async function persistCrash(report: Omit<CrashReport, 'at'> & { at?: string }): Promise<string | null> {
  try {
    const dir = crashDirectory();
    try {
      if (!dir.exists) dir.create({ intermediates: true });
    } catch {
      // exists false negative or create raced — the file write below will
      // surface a real failure.
    }
    const file = new File(dir, `crash-${timestampForFilename()}-${randomSuffix()}.json`);
    const full: CrashReport = {
      at: report.at ?? new Date().toISOString(),
      source: report.source,
      message: report.message,
      stack: report.stack ?? null,
      componentStack: report.componentStack ?? null,
      appVersion: report.appVersion ?? null,
      os: report.os ?? null,
    };
    file.write(JSON.stringify(full, null, 2));
    rotate();
    return file.name;
  } catch {
    return null;
  }
}

/** Read one crash report's raw JSON text. Null when unreadable. */
export function readCrashFile(name: string): string | null {
  try {
    if (!/^crash-[\w.-]+\.json$/.test(name)) return null; // no traversal
    const file = new File(crashDirectory(), name);
    if (!file.exists) return null;
    return file.textSync();
  } catch {
    return null;
  }
}

/** Human-readable multi-report dump for the Copy-to-clipboard affordance. */
export function formatRecentCrashesForCopy(limit = 3): string {
  try {
    const files = listCrashFiles().slice(0, limit);
    if (!files.length) return 'No crash reports stored on this device.';
    const parts = files.map((f) => readCrashFile(f.name) ?? `/* ${f.name}: unreadable */`);
    return `Zynx crash reports (${files.length} most recent of ${MAX_CRASH_FILES} kept):\n\n${parts.join(
      '\n\n----\n\n',
    )}`;
  } catch {
    return 'Zynx crash reports: could not be read.';
  }
}

/** Number of stored crash reports (diagnostic). */
export function crashReportCount(): number {
  return listCrashFiles().length;
}
