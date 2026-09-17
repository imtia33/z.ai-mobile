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
 * VERIFIED API (heroui-native@1.0.9 —
 *   node_modules/heroui-native/lib/typescript/src/providers/toast/types.d.ts
 *   node_modules/heroui-native/lib/typescript/src/components/toast/toast.base-types.d.ts
 *   node_modules/heroui-native/lib/module/providers/hero-ui-native/provider.js):
 *   - ToastManager.show(options: string | ToastShowOptions) => string
 *     ToastManager.hide(ids?: string | string[] | 'all') => void
 *   - variant: 'default' | 'accent' | 'success' | 'warning' | 'danger'
 *   - placement: 'top' | 'bottom' (default 'top'); duration default 4000 ms
 *     ('persistent' disables auto-hide); icon: ReactNode; actionLabel +
 *     onActionPress({ show, hide }) render a variant-styled action Button.
 *   - HeroUINativeProvider wraps its children in ToastProvider UNCONDITIONALLY
 *     (provider.js:75) unless config.toast === false | 'disabled' — our
 *     _layout passes no toast config, so toast context covers every screen.
 *
 * STYLING NOTE: this module renders no UI and sets no className/style anywhere
 * — HeroUI's stock toast look (including its border radius) is left untouched,
 * per the standing directive to never override HeroUI rounding.
 */

import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { useToast } from 'heroui-native';
import type {
  ToastPlacement,
  ToastRootAnimation,
  ToastVariant,
} from 'heroui-native';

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
  /** Auto-hide delay in ms, or 'persistent'. Default: 4000. */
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
 * Show a toast from anywhere — components, api layers, stream callbacks.
 * Accepts a plain string or a ToastInputConfig (see heroui toast.md for the
 * full shape). Queues safely when <ToastHost /> is not mounted yet.
 */
export function showToast(input: ToastInput): void {
  if (!bridgeShow) {
    warnUnregistered();
    if (pendingQueue.length >= MAX_QUEUED_TOASTS) pendingQueue.shift();
    pendingQueue.push(input);
    return;
  }
  bridgeShow(input);
}

/** Dismiss every visible toast (e.g. when opening a fresh chat). */
export function hideAllToasts(): void {
  if (!bridgeHide) return;
  bridgeHide('all');
}

/** Longest error description kept before truncation (with ellipsis). */
const ERROR_DESCRIPTION_MAX_LENGTH = 140;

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

  const message = raw.trim();
  if (!message) return undefined;
  if (message.length > ERROR_DESCRIPTION_MAX_LENGTH) {
    return `${message.slice(0, ERROR_DESCRIPTION_MAX_LENGTH - 1)}…`;
  }
  return message;
}

/**
 * Error-reporting helper with sane defaults — the standard way this app
 * surfaces failures ("for errors use the hero ui toasts"):
 *   variant: 'danger' (verified heroui variant string),
 *   label: title ?? 'Something went wrong',
 *   description: error message truncated to 140 chars (omitted when empty).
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
