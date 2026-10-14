/**
 * OS notification service — the mobile port of Windows' wave-33 focus-gated
 * "turn done" toast (electron/notify.cjs + ChatScreen.tsx onTurnSettled).
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The mobile mission is monitoring agent progress WITHOUT the PC on. When a
 * stream settles the user may have pocketed the phone — the ONLY way to tell
 * them "it's done" is an OS-level local notification. Windows fires exactly
 * one such toast per completed turn (ChatScreen.tsx:1355-1358: the TITLE is
 * the brand — "Z.ai" at wave 33, "Zynx" after the rebrand; this app's
 * brand is "Zynx" — and the BODY varies by the run's mode: agentMode
 * ? "Agent run finished" : "Your response is ready.") and focus-gates it in
 * the main process (notify.cjs:40,:56 — "the Slack/Teams/Discord rule":
 * never toast a window the user is looking at).
 *
 * PORT CONTRACT (pinned for I1 — call sites in app/(chat)/index.tsx):
 *
 *   import { notifyRunFinished } from '@/lib/notifications';
 *   void notifyRunFinished({ chatId, completed, agentMode }); // fire-and-forget
 *
 *   · Fires ONLY when `completed === true` — the Task-38 contract (Windows
 *     settle classes): busy retries, parks, stops, quiet-close re-attach
 *     loops and transport deaths must NEVER ping. Callers pass the same
 *     `completed` flag the onDone settle path already computes.
 *   · Copy follows Windows ChatScreen.tsx:1355-1358: the TITLE is the brand
 *     ("Zynx" here — desktop titles its own brand, "Zynx" post-rebrand)
 *     and the BODY varies by the run's mode: agentMode ? "Agent run
 *     finished" : "Your response is ready.". Omitted agentMode defaults to
 *     the agent variant (monitoring is this app's mission).
 *   · Safe in every app state — foregrounded (focus gate suppresses),
 *     backgrounded (fires), permissions denied (silent no-op), web (no-op).
 *   · NEVER throws: every path is guarded so the chat stream settle path
 *     cannot be affected (Windows: fire-and-forget `void window.zai?.notify…`).
 *
 * Focus gate (mobile's inverse of the Windows window-focus check): a
 * foregrounded app means `AppState.currentState === 'active'` — the user is
 * looking, suppress. Backgrounded/inactive/locked = not looking = notify.
 *
 * PERMISSIONS
 *   · Requested LAZILY and at most ONCE per app session (the OS prompt is
 *     the most trust-sensitive dialog an app can show — never nag).
 *   · iOS: provisional authorization counts as enabled (silent delivery to
 *     Notification Center is still delivery — per the SDK 57 docs example).
 *   · Android 13+: POST_NOTIFICATIONS runtime permission is handled by the
 *     same request call; once declined, `canAskAgain === false` and this
 *     module stops asking (re-enabling happens in system settings, which
 *     the fresh `getPermissionsAsync()` read on every check picks up).
 *   · A foreground send is the ideal prompt moment — call
 *     `ensureNotificationPermission()` up front if you want the dialog to
 *     land in context; notifyRunFinished() falls back to asking lazily.
 *
 * ANDROID CHANNEL: "agent-runs" (importance DEFAULT, default sound — a
 * completion ping, not an interrupting heads-up). Created once, then reused
 * — never re-set after creation so user customizations in system settings
 * survive (Android only allows name/description edits post-creation anyway).
 *
 * PHASE-1 LIMITATION (documented, per the A3/A12 port analyses): while the
 * app is suspended (iOS background, >~30 s Android Doze) JS stops, so a
 * stream that settles while suspended notifies on the next process wake,
 * not at true completion time. True background arrival needs a server push
 * channel (Expo push tokens + the task system emitting completion) — a
 * separate mission. This module is the local-notification half.
 *
 * TAP DEEP-LINK (P-11 wiring): tapping a run-finished notification now routes
 * to the finished chat — the mobile analog of Windows' click handling
 * (electron/notify.cjs focusFromToast: restore/show/focus the main window +
 * broadcast zai:notify:clicked {kind} so the renderer can route). The tap
 * handler brings the app to the chat screen with the chatId as a route
 * param, and hands the payload to consumers via two channels (see
 * subscribeRunFinishedTaps / takePendingRunFinishedTap below) — desktop's
 * renderer hook (electron-bridge notify.onClicked) has no in-repo consumer
 * for turn-done today; on mobile the chat screen owns per-chat routing.
 */

