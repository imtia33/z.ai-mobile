/**
 * lib/history.ts — chat-history grouping + search helpers for the history
 * drawer (components/history/ChatHistoryDrawer.tsx).
 *
 * ─── PORT CHARTER ────────────────────────────────────────────────────────
 * FORM (Amplify, ported EXACTLY — bins & formatting logic verbatim-adapted):
 *   1. date-binning.ts → binDates()/dateCategory(): newest-first sort, then
 *      bins in first-seen order — Today / Yesterday / weekday (`EEE`, e.g.
 *      "Mon") / Past 30 Days / month (`LLL`, e.g. "Jan") / "LLL yyyy"
 *      (e.g. "Jan 2023"). date-fns is NOT installed in the Expo app, so the
 *      six date-fns predicates/formatters the file uses are re-implemented
 *      below with identical local-time semantics (isToday, isYesterday,
 *      isThisWeek [weeks start Sunday, date-fns default], isAfter, subDays,
 *      isThisYear, format `EEE`/`LLL`).
 *   2. useSearchFilter.ts → filterChats(): client-side
 *      `toLowerCase().includes()` match (Amplify's searchFields default is
 *      'description' — our equivalent field is `title`), driven through a
 *      300 ms debounce (same constant, useSearchFilter.ts:14) via the
 *      useChatSearchFilter() hook, whose return shape mirrors Amplify's
 *      { searchQuery, filteredItems, handleSearchChange }.
 *
 * SUBSTANCE (z.ai documented contract — R3 only):
 *   - Input is ChatSummary[] from R3 L1 (GET /api/v1/chats/?page=N) whose
 *     `updated_at` is unix SECONDS (R3 §2.5). Amplify's ChatHistoryItem
 *     carries an ISO `timestamp` string — the mapping happens once here
 *     (unixSecondsToDate) and the rest of the port is untouched logic.
 *   - zaiTimeRangeLabel() is the verbatim port of z.ai-web's qw(timestamp)
 *     helper (R3 §7.11) — the client-side `time_range` field the bundle
 *     stamps onto each list summary. Exported via withTimeRanges() so
 *     consumers can fill the reserved ChatSummary.time_range field
 *     (lib/types.ts:117) with z.ai-web parity labels. The drawer renders
 *     the AMPLIFY bins (mission: date-binning.ts exactly) — qw is kept for
 *     cross-surface parity per R3 §7.11.
 *   - No Amplify persistence (IndexedDB/db.ts) is ported — history data
 *     comes exclusively from lib/chat-api.ts (R3 L1/L2).
 */
import { useEffect, useMemo, useState } from 'react';
import type { ChatSummary } from './types';

// ─── Unix-seconds mapping (R3 §2.5: updated_at / created_at are seconds) ──

/** ChatSummary.updated_at (unix seconds) → Date. */
export function unixSecondsToDate(seconds: number): Date {
  return new Date(seconds * 1000);
}

// ─── date-fns-equivalent local-time helpers (identical semantics) ─────────

function startOfDay(d: Date): Date {
  const s = new Date(d);
  s.setHours(0, 0, 0, 0);
  return s;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** date-fns subDays. */
function subDays(d: Date, amount: number): Date {
  const s = new Date(d);
  s.setDate(s.getDate() - amount);
  return s;
}

/** date-fns isAfter (strict time comparison). */
function isAfter(a: Date, b: Date): boolean {
  return a.getTime() > b.getTime();
}

/** date-fns isThisYear. */
function isThisYear(d: Date, now: Date): boolean {
  return d.getFullYear() === now.getFullYear();
}

/**
 * date-fns isSameWeek with the default weekStartsOn = 0 (Sunday): two dates
 * are in the same week when their (Sunday-anchored) week starts coincide.
 */
function startOfWeek(d: Date, weekStartsOn = 0): Date {
  const day = d.getDay();
  const diff = (day < weekStartsOn ? 7 : 0) + day - weekStartsOn;
  return startOfDay(subDays(d, diff));
}

function isThisWeek(d: Date, now: Date): boolean {
  return startOfWeek(d).getTime() === startOfWeek(now).getTime();
}

// format tokens used by date-binning.ts
const EEE = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const LLL = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

// ─── binDates — EXACT port of Amplify sidebar/date-binning.ts ────────────

export interface Bin<T> {
  category: string;
  items: T[];
}

/**
 * Port of `binDates(_list: ChatHistoryItem[])`:
 * sort newest-first, group into bins keyed by `dateCategory`, bins emitted
 * in first-seen order. Generic over the item so both ChatSummary (R3 L1)
 * and Chat (R3 L2 pinned) work; only `updated_at` (unix seconds) is read.
 */
export function binDates<T extends { updated_at: number }>(_list: T[]): Array<Bin<T>> {
  const list = [..._list].sort(
    (a, b) => unixSecondsToDate(b.updated_at).getTime() - unixSecondsToDate(a.updated_at).getTime(),
  );

  const binLookup: Record<string, Bin<T>> = {};
  const bins: Array<Bin<T>> = [];

  list.forEach((item) => {
    const category = dateCategory(unixSecondsToDate(item.updated_at));

    if (!(category in binLookup)) {
      const bin = {
        category,
        items: [item],
      };

      binLookup[category] = bin;

      bins.push(bin);
    } else {
      binLookup[category].items.push(item);
    }
  });

  return bins;
}

/** Exact port of `dateCategory(date: Date)` (date-binning.ts:32–59). */
export function dateCategory(date: Date): string {
  const now = new Date();

  if (isSameDay(date, now)) {
    return 'Today';
  }

  if (isSameDay(date, subDays(now, 1))) {
    return 'Yesterday';
  }

  if (isThisWeek(date, now)) {
    // e.g., "Mon" instead of "Monday"
    return EEE[date.getDay()];
  }

  const thirtyDaysAgo = subDays(now, 30);

  if (isAfter(date, thirtyDaysAgo)) {
    return 'Past 30 Days';
  }

  if (isThisYear(date, now)) {
    // e.g., "Jan" instead of "January"
    return LLL[date.getMonth()];
  }

  // e.g., "Jan 2023" instead of "January 2023"
  return `${LLL[date.getMonth()]} ${date.getFullYear()}`;
}

// ─── filterChats — port of useSearchFilter's match over the title ────────

/**
 * Port of useSearchFilter's filteredItems memo (useSearchFilter.ts:27–45):
 * empty/whitespace query → all items; otherwise case-insensitive
 * `toLowerCase().includes()` over the search field. Amplify's default
 * searchFields is ['description']; the z.ai equivalent field is `title`.
 * No server-side chat-search endpoint exists in R1–R12 (R3 §8.8 confirms
 * filter params are ignored on the list endpoint), so client-side filtering
 * over fetched pages is the only contract-clean search (review-4e §2.2.4).
 */
export function filterChats<T extends { title: string }>(chats: T[], query: string): T[] {
  if (!query.trim()) {
    return chats;
  }

  const q = query.toLowerCase();

  return chats.filter((chat) =>
    typeof chat.title === 'string' ? chat.title.toLowerCase().includes(q) : false,
  );
}

/**
 * Port of Amplify's `debounce` util (~/utils/debounce) as used by
 * useSearchFilter — trailing-edge, `wait` ms. Adds .cancel() so hook
 * cleanup can clear the pending timer on unmount.
 */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  waitMs: number,
): ((...args: A) => void) & { cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const wrapped = (...args: A) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, waitMs);
  };

  wrapped.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return wrapped;
}

