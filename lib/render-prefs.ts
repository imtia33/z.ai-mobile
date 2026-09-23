/**
 * Global render preference (user directive, 2026-09-23): the universal
 * "Render Reasoning Contents" toggle PERSISTS — "so that we can go to a new
 * chat and use that config again". A new chat (and the next app launch)
 * inherits the last pick instead of resetting to the default.
 *
 * Scope: this is a GLOBAL preference (like the per-mode model pref), not a
 * per-chat field — it is pure render-side state, never part of a chat's
 * request contract, so there is nothing to serialize onto the server chat
 * record. SecureStore on native, localStorage on web — the exact
 * model-prefs.ts pattern.
 *
 * Toggle-back semantics (documented for the user's question "what happens
 * when we toggle the render back"): the STORE always holds full-fidelity
 * messages, so turning rendering back ON is a pure provider swap — the
 * visible rows return to their ORIGINAL message objects, and every VISIBLE
 * row with reasoning re-renders exactly once. ThinkingPanels mount in their
 * default COLLAPSED state (header chrome only — near-zero cost; the
 * reasoning body mounts only on tap), subagent chains regain their reasoning
 * rail steps, and older out-of-window rows stay in the store until paged
 * in. No network refetch, no reload, no re-parse of the whole history.
 */
import { Platform } from 'react-native';
import { SecureStore } from './secure-store-weak';

const KEY = 'render-reasoning-pref';

/** `null` = never set (first launch / cleared) — caller keeps the default. */
export async function loadRenderReasoning(): Promise<boolean | null> {
  try {
    const raw = Platform.OS === 'web'
      ? localStorage.getItem(KEY)
      : await SecureStore.getItemAsync(KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // unreadable/corrupt — the default stays
  }
  return null;
}

/** Best-effort save; a storage failure must never break the toggle itself. */
export async function saveRenderReasoning(enabled: boolean): Promise<void> {
  try {
    const raw = String(enabled);
    if (Platform.OS === 'web') localStorage.setItem(KEY, raw);
    else await SecureStore.setItemAsync(KEY, raw);
  } catch {
    // preference persistence is best-effort
  }
}
