/**
 * File-delivery fallback note (user directive, 2026-09-27): the platform's
 * upload→workspace delivery is unreliable — files attached to a chat often
 * never reach the receiving agent's upload directory (verified live: the
 * sandbox upload dir stayed empty across two gateway test uploads while the
 * raw POST /api/v1/files/ responses carried usable URLs).
 *
 * Web-bundle evidence (index-main.js, prod-fe-1.1.96):
 *   - Upload response: {id, filename, error?, collection_name, meta:
 *     {collection_name, size, content_type, cdn_url?}} — NO dedicated
 *     view/download URL field; nothing in the bundle ever reads a
 *     `response.url` (0 hits).
 *   - meta.cdn_url is the server-generated SIGNED CDN URL
 *     (z-cdn-media.chatglm.cn/files/{uuid}.{ext}?auth_key={expiry}-…):
 *     PUBLIC (no auth headers — that is why the web's chips use it as the
 *     <img> source) but TIME-LIMITED (Aliyun-OSS auth_key expiry — hours).
 *   - The id-based route GET /api/v1/files/{id}/content (the bundle's own
 *     iframe viewer + Dhe downloader path) is cookie-gated: unauth → 403,
 *     Bearer-only → 401, `Cookie: token=<jwt>` works (the server treats the
 *     token cookie as Bearer-equivalent — R1 §4.1 / avatar.ts live probe).
 *   - The official web's FileItem.url = /api/v1/files/{id} (no /content) is
 *     NOT a content route — a real bug in the official platform (bloated
 *     blob revoked + conditional cdn_url fallback). Do not replicate it
 *     here: this module always uses the /content path for the secondary.
 *
 * WHAT THIS MODULE DOES: whenever a turn carries uploaded files, the
 * outgoing user message gets a compact appended note listing per-file
 * download URLs so the receiving agent can fetch the bytes itself when the
 * upload-dir delivery fails:
 *   1. meta.cdn_url (PRIMARY) — public signed CDN URL, fetch as-is.
 *   2. ${chatBase}/api/v1/files/{id}/content (SECONDARY) — always
 *      constructible from the id, needs header `Cookie: token=<jwt>`.
 *
 * [WAVE16] USER DIRECTIVE (2026-10): "upload the z ai cdn then fetch the
 * link and send it as embedded prompt of how do download" — each note line
 * now carries an explicit download command (curl -L --fail -o "<name>"
 * "<url>") so the receiving agent has the HOW, not just the URL. The
 * [attached-files-fallback] markers, URL preference order and auth-line
 * behavior are unchanged.
 *
 * SECURITY NOTE: the secondary auth line inlines the session JWT when
 * available — the ONLY way the /content route works from an agent-side
 * curl. This makes the token visible inside the message content (persisted
 * server-side, visible on the web client too). That is the explicit user
 * trade-off ("urls that we have constructed by any method so that you can
 * download them, any file types"). To tighten later, flip
 * INCLUDE_TOKEN_FOR_CONTENT_ROUTE to false — the note then carries the
 * auth requirement without the value.
 */

import { api } from '@/lib/api';
import type { MessageFile } from '@/lib/types';

/** Inline the session JWT for the cookie-gated /content route (see header). */
export const INCLUDE_TOKEN_FOR_CONTENT_ROUTE = true;

/** The raw server FileResponse as it rides the wire under FileItem.file. */
interface RawFileResponse {
  meta?: { cdn_url?: string } | null;
  [key: string]: unknown;
}

/** One resolvable download target for an uploaded wire file. */
export interface FileFallbackEntry {
  /** URI-decoded display name (the wire name is URI-encoded, R6 §4a). */
  name: string;
  url: string;
  /** 'public' = fetch as-is; 'cookie-token' = needs Cookie: token=<jwt>. */
  auth: 'public' | 'cookie-token';
}

/** Best-effort display name for a wire FileItem. */
function displayName(mf: MessageFile): string {
  const raw = typeof mf.name === 'string' && mf.name.length > 0 ? mf.name : 'file';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Resolve the best download URL for one wire file — meta.cdn_url first,
 * then the id-based /content route. null when neither is constructible
 * (no cdn_url AND no id).
 */
export function fileFallbackEntry(mf: MessageFile): FileFallbackEntry | null {
  const raw = mf.file as RawFileResponse | undefined;
  const cdnUrl = typeof raw?.meta?.cdn_url === 'string' ? raw.meta.cdn_url.trim() : '';
  if (cdnUrl.startsWith('https://') || cdnUrl.startsWith('http://')) {
    return { name: displayName(mf), url: cdnUrl, auth: 'public' };
  }
  if (typeof mf.id === 'string' && mf.id.length > 0) {
    return {
      name: displayName(mf),
      url: `${api.chatBaseUrl}/api/v1/files/${mf.id}/content`,
      auth: 'cookie-token',
    };
  }
  return null;
}

const NOTE_OPEN = '[attached-files-fallback]';
const NOTE_CLOSE = '[/attached-files-fallback]';

/**
 * Build the fallback note appended to the outgoing user message when the
 * turn carries uploaded files. Returns null when no URL is constructible
 * (plain text turns never get a note).
 */
export function buildFileFallbackNote(
  files: MessageFile[],
  opts: { token?: string | null } = {},
): string | null {
  const entries = files
    .map(fileFallbackEntry)
    .filter((e): e is FileFallbackEntry => e !== null);
  if (entries.length === 0) return null;

  const needsCookieAuth = entries.some(e => e.auth === 'cookie-token');
  const token =
    INCLUDE_TOKEN_FOR_CONTENT_ROUTE &&
    needsCookieAuth &&
    typeof opts.token === 'string' &&
    opts.token.length > 0
      ? opts.token
      : null;

  const lines: string[] = [
    NOTE_OPEN,
    'If the attached files did not arrive in your upload directory, download them yourself via these URLs (signed links are time-limited — fetch soon). How to download each file:',
    ...entries.map(e =>
      e.auth === 'public'
        ? `- "${e.name}" (public URL): ${e.url}\n  download: curl -L --fail -o "${e.name}" "${e.url}"`
        : `- "${e.name}" (auth required): ${e.url}\n  download: curl -L --fail -o "${e.name}" -H "Cookie: token=<jwt>" "${e.url}"`,
    ),
  ];
  if (needsCookieAuth) {
    lines.push(
      token !== null
        ? `Auth for the marked URLs: send header \`Cookie: token=${token}\`.`
        : 'Auth for the marked URLs: send header `Cookie: token=<your session token>`.',
    );
  }
  lines.push(NOTE_CLOSE);
  return lines.join('\n');
}
