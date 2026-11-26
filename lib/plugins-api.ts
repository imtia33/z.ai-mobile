/**
 * plugins-api — the prod-fe-1.2.38 plugins REST surface (WAVE69/70 port,
 * mobile edition — same shapes as the Windows app's client).
 *
 * RESEARCH SOURCE: docs/RESEARCH-PROD-FE-1.2.38-NEW-API.md §3. All endpoints
 * live under /api/v1/plugins (the web's `Fs` helper — Bearer auth, JSON,
 * PluginApiError{status, message} from message|detail|error). The catalog
 * endpoint is guest-readable (live-verified); install/connect require a
 * signed-in account.
 *
 * Catalog record — LIVE-VERIFIED shape (2026-11-26, 12 records):
 *   file_capability + cronjob (default_installed, auth none);
 *   lark_channel (qrcode, im); figma/gmail/googlecalendar/googledrive/gitlab/
 *   linkedin/vercel/canva/github (oauth).
 */

import { api } from '@/lib/api';

// ─── Types ────────────────────────────────────────────────────────────────

/** i18n string map (en + zh-CN at minimum). */
export type I18nText = { en?: string; 'zh-CN'?: string } & Record<string, string | undefined>;

/** How the plugin binds its tools (live: builtin_skill | mcp | im_channel). */
export interface PluginToolBinding {
  kind: 'builtin_skill' | 'mcp' | 'im_channel' | string;
  capability?: string;
  mcp_server_id?: string;
  channel?: string;
}

/** One MCP service a plugin offers (install-time choice). */
export interface PluginMcpService {
  id: string;
  name: string;
  [k: string]: unknown;
}

/** Full plugin record (GET /plugins row — live-verified). */
export interface PluginRecord {
  plugin_id: string;
  name_i18n: I18nText;
  description_i18n: I18nText;
  prompt_i18n: I18nText | null;
  risk_text_i18n: I18nText | null;
  availability: 'both' | 'international_only' | string;
  category: string;
  install_mode: 'default_installed' | 'optional' | string;
  auth_type: 'none' | 'oauth' | 'qrcode' | string;
  tool_binding: PluginToolBinding | null;
  permissions_summary: string;
  enabled: boolean;
  sort: number;
  uninstallable: boolean;
  state: 'installed' | 'not_installed' | string;
  meta: {
    detail?: { developer?: I18nText; examples?: unknown[]; privacy_url?: string; service_url?: string; terms_url?: string; website?: string };
    mcp_server_id?: string;
    connector?: string;
    im_channel_type?: string;
    provider?: string;
    tags?: string[];
    formats?: string[];
    public?: boolean;
    [k: string]: unknown;
  } | null;
  created_at: string;
  updated_at: string;
  [k: string]: unknown;
}

/** The web UI's connectKind derivation (PluginsPage `He`). */
export type PluginConnectKind = 'install' | 'oauth' | 'im_bind' | 'unsupported';

export function pluginConnectKind(p: PluginRecord): PluginConnectKind {
  if (p.tool_binding?.kind === 'im_channel' || p.auth_type === 'qrcode') return 'im_bind';
  if (p.auth_type === 'oauth') return 'oauth';
  if (p.auth_type === 'none') return 'install';
  return 'unsupported';
}

/** Localized name (en first, zh-CN fallback, id last). */
export function pluginName(p: PluginRecord): string {
  return p.name_i18n?.en || p.name_i18n?.['zh-CN'] || p.plugin_id;
}

/** Localized description. */
export function pluginDescription(p: PluginRecord): string {
  return p.description_i18n?.en || p.description_i18n?.['zh-CN'] || '';
}

// ─── Errors ───────────────────────────────────────────────────────────────

/** Error shape the web's `Fs` helper throws (status + human message). */
export class PluginApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'PluginApiError';
    this.status = status;
  }
}

// ─── Request helper (web Fs parity — rides the mobile api.request:
//     auth header, base URL, timeout, error translation all inherited) ──

async function pluginRequest<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  try {
    return await api.request<T>(`/api/v1/plugins${path}`, {
      method,
      auth: true,
      ...(body !== undefined ? { body } : {}),
    });
  } catch (err) {
    const status = err instanceof Error && 'status' in err ? Number((err as { status?: number }).status) : 0;
    throw new PluginApiError(status || 500, err instanceof Error ? err.message : String(err));
  }
}

const pluginPath = (id: string): string => `/${encodeURIComponent(id)}`;

// ─── Endpoint wrappers ────────────────────────────────────────────────────

