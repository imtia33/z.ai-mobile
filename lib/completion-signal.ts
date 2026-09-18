/**
 * Response-completion signal (round 37, user: "is there any way to know when
 * agent has completed the response? so that I can use my mobile app to notify
 * the user like show a notification?").
 *
 * SOURCE OF TRUTH: a turn is complete the moment `streamChatCompletion`'s
 * `onDone` fires — that is the SSE `phase:"done"` / `send_done` terminator
 * (lib/chat-api.ts). `app/(chat)/index.tsx` runStream calls
 * `emitResponseComplete(...)` right there, so every consumer downstream sees
 * the settled turn exactly once.
 *
 * WHAT YOU GET TODAY (zero new native modules — the current dev build ships
 * without expo-notifications, so an OS-level notification needs a dev-client
 * rebuild before its JS can even be bundled):
 *   - App BACKGROUND when the answer lands → Vibration.vibrate double-pulse
 *     (RN core, works while the app is backgrounded) — the "come back, the
 *     answer is ready" cue. Foreground stays silent: the user is watching.
 *   - `subscribeResponseComplete(fn)` — a stable listener API for the real
 *     notification layer later. After `bunx expo install expo-notifications`
 *     + a dev-build rebuild, wire it in a root effect:
 *
 *       useEffect(() => subscribeResponseComplete((e) => {
 *         Notifications.scheduleNotificationAsync({
 *           content: {
 *             title: e.chatTitle || 'Z.ai',
 *             body: e.preview || 'Your response is ready',
 *           },
 *           trigger: null, // deliver immediately
 *         });
 *       }), []);
 *
 * ALSO fires on abort-as-done (the SSE reader surfaces AbortError as onDone
 * — e.g. the captcha retry path). A background vibration on that rare path
 * is a harmless one-off; subscribers can filter via their own state.
 */
import { AppState, Vibration, type AppStateStatus } from 'react-native';

export interface ResponseCompleteEvent {
  /** The settled assistant message id. */
  messageId: string;
  /** Chat the turn belongs to (route param / chatIdRef at completion). */
  chatId?: string;
  /** Chat title at completion — notification title candidate. */
  chatTitle?: string;
  /** First ~120 chars of the settled answer text — notification body. */
  preview?: string;
}

type Listener = (event: ResponseCompleteEvent) => void;

const listeners = new Set<Listener>();

/** Subscribe to response-complete events. Returns the unsubscribe fn. */
export function subscribeResponseComplete(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function currentAppState(): AppStateStatus {
  // AppState.currentState is synchronous and always current — no listener
  // needed for a point-in-time check at emit time.
  return AppState.currentState;
}

/** Fire the completion signal for a settled assistant turn. Safe to call
 *  from any stream teardown path; never throws. */
export function emitResponseComplete(event: ResponseCompleteEvent): void {
  // Background cue today: double-pulse vibration (RN core — no native
  // module). Foreground stays silent; listeners decide their own UX.
  if (currentAppState() !== 'active') {
    try {
      Vibration.vibrate([0, 350, 200, 350]);
    } catch {
      // Missing VIBRATE permission or no vibrator — cue is a no-op.
    }
  }
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // A broken listener must never break the stream teardown.
    }
  }
}
