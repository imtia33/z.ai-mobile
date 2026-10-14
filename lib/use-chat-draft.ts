/**
 * use-chat-draft — per-chat composer draft persistence (Task 9-e).
 *
 * Mobile port of the desktop src/lib/use-chat-draft.ts (commit c5be84c;
 * parity findings P-04 #55 / P-05 #55 / P-17 §6e). The desktop contract is
 * preserved EXACTLY — only the storage substrate differs (see storage()
 * below). The real bug this fixes: the mobile composer's internal text state
 * used to carry across chat switches (app/(chat)/index.tsx deliberately kept
 * it), so chat A's half-typed draft leaked into chat B.
 *
 * WHAT: the composer's text survives an app restart, scoped STRICTLY to the
 * chat it was typed in. Keys (desktop-verbatim naming):
 *
 *   `zai.chat-draft.<chatId>`          payload JSON { t: text, ts: epoch-ms }
 *   `zai.chat-draft._index`            LRU index — MRU-first array of chat
 *                                      ids, capped at MAX_DRAFTS (50); the
 *                                      evicted ids' keys are deleted so
 *                                      storage cannot grow unbounded.
 *
 * SUBSTRATE (the one mobile adaptation): desktop uses window.localStorage.
 * Mobile keeps localStorage on web builds, and on native stores the SAME
 * key→value map inside one JSON file (`chat-drafts.json`) in the app's
 * document directory through the modern expo-file-system root API
 * (lib/native-caps getFileSystemNext — never the legacy entry). The File
 * API is synchronous, so every storage call stays SYNC like localStorage and
 * the desktop ordering guarantees carry over unchanged. Every access is
 * try/catch-silent: a missing native module (dev build), corrupt file or
 * failed write degrades to "no draft" / memory-only — never a crash.
 *
 * CONTRACT (desktop-verbatim):
 *  · SAVE — debounced (SAVE_DEBOUNCE_MS) on every text change, keyed by the
 *    chat id CURRENT AT SCHEDULE TIME (captured into the pending slot, never
 *    re-resolved at fire time). An empty text REMOVES the key (no tombstones).
 *  · RESTORE — on mount and on every chat-id change, strictly from the new
 *    id's key (no draft → ''). Restore is a plain state set through
 *    onRestore — it never dispatches synthetic input events, so IME
 *    composition and the multiline autosize behave exactly like the existing
 *    limit-rollback ref.setText path.
 *  · CLEAR — notifySent() drops the draft key of the chat the send happened
 *    in. Wired AFTER the screen's onSend accepted the turn (the optimistic
 *    user bubble is enqueued synchronously inside onSend) and before the
 *    composer's own setText(''). The pending debounced save is cancelled so
 *    a trailing timer cannot resurrect the sent text. The limit-rollback
 *    flow (screen ref.setText on MODEL_CONCURRENCY_LIMIT / 429) re-enters
 *    the save loop, so a rolled-back unsent message becomes a draft again.
 *  · NEW-CHAT EDGE — a brand-new chat has NO id yet (the composer's chatId
 *    prop is undefined until the first send mints one): the draft stays
 *    MEMORY-ONLY (nothing is scheduled under a null key). When the first
 *    send creates the chat, the composer text is already cleared by that
 *    send and the prop flip null→<id> restores '' for the fresh id — no
 *    write, no leak. Quitting before the first send therefore loses that
 *    draft (accepted trade-off: a global "unnamed chat" slot would leak
 *    text across DIFFERENT fresh chats).
 *  · KEY-SWAP SAFETY — on an id change the pending write is FLUSHED under
 *    its captured key first, ownership swaps, then the new id hydrates. The
 *    save pass that observed the id change skips scheduling (the `text` it
 *    still sees belongs to the OLD chat) — the restore's own re-render
 *    re-schedules. This is what prevents an A→B switch writing A's text
 *    under B's key.
 *  · GUARDS — every storage/JSON access is try/catch-silent: failures
 *    degrade to "no draft", never to a crash. Keys are chat-id scoped (ids
 *    are globally unique server-side) — deliberately account-agnostic.
 */

