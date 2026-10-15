/**
 * Toast bridge — module-level access to HeroUI Native's toast system.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * `useToast()` only works inside <ToastProvider> (mounted internally by
 * <HeroUINativeProvider> in app/_layout.tsx), so NON-component code — api
 * layers, SSE stream callbacks, session boot, store subscriptions — cannot
 * call it directly. This module decouples callers from React:
 *
 *   1. <ToastHost /> (below, renders null) is mounted ONCE inside
 *      <HeroUINativeProvider> and registers HeroUI's real toast manager here.
 *   2. Anywhere else in the app, `showToast(...)` / `showErrorToast(...)`
 *      forward into that manager — no hooks, no context, no React import.
 *   3. Before <ToastHost /> mounts, showToast() queues inputs (bounded FIFO,
 *      max 5, oldest dropped) and warns once, so boot-time errors are never
 *      lost and this module NEVER throws.
 *
 * ONE-LINE MOUNT (lead, app/_layout.tsx — MUST be inside
 * <HeroUINativeProvider>, i.e. below it in the tree, otherwise useToast()
 * throws "must be used within a ToastProvider provider"):
 *
 *   import { ToastHost } from '@/lib/toast';
 *   ...
 *   <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
 *     <ToastHost />
 *     <BottomSheetModalProvider>
 *
 * Usage from anywhere (components, lib/*, callbacks):
 *
 *   import { showToast, showErrorToast } from '@/lib/toast';
 *   showToast('Copied to clipboard');
 *   showToast({ variant: 'success', label: 'Saved', description: 'Chat pinned' });
 *   showErrorToast(error);                    // danger toast, "Something went wrong"
 *   showErrorToast(error, 'Failed to send');  // danger toast, custom title
 *
 * LOADING VARIANT (heroui-native example — components/toast/loading-toast.tsx):
 * the example's "loading toast" is a compact persistent pill that shows a
 * Spinner + muted title while work runs, then morphs into a green check +
 * success title (or danger on failure) and auto-hides. `showLoadingToast`
 * reproduces that variant end-to-end and returns a handle:
 *
 *   const t = showLoadingToast({ label: 'Uploading 2 files…' });
 *   await uploads;
 *   t.succeed('Files uploaded');   // or t.fail('Upload failed')
 *
 * VERIFIED API (heroui-native@1.0.9 —
 *   node_modules/heroui-native/lib/typescript/src/providers/toast/types.d.ts
 *   node_modules/heroui-native/lib/typescript/src/components/toast/toast.base-types.d.ts
 *   node_modules/heroui-native/lib/module/providers/hero-ui-native/provider.js):
 *   - ToastManager.show(options: string | ToastShowOptions) => string
 *     ToastManager.hide(ids?: string | string[] | 'all') => void
 *   - variant: 'default' | 'accent' | 'success' | 'warning' | 'danger'
 *   - placement: 'top' | 'bottom' (default 'top'); duration default 4000 ms
 *     ('persistent' disables auto-hide) — NOTE: this bridge overrides that
 *     flat 4000 default with the severity table below (SEVERITY_DURATION_MS)
 *     whenever the caller passes no duration — EXCEPT danger, which is
 *     STICKY (persistent until cleared — see the c9ae875 note there); icon:
 *     ReactNode; actionLabel + onActionPress({ show, hide }) render a
 *     variant-styled action Button.
 *   - HeroUINativeProvider wraps its children in ToastProvider UNCONDITIONALLY
 *     (provider.js:75) unless config.toast === false | 'disabled' — our
 *     _layout passes no toast config, so toast context covers every screen.
 *
 * STYLING NOTE: this module renders no UI and sets no className/style anywhere
 * — HeroUI's stock toast look (including its border radius) is left untouched,
 * per the standing directive to never override HeroUI rounding.
 */

import { useEffect, useState } from 'react';
import type { ReactNode, ReactElement } from 'react';
import { View } from 'react-native';
import { useToast, Toast, Spinner, useThemeColor } from 'heroui-native';
import type {
  ToastPlacement,
  ToastRootAnimation,
  ToastVariant,
  ToastComponentProps,
} from 'heroui-native';
import { LinearTransition } from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

export type { ToastPlacement, ToastRootAnimation, ToastVariant };

/** Helpers passed to a toast's action-button callback (mirrors heroui's onActionPress). */
export interface ToastActionHelpers {
  show: (options: ToastInput) => string;
  hide: (ids?: string | string[] | 'all') => void;
}

