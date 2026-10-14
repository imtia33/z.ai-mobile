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

/**
 * Identity-era residue reset (Windows app-store bumpSessionEpoch parity,
 * desktop commit 22c26b7): called by lib/session.tsx's bumpEpoch() on every
 * login/logout/account-switch/boot — the single identity-reset point.
 *
 * The singletons above are IDENTITY-SCOPED: after an account switch they
 * still hold the PREVIOUS account's chat bindings, so `useWorkspace`'s
 * `explicit = paramsChatId || getManualChatId() || boundRef.current` keeps
 * resolving account A's chatId under account B's token — the cross-account
 * 403 race Windows fixed ("open chat as A, switch to B → GET chat-of-A as B
 * → 403 no permission + workbench gate flash"). The stale `firstAnswer`
 * signal additionally keeps the workbench ready gate mis-blocked for the new
 * account (useWorkspace sets idle when `signal.chatId !== explicit`).
 *
 * Reset list = this store's share of desktop's atomic bumpSessionEpoch set()
 * (app-store.ts:91-99 resets activeChatId/activeChatType/chatStarted/
 * firstAnswerChatId; agentMode intentionally kept):
 *   active        ← activeChatId   (the resolved workspace binding)
 *   manualChatId  ← the in-app chat handoff (desktop: route params/appStore)
 *   firstAnswer   ← firstAnswerChatId (workbench ready-gate signal)
 * Desktop's chatStarted/activeChatType resets live in the chat screen's
 * epoch-keyed state on mobile (app/(chat)/index.tsx consumes sessionEpoch
 * from useSession() and re-keys its chat state there).
 *
 * Listeners are notified with the same contract as markFirstAnswerSeen so a
 * mounted useWorkspace re-evaluates its ready gate rather than continuing to
 * act on the wiped signal (post-reset the gate's no-signal no-op rule steps
 * aside; the epoch-keyed remount owns the full reset).
 */
export function resetIdentityScopedWorkspaceState(): void {
  active = null;
  manualChatId = null;
  firstAnswer = null;
  firstAnswerListeners.forEach((notify) => notify());
}
