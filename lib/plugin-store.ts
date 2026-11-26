/**
 * plugin-store — the plugins-system client state (WAVE69/70 port, mobile
 * edition — mirrors the Windows app's zustand store with a hand-rolled
 * useSyncExternalStore store: module state + listeners, zero new deps).
 *
 *   · `catalog` ← GET /api/v1/plugins (one fetch per session + refresh());
 *   · `selectedRefs` — the composer's per-prompt plugin selection; refs
 *     ride the send as `plugin_refs`;
 *   · install/uninstall flip the record's `state` optimistically;
 *   · [WAVE70] `connectExternal` — OAuth connect in the SYSTEM browser
 *     (Linking.openURL — user directive: NEVER an embedded webview/iframe):
 *     POST /plugins/{id}/connect → open authorization_url → poll
 *     GET /plugins/{id}/connection/{requestId} every 2.5 s until the
 *     server reports connected (the connection is server-side account
 *     state — a refresh does the work). Pending polls persist (SecureStore,
 *     the web's plugin_oauth_pending key) and resume on the next refresh.
 */
import { useCallback, useSyncExternalStore } from 'react';
import { Linking } from 'react-native';

import { SecureStore } from '@/lib/secure-store-weak';
import { showMiniToast } from '@/lib/toast';
import {
  fetchPlugins,
  installPlugin,
  uninstallPlugin,
  connectPlugin,
  fetchPluginConnection,
  PLUGIN_OAUTH_PENDING_KEY,
  type PluginRecord,
  pluginName,
  pluginConnectKind,
} from '@/lib/plugins-api';

// ─── Poll tuning (web composerPluginRules parity) ─────────────────────────

const CONNECT_POLL_INTERVAL_MS = 2_500;
const CONNECT_POLL_TIMEOUT_MS = 10 * 60_000;

interface PendingConnect {
  requestId: string;
  name: string;
  startedAt: number;
}

interface PluginState {
  catalog: PluginRecord[];
  loading: boolean;
  version: number;
  selectedRefs: string[];
  installingIds: string[];
  installErrors: Record<string, string>;
  connectingIds: string[];
}

let state: PluginState = {
  catalog: [],
  loading: false,
  version: 0,
  selectedRefs: [],
  installingIds: [],
  installErrors: {},
  connectingIds: [],
};

const listeners = new Set<() => void>();

function setState(patch: Partial<PluginState>): void {
  let changed = false;
  const next: PluginState = { ...state };
  for (const k of Object.keys(patch) as Array<keyof PluginState>) {
    if (next[k] !== patch[k]) {
      (next as unknown as Record<string, unknown>)[k] = patch[k];
      changed = true;
    }
  }
  if (!changed) return;
  state = next;
  for (const l of listeners) l();
}

// ─── Pending-connect persistence (web localStorage key, SecureStore here) ─

async function readPending(): Promise<Record<string, PendingConnect>> {
  try {
    const raw = await SecureStore.getItemAsync(PLUGIN_OAUTH_PENDING_KEY);
    return raw ? (JSON.parse(raw) as Record<string, PendingConnect>) : {};
  } catch {
    return {};
  }
}

