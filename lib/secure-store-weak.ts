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