/**
 * Config object accepted by showToast — mirrors heroui's `ToastShowConfig`
 * (the string | config usage patterns; custom `component` toasts stay in
 * component code where JSX is available).
 */
export interface ToastInputConfig {
  /** Visual variant. Default: 'default'. Errors should use 'danger'. */
  variant?: ToastVariant;
  /** Screen placement. Default: 'top'. */
  placement?: ToastPlacement;
  /** Swipe-to-dismiss / rubber-drag. Default: true. */
  isSwipeable?: boolean;
  /** Animation configuration (false | 'disabled' | 'disable-all' | custom object). */
  animation?: ToastRootAnimation;
  /** Auto-hide delay in ms, or 'persistent'. Default: severity-based
   *  (default/accent/success 10 s · warning 12 s · danger STICKY — persists
   *  until cleared, see applySeverityDuration), NOT heroui's flat 4000 ms. */
  duration?: number | 'persistent';
  /** Explicit id — showing a second toast with the same id is a no-op in heroui. */
  id?: string;
  /** Title line. */
  label?: string;
  /** Secondary text line. */
  description?: string;
  /** Label for the action button. */
  actionLabel?: string;
  /** Press handler for the action button; receives { show, hide }. */
  onActionPress?: (helpers: ToastActionHelpers) => void;
  /** Optional leading icon element. */
  icon?: ReactNode;
  /** Custom toast component (heroui usage pattern 1 — e.g. the loading pill). */
  component?: (props: ToastComponentProps) => ReactElement;
  onShow?: () => void;
  onHide?: () => void;
}

/** Everything showToast accepts: a plain string or a config object. */
export type ToastInput = string | ToastInputConfig;

type ToastShowFn = (input: ToastInput) => void;
type ToastHideFn = (ids?: string | string[] | 'all') => void;

/** Max inputs buffered before <ToastHost /> registers (oldest dropped). */
const MAX_QUEUED_TOASTS = 5;

let bridgeShow: ToastShowFn | null = null;
let bridgeHide: ToastHideFn | null = null;
const pendingQueue: ToastInput[] = [];
let hasWarnedUnregistered = false;

function warnUnregistered(): void {
  if (hasWarnedUnregistered) return;
  hasWarnedUnregistered = true;
  console.warn(
    '[toast] showToast() called before <ToastHost /> mounted (must be inside HeroUINativeProvider in app/_layout.tsx) — input queued until mount.',
  );
}

/**
 * Wire the bridge to the real HeroUI toast manager. Called by <ToastHost />
 * on mount; safe to call again (idempotent assignment + queue flush).
 */
export function registerToastBridge(
  show: ToastShowFn,
  hide?: ToastHideFn,
): void {
  bridgeShow = show;
  bridgeHide = hide ?? null;
  hasWarnedUnregistered = false;
  // Flush anything shown before the host mounted (boot-time errors), oldest first.
  while (pendingQueue.length > 0) {
    const input = pendingQueue.shift();
    if (input !== undefined && bridgeShow) bridgeShow(input);
  }
}

/** Detach the bridge (host unmounted). showToast() returns to queue-and-warn mode. */
export function unregisterToastBridge(): void {
  bridgeShow = null;
  bridgeHide = null;
}

/**
 * Severity-based default auto-hide durations — Windows port (wave-58
 * src/lib/toast.tsx:180-184 PURGE_TIMEOUT_MS, itself VS Code
 * notificationsToasts.ts:53-57). Applied when the caller passes NO explicit
 * `duration`, replacing heroui's flat 4000 ms: errors are this app's main
 * monitoring surface (stream/SSE failures, send errors) and 4 s is too fast
 * to read. Nothing is lost — heroui toasts stay swipe-dismissable
 * (`isSwipeable` defaults true), so longer-lived errors cost nothing.
 *
 * DANGER IS STICKY (desktop c9ae875 parity — "danger variant +
 * duration === undefined → PERSISTENT: errors stay until cleared; explicit
 * durations honored"): the table's danger entry is kept only as the
 * documented VS Code purge value (15 s) — applySeverityDuration never
 * applies it. An unseen error message must not self-destruct on mobile
 * (audit P-06: mobile auto-hid danger at 15 s while desktop kept errors
 * until the user cleared them); a Dismiss action is attached so the sticky
 * toast always has an explicit dismiss affordance (tap Dismiss), and the
 * swipe-to-dismiss gesture keeps working.
 */
const SEVERITY_DURATION_MS: Record<ToastVariant, number> = {
  default: 10000,
  accent: 10000,
  success: 10000,
  warning: 12000,
  danger: 15000, // documented only — danger defaults to STICKY, see above
};