export const SEARCH_DEBOUNCE_MS = 300; // useSearchFilter.ts:14 default

/**
 * React port of `useSearchFilter` (useSearchFilter.ts:11–52) — same return
 * shape { searchQuery, filteredItems, handleSearchChange } with searchFields
 * fixed to the chat title and the 300 ms debounce applied to
 * handleSearchChange (call it from TextInput onChangeText, uncontrolled
 * input, exactly like Menu.client.tsx:437–443).
 */
export function useChatSearchFilter<T extends { title: string }>(
  items: T[],
  debounceMs: number = SEARCH_DEBOUNCE_MS,
) {
  const [searchQuery, setSearchQuery] = useState('');

  const debouncedSetSearch = useMemo(
    () => debounce(setSearchQuery, debounceMs),
    [debounceMs],
  );

  useEffect(() => () => debouncedSetSearch.cancel(), [debouncedSetSearch]);

  const handleSearchChange = (text: string) => {
    debouncedSetSearch(text);
  };

  const filteredItems = useMemo(() => filterChats(items, searchQuery), [items, searchQuery]);

  return { searchQuery, filteredItems, handleSearchChange };
}

// ─── z.ai-web time_range parity (R3 §7.11 qw() port) ──────────────────────

/**
 * Verbatim port of the z.ai-web bundle's qw(timestamp) helper (R3 §7.11) —
 * the client-side bin labels chat.z.ai stamps onto every list summary:
 * "Today" / "Yesterday" / "Previous 7 days" / "Previous 30 days" /
 * <month long name> / <year>. Input is unix seconds (t * 1e3 in the source).
 * Kept for cross-surface parity and to fill ChatSummary.time_range
 * (lib/types.ts:117) — the drawer's DISPLAY bins stay the Amplify
 * date-binning.ts port above per the port mission.
 */
export function zaiTimeRangeLabel(updatedAtSeconds: number): string {
  const now = new Date();
  const d = new Date(updatedAtSeconds * 1e3);
  const ageDays = (now.getTime() - d.getTime()) / (1e3 * 3600 * 24);
  const nowY = now.getFullYear(), nowM = now.getMonth(), nowD = now.getDate();
  const dY = d.getFullYear(), dM = d.getMonth(), dD = d.getDate();

  if (nowY === dY && nowM === dM && nowD === dD) return 'Today';
  if (nowY === dY && nowM === dM && nowD - dD === 1) return 'Yesterday';
  if (ageDays <= 7) return 'Previous 7 days';
  if (ageDays <= 30) return 'Previous 30 days';
  if (nowY === dY) return d.toLocaleString('en-US', { month: 'long' });
  return dY.toString();
}

/** R3 §7.11 bundle behavior: `o.map(l => ({ ...l, time_range: qw(l.updated_at) }))`. */
export function withTimeRanges(chats: ChatSummary[]): Array<ChatSummary & { time_range: string }> {
  return chats.map((c) => ({ ...c, time_range: zaiTimeRangeLabel(c.updated_at) }));
}
