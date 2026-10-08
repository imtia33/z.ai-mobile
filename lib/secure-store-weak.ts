/**
 * lib/secure-store-weak.ts — lazy, SSR-safe expo-secure-store stand-in.
 *
 * WHY: expo-secure-store's module evaluation crashes the Expo CLI's
 * node-environment web render bundle (any web user-agent request to the dev
 * server SSR-renders the route graph): the package's native module is
 * undefined there → "TypeError: Cannot read properties of undefined
 * (reading 'getEnforcing')" — the whole web render dies.
 *
 * FIX: import `SecureStore` from HERE instead of 'expo-secure-store'. The
 * proxy defers the require to first PROPERTY ACCESS, which only happens on
 * native code paths inside functions — so the node/web render evaluates the
 * route graph cleanly while native behavior stays byte-identical.
 */

import { Platform } from 'react-native';

type SecureStoreModule = typeof import('expo-secure-store');

let resolved: SecureStoreModule | null | undefined;

function resolve(): SecureStoreModule | null {
  if (resolved !== undefined) return resolved;
  if (Platform.OS === 'web') {
    resolved = null;
    return resolved;
  }
  try {
    // Static require — bundled, but never EVALUATED on web/node because of
    // the early return above.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    resolved = require('expo-secure-store') as SecureStoreModule;
  } catch {
    resolved = null;
  }
  return resolved;
}

/** Drop-in for `import * as SecureStore from 'expo-secure-store'` — every
 * property access resolves the real module on demand (native only). */
export const SecureStore = new Proxy({} as SecureStoreModule, {
  get(_target, prop: string | symbol) {
    const mod = resolve();
    if (!mod) {
      throw new Error(`expo-secure-store unavailable on ${Platform.OS} (property: ${String(prop)})`);
    }
    return mod[prop as keyof SecureStoreModule];
  },
});

// ─── ADDITIVE (12-G9): storage-ladder primitives for lib/device-id.ts ────
// getItemAsync's never-throw contract collapses "key absent" and "the read
// itself failed" into the same null. The device-id ladder must distinguish
// them: a transient keychain failure must NEVER regenerate the device
// identity over a possibly-intact stored value. These two exports do that
// without touching the proxy above (which forwards unknown props straight
// to expo-secure-store, where these methods do not exist).

/** Detailed-read result — `ok:false` means the READ ITSELF failed (the
 * on-disk value is UNKNOWN), not "key absent". */
export interface GetItemResult {
  /** false = the storage access threw / storage unavailable (value unknown). */
  ok: boolean;
  /** The stored value, or null (absent when ok, unknown when !ok). */
  value: string | null;
}

/** Probe result cache — capability detection runs once per session. */
let persistentProbeCache: boolean | undefined;

/**
 * True when a real, writable persistent store is reachable in this context.
 * Web probes localStorage with one write+remove round-trip (hardened privacy
 * modes can throw on access); native returns true — the keychain exists, and
 * actual read failures surface through getItemDetailed ({ok:false}) instead.
 */
export function isPersistentStorageAvailable(): boolean {
  if (persistentProbeCache !== undefined) return persistentProbeCache;
  if (Platform.OS !== 'web') {
    persistentProbeCache = true;
    return persistentProbeCache;
  }
  try {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
      persistentProbeCache = false;
      return persistentProbeCache;
    }
    const probeKey = '__zai_secure_store_probe__';
    window.localStorage.setItem(probeKey, '1');
    window.localStorage.removeItem(probeKey);
    persistentProbeCache = true;
  } catch {
    persistentProbeCache = false;
  }
  return persistentProbeCache;
}

/**
 * Detailed read (additive, 12-G9): getItemAsync's shape, but a FAILED read
 * resolves {ok:false, value:null} instead of laundering into "absent".
 * Never throws. Web → localStorage directly; native → wraps the real
 * module's getItemAsync.
 */
export async function getItemDetailed(key: string): Promise<GetItemResult> {
  if (Platform.OS === 'web') {
    try {
      if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
        return { ok: false, value: null };
      }
      return { ok: true, value: window.localStorage.getItem(key) };
    } catch {
      // The read failed — the on-disk state is UNKNOWN, never "absent".
      return { ok: false, value: null };
    }
  }
  const mod = resolve();
  if (!mod) return { ok: false, value: null };
  try {
    return { ok: true, value: (await mod.getItemAsync(key)) ?? null };
  } catch {
    return { ok: false, value: null };
  }
}
