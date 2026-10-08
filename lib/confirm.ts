/**
 * confirm — promise-based confirm service over RN's native Alert.
 *
 * [Windows port] Mirrors src/lib/confirm-service.tsx's PATTERN, not its VS
 * Code chrome (wave14-S10):
 *   · PROMISE CONTRACT — resolves exactly once, never rejects
 *     (confirm-service.tsx:23-27, 78-84);
 *   · FIFO QUEUE — concurrent requests run sequentially, one dialog at a
 *     time, instead of stacking (:53-71, 65-71, 87-98);
 *   · dismiss-by-outside/back = cancel — the mobile analog of Windows'
 *     Escape = cancel (:142-154).
 * Intentionally NOT ported: the save/discard/cancel 3-way semantics, the
 * dirty-file batch list ("…N additional files not shown"), titleForTabPath
 * labels, and the custom overlay host + module store — mobile confirms are
 * simple yes/no and RN's Alert.alert already provides the native dialog.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The repo's existing confirms are callback-style Alert.alert nests
 * (HistoryRow, DrawerUserBar, SettingsScreen, ChatHistoryDrawer, chat
 * index, viewer). This service lets async flows ladder linearly instead:
 *
 *   import { confirm } from '@/lib/confirm';
 *   if (await confirm({
 *     title: 'Delete Chat?',
 *     message: 'This cannot be undone.',
 *     confirmLabel: 'Delete',
 *     destructive: true,
 *   })) {
 *     await deleteChat(id);
 *     showToast({ variant: 'success', label: 'Chat deleted' });
 *   }
 *
 * The existing Alert.alert call sites keep working — migration is mechanical
 * and happens later; do not mix styles inside one flow.
 */

import { Alert } from 'react-native';

/** Options accepted by {@link confirm}. */
export interface ConfirmOptions {
  /** Dialog title (Alert.alert's first argument). */
  title: string;
  /** Dialog body text (Alert.alert's second argument). */
  message: string;
  /** Confirm-button label. Default: 'OK'. */
  confirmLabel?: string;
  /** Cancel-button label. Default: 'Cancel'. */
  cancelLabel?: string;
  /** Render the confirm button destructive-styled (red on iOS). */
  destructive?: boolean;
}

/** One queued request: the options plus the pending resolver. */
interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (confirmed: boolean) => void;
}

/** FIFO of waiting requests; the head is the currently-visible dialog. */
const confirmQueue: PendingConfirm[] = [];
let currentConfirm: PendingConfirm | null = null;

/** Show the next request unless one is already visible (one at a time). */
function pumpConfirmQueue(): void {
  if (currentConfirm) return;
  const next = confirmQueue.shift();
  if (!next) return;
  currentConfirm = next;
  presentConfirm(next);
}

/** Present one request as a native 2-button alert and wire its settlement. */
function presentConfirm(request: PendingConfirm): void {
  const { options } = request;

  // Resolve-exactly-once guard (Windows confirm-service.tsx:23-27 pattern):
  // the FIRST event settles the promise — a late onDismiss after a button
  // press (or any duplicate event) can never double-resolve.
  let settled = false;
  const settle = (confirmed: boolean) => {
    if (settled) return;
    settled = true;
    currentConfirm = null;
    try {
      request.resolve(confirmed);
    } catch {
      // a throwing consumer must not break the queue pump
    }
    pumpConfirmQueue();
  };

  Alert.alert(
    options.title,
    options.message,
    [
      // [cancel, confirm] = the RN-docs 2-button order (iOS: cancel left,
      // confirm right; Android: negative/positive).
      { text: options.cancelLabel ?? 'Cancel', style: 'cancel', onPress: () => settle(false) },
      {
        text: options.confirmLabel ?? 'OK',
        style: options.destructive ? 'destructive' : 'default',
        onPress: () => settle(true),
      },
    ],
    // Android: back button / tap-outside dismisses the dialog → cancel.
    // Ignored on iOS, where the alert always ends in a button press.
    { cancelable: true, onDismiss: () => settle(false) },
  );
}

/**
 * Ask the user a yes/no question and await the answer. Resolves exactly
 * once: `true` = confirm pressed, `false` = cancel pressed or the dialog was
 * dismissed. Never rejects. Concurrent calls are FIFO-serialized — each
 * dialog shows only after the previous one settled.
 */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    confirmQueue.push({ options, resolve });
    pumpConfirmQueue();
  });
}