import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { getFileSystemNext } from './native-caps';

const KEY_PREFIX = 'zai.chat-draft.';
const INDEX_KEY = 'zai.chat-draft._index';
/** LRU cap — the most recent 50 chat ids keep a draft (mission cap). */
const MAX_DRAFTS = 50;
/** Debounce for the save (mission ~300 ms). */
const SAVE_DEBOUNCE_MS = 300;
/** Native store file — one JSON document in Paths.document (persists across
 * restarts; NOT the OS-evicted cache directory). */
const STORE_FILE = 'chat-drafts.json';

/** The minimal KV surface the desktop helpers need (localStorage's shape). */
interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/* ── Native substrate: one JSON file behind a lazy, synchronous KV map ──── */

/** Lazily hydrated key→value map (the chat-drafts.json content). */
let nativeKv: Record<string, string> | null = null;

function loadNativeKv(): Record<string, string> {
  if (nativeKv) return nativeKv;
  nativeKv = {};
  try {
    const fs = getFileSystemNext();
    if (fs) {
      const file = new fs.File(fs.Paths.document, STORE_FILE);
      // `exists` is a property and `textSync()` the sync read (the modern
      // root API — File.d.ts / NativeFileSystem.types.d.ts).
      if (file.exists) {
        const parsed: unknown = JSON.parse(file.textSync());
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if (typeof v === 'string') nativeKv[k] = v;
          }
        }
      }
    }
  } catch {
    // Corrupt/unreadable store ≈ no drafts (a fresh map; writes below are
    // best-effort and will simply overwrite the damaged file).
  }
  return nativeKv;
}

function persistNativeKv(kv: Record<string, string>): void {
  try {
    const fs = getFileSystemNext();
    if (!fs) return; // module unavailable — memory-only degrade
    const file = new fs.File(fs.Paths.document, STORE_FILE);
    file.write(JSON.stringify(kv));
  } catch {
    /* silent — persistence is best-effort, never a crash */
  }
}

/** Storage accessor — null on web-SSR or when access throws (privacy mode). */
function storage(): DraftStorage | null {
  try {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined') return null;
      return window.localStorage; // desktop-verbatim substrate on web
    }
    const kv = loadNativeKv();
    return {
      getItem: (key: string) => (key in kv ? kv[key] : null),
      setItem: (key: string, value: string) => {
        kv[key] = value;
        persistNativeKv(kv);
      },
      removeItem: (key: string) => {
        if (key in kv) {
          delete kv[key];
          persistNativeKv(kv);
        }
      },
    };
  } catch {
    return null;
  }
}

