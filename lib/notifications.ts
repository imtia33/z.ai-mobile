/**
 * OS notification service — the mobile port of Windows' wave-33 focus-gated
 * "turn done" toast (electron/notify.cjs + ChatScreen.tsx onTurnSettled).
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The mobile mission is monitoring agent progress WITHOUT the PC on. When a
 * stream settles the user may have pocketed the phone — the ONLY way to tell
 * them "it's done" is an OS-level local notification. Windows fires exactly
 * one such toast per completed turn (title "Z.ai", body agentMode
 * ? "Agent run finished" : "Your response is ready.") and focus-gates it in
 * the main process (notify.cjs:40,:56 — "the Slack/Teams/Discord rule":
 * never toast a window the user is looking at).
 *
 * PORT CONTRACT (pinned for I1 — call sites in app/(chat)/index.tsx):
 *
 *   import { notifyRunFinished } from '@/lib/notifications';
 *   void notifyRunFinished({ chatId, completed });   // fire-and-forget
 *
 *   · Fires ONLY when `completed === true` — the Task-38 contract (Windows
 *     settle classes): busy retries, parks, stops, quiet-close re-attach
 *     loops and transport deaths must NEVER ping. Callers pass the same
 *     `completed` flag the onDone settle path already computes.
 *   · Copy is pinned: title "Agent run finished", body "Your response is
 *     ready." (the agent-mode variant — monitoring is this app's mission).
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
 */

import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

/** Android channel id for agent-run completion events. */
const AGENT_RUNS_CHANNEL_ID = 'agent-runs';

/** Copy pinned by the I1↔I2 port contract (Windows agent-mode variant). */
const RUN_FINISHED_TITLE = 'Agent run finished';
const RUN_FINISHED_BODY = 'Your response is ready.';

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
 *   · Focus gate: suppressed while AppState is 'active' (the user is looking
 *     — the Slack/Teams/Discord rule); fires backgrounded/inactive/locked.
 *   · Permissions: requested lazily/at-most-once via
 *     ensureNotificationPermission(); denied → silent no-op.
 *   · Android: the "agent-runs" channel is created on first use and reused.
 *   · NEVER throws — the chat stream settle path must not feel this call.
 *   · Web: no-op (local scheduling is unsupported there).
 *
 * The notification carries `{ chatId }` in its data payload so a future
 * tap-response subscriber can deep-link straight to the finished chat
 * (the Windows click→focus-restore analog).
 */
export async function notifyRunFinished(opts: {
  chatId: string;
  completed: boolean;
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
        body: RUN_FINISHED_BODY,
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