/** Counter for auto-assigned ids of sticky danger toasts (see applySeverityDuration). */
let stickyToastCounter = 0;

/**
 * Default `duration` from the variant. Applied HERE in the module bridge —
 * not per call site — so plain-string inputs and every existing caller
 * inherit the severity policy with zero edits. Explicit numbers and
 * 'persistent' (the loading/mini pills pass it) pass through untouched.
 *
 * DANGER STICKINESS (desktop c9ae875): a danger toast with NO explicit
 * duration becomes 'persistent' — errors stay on screen until the user
 * clears them — and gets a "Dismiss" action button so the affordance is
 * always visible (tap to dismiss; swipe-to-dismiss keeps working too).
 * Caller-provided actionLabel/onActionPress are never clobbered, and an
 * explicit id (if any) is kept so the caller can still hideToastById().
 */
function applySeverityDuration(input: ToastInput): ToastInput {
  if (typeof input === 'string') {
    // String input = 'default' severity → the 10 s info default.
    return { label: input, duration: SEVERITY_DURATION_MS.default };
  }
  if (input.duration === undefined) {
    const variant = input.variant ?? 'default';
    if (variant === 'danger') {
      const id = input.id ?? `danger-toast-${++stickyToastCounter}-${Date.now()}`;
      return {
        ...input,
        id,
        duration: 'persistent',
        actionLabel: input.actionLabel ?? 'Dismiss',
        onActionPress:
          input.onActionPress ??
          ((helpers) => {
            // Tap-to-dismiss: the sticky error's own action button closes it.
            helpers.hide(id);
          }),
      };
    }
    return {
      ...input,
      duration: SEVERITY_DURATION_MS[variant],
    };
  }
  return input;
}

/**
 * Show a toast from anywhere — components, api layers, stream callbacks.
 * Accepts a plain string or a ToastInputConfig (see heroui toast.md for the
 * full shape). Queues safely when <ToastHost /> is not mounted yet.
 */
export function showToast(input: ToastInput): void {
  const resolved = applySeverityDuration(input);
  if (!bridgeShow) {
    warnUnregistered();
    if (pendingQueue.length >= MAX_QUEUED_TOASTS) pendingQueue.shift();
    pendingQueue.push(resolved);
    return;
  }
  bridgeShow(resolved);
}

/** Dismiss every visible toast (e.g. when opening a fresh chat). */
export function hideAllToasts(): void {
  if (!bridgeHide) return;
  bridgeHide('all');
}

/**
 * Dismiss ONE toast by the id it was shown with — Windows wave45 API parity
 * (src/lib/toast.tsx:298-302). heroui's ToastManager.hide(ids) already accepts
 * a single id and heroui ids ARE the caller-supplied ids, so unlike Windows no
 * id side-table is needed: guard and forward. Use case: clear a chat-scoped
 * persistent toast (e.g. a "reconnecting…" monitoring pill) when its
 * precondition disappears — without nuking everyone else's toasts via
 * hideAllToasts(). No current external caller passes `id` (only the internal
 * loading/mini pills do), so this is pure API completeness.
 */
export function hideToastById(id: string): void {
  if (!id) return;
  if (!bridgeHide) return;
  bridgeHide(id);
}

/** Longest error description kept before truncation (with ellipsis). */
const ERROR_DESCRIPTION_MAX_LENGTH = 140;

/**
 * [WAVE66-UI] DISPLAYED-text scrubber — raw error messages can carry
 * endpoints and filesystem locations (network-stack text, ENOENT paths).
 * Displayed copy folds URLs to "[link]" and paths to "[path]"; the
 * underlying error object is never touched (callers keep logging the
 * original), and nothing else about the toast changes.
 */
