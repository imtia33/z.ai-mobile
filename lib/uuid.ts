/**
 * Hermes-safe UUID v4.
 *
 * The `uuid` npm package crashes in React Native with
 * `ReferenceError: Property 'crypto' doesn't exist` because Hermes does not
 * ship the Web Crypto API (found live in device logs — every send died here).
 * Message/thread IDs only need RFC4122 v4 FORMAT, not crypto-grade entropy —
 * a Math.random-based generator is sufficient and dependency-free.
 */
export function uuidv4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Monotonic-enough sort suffix if two ids land on the same ms. */
export function uuidWithTime(): string {
  return `${Date.now().toString(16).padStart(12, '0')}-${uuidv4().slice(13)}`;
}