async function writePending(map: Record<string, PendingConnect>): Promise<void> {
  try {
    const ids = Object.keys(map);
    if (ids.length === 0) await SecureStore.deleteItemAsync(PLUGIN_OAUTH_PENDING_KEY);
    else await SecureStore.setItemAsync(PLUGIN_OAUTH_PENDING_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable — polling just won't resume after a restart */
  }
}

/** In-flight poll timers per plugin id. */
const pollers = new Map<string, ReturnType<typeof setTimeout>>();

function clearPendingConnect(pluginId: string): void {
  const t = pollers.get(pluginId);
  if (t) {
    clearTimeout(t);
    pollers.delete(pluginId);
  }
  void readPending().then(map => {
    if (map[pluginId]) {
      delete map[pluginId];
      void writePending(map);
    }
  });
}

// ─── The poll loop ───────────────────────────────────────────────────────

function startConnectPoll(pluginId: string, requestId: string, name: string): void {
  if (pollers.has(pluginId)) return;
  const deadline = Date.now() + CONNECT_POLL_TIMEOUT_MS;

  const finish = (connected: boolean, why: string) => {
    clearPendingConnect(pluginId);
    setState({ connectingIds: state.connectingIds.filter(id => id !== pluginId) });
    if (connected) {
      void store.refresh(true);
      showMiniToast(`${name} connected`);
    } else {
      showMiniToast(`Connection not completed — ${why}`, 'error');
    }
  };

  let lastOpenedUrl: string | null = null;
  const tick = async () => {
    if (Date.now() > deadline) {
      finish(false, 'the authorization did not complete within 10 minutes.');
      return;
    }
    try {
      const status = await fetchPluginConnection(pluginId, requestId);
      if (status?.status === 'connected') {
        finish(true, '');
        return;
      }
      if (status?.status === 'failed') {
        finish(false, 'the provider rejected the authorization.');
        return;
      }
      // stage "user" + a ROTATED authorization_url — re-open externally at
      // most once per distinct URL (the web re-points its tab).
      const url = status?.authorization_url;
      if (url && url !== lastOpenedUrl) {
        lastOpenedUrl = url;
        void Linking.openURL(url).catch(() => {});
      }
    } catch {
      /* transient poll failure — keep polling until the deadline */
    }
    if (pollers.has(pluginId)) {
      pollers.set(pluginId, setTimeout(() => void tick(), CONNECT_POLL_INTERVAL_MS));
    }
  };
  pollers.set(pluginId, setTimeout(() => void tick(), 0));
}

async function resumePendingConnects(): Promise<void> {
  const map = await readPending();
  for (const [pluginId, pending] of Object.entries(map)) {
    if (pollers.has(pluginId)) continue;
    if (Date.now() - pending.startedAt > CONNECT_POLL_TIMEOUT_MS) {
      clearPendingConnect(pluginId);
      continue;
    }
    startConnectPoll(pluginId, pending.requestId, pending.name);
  }
}

// ─── The store object (actions + hook) ───────────────────────────────────

let fetchedOnce = false;

export const store = {
  refresh: async (force = false) => {
    if (state.loading) return;
    if (fetchedOnce && !force) return;
    setState({ loading: true });
    void resumePendingConnects();
    try {
      const catalog = await fetchPlugins();
      fetchedOnce = true;
      setState({
        catalog,
        version: state.version + 1,
        loading: false,
        selectedRefs: state.selectedRefs.filter(id => catalog.some(p => p.plugin_id === id)),
      });
    } catch {
      setState({ loading: false, version: state.version + 1 });
    }
  },

  toggleSelected: async (pluginId: string) => {
    const { selectedRefs, catalog } = state;
    const plugin = catalog.find(p => p.plugin_id === pluginId);
    if (!plugin) return;
    if (selectedRefs.includes(pluginId)) {
      setState({ selectedRefs: selectedRefs.filter(id => id !== pluginId) });
      return;
    }
    if (plugin.state !== 'installed' && plugin.install_mode !== 'default_installed') {
      const ok = await store.install(pluginId);
      if (!ok) return;
    }
    setState({ selectedRefs: [...state.selectedRefs, pluginId] });
  },

  install: async (pluginId: string) => {
    if (state.installingIds.includes(pluginId)) return false;
    setState({
      installingIds: [...state.installingIds, pluginId],
      installErrors: { ...state.installErrors, [pluginId]: '' },
    });
    try {
      await installPlugin(pluginId);
      setState({
        installingIds: state.installingIds.filter(id => id !== pluginId),
        catalog: state.catalog.map(p => (p.plugin_id === pluginId ? { ...p, state: 'installed' } : p)),
        version: state.version + 1,
      });
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState({
        installingIds: state.installingIds.filter(id => id !== pluginId),
        installErrors: { ...state.installErrors, [pluginId]: message },
      });
      return false;
    }
  },

  uninstall: async (pluginId: string) => {
    try {
      await uninstallPlugin(pluginId);
      setState({
        catalog: state.catalog.map(p => (p.plugin_id === pluginId ? { ...p, state: 'not_installed' } : p)),
        selectedRefs: state.selectedRefs.filter(id => id !== pluginId),
        version: state.version + 1,
      });
      return true;
    } catch {
      return false;
    }
  },

  /** [WAVE70] OAuth connect in the SYSTEM browser + poll until connected. */
  connectExternal: async (pluginId: string) => {
    const plugin = state.catalog.find(p => p.plugin_id === pluginId);
    const name = plugin ? pluginName(plugin) : pluginId;
    if (pollers.has(pluginId)) return true;
    setState({ connectingIds: [...state.connectingIds, pluginId] });
    try {
      const res = await connectPlugin(pluginId, { return_uri: 'https://chat.z.ai/plugins' });
      if (res?.item?.state === 'connected') {
        clearPendingConnect(pluginId);
        await store.refresh(true);
        showMiniToast(`${name} was already connected`);
        return true;
      }
      const url = res?.authorization_url;
      const requestId = res?.connection_request_id;
      if (!url || !requestId) throw new Error('No authorization link was returned.');
      // THE user directive: the REAL browser (Linking), never a webview.
      void Linking.openURL(url).catch(() => showMiniToast('Could not open the browser', 'error'));
      showMiniToast(`Finish authorizing ${name} in your browser — this updates automatically.`);
      const map = await readPending();
      map[pluginId] = { requestId, name, startedAt: Date.now() };
      await writePending(map);
      startConnectPoll(pluginId, requestId, name);
      return true;
    } catch (err) {
      clearPendingConnect(pluginId);
      const message = err instanceof Error ? err.message : String(err);
      setState({
        connectingIds: state.connectingIds.filter(id => id !== pluginId),
        installErrors: { ...state.installErrors, [pluginId]: message },
      });
      showMiniToast(`Could not start connection — ${message}`, 'error');
      return false;
    }
  },

  cancelConnect: (pluginId: string) => {
    clearPendingConnect(pluginId);
    setState({ connectingIds: state.connectingIds.filter(id => id !== pluginId) });
  },
};

/** React hook — subscribes to the store (useSyncExternalStore). */
export function usePluginStore(): PluginState {
  const subscribe = useCallback((cb: () => void) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }, []);
  const getSnapshot = useCallback(() => state, []);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Non-hook accessor for the send path (reads live state). */
export function getSelectedPluginRefs(): string[] {
  return state.selectedRefs;
}

/** Convenience: localized names for the current selection (chips). */
export function selectedPluginNames(): string[] {
  return state.selectedRefs
    .map(id => state.catalog.find(p => p.plugin_id === id))
    .filter((p): p is PluginRecord => !!p && pluginConnectKind(p) !== 'unsupported')
    .map(pluginName);
}

/** Re-export for the picker's row logic. */
export { pluginConnectKind };