import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';

/** Android channel id for agent-run completion events. */
const AGENT_RUNS_CHANNEL_ID = 'agent-runs';

/**
 * Run-finished toast copy (Windows ChatScreen.tsx:1355-1358 parity): the
 * TITLE is the brand — desktop titles its own ("Z.ai" at wave 33, "Zynx"
 * after the rebrand; this app's brand is "Zynx") — and the BODY varies by
 * the run's mode. agentMode omitted → the agent variant (monitoring is this
 * app's mission); both I1 call sites pass the run's own mode truth.
 */
const RUN_FINISHED_TITLE = 'Zynx';
const RUN_FINISHED_BODY_AGENT = 'Agent run finished';
const RUN_FINISHED_BODY_CHAT = 'Your response is ready.';

/** Last known permission state — the sync cache behind areNotificationsEnabled(). */
let permissionEnabled = false;
/** Whether the (at most once) OS permission prompt has been issued this session. */
let permissionPrompted = false;
/** In-flight permission check — dedupes concurrent callers into one prompt. */
let permissionPromise: Promise<boolean> | null = null;
/** Whether the foreground presentation handler has been installed. */
let handlerInstalled = false;
/** Whether the Android channel is known to exist this session. */
let channelReady = false;

/** Windows agent.md error-log rule: [module][function] what failed: <message>. */
function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The SDK 57 docs' "interpret the iOS permissions response" rule: granted
 * OR iOS provisional authorization both mean we may deliver.
 */
function isPermissionUsable(status: Notifications.NotificationPermissionsStatus): boolean {
  return (
    status.granted === true ||
    status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  );
}

/**
 * Install the foreground presentation handler (lazy — no import-time side
 * effects, mirroring this repo's lib/toast.tsx bridge philosophy). Without a
 * handler, notifications that land while the app is foregrounded are dropped
 * by default; ours presents a quiet banner (no sound — the focus gate should
 * have suppressed the schedule in the first place; this only covers the
 * app-became-active-between-schedule-and-present race).
 */
function ensureHandler(): void {
  if (handlerInstalled) return;
  handlerInstalled = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
  } catch (err) {
    handlerInstalled = false;
    console.warn('[notifications][ensureHandler] setNotificationHandler failed:', errText(err));
  }
}

/**
 * Create (once) and reuse the Android notification channel. Never re-sets an
 * existing channel — Android would reset user customizations.
 */
async function ensureAndroidChannel(): Promise<void> {
  if (channelReady || Platform.OS !== 'android') return;
  const existing = await Notifications.getNotificationChannelAsync(AGENT_RUNS_CHANNEL_ID);
  if (!existing) {
    await Notifications.setNotificationChannelAsync(AGENT_RUNS_CHANNEL_ID, {
      name: 'Agent runs',
      description: 'Shown when an agent run finishes in the background.',
      importance: Notifications.AndroidImportance.DEFAULT,
      sound: 'default',
      showBadge: false,
    });
  }
  channelReady = true;
}

/**
 * Notification permission gate — check (prompt-free) + at-most-once request.
 *
 * Always re-reads the current status first (picks up the user flipping the
 * system-settings toggle after a denial), prompts only if we have not yet
 * asked and the OS still allows it, and caches the result for the
 * synchronous areNotificationsEnabled(). Resolves false — never rejects —
 * on every platform including web.
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  if (permissionPromise) return permissionPromise;
  permissionPromise = (async () => {
    try {
      let status = await Notifications.getPermissionsAsync();
      if (!isPermissionUsable(status) && !permissionPrompted && status.canAskAgain) {
        permissionPrompted = true;
        status = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowSound: true, allowBadge: false },
        });
      }
      permissionEnabled = isPermissionUsable(status);
      return permissionEnabled;
    } catch (err) {
      permissionEnabled = false;
      console.warn(
        '[notifications][ensureNotificationPermission] permission check failed:',
        errText(err),
      );
      return false;
    } finally {
      permissionPromise = null;
    }
  })();
  return permissionPromise;
}

/**
 * Synchronous permission read for settings UIs — the cached result of the
 * last ensureNotificationPermission()/notifyRunFinished() check. False until
 * a check has run (safe default). Call ensureNotificationPermission() once
 * (e.g. on a foreground send, or when the settings screen mounts) to prime.
 */
