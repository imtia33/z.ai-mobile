/**
 * workspace-store.ts — module-scoped registry of the workspace the workbench is bound to.
 *
 * Amplify keeps this in nanostores (`workbenchStore`); on RN a plain module singleton is
 * the dependency-free equivalent. It lets the workbench remember the resolved workspace
 * across tab remounts and lets viewer.tsx / preview.tsx deep-link without params.
 */

/** Workbench view — Amplify WorkbenchViewType (code | preview; the Render tab
 *  and the mobile "logs" terminal stand-in are intentionally not ported). */
export type WorkbenchView = 'code' | 'preview';

export interface ActiveWorkspace {
  chatId: string; // sent as-is (chat- prefix allowed) to /workspaces/* endpoints — R8 §9.1
  workspaceId?: string; // intern-mode bot_id; omitted in regular agent mode — R8 §6.4
  title?: string;
  flags: string[]; // ["web_dev"] — R8 §2.3
}

let active: ActiveWorkspace | null = null;
let manualChatId: string | null = null;

export function setActiveWorkspace(ws: ActiveWorkspace | null): void {
  active = ws;
}

export function getActiveWorkspace(): ActiveWorkspace | null {
  return active;
}

/** Set from an in-app entry point (chat header, deep link with ?chatId=…). */
export function setManualChatId(chatId: string | null): void {
  manualChatId = chatId;
}

export function getManualChatId(): string | null {
  return manualChatId;
}
