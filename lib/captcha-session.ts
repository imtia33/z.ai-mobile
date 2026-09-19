/**
 * lib/captcha-session.ts — the app's JWT for captcha WebView session parity.
 *
 * The real web mints the Aliyun captcha token and sends the chat request in
 * the SAME session. On mobile the mint happens inside a WebView while the
 * chat request is native — the two contexts must at minimum share the same
 * USER identity, or the server rejects the token with
 * "Captcha verification failed". `useCaptchaSessionToken()` resolves the
 * app's JWT once so both WebViews can (a) inject it as the `token` cookie at
 * document-start and (b) embed it in their bootstrap self-heal loop
 * (lib/captcha-web.ts).
 */

import { useEffect, useState } from 'react';
import { api } from './api';

let cachedToken: string | null | undefined;

/** Resolves the app JWT once per app run (storage read, effectively sync). */
export async function loadCaptchaSessionToken(): Promise<string | null> {
  if (cachedToken !== undefined) return cachedToken;
  try {
    cachedToken = await api.getToken();
  } catch {
    cachedToken = null;
  }
  return cachedToken;
}

/** Round 39-2 (multi-account): drop the cached JWT so the next
 * loadCaptchaSessionToken() re-reads storage. Called on account switch —
 * the captcha WebViews must inject the NEW active account's token as the
 * `token` cookie, not the previous account's cached one. */
export function invalidateCaptchaTokenCache(): void {
  cachedToken = undefined;
}

/** React hook: null while resolving; the (possibly null) JWT once known.
 * Components mount their WebView only AFTER the first non-undefined value so
 * the document-start cookie injection can never race the page load. */
export function useCaptchaSessionToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(cachedToken);
  useEffect(() => {
    if (cachedToken !== undefined) return;
    let mounted = true;
    loadCaptchaSessionToken().then((t) => {
      if (mounted) setToken(t);
    });
    return () => {
      mounted = false;
    };
  }, []);
  return token;
}