export function areNotificationsEnabled(): boolean {
  return permissionEnabled && Platform.OS !== 'web';
}

/**
 * Fire the OS-level "run finished" local notification — the mobile port of
 * Windows' zai:notify:turn-done (ChatScreen.tsx:1341-1354 + notify.cjs:51-72).
 *
 *   · `completed === true` is the ONLY firing condition (Task-38 contract —
 *     model-busy retries and every non-terminal settle class stay silent).
 *   · Mode-aware copy (Windows ChatScreen.tsx:1355-1358): title is the
 *     brand; body = agentMode ? "Agent run finished" : "Your response is
 *     ready.". `agentMode` omitted defaults to the agent variant. Callers
 *     pass the run's OWN mode truth — the run-path takes it from the turn
 *     spec, the attach-path captures the mode ref at attach start (a
 *     DETACHED listener settles long after the user may have moved on).
 *   · Focus gate: suppressed while AppState is 'active' (the user is looking
 *     — the Slack/Teams/Discord rule); fires backgrounded/inactive/locked.
 *   · Permissions: requested lazily/at-most-once via
 *     ensureNotificationPermission(); denied → silent no-op.
 *   · Android: the "agent-runs" channel is created on first use and reused.
 *   · NEVER throws — the chat stream settle path must not feel this call.
 *   · Web: no-op (local scheduling is unsupported there).
 *
 * The notification carries `{ chatId }` in its data payload; the tap
 * response listener below deep-links straight to the finished chat.
 */
export async function notifyRunFinished(opts: {
  chatId: string;
  completed: boolean;
  /** Mode of the run that finished — selects the body copy (see the
   * constants above). Omitted defaults to the agent variant. */
  agentMode?: boolean;
}): Promise<void> {
  try {
    // Task-38 contract: never on model-busy retries / non-terminal settles.
    if (!opts.completed) return;
    // Web target has no local-notification support — silent no-op.
    if (Platform.OS === 'web') return;
    // Focus gate (Windows notify.cjs:40,:56): the user is actively looking
    // at the app — never toast. Backgrounded/inactive/locked = notify.
    if (AppState.currentState === 'active') return;

    const enabled = await ensureNotificationPermission();
    if (!enabled) return;

    ensureHandler();
    await ensureAndroidChannel();

    await Notifications.scheduleNotificationAsync({
      content: {
        title: RUN_FINISHED_TITLE,
        // Mode-aware body (Windows ChatScreen.tsx:1357): agent runs and
        // plain chat turns say different things.
        body:
          (opts.agentMode ?? true) ? RUN_FINISHED_BODY_AGENT : RUN_FINISHED_BODY_CHAT,
        sound: true, // Windows toast: silent: false — play the default sound
        data: { chatId: opts.chatId },
      },
      trigger: null, // null = immediate local delivery (SDK 57 contract)
    });
  } catch (err) {
    // Never crash the settle path — the notification is best-effort only.
    console.warn(
      '[notifications][notifyRunFinished] failed (notification skipped):',
      errText(err),
    );
  }
}

// ─── Tap deep-link routing (Windows zai:notify:clicked parity) ────────────

/** Payload contract carried by every run-finished notification's data
 * (`{ chatId }` — see notifyRunFinished): identifies the chat whose turn
 * completed so a tap routes straight to it. */
export interface RunFinishedTap {
  chatId: string;
}

type RunFinishedTapListener = (tap: RunFinishedTap) => void;

const runFinishedTapListeners = new Set<RunFinishedTapListener>();
/** Latest tap not yet consumed via takePendingRunFinishedTap() (cold-start
 * taps arrive before any screen mounts — see ensureTapRouting). */
let pendingTap: RunFinishedTap | null = null;
/** Whether the response listener has been installed this session. */
let tapRoutingInstalled = false;
/** Identifier of the last handled notification response — dedupes the live
 * listener and the cold-start catch handing us the same tap. */
let lastHandledResponseId: string | null = null;