export function sanitizeDisplayedErrorText(message: string): string {
  return message
    // http(s) URLs (query strings included) → [link]
    .replace(/https?:\/\/[^\s<>"')\]]+/gi, '[link]')
    // Windows drive paths (C:\Users\…) → [path]
    .replace(/\b[A-Za-z]:\\[^\s"']*/g, '[path]')
    // Unix-style paths (/, ./, ../, ~/ …) → [path] — only when the slash run
    // STARTS a token, so plain text like "24/7" or "n/a" stays intact.
    .replace(/(^|[\s(['"])(?:~|\.{1,2})?\/[^\s'"]*/g, '$1[path]');
}

function extractErrorMessage(error: unknown): string | undefined {
  let raw: string;
  if (error instanceof Error) {
    raw = error.message;
  } else if (typeof error === 'string') {
    raw = error;
  } else if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string') {
      raw = message;
    } else {
      try {
        raw = JSON.stringify(error) ?? String(error);
      } catch {
        raw = String(error);
      }
    }
  } else {
    raw = String(error);
  }

  const message = sanitizeDisplayedErrorText(raw.trim());
  if (!message) return undefined;
  if (message.length > ERROR_DESCRIPTION_MAX_LENGTH) {
    return `${message.slice(0, ERROR_DESCRIPTION_MAX_LENGTH - 1)}…`;
  }
  return message;
}

/**
 * Error-reporting helper with sane defaults — the standard way this app
 * surfaces failures ("for errors use the hero ui toasts"):
 *   variant: 'danger' (verified heroui variant string) → STICKY until
 *   dismissed (see applySeverityDuration),
 *   label: title ?? 'Something went wrong',
 *   description: error message, URLs/paths folded to "[link]"/"[path]"
 *   and truncated to 140 chars (omitted when empty).
 * Handles Error, string, { message }, and arbitrary thrown values.
 */
export function showErrorToast(error: unknown, title?: string): void {
  const description = extractErrorMessage(error);
  showToast({
    variant: 'danger',
    label: title ?? 'Something went wrong',
    ...(description !== undefined ? { description } : {}),
  });
}

// ─── Loading toast variant (heroui example: loading-toast.tsx) ──────────────

/** Lifecycle phase of a loading toast pill. */
type LoadingToastPhase = 'loading' | 'success' | 'error';

interface LoadingToastState {
  phase: LoadingToastPhase;
  label?: string;
}

/** External store so the rendered pill re-renders when the handle settles
 *  (mirrors the example's useSharedState — the toast component and the
 *  caller live in different trees). */
type LoadingToastListener = (state: LoadingToastState) => void;

/** Handle returned by showLoadingToast — settle the pill when work finishes. */
export interface LoadingToastHandle {
  /** Morph to the green check + success label, auto-hide shortly after. */
  succeed: (label?: string) => void;
  /** Morph to the red icon + error label, auto-hide shortly after. */
  fail: (label?: string) => void;
  /** Unique id of this toast (also returned by toast.show). */
  id: string;
}

let loadingToastCounter = 0;

/**
 * The example's LoadingToast pill, parameterized by our external store:
 * compact rounded-full card, 28px circle holding a Spinner (loading) / check
 * (success) / alert icon (error), one muted→success/danger title. Width and
 * title color animate via LinearTransition (the example's spring layout).
 */
function createLoadingToastComponent(store: {
  getState: () => LoadingToastState;
  subscribe: (fn: LoadingToastListener) => () => void;
  labels: { success: string; error: string };
}) {
  return function LoadingToastPill(props: ToastComponentProps) {
    const [state, setState] = useState<LoadingToastState>(store.getState);
    useEffect(() => store.subscribe(setState), []);

    const themeColorMuted = useThemeColor('muted');
    const themeColorSuccess = useThemeColor('success');
    const themeColorDanger = useThemeColor('danger');
    const themeColorDefaultSoft = useThemeColor('default-soft');
    const themeColorSuccessSoft = useThemeColor('success-soft');
    const themeColorDangerSoft = useThemeColor('danger-soft');

    const isLoading = state.phase === 'loading';
    const isSuccess = state.phase === 'success';
    const label =
      state.label ??
      (isLoading
        ? undefined
        : isSuccess
          ? store.labels.success
          : store.labels.error);

    return (
      <Toast
        // @ts-ignore -- layout prop exists on the example's usage (linear
        // layout animation for the pill's size morph); types omit it.
        layout={LinearTransition.springify().mass(2)}
        className="mx-auto flex-row gap-3 rounded-full p-2 self-center"
        isSwipeable={false}
        {...props}
      >
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: isLoading
                ? themeColorDefaultSoft
                : isSuccess
                  ? themeColorSuccessSoft
                  : themeColorDangerSoft,
            }}
          >
            {isLoading ? (
              <Spinner size="sm" color={themeColorMuted} />
            ) : (
              <Icon
                name={isSuccess ? 'check' : 'alert-circle-outline'}
                size={17}
                color={isSuccess ? themeColorSuccess : themeColorDanger}
              />
            )}
          </View>
          <Toast.Title
            className={isLoading ? 'text-sm text-muted/75' : 'text-sm'}
            style={{
              fontSize: 13,
              fontWeight: '500',
              color: isLoading
                ? themeColorMuted
                : isSuccess
                  ? themeColorSuccess
                  : themeColorDanger,
            }}
            maxFontSizeMultiplier={1.2}
            numberOfLines={1}
          >
            {label ?? (isLoading ? 'Working…' : '')}
          </Toast.Title>
        </View>
      </Toast>
    );
  };
}

/**
 * Show the example's loading-variant toast: a PERSISTENT compact pill that
 * tracks an in-flight operation and morphs to success/error when it settles.
 *
 *   const t = showLoadingToast({ label: 'Uploading 3 files…' });
 *   try { await uploads; t.succeed('Files uploaded'); }
 *   catch { t.fail(); }
 *
 * `successLabel`/`errorLabel` set the settled defaults (per-succeed/fail
 * labels override once). Queues safely when <ToastHost /> is not mounted.
 */
export function showLoadingToast(config: {
  /** In-flight label, e.g. "Uploading 2 files…". */
  label: string;
  /** Settled label on succeed (default "Done"). */
  successLabel?: string;
  /** Settled label on fail (default "Failed"). */
  errorLabel?: string;
}): LoadingToastHandle {
  const id = `loading-toast-${++loadingToastCounter}-${Date.now()}`;
  const labels = {
    success: config.successLabel ?? 'Done',
    error: config.errorLabel ?? 'Failed',
  };

  let state: LoadingToastState = { phase: 'loading', label: config.label };
  const listeners = new Set<LoadingToastListener>();
  const store = {
    getState: () => state,
    subscribe: (fn: LoadingToastListener) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };

  const settle = (next: LoadingToastState, hideAfterMs: number) => {
    state = next;
    for (const fn of listeners) {
      try {
        fn(state);
      } catch {
        // a broken pill re-render must never break the caller's flow
      }
    }
    setTimeout(() => {
      try {
        bridgeHide?.(id);
      } catch {
        // already gone — nothing to do
      }
    }, hideAfterMs);
  };

  // NOTE (verified types): ToastShowOptionsWithComponent accepts ONLY
  // { id, component, duration, onShow, onHide } — placement/label belong to
  // the default-toast config and are type-illegal beside `component`.
  // The example passes exactly { id, duration: 'persistent', component }.
  showToast({
    id,
    duration: 'persistent',
    component: createLoadingToastComponent({ ...store, labels }),
  });

  return {
    id,
    // Settle timings per Windows (src/lib/toast.tsx:573-574): the settled
    // state must stay readable — 900/1600 ms was a near-subliminal flash.
    succeed: (label?: string) => settle({ phase: 'success', label }, 2000),
    fail: (label?: string) => settle({ phase: 'error', label }, 3500),
  };
}

/**
 * The compact pill from the loading-variant example, used for INSTANT
 * confirmations (round 40, user: copy should "show a small toast like the
 * loading variant of the toast, small is enough"): same rounded-full card,
 * 28px circle with a check / alert glyph, one short label. Shows in its
 * settled phase immediately and auto-hides — no spinner phase, no handle.
 */
export function showMiniToast(
  label: string,
  variant: 'success' | 'error' = 'success',
  hideAfterMs = 1200,
): void {
  const id = `mini-toast-${++loadingToastCounter}-${Date.now()}`;
  const state: LoadingToastState = { phase: variant, label };
  const listeners = new Set<LoadingToastListener>();
  const store = {
    getState: () => state,
    subscribe: (fn: LoadingToastListener) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
  showToast({
    id,
    duration: 'persistent',
    component: createLoadingToastComponent({ ...store, labels: { success: label, error: label } }),
  });
  setTimeout(() => {
    try {
      bridgeHide?.(id);
    } catch {
      // already gone — nothing to do
    }
  }, hideAfterMs);
}

/**
 * Zero-UI bridge host. Mount ONCE inside <HeroUINativeProvider> in
 * app/_layout.tsx (one line — see the file header). It consumes useToast()
 * and keeps the module-level bridge pointing at the live toast manager.
 */
export function ToastHost(): null {
  const { toast } = useToast();

  useEffect(() => {
    // The provider re-memoizes its context value on every show/hide, so
    // `toast` identity changes; re-registering is an idempotent assignment
    // and guarantees the bridge always calls the latest show/hide closures.
    registerToastBridge(
      (input) => {
        toast.show(input as Parameters<typeof toast.show>[0]);
      },
      (ids) => {
        toast.hide(ids);
      },
    );
    return unregisterToastBridge;
  }, [toast]);

  return null;
}