/** GET /api/v1/plugins — the full catalog (guest-readable). */
export async function fetchPlugins(): Promise<PluginRecord[]> {
  try {
    const list = await pluginRequest<PluginRecord[]>('GET', '');
    return Array.isArray(list) ? list : [];
  } catch {
    return []; // web DW(): non-array → []
  }
}

/** POST /plugins/{id}/install — body {mcp_services} when the plugin has
 *  multiple MCP services to choose from. */
export async function installPlugin(id: string, mcpServices?: string[]): Promise<unknown> {
  return pluginRequest<unknown>(
    'POST',
    `${pluginPath(id)}/install`,
    mcpServices?.length ? { mcp_services: mcpServices } : {},
  );
}

/** DELETE /plugins/{id} — uninstall. */
export async function uninstallPlugin(id: string): Promise<unknown> {
  return pluginRequest<unknown>('DELETE', pluginPath(id));
}

/** POST /plugins/{id}/connect — start a connection. Body {return_uri} for
 *  OAuth connects (WAVE70 typed response; web `Wae`). */
export async function connectPlugin(id: string, body: Record<string, unknown> = {}): Promise<PluginConnectResponse> {
  return pluginRequest<PluginConnectResponse>('POST', `${pluginPath(id)}/connect`, body);
}

/** GET /plugins/{id}/connection/{connectionId} — poll connection status
 *  (WAVE70 typed response; web `Xae`). */
export async function fetchPluginConnection(id: string, connectionId: string): Promise<PluginConnectionStatus> {
  return pluginRequest<PluginConnectionStatus>('GET', `${pluginPath(id)}/connection/${encodeURIComponent(connectionId)}`);
}

/** POST /plugins/{id}/oauth/callback — complete OAuth ({code, state}). */
export async function completePluginOAuth(id: string, code: string, state: string): Promise<unknown> {
  return pluginRequest<unknown>('POST', `${pluginPath(id)}/oauth/callback`, { code, state });
}

/** DELETE /plugins/{id}/connection — disconnect. */
export async function disconnectPlugin(id: string): Promise<unknown> {
  return pluginRequest<unknown>('DELETE', `${pluginPath(id)}/connection`);
}

/** GET /plugins/{id}/mcp-app/resource?uri=… — read an MCP app resource. */
export async function readPluginMcpResource(id: string, uri: string): Promise<unknown> {
  return pluginRequest<unknown>('GET', `${pluginPath(id)}/mcp-app/resource?uri=${encodeURIComponent(uri)}`);
}

/** POST /plugins/{id}/mcp-app/tools/call — invoke an MCP tool. */
export async function callPluginMcpTool(
  id: string,
  tool: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  return pluginRequest<unknown>('POST', `${pluginPath(id)}/mcp-app/tools/call`, { tool, arguments: args });
}

// ─── [WAVE70] OAuth connect flow (web composerPluginRules parity) ──────────
//
// EXACT web flow (bundle `connectWithOAuth` + poll loop `v`):
//   1. POST /plugins/{id}/connect {return_uri} →
//        { item?: {state}, authorization_url?, connection_request_id? }
//      (item.state already "connected" → nothing to open)
//   2. open authorization_url in a NEW TAB (window.open _blank noopener) —
//      [WAVE70 user directive] the Windows port opens the user's SYSTEM
//      BROWSER instead (lib/electron-bridge openExternal): the app does NOT
//      embed the provider's OAuth page in a webview/iframe. The connection
//      is SERVER-side state (bound to the z.ai account that initiated the
//      connect), so wherever the user authorizes, the app's poll sees it —
//      "a refresh does the work".
//   3. poll GET /plugins/{id}/connection/{connection_request_id} every
//      2 500 ms (web bt) until status "connected" / "failed" (web caps the
//      loop; the port caps at 10 min). The web persists pending requests
//      under localStorage "plugin_oauth_pending" and resumes them on load —
//      the port mirrors that key.
//
// NOTE on stage: the poll response may carry {stage: "user",
// authorization_url} — the authorization URL can ROTATE mid-flow; the web
// re-points the open tab. The port re-opens the new URL externally on
// rotation (at most once per distinct URL).

/** POST /plugins/{id}/connect response (connect initiation). */
export interface PluginConnectResponse {
  item?: { state?: string } | null;
  authorization_url?: string;
  connection_request_id?: string;
  [k: string]: unknown;
}

/** GET /plugins/{id}/connection/{requestId} response (poll). */
export interface PluginConnectionStatus {
  status?: 'connected' | 'failed' | string;
  stage?: string;
  authorization_url?: string;
  [k: string]: unknown;
}

/** The web's pending-connect persistence key (localStorage parity). */
export const PLUGIN_OAUTH_PENDING_KEY = 'plugin_oauth_pending';
