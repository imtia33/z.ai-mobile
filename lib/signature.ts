/**
 * lib/signature.ts — X-Signature + X-FE-Version for z.ai chat completions.
 *
 * Exact port of the documented z.ai contract (R2 §3): the two-stage
 * HMAC-SHA256 implemented by the web bundle's `sne(sortedPayload, prompt,
 * ts)` at byte 195 068, plus the sortedPayload construction from `ane()`
 * (R2 §3.2). The HMAC key constant is the bundle-extracted `Uc(151,"tllz")`
 * value (verified by Node REPL extraction — R2 §3).
 *
 * Implementation traps (both proven in review-4b §2.3, reproduced here):
 *  1. The derived key is the 64-char HEX STRING used as UTF-8 bytes — NOT
 *     the 32 raw digest bytes. js-sha256's string-key behavior matches the
 *     web bundle exactly (same library the bundle vendors).
 *  2. The bundle's "UTF-8 → binary string in 32 KB chunks → btoa" dance is
 *     a JS-string artifact; the canonical operation is base64(utf8(prompt)).
 *     Chunked and whole-string encodings are equivalent (review-4b §2.3).
 *
 * Hermes has NO TextEncoder and NO btoa (review-4b §1 facts 5) — both are
 * vendored below (~40 lines, no deps).
 *
 * Reference test vector (review-4b §2.3, Node reproduction of R2 §3.1):
 *   prompt        = "Hello, world"
 *   requestId     = "test-uuid-1234"   user_id = ""   ts = 1789568997993
 *   prompt_b64    = SGVsbG8sIHdvcmxk
 *   bucket        = 5965229
 *   X-Signature   = 1dece532e0e1733f2a1093c6296c0ec2202ec2708df0c520e38e999c97fb7b83
 */

import { sha256 } from 'js-sha256';

/** Validated BEFORE signature validation (R2 §9.2) — min required 1.0.91.
 *  [round 45] bumped to the LIVE web version (chat.z.ai's index HTML loads
 *  z-cdn.chatglm.cn/z-ai/frontend/prod-fe-1.1.103/assets/index-D2ihlxut.js
 *  — re-verified against the raw bundle fetch). */
export const ZAI_FE_VERSION = 'prod-fe-1.1.103';

/** Bundle-extracted HMAC key constant (Uc(151, "tllz") — R2 §3). Rotate here only. */
const HMAC_KEY = 'key-@@@@)))()((9))-xxxx&&&%%%%%';

/** 5-minute anti-replay bucket (R2 §3.1 step 5). */
const BUCKET_MS = 5 * 60 * 1000;

// ── Vendored text helpers (Hermes-safe, zero deps) ───────────────────────

/** UTF-8 encode a JS string to bytes (TextEncoder replacement). */
export function utf8Bytes(input: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const lo = input.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        // Surrogate pair → code point
        code = 0x10000 + ((code - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** RFC 4648 base64 (btoa replacement — no btoa on Hermes). */
export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_ALPHABET[b0 >> 2];
    out += B64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? B64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? B64_ALPHABET[b2 & 63] : '=';
  }
  return out;
}

// ── Contract builders (R2 §3.2 / §3.1) ───────────────────────────────────

/**
 * sortedPayload — signs the 3 BASE fields only (NOT the 33 fingerprint
 * params). Keys are ALREADY alphabetical (requestId < timestamp < user_id):
 * keep this literal order (R2 §3.2).
 */
export function buildSortedPayload(tsMs: number, requestId: string, userId: string): string {
  return `requestId,${requestId},timestamp,${tsMs},user_id,${userId}`;
}

/**
 * X-Signature — two-stage HMAC-SHA256 (R2 §3.1):
 *   1. prompt_b64 = base64(utf8(promptText))
 *   2. message    = `${sortedPayload}|${prompt_b64}|${tsMs}`
 *   3. bucket     = floor(tsMs / 300 000)
 *   4. derivedKey = hex(HMAC_SHA256(KEY_CONST, str(bucket)))      ← hex STRING
 *   5. signature  = hex(HMAC_SHA256(derivedKey, message))         ← key = the
 *      hex CHARACTERS as UTF-8 bytes (trap #1)
 */
export function computeXSignature(sortedPayload: string, promptText: string, tsMs: number): string {
  const promptB64 = base64Encode(utf8Bytes(promptText));
  const message = `${sortedPayload}|${promptB64}|${tsMs}`;
  const bucket = Math.floor(tsMs / BUCKET_MS);
  const derivedHex = sha256.hmac(HMAC_KEY, String(bucket));
  return sha256.hmac(derivedHex, message);
}

/**
 * Extract the user id for the fingerprint/signature payload from the JWT
 * (R2 §4: `user_id={user.id or ""}` — guest → ""). The JWT payload is
 * base64url JSON; no verification needed, only parsing. Falls back to ""
 * for any malformed token.
 */
export function extractUserIdFromToken(token: string): string {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return '';
    let payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (payload.length % 4 !== 0) payload += '=';
    const json = atobPolyfill(payload);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const id = parsed.id ?? parsed.sub ?? parsed.user_id;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

/** base64 DECODER for the JWT payload (Hermes has no atob either). */
function atobPolyfill(data: string): string {
  const clean = data.replace(/[^A-Za-z0-9+/]/g, '');
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < clean.length; i++) {
    value = (value << 6) | B64_ALPHABET.indexOf(clean[i]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}
