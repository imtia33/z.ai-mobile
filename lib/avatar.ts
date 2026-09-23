/**
 * lib/avatar.ts — avatar <Image source> resolution WITH authentication.
 *
 * WHY (user: "the user avatar is missing — the mobile app is unable to show
 * or fetch it; check the web code of how it fetches it; check the data the
 * user response returns, specially the personal access token that the
 * provider provides; if present, use that"):
 *   - The web renders the session user's `profile_image_url` (R1 §4.3
 *     SessionResponse) directly in an <img>. It is same-origin, so a
 *     RELATIVE avatar path (e.g. `/api/v1/files/{id}/content`) rides the
 *     browser's cookies automatically.
 *   - That files endpoint is COOKIE-gated (R6 §5 L122: "Content fetch:
 *     GET /api/v1/files/{id}/content (cookie auth)"; live probe: Bearer-only
 *     → 401), so a bare RN <Image source={{uri}}> — which sends neither
 *     cookies nor an Authorization header — 401s and the avatar never
 *     renders. That is exactly the missing-avatar report.
 *   - The user data response carries the JWT in `token`. The server treats
 *     the `token` COOKIE as equivalent to the Bearer header (R1 §4.1), so we
 *     authenticate the avatar load by sending BOTH through
 *     <Image source={{ uri, headers }}>: `Cookie: token=<jwt>` (web parity —
 *     what the files endpoint actually gates on) + `Authorization: Bearer`
 *     (app parity — same JWT). react-native's Image passes the headers to
 *     the native image loader, so no fetch→base64 dance is needed.
 *
 * Semantics (mirrors the DrawerUserBar rule this module replaces):
 *   - absolute http(s) URL (the OAuth2 provider identity avatar —
 *     Google/GitHub/etc) → `{ uri }`, no headers needed (public CDN).
 *   - relative path + token → `{ uri: chatBase + path, headers }` — the
 *     authenticated load (this fix).
 *   - relative path + NO token → null: an unauthenticated fetch would 401,
 *     so fall back to the glyph/initial tile instead of a broken image.
 *   - the literal "/user.png" default (R1 §4.1) / empty → null (glyph).
 */

import { api } from '@/lib/api';
import { getCookieHeader } from '@/lib/cookie-jar';

/** RN <Image> source — always the {uri[, headers]} object form (a bare
 *  string is web-only and rejected by the native Image component). */
export type AvatarSource = { uri: string; headers?: Record<string, string> };

/** Resolve a `profile_image_url` (R1 §4.3) into an authenticated <Image>
 *  source, or null when the glyph/initial tile should render instead. */
export function resolveAvatarSource(
  raw: string | null | undefined,
  token: string | null | undefined,
): AvatarSource | null {
  const value = raw?.trim();
  if (!value || value === '/user.png') return null;

  // OAuth2 provider identity avatar (https://lh3.googleusercontent.com/…,
  // avatars.githubusercontent.com/…) — public, no auth headers.
  if (/^https?:\/\//.test(value)) return { uri: value };

  // Relative z.ai path — needs the session token (cookie-gated endpoint).
  // No token available → do not render a source that is guaranteed to 401.
  if (!token) return null;

  // `Cookie: token=<jwt>` is what the web effectively sends for the file
  // fetch; the jar may additionally hold the Aliyun WAF cookies
  // (acw_tc/cdn_sec_tc/ssxmod_itna*) captured from WebViews — merge them in
  // when present. Authorization is sent alongside (same JWT; harmless and
  // matches every other authenticated call the app makes).
  const jarCookies = getCookieHeader();
  const cookie = [`token=${token}`, jarCookies ?? ''].filter(Boolean).join('; ');

  return {
    uri: `${api.chatBaseUrl}${value.startsWith('/') ? '' : '/'}${value}`,
    headers: { Cookie: cookie, Authorization: `Bearer ${token}` },
  };
}