/** Read the { chatId } payload off a notification response (never throws). */
function chatIdFromResponse(
  response: Notifications.NotificationResponse | null,
): string | null {
  try {
    const data = response?.notification?.request?.content?.data as
      | { chatId?: unknown }
      | undefined;
    const chatId = data?.chatId;
    return typeof chatId === 'string' && chatId ? chatId : null;
  } catch {
    return null;
  }
}

/**
 * A run-finished notification was tapped. Windows' focusFromToast
 * (electron/notify.cjs:42-49): restore/show/focus the main window, then
 * broadcast zai:notify:clicked { kind } so the renderer can route. The
 * mobile analog, in the same two steps:
 *   1. bring the app to the chat screen — router.navigate (idempotent: no
 *      duplicate screens when the app is already there), with the chatId as
 *      the route param (the per-chat routing contract for the chat screen).
 *   2. deliver the chatId to consumers — live listeners now, and as a
 *      pending one-shot for whichever screen mounts after a cold-start tap.
 * Never throws.
 */
function handleNotificationTap(
  response: Notifications.NotificationResponse | null,
): void {
  if (!response) return;
  try {
    const identifier = response.notification?.request?.identifier ?? null;
    if (identifier && identifier === lastHandledResponseId) return;
    if (identifier) lastHandledResponseId = identifier;

    const chatId = chatIdFromResponse(response);

    // 1) Focus-restore analog: navigate to the chat screen.
    try {
      router.navigate(
        chatId
          ? { pathname: '/(chat)', params: { chatId } }
          : '/(chat)',
      );
    } catch (navErr) {
      // Pre-mount navigation (tap processed before the root layout is up)
      // or router not ready — the pending-tap handoff below still carries
      // the routing payload to the screen that mounts next.
      console.warn(
        '[notifications][handleNotificationTap] navigate deferred:',
        errText(navErr),
      );
    }

    // 2) Broadcast + pending handoff (the zai:notify:clicked analog).
    if (chatId) {
      pendingTap = { chatId };
      runFinishedTapListeners.forEach((notify) => {
        try {
          notify({ chatId });
        } catch {
          // a broken consumer must never break the routing path
        }
      });
    }
  } catch (err) {
    console.warn(
      '[notifications][handleNotificationTap] failed (tap routing skipped):',
      errText(err),
    );
  }
}

/**
 * Install the notification response listener (idempotent, once per session).
 * Installed at MODULE LOAD (native only) — a deliberate divergence from this
 * module's lazy-install philosophy for the presentation handler: a tap that
 * cold-launches the app is delivered by the OS before any screen logic runs,
 * and there is no early-mounted component this module owns to defer to. The
 * cold-start catch (getLastNotificationResponseAsync) covers the response
 * that launched the app when the listener registers after it.
 */
function ensureTapRouting(): void {
  if (tapRoutingInstalled) return;
  tapRoutingInstalled = true;
  try {
    Notifications.addNotificationResponseReceivedListener(handleNotificationTap);
    // Cold-start taps: if the app was LAUNCHED by tapping a run-finished
    // notification, the response predates the listener above — fetch it.
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        handleNotificationTap(response);
      })
      .catch(() => undefined);
  } catch (err) {
    tapRoutingInstalled = false;
    console.warn(
      '[notifications][ensureTapRouting] install failed:',
      errText(err),
    );
  }
}

if (Platform.OS !== 'web') {
  ensureTapRouting();
}

/**
 * Live tap subscription — fires for run-finished notification taps received
 * while subscribed (the electron-bridge notify.onClicked(cb) → unsubscribe
 * contract, Windows src/lib/electron-bridge.ts:1163). Callers that need
 * cold-start taps should ALSO poll takePendingRunFinishedTap() on mount.
 */
export function subscribeRunFinishedTaps(
  listener: RunFinishedTapListener,
): () => void {
  runFinishedTapListeners.add(listener);
  return () => {
    runFinishedTapListeners.delete(listener);
  };
}

/**
 * One-shot pending-tap handoff: returns (and clears) the latest
 * run-finished tap that no consumer has claimed yet — the cold-start case,
 * where the tap was handled before any screen mounted. A screen that routes
 * via this channel should not ALSO subscribe for the same tap (the live
 * listener and this poll are alternative delivery paths for one payload).
 */
export function takePendingRunFinishedTap(): RunFinishedTap | null {
  const tap = pendingTap;
  pendingTap = null;
  return tap;
}