function readIndex(s: DraftStorage): string[] {
  try {
    const raw = s.getItem(INDEX_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

function writeIndex(s: DraftStorage, ids: string[]): void {
  try {
    s.setItem(INDEX_KEY, JSON.stringify(ids));
  } catch {
    /* silent */
  }
}

/** MRU bump + cap: the touched id moves to the front; evicted keys die. */
function touchLru(s: DraftStorage, chatId: string): void {
  const next = [chatId, ...readIndex(s).filter((id) => id !== chatId)];
  const evicted = next.slice(MAX_DRAFTS);
  writeIndex(s, next.slice(0, MAX_DRAFTS));
  for (const id of evicted) {
    try {
      s.removeItem(KEY_PREFIX + id);
    } catch {
      /* silent */
    }
  }
}

/** Stored draft text for a chat id (null = none/corrupt). Reading IS using
 *  (a non-empty restore bumps the LRU too). */
function readDraft(s: DraftStorage, chatId: string): string | null {
  try {
    const raw = s.getItem(KEY_PREFIX + chatId);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    const t = (parsed as { t?: unknown } | null)?.t;
    const text = typeof t === 'string' ? t : null;
    if (text !== null && text.length > 0) touchLru(s, chatId);
    return text;
  } catch {
    return null; // corrupt payload ≈ no draft
  }
}

function writeDraft(s: DraftStorage, chatId: string, text: string): void {
  try {
    if (text.length === 0) {
      s.removeItem(KEY_PREFIX + chatId); // empty draft = no draft
    } else {
      s.setItem(KEY_PREFIX + chatId, JSON.stringify({ t: text, ts: Date.now() }));
      touchLru(s, chatId);
    }
  } catch {
    /* silent — quota/privacy failures degrade to no persistence */
  }
}

function removeDraft(s: DraftStorage, chatId: string): void {
  try {
    s.removeItem(KEY_PREFIX + chatId);
  } catch {
    /* silent */
  }
}

export interface UseChatDraftOptions {
  /** Active chat id (the composer's chatId prop, null = brand-new chat);
   *  null keeps the draft memory-only (see the NEW-CHAT EDGE above). */
  chatId: string | null;
  /** Current composer text — the persisted payload. */
  text: string;
  /** Restore sink: the composer's setText (a state set, never an input event). */
  onRestore: (text: string) => void;
}

export interface UseChatDraftResult {
  /** Call once the screen's onSend ACCEPTED the turn (message enqueued):
   *  cancels the pending save and drops the sending chat's draft key. */
  notifySent: () => void;
}

export function useChatDraft({
  chatId,
  text,
  onRestore,
}: UseChatDraftOptions): UseChatDraftResult {
  /** The chat id the CURRENT composer text belongs to. Starts as a sentinel
   *  (≠ null!) so the mount pass always restores — a composer remount with a
   *  non-null id must hydrate from storage, not inherit ''. */
  const ownerIdRef = useRef<string | null | undefined>(undefined);
  /** Pending debounced write — the key is captured AT SCHEDULE TIME. */
  const pendingRef = useRef<{ key: string; text: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;
  /** Set on the pass that just restored: the `text` seen there still belongs
   *  to the PREVIOUS chat and must never be saved under the NEW key. */
  const skipScheduleRef = useRef(false);

  const cancelPending = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = null;
  }, []);

  /** Write the pending draft under ITS captured key (debounce fire / swap). */
  const flushPending = useCallback(() => {
    const pending = pendingRef.current;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = null;
    const s = storage();
    if (!s || !pending) return;
    writeDraft(s, pending.key, pending.text);
  }, []);

  // Save scheduler + restore driver in ONE effect so an id-change pass can
  // order [flush old → swap owner → restore new → skip the stale schedule].
  useEffect(() => {
    const idChanged = ownerIdRef.current !== chatId;
    if (idChanged) {
      // 1. The old chat's latest keystrokes (still inside the debounce)
      //    land under the OLD key before anything else happens.
      flushPending();
      // 2. Swap ownership, then hydrate STRICTLY from the new id's key.
      ownerIdRef.current = chatId;
      skipScheduleRef.current = true;
      const s = storage();
      const restored = s && chatId !== null ? readDraft(s, chatId) : null;
      onRestoreRef.current(restored ?? '');
    }
    if (chatId === null) {
      // Memory-only mode (brand-new chat, no id yet — see docblock edge).
      cancelPending();
      return;
    }
    if (skipScheduleRef.current) {
      skipScheduleRef.current = false;
      return; // the restore's own re-render schedules the fresh text
    }
    if (!idChanged) {
      // Debounced save. The pending slot captures {key, text} NOW so a chat
      // switch can always flush it to the right place.
      pendingRef.current = { key: chatId, text };
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        flushPending();
      }, SAVE_DEBOUNCE_MS);
    }
  }, [text, chatId, cancelPending, flushPending]);

  // Unmount hygiene: last-writer flush (a remount re-hydrates via storage).
  useEffect(() => () => flushPending(), [flushPending]);

  const notifySent = useCallback(() => {
    const key = ownerIdRef.current;
    cancelPending(); // a trailing debounce must not resurrect the sent text
    const s = storage();
    if (s && typeof key === 'string') removeDraft(s, key);
  }, [cancelPending]);

  return { notifySent };
}
