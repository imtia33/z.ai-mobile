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

/**
 * First-answer-seen signal (wave-49 ready gate port). The chat screen flips
 * this on the FIRST streamed response byte of the chat it is showing — the
 * pinned I19→I1 contract `markFirstAnswerSeen(chatId)` — and useWorkspace
 * consumes it to keep the workbench off R3/R8 until the AI has actually
 * answered for the chat (quota protection: never boot a sandbox for a chat
 * whose agent turn never materialized).
 *
 * Mirrors Windows app-store.firstAnswerChatId (a single id kept across chat
 * switches — see Windows useWorkspace.ts's wave-49 ready gate): a plain
 * module record in the same style as `active`/`manualChatId` above.
 */
export interface FirstAnswerSignal {
  chatId: string;
  seen: boolean;
}

let firstAnswer: FirstAnswerSignal | null = null;
const firstAnswerListeners = new Set<() => void>();

export function markFirstAnswerSeen(chatId: string): void {
  // Idempotent per chat: the first-answer byte fires once per chat, and the
  // chat screen re-flips it on every attach/open — guarding here keeps those
  // repeats from spamming the wake-up listeners below.
  if (firstAnswer && firstAnswer.chatId === chatId && firstAnswer.seen) return;
  firstAnswer = { chatId, seen: true };
  firstAnswerListeners.forEach((notify) => notify());
}

/** Read side for the workbench ready gate (useWorkspace). Null until any
 *  chat has streamed its first answer byte this app session. */
export function getFirstAnswerSignal(): FirstAnswerSignal | null {
  return firstAnswer;
}

/**
 * Wake-up subscription: this store is a plain (non-reactive) module singleton,
 * so useWorkspace subscribes to re-run its resolution when the signal flips to
 * the chat it is resolving for — the RN stand-in for Windows' reactive
 * `ready` prop riding the effect deps.
 */
export function subscribeFirstAnswer(notify: () => void): () => void {
  firstAnswerListeners.add(notify);
  return () => {
    firstAnswerListeners.delete(notify);
  };
}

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
