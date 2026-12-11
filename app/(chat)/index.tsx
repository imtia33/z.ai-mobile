/**
 * Chat screen — the main conversation view.
 * Architecture based on Amplify: ChatHeader + message list + ChatInputBar.
 * Backend: z.ai documented APIs only [R2 completions, R3 chats CRUD].
 *
 * Flow:
 * 1. User types message → ChatInputBar.onSend
 * 2. Create a chat via POST /api/v1/chats/new (if no active chat)
 * 3. Stream via POST /api/v2/chat/completions (SSE)
 * 4. Render tokens incrementally via ChatMessageBubble
 * 5. Persist the turn server-side via POST /api/v1/chats/{id} (updateChat)
 *
 * UI (user directives): composer is absolutely positioned a few px above the
 * bottom edge with reduced horizontal padding; the whole composer rides the
 * keyboard (KeyboardAvoidingView); model is locked once the conversation has
 * messages; messages sit in a HeroUI ScrollShadow; per-mode config (thinking,
 * reasoning, web search / agent scene cascade) lives in the sliders sheet;
 * settings moved out of the header into the user popup → the REAL /settings
 * screen (app/(chat)/settings.tsx); workspace "</>" button only when agent
 * mode AND a chat exists (showWorkspace).
 */
import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  Image,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Alert,
  AppState,
  StyleSheet,
  useColorScheme,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Reanimated, { FadeInDown, Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { theme, resolveScheme, alpha } from '@/constants/tokens';

import { ChatHeader } from '@/components/chat/ChatHeader';
import { ChatInputBar, type ChatInputBarRef } from '@/components/chat/ChatInputBar';
import { ChatMessageBubble } from '@/components/chat/ChatMessageBubble';
import type { AskUserCallRef } from '@/components/chat/blocks/AskUserQuestionCard';
import { CaptchaModal } from '@/components/chat/CaptchaModal';
import { SelectTextSheet } from '@/components/chat/SelectTextSheet';
import { getSelectedPluginRefs } from '@/lib/plugin-store';
import { CaptchaEngineView } from '@/components/chat/CaptchaEngineView';
import {
  isMintPending,
  requestCaptchaToken,
  setModalActive,
  setSilentTokenHandler,
} from '@/lib/captcha-engine';
import { ChatHistoryDrawer, type ChatHistoryDrawerRef } from '@/components/history/ChatHistoryDrawer';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useSession } from '@/lib/session';
import { notifyListScroll } from '@/lib/viewport-signal';
import { createChat, streamChatCompletion, streamChatContinue, streamChatContinueV2, updateChat, fetchChat, fetchChatMessages, fetchModels, fetchChatSubagents, fetchRunningTasks, stopTask, normalizeServerMessage, fetchServerCompletionProtocol, getCachedCompletionProtocol, deleteChat, isMessageOngoingRejection, type LimitKind, type CompletionProtocol, type ContinueV2Callbacks } from '@/lib/chat-api';
import {
  RESUME_MAX_ATTEMPTS,
  RESUME_REASON_MAX_DURATION,
  createSnapshotAccumulator,
  feedSnapshotEvent,
  reconstructBlocks,
  resumeBackoffMs,
  waitResumeBackoff,
  type ResumeCursor,
  type SnapshotAccumulator,
} from '@/lib/chat-resume';
import {
  createBlockAccumulator,
  decorateWithSubagentRecords,
  stripReasoningFromMessage,
  hasPendingAskUserQuestion,
  isToolCallsBlock,
  type AskUserAnswer,
  type AskUserResume,
  type BlockAccumulator,
} from '@/lib/blocks';
import { loadPreferredModel, savePreferredModel } from '@/lib/model-prefs';
// Round 45 (user spec): the universal Render-Reasoning-Contents toggle
// persists across chats and launches (global render-side preference).
import { loadRenderReasoning, saveRenderReasoning } from '@/lib/render-prefs';
// Task 29-c (open-freeze): warms the Shiki highlighter singleton on open —
// the export existed for this purpose but had zero callers (dead until now).
import { preloadHighlighter } from '@/lib/highlight';
import { showErrorToast, showToast, showLoadingToast } from '@/lib/toast';
import { uuidv4 } from '@/lib/uuid';
import { DEFAULT_CONFIG, type ChatConfig } from '@/components/chat/ConfigSheet';
import type { ComposerAttachment } from '@/components/chat/ChatInputBar';
// Task 39-3 (R6 file pipeline): pick → chip → upload → send-with-files.
import {
  uploadChatFile,
  toMessageFile,
  MAX_UPLOAD_BYTES,
  MAX_ATTACHMENTS,
  type PickedAsset,
  type UploadedFile,
} from '@/lib/files';
// File-delivery fallback (user directive, 2026-09-27): when a turn carries
// uploaded files, the outgoing message appends per-file download URLs so the
// receiving agent can fetch the bytes itself when the platform's upload→
// workspace delivery fails (see lib/file-fallback.ts for the evidence).
import { buildFileFallbackNote } from '@/lib/file-fallback';
import type { Message, MessageFile, Model, ContentBlock, ChatCompletionData } from '@/lib/types';
import { buildSceneExtra } from '@/lib/scene-cfg';
// AGENT-MODE "Internal error" fix (2026-09-25): the chat send flow must run
// the workspace-up gate before EVERY agent-scene completions — the web never
// sends general_agent/web_dev completions without it (wire fn `px.includes`
// gate → vy() → POST /api/v1/web-dev/workspaces/up). The up client existed
// (workspace-api.ts) but only the workbench IDE ever called it.
import { upWorkspace, WORKSPACE_SCENES } from '@/components/workbench/workspace-api';
import { showWorkspaceLimitModal } from '@/components/workbench/limit-modal';
// I1b wiring contracts (landed by other agents — consume, do not re-implement):
// · notifyRunFinished — the Task-38 run-finished OS notification (fires ONLY
//   on completed settles; self-gates on AppState focus + permissions).
// · markFirstAnswerSeen — the workspace store's first-answer signal (I19's
//   ready gate reads it; idempotent per chat).
// · StreamLoader — the in-flow dot-grid stream loader (Windows Loader.tsx,
//   WAVE16) mounted as the inverted list's ListHeaderComponent.
import { notifyRunFinished } from '@/lib/notifications';
import { markFirstAnswerSeen } from '@/components/workbench/workspace-store';
import StreamLoader from '@/components/chat/StreamLoader';
// W3-SHIM sweep (Windows 4017baf / wave-12): the older-page footer row's
// shimmer language — read-only import (FX-2 owns the component).
import { TextShimmer } from '@/components/chat/TextShimmer';
// [P-15 / WAVE63-analog] attachment cache-file cleanup goes through the
// same lazy native-caps contract lib/files.ts uses for uploads.
import { getFileSystemNext } from '@/lib/native-caps';

// Task 31 (incremental chat loading) → Round 43 (inverted demand render):
// the full server history lands in `messages`, but the FlatList is INVERTED
// (newest at data index 0 = visual bottom). Three properties of that layout
// replace six rounds of patches (grower, landing latch, burst stick, MCP
// arming, top-edge loader, open-transition racing):
//   1. RN's VirtualizedList ALWAYS force-mounts the initial region
//      [0, initialNumToRender-1] (the "scroll-to-top" optimization, retained
//      permanently — confirmed in @react-native/virtualized-lists source).
//      Inverted, index 0 IS the newest row → initialNumToRender={INITIAL_TAIL}
//      mounts EXACTLY the newest 2-3 rows in the one open commit.
//   2. A freshly mounted inverted list starts at contentOffset 0 = the newest
//      end → the open lands at the absolute chat end by construction (no
//      scrollToEnd, no landing latch). Data swaps [] → windowed tail reset
//      the offset to 0 for free.
//   3. Paging older rows = END-APPENDING them (older rows sit at the data
//      END = visual top). End-appends never move content below the newest
//      anchor, so the reader's position is structurally undisturbed — no
//      prepend-anchor math. onEndReached fires near the visual top AND on
//      content-size changes when the window doesn't fill the viewport (short
//      chats auto-fill), paged PAGE_OLDER rows per hit behind a cooldown.
// Stick-to-bottom while streaming = "stay at offset ≈ 0": natively handled by
// maintainVisibleContentPosition (minIndexForVisible: 1 keeps scrolled-up
// readers anchored as new rows arrive at index 0; autoscrollToTopThreshold
// snaps near-bottom readers to the newest end — Android support is native
// since RN 0.71) + the JS follow-anchor fallback in handleContentSize.
const MESSAGE_WINDOW = 10;
/** Rows the open swap mounts in its single commit (the open latency budget).
 *  The user accepts as few as one message on screen — speed wins. */
const INITIAL_TAIL = 3;
/** Rows appended per onEndReached hit — small pages, never a big burst. */
const PAGE_OLDER = 5;
/** Cooldown between older-page hits (incl. the short-chat auto-fill cadence
 *  and the post-swap mount burst). */
const PAGE_GATE_MS = 350;
/** Follow-stick "at the newest end" tolerance. Inverted lists measure
 *  contentOffset.y FROM the newest end — 0 is the absolute end. */
const STICK_TO_BOTTOM_OFFSET_PX = 120;
/** RC1: only a genuine USER drag/momentum within this window clears the
 *  follow-anchor — reflow drift (Shiki re-layouts, WebView height swaps) and
 *  programmatic settles never do (they don't stamp intent). */
const USER_SCROLL_INTENT_MS = 2500;
/** Reveal-mask tolerance: mounted content within viewport − this counts as
 *  "filling the screen" — nothing left to hide behind the spinner. */
const LAND_BOTTOM_EPS_PX = 80;
/** Native anchor config (hoisted: a stable object identity keeps the prop
 *  from re-diffing on every render). minIndexForVisible: 1 — row 0 (the
 *  newest, growing while streamed) is exempt from pinning; rows ≥1 stay
 *  anchored when new rows arrive at index 0. */
const MCP_CONFIG = {
  minIndexForVisible: 1,
  autoscrollToTopThreshold: STICK_TO_BOTTOM_OFFSET_PX,
};

/**
 * RowMountReporter — module-level (component definitions inside render would
 * remount the whole row every render): transparent wrapper that reports a
 * row's MOUNT to the reveal mask (Round 40 "render all then load"). The
 * effect fires exactly once per mount — FlatList windowing remounts report
 * again, which is a dedup no-op for the mask. Zero render cost (children
 * pass through).
 */
function RowMountReporter({
  id,
  onMounted,
  children,
}: {
  id: string;
  onMounted: (id: string) => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    onMounted(id);
  }, [id, onMounted]);
  return <>{children}</>;
}
// Render-performance round: memo the reporter — renderMessage re-creates the
// element tree per stream flush (renderItem identity churn), and without
// memo every mounted row re-ran this component's render on every flush.
const RowMountReporterMemo = React.memo(RowMountReporter);

/**
 * ChatSpinner — round 4 (user: "remove the skeleton and implement a loader
 * instead, like a spinning loader"): the chat-open / reveal surface is ONE
 * centered rotating ring. Native-driven rotation (transform only, withRepeat)
 * — zero JS-thread frames while the open burst renders behind it, and no
 * fake conversation anatomy hinting at content that isn't loaded yet.
 */
function ChatSpinnerImpl() {
  const colorScheme = useColorScheme();
  const c = theme(resolveScheme(colorScheme));
  const rotation = useSharedValue(0);
  useEffect(() => {
    rotation.value = withRepeat(withTiming(360, { duration: 900, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(rotation);
    };
  }, [rotation]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));
  return (
    <View
      style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}
      pointerEvents="auto"
    >
      <Reanimated.View
        style={spin}
        accessibilityRole="progressbar"
        accessibilityLabel="Loading messages"
      >
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            borderWidth: 3,
            borderColor: alpha.chatAccent[20],
            borderTopColor: c.chatAccent,
          }}
        />
      </Reanimated.View>
    </View>
  );
}
const ChatSpinner = React.memo(ChatSpinnerImpl);

/** Coalesced stream-flush interval (ms) — the render cadence for streamed
 *  markdown. 120ms ≈ 8.3 renders/s: well under perception lag, and 10-50×
 *  fewer re-renders than per-token flushing on a fast stream. */
const STREAM_FLUSH_MS = 120;
/** [WAVE68 / Windows WAVE65 parity] Size-aware flush escalation: the
 *  interval grows from STREAM_FLUSH_MS to STREAM_FLUSH_MAX_MS as the
 *  streamed content grows from SIZE_FLOOR to SIZE_CEIL. At 30-100KB a
 *  per-flush re-parse of the whole message (the native md4c/TextKit path
 *  re-parses per `markdown` prop change) can exceed the 120ms budget — the
 *  queue never drains, JS/UI threads saturate, and the app freezes (the
 *  "open an ongoing streaming chat" regression). Fewer, larger flushes at
 *  size: ~8.3/s while short, ~2.5/s once past 64KB. */
const STREAM_FLUSH_MAX_MS = 400;
const STREAM_FLUSH_SIZE_FLOOR = 8 * 1024;
const STREAM_FLUSH_SIZE_CEIL = 64 * 1024;
/** Quiet-close re-attach loop caps: one listen per interval, growing from
 *  1.5s to the 6s cap, giving up after MAX_ATTACH_RETRIES silent closes in
 *  a row (~1 min of silence) — the partial answer stays, a later chat
 *  re-open re-attaches, and a runaway loop can never pin the transport. */
const ATTACH_RETRY_BASE_MS = 1500;
const ATTACH_RETRY_MAX_MS = 6000;
const MAX_ATTACH_RETRIES = 12;
/**
 * Stream liveness watchdog thresholds (100%-detection invariant).
 * The z.ai SSE stream delivers `conn:heartbeat` keep-alives every ~30 s
 * (R5 Ute=3e4) even while a long tool execution is silent — the web keeps
 * its pause button on exactly those bytes. ANY byte (token/status/heartbeat)
 * proves the transport alive:
 *  - FIRST_BYTE: a request that delivers NOTHING for 2 min (wedged queue,
 *    proxy stall before headers) — abort → the quiet-close machinery
 *    rebuilds via /api/chat/continue.
 *  - IDLE: an established stream with no bytes for 75 s (~2 missed
 *    heartbeats) — half-open socket / proxy stall. Abort → re-attach.
 * Without this a hung transport NEVER settles: isStreaming sticks true, the
 * composer shows pause forever, sends are blocked — "the chat is loading
 * crashing forever, nothing ever loads".
 */
const STREAM_FIRST_BYTE_TIMEOUT_MS = 120_000;
const STREAM_IDLE_TIMEOUT_MS = 75_000;
/** Busy auto-retry (user spec): "after getting one model busy, it will wait
 *  for 10 seconds and resend the message again and again. But if it hits the
 *  1 hour wait error then the retry mechanism should stop." (WAVE 47: the
 *  intended backoff was 10 s — the shipped 7 s was a transcription slip.) */
const BUSY_RETRY_DELAY_MS = 10_000;
/**
 * Maximum consecutive busy auto-retries before the mechanism pauses (user
 * spec): after this many attempts the hook stops resending, rolls the turn
 * back (text → composer) and shows an Alert — hammering a busy endpoint
 * indefinitely risks the account being flagged as a bot, which could revoke
 * chat access entirely. The counter resets on a successful turn completion,
 * stop, chat switch and terminal failure, so 20 = 20 CONSECUTIVE busy
 * failures for one logical attempt, not a session-wide total.
 */
const MAX_BUSY_RETRIES = 20;
/**
 * [WAVE47] NEW-CHAT fresh-start budget (user spec, web-manual parity): the
 * platform tolerates THREE rapid chat-start attempts; the 4th draws the
 * account-level block (a "~1 hour" error that actually clears in ~5 min).
 * The ORIGINAL send is attempt 1; busyRetryAttemptRef counts RETRIES, so
 * retries 1-2 are sends 2-3 (automatic — each on a FRESH chat, the dead id
 * never reused), retry 3 is send 4 — gated on the risky-4th confirm — and
 * retry 4+ never runs (terminal rollback, no Alert: the new-chat episode's
 * cap is the account block, not the bot flag). EXISTING chats keep the
 * MAX_BUSY_RETRIES + Alert path (the chat record exists server-side;
 * same-id resends are safe there).
 */
const NEW_CHAT_BUSY_RETRY_CAP = 3;

/**
 * Classify a send failure for the busy auto-retry.
 *   'busy'     → model-busy class (MODEL_CONCURRENCY_LIMIT — the web's own
 *                "Model is busy" copy —, HTTP 429 rate limit, or a busy/
 *                capacity text without a machine code): transient, retry in
 *                BUSY_RETRY_DELAY_MS, forever.
 *   'terminal' → the 1-hour-wait family (FREE_AGENT_MODE_COOLDOWN,
 *                FEATURE_QUOTA_EXCEEDED, CODING_PLAN_USAGE_LIMIT, or any
 *                "wait an hour" phrasing): STOP the retry mechanism — roll
 *                the turn back and hand the input to the composer.
 *   null       → not a retry-class failure at all (plain error path).
 */
function classifyBusyRetry(kind: LimitKind | null, code: string, message: string): 'busy' | 'terminal' | null {
  const text = `${code ?? ''} ${message ?? ''}`;
  // 1-hour wait → the retry mechanism stops (user spec). Matches before the
  // busy checks: "you will be able to retry in 1 hour" is NOT a 7s-retryable
  // busy even if the word "retry" appears.
  if (/(?:wait|retry|try again|come back)[^.]{0,40}(?:1\s*hour|an\s*hour|one\s*hour)|1\s*hour[^.]{0,20}wait|一小时|个小时/i.test(text)) {
    return 'terminal';
  }
  if (kind === 'quota') return 'terminal'; // FEATURE_QUOTA_EXCEEDED / CODING_PLAN_USAGE_LIMIT / FREE_AGENT_MODE_COOLDOWN — the usage-limit family whose reset is the hourly window
  if (kind === 'concurrency' || kind === 'rate') return 'busy'; // MODEL_CONCURRENCY_LIMIT ("Model is busy"), USER/SYSTEM/LONG_TERM concurrency, HTTP 429
  if (/model[^.]{0,30}busy|busy[^.]{0,20}(?:model|capacity)|at (?:full )?capacity|服务器繁忙|模型繁忙/i.test(text)) return 'busy';
  return null;
}

/**
 * RESEND PRE-FLIGHT (2026-09-26 — "the double send must NEVER happen, even
 * via bug") — the server-truth gate EVERY re-send of a turn must clear
 * before its completions request may ride the wire. One /api/tasks/running
 * read answers one of:
 *   'clear'   — no running task in the chat: the resend is safe (the
 *               busy/captcha rejection proved the turn never started).
 *   'self'    — the RUNNING task is THIS turn (task_id == assistantId,
 *               R5 §16): the "rejection" was a lie / race — the turn
 *               ALREADY started server-side. NEVER re-send the same ids:
 *               re-mount the bubble and LISTEN via /api/chat/continue.
 *               This is exactly the user's "even though chat started and
 *               unable to detect it, it resends again" poison, killed.
 *   'other'   — a DIFFERENT task runs in this chat (previous turn still
 *               going / another device's send): a resend would hit the
 *               per-chat generation lock (or worse, race it). Stand down:
 *               roll the turn back and listen to the ongoing one.
 *   'unknown' — the probe failed (network/timeout): truth unknown.
 *               Callers decide per their own no-start invariant (the busy
 *               path re-schedules — never blind-resends; the captcha path
 *               may proceed — see handleCaptchaSolved). A guest 403 is a
 *               definitive 'clear' (fetchRunningTasks returns []), NOT
 *               unknown — only network/timeout is.
 * (Windows use-chat-stream.ts:896-913, verbatim.)
 */
async function resendPreFlight(chatId: string, assistantId: string): Promise<'clear' | 'self' | 'other' | 'unknown'> {
  try {
    const tasks = await fetchRunningTasks();
    if (tasks === null) return 'unknown';
    let self = false;
    let other = false;
    for (const t of tasks) {
      if (t.chat_id !== chatId) continue;
      if (t.task_id === assistantId) self = true;
      else other = true;
    }
    if (self) return 'self';
    if (other) return 'other';
    return 'clear';
  } catch {
    return 'unknown';
  }
}

/**
 * [WAVE47] THE RISKY 4TH — promise-wrapped RN Alert (Windows surfaces the
 * same contract via its RiskyRetryDialog singleton; RN's native Alert.alert
 * is the mobile equivalent — A2/A3 port plan). Resolves false when the user
 * declines: the episode ends with the message restored to the composer.
 */
function confirmRiskyRetry(): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      'Start a 4th chat?',
      'The platform may block new chats for about an hour after repeated rapid starts. Continue?',
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Continue', onPress: () => resolve(true) },
      ],
      { cancelable: false },
    );
  });
}

// ─── Language lock — REMOVED (2026-09-24, agent-chat bricking root cause) ──
// The 2026-09-23 build prepended a synthetic {role:'system'} directive to
// EVERY completions `messages` array (all modes) to fight the backend's
// Chinese drift. Device evidence: any agent-mode chat that received ONE
// send became unusable server-side — existing AND brand-new chats, so the
// poison rode the completions REQUEST, not the chat record. Raw-bundle
// audit (prod-fe-1.1.96, index-Q4OU3rtW.js send flow): the web only ever
// puts a system message FIRST when a real system prompt/userContext exists
// (`params.system` → gne()-formatted `{role:'system',content}`), and the
// agent pipeline never sees a synthetic directive otherwise. The server
// ACCEPTED our lock (200 + SSE — so the HTTP-400 strip fallback never
// fired) and the agent session was poisoned in place: one lock send =
// chat bricked. The lock also made `messages` carry a client-invented
// role no web send ever carries.
//
// If the Chinese drift needs a wire-level fix again, the SAFE channel is
// `params.system` (the web-native system-prompt slot the server already
// consumes — the web itself turns params.system into the leading system
// message) — NOT a hand-rolled messages[0] entry — and it must be
// device-verified in agent mode BEFORE shipping. Never reintroduce a
// synthetic system message into the `messages` array.

/**
 * WEB-PARITY completions `variables` (raw-bundle mne(), byte ~199311): the
 * web ALWAYS sends these 7 prompt-template variables — the server substitutes
 * {{USER_NAME}}/{{CURRENT_DATETIME}}/… in chat AND agent prompt templates
 * from this map. An empty `variables: {}` is an off-contract body that the
 * default chat runtime happens to tolerate; matching the web exactly removes
 * the asymmetry. Value formats are the web's exact helpers
 * (QB/eH/vne/tH/_C, bundle ~200860-201370).
 */
function buildTemplateVariables(userName?: string | null): Record<string, string> {
  const now = new Date();
  const currentDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentTime = now.toTimeString().split(' ')[0];
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getDay()];
  return {
    ...(userName && userName.trim().length > 0 ? { '{{USER_NAME}}': userName } : {}),
    '{{USER_LOCATION}}': 'Unknown',
    '{{CURRENT_DATETIME}}': `${currentDate} ${currentTime}`,
    '{{CURRENT_DATE}}': currentDate,
    '{{CURRENT_TIME}}': currentTime,
    '{{CURRENT_WEEKDAY}}': weekday,
    '{{CURRENT_TIMEZONE}}': Intl.DateTimeFormat().resolvedOptions().timeZone,
    '{{USER_LANGUAGE}}': 'en-US',
  };
}

// ─── [WAVE14-S3] Regenerate helpers (Windows ChatScreen.tsx:190-290) ───────
// The transport notes handleSend appends to the outgoing user text are
// rebuilt fresh by the re-sent turn — strip them from the reused draft so
// a note can never ride twice.

/** The file-delivery fallback note (lib/file-fallback.ts NOTE_OPEN/CLOSE). */
const FALLBACK_NOTE_RE = /\[attached-files-fallback\][\s\S]*?\[\/attached-files-fallback\]/g;
/** Desktop's self-hosted relay note (the >50 MB agent-bridge carrier).
 *  Mobile never writes one (no bridge/relay exists here), but a record
 *  created on the DESKTOP app can carry it — stripping keeps the reused
 *  draft clean either way. */
const RELAY_NOTE_RE = /<!--\s*file-relay-note\s*-->[\s\S]*?<!--\s*\/file-relay-note\s*-->/g;

/**
 * Strip the appended transport notes (fallback + relay) from a reused user
 * text and tidy the seams they leave behind. What remains is the ORIGINAL
 * draft (the composer trims before onSend — ChatInputBar handleSend — so
 * the trim here is the same normalization).
 */
function stripAppendedFileNotes(content: string): string {
  return content
    .replace(FALLBACK_NOTE_RE, '')
    .replace(RELAY_NOTE_RE, '')
    .replace(/[ \t]+(?=\n)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Rebuild the turn's composer chips from the stored user message
 * (handleRegenerate step d — toMessageFile's inverse). The platform uploads
 * ride `files` (MessageFile = the wire FileItem with the raw server
 * FileResponse under `file`). Uploaded chips come back fully armed
 * (status 'uploaded' + uploadedFile) so handleSend re-rides them on the
 * completions wire and rebuilds a fresh fallback note; anything
 * unreconstructable is skipped — the new turn's note/`files` reflect
 * exactly what was re-attached. (Desktop also re-mounts the note's
 * self-hosted relay entries as 'self-hosted' chips — N/A-MOBILE: no agent
 * bridge/relay, and ComposerAttachment has no 'self-hosted' status.)
 */
function attachmentsFromTurn(userMsg: Message): ComposerAttachment[] {
  const chips: ComposerAttachment[] = [];
  for (const mf of userMsg.files ?? []) {
    if (typeof mf.id !== 'string' || mf.id.length === 0) continue; // no platform upload ref
    const raw = (mf.file ?? {}) as UploadedFile['raw'];
    const meta = raw.meta;
    let name = typeof mf.name === 'string' && mf.name.length > 0 ? mf.name : 'file';
    try {
      name = decodeURIComponent(name); // the wire name is URI-encoded (R6 §4a)
    } catch {
      /* keep the raw name */
    }
    const metaType = meta && typeof meta.content_type === 'string' ? meta.content_type : '';
    const contentType =
      metaType ||
      (mf.type === 'image' ? 'image/*' : mf.type === 'video' ? 'video/*' : 'application/octet-stream');
    const metaSize = meta && typeof meta.size === 'number' ? meta.size : 0;
    const size = typeof mf.size === 'number' ? mf.size : metaSize;
    chips.push({
      id: uuidv4(),
      name,
      kind: mf.type === 'image' ? 'image' : 'file',
      size,
      mimeType: contentType,
      status: 'uploaded',
      // (uri intentionally omitted — the original local cache copy is long
      // gone; the chip renders through the file-chip branch and only
      // uploadedFile rides the send path)
      uploadedFile: {
        id: mf.id,
        filename: name,
        size,
        contentType,
        collectionName: typeof mf.collection_name === 'string' ? mf.collection_name : '',
        raw,
      },
    });
  }
  return chips;
}

/**
 * [P-15 / WAVE63-analog] Reclaim the LOCAL CACHE COPIES backing removed
 * composer chips. Desktop revokes the blob: object URLs at the same drop
 * sites (chat-helpers.ts releaseAttachmentBlobUrls, WAVE63); RN pickers
 * instead copy every pick into the app cache (copyToCacheDirectory) and
 * nothing ever deleted them — unbounded disk growth, up to 50 MB per pick.
 * Only the LOCAL preview file dies: the uploadedFile server state is
 * untouched and the sent bubble renders from the wire's file references
 * (never the chip uri). Rollback-restore chips lose their thumbnail but
 * stay re-sendable (uploads are server-side) — the same tradeoff desktop
 * documents. NEVER call this on the rollback-restore path.
 */
function releaseAttachmentCacheFiles(list: ComposerAttachment[]): void {
  if (list.length === 0) return;
  if (Platform.OS === 'web') return; // web chips carry blob/data URIs — nothing on disk
  const fs = getFileSystemNext();
  if (!fs) return; // module unavailable on this build — degrade silently
  for (const a of list) {
    const uri = a.uri;
    // Only ever delete THIS app's own cache copies — never remote/content
    // URIs (a chip minted from a data: URI or a server URL has no local
    // file to reclaim).
    if (!uri || !uri.startsWith('file://')) continue;
    try {
      const f = new fs.File(uri);
      // expo-file-system next API: `exists` is a property, not a method.
      if (f.exists) f.delete();
    } catch {
      // Best-effort cleanup — a dead/already-deleted file is harmless
      // (desktop: "double-revoke is a no-op per the URL spec").
    }
  }
}

export default function ChatScreen() {
  const router = useRouter();
  // Task 39-3: sessionEpoch bumps on every login/logout/account-switch
  // (lib/session.tsx, 39-2) — the chat screen resets its per-account state
  // when it changes after mount (effect below).
  const { user, token, sessionEpoch } = useSession();
  const colorScheme = useColorScheme();
  const scheme = resolveScheme(colorScheme);
  const c = theme(scheme);

  const [messages, setMessages] = useState<Message[]>([]);
  const [isStreaming, setIsStreamingState] = useState(false);
  // Workspace gate (user report: "load the workspace after there is at least a
  // character of response from the AI"): the "</>" workspace button may only
  // appear once the AI has streamed its first byte for THIS chat. WAVE49
  // shape-blind semantics (A3 F4): ANY first stream-life shape flips it live
  // (thinking delta, tool-first block event, status/source/subagent record —
  // not only phase:'answer' bytes); the existing-chat open seed is
  // UNCONDITIONAL (the Windows peaking fix — a successful fetch proves the
  // record exists). The flip also marks the workspace store's first-answer
  // signal (I19) at BOTH sites. Reset to false on new chat / identity change.
  const [chatHasAnswered, setChatHasAnswered] = useState(false);
  const chatHasAnsweredRef = useRef(false);
  /**
   * Synchronous truth for the streaming flag (100%-detection invariant):
   * the send guard, the running-task poller and the watchdog read
   * `isStreamingRef` — a state-only read can be a render behind and async
   * callbacks can see stale closures. Single writer: this setter updates
   * the ref AND the state; every setIsStreaming call site routes here.
   */
  const isStreamingRef = useRef(false);
  const setIsStreaming = useCallback((v: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof v === 'function' ? v(isStreamingRef.current) : v;
    isStreamingRef.current = next;
    setIsStreamingState(next);
  }, []);
  // Task 31: windowed rendering + chat-switch loading surface. Round 43-b
  // (user spec — the double gate): TWO data variables with a hard transfer
  // boundary between them:
  //   • STORE — `messages` / `messagesRef`: the full fetched conversation
  //     (persistence, stream writes, request history — full fidelity, never
  //     touched by rendering).
  //   • PROVIDER — `visibleMessages`: the ONLY array the FlatList ever
  //     receives, derived as the LAST `windowCount` rows of the store
  //     (reversed for the inverted list). `windowCount` is a TRANSFER
  //     BUDGET: it starts at INITIAL_TAIL on open and grows ONLY through
  //     explicit transfers (handleEndReached +PAGE_OLDER) or the store
  //     writer's bounded rules — so data.length = min(n, windowCount) is a
  //     STRUCTURAL cap. Even if the FlatList (or anything else) "bugs out
  //     and wants to render all of them", the rows simply are not in the
  //     provider — the tail-anchored slice math cannot express a full
  //     history without windowCount itself being ≥ n, which only the
  //     deliberate read-to-top latch (pagedToTop) sets.
  // The budget is moved by the single writer applyMessages IN THE SAME
  // COMMIT as every store write (it can never lag the store — the race
  // that produced the old "[chat] window backstop" warn).
  // Round 44 (user spec — "Render Reasoning Contents"): the provider is
  // also where the RENDER-REASONING GATE lives: while the universal toggle
  // (config.renderReasoning) is OFF, every provider row is stripped of its
  // reasoning content (lib/blocks.ts stripReasoningFromMessage) BEFORE any
  // component sees it — the renderer never receives the data at all. The
  // store above stays full-fidelity.
  const [windowCount, setWindowCount] = useState(0);
  const [chatLoading, setChatLoading] = useState(false);
  // Round 40 (user: "messages appear one after another like streaming —
  // render all then load"): a freshly swapped history mounts its rows in
  // VirtualizedList BATCHES (initialNumToRender=INITIAL_TAIL, then
  // maxToRenderPerBatch every 50ms) — the pop-ins above the newest message
  // read as live activity. The swapped list mounts BEHIND the loading
  // skeleton instead: the skeleton lifts only when every row of the swap's
  // visible window has
  // mounted (short chats), or the mounted content provably fills the
  // viewport (long chats — later batch rows land above the viewport, out of
  // sight), or a safety timeout fires. Task 31's virtualization knobs stay
  // untouched — only WHEN the reveal happens changes.
  const [listRevealing, setListRevealing] = useState(false);
  const listRevealingRef = useRef(false);
  useEffect(() => {
    listRevealingRef.current = listRevealing;
  }, [listRevealing]);
  const revealExpectedRef = useRef(0);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRowIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => () => {
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
  }, []);
  /** Arm the mask for an upcoming list mount (expectedRows = visible-window
   *  size; 0 clears the mask — empty list / new chat / open start). */
  const armListReveal = useCallback((expectedRows: number) => {
    mountedRowIdsRef.current = new Set();
    if (revealTimerRef.current) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (expectedRows <= 0) {
      revealExpectedRef.current = 0;
      setListRevealing(false);
      return;
    }
    revealExpectedRef.current = expectedRows;
    setListRevealing(true);
    // Safety: never wedge the chat behind the skeleton (a row already held
    // by the FlatList never re-fires its mount effect, degenerate rows, …).
    revealTimerRef.current = setTimeout(() => {
      revealTimerRef.current = null;
      revealExpectedRef.current = 0;
      setListRevealing(false);
    }, 3000);
  }, []);
  /** Per-row mount report (RowMountReporter) — completes the mask when the
   *  whole visible window has mounted. */
  const handleRowMounted = useCallback((id: string) => {
    const expected = revealExpectedRef.current;
    if (expected <= 0) return; // not revealing
    const set = mountedRowIdsRef.current;
    set.add(id);
    if (set.size >= expected) {
      revealExpectedRef.current = 0;
      if (revealTimerRef.current) {
        clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      setListRevealing(false);
    }
  }, []);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [selectedModel, setSelectedModel] = useState('glm-5.3');
  const [selectedModelName, setSelectedModelName] = useState('GLM-5.3');
  const [chatTitle, setChatTitle] = useState('New Chat');
  // AGENT-MODE DEFAULT (Windows c8269db parity — P-02 §c8269db / P-17 / P-18):
  // desktop seeds agentMode:true at every fresh-chat boundary (app-store.ts:52
  // store seed; ChatScreen.tsx:465 initial state seeded from the store;
  // handleNewChat :2564-2567 and the sessionEpoch reset :2599-2602 both
  // re-force it). A fresh install / new chat / re-sign-in therefore starts
  // in AGENT mode — agent sends ride the workspace-up gate + scene flags.
  // Mobile previously seeded false (chat mode) and kept the last-used mode
  // across New chat, so it diverged at every fresh-chat boundary.
  const [isAgentMode, setIsAgentMode] = useState(true);
  const [config, setConfig] = useState<ChatConfig>(DEFAULT_CONFIG);
  // Task 39-3: composer attachments (the screen OWNS them — the composer
  // renders the chips; the rollback path puts them back on failed sends).
  // attachmentsRef mirrors state for the callbacks that must not re-create
  // on every chip change (handleOpenChat capture/restore).
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const attachmentsRef = useRef<ComposerAttachment[]>([]);
  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  const abortControllerRef = useRef<AbortController | null>(null);
  // ── Quiet-close re-attach (web parity for long-running tool turns) ────
  // The z.ai server STOPS streaming (and eventually closes the SSE response)
  // while a long tool execution runs — the turn is NOT over. The web keeps
  // the pause button because it knows the stream is alive-but-silent; the
  // parity fix keeps isStreaming true and re-attaches via /api/chat/continue
  // (replays buffered events + continues). These refs own that loop.
  const quietCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attachRetryCountRef = useRef(0);
  const clearQuietCloseTimer = useCallback(() => {
    if (quietCloseTimerRef.current) {
      clearTimeout(quietCloseTimerRef.current);
      quietCloseTimerRef.current = null;
    }
  }, []);
  useEffect(() => () => clearQuietCloseTimer(), [clearQuietCloseTimer]);
  // ── Busy auto-retry (user spec) ──────────────────────────────────────────
  // A model-busy rejection resends the SAME turn 10 s later, again and again,
  // until the model frees up or a 1-hour-wait failure stops the mechanism.
  // The pending retry holds the turn "ongoing" (isStreaming stays true, the
  // user bubble stays mounted) so the 100%-detection invariant holds: sends
  // into a retrying chat are guard-blocked, and the stop button cancels.
  const busyRetryRef = useRef<{ timer: ReturnType<typeof setTimeout>; chatId: string; assistantId: string } | null>(null);
  const busyRetryAttemptRef = useRef(0);
  // [WAVE70-PORT] selected_model_id echo latch — the field rides EVERY
  // chat:completion event; this remembers the last (row, model) pair
  // actually applied so repeated echoes stay render-free.
  const serverModelEchoRef = useRef<{ id: string; model: string } | null>(null);
  // [WAVE71] the SelectTextSheet target (long-press a bubble). The handler
  // is STABLE (row memo comparator ignores it — like onAskSubmit).
  const [selectTextTarget, setSelectTextTarget] = useState<Message | null>(null);
  const handleRequestTextSelection = useCallback((m: Message) => {
    setSelectTextTarget(m);
  }, []);
  // TDZ-safe indirection: scheduleBusyRetry's 'unknown' pre-flight branch
  // re-schedules ITSELF (the probe-unavailable retry) — a direct self-
  // reference trips the React Compiler rule, so the re-schedule goes through
  // this ref (published below the definition, like parkTurnForCaptchaRef /
  // runStreamRef — the file's established pattern for the same cycle).
  const scheduleBusyRetryRef = useRef<((spec: TurnSpec, serverMessage: string) => void) | null>(null);
  // TDZ-safe indirection: scheduleBusyRetry is declared BEFORE parkTurn-
  // ForCaptcha / runStream in the component body (same problem the captcha
  // machinery solves with retryParkedTurnRef) — both are published below
  // their definitions. Null only during the first render pass; a busy
  // failure can never fire that early.
  const parkTurnForCaptchaRef = useRef<((spec: TurnSpec) => void) | null>(null);
  const runStreamRef = useRef<((
    spec: TurnSpec,
    controller: AbortController,
    captchaVerifyParam?: string | Record<string, unknown>,
  ) => Promise<void>) | null>(null);
  /** Cancel a pending busy retry AND reset its attempt counter (stop, chat
   *  switch, identity change, terminal failure, unmount). */
  const clearBusyRetry = useCallback(() => {
    if (busyRetryRef.current) {
      clearTimeout(busyRetryRef.current.timer);
      busyRetryRef.current = null;
    }
    busyRetryAttemptRef.current = 0;
  }, []);
  useEffect(() => () => clearBusyRetry(), [clearBusyRetry]);
  /** A genuinely-live send/attach transport (or a pending quiet-close
   *  re-attach). An ABORTED leftover controller is NOT live (the terminal
   *  limit path and handleStop abort without nulling the ref — the next
   *  send/attach overwrites it). Used by the in-flight hard lock so a
   *  second concurrent send can never be installed "via bug".
   *  (Windows use-chat-stream.ts:915-923.) */
  const hasLiveSendTransport = useCallback((): boolean => {
    const c = abortControllerRef.current;
    return (c !== null && !c.signal.aborted) || quietCloseTimerRef.current !== null;
  }, []);
  const listRef = useRef<FlatList>(null);
  // Task 30-a (thought-expand scroll jump): the old onContentSizeChange
  // called scrollToEnd UNCONDITIONALLY, so expanding a collapsible block
  // anywhere in history (thought panel, tool run) teleported the reader to
  // the latest message. Stick-to-bottom stays conditional — the list only
  // follows growth while the reader wants to follow.
  //
  // Round 43 (inverted): the whole landing/burst latch machinery is GONE.
  // In the inverted list contentOffset.y is measured FROM the newest end —
  // 0 is the absolute bottom — and a fresh mount starts at 0, so "land at
  // the newest end" is the list's default state, not a scroll we must win.
  // The streaming row is data[0] at the content anchor: its growth extends
  // content ABOVE the offset-0 viewport, so an at-bottom reader follows the
  // stream without ANY scroll call. What remains below is the follow-anchor
  // flag (re-arm on observed-bottom, clear only on genuine user intent) and
  // the JS fallback re-stick — belt-and-suspenders on top of the NATIVE
  // anchor (maintainVisibleContentPosition + autoscrollToTopThreshold).
  // FOLLOW-ANCHOR stick-to-bottom (web ChatGPT semantics — user report:
  // "stick to bottom while streaming is not present"). Sticky follow flag
  // that ONLY a genuine user upward scroll can clear — never reflow drift
  // (Shiki reflows, rich-block WebView placeholder→height swaps). Armed by
  // any scroll event observing offset ≤ threshold; cleared only when offset
  // grows past the threshold within the fresh user-intent window (real drags
  // stamp lastUserScrollAtRef, programmatic settles never do); consumed by
  // handleContentSize which re-sticks on every content-size change while set.
  const followBottomRef = useRef(true);
  // Follow-stick throttle timestamp (32ms — one scrollToOffset per frame max).
  const lastFollowStickAtRef = useRef(0);
  const listViewportHRef = useRef(0);
  // [ROUND 13 — fade-away header] Safe-area insets + the visual-top content
  // clearance the inverted list carries so the oldest message can scroll
  // clear of the floating header (status-bar inset + the 56px control row +
  // 16px rhythm). Fed to handleContentSize via its deps (insets settle once
  // after mount; the callback identity change is harmless for the FlatList
  // prop).
  const insets = useSafeAreaInsets();
  const headerClearance = insets.top + 56 + 16;
  // Task 31 older-page loading state (refs so the handlers stay stable).
  const loadingOlderRef = useRef(false);
  const topLoadReadyAtRef = useRef(0);
  const olderLoadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (olderLoadTimerRef.current) clearTimeout(olderLoadTimerRef.current);
  }, []);
  // RC1: intent stamp — see USER_SCROLL_INTENT_MS. pagedToTop is STATE (not a
  // ref) because the visibleMessages invariant reads it during render (the
  // hooks lint rule forbids ref reads there); pagedToTopRef mirrors it for
  // applyMessages' synchronous auto-window rule (single-writer contract).
  const lastUserScrollAtRef = useRef(0);
  const [pagedToTop, setPagedToTop] = useState(false);
  const pagedToTopRef = useRef(false);
  const setPagedToTopSync = useCallback((v: boolean) => {
    pagedToTopRef.current = v;
    setPagedToTop(v);
  }, []);
  const handleListScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Viewport-gate signal for rich-content WebView spawn (lib/viewport-signal):
    // gated blocks self-measure on these ticks and spawn only when scrolled
    // near the viewport — opening an old chat must not WebView its off-screen
    // rows (user directive). O(subscribers), no state, never throws.
    notifyListScroll();
    // Inverted: contentOffset.y is measured FROM the newest end — 0 is the
    // absolute bottom. FOLLOW-ANCHOR update: observing the bottom arms the
    // follower; only a GENUINE recent user drag beyond the threshold clears
    // it. Reflow drift (no fresh intent stamp) leaves it untouched — the next
    // content-size change re-sticks the reader.
    const offset = e.nativeEvent.contentOffset.y;
    if (offset <= STICK_TO_BOTTOM_OFFSET_PX) {
      followBottomRef.current = true;
    } else if (
      Date.now() - lastUserScrollAtRef.current < USER_SCROLL_INTENT_MS
    ) {
      followBottomRef.current = false;
    }
    // Older-history paging lives in handleEndReached (onEndReached) — not
    // here: synthetic y≈0 events and iOS bounce can't fabricate it, and the
    // handler stays windowCount-independent (stable identity, no per-page
    // churn of the FlatList's scroll handler prop).
  }, []);
  const handleContentSize = useCallback((_contentW: number, contentH: number) => {
    // Round 40: the reveal mask also lifts when the mounted content provably
    // fills the viewport — later batch rows land beyond the (newest-anchored)
    // viewport, invisible, so the mask has nothing left to hide.
    if (
      listRevealingRef.current &&
      contentH > 0 &&
      // [ROUND 13] Subtract the header-clearance padding (visual-top pad
      // on the inverted list) — without this the padding pollution lifts
      // the reveal mask while actual rows are still short of the viewport.
      contentH - headerClearance >=
        listViewportHRef.current - LAND_BOTTOM_EPS_PX
    ) {
      revealExpectedRef.current = 0;
      if (revealTimerRef.current) {
        clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      setListRevealing(false);
    }
    // Follow-anchor stick (inverted): while the reader wants the newest end,
    // every content-size change re-asserts offset 0. This is the JS fallback
    // for the native maintainVisibleContentPosition autoscroll — it covers
    // height growth of the streaming row (data[0]) while the reader sits
    // within the threshold but not exactly at 0, and any platform quirk in
    // the native anchor. 32ms throttle keeps fast stream flushes from
    // stacking scrollToOffset calls on the same frame.
    if (followBottomRef.current) {
      const now = Date.now();
      if (now - lastFollowStickAtRef.current >= 32) {
        lastFollowStickAtRef.current = now;
        listRef.current?.scrollToOffset({ offset: 0, animated: false });
      }
    }
  }, [headerClearance]);
  // RC1: a real finger drag stamps user intent — the follower stands down
  // for a genuine upward scroll (see handleListScroll). Programmatic
  // scrollToOffset never fires onScrollBeginDrag.
  const handleScrollBeginDrag = useCallback(() => {
    lastUserScrollAtRef.current = Date.now();
  }, []);
  const historyDrawerRef = useRef<ChatHistoryDrawerRef>(null);
  /** Stale-open sequence guard (Task 31): only the LATEST handleOpenChat
   *  call may commit chat state — rapid chat switching cannot interleave. */
  const openSeqRef = useRef(0);
  // Auto-attach (R2 §7): message ids whose continue-stream already failed
  // this session (dead/404 turn) — never re-attached, no repeated calls.
  const attachTriedRef = useRef<Set<string>>(new Set());
  /** Message id of the attach stream currently listened to — lets
   *  detachStream re-arm it (attachTriedRef.delete) on a mid-stream switch so
   *  returning to the chat re-attaches to the still-running server turn. */
  const activeAttachIdRef = useRef<string | null>(null);
  /** Composer send guard while a chat is loading (messages are cleared — a
   *  turn sent into the cleared buffer would race the incoming history). */
  const chatLoadingRef = useRef(false);
  useEffect(() => {
    chatLoadingRef.current = chatLoading;
  }, [chatLoading]);

  // ── 100%-detection state (user: "if a message is ongoing, we need to be
  // 100% be able to detect it ... if someone tries to send a message in that
  // chat during that time, that chat is loading crashing forever") ─────────
  /** Turn ids the user EXPLICITLY stopped. The auto-attach and the
   *  running-task poller never resurrect them, and the send guard does not
   *  treat them as ongoing even while the server record still says
   *  done:false (the stop request may take a moment to land server-side). */
  const stoppedTurnIdsRef = useRef<Set<string>>(new Set());
  /** [W87 mobile] The v2 resume cursor for the CURRENT attach — the
   *  server-owned {run_id, seq, offset} seeded from chat:resume
   *  snapshot_end metadata, advanced by numbered events, and carried
   *  across every retry in the v2 loop (null = fresh start / wiped after
   *  a failed snapshot apply). NEVER fabricated client-side. */
  const resumeV2CursorRef = useRef<ResumeCursor | null>(null);
  /** The send's own assistant id (own-turn mode) — handleStop's fallback
   *  target when no attach stream is active. */
  const activeTurnAssistantIdRef = useRef<string | null>(null);
  /** The controller the WATCHDOG aborted (vs a user stop / switch abort) —
   *  lets onDone's `signal.aborted` guard distinguish a liveness recovery
   *  (must proceed to the re-attach path) from a user stop (must not). */
  const watchdogAbortForRef = useRef<AbortController | null>(null);
  // ── Stream liveness watchdog ──────────────────────────────────────────
  // Arms against the two zombie-transport classes (see the constants above).
  // The transport feeds `onActivity` on EVERY byte (incl. conn:heartbeat);
  // silence past the threshold aborts the controller, which settles through
  // the EXISTING quiet-close machinery: onDone({completed:false}) → bounded
  // /api/chat/continue re-attach loop. A dead stream can never wedge the
  // chat state again.
  const streamWatchdogRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    sawBytes: boolean;
    lastReset: number;
    controller: AbortController | null;
  }>({ timer: null, sawBytes: false, lastReset: 0, controller: null });
  const watchdogRescheduleRef = useRef<((delay: number) => void) | null>(null);
  const disarmStreamWatchdog = useCallback(() => {
    const w = streamWatchdogRef.current;
    if (w.timer) clearTimeout(w.timer);
    w.timer = null;
    w.sawBytes = false;
    w.lastReset = 0;
    w.controller = null;
    watchdogRescheduleRef.current = null;
  }, []);
  const armStreamWatchdog = useCallback((controller: AbortController) => {
    disarmStreamWatchdog();
    const w = streamWatchdogRef.current;
    w.controller = controller;
    w.sawBytes = false;
    w.lastReset = 0;
    const reschedule = (delay: number) => {
      const cur = streamWatchdogRef.current;
      if (cur.timer) clearTimeout(cur.timer);
      cur.timer = setTimeout(() => {
        const w2 = streamWatchdogRef.current;
        w2.timer = null;
        // Stand down if the stream settled, a newer stream took over, or
        // the controller was aborted by stop/switch before we fired.
        if (w2.controller !== controller || controller.signal.aborted) return;
        console.warn(
          `[chat] stream watchdog fired — ${w2.sawBytes ? 'idle' : 'no first byte'} for ${delay}ms, aborting for liveness recovery`,
        );
        watchdogAbortForRef.current = controller;
        disarmStreamWatchdog();
        controller.abort(); // settles → onDone({completed:false}) → re-attach loop
      }, delay);
    };
    watchdogRescheduleRef.current = reschedule;
    reschedule(STREAM_FIRST_BYTE_TIMEOUT_MS);
  }, [disarmStreamWatchdog]);
  /** onActivity sink — every transport byte lands here. Throttled to one
   *  timer reset per 5s (streams can burst hundreds of chunks/s). */
  const resetStreamWatchdog = useCallback(() => {
    const w = streamWatchdogRef.current;
    if (!w.controller || w.controller.signal.aborted) return;
    const now = Date.now();
    if (!w.sawBytes) {
      w.sawBytes = true;
      w.lastReset = now;
      watchdogRescheduleRef.current?.(STREAM_IDLE_TIMEOUT_MS);
      return;
    }
    if (now - w.lastReset < 5000) return;
    w.lastReset = now;
    watchdogRescheduleRef.current?.(STREAM_IDLE_TIMEOUT_MS);
  }, []);
  /** Composer imperative handle — limit-rollback restores the unsent text. */
  const inputBarRef = useRef<ChatInputBarRef>(null);
  /** /api/models catalog cache — resolves a chat's model NAME from its id
   * when opening history (server records carry no modelName). */
  const modelCatalogRef = useRef<Model[] | null>(null);
  // ── V2 COMPLETION PROTOCOL (2026-09-27 research, worklog R1-R10) ─────────
  // The z.ai server rolled out a global `completion_version` flag
  // (GET /api/config → "2" live). For "2" (v2) chats the SERVER owns message
  // persistence: the web NEVER full-replaces content via POST /chats/{id}
  // (its `vr` gate: completion_version !== "2"; no switch-away persist at
  // all) and TRIMS the completions `messages` array to [system?, current
  // user] — the server rebuilds context from its own rows. The app's v1-era
  // writes (persistTurn/persistBeforeClear full-replaces + full-history
  // sends) were off-contract for v2 chats: 401s (the "permission family"),
  // clobbered server rows (done:false leaf → the web's re-attach loop shows
  // "streaming" forever), and turns vanishing on re-entry (history + context
  // loss). This ref tracks the ACTIVE chat's protocol: per-chat record field
  // ?? global config ?? '2'.
  const completionVersionRef = useRef<CompletionProtocol>(getCachedCompletionProtocol());
  useEffect(() => {
    void fetchServerCompletionProtocol().then(v => {
      if (completionVersionRef.current !== v) completionVersionRef.current = v;
    });
  }, []);
  const ensureModelCatalog = useCallback(async () => {
    if (modelCatalogRef.current) return;
    try {
      const res = await fetchModels();
      modelCatalogRef.current = res.data ?? [];
    } catch {
      // catalog is display-only here — id fallback is fine
    }
  }, []);
  useEffect(() => { void ensureModelCatalog(); }, [ensureModelCatalog]);

  // Per-mode model preference (lib/model-prefs) — mirrored as refs so the
  // handleModelSelect callback can record a pick without re-creating on
  // every message/mode change.
  const chatStartedRef = useRef(false);
  // Seed true to agree with the isAgentMode state seed above (mount-time
  // state/ref agreement — the desktop V10 fix pattern; a ref left at false
  // while the state is true would mis-file the very first send's mode).
  const isAgentModeRef = useRef(true);
  useEffect(() => {
    chatStartedRef.current = messages.length > 0 || !!chatId;
  }, [messages, chatId]);
  useEffect(() => {
    isAgentModeRef.current = isAgentMode;
  }, [isAgentMode]);

  /** Apply the stored per-mode preference (new chats only — an opened
   * chat's own model always wins over it). setState runs in the promise
   * continuation (react-hooks/set-state-in-effect — never synchronously in
   * the mount effect body). NOTE: no direct modelRef.current write here —
   * the existing selectedModel→modelRef sync effect owns that (a direct
   * write in a hook-arg callback trips react-hooks/immutability).
   *
   * RACE GUARD (A7 F1, Windows ModelPicker.tsx:270-285): the storage read is
   * async — a preference resolving AFTER a history chat opened must not
   * clobber that chat's model (wrong id shown AND used if the user sends
   * fast). Re-check lock state AT RESOLVE TIME: once chatStartedRef says a
   * chat owns the screen, the chat's own model always wins; an identical id
   * is a no-op restore (skips the redundant setState pair). */
  const applyModelPreference = useCallback((mode: 'chat' | 'agent') => {
    void loadPreferredModel(mode).then((pref) => {
      if (!pref || !pref.id) return;
      if (chatStartedRef.current) return; // the chat's own model always wins
      if (modelRef.current === pref.id) return; // no-op restore
      setSelectedModel(pref.id);
      setSelectedModelName(pref.name);
    });
  }, []);
  // Trigger point 1 of 3 (desktop ChatScreen.tsx:778-781): mount — keyed off
  // the REF (the seeded mode), never a hard-coded 'chat'.
  useEffect(() => { applyModelPreference(isAgentModeRef.current ? 'agent' : 'chat'); }, [applyModelPreference]);

  /** PROVIDER (Round 43-b, the double gate): the LAST `windowCount` rows of
   *  the STORE (`messages`, oldest→newest), reversed for the inverted list.
   *  This memo is the ONLY array the FlatList ever receives as `data`.
   *  Tail-anchored by construction: data.length = min(n, windowCount) — the
   *  provider CANNOT express "the whole history" unless windowCount ≥ n,
   *  which only the deliberate read-to-top latch (pagedToTop) or an
   *  explicit transfer reaching the top can produce. No head-index
   *  arithmetic exists to go stale, and a shrink below the budget simply
   *  yields the whole remaining conversation (never blank rows — the old
   *  RC3 clamp class is structurally gone).
   *
   *  RENDER-REASONING GATE (2026-09-23, user spec "Render Reasoning
   *  Contents"): while the toggle is OFF every provider row passes through
   *  stripReasoningFromMessage (lib/blocks.ts) — a DATA-level strip, so the
   *  reasoning text is never sent to the renderer at all (no ThinkingPanel,
   *  no chain reasoning steps, no legacy <details> reasoning tokens), which
   *  is the whole perf point: huge reasoning strings cost zero mount time.
   *  The STORE keeps full fidelity (persistence / request history / re-attach
   *  all read messagesRef, never this array). The strip is WeakMap-cached
   *  per source message object and identity-preserving for reasoning-free
   *  messages, so the bubble's `a.message === b.message` memo comparator and
   *  the streaming flush re-render contract are unaffected; toggling simply
   *  swaps the provider to the stripped (or original) row identities once. */
  const renderReasoning = config.renderReasoning;
  const visibleMessages = useMemo(() => {
    const n = messages.length;
    let count = Math.min(windowCount, n);
    // Last-resort clamp (canary state — unreachable by the writer): an
    // unlatched full provider beyond the cap still never mounts more than
    // the MESSAGE_WINDOW tail. The warn-once canary lives in the effect
    // below (React purity: no console side effects during render).
    if (count >= n && n > MESSAGE_WINDOW && !pagedToTop) {
      count = MESSAGE_WINDOW;
    }
    // slice() copies before reverse() — `messages` is never mutated.
    const tail = messages.slice(n - count).reverse();
    return renderReasoning ? tail : tail.map(stripReasoningFromMessage);
  }, [messages, windowCount, pagedToTop, renderReasoning]);

  // Round 43-b canary: the double-gate contract is — the provider holds the
  // full conversation ONLY via the deliberate read-to-top latch (pagedToTop)
  // or while a small chat is still under the MESSAGE_WINDOW cap (full mode,
  // budgeted by the store writer). An UNLATCHED full provider beyond the
  // cap means a populate path bypassed open/restore/transfer — warn ONCE
  // per session (Round 42: repeated warns during live streaming were spam;
  // the flag is a ref, written in an effect — never during render).
  const backstopWarnedRef = useRef(false);
  const backstopActive = windowCount >= messages.length && messages.length > MESSAGE_WINDOW && !pagedToTop;
  useEffect(() => {
    if (backstopActive && !backstopWarnedRef.current) {
      backstopWarnedRef.current = true;
      console.warn(
        '[chat] window backstop: the provider holds the full history without the read-to-top latch (windowCount >= n) — clamped to the MESSAGE_WINDOW tail. windowCount is moved only by applyMessages/transfer; this firing means a populate path bypassed open/restore/pages and needs a fix.',
      );
    }
  }, [backstopActive]);

  // ── Captcha challenge state (R1 §14 / R2 §6.3) ────────────────────────
  // When the stream demands FRONTEND_CAPTCHA_REQUIRED the turn is parked
  // SILENTLY (toast only) while the hidden engine auto-solves; the solve
  // token retries the SAME turn. UI surfaces only for a REAL interactive
  // challenge (engine fullscreen) or after a 25s stall (recovery modal).
  const [captchaVisible, setCaptchaVisible] = useState(false);
  /** Silent-solve UX (Task 16): when a REAL interactive challenge renders
   * inside the hidden engine page, the engine WebView flips to a fullscreen
   * interactive overlay (in-place solve — same page/session that will
   * consume the token). False = the engine stays invisible. */
  const [captchaFullscreen, setCaptchaFullscreen] = useState(false);
  const captchaTurnRef = useRef<TurnSpec | null>(null);
  const captchaAttemptsRef = useRef(0);
  /** 25s recovery fallback: if a parked turn is STILL unresolved when this
   * fires (engine wedged / no silent token), the classic recovery modal
   * reopens — exactly the pre-silent-UX behavior. */
  const captchaFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCaptchaFallback = useCallback(() => {
    if (captchaFallbackTimerRef.current) {
      clearTimeout(captchaFallbackTimerRef.current);
      captchaFallbackTimerRef.current = null;
    }
  }, []);
  // Unmount hygiene: never leave the fallback timer running past the screen.
  useEffect(() => () => clearCaptchaFallback(), [clearCaptchaFallback]);

  /** Task 20 FIX 1c: latest handleCaptchaSolved, assigned by effect below.
   * parkTurnForCaptcha (declared earlier in this component) drives background
   * mint recovery THROUGH this ref — a direct useCallback dependency would
   * create an unresolvable cycle (park → solved → runStream → park). */
  const retryParkedTurnRef = useRef<((token: string | Record<string, unknown>) => void) | null>(null);

  // Latest-value refs so post-stream persistence always sees the final state
  // regardless of closure staleness (review 3-f: double data-loss fix).
  const messagesRef = useRef<Message[]>([]);
  // Live content-blocks pipeline (task 28 — lib/blocks.ts port of the web's
  // `jr` SSE reducer). Created lazily on the first tool/blocks event of a
  // turn; once engaged, answer/thinking deltas flow INTO the accumulator
  // (blocks) instead of the legacy content/thinkingContent strings.
  const blockAccumulatorRef = useRef<BlockAccumulator | null>(null);
  const blocksModeRef = useRef(false);
  const chatIdRef = useRef<string | null>(null);
  const titleRef = useRef('New Chat');
  const modelRef = useRef(selectedModel);
  const configRef = useRef(config);
  useEffect(() => {
    modelRef.current = selectedModel;
  }, [selectedModel]);
  useEffect(() => {
    configRef.current = config;
  }, [config]);

  // F8 (modalActive leak): if this screen unmounts while the challenge modal
  // is open, the engine's modalActive flag would stay true forever — every
  // later send would resolve token-less (engine stands down while the modal
  // "owns" minting). Clear it on unmount.
  useEffect(() => () => setModalActive(false), []);

  // Single writer for the STORE — keeps messagesRef in sync synchronously.
  // Round 43-b (the transfer budget): this writer ALSO moves windowCount,
  // queued in the SAME state commit as the store write — the budget can
  // never lag the store (that lag was the original "[chat] window
  // backstop" race). Rules, in priority order:
  //   1. PAGED-TO-TOP: the reader deliberately transferred the whole
  //      conversation in — the full view stays full and grows with it.
  //   2. FULL MODE, SMALL (fresh chats and any provider that held the whole
  //      ≤ MESSAGE_WINDOW conversation): stay full while small; the FIRST
  //      write that grows the conversation past the cap converts to the
  //      sliding window (budget = MESSAGE_WINDOW) in the same commit —
  //      fresh chats streaming past 10 rows can never hand the FlatList an
  //      unbounded array (was the Round 42 effect, one render late).
  //   3. WINDOWED, READER FOLLOWING (at/near the newest end): the budget
  //      HOLDS — appends slide the tail-anchored window (the new turn
  //      enters at data[0]; the dropped row is the oldest visible, at the
  //      visual top, off-screen). The provider stays bounded for the whole
  //      stream.
  //   4. WINDOWED, READER BROWSING (scrolled up, followBottomRef cleared):
  //      the budget GROWS with appends — the oldest transferred row stays
  //      anchored so a reader mid-history never has rows yanked out from
  //      under them mid-stream. Bounded by actual reading, not by accident.
  //   5. SHRINK (rollback / discard / retry): clamp to the conversation —
  //      with tail-anchoring this is just min(); a chat smaller than the
  //      budget legitimately shows everything (never blank rows — the RC3
  //      clamp class is structural now).
  // Content-only writes (stream flushes into an existing row) keep the
  // budget untouched — only length changes move it.
  // Explicit setWindowCount calls that follow an applyMessages in the same
  // synchronous block (the open swap, the restore) queue AFTER this
  // functional update and therefore win — the open's INITIAL_TAIL budget
  // overrides rule 2's value, as intended.
  const applyMessages = useCallback((fn: (prev: Message[]) => Message[]) => {
    const prevList = messagesRef.current;
    const prevN = prevList.length;
    const next = fn(prevList);
    messagesRef.current = next;
    setMessages(next);
    const n = next.length;
    // Captured at WRITE time — the updater below must stay pure (React may
    // invoke it during render); these refs only change on user scrolls /
    // latches, never mid-commit, so the snapshot is exact.
    const pagedToTop = pagedToTopRef.current;
    const following = followBottomRef.current;
    setWindowCount(prevCount => {
      if (pagedToTop) return n; // 1. deliberate full view
      const wasFull = prevCount >= prevN; // provider held the whole conversation
      if (wasFull && prevCount <= MESSAGE_WINDOW) {
        // 2. small full mode: grow with n until the cap, then slide ONCE
        //    into windowed (the growth commit itself caps — atomic).
        return n > MESSAGE_WINDOW ? MESSAGE_WINDOW : n;
      }
      if (n < prevCount) return n; // 5. shrink: whole remaining conversation
      if (following) {
        return Math.min(prevCount, n); // 3. following: hold the budget (slide)
      }
      // 4. browsing: grow with appends (anchor-stable), clamp to n.
      return Math.min(n, prevCount + Math.max(0, n - prevN));
    });
  }, []);

  // ── Coalesced stream flush (user: "load the message when we have rendered
  // all the markdowns, not like continuously render and load — this lags") ──
  // Per-delta state writes re-parse/re-layout the growing markdown on EVERY
  // token. The stream data itself is losslessly buffered (the block
  // accumulator / text buffers keep every byte); only the STATE WRITE is
  // coalesced to trailing-edge writes per STREAM_FLUSH_MS.
  // Render-performance round: the slot holds a QUEUE of pending writes, not
  // just the latest. Every write closure reads cumulative state at apply
  // time (token writes snapshot the buffers; status/source writes append a
  // captured event), so applying them ALL in order is lossless — this lets
  // onStatus/onSource ride the same coalescer (they used to applyMessages
  // per SSE event, each building a new messages array → dozens of full-list
  // renders between flushes on agent-mode status bursts).
  const streamFlushRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    writes: Array<() => void>;
    /** [WAVE68] Byte mirror for the size-aware cadence (Windows WAVE65
     *  legacyBytes): updated by the plain (string-buffer) stream paths and
     *  by syncBlocks (accumulator byte count) before each queued write. */
    legacyBytes: number;
  }>({ timer: null, writes: [], legacyBytes: 0 });
  /** [WAVE68] Content-size-aware flush interval (Windows WAVE65
   *  currentStreamFlushMs parity — mobile's own 120ms constant was inert
   *  at any size). */
  const currentStreamFlushMs = useCallback(() => {
    const size = streamFlushRef.current.legacyBytes;
    if (size <= STREAM_FLUSH_SIZE_FLOOR) return STREAM_FLUSH_MS;
    if (size >= STREAM_FLUSH_SIZE_CEIL) return STREAM_FLUSH_MAX_MS;
    const t = (size - STREAM_FLUSH_SIZE_FLOOR) / (STREAM_FLUSH_SIZE_CEIL - STREAM_FLUSH_SIZE_FLOOR);
    return Math.round(STREAM_FLUSH_MS + t * (STREAM_FLUSH_MAX_MS - STREAM_FLUSH_MS));
  }, []);
  const coalesceStreamWrite = useCallback((write: () => void) => {
    streamFlushRef.current.writes.push(write);
    if (streamFlushRef.current.timer) return;
    streamFlushRef.current.timer = setTimeout(() => {
      streamFlushRef.current.timer = null;
      const queue = streamFlushRef.current.writes;
      streamFlushRef.current.writes = [];
      for (const w of queue) w();
    }, currentStreamFlushMs());
  }, [currentStreamFlushMs]);
  /** Terminal settles flush the tail immediately (last ≤280ms of tokens
   *  must be on screen before done/status flips). */
  const flushStreamWriteNow = useCallback(() => {
    if (streamFlushRef.current.timer) {
      clearTimeout(streamFlushRef.current.timer);
      streamFlushRef.current.timer = null;
    }
    const queue = streamFlushRef.current.writes;
    streamFlushRef.current.writes = [];
    for (const w of queue) w();
  }, []);

  const patchConfig = useCallback((patch: Partial<ChatConfig>) => {
    setConfig(prev => ({ ...prev, ...patch }));
    // Round 45: the Render-Reasoning-Contents toggle persists (user: "should
    // persist in local storage so that we can go to a new chat and use that
    // config again"). Best-effort save — a storage failure never breaks the
    // toggle. The hydration load below writes setConfig DIRECTLY (never
    // through here) so loading never writes back.
    if (typeof patch.renderReasoning === 'boolean') {
      void saveRenderReasoning(patch.renderReasoning);
    }
  }, []);

  // Hydrate the persisted render preference once on mount (null = never
  // set → keep the DEFAULT_CONFIG value). Runs in the promise continuation,
  // never synchronously in the effect body (react-hooks/set-state-in-effect).
  useEffect(() => {
    void loadRenderReasoning().then(v => {
      if (v !== null) setConfig(prev => (prev.renderReasoning === v ? prev : { ...prev, renderReasoning: v }));
    });
  }, []);

  // ── Mid-stream detach (streaming must never block navigation) ─────────────
  // Switching chats / starting a new chat while the agent responds: abort
  // the LOCAL listener only — the turn keeps generating server-side (R2
  // §6.5), so when the user returns, the open's auto-attach re-links to the
  // live stream. Also resets the block pipeline (a stale accumulator would
  // duplicate the replay into the next attach) and re-arms the attach retry
  // for the detached turn (attachTriedRef must not block the switch-back).
  const detachStream = useCallback(() => {
    const controller = abortControllerRef.current;
    // Null the ref FIRST: abort() settles the transport synchronously
    // (chat-api finish() re-entry) and the trailing onDone must see no
    // current stream — it may not flip global isStreaming after this.
    abortControllerRef.current = null;
    controller?.abort();
    setIsStreaming(false);
    clearQuietCloseTimer();
    clearBusyRetry(); // a pending busy-resend belongs to the detached chat
    disarmStreamWatchdog();
    attachRetryCountRef.current = 0;
    blockAccumulatorRef.current = null;
    blocksModeRef.current = false;
    activeTurnAssistantIdRef.current = null;
    // [W87 mobile] a detached v2 attach leaves a stale cursor behind — the
    // next attach in a DIFFERENT chat must never resume another chat's run.
    resumeV2CursorRef.current = null;
    const attachId = activeAttachIdRef.current;
    if (attachId) {
      attachTriedRef.current.delete(attachId);
      activeAttachIdRef.current = null;
    }
  }, [clearQuietCloseTimer, clearBusyRetry, disarmStreamWatchdog, setIsStreaming]);

  // ── Auto-attach to a RUNNING server turn (R2 §6.5 + §7) ──────────────────
  // A turn started from the web (or another device) keeps generating
  // server-side even when nobody listens. When a chat opens and its last
  // assistant record has done:false (R3: true ⇔ generation complete), the
  // app re-attaches via POST /api/chat/continue: the server REPLAYS the
  // buffered events for the unfinished message and continues streaming new
  // ones — same SSE wire format, so the SAME callback wiring as runStream
  // renders it live in the existing bubble.
  //
  // Replay-rebuild semantics: because the replay re-delivers the message
  // from the start, the FIRST delta REPLACES the persisted partial content
  // (appending would double the prefix) and the block accumulator seeds
  // from EMPTY legacy strings (never the stale persisted partial).
  /** Latest-safe indirection for the SELF-recursive re-attach: the quiet-
   *  close retry timer inside the callback re-enters attachLiveStream, and
   *  a direct self-reference trips the React Compiler rule (the closure
   *  cannot see its own declaration). The ref is set right below and the
   *  call site goes through it. */
  const attachLiveStreamRef = useRef<((attachId: string, opts?: { autoRetry?: boolean }) => Promise<void>) | null>(null);
  const attachLiveStream = useCallback(async (attachId: string, opts?: { autoRetry?: boolean }) => {
    // The chat this listener serves — captured at attach time so a DETACHED
    // (switched-away) attach stream still reports the RIGHT chat on its
    // terminal settle (the run-finished notification's deep-link target
    // below; chatIdRef would by then point at the NEW chat).
    const attachChatId = chatIdRef.current;
    // Same capture for the run's MODE (mode-aware run-finished copy,
    // Windows ChatScreen.tsx:1355-1358: agentMode ? "Agent run finished"
    // : "Your response is ready."): the notification must describe the
    // chat THIS listener serves, not whatever chat/mode the user has moved
    // on to by the time a DETACHED listener settles — isAgentModeRef is
    // re-seeded per chat at open/new-chat/identity-reset, so its value HERE
    // is this chat's mode.
    const attachAgentMode = isAgentModeRef.current;
    attachTriedRef.current.add(attachId);
    activeAttachIdRef.current = attachId; // detachStream re-arms on switch-away
    if (!opts?.autoRetry) attachRetryCountRef.current = 0; // manual attach resets the loop
    // Replay-rebuild hygiene (Windows 4017baf): /api/chat/continue RE-DELIVERS
    // the message from the start, so the block pipeline must begin FRESH
    // here. A stale accumulator (same-turn quiet-close re-attach —
    // runStream's onDone does not reset it — or a blocks turn that settled
    // without a detach, e.g. after stop()) would DOUBLE every replayed
    // block or bleed the previous turn's blocks into this message. Mirrors
    // detachStream's reset above and the replay-replace flags on the legacy
    // strings below.
    blockAccumulatorRef.current = null;
    blocksModeRef.current = false;
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsStreaming(true);
    // Listening to a live stream for this message = it IS ongoing again
    // (covers the poller re-attaching after a retry-exhaust zombie settle
    // marked it done — the send guard then blocks while we listen).
    applyMessages(prev => prev.map(m => (m.id === attachId && m.done ? { ...m, done: false } : m)));
    armStreamWatchdog(controller);
    // Replay-rebuild flags + buffers (closure-local per attach): the first
    // answer / thinking delta REPLACES the persisted partial instead of
    // appending. Deltas buffer locally and only the COALESCED snapshot
    // writes state (STREAM_FLUSH_MS cadence — see coalesceStreamWrite).
    let replayAnswerStarted = false;
    let replayThinkingStarted = false;
    let answerBuf = '';
    let thinkingBuf = '';
    // [WAVE68 REPLAY CATCH-UP GATE — the "open an ongoing streaming chat"
    //  freeze fix] /api/chat/continue REPLAYS the whole turn from byte 0,
    //  so unguarded writes first SHRINK the message (30-100KB persisted
    //  partial → short replay prefix) then regrow it — every value-keyed
    //  cache misses, and the native markdown path re-parses/re-lays-out the
    //  FULL message every 120ms flush at replay burst speed (the freeze).
    //  Instead: keep the persisted partial on screen and write ONLY once the
    //  replay has caught up to it (byte totals). The final-state flush is
    //  guaranteed by the onDone safety below, so a pathological replay that
    //  never crosses can never lose the tail.
    const persistedMsg = messagesRef.current.find(m => m.id === attachId);
    const replayCatchupLen =
      (persistedMsg?.content?.length ?? 0) + (persistedMsg?.thinkingContent?.length ?? 0);
    let replayCaughtUp = replayCatchupLen === 0;
    streamFlushRef.current.legacyBytes = 0;

    /** WAVE49 shape-blind workspace gate (attach path — A3 F4): the same
     * flip runStream folds into ensureAssistantBubble. ANY first stream-life
     * shape (answer/thinking delta, block/subagent event) reveals the `</>`
     * button and marks the workspace store's first-answer signal (I19) for
     * the chat this listener serves. Idempotent via the ref. */
    const markAnswerSeen = () => {
      if (chatHasAnsweredRef.current) return;
      chatHasAnsweredRef.current = true;
      setChatHasAnswered(true);
      if (attachChatId) markFirstAnswerSeen(attachChatId);
    };

    const syncBlocks = () => {
      const acc = blockAccumulatorRef.current;
      if (!acc) return;
      // [WAVE68] feed the size-aware cadence from the accumulator byte count.
      streamFlushRef.current.legacyBytes = acc.getTextLength();
      coalesceStreamWrite(() => {
        const blocks = acc.getBlocks();
        applyMessages(prev => prev.map(m =>
          m.id === attachId
            ? { ...m, content_blocks: blocks, content: acc.getText(), thinkingContent: acc.getThinking() }
            : m
        ));
      });
    };

    /** One more listen after a silent close — the backoff-capped retry
     *  loop (web parity: keep streaming while the server turn runs). */
    const scheduleAttachRetry = () => {
      clearQuietCloseTimer();
      const attempt = attachRetryCountRef.current + 1;
      attachRetryCountRef.current = attempt;
      if (attempt > MAX_ATTACH_RETRIES) {
        console.warn('[chat] attach retry loop exhausted — probing server truth before settling');
        if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
        if (abortControllerRef.current === null) setIsStreaming(false);
        // 100%-detection invariant: a turn we can no longer listen to must
        // NEVER block the chat. Ask /api/tasks/running (web parity, R5 §2):
        // definitive "no task for this chat" ⇒ the worker is gone ⇒ settle
        // the bubble locally (partial content preserved) so sends unblock.
        // Unknown (network error / guest 403 handled inside) ⇒ leave it
        // un-done — the 30s poller keeps probing and settles or re-attaches
        // when truth arrives.
        //
        // WEDGED-TASK RECOVERY (2026-09-27): the probe may answer "a task
        // is still listed for this chat" — but the retry loop just spent
        // MAX_ATTACH_RETRIES continue-listens on it and got ZERO bytes. A
        // live z.ai task is never byte-silent for that window (the SSE
        // carries ~30s heartbeats even during long tool runs, and a
        // continue on a live task replays the buffered events
        // immediately). Listed-but-forever-silent = the task record is
        // WEDGED server-side (the "web shows streaming but nothing
        // streams" bricked state). Leaving it listed keeps the send guard
        // blocked ("Still generating") with no listener and no pause
        // button — an unrecoverable chat. Recovery: register the turn as
        // stopped (the poller must never resurrect it), tell the SERVER to
        // clear the task (stopTask — the same call the pause button
        // makes), settle the bubble and refresh the running map so the
        // composer unblocks immediately.
        void (async () => {
          const tasks = await fetchRunningTasks();
          if (tasks === null) {
            return;
          }
          const chat = chatIdRef.current;
          const running = tasks.some(t => t.chat_id && t.chat_id === chat);
          if (running) {
            // [WAVE64-askUser] PARKED-QUESTION GUARD — a turn the server
            // parked for the user to answer an AskUserQuestion is silent
            // BY DESIGN for its whole 60 s window (no heartbeats the
            // continue replays, no tokens). The wedged-task recovery must
            // NOT stopTask it — check the live message tail for a pending
            // question card first; leave the poller to keep listening.
            const parkedMsg = messagesRef.current.find(m => m.id === attachId);
            if (hasPendingAskUserQuestion(parkedMsg)) {
              console.warn(
                '[chat] attach retry exhausted on a parked AskUserQuestion — keeping the turn alive for the answer',
              );
              return;
            }
            console.warn(
              '[chat] attach retry exhausted while /api/tasks/running still lists this chat — clearing the wedged task',
            );
            stoppedTurnIdsRef.current.add(attachId);
            try {
              await stopTask(attachId);
            } catch {
              // best-effort: the 30s poller re-probes.
            }
            runningChatIdsRef.current = new Set(
              [...runningChatIdsRef.current].filter(id => id !== chat),
            );
            applyMessages(prev => prev.map(m => (m.id === attachId ? { ...m, done: true } : m)));
            return;
          }
          applyMessages(prev => prev.map(m => (m.id === attachId ? { ...m, done: true } : m)));
        })();
        return;
      }
      const delay = Math.min(ATTACH_RETRY_BASE_MS * attempt, ATTACH_RETRY_MAX_MS);
      quietCloseTimerRef.current = setTimeout(() => {
        quietCloseTimerRef.current = null;
        // Stand down if a newer stream/turn took over while we waited.
        if (abortControllerRef.current !== null || activeAttachIdRef.current !== null) return;
        void attachLiveStreamRef.current?.(attachId, { autoRetry: true });
      }, delay);
    };

    /** [W87 mobile] The v2 loop and the legacy v1 attach share the EXACT
     *  same per-event wiring (the web runs one event dispatcher for both
     *  protocols) — extracted here once so v2-first and v1-fallback render
     *  identically into the same bubble. Closures over the attach-local
     *  replay buffers/gates (replayAnswerStarted/answerBuf/replayCaughtUp)
     *  are SHARED by both paths: the buffers are per-attach (reset on the
     *  v2→v1 handoff below and at the top of every attachLiveStream run). */
    const v1OnToken = (delta: string, phase: string) => {
      if (blocksModeRef.current && blockAccumulatorRef.current) {
        // WAVE49: block-shape deltas are stream life too.
        markAnswerSeen();
        blockAccumulatorRef.current.push({ phase, delta_content: delta } as never);
        // [WAVE68] catch-up gate: hold the persisted blocks on screen
        // until the replayed accumulator byte count reaches them.
        if (!replayCaughtUp) {
          if (blockAccumulatorRef.current.getTextLength() < replayCatchupLen) return;
          replayCaughtUp = true;
        }
        syncBlocks();
        return;
      }
      if (phase === 'answer') {
        markAnswerSeen(); // WAVE49 (was the ONLY flip site pre-w49)
        answerBuf = replayAnswerStarted ? answerBuf + delta : delta;
        replayAnswerStarted = true;
      } else if (phase === 'thinking') {
        markAnswerSeen(); // WAVE49 — thinking counts as "response arrived"
        thinkingBuf = replayThinkingStarted ? thinkingBuf + delta : delta;
        replayThinkingStarted = true;
      } else {
        return;
      }
      // [WAVE68] catch-up gate: while the replay is still behind the
      // persisted partial, keep rendering the persisted partial (no
      // shrink → no cache bust, no full re-parse storm). Once the replay
      // overtakes it, writes flow normally and stay append-only.
      if (!replayCaughtUp) {
        if (answerBuf.length + thinkingBuf.length < replayCatchupLen) return;
        replayCaughtUp = true;
      }
      // [WAVE68] feed the size-aware cadence from the live buffer size.
      streamFlushRef.current.legacyBytes = answerBuf.length + thinkingBuf.length;
      // Coalesced write: one state write per flush window (buffers
      // keep every delta — the snapshot is lossless).
      coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
        m.id === attachId
          ? { ...m, content: answerBuf, thinkingContent: thinkingBuf }
          : m
      )));
    };
    const v1OnCompletion = (data: ChatCompletionData) => {
      // [WAVE70-PORT] selected_model_id echo (attach path): the server's
      // per-turn model — stamp the assistant row when it differs from
      // what we sent (mid-chat switches + server-side fallback). Latch:
      // the field rides EVERY event; apply only on (row, model) change.
      const serverModelId =
        typeof data?.selected_model_id === 'string' && data.selected_model_id ? data.selected_model_id : null;
      if (serverModelId) {
        const seen = serverModelEchoRef.current;
        if (seen?.id !== attachId || seen.model !== serverModelId) {
          serverModelEchoRef.current = { id: attachId, model: serverModelId };
          const display =
            modelCatalogRef.current?.find(m => m.id === serverModelId)?.name ?? serverModelId;
          coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
            m.id === attachId ? { ...m, model: serverModelId, modelName: display } : m
          )));
        }
      }
      const p = data?.phase ?? '';
      const isBlockEvent =
        Array.isArray(data?.content_blocks) || p === 'tool_call' || p === 'tool_response';
      const isSubagentScope = data?.scope === 'subagent';
      if (!isBlockEvent && !isSubagentScope) return;
      // WAVE49 — TOOL-FIRST AGENT RESPONSES: a block/subagent event is a
      // first-answer signal of block shape (the NORMAL agent opening — the
      // pre-w49 gate left the `</>` button hidden for the entire
      // first response while the tools it exists to monitor ran unseen).
      markAnswerSeen();
      if (!blockAccumulatorRef.current) blockAccumulatorRef.current = createBlockAccumulator();
      if (!blocksModeRef.current) {
        blocksModeRef.current = true;
        // Seed ONLY replayed-so-far strings. If the block events arrive
        // before any delta (agent turns start with tools), the state
        // still holds the STALE persisted partial — seeding it would
        // duplicate once the replay re-delivers the same content. The
        // LOCAL buffers (not state) are the source of truth — state
        // lags them by up to STREAM_FLUSH_MS.
        const seeded = replayAnswerStarted;
        blockAccumulatorRef.current.seedLegacy(
          seeded ? answerBuf : '',
          seeded ? thinkingBuf : '',
        );
      }
      blockAccumulatorRef.current.push(data);
      syncBlocks();
    };

    /** [W87 mobile, W95 shape] PRODUCTION RESUME LOOP v2 (the web's
     *  continueUnFinishedChat, Windows hooks/use-chat-stream.ts
     *  runResumeV2Loop @ 3ed9b8c). Runs the v2 attempt ladder around
     *  streamChatContinueV2:
     *   - snapshot window (chat:resume mode:snapshot → snapshot_end) buffers
     *     EVERY event (incl. chat:resume_blocks — the pre-attach prefix) via
     *     feedSnapshotEvent into the accumulator, applies per lm(), and a
     *     FAILED apply (gap) wipes the cursor and retries with have=null;
     *   - retry ladder: RESUME_MAX_ATTEMPTS consecutive no-progress
     *     attempts, backoff 1 s→30 s ×jitter with AppState-active
     *     early-exit; the server's max_duration reason retries free;
     *   - v1 fallback: a v1-shaped answer (no chat:resume events) hands the
     *     message to the legacy attach below (SAME controller, SAME
     *     callbacks) — the pre-W87 behavior is the fallback, never deleted.
     * Returns 'done' | 'v1' | 'standdown'. */
    const runResumeV2Loop = async (
      attachId: string,
      controller: AbortController,
      callbacks: ContinueV2Callbacks,
    ): Promise<'done' | 'v1' | 'standdown'> => {
      const cursorRef = resumeV2CursorRef;
      let attempts = 0;
      let lastSawSnapshot = false;
      let acc: SnapshotAccumulator | null = null;
      let snapshotTotal = 0;

      /** Apply one snapshot (the web's `z`): drain any pending coalesced
       *  writes first (the web's `await I(o,$a)` queue-drain before the
       *  splice — ordering guarantee: no live token interleaves the
       *  snapshot), then reconstruct per lm(), verify no gaps, hydrate
       *  accumulator + message state. A gap FAILS the apply so the loop
       *  retries with have=null. */
      const applySnapshot = (
        id: string,
        accumulator: SnapshotAccumulator | null,
        sink: ContinueV2Callbacks,
      ): boolean => {
        if (!accumulator) return false;
        // Lossless: every buffered write closure reads CUMULATIVE state at
        // apply time, so draining synchronously preserves order.
        flushStreamWriteNow();
        const msg = messagesRef.current.find(m => m.id === id);
        const localBlocks = (msg?.content_blocks ?? []) as unknown[];
        const { blocks, missing } = reconstructBlocks(localBlocks as never[], accumulator, snapshotTotal);
        if (missing.length > 0) {
          console.warn('[chat][resume-v2] snapshot gap — retrying with a fresh cursor', missing);
          cursorRef.current = null;
          return false;
        }
        // Hydrate the accumulator so the ordinary event pipeline
        // continues seamlessly after the snapshot window closes.
        const acc2 = createBlockAccumulator();
        acc2.seedBlocks(blocks as never[]);
        blockAccumulatorRef.current = acc2;
        blocksModeRef.current = true;
        const head = accumulator.head as
          | { phase?: string; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; [k: string]: unknown }; sources?: import('@/lib/types').MessageSource[]; files?: import('@/lib/types').MessageFile[] }
          | null;
        coalesceStreamWrite(() => applyMessages(prev => prev.map(m => {
          if (m.id !== id) return m;
          return {
            ...m,
            content_blocks: acc2.getBlocks(),
            content: acc2.getText(),
            thinkingContent: acc2.getThinking(),
            ...(head?.phase && head.phase !== 'idle' ? { phase: head.phase } : {}),
            ...(head?.usage ? { usage: head.usage } : {}),
            ...(Array.isArray(head?.sources) ? { sources: head.sources } : {}),
            ...(Array.isArray(head?.files) ? { files: head.files } : {}),
          };
        })));
        // Replay accumulated non-snapshot events (im's others) so tool
        // status / citations / subagent records land in the live pipeline.
        for (const other of accumulator.others) {
          try { sink.onCompletion?.(other as never); } catch { /* best-effort */ }
        }
        for (const agent of accumulator.agents) {
          try { sink.onSubagentRecord?.(agent); } catch { /* best-effort */ }
        }
        return true;
      };

      for (;;) {
        if (controller.signal.aborted) return 'standdown';
        if (chatIdRef.current === null) return 'standdown';
        if (stoppedTurnIdsRef.current.has(attachId)) return 'standdown';
        if (abortControllerRef.current !== controller) return 'standdown';

        const resumeCallbacks: ContinueV2Callbacks = {
          ...callbacks,
          onResumeEvent: (data) => {
            const mode = data.mode as string | undefined;
            if (mode === 'snapshot') {
              acc = createSnapshotAccumulator(data);
            } else if (mode === 'snapshot_end') {
              snapshotTotal = Number(data.blocks) || 0;
              const ok = applySnapshot(attachId, acc, callbacks);
              acc = null;
              // The transport settles the gap-retry (have=null) itself —
              // false tells it to STOP READING (the web's `if(!pe)return
              // {kind:"retry",sawSnapshot:M,have:null}`).
              return ok;
            }
            // status:reconnect / bare metadata are settled by the transport.
            return undefined;
          },
          // [W95 FIX] The snapshot window: while OPEN, the transport buffers
          // EVERY event here instead of dispatching live (the web's
          // `if(_){im(_,se);continue}`). feedSnapshotEvent (the web's im)
          // indexes chat:resume_blocks batches, captures the head
          // completion (metadata.resume_snapshot), collects subagent:record
          // payloads and defers the rest for replay. A transport without
          // this route drops the pre-attach prefix — the exact Windows
          // pre-W95 bug ("the parts streamed before I opened the app are
          // invisible"), fixed here by construction.
          onResumeWindowEvent: (ev) => {
            if (!acc) return; // defensive: no open window
            feedSnapshotEvent(acc, ev);
          },
        };
        const step = await streamChatContinueV2(attachId, resumeCallbacks, controller.signal, {
          chatId: chatIdRef.current ?? undefined,
          have: cursorRef.current,
        });
        if (step.kind === 'retry') lastSawSnapshot = step.sawSnapshot;

        if (controller.signal.aborted) return 'standdown';
        if (chatIdRef.current === null) return 'standdown';
        if (stoppedTurnIdsRef.current.has(attachId)) return 'standdown';
        if (abortControllerRef.current !== controller) return 'standdown';

        switch (step.kind) {
          case 'done':
            return 'done';
          case 'cancelled':
            return 'standdown';
          case 'v1_ended':
            // Server answered v1-style (no chat:resume events): the legacy
            // attach pipeline owns the message from here.
            return 'v1';
          case 'error': {
            switch (step.action) {
              case 'restart':
                cursorRef.current = null; // fresh cursor (run replaced)
                attempts = 0;
                continue;
              case 'fallback_v1':
                return 'v1';
              case 'stop':
                return 'standdown'; // RESUME_NOT_FOUND — dead turn
              default:
                // 'reload' — other RESUME_* errors: the poller's next
                // probe refetches the message; stand down without done.
                return 'standdown';
            }
          }
          // case 'retry' — the ladder below.
        }
        if (!step.reason && !lastSawSnapshot) {
          // (web `E` parity) sawSnapshot RESETS the attempt budget: the
          // snapshot proves the run is alive and the cursor advanced.
          attempts = 0;
          lastSawSnapshot = false;
        }
        if (step.reason && step.reason !== RESUME_REASON_MAX_DURATION) {
          // Non-progress reason → count against the budget.
          attempts++;
          if (attempts > RESUME_MAX_ATTEMPTS) {
            console.warn('[chat][resume-v2] attempt budget exhausted — standing down');
            return 'standdown';
          }
        }
        // max_duration retries free (the server's own "still running").
        const backoff = resumeBackoffMs(attempts);
        const early = await waitResumeBackoff(backoff, controller.signal);
        if (!early && controller.signal.aborted) return 'standdown';
      }
    };

    try {
      // [W87 mobile] PRODUCTION RESUME FIRST: speak protocol v2 (the web's
      // continueUnFinishedChat) before falling to the v1 whole-replay. The
      // SAME callback wiring serves both — v2 only adds the snapshot
      // machine (onResumeEvent/onResumeWindowEvent) around it.
      let v2Result: 'done' | 'v1' | 'standdown' | null = null;
      try {
        v2Result = await runResumeV2Loop(attachId, controller, {
          onActivity: resetStreamWatchdog,
          onToken: v1OnToken,
          onCompletion: v1OnCompletion,
          onStatus: (status) => {
            coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
              m.id === attachId
                ? { ...m, statusHistory: [...(m.statusHistory || []), status] }
                : m
            )));
          },
          onSource: (source) => {
            coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
              m.id === attachId
                ? { ...m, sources: [...(m.sources || []), source] }
                : m
            )));
          },
          onTitle: (title) => {
            // Same wiring as the v1 attach path below: direct paint + list
            // refresh (scheduleTitleSync is the SEND path's debounced sync).
            titleRef.current = title;
            setChatTitle(title);
            historyDrawerRef.current?.refresh();
          },
          onNotification: () => {},
          onDone: () => {
            // Settled by the v2 loop's step result, not by the transport.
          },
          onError: (err) => {
            console.warn('[chat][resume-v2] in-stream error:', err.message);
          },
        });
      } catch (err) {
        console.warn('[chat][resume-v2] loop failed:', err);
        // fall through to v1 attach on any unexpected failure
      }
      if (v2Result === 'done') {
        disarmStreamWatchdog();
        flushStreamWriteNow();
        attachRetryCountRef.current = 0;
        applyMessages(prev => prev.map(m => (m.id === attachId ? { ...m, done: true } : m)));
        if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setIsStreaming(false);
        }
        if (attachChatId) {
          void notifyRunFinished({ chatId: attachChatId, completed: true, agentMode: attachAgentMode });
        }
        if (completionVersionRef.current === '1' && chatIdRef.current) {
          void persistTurn();
        }
        return;
      }
      if (v2Result === 'standdown') {
        // Watchdog abort (liveness recovery) falls through to the v1
        // re-attach ladder below; a USER stop/chat-switch already
        // cleaned up via the guards.
        if (controller.signal.aborted && watchdogAbortForRef.current === controller) {
          watchdogAbortForRef.current = null;
        }
        // Any stand-down with a live chat + message settles through the
        // v1 path (scheduleAttachRetry or poller ownership), EXCEPT when
        // the guards themselves ordered the stand-down — then just exit.
        if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
        if (abortControllerRef.current === controller) abortControllerRef.current = null;
        if (controller.signal.aborted) return;
        scheduleAttachRetry();
        return;
      }
      // v2Result === 'v1' or null → the legacy attach below (SAME controller,
      // refreshed retry ladder). Falls through deliberately.
      if (v2Result === 'v1') {
        console.info('[chat][resume-v2] server answered v1-style or fell back — legacy attach');
        attachRetryCountRef.current = 0;
        blockAccumulatorRef.current = null;
        blocksModeRef.current = false;
        replayAnswerStarted = false;
        replayThinkingStarted = false;
        answerBuf = '';
        thinkingBuf = '';
        streamFlushRef.current.legacyBytes = 0;
      }
      await streamChatContinue(attachId, {
        onActivity: resetStreamWatchdog,
        onToken: v1OnToken,
        onCompletion: v1OnCompletion,
        onSubagentRecord: (data) => {
          if (!blockAccumulatorRef.current) blockAccumulatorRef.current = createBlockAccumulator();
          blockAccumulatorRef.current.pushRecord(data);
          syncBlocks();
        },
        onStatus: (status) => {
          // Coalesced append (render-performance round) — ONE render per
          // STREAM_FLUSH_MS instead of one per status burst event.
          coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
            m.id === attachId
              ? { ...m, statusHistory: [...(m.statusHistory || []), status] }
              : m
          )));
        },
        onSource: (source) => {
          // Coalesced append — same contract as onStatus above.
          coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
            m.id === attachId
              ? { ...m, sources: [...(m.sources || []), source] }
              : m
          )));
        },
        onTitle: (title) => {
          titleRef.current = title;
          setChatTitle(title);
          historyDrawerRef.current?.refresh();
        },
        onNotification: (type, content) => {
        },
        onDone: ({ completed }) => {
          // [WAVE68 gate safety] the turn finished while the catch-up gate was
          // still closed (pathological replay shorter than the persisted
          // partial — byte totals can differ slightly via join separators).
          // The coalesced writes carry the content truth on this path, so the
          // final buffers MUST reach the state exactly once, here.
          if (!replayCaughtUp) {
            replayCaughtUp = true;
            if (blocksModeRef.current && blockAccumulatorRef.current) {
              syncBlocks();
            } else {
              streamFlushRef.current.legacyBytes = answerBuf.length + thinkingBuf.length;
              coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
                m.id === attachId
                  ? { ...m, content: answerBuf, thinkingContent: thinkingBuf }
                  : m
              )));
            }
          }
          disarmStreamWatchdog();
          flushStreamWriteNow();
          if (completed) {
            // The server marked its own record done — mirror locally so the
            // bubble leaves the streaming state.
            attachRetryCountRef.current = 0;
            applyMessages(prev => prev.map(m =>
              m.id === attachId ? { ...m, done: true } : m
            ));
            if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
            // Global state write only from the CURRENT stream: a detached
            // (switched-away) stream settles as onDone too and must not
            // clobber the next chat's isStreaming — detachStream owns that.
            if (abortControllerRef.current === controller) {
              abortControllerRef.current = null;
              setIsStreaming(false);
            }
            // RUN-FINISHED NOTIFICATION (Task-38 contract, Windows
            // ChatScreen.tsx:1341-1353): the server marked its own record
            // done — a REAL completion. Fire ONLY here on the attach path:
            // the retry loop's wedged-task recovery settles done WITHOUT
            // completing and must never ping. The attachChatId capture keeps
            // the deep-link target correct even for a detached listener;
            // attachAgentMode keeps the mode-aware copy correct the same way.
            if (attachChatId) {
              void notifyRunFinished({ chatId: attachChatId, completed: true, agentMode: attachAgentMode });
            }
            // V1-only completeness (worklog R8 gap): a re-attached turn that
            // completes on a LEGACY (completion_version "1") chat still needs
            // the client full-replace — the v1 record is client-owned. v2
            // chats skip (the server already wrote its rows; the internal
            // gate enforces it).
            if (completionVersionRef.current === '1' && chatIdRef.current) {
              void persistTurn();
            }
            return;
          }
          // Silent close WITHOUT phase:done — the server-side agent is very
          // likely still running (long tool execution; z.ai closes the SSE
          // while it works). Keep the streaming state alive and listen again
          // (web parity: the pause button stays while the stream is silent).
          if (controller.signal.aborted) {
            // A WATCHDOG abort is a liveness recovery, not a user stop —
            // it must reach the re-attach path below.
            if (watchdogAbortForRef.current !== controller) return;
            watchdogAbortForRef.current = null;
          }
          if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
          if (abortControllerRef.current === controller) abortControllerRef.current = null;
          scheduleAttachRetry();
        },
        // "Message ongoing" rejection on the ATTACH path (handleSSEEvent's
        // shared error routing delivers ongoing-class in-stream text here;
        // streamChatContinue's transport-level fail() stays plain onError —
        // Windows keeps it plain too). The listened-to turn is alive
        // server-side — never let it fall into onError's dead-turn settle:
        // release this listener's wire and re-listen on the established
        // quiet-close backoff loop (its exhaustion probes server truth
        // before settling anything).
        onMessageOngoing: (code, message) => {
          console.warn('[chat] attach hit message-ongoing rejection:', code, message);
          disarmStreamWatchdog();
          if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
          if (abortControllerRef.current === controller) abortControllerRef.current = null;
          // Abort LAST (the send path's ordering): settle()s the transport
          // synchronously — the trailing onDone sees an aborted controller
          // and owns nothing, so exactly one retry timer (ours) is armed.
          controller.abort();
          scheduleAttachRetry();
        },
        onError: (err) => {
          // Dead/404 turn (stream interrupted and worker gone) — leave the
          // persisted partial as-is; attachTriedRef prevents re-attaching
          // to this message within the session. No scary toast: opening a
          // chat must never feel like an error.
          console.warn('[chat] attach stream ended:', err.message);
          disarmStreamWatchdog();
          if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
            setIsStreaming(false);
          }
        },
      }, controller.signal);
    } catch (err) {
      console.warn('[chat] attach failed:', err);
      disarmStreamWatchdog();
      if (activeAttachIdRef.current === attachId) activeAttachIdRef.current = null;
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsStreaming(false);
      }
    }
  }, [applyMessages, coalesceStreamWrite, flushStreamWriteNow, clearQuietCloseTimer, armStreamWatchdog, resetStreamWatchdog, disarmStreamWatchdog, setIsStreaming]);
  useEffect(() => {
    attachLiveStreamRef.current = attachLiveStream;
  }, [attachLiveStream]);

  // ── Server-truth running-task discovery (R5 §2 — web parity) ─────────────
  // The web polls GET /api/tasks/running every 30 s + on window focus +
  // network reconnect (TanStack refetchInterval, R5 §2.2). The result is the
  // authoritative "a message is ongoing in chat X" map keyed by chat_id —
  // it survives app restarts, hung transports and web-started turns, and it
  // is the signal the local done:false heuristic can miss (the chat record
  // lags the task registration). Feeds the send guard and auto-re-attach.
  const runningChatIdsRef = useRef<Set<string>>(new Set());
  /** false until one tasks/running fetch SUCCEEDS (a guest 403 counts as a
   *  successful empty answer; network failure leaves truth unknown — the
   *  send guard then stays on the safe side and never settles a zombie). */
  const runningTasksKnownRef = useRef(false);
  const runningProbeBusyRef = useRef(false);
  const probeRunningTasks = useCallback(async (opts?: { reattach?: boolean }) => {
    if (runningProbeBusyRef.current) return;
    runningProbeBusyRef.current = true;
    try {
      const tasks = await fetchRunningTasks();
      const ids = new Set<string>();
      // task_id-by-chat map — R5 §16 invariant 1: task_id == the assistant
      // message UUID. Used by the LOST-BUBBLE RECOVERY below to fabricate
      // the optimistic assistant message that a mid-stream chat switch
      // threw away before persistTurn could write it to the server.
      const taskIdByChat = new Map<string, string>();
      for (const t of tasks ?? []) {
        if (!t.chat_id) continue;
        ids.add(t.chat_id);
        const tid = t.task_id ?? t.id ?? t.assistant_id;
        if (tid) taskIdByChat.set(t.chat_id, tid);
      }
      runningChatIdsRef.current = ids;
      runningTasksKnownRef.current = tasks !== null;
      const chat = chatIdRef.current;
      if (
        opts?.reattach &&
        chat &&
        ids.has(chat) &&
        !isStreamingRef.current &&
        abortControllerRef.current === null &&
        quietCloseTimerRef.current === null
      ) {
        // The server says this chat's turn is running but nothing local is
        // listening (app restart, transport death, web-started turn) —
        // 100%-detection recovery: re-attach to the last assistant turn,
        // unless the user explicitly stopped it.
        const messages = messagesRef.current;
        const last = [...messages].reverse().find(m => m.role === 'assistant');
        // LOST-BUBBLE RECOVERY (chat-switch-mid-stream fix, 2026-09-27):
        // When the user switched chats mid-stream, the optimistic assistant
        // bubble (and the new user message) were discarded from local
        // memory BEFORE persistTurn could write them to the server. The
        // server-side task kept running with the SAME assistant id (R5 §16
        // invariant 1: task_id == assistant message UUID). The server
        // reports that id here via /api/tasks/running. If that id is NOT
        // in local messages, fabricate an empty unfinished assistant
        // bubble with it (parented to the local last user message if any,
        // so the tree links survive a later persistTurn) and ATTACH to it
        // — streamChatContinue replays the buffered events into it.
        const runningTaskId = taskIdByChat.get(chat);
        const localHasRunning =
          !!runningTaskId && messages.some(m => m.id === runningTaskId);
        if (
          !localHasRunning &&
          runningTaskId &&
          !stoppedTurnIdsRef.current.has(runningTaskId) &&
          activeAttachIdRef.current !== runningTaskId
        ) {
          const localLastUser = [...messages].reverse().find(m => m.role === 'user');
          const parentId = localLastUser?.id ?? null;
          applyMessages(prev => {
            if (prev.some(m => m.id === runningTaskId)) return prev;
            const withBacklink = parentId
              ? prev.map(m =>
                  m.id === parentId && !m.childrenIds.includes(runningTaskId)
                    ? { ...m, childrenIds: [...m.childrenIds, runningTaskId] }
                    : m,
                )
              : prev;
            const fabricated: Message = {
              id: runningTaskId,
              parentId,
              childrenIds: [],
              role: 'assistant',
              content: '',
              timestamp: Math.floor(Date.now() / 1000),
              done: false,
            };
            return [...withBacklink, fabricated];
          });
          attachTriedRef.current.delete(runningTaskId);
          void attachLiveStream(runningTaskId);
          return;
        }
        if (
          last &&
          !last.error &&
          !stoppedTurnIdsRef.current.has(last.id) &&
          activeAttachIdRef.current !== last.id
        ) {
          attachTriedRef.current.delete(last.id);
          void attachLiveStream(last.id);
        }
      }
    } finally {
      runningProbeBusyRef.current = false;
    }
  }, [attachLiveStream]);

  // Poll cadence (R5 §15): 30 s interval + app-foreground refetch.
  useEffect(() => {
    const interval = setInterval(() => { void probeRunningTasks({ reattach: true }); }, 30_000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void probeRunningTasks({ reattach: true });
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [probeRunningTasks]);

  // ── History integration (round-6 build-6d + 4-e open-chat spec) ──
  // Open an existing server chat: GET /chats/{id} → walk the id-tree from
  // the currentId leaf up via parentId → linear display list. Hydration MUST
  // land in messagesRef (via applyMessages) BEFORE any persistTurn so the
  // next full-replace write contains the server history (4-e F2/F3 guard).
  //
  // ── Demand-render paging (Round 43, inverted) ────────────────────────────
  // The open swap mounts only the newest INITIAL_TAIL rows (data[0..2] of
  // the inverted list — RN's forced initial render region). There is NO
  // timer-driven fill: the timed grower (one prepend per GROW_PACE_MS toward
  // MESSAGE_WINDOW) was removed — it was fighting the same batch renderer it
  // fed, its prepends shifted the bottom-anchored reader off the newest end,
  // and virtualization already mounts what the viewport needs. Older rows
  // transfer from the STORE to the PROVIDER ONLY on demand:
  //   • the reader scrolls toward the visual top (data end) → onEndReached;
  //   • the mounted window doesn't fill the viewport → onEndReached fires
  //     from the content-size change (VirtualizedList calls it whenever the
  //     last cell is rendered and the end is within the threshold — short
  //     chats auto-fill their screen without any timer).
  // TRANSFER (user spec — "when we need more we just transfer some more
  // data from the fetched store to the flatlist provider"): the budget
  // grows by PAGE_OLDER per hit, capped at the store's length; reaching
  // the cap latches pagedToTop (the ONLY unlatched-full-forbidden state —
  // the read-to-top end state is legitimate and final). messagesRef is the
  // store's synchronous truth — the transfer never fetches, never
  // normalizes, never rebuilds: the rows are already in memory, the budget
  // just admits them into the provider.
  const handleEndReached = useCallback(() => {
    const total = messagesRef.current.length; // store size (synchronous truth)
    if (windowCount >= total) return; // nothing older parked / already paged
    if (loadingOlderRef.current) return; // a page is already landing
    if (Date.now() < topLoadReadyAtRef.current) return; // swap/mount cooldown
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    {
      const next = Math.min(total, windowCount + PAGE_OLDER);
      setWindowCount(next);
      // Latch the legitimate read-to-top end state — the provider may hold
      // the FULL conversation ONLY through this path (or staying small).
      if (next >= total) setPagedToTopSync(true);
    }
    topLoadReadyAtRef.current = Date.now() + PAGE_GATE_MS;
    if (olderLoadTimerRef.current) clearTimeout(olderLoadTimerRef.current);
    olderLoadTimerRef.current = setTimeout(() => {
      olderLoadTimerRef.current = null;
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }, 250);
  }, [windowCount, setPagedToTopSync]);

  // ── Pre-clear persistence (chat-switch-mid-stream fix, 2026-09-27) ────────
  // When the user clicks "New chat" or switches to another chat WHILE a
  // stream is in flight (the optimistic user message + empty assistant bubble
  // are still local-only and have NOT been written to the server via
  // updateChat — persistTurn fires AFTER the SSE settles, but detach() nulled
  // chatIdRef so persistTurn's early-return takes the void), the optimistic
  // turn vanished from local memory and the server's chat record never saw
  // it. Coming back to this chat showed the OLD state — the "bricking" bug.
  // FIX: capture (chatId, messages, title, model) SYNCHRONOUSLY before
  // clearing chatIdRef + applyMessages(() => []) and fire off a background
  // updateChat to write the optimistic turn to the server. The server-side
  // task keeps running with the SAME assistant id (R5 §16 invariant 1:
  // task_id == assistant message UUID); on the return visit, fetchChat
  // returns the persisted optimistic turn + handleOpenChat's auto-attach /
  // probeRunningTasks's lost-bubble-recovery wires the live stream back in.
  // Declared BEFORE handleOpenChat/handleNewChat so its closure can ride
  // those handlers' dep arrays (TDZ-safe).
  const persistBeforeClear = useCallback(
    (
      capturedChatId: string,
      capturedMessages: Message[],
      capturedTitle: string,
      capturedModel: string,
    ) => {
      if (!capturedChatId || capturedMessages.length === 0) return;
      // ── V2 PERSIST GATE (2026-09-27, worklog R3/R4 — THE root-cause fix) ──
      // For completion_version "2" chats the server owns the in-flight turn
      // completely: the running task writes the user/assistant rows itself
      // (anchored on current_user_message_id), and the web performs NO
      // switch-away persist AT ALL. The old pre-clear full-replace here wrote
      // the optimistic partial (done:false leaf) straight into the server
      // record MID-STREAM — racing the task's own writes and leaving the
      // bricked state (web: "streaming" forever; all platforms: turn gone on
      // re-entry). Skipping is web-parity: on the user's return,
      // fetchChat + messages/batch show the server's rows, and the
      // lost-bubble-recovery / auto-attach machinery re-links a still-live
      // stream.
      if (completionVersionRef.current === '2') {
        console.log('[chat] persistBeforeClear skipped: completion_version 2 (server-owned in-flight turn)');
        return;
      }
      // Serialized through the SAME chain so a later persistTurn (the
      // detached transport's settle) cannot interleave. The captured
      // values are SNAPSHOTs — chatIdRef etc may have moved on by the
      // time this fires.
      const run = async () => {
        const msgs = capturedMessages;
        const history: Record<string, Message> = {};
        for (const m of msgs) history[m.id] = m;
        const last = msgs[msgs.length - 1];
        let writeLeafId = last.id;
        let writeLeafTs = typeof last.timestamp === 'number' ? last.timestamp : 0;
        let writeLeafRole = last.role;
        for (const m of msgs) {
          const t = typeof m.timestamp === 'number' ? m.timestamp : 0;
          if (t > writeLeafTs || (t > 0 && t === writeLeafTs && m.role === 'assistant' && writeLeafRole !== 'assistant')) {
            writeLeafTs = t;
            writeLeafId = m.id;
            writeLeafRole = m.role;
          }
        }
        // Title-clobber guard — same shape as persistTurn's. Best-effort
        // fetch-merge of the server's already-generated title.
        let writeTitle = capturedTitle;
        if (writeTitle === 'New Chat') {
          try {
            const rec = await fetchChat(capturedChatId);
            const serverTitle = (rec.title || '').trim();
            if (serverTitle && serverTitle !== 'New Chat') {
              writeTitle = serverTitle;
            }
          } catch {
            /* unreadable — proceed with the captured title */
          }
        }
        try {
          await updateChat(capturedChatId, {
            title: writeTitle,
            models: [capturedModel],
            messages: msgs,
            params: {},
            currentId: writeLeafId,
            history: { currentId: writeLeafId, messages: history },
            files: [],
          });
        } catch (e) {
          // Non-fatal — the turn still rides the server's running task; the
          // chat just won't have the optimistic message persisted. The
          // lost-bubble-recovery in probeRunningTasks catches this case.
          console.warn(
            `[chat] persistBeforeClear failed: status ${String((e as { status?: unknown } | null)?.status ?? 'unknown')} (${e instanceof Error ? e.message : String(e)})`,
          );
        }
      };
      persistChainRef.current = persistChainRef.current.then(run).catch(() => {});
    },
    [],
  );

  // v2 STORAGE (web Kr → Hr → hse parity, worklog Task 24): GET returns only
  // ID-STUBS in chat.history.messages (no content) and an empty messages
  // array — content arrives exclusively via POST /chats/{id}/messages/batch
  // keyed by Object.keys(history.messages). Batch-merge BEFORE the walk;
  // a failed batch degrades to stubs/inline instead of killing the open.
  const handleOpenChat = useCallback(async (id: string, hint?: { title?: string; type?: string }) => {
    // Re-selecting the CURRENT chat — streaming or not — is a no-op: the
    // full conversation is already in memory, and chatIdRef is only set
    // AFTER a successful open (never a half-loaded chat). The streaming
    // case keeps the live listener attached; the idle case skips what used
    // to be clear + skeleton + BOTH network calls for data we already
    // hold. Returning to a chat after a mid-stream switch still takes the
    // full open below (chatIdRef points at the OTHER chat then). The
    // drawer has already closed itself by the time this runs.
    if (id === chatIdRef.current) return;
    // CHAT-SWITCH-MID-STREAM FIX (2026-09-27): capture the optimistic turn
    // of the chat we are LEAVING BEFORE detachStream() + applyMessages(() =>
    // []) throws it away. Symmetric with handleNewChat. Only fires when a
    // real turn is in flight (the server-side task keeps running; on the
    // user's return to this chat, fetchChat shows the persisted optimistic
    // turn + probeRunningTasks's lost-bubble-recovery re-links the live
    // stream).
    const leavingChatId = chatIdRef.current;
    const leavingMessages = messagesRef.current.length > 0 ? [...messagesRef.current] : [];
    const leavingTitle = titleRef.current;
    const leavingModel = modelRef.current;
    const hadLiveTurn =
      !!leavingChatId &&
      leavingMessages.length > 0 &&
      (isStreamingRef.current || abortControllerRef.current !== null || quietCloseTimerRef.current !== null);
    // Mid-stream switch (streaming must never block navigation): detach the
    // local listener — the turn keeps generating server-side (R2 §6.5) and
    // the auto-attach below re-links when the user returns to this chat.
    detachStream();
    if (hadLiveTurn) {
      persistBeforeClear(leavingChatId!, leavingMessages, leavingTitle, leavingModel);
    }
    // Stale-open guard: two rapid chat selections must not interleave —
    // only the LATEST open may write messages/chat state.
    const seq = ++openSeqRef.current;
    // Task 31 (chat-switch UX): unrender the previous chat IMMEDIATELY and
    // cover the list area with a skeleton — the user waits on a loading
    // surface instead of staring at a frozen old conversation (and the
    // swapped-in history no longer competes with the old rows' teardown).
    const prevMessages = messagesRef.current;
    setChatLoading(true);
    applyMessages(() => []); // the writer's shrink rule clamps the budget to 0
    setWindowCount(0);
    setPagedToTopSync(false); // a fresh open re-parks at the tail
    armListReveal(0); // clear any stale mask from a previous open
    // Task 39-3: attachments are a DRAFT for the current target chat — they
    // reset when a DIFFERENT chat is opened (web clears on chat switch); the
    // text draft keeps its persist-across-switches behavior. A failed open
    // restores the previous conversation AND its draft attachments.
    const prevAttachments = attachmentsRef.current;
    const sameChat = id === chatIdRef.current;
    // [WAVE63-analog / P-15] the previous chat's draft chips are dropped
    // forever — reclaim their local cache copies (desktop releases the
    // blob: URLs at this exact site, ChatScreen.tsx:1941-1946). A failed
    // open still restores the chips; their thumbnails then fall back to the
    // chip icon — uploads are server-side, re-send unaffected.
    if (!sameChat) {
      releaseAttachmentCacheFiles(prevAttachments);
      setAttachments([]);
    }
    // Optimistic header paint (drawer rows already carry title/type): the
    // header + composer mode render from the ROW while the two network
    // round-trips below run; the fetched record then overwrites both with
    // authoritative values. Captured for the failure restore in the catch.
    const prevTitle = titleRef.current;
    const prevAgentMode = isAgentModeRef.current;
    if (!sameChat) {
      if (hint?.title) {
        titleRef.current = hint.title;
        setChatTitle(hint.title);
      }
      if (hint?.type != null) {
        setIsAgentMode(hint.type === 'general_agent' || hint.type === 'intern');
      }
    }
    // Round 43: onEndReached paging cooldown — the freshly swapped window
    // must not page older rows from its mount-time content events until the
    // open burst settles (short chats auto-fill right after it).
    topLoadReadyAtRef.current = Date.now() + PAGE_GATE_MS;
    // Task 29-c (open-freeze): kick the Shiki engine + grammar loads NOW so
    // that CPU work overlaps the two network round-trips below (fetchChat +
    // batch) instead of firing from the first CodeBlock effect right after
    // the list burst render — the engine build was landing on top of the
    // heaviest commit. Promise-singleton in lib/highlight.ts → repeat calls
    // are free and the fallback contract is unchanged.
    void preloadHighlighter();
    try {
      const chat = await fetchChat(id);
      if (seq !== openSeqRef.current) return; // a newer open superseded this one
      // V2 protocol resolution: the chat record's own completion_version
      // wins (defensive — the web reads the GLOBAL /api/config flag; records
      // may carry a per-chat field), else the cached global value.
      const recordProtocol =
        chat.completion_version === '1' || chat.completion_version === '2'
          ? chat.completion_version
          : getCachedCompletionProtocol();
      completionVersionRef.current = recordProtocol;
      const cd = chat.chat;
      const map: Record<string, Message> = { ...(cd.history?.messages ?? {}) };
      // Batch-fetch the real content for v2 chats (R3 M1). v1 inline chats
      // answer data:{} — harmless; empty keys skip the call (server 400s).
      const stubIds = Object.keys(map);
      let batched = 0;
      if (stubIds.length > 0) {
        try {
          const data = await fetchChatMessages(id, stubIds);
          Object.assign(map, data);
          batched = Object.keys(data).length;
        } catch (e) {
          console.warn('[chat] messages batch failed (continuing with stubs/inline):', e);
        }
      }
      // Server records: assistant answers live in content_blocks (content "").
      for (const k of Object.keys(map)) map[k] = normalizeServerMessage(map[k]);
      let list: Message[] = [];
      // Leaf pick — web `_ne` PARITY (bundle: `_ne=(t,e)=>…` re-derives the
      // newest end as the MAX-TIMESTAMP message, ties prefer the assistant
      // turn). The record's currentId is only a FALLBACK here: a stale
      // pointer (branch left by a regenerate / an aborted turn / an older
      // build's write-back) started the parent-walk at an OLD leaf and the
      // whole "newest" tail rendered OLDER messages (user report: "you said
      // newest first but it is not"). Timestamps are the endpoint's own
      // old/new ground truth — they win whenever present.
      let tsLeafId: string | null = null;
      let tsLeafTs = 0;
      let tsLeafRole = '';
      for (const [mid, m] of Object.entries(map)) {
        const t = typeof m.timestamp === 'number' ? m.timestamp : 0;
        if (t > tsLeafTs || (t > 0 && t === tsLeafTs && m.role === 'assistant' && tsLeafRole !== 'assistant')) {
          tsLeafTs = t;
          tsLeafId = mid;
          tsLeafRole = m.role;
        }
      }
      let cur: string | null =
        (tsLeafId && map[tsLeafId] ? tsLeafId : null) ??
        cd.history?.currentId ??
        cd.currentId ??
        cd.messages?.[cd.messages.length - 1]?.id ??
        null;
      if ((!cur || !map[cur]) && Object.keys(map).length > 0) {
        const idSet = new Set(Object.keys(map));
        const referenced = new Set(
          Object.values(map)
            .map(m => m.parentId)
            .filter((p): p is string => typeof p === 'string' && idSet.has(p)),
        );
        const leaves = Object.keys(map).filter(mid => !referenced.has(mid));
        if (!cur || !map[cur]) {
          // Max-timestamp leaf first (web _ne parity); insertion order last.
          cur = (tsLeafId && leaves.includes(tsLeafId) ? tsLeafId : null) ?? leaves.at(-1) ?? cur;
        }
      }
      if (cur && map[cur]) {
        // Task 29-c (open-freeze): the walk visits leaf(newest) → root(oldest);
        // building with unshift re-shifted the whole array per message (O(n²)
        // on huge histories). push + reverse yields the same oldest→newest
        // order in O(n).
        const chain: Message[] = [];
        // Cycle guard (Windows 4017baf): a corrupt server record whose
        // parentId chain loops must never hang chat open — a well-formed
        // parent chain visits each id at most once, so the seen-set only
        // ever fires on corrupt data.
        const seen = new Set<string>();
        while (cur && map[cur] && !seen.has(cur)) {
          seen.add(cur);
          chain.push(map[cur]);
          cur = map[cur].parentId;
        }
        chain.reverse();
        list = chain;
      } else {
        // v1 inline arrays arrive in server JSON order — sort by the
        // endpoint's own timestamps so oldest→newest is guaranteed.
        list = (cd.messages ?? [])
          .map(normalizeServerMessage)
          .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
      }
      // Ensure childrenIds chain links are bidirectional.
      list = list.map((m, i) => ({
        ...m,
        childrenIds: m.childrenIds?.length ? m.childrenIds : (i < list.length - 1 ? [list[i + 1].id] : []),
      }));
      // Round 40 (R5 §10) — sub-agent history rehydration (user: "we know
      // what delegation to the subagent was but not what subagent did"):
      // agent chats fetch the /chats/subagents index and attach each sub
      // transcript to its delegate call (call.sub_agents), so reopening a
      // chat renders the sub tool traces exactly like the live stream did.
      if (chat.type === 'general_agent' || chat.type === 'intern') {
        try {
          const subRecords = await fetchChatSubagents(chat.id);
          decorateWithSubagentRecords(list, subRecords);
        } catch (e) {
          console.warn('[chat] subagents index fetch failed (non-fatal):', e);
        }
      }
      chatIdRef.current = chat.id;
      titleRef.current = chat.title || 'New Chat';
      setChatId(chat.id);
      setSessionId(chat.id);
      setChatTitle(chat.title || 'New Chat');
      // R5 §7.5 (verbatim web behavior): on chat load the mode is RESTORED
      // from the chat record's type — general_agent → agent, otherwise chat.
      // This keeps the composer toggle, the drawer selector and the open
      // chat's type in sync when browsing agent history.
      const restoredAgentMode = chat.type === 'general_agent' || chat.type === 'intern';
      setIsAgentMode(restoredAgentMode);
      const lastAssistant = [...list].reverse().find(m => m.role === 'assistant');
      // Web parity (bundle: models.find(m => m.id === msg.model)): the chat's
      // effective model = chat record models[0] → last assistant message's
      // model id → keep current. Display name resolves from the /api/models
      // catalog (server records carry no modelName) with the message's own
      // modelName and the raw id as fallbacks — otherwise an old GLM-5.2 chat
      // shows the default GLM-5.3 in the composer (user-reported bug).
      const modelId = cd.models?.[0] ?? lastAssistant?.model ?? modelRef.current;
      modelRef.current = modelId;
      setSelectedModel(modelId);
      const catalogName = modelCatalogRef.current?.find(m => m.id.toLowerCase() === modelId.toLowerCase())?.name;
      setSelectedModelName(catalogName ?? lastAssistant?.modelName ?? modelId);
      if (!modelCatalogRef.current) void ensureModelCatalog();
      // Task 29-c (open-freeze) → Round 43 (THE RACE FIX): the open swap is
      // NO LONGER wrapped in React.startTransition. The transition was the
      // root cause of the "[chat] window backstop" warn: applyMessages wrote
      // messagesRef.current = full list SYNCHRONOUSLY, but setMessages /
      // the window state landed at TRANSITION priority — so the first URGENT
      // applyMessages that followed in the same synchronous block (the
      // auto-attach's done:false patch, stream flush timers, the running-task
      // probe) re-enqueued the FULL list at urgent priority, and React's
      // urgent render skipped the pending window transition → the full
      // list rendered with an open window → backstop clamp → the 10-row
      // forced mount (initialNumToRender was MESSAGE_WINDOW) → grower
      // prepend fights → "not at the absolute end". The first commit is now
      // only the INITIAL_TAIL rows (inverted forced region), small enough
      // that batching it URGENTLY with the windowCount and the attach patch
      // is both atomic AND fast — taps stay responsive, the budget can never
      // lag the store.
      //
      // Task 31 → Round 43-b (the transfer): the swap puts the WHOLE fetched
      // conversation in the STORE (persistence / stream writes / request
      // history all need full fidelity) but hands the PROVIDER a budget of
      // only the newest INITIAL_TAIL rows (the inverted data's head — RN's
      // forced initial render region). Anything older waits in the store and
      // transfers in on demand via handleEndReached (PAGE_OLDER per hit).
      // The prewarm loop stays GONE (JS parseCache the native path never
      // reads — pure critical-path stall).
      applyMessages(() => list);
      // Explicit transfer of the initial budget — queued AFTER the writer's
      // functional update, so it wins over rule 2's cap, as intended.
      setWindowCount(Math.min(list.length, INITIAL_TAIL));
      // Workspace gate seed — [PEAKING-MODE FIX (2026-10-02, Windows w49 —
      // ChatScreen.tsx:2078-2093)]: UNCONDITIONAL. Reaching this line PROVES
      // the record exists server-side (the fetch succeeded), so the gate
      // opens for it regardless of whether the fetched rows carry a visible
      // assistant answer. The old answer-presence condition left tool-only /
      // aborted / empty older chats with a gate that never opened (the stuck
      // "peaking" split) — and the workbench store's first-answer signal
      // (I19) seeds here too, so an old chat's workbench is never blocked
      // mid-session by a signal pointing at another chat. Brand-new chats
      // keep the live-stream flip below (ensureAssistantBubble).
      chatHasAnsweredRef.current = true;
      setChatHasAnswered(true);
      markFirstAnswerSeen(chat.id);
      // Round 40: the swapped history mounts BEHIND the spinner — the mask
      // lifts when every TRANSFERRED row has mounted (or the content fills
      // the viewport / safety timeout). Tail-sized, so it lifts fast.
      armListReveal(Math.min(list.length, INITIAL_TAIL));
      // Inverted list: the fresh populated mount STARTS at offset 0 — the
      // newest end. No landing latch, no scrollToEnd: the open lands at the
      // absolute chat end by construction.
      if (list.length > 0) {
        followBottomRef.current = true; // fresh open always wants the bottom
      }
      setChatLoading(false);
      topLoadReadyAtRef.current = Date.now() + PAGE_GATE_MS;
      const emptyAssistant = list.filter(m => m.role === 'assistant' && !(m.content ?? '').trim()).length;

      // ── Auto-attach (R2 §6.5/§7, user directive): a turn started from the
      // web — or from HERE before a mid-stream switch — keeps generating
      // server-side. An unfinished last assistant record (done:false, R3)
      // means a live stream may exist — attach and LISTEN instead of showing
      // a dead partial. Turns already probed this session are skipped
      // (attachTriedRef) unless detachStream re-armed them on switch-away,
      // and turns the user EXPLICITLY stopped are never resurrected —
      // a stop must stay stopped even if the server task lingers.
      if (
        lastAssistant &&
        lastAssistant.done === false &&
        !lastAssistant.error &&
        !attachTriedRef.current.has(lastAssistant.id) &&
        !stoppedTurnIdsRef.current.has(lastAssistant.id)
      ) {
        void attachLiveStream(lastAssistant.id);
      }
      // Server-truth probe on open (R5 §2 web parity): catches the race the
      // done:false heuristic misses — a task registered AFTER the record we
      // just fetched, or a listener-less running turn whose attach already
      // failed earlier this session. The 30 s poller covers it from here.
      void probeRunningTasks({ reattach: true });
    } catch (e) {
      console.warn('[chat] open chat failed:', e);
      if (seq === openSeqRef.current) {
        setChatLoading(false);
        // Roll back the optimistic header paint — a failed open must leave
        // the PREVIOUS chat's header/mode on screen (same contract as the
        // messages/attachments restore below).
        if (titleRef.current !== prevTitle) {
          titleRef.current = prevTitle;
          setChatTitle(prevTitle);
        }
        if (isAgentModeRef.current !== prevAgentMode) setIsAgentMode(prevAgentMode);
        // Restore the previous conversation — a failed open must not leave
        // the screen empty after the optimistic unrender.
        if (prevMessages.length > 0) {
          // Explicit transfer of the initial budget (mirror of the open swap).
          applyMessages(() => prevMessages);
          setWindowCount(Math.min(prevMessages.length, INITIAL_TAIL));
          setPagedToTopSync(false); // the restore re-parks at the tail
          // Round 40: the restored list also mounts behind the mask.
          armListReveal(Math.min(prevMessages.length, INITIAL_TAIL));
          // Inverted: the repopulated mount starts at offset 0 (the newest
          // end) — the restore lands at the absolute bottom by construction.
          followBottomRef.current = true;
        }
        // Task 39-3: and its draft attachments (cleared only for a
        // different-chat open above).
        if (!sameChat) setAttachments(prevAttachments);
      }
      showErrorToast(e, 'Could not open chat');
    }
  }, [isStreaming, detachStream, applyMessages, ensureModelCatalog, attachLiveStream, armListReveal, probeRunningTasks, setPagedToTopSync, persistBeforeClear]);

  // ── Chat RELOAD (Task 4-b, A6 F3 — full re-fetch + RESET like the web's
  // reload) ──────────────────────────────────────────────────────────────────
  // The composer's left-cluster button used to be an APPEND-ONLY sync
  // (handleSyncChat below — kept for any future caller, currently unmounted
  // from the UI). Task 4-b converts it into a RELOAD button that works like
  // the web's reload: fetchChat + fetchChatMessages + leaf-pick +
  // parent-walk + RESET applyMessages + setWindowCount + armListReveal +
  // auto-attach if lastAssistant.done===false + probeRunningTasks
  // ({reattach:true}).
  //
  // KEY DIFFERENCE from the old sync button: reload is NOT blocked while a
  // stream is live — the whole point is to interrupt a stuck/hung stream and
  // reconnect (a wedged listener has NO other recovery path on mobile while
  // a server-side stream runs). So the FIRST step when a stream IS live is
  // to DETACH the local listener + AbortController + attach-tried
  // (detachStream). The server-side task keeps running; the auto-attach
  // below re-links it.
  //
  // Mirrors handleOpenChat's fetch + leaf-pick + parent-walk + RESET swap,
  // but for the SAME chat (no chat switch): chatId/session/title/model are
  // NOT touched (they are already correct for this chat).
  const [reloading, setReloading] = useState(false);
  const reloadingRef = useRef(false);
  const handleReloadChat = useCallback(async () => {
    const id = chatIdRef.current;
    if (!id || reloadingRef.current) return; // no chat yet / already reloading
    if (chatLoadingRef.current) return; // an open owns the screen right now
    reloadingRef.current = true;
    setReloading(true);
    // DETACH FIRST (the KEY difference from sync): if a stream is live, the
    // reload interrupts the local listener — abort the controller, clear the
    // attach-tried marker on the active turn, settle isStreaming. The
    // server-side task keeps running; the auto-attach below re-links it.
    if (isStreamingRef.current || hasLiveSendTransport()) {
      detachStream();
    }
    // Interleave guards: an open that starts (or completes a chat swap) while
    // this reload's round-trips are in flight owns the screen. (NOT include
    // isStreaming here — we just detached, and a successful auto-attach at
    // the tail would self-trip isStreaming AFTER our work is done.)
    const seq = openSeqRef.current;
    const stale = () =>
      seq !== openSeqRef.current ||
      chatIdRef.current !== id ||
      chatLoadingRef.current;
    try {
      const chat = await fetchChat(id);
      if (stale()) return;
      // V2 protocol resolution: same rule as open — the chat record's own
      // completion_version wins, else the cached global value. A reload may
      // land after a server-side flag flip; the attach path below reads the
      // ref for its v1-only persist decision.
      const recordProtocol =
        chat.completion_version === '1' || chat.completion_version === '2'
          ? chat.completion_version
          : getCachedCompletionProtocol();
      completionVersionRef.current = recordProtocol;
      const cd = chat.chat;
      const map: Record<string, Message> = { ...(cd.history?.messages ?? {}) };
      // Batch-fetch the real content for v2 chats (v1 inline chats answer
      // data:{} — harmless; empty keys skip the call). Failure degrades to
      // stubs/inline (non-fatal). Mirrors handleOpenChat.
      const stubIds = Object.keys(map);
      if (stubIds.length > 0) {
        try {
          const data = await fetchChatMessages(id, stubIds);
          if (stale()) return;
          Object.assign(map, data);
        } catch (e) {
          console.warn('[chat] reload messages batch failed (continuing with stubs/inline):', e);
        }
      }
      // Normalize server records.
      for (const k of Object.keys(map)) map[k] = normalizeServerMessage(map[k]);
      let list: Message[] = [];
      // Leaf pick — web `_ne` PARITY (mirror handleOpenChat): max-timestamp
      // message wins, ties prefer the assistant turn; the record's currentId
      // is only a FALLBACK.
      let tsLeafId: string | null = null;
      let tsLeafTs = 0;
      let tsLeafRole = '';
      for (const [mid, m] of Object.entries(map)) {
        const t = typeof m.timestamp === 'number' ? m.timestamp : 0;
        if (t > tsLeafTs || (t > 0 && t === tsLeafTs && m.role === 'assistant' && tsLeafRole !== 'assistant')) {
          tsLeafTs = t;
          tsLeafId = mid;
          tsLeafRole = m.role;
        }
      }
      let cur: string | null =
        (tsLeafId && map[tsLeafId] ? tsLeafId : null) ??
        cd.history?.currentId ??
        cd.currentId ??
        cd.messages?.[cd.messages.length - 1]?.id ??
        null;
      if ((!cur || !map[cur]) && Object.keys(map).length > 0) {
        const idSet = new Set(Object.keys(map));
        const referenced = new Set(
          Object.values(map)
            .map(m => m.parentId)
            .filter((p): p is string => typeof p === 'string' && idSet.has(p)),
        );
        const leaves = Object.keys(map).filter(mid => !referenced.has(mid));
        if (!cur || !map[cur]) {
          cur = (tsLeafId && leaves.includes(tsLeafId) ? tsLeafId : null) ?? leaves.at(-1) ?? cur;
        }
      }
      if (cur && map[cur]) {
        // Parent walk leaf(newest) → root(oldest); push + reverse = O(n).
        const chain: Message[] = [];
        // Cycle guard (Windows 4017baf — same rationale as the open walk): a
        // corrupt cyclic parentId chain must never hang the reload walk.
        const seen = new Set<string>();
        while (cur && map[cur] && !seen.has(cur)) {
          seen.add(cur);
          chain.push(map[cur]);
          cur = map[cur].parentId;
        }
        chain.reverse();
        list = chain;
      } else {
        list = (cd.messages ?? [])
          .map(normalizeServerMessage)
          .sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
      }
      // Ensure childrenIds chain links are bidirectional.
      list = list.map((m, i) => ({
        ...m,
        childrenIds: m.childrenIds?.length ? m.childrenIds : (i < list.length - 1 ? [list[i + 1].id] : []),
      }));
      // Sub-agent history rehydration (mirror handleOpenChat).
      if (chat.type === 'general_agent' || chat.type === 'intern') {
        try {
          const subRecords = await fetchChatSubagents(chat.id);
          if (stale()) return;
          decorateWithSubagentRecords(list, subRecords);
        } catch (e) {
          console.warn('[chat] reload subagents index fetch failed (non-fatal):', e);
        }
      }
      // THE RESET SWAP — the WHOLE fetched conversation lands in the STORE;
      // the PROVIDER gets a budget of only the newest INITIAL_TAIL rows.
      setPagedToTopSync(false); // the reset re-parks at the tail (open rule)
      applyMessages(() => list);
      // Explicit transfer of the initial budget — queued AFTER the writer's
      // functional update, so it wins, as intended.
      setWindowCount(Math.min(list.length, INITIAL_TAIL));
      // Workspace gate seed — [PEAKING-MODE FIX]: unconditional, same
      // rationale as handleOpenChat (a successfully reloaded chat record
      // PROVES the chat exists server-side) + the store's first-answer
      // signal (idempotent per chat).
      chatHasAnsweredRef.current = true;
      setChatHasAnswered(true);
      markFirstAnswerSeen(chat.id);
      // The swapped history mounts BEHIND the spinner — the mask lifts when
      // every TRANSFERRED row has mounted (or the safety timer).
      armListReveal(Math.min(list.length, INITIAL_TAIL));
      // A reload always wants the newest end.
      if (list.length > 0) {
        followBottomRef.current = true;
      }
      // Paging cooldown for the freshly swapped window.
      topLoadReadyAtRef.current = Date.now() + PAGE_GATE_MS;
      // Auto-attach: an unfinished last assistant record (done:false) means a
      // live stream may exist — FORCE a reconnect (reload's whole point: it
      // just detached the previous listener; clear attachTried so the attach
      // call is not short-circuited, then attach). Stopped turns are NEVER
      // resurrected. Mirrors handleOpenChat's auto-attach + handleSyncChat's
      // FORCED-attach pattern.
      const lastAssistant = [...list].reverse().find(m => m.role === 'assistant');
      let autoAttached = false;
      if (
        lastAssistant &&
        lastAssistant.done === false &&
        !lastAssistant.error &&
        !stoppedTurnIdsRef.current.has(lastAssistant.id)
      ) {
        attachTriedRef.current.delete(lastAssistant.id);
        void attachLiveStream(lastAssistant.id);
        autoAttached = true;
      }
      // Server-truth probe on reload (mirror handleOpenChat).
      void probeRunningTasks({ reattach: true });
      // Feedback toasts.
      if (autoAttached) {
        showToast({
          variant: 'accent',
          label: 'Chat reloaded',
          description: 'Connected to the ongoing stream.',
        });
      } else {
        showToast({ variant: 'success', label: 'Chat reloaded' });
      }
    } catch (e) {
      console.warn('[chat] reload chat failed:', e);
      showErrorToast(e, 'Could not reload chat');
    } finally {
      reloadingRef.current = false;
      setReloading(false);
    }
  }, [applyMessages, armListReveal, attachLiveStream, probeRunningTasks, detachStream, hasLiveSendTransport, setPagedToTopSync]);

  // ── Manual SYNC (Round 45, user spec 2026-09-23) ─────────────────────────
  // When a chat exists the composer's agent/chat toggle used to be REPLACED
  // by a sync button (ChatInputBar). Sync is NOT a reload: it never clears the
  // list, never resets the window/budget, never arms the reveal mask and
  // never touches the scroll position. It renders ONLY the "New" content
  // that is not already in app memory — the already-rendered rows are never
  // paid for again:
  //   1. GET /chats/{id} → the id-stub map (same source as open) + v1
  //      inline records.
  //   2. Batch-fetch full content ONLY for the ids we do NOT have (plus the
  //      local tail — its server record may have progressed while we were
  //      away: done flip / grown content on a turn that finished unobserved).
  //   3. Leaf-pick (max timestamp, ties prefer assistant — the SAME rule as
  //      open) → parent-walk from the newest leaf, STOPPING at the first id
  //      already in local memory (inclusive — that row is the refresh
  //      candidate) → the server-side NEW suffix, oldest→newest.
  //   4. APPEND-ONLY apply: new rows append (their provider rows mount
  //      fresh); a progressed tail row is REPLACED in place (ONE row
  //      re-renders). applyMessages' budget rules handle the window
  //      untouched — following → the tail slides to the new end (native MCP
  //      anchor + the JS follow stick land the view on the new bottom);
  //      browsing → the budget grows without yanking the reader.
  //   5. If the (new) last assistant is an unfinished turn (done:false),
  //      attach to the live server stream — the same guard set as open's
  //      auto-attach — and run the server-truth running-task probe.
  //
  // NOTE (Task 4-b / A6 F3): this function is currently NOT wired to any UI —
  // the composer's left-cluster button was converted into a RELOAD button
  // (handleReloadChat above). Kept here as a documented append-only sync
  // helper in case a future caller wants a non-resetting delta fetch.
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const handleSyncChat = useCallback(async () => {
    const id = chatIdRef.current;
    if (!id || syncingRef.current) return; // no chat yet / already syncing
    if (chatLoadingRef.current) return; // an open owns the screen right now
    if (isStreamingRef.current || abortControllerRef.current !== null || quietCloseTimerRef.current !== null) {
      // USER DIRECTIVE (2026-09-23): the sync button is DISABLED the whole
      // time the app is streaming — the live listener (own turn, an attach
      // stream, a pending quiet-close re-attach) IS the sync: memory is fed
      // as tokens arrive and history cannot advance past the active turn,
      // so there is nothing to fetch and no feedback is owed. This branch
      // is defense-in-depth for edge states the `isStreaming` prop may not
      // cover (attach mid-teardown); the button itself never fires here.
      return;
    }
    syncingRef.current = true;
    setSyncing(true);
    // Interleave guards: an open that starts (or completes a chat swap)
    // while this sync's network round-trips are in flight owns the screen —
    // drop the sync silently instead of racing its writes. isStreamingRef
    // covers the SEND race: handleSend appends its user row and flips the
    // streaming ref in ONE synchronous block (before its first await), so a
    // send that lands mid-sync is always visible here — without this guard
    // the sync's older server rows would append AFTER the just-sent local
    // row (wrong display order, persists until reopen). Dropped data is
    // harmless: the next sync/open re-fetches it (and the send's own turn
    // becomes the newest branch — leaf-pick semantics keep that consistent).
    const seq = openSeqRef.current;
    const stale = () =>
      seq !== openSeqRef.current ||
      chatIdRef.current !== id ||
      chatLoadingRef.current ||
      isStreamingRef.current;
    try {
      const chat = await fetchChat(id);
      if (stale()) return;
      const cd = chat.chat;
      // Server map: v2 stubs (history.messages) + v1 inline records.
      const map: Record<string, Message> = { ...(cd.history?.messages ?? {}) };
      for (const m of cd.messages ?? []) map[m.id] = m;
      const local = messagesRef.current;
      const localIds = new Set(local.map(m => m.id));
      const localTailId = local.length ? local[local.length - 1].id : null;
      // Full content for exactly what we need: unknown ids + the local tail
      // (refresh candidate). The store is the FULL conversation, so unknown
      // ids are genuinely-new server rows — the want-list stays tiny.
      const want: string[] = [];
      for (const k of Object.keys(map)) {
        if (!localIds.has(k) || k === localTailId) want.push(k);
      }
      let batchFailed = false;
      if (want.length > 0) {
        try {
          const data = await fetchChatMessages(id, want);
          if (stale()) return;
          Object.assign(map, data);
        } catch (e) {
          batchFailed = true;
          console.warn('[chat] sync message batch failed:', e);
        }
      }
      if (batchFailed) throw new Error('message batch failed');
      for (const k of Object.keys(map)) map[k] = normalizeServerMessage(map[k]);
      if (Object.keys(map).length === 0) {
        showToast({ variant: 'default', label: 'Chat is up to date' });
        return;
      }
      // Leaf pick — the open rule (max timestamp, ties prefer assistant).
      let leaf: string | null = null;
      let leafTs = 0;
      let leafRole = '';
      for (const [mid, m] of Object.entries(map)) {
        const t = typeof m.timestamp === 'number' ? m.timestamp : 0;
        if (t > leafTs || (t > 0 && t === leafTs && m.role === 'assistant' && leafRole !== 'assistant')) {
          leafTs = t;
          leaf = mid;
          leafRole = m.role;
        }
      }
      // Parent-walk from the newest leaf, stopping at the FIRST id already
      // in local memory (inclusive). Leaf itself local → suffix is just the
      // refresh candidate; nothing new.
      const suffix: Message[] = [];
      let cur: string | null = leaf && map[leaf] ? leaf : null;
      // Cycle guard (Windows 4017baf — same rationale as the open walk): a
      // corrupt cyclic parentId chain must never hang the sync merge.
      const seen = new Set<string>();
      while (cur && map[cur] && !seen.has(cur)) {
        seen.add(cur);
        const msg = map[cur];
        suffix.push(msg);
        if (cur !== leaf && localIds.has(cur)) break;
        cur = typeof msg.parentId === 'string' ? msg.parentId : null;
      }
      suffix.reverse(); // oldest → newest
      // Refresh candidates: local rows whose server record progressed. Only
      // the tail can actually change server-side (historical rows are
      // immutable) — a same-length in-place replace re-renders ONE row.
      const replacements: Message[] = [];
      for (const m of suffix) {
        if (!localIds.has(m.id)) continue;
        const localMsg = local.find(x => x.id === m.id);
        if (!localMsg) continue;
        const progressed =
          m.done !== localMsg.done ||
          (m.content ?? '') !== (localMsg.content ?? '') ||
          (m.content_blocks?.length ?? 0) !== (localMsg.content_blocks?.length ?? 0) ||
          (m.thinkingContent ?? '') !== (localMsg.thinkingContent ?? '');
        if (progressed) replacements.push(m);
      }
      // New rows: suffix entries not in local memory. Stub-only rows (no
      // content signal at all — the batch response omitted them) are
      // skipped: appending an empty row is worse than leaving it for the
      // next sync/open.
      const contentful = (m: Message) =>
        !!(m.content ?? '') || !!(m.content_blocks?.length) || !!(m.files?.length) || !!m.error;
      let appended = suffix.filter(m => !localIds.has(m.id) && contentful(m));
      // childrenIds chain links for the appended slice (mirror of open).
      appended = appended.map((m, i) => ({
        ...m,
        childrenIds: m.childrenIds?.length ? m.childrenIds : (i < appended.length - 1 ? [appended[i + 1].id] : []),
      }));
      // Agent chats: rehydrate sub-agent transcripts onto the fetched rows
      // (display enrichment only — failure is non-fatal, same as open).
      if (
        (chat.type === 'general_agent' || chat.type === 'intern') &&
        (appended.length > 0 || replacements.length > 0)
      ) {
        try {
          const subRecords = await fetchChatSubagents(id);
          if (stale()) return;
          decorateWithSubagentRecords([...appended, ...replacements], subRecords);
        } catch (e) {
          console.warn('[chat] sync subagents fetch failed (non-fatal):', e);
        }
      }
      // APPEND-ONLY apply — the whole point: rows already on screen keep
      // their object identities and NEVER re-mount.
      if (appended.length > 0 || replacements.length > 0) {
        applyMessages(prev => {
          const rep = new Map(replacements.map(m => [m.id, m]));
          const base = prev.map(m => rep.get(m.id) ?? m);
          const have = new Set(base.map(m => m.id));
          return [...base, ...appended.filter(m => !have.has(m.id))];
        });
      }
      // Live-stream connect: an unfinished last assistant (after the apply)
      // means a server turn is ongoing — ATTACH to the live stream.
      //
      // Round 46 (user: "the sync adds messages but does not reconnect the
      // app with the ongoing stream"): the tail record was JUST fetched from
      // the server — done:false IS current server truth, fresher than any
      // stale attachTried entry (a failed/dead attempt from open or an
      // earlier session this chat). A MANUAL sync is an explicit reconnect
      // request, so the attach is FORCED: the attachTried entry is deleted
      // first (the same re-arm the running-task poller does) and the
      // listener attaches. The old fall-through-to-the-probe behavior
      // silently depended on /api/tasks/running listing the chat — when that
      // endpoint lagged or 403'd, the toast promised "Reconnecting…" and
      // nothing ever listened. A genuinely dead turn still fails fast and
      // harmlessly (the continue call answers an in-stream 404 → onError →
      // isStreaming settles, no scary toast) and the next sync retries.
      //
      // Defense-in-depth gate: this block runs synchronously after the last
      // stale() check, so no send can interleave HERE — but if a future edit
      // adds an await between the apply and the attach, a live stream could
      // own the tail by then. The gate keeps a double listener structurally
      // impossible and the toast honest (a live send's stream is the show).
      const addedN = appended.length;
      const updatedN = replacements.length;
      if (isStreamingRef.current) {
        if (addedN > 0) {
          showToast({ variant: 'success', label: `Synced ${addedN} new message${addedN === 1 ? '' : 's'}` });
        }
        return; // finally still resets the syncing flags
      }
      const mergedTail = [...messagesRef.current].reverse().find(m => m.role === 'assistant');
      const streamPending =
        !!mergedTail &&
        mergedTail.done === false &&
        !mergedTail.error &&
        !stoppedTurnIdsRef.current.has(mergedTail.id);
      if (streamPending) {
        attachTriedRef.current.delete(mergedTail!.id);
        void attachLiveStream(mergedTail!.id);
      }
      // Server-truth probe still runs: it feeds runningChatIdsRef (the send
      // guard) and catches the done-true/task-running race the record can
      // miss. If the forced attach already started, its isStreaming flip
      // makes the probe's own re-attach branch a no-op — no double listener.
      void probeRunningTasks({ reattach: true });
      // Feedback (toast-only — sync must never disturb the scroll).
      if (streamPending) {
        showToast({
          variant: 'accent',
          label: 'Connected to the ongoing stream',
          description: addedN > 0
            ? `Loaded ${addedN} new message${addedN === 1 ? '' : 's'}.`
            : 'Live content will stream in.',
        });
      } else if (addedN > 0) {
        showToast({
          variant: 'success',
          label: `Synced ${addedN} new message${addedN === 1 ? '' : 's'}`,
          ...(updatedN > 0 ? { description: 'Updated the latest message.' } : {}),
        });
      } else if (updatedN > 0) {
        showToast({ variant: 'success', label: 'Updated the latest message' });
      } else {
        showToast({ variant: 'default', label: 'Chat is up to date' });
      }
    } catch (e) {
      console.warn('[chat] sync failed:', e);
      showErrorToast(e, 'Could not sync chat');
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [applyMessages, attachLiveStream, probeRunningTasks]);

  // Amplify ProjectSidebar empty-chat guard: reset in place, never push a
  // second empty chat; no-op when the current chat is already empty.
  const handleNewChat = useCallback(() => {
    // CHAT-SWITCH-MID-STREAM FIX (2026-09-27): capture the optimistic turn
    // BEFORE detachStream() nulls chatIdRef + applyMessages(() => []) throws
    // it away. The server-side task keeps running; on return, fetchChat
    // will show the persisted optimistic turn and probeRunningTasks's
    // lost-bubble-recovery re-links the live stream. Without this, the
    // optimistic user message + empty assistant bubble vanished from BOTH
    // local memory and the server record — the "bricking" symptom.
    const capturedChatId = chatIdRef.current;
    const capturedMessages = messagesRef.current.length > 0 ? [...messagesRef.current] : [];
    const capturedTitle = titleRef.current;
    const capturedModel = modelRef.current;
    const hadLiveTurn =
      !!capturedChatId &&
      capturedMessages.length > 0 &&
      (isStreamingRef.current || abortControllerRef.current !== null || quietCloseTimerRef.current !== null);
    // Streaming never blocks a new chat (same mid-stream detach contract as
    // handleOpenChat): the turn keeps generating server-side and can be
    // re-attached from the drawer later.
    detachStream();
    if (capturedMessages.length === 0 && !capturedChatId) return;
    if (hadLiveTurn) {
      persistBeforeClear(capturedChatId!, capturedMessages, capturedTitle, capturedModel);
    }
    chatIdRef.current = null;
    setChatId(null);
    setSessionId(null);
    titleRef.current = 'New Chat';
    setChatTitle('New Chat');
    applyMessages(() => []);
    setWindowCount(0);
    setPagedToTopSync(false);
    armListReveal(0);
    setChatLoading(false);
    chatHasAnsweredRef.current = false;
    setChatHasAnswered(false);
    // Task 39-3: a new chat = a new draft — attachments do not carry over
    // (web clears on chat switch/new chat). [WAVE63-analog / P-15] the
    // dropped draft chips' local cache copies are reclaimed (desktop
    // releaseAttachmentBlobUrls at the same site, ChatScreen.tsx:2561-2562).
    releaseAttachmentCacheFiles(attachmentsRef.current);
    setAttachments([]);
    // Default to agent mode for fresh chat (Windows c8269db parity —
    // ChatScreen.tsx:2564-2567 re-forces agent mode at this exact boundary;
    // the mobile used to keep the last-used mode).
    setIsAgentMode(true);
    isAgentModeRef.current = true;
    // Fresh chat — restore the mode's remembered model (lib/model-prefs).
    void applyModelPreference('agent');
  }, [detachStream, applyMessages, applyModelPreference, armListReveal, setPagedToTopSync, persistBeforeClear]);

  // Task 39-3 (39-2 wiring): sessionEpoch bumps on boot/signIn/signOut/
  // switchAccount. The FIRST epoch after mount is the baseline — any LATER
  // change means the identity changed under this screen, so reset it to a
  // fresh state (the same resets handleNewChat does, plus closing the
  // drawer and dropping any captcha-parked turn — a parked turn must never
  // retry under a different account's chat_id/token). No navigation.
  const sessionEpochRef = useRef<number | null>(null);
  useEffect(() => {
    if (sessionEpochRef.current === null) {
      sessionEpochRef.current = sessionEpoch;
      return;
    }
    if (sessionEpochRef.current === sessionEpoch) return;
    sessionEpochRef.current = sessionEpoch;
    detachStream(); // abort + block-pipeline/attach-retry hygiene in one call
    openSeqRef.current += 1; // invalidate any in-flight chat open
    chatIdRef.current = null;
    setChatId(null);
    setSessionId(null);
    titleRef.current = 'New Chat';
    setChatTitle('New Chat');
    applyMessages(() => []);
    setWindowCount(0);
    setPagedToTopSync(false);
    armListReveal(0);
    setChatLoading(false);
    setIsStreaming(false);
    // [WAVE63-analog / P-15] identity-reset drops the draft chips forever —
    // reclaim their local cache copies (desktop ChatScreen.tsx:2596-2597).
    releaseAttachmentCacheFiles(attachmentsRef.current);
    setAttachments([]);
    // Default to agent mode for fresh chat (Windows identity-change parity,
    // ChatScreen.tsx:2599-2602 — the epoch reset re-forces agent mode; the
    // app-store deliberately does NOT reset agentMode, the remounted screen
    // re-asserts it at this exact point).
    setIsAgentMode(true);
    isAgentModeRef.current = true;
    chatHasAnsweredRef.current = false;
    setChatHasAnswered(false);
    // 100%-detection hygiene: nothing carries across identities — the old
    // account's running tasks and stopped turns are not this account's.
    runningChatIdsRef.current = new Set();
    runningTasksKnownRef.current = false;
    stoppedTurnIdsRef.current.clear();
    activeTurnAssistantIdRef.current = null;
    watchdogAbortForRef.current = null;
    // Captcha park hygiene: nothing may stay parked across an identity swap.
    captchaTurnRef.current = null;
    clearCaptchaFallback();
    clearBusyRetry(); // a pending busy-resend must never fire under the new account
    setCaptchaVisible(false);
    setCaptchaFullscreen(false);
    historyDrawerRef.current?.close();
    // Fresh identity = fresh chat — restore the agent mode's remembered
    // model (desktop ChatScreen.tsx:2611, the epoch-reset tail).
    void applyModelPreference('agent');
  }, [sessionEpoch, detachStream, applyMessages, applyModelPreference, clearCaptchaFallback, clearBusyRetry, armListReveal, setIsStreaming, setPagedToTopSync]);

  // Post-stream persistence (review 3-f P0): the z.ai server chat MUST be
  // updated after every turn. Timestamps use unix SECONDS per R3 §2.6.
  // Serialized via persistChainRef (review 4-a B3): two concurrent full-
  // replace writes could otherwise land out of order and wipe the newest turn.
  const persistChainRef = useRef<Promise<void>>(Promise.resolve());
  // FIX D: fire the GET /api/v1/chats/{id} ownership probe exactly once —
  // after the FIRST updateChat 401 — to distinguish chat-record ownership
  // divergence from an endpoint-level gate (see TODO in persistTurn).
  const updateChatProbeDoneRef = useRef(false);
  const persistTurn = useCallback(async (capture?: { chatId?: string; protocol?: CompletionProtocol }) => {
    const run = async () => {
      // WRONG-CHAT WRITE RACE FIX (worklog R8 gap 2): a detached runStream
      // can settle 'completed' AFTER the user switched to another chat —
      // chatIdRef then points at the NEW chat while messagesRef holds the
      // NEW chat's rows. The callers that own a spec pass its chatId + the
      // protocol captured at send time; bare calls (same-chat paths) keep
      // the live refs.
      const activeChatId = capture?.chatId ?? chatIdRef.current;
      if (!activeChatId) return;
      // STILL-ON-CHAT GUARD (A3 F6 — Windows ChatScreen.tsx:1335-1336, the
      // v1 wrong-chat persist window): a spec-carrying settle that resolves
      // AFTER the user switched chats must NOT write — messagesRef now holds
      // the NEW chat's rows and this full-replace would persist them into the
      // OLD chat's record. The switch-away already persisted its captured
      // snapshot via persistBeforeClear; skip here instead. Bare calls (no
      // capture) are same-chat paths by construction and keep the live refs.
      if (capture?.chatId && chatIdRef.current !== capture.chatId) {
        console.log('[chat] persistTurn skipped: user left the chat before the turn settled');
        return;
      }
      const msgs = messagesRef.current;
      if (msgs.length === 0) return;

      // ── V2 PERSIST GATE (2026-09-27, worklog R3/R4/R9 — THE root-cause fix) ──
      // The z.ai server rolled out completion_version "2": the server is the
      // SOLE content owner for v2 chats. The web NEVER full-replaces content
      // for them (bundle `vr` gate: `completion_version !== "2"`), and there
      // is no switch-away or unload persist at all. Our old full-replace
      // here was the off-contract write behind the "updateChat 401
      // permission family", the clobbered server rows (done:false leaf → the
      // web's an() re-attach loop = "streaming forever" bricking) and the
      // last-message-vanishing-on-re-entry. The turn's rows are written by
      // the server task itself (anchored on current_user_message_id); the
      // title lives in the record (scheduleTitleSync re-reads it).
      if ((capture?.protocol ?? completionVersionRef.current) === '2') {
        console.log('[chat] persistTurn skipped: completion_version 2 (server-owned persistence)');
        return;
      }

      const history: Record<string, Message> = {};
      for (const m of msgs) history[m.id] = m;
      const last = msgs[msgs.length - 1];
      // Write-back leaf = max-timestamp message of the map being written
      // (web `_ne` parity). Normally the display tail; a stale display list
      // must never cement a stale currentId server-side.
      let writeLeafId = last.id;
      let writeLeafTs = typeof last.timestamp === 'number' ? last.timestamp : 0;
      let writeLeafRole = last.role;
      for (const m of msgs) {
        const t = typeof m.timestamp === 'number' ? m.timestamp : 0;
        if (t > writeLeafTs || (t > 0 && t === writeLeafTs && m.role === 'assistant' && writeLeafRole !== 'assistant')) {
          writeLeafTs = t;
          writeLeafId = m.id;
          writeLeafRole = m.role;
        }
      }

      // Title-clobber guard: persistTurn is a FULL-REPLACE write. When our
      // title is still the default, the server's background title generation
      // may have already produced the real name — fetch-merge it so we don't
      // write 'New Chat' over it (R2 §5.4: the title lives server-side; the
      // web reads it back from the record). Best-effort: keep the default on
      // a failed read (e.g. the unresolved updateChat-401 permission family).
      let writeTitle = titleRef.current;
      if (writeTitle === 'New Chat') {
        try {
          const rec = await fetchChat(activeChatId);
          const serverTitle = (rec.title || '').trim();
          if (serverTitle && serverTitle !== 'New Chat') {
            writeTitle = serverTitle;
            titleRef.current = serverTitle;
            setChatTitle(serverTitle);
          }
        } catch {
          // record unreadable — proceed with what we have
        }
      }

      try {
        await updateChat(activeChatId, {
          title: writeTitle,
          models: [modelRef.current],
          messages: msgs,
          params: {},
          currentId: writeLeafId,
          history: { currentId: writeLeafId, messages: history },
          files: [],
        });
      } catch (e) {
        // Non-fatal: turn stays on-device for this session; next turn retries.
        // FIX 4 (diagnostics only — the request itself is unchanged): api.request
        // collapses non-2xx to a translated message; it now also attaches
        // .status/.body, so the updateChat permission rejection seen on device
        // ("You do not have permission to access this resource") can be
        // classified (401 vs 403 vs role gate) from logs.
        const status = (e as { status?: unknown } | null)?.status;
        const rawBody = (e as { body?: unknown } | null)?.body;
        const bodyText =
          typeof rawBody === 'string' ? rawBody : rawBody != null ? JSON.stringify(rawBody) : '';
        console.warn(
          `[chat] updateChat failed: status ${String(status ?? 'unknown')} body ${bodyText.slice(0, 200)}` +
            ` (${e instanceof Error ? e.message : String(e)})`,
        );
        // FIX D (updateChat 401): request construction of createChat (200) vs
        // updateChat (401) is identical in lib/api.ts request() — same
        // CHAT_BASE, method POST, auth:true ⇒ same Bearer token from the same
        // getToken(), same Content-Type; only the path differs (/new vs
        // /{id}) and both bodies are `{ chat: ... }`. Nothing to fix there,
        // so probe the chat record once to classify the rejection: a 200 here
        // means the chat IS readable by this token (endpoint-level POST gate
        // / method+path contract) while a 401/403 means the record is not
        // accessible to this identity (ownership divergence — e.g. native
        // token vs engine-page session).
        // TODO(chat-401): classify from the probe status on next device run —
        // do NOT change endpoints (Task 12 constraint).
        if (status === 401 && !updateChatProbeDoneRef.current) {
          updateChatProbeDoneRef.current = true;
        }
        showErrorToast(e, 'Could not save chat history');
      }
    };
    persistChainRef.current = persistChainRef.current.then(run).catch(() => {});
    await persistChainRef.current;
  }, []);

  /** Everything needed to re-run a turn's stream (captcha retry path). */
  interface TurnSpec {
    activeChatId: string;
    activeSessionId: string;
    activeModel: string;
    text: string;
    /** The WIRE content — text + the file-fallback note (lib/file-fallback.ts).
     *  Rides the completions body (both v1/v2 paths), the signature_prompt
     *  (R2 §2: the signed string must be the outgoing content) and the
     *  persisted/echoed user row. `text` stays the ORIGINAL draft so the
     *  rollback restore puts the clean text back into the composer. */
    wireText: string;
    /** Task 39-3: the turn's uploaded files (R6 FileItem wire mapping) —
     *  carried into the completions body AND the user message record. */
    files: MessageFile[];
    /** Task 39-3 (THE FIX): the ORIGINAL composer chips behind `files` —
     *  rollbackFailedTurn puts these back into the composer so a failed
     *  send (model capacity limit etc.) no longer loses the picked files. */
    composerAttachments: ComposerAttachment[];
    userMsgId: string;
    userMsgParentId: string | null;
    assistantId: string;
    /** The prebuilt EMPTY assistant bubble (deferred mount — see
     *  handleSend). runStream mounts it on the FIRST sign of stream life
     *  (user: "show the messages only if there is messages, don't try to
     *  force it") — a busy model that never delivers data leaves NO empty
     *  bubble in the list. */
    assistantMsg: Message;
    agentMode: boolean;
    cfg: ChatConfig;
    /** [WAVE69/70-PORT] the composer's plugin selection at SEND time —
     *  rides the completions body as plugin_refs (web ChatPage ha[2];
     *  captured here so retries re-send the SAME selection). */
    pluginRefs: string[];
    /** FIX B: whether the attempt being retried carried captcha_verify_param.
     * §19.16 id-reuse parity applies ONLY to a param-carrying rejection (the
     * web's retry spreads the SAME payload because the web never sends
     * token-less). A token-less attempt regenerates turn ids before the
     * verified retry (Task 11 hypothesis #1: half-registered server state). */
    sentWithParam: boolean;
    /** WEB PARITY (2026-09-25): true when this is the chat's FIRST turn —
     * the web sends `background_tasks` on turn 1 only (wire gate
     * `Os.length==1 || (2 && system+user)`); later turns never carry it. */
    isFirstTurn: boolean;
    /** [WAVE47] true when THIS send created the chat (captured in handleSend
     *  before the createChat branch). A busy-class failure of a chat-creating
     *  turn means the chat NEVER landed server-side, so its retries start
     *  FRESH chats (scheduleBusyRetry's new-chat path) and a terminal
     *  rollback unbinds the dead id (rollbackFailedTurn). */
    createdChat?: boolean;
    /** [WAVE47] true when the spec was parked by the BUSY retry path (the
     *  mint failed mid-retry): the parked retry must recreate the chat too —
     *  nothing reached the server since the busy rejection. An IN-STREAM
     *  captcha park keeps the same id (the server accepted it before
     *  challenging). */
    parkedFromBusy?: boolean;
    /** [WAVE64-askUser] INTERRUPT-RESUME TURN — set when this send answers a
     *  parked AskUserQuestion (the web composer contract): the body carries
     *  text "_" + extra.interrupt_resume {message_id, tool_call_id,
     *  resume_type, payload, skip}; the server rewrites the pending tool
     *  call's result server-side and continues the SAME assistant row.
     *  resumeSeedBlocks seeds the accumulator from the parked message so the
     *  continuation appends after the question card instead of replacing it. */
    interruptResume?: AskUserResume;
    resumeSeedBlocks?: ContentBlock[];
  }

  /**
   * FIX B: mint a fresh turn-id pair for a verified retry after a token-less
   * attempt. The optimistic UI bubbles are remapped IN LOCKSTEP — the user
   * bubble IS spec.userMsgId and the streaming assistant bubble IS
   * spec.assistantId (runStream's onToken/onStatus/onDone map by
   * spec.assistantId; persistTurn writes messagesRef verbatim) — so the
   * remap rewrites both bubbles plus every id reference around them:
   * user.childrenIds → new assistantId, assistant.parentId → new userMsgId,
   * and the previous leaf's back-link → new userMsgId. Without the remap the
   * retried stream would render into detached ids and the request history
   * would double-include the local user message.
   */
  const regenerateTurnIds = useCallback((spec: TurnSpec): TurnSpec => {
    const newUserMsgId = uuidv4();
    const newAssistantId = uuidv4();
    applyMessages(prev => prev.map(m => {
      if (m.id === spec.userMsgId) {
        return {
          ...m,
          id: newUserMsgId,
          childrenIds: m.childrenIds.map(c => (c === spec.assistantId ? newAssistantId : c)),
        };
      }
      if (m.id === spec.assistantId) {
        return { ...m, id: newAssistantId, parentId: newUserMsgId };
      }
      if (m.childrenIds.includes(spec.userMsgId)) {
        // Previous leaf back-linked to the old user id in handleSend.
        return {
          ...m,
          childrenIds: m.childrenIds.map(c => (c === spec.userMsgId ? newUserMsgId : c)),
        };
      }
      return m;
    }));
    // The deferred assistant bubble rides the spec — remap its ids in
    // lockstep so the retried attempt mounts it under the NEW id.
    return {
      ...spec,
      userMsgId: newUserMsgId,
      assistantId: newAssistantId,
      assistantMsg: { ...spec.assistantMsg, id: newAssistantId, parentId: newUserMsgId },
    };
  }, [applyMessages]);

  /**
   * Limit-class failure rollback (R2 §6.3 web parity). For
   * MODEL_CONCURRENCY_LIMIT / 429 / usage-limit failures the model never ran
   * — the message was NOT sent. The web restores the user input to the chat
   * box; we additionally remove the optimistic bubbles so the chat shows
   * exactly the pre-send state:
   *   1. remove the user + assistant bubbles,
   *   2. re-sever the previous leaf's childrenIds back-link to the removed
   *      user message,
   *   3. put the text back into the composer (focused, one-tap retry),
   *   4. put the attachments back too (Task 39-3, user: "when I picked
   *      files, tried to sent, hit model capacity limit. So all the picked
   *      files got cleared. This is very annoying" — the spec kept the
   *      ORIGINAL chips, so the restore includes upload results),
   *   5. toast explaining why (copy per limit kind).
   * persistTurn is NOT called for the removed turn — the post-abort settle
   * path persists the rolled-back (previous) message list, which is correct.
   */
  const rollbackFailedTurn = useCallback((spec: TurnSpec, kind: LimitKind | 'ongoing', serverMessage: string) => {
    applyMessages(prev =>
      prev
        .filter(m => m.id !== spec.userMsgId && m.id !== spec.assistantId)
        .map(m =>
          m.childrenIds.includes(spec.userMsgId)
            ? { ...m, childrenIds: m.childrenIds.filter(c => c !== spec.userMsgId) }
            : m,
        ),
    );
    // RC3 clamp is now atomic inside applyMessages (the single writer) — a
    // shrunken list can never keep a stale budget past its end.
    // Restore the unsent text AND its files into the composer (web: "restore
    // user input to chat box") and focus it so a retry is one tap away.
    inputBarRef.current?.setText(spec.text);
    inputBarRef.current?.setAttachments(spec.composerAttachments);
    inputBarRef.current?.focus();
    // Toast copy per limit kind — the server's own localized detail (e.g.
    // "Model is currently at capacity. Please try again later or switch to
    // another model." / "wait an hour" usage-limit text) leads when present.
    const detail = (serverMessage || '').trim();
    const hadFiles = spec.composerAttachments.length > 0;
    const meta =
      kind === 'concurrency'
        ? { label: 'Model is busy', hint: 'Try again in a moment or switch to another model.' }
        : kind === 'rate'
          ? { label: 'Rate limit reached', hint: 'Wait a moment and try again.' }
          : kind === 'ongoing'
            ? { label: 'A response is still running', hint: 'This message was not sent — it is back in the input. Wait for the running response to finish (or stop it) and send again.' }
            : { label: 'Usage limit reached', hint: 'The limit usually resets within an hour.' };
    showToast({
      variant: 'warning',
      label: meta.label,
      description:
        `${detail ? `${detail} ` : ''}Your message${hadFiles ? ' and files' : ''} ` +
        `${hadFiles ? 'were' : 'was'} put back in the input. ${meta.hint}`,
      duration: 7000,
    });
    // [WAVE47] DEAD-CHAT UNBIND: this rollback ended a chat-CREATING episode
    // (kind !== 'ongoing' — the ongoing class means the chat is ALIVE with
    // another running turn). The chat never landed server-side ("chat is not
    // accessible to you"), so the binding must reset — the next manual send
    // then starts a FRESH chat (web parity: cancel → back to z.ai → step 1),
    // never a resend into the dead id. Best-effort: drop the dead record
    // from the history list too (its only row is our user stub).
    if (spec.createdChat && kind !== 'ongoing' && chatIdRef.current === spec.activeChatId) {
      chatIdRef.current = null;
      setChatId(null);
      setSessionId(null);
      chatHasAnsweredRef.current = false;
      setChatHasAnswered(false);
      historyDrawerRef.current?.refresh();
      void deleteChat(spec.activeChatId)
        .then(() => historyDrawerRef.current?.refresh())
        .catch(() => { /* best-effort — the record may never have landed */ });
    }
  }, [applyMessages, setChatId, setSessionId, setChatHasAnswered]);

  /**
   * Errors are TOAST-ONLY (user directive): the toast carries the failure —
   * the chat never shows error cards or [Error: …] markers. Terminal
   * failure of a turn:
   *   - assistant bubble HAS content (stream died mid-answer) → keep the
   *     partial answer as the visible outcome, mark done;
   *   - assistant bubble is EMPTY → remove it entirely (and unlink it from
   *     its user message's childrenIds) — the chat shows the user message
   *     only; the toast carries the error.
   */
  const discardFailedAssistant = useCallback((assistantId: string) => {
    applyMessages(prev => {
      const target = prev.find(m => m.id === assistantId);
      if (!target) return prev;
      if (target.content.trim().length > 0) {
        return prev.map(m => (m.id === assistantId ? { ...m, done: true } : m));
      }
      return prev
        .filter(m => m.id !== assistantId)
        .map(m =>
          m.childrenIds.includes(assistantId)
            ? { ...m, childrenIds: m.childrenIds.filter(c => c !== assistantId) }
            : m,
        );
    });
    // RC3 clamp after the shrink — atomic inside applyMessages now.
  }, [applyMessages]);

  /** Does the turn's assistant bubble already carry rendered content? A
   *  model-busy rejection never produces any (the model never ran), so a
   *  non-empty bubble means the failure is NOT a clean busy — no auto-retry. */
  const turnHasAssistantContent = useCallback((assistantId: string): boolean => {
    const m = messagesRef.current.find(x => x.id === assistantId);
    return !!m && ((m.content ?? '').trim().length > 0 || (m.content_blocks?.length ?? 0) > 0);
  }, []);

  /**
   * [WAVE47] FRESH-CHAT RESEND support (Windows ChatScreen's onRecreateChat,
   * inlined — the engine lives in this component, no hook indirection
   * needed): a chat-creating turn's retry NEVER rides the dead chat id (the
   * server never landed the record — its own answer is "chat is not
   * accessible to you"). Recreate the chat with the SAME user-stub payload
   * as handleSend (the optimistic user bubble keeps its id — the model never
   * ran), re-point the screen at the fresh record, and best-effort delete
   * the dead one so the history list doesn't fill with corpses. Returns the
   * fresh chat id, or null when creation failed (callers roll the turn
   * back).
   */
  const recreateChatForRetry = useCallback(async (spec: TurnSpec): Promise<string | null> => {
    const userMsg = messagesRef.current.find(m => m.id === spec.userMsgId && m.role === 'user');
    if (!userMsg) {
      console.warn('[chat][recreateChatForRetry] user bubble not found for the fresh-chat retry:', spec.userMsgId);
      return null;
    }
    try {
      const chat = await createChat({
        title: 'New Chat',
        models: [spec.activeModel],
        messages: [],
        params: {},
        currentId: userMsg.id,
        history: {
          currentId: userMsg.id,
          messages: {
            [userMsg.id]: {
              id: userMsg.id,
              parentId: userMsg.parentId,
              childrenIds: userMsg.childrenIds,
              role: 'user',
              content: userMsg.content,
              timestamp: userMsg.timestamp,
              models: [spec.activeModel],
              ...(spec.files.length > 0 ? { files: spec.files } : {}),
            },
          },
        },
        files: [],
        // V2 PARITY (web `rr`, worklog R10): the web always rides
        // message_version: 1 on /chats/new (the server-side storage-row
        // version marker).
        message_version: 1,
        ...(spec.agentMode
          ? { type: 'general_agent', flags: [spec.cfg.agentScene], timestamp: Date.now() }
          : { type: 'default', timestamp: Date.now() }),
      });
      chatIdRef.current = chat.id;
      setChatId(chat.id);
      setSessionId(chat.id);
      // V2 protocol resolution for the NEW record: per-chat field ?? the
      // global config (the server stamps new chats per its rollout flag).
      completionVersionRef.current =
        chat.completion_version === '1' || chat.completion_version === '2'
          ? chat.completion_version
          : getCachedCompletionProtocol();
      historyDrawerRef.current?.refresh();
      // Best-effort corpse cleanup: the dead chat never got an answer (its
      // only row is our user stub); leaving it clutters the history list.
      if (spec.activeChatId && spec.activeChatId !== chat.id) {
        void deleteChat(spec.activeChatId)
          .then(() => historyDrawerRef.current?.refresh())
          .catch(() => { /* best-effort — the record may never have landed */ });
      }
      return chat.id;
    } catch (err) {
      console.error('[chat][recreateChatForRetry] fresh chat creation failed:', err);
      return null;
    }
  }, []);

  /**
   * Busy auto-retry (user spec): "after getting one model busy, it will wait
   * for 10 seconds and resend the message again and again. But this is for
   * the model busy error. If it hits the 1hour wait error then the retry
   * mechanism should stop."
   *
   * Schedules ONE resend of the SAME spec in BUSY_RETRY_DELAY_MS. The turn
   * stays ongoing while waiting: isStreaming stays true (pause button +
   * send-guard hold the chat), the user bubble stays mounted, and the empty
   * assistant bubble of the dead attempt is removed (the retry re-streams
   * into a fresh one under the SAME ids — the model never ran, so id reuse
   * is the web's §19.16 parity, exactly like the captcha retry).
   *
   * Callers: runStream's onLimitHit (kind concurrency/rate) and onError
   * (busy/capacity text without a machine code). The 1-hour class NEVER
   * reaches here — it takes the rollback path, which also calls
   * clearBusyRetry to stop any already-pending resend.
   *
   * 2026-09-26 — the resend is now gated by the RESEND PRE-FLIGHT
   * (resendPreFlight): 'self' → the turn already started server-side →
   * LISTEN, never resend; 'other' → another task runs in this chat → roll
   * back + listen; 'unknown' → re-schedule this retry (self-heals when the
   * probe can answer; a guest 403 is a definitive 'clear', NOT unknown).
   * A busy-class rejection is a no-start proof, so the ONLY double-send
   * risk left is a misreported busy — and the pre-flight catches exactly
   * that by asking the server for the turn's live truth.
   *
   * [WAVE47] a chat-CREATING turn's episode budget is NEW_CHAT_BUSY_RETRY_CAP
   * (the account block, not the bot flag) and every retry STARTS A FRESH
   * chat via recreateChatForRetry — the dead id is never resent into (the
   * "chat is not accessible to you" brick class). Retry 3 (the risky 4th
   * chat start) is gated on confirmRiskyRetry() INSIDE the timer.
   */
  const scheduleBusyRetry = useCallback((spec: TurnSpec, serverMessage: string) => {
    // Cancel any prior timer WITHOUT resetting the attempt counter — the
    // count lives in busyRetryAttemptRef until a terminal/stop clears it.
    if (busyRetryRef.current) clearTimeout(busyRetryRef.current.timer);
    const attempt = busyRetryAttemptRef.current + 1;
    busyRetryAttemptRef.current = attempt;
    // [WAVE47] NEW-CHAT cap (web-manual parity): a chat-creating turn's
    // episode budget is the account block, not the bot flag — 3 rapid
    // chat-starts, then the 4th draws the "~1 hour" (actually ~5 min)
    // timeout. Retries 1-2 (sends 2-3) run automatically on a FRESH chat;
    // retry 3 (send 4) is gated on the risky-4th confirm INSIDE the timer
    // (below); anything past it never runs. No Alert here — the block
    // error's own terminal path (classifyBusyRetry's 1-hour class) is the
    // honest end of this story.
    if (spec.createdChat && attempt > NEW_CHAT_BUSY_RETRY_CAP) {
      clearBusyRetry();
      setIsStreaming(false);
      rollbackFailedTurn(
        spec,
        'concurrency',
        'The model is still busy — your message is back in the input. Please try again in a moment.',
      );
      return;
    }
    // CAP (user spec): after MAX_BUSY_RETRIES consecutive busy failures, STOP
    // retrying. Hammering a busy/capacity endpoint indefinitely risks the
    // account being flagged as a bot (which can revoke chat access entirely).
    // Roll the turn back (text → composer) and show an Alert. clearBusyRetry
    // resets the counter so the next manual send starts a fresh episode.
    // (WAVE 47: EXISTING chats only — a createdChat episode took the
    // [WAVE47] branch above.)
    if (!spec.createdChat && attempt > MAX_BUSY_RETRIES) {
      clearBusyRetry();
      setIsStreaming(false);
      Alert.alert(
        'Auto-retry paused',
        'Automatic retry is paused for a bit to keep your account safe — please try again shortly.\n\nYour message was put back in the input. Please wait a moment for the model to free up, then send it again manually.',
        [{ text: 'OK' }],
      );
      rollbackFailedTurn(
        spec,
        'rate',
        'Automatic retry is paused for a bit to keep your account safe — please try again shortly.',
      );
      return;
    }
    // Remove the dead attempt's EMPTY assistant bubble (mirror of
    // discardFailedAssistant) — the user bubble stays: the message IS sent,
    // the answer is merely pending.
    applyMessages(prev => {
      const target = prev.find(m => m.id === spec.assistantId);
      if (!target) return prev;
      if (target.content.trim().length > 0 || (target.content_blocks?.length ?? 0) > 0) {
        return prev.map(m => (m.id === spec.assistantId ? { ...m, done: true } : m));
      }
      return prev
        .filter(m => m.id !== spec.assistantId)
        .map(m =>
          m.childrenIds.includes(spec.assistantId)
            ? { ...m, childrenIds: m.childrenIds.filter(c => c !== spec.assistantId) }
            : m,
        );
    });
    // RC3 clamp after the shrink — atomic inside applyMessages now.
    const detail = (serverMessage || '').trim();
    // [WAVE47] copy fork: a createdChat retry STARTS A FRESH chat (the dead
    // id is never resent into — the "Sending message to this chat id again"
    // complaint); an existing chat resends in place.
    showToast({
      variant: 'warning',
      label: 'Model busy',
      description:
        `${detail ? `${detail} — ` : ''}` +
        (spec.createdChat
          ? 'starting a new chat shortly.'
          : 'resending your message automatically.'),
      duration: 5000,
    });
    const timer = setTimeout(() => {
      busyRetryRef.current = null;
      // Fire-guards: the chat/identity the retry belongs to must still be on
      // screen, the turn must not have been explicitly stopped, and no newer
      // stream may own the transport.
      if (chatIdRef.current !== spec.activeChatId) return;
      if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
      if (abortControllerRef.current !== null) return;
      void (async () => {
        try {
          // [WAVE47] THE RISKY 4TH: this resend is the 4th rapid chat start
          // of the episode — the one the platform answers with the "~1
          // hour" (actually ~5 min) account block. Ask first; a decline
          // ends the episode (message back in the composer).
          if (spec.createdChat && attempt === NEW_CHAT_BUSY_RETRY_CAP) {
            const go = await confirmRiskyRetry();
            if (!go) {
              clearBusyRetry();
              setIsStreaming(false);
              rollbackFailedTurn(
                spec,
                'concurrency',
                'Auto-retry stopped — your message is back in the input.',
              );
              return;
            }
            if (chatIdRef.current !== spec.activeChatId) return;
            if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
            if (abortControllerRef.current !== null) return;
          }
          // FIX A parity: never token-less — mint a fresh param for the
          // resend. No token in 15 s → hand the turn to the parked-captcha
          // machinery (silent solve; 25 s stall → recovery modal).
          const token = await requestCaptchaToken(15000);
          if (chatIdRef.current !== spec.activeChatId) return;
          if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
          if (abortControllerRef.current !== null) return;
          if (!token) {
            setIsStreaming(false);
            // [WAVE47] parkedFromBusy: the parked retry must recreate the
            // chat too — the old id is still dead (nothing reached the
            // server since the busy rejection).
            parkTurnForCaptchaRef.current?.({ ...spec, parkedFromBusy: true });
            return;
          }
          // ── RESEND PRE-FLIGHT (2026-09-26) ──
          // The server's own /api/tasks/running truth BEFORE the resend
          // rides the wire. The fire-guards above only see LOCAL state;
          // this asks the server whether THIS turn (or another) is already
          // running in the chat — the exact blindness that let the retry
          // double-send and brick the chat.
          const gate = await resendPreFlight(spec.activeChatId, spec.assistantId);
          if (chatIdRef.current !== spec.activeChatId) return;
          if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
          // Post-probe re-check (the probe is async — up to 8 s): a send,
          // re-attach, or another retry may have taken the wire during the
          // gap. Full abort-aware check incl. the pending quiet-close
          // re-attach (which owns this chat's recovery in that window).
          if (hasLiveSendTransport() || busyRetryRef.current !== null) return;
          if (gate === 'self') {
            // The turn ALREADY started server-side (misreported busy /
            // registration race): re-mount the assistant bubble and LISTEN
            // to the live turn — the same ids are already on the wire.
            console.warn('[chat] busy retry stood down: the turn is already running server-side — attaching instead of resending');
            applyMessages(prev =>
              prev.some(m => m.id === spec.assistantId) ? prev : [...prev, spec.assistantMsg],
            );
            activeTurnAssistantIdRef.current = spec.assistantId;
            await attachLiveStream(spec.assistantId);
            return;
          }
          if (gate === 'other') {
            // Another message is running in this chat — a resend would
            // fight the per-chat generation lock. Roll this turn back
            // (text back into the composer) and listen to the ongoing
            // turn; the user re-sends when the chat frees up.
            console.warn('[chat] busy retry stood down: another task is running in this chat — rolling the turn back');
            setIsStreaming(false);
            rollbackFailedTurn(spec, 'ongoing', 'Another message is currently running in this chat.');
            await probeRunningTasks({ reattach: true });
            return;
          }
          if (gate === 'unknown') {
            // Probe failed (network/timeout): truth unknown — NEVER
            // blind-resend. Re-schedule this same retry; it self-heals
            // once the probe can answer (guest 403 IS a definitive
            // 'clear', so logged-in-but-offline is the only loop shape,
            // and stop/detach/chat-switch cancel it).
            console.warn('[chat] busy retry deferred: running-task probe unavailable — retrying in 10 s');
            scheduleBusyRetryRef.current?.(spec, serverMessage);
            return;
          }
          // [WAVE47] FRESH-CHAT RESEND: a chat-creating turn's retry NEVER
          // rides the dead id (the server never landed the record — its
          // own answer is "chat is not accessible to you"). Recreate the
          // chat (createChat + re-point + best-effort corpse cleanup) and
          // run the turn there — the optimistic ids stay (the model never
          // ran, §19.16 id-reuse parity).
          let activeSpec = spec;
          if (spec.createdChat) {
            const freshId = await recreateChatForRetry(spec);
            if (!freshId) {
              console.warn('[chat][scheduleBusyRetry] fresh chat creation failed — rolling the turn back');
              clearBusyRetry();
              setIsStreaming(false);
              rollbackFailedTurn(spec, 'concurrency', 'Could not start a new chat for the retry.');
              return;
            }
            activeSpec = { ...spec, activeChatId: freshId, activeSessionId: freshId };
            // Post-recreate guards: the screen now points at the FRESH id —
            // a switch away from IT (or a stop) during the create still
            // cancels this retry.
            if (chatIdRef.current !== freshId) return;
            if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
            if (hasLiveSendTransport() || busyRetryRef.current !== null) return;
          }
          const controller = new AbortController();
          abortControllerRef.current = controller;
          activeTurnAssistantIdRef.current = activeSpec.assistantId;
          setIsStreaming(true);
          await runStreamRef.current?.(activeSpec, controller, token);
        } catch (retryErr) {
          console.error('[chat] busy auto-retry attempt failed:', retryErr);
          showErrorToast(retryErr instanceof Error ? retryErr : new Error(String(retryErr)), 'Auto-retry failed');
          discardFailedAssistant(spec.assistantId);
          setIsStreaming(false);
        }
      })();
    }, BUSY_RETRY_DELAY_MS);
    busyRetryRef.current = { timer, chatId: spec.activeChatId, assistantId: spec.assistantId };
  }, [applyMessages, discardFailedAssistant, setIsStreaming, clearBusyRetry, rollbackFailedTurn, attachLiveStream, probeRunningTasks, hasLiveSendTransport, recreateChatForRetry]);

  // TDZ-safe publish (see scheduleBusyRetryRef above): the 'unknown'
  // pre-flight branch re-schedules through this ref.
  useEffect(() => {
    scheduleBusyRetryRef.current = scheduleBusyRetry;
  }, [scheduleBusyRetry]);

  /**
   * Chat-title sync (R2 §5.4 web parity). The server generates the chat
   * title as a BACKGROUND task (background_tasks.title_generation) shortly
   * after the first turn — the chat:title SSE event is best-effort and can
   * be lost. The web re-reads the title from the chat record; we do the
   * same after each completed turn and surface it in the header. Also
   * refreshes the history drawer so the list shows the new name (the web's
   * `Ro.set(1)` list refresh). Best-effort + single-flight timer.
   */
  const titleSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleTitleSync = useCallback((targetChatId: string, delayMs = 2500) => {
    if (titleSyncTimerRef.current) clearTimeout(titleSyncTimerRef.current);
    titleSyncTimerRef.current = setTimeout(async () => {
      titleSyncTimerRef.current = null;
      // Stale-sync guard: a title generated for a chat the user has ALREADY
      // LEFT (mid-stream switch) must not rewrite the new chat's header.
      if (targetChatId !== chatIdRef.current) return;
      try {
        const chat = await fetchChat(targetChatId);
        const t = (chat.title || '').trim();
        if (t && t !== 'New Chat' && t !== titleRef.current) {
          titleRef.current = t;
          setChatTitle(t);
          historyDrawerRef.current?.refresh();
        }
      } catch (e) {
        console.warn(
          `[chat] title sync failed: status ${String((e as { status?: unknown } | null)?.status ?? 'unknown')} (${e instanceof Error ? e.message : String(e)})`,
        );
      }
    }, delayMs);
  }, []);
  // Unmount hygiene: never leave the title-sync timer running past the screen.
  useEffect(() => () => {
    if (titleSyncTimerRef.current) {
      clearTimeout(titleSyncTimerRef.current);
      titleSyncTimerRef.current = null;
    }
  }, []);

  /**
   * Park the current turn for a captcha solve — the ONE parked-turn state
   * + retry path, shared by the in-stream FRONTEND_CAPTCHA_REQUIRED handler
   * and the FIX A pre-send no-token path. Stores the (id-regenerated when
   * token-less) spec for handleCaptchaSolved.
   *
   * SILENT PARK (Task 16): NO modal, NO setModalActive (that would gate
   * requestCaptchaToken at engine.ts and suppress background mints — Task 15
   * pitfall). The turn waits invisibly behind a toast while the hidden
   * engine auto-solves; the UI surfaces ONLY when a real interactive
   * challenge renders (challenge_visible → engine fullscreen) or after a
   * 25s stall (recovery modal fallback).
   *
   * Task 20 FIX 1c — the park DRIVES recovery instead of passively waiting
   * (forensics: with the boot deadlock nothing ever minted, so a passive
   * park meant guaranteed 25s dead air + modal):
   *   (i)  drain the cache first (1.5s) — a fresh token retries right away;
   *   (ii) otherwise start a background engine mint (30s, NOT awaited for
   *        UI); on a token, if the turn is still parked, retry it via
   *        handleCaptchaSolved (idempotent via captchaTurnRef, so a token
   *        racing the recovery modal or a duplicate delivery is safe).
   * The 25s fallback timer stays armed as the LAST resort — the background
   * mint usually wins long before.
   */
  const parkTurnForCaptcha = useCallback((spec: TurnSpec): void => {
    // FIX B: a token-less attempt is off-contract (web BN() mints before
    // EVERY send, R1 §19.17) and may be half-registered server-side — the
    // verified retry presents FRESH ids. A param-carrying rejection is true
    // web parity (§19.16) → ids unchanged.
    const parked = spec.sentWithParam ? spec : regenerateTurnIds(spec);
    captchaTurnRef.current = parked;
    showToast({
      variant: 'warning',
      label: 'Verifying you are human…',
      description: 'Securing your connection — this only takes a moment.',
    });
    // Task 20 FIX 2: NO fullscreen flip from the (possibly stale) challenge
    // flag here — isChallengeMode() latched for 5 minutes after ANY challenge
    // or observer false positive, so this flipped a blank engine page over
    // the UI for sends that had no live challenge. Fullscreen now flips ONLY
    // on a live challenge_visible event (handleChallengeVisible).
    // (i) Immediate short drain: if the engine holds a FRESH cached token
    // (minted between the send's 15s timeout and this park), retry now.
    void requestCaptchaToken(1500).then((token) => {
      if (token) {
        if (captchaTurnRef.current) {
          retryParkedTurnRef.current?.(token);
        }
        // Token with nothing parked: drop it (single-use hygiene, FIX 4 —
        // never re-cache a delivered token). The drain already scheduled a
        // background re-mint.
        return;
      }
      if (!captchaTurnRef.current) return; // solved / retried meanwhile
      // (ii) Background engine mint — NOT awaited for UI. On a token, retry
      // the still-parked turn (handleCaptchaSolved's captchaTurnRef null-check
      // makes a token that races the recovery modal a no-op).
      void requestCaptchaToken(30_000).then((bgToken) => {
        if (bgToken && captchaTurnRef.current) {
          retryParkedTurnRef.current?.(bgToken);
        }
      });
    });
    // 25s recovery fallback: if the turn is STILL parked when this fires,
    // reopen the classic recovery modal (the old UX) — the engine may be
    // wedged with no silent solve coming. setModalActive ONLY here, when
    // the modal really does own minting again.
    clearCaptchaFallback();
    captchaFallbackTimerRef.current = setTimeout(() => {
      captchaFallbackTimerRef.current = null;
      if (!captchaTurnRef.current) return; // solved / retried meanwhile
      setModalActive(true);
      setCaptchaVisible(true);
      // Task 20 FIX 5: drop a stale blank fullscreen engine page behind the
      // modal — the RN Modal is a separate native window the engine's
      // zIndex overlay cannot cover, so a latched fullscreen would linger
      // blank behind the recovery UI.
      setCaptchaFullscreen(false);
    }, 25_000);
  }, [regenerateTurnIds, clearCaptchaFallback]);

  /**
   * NEW-CHAT RETRY FIX (2026-10-02 — Windows use-chat-stream.ts:1151-1299,
   * wave 48): the quiet-close decision point for this screen's OWN turn.
   * The turn's transport ended WITHOUT phase:"done" and something must
   * recover it. The legacy recovery was ALWAYS attachLiveStream (POST
   * /api/chat/continue) — but for a turn that never registered server-side
   * (typical: the FIRST turn of a brand-new chat whose opening request died
   * before the model ran) the continue finds nothing to replay: the 404
   * silently kills the turn, the empty assistant bubble wedges done:false,
   * and the next send trips the "Still generating" guard — the reported
   * "it tries to load the chat but chat has not started yet" brokenness.
   *
   * `turnEverStarted` (runStream's sawStreamLife) splits the recovery:
   *   · true  — the attempt showed real stream life (tokens / blocks /
   *             status): the task EXISTS server-side, the continue replay
   *             is the only correct resume → legacy attach. NEVER resend
   *             here (the probe's 'clear' for a lived turn means it just
   *             FINISHED — re-issuing would duplicate the answer).
   *   · false — zero life signals: the turn provably never started. Ask
   *             the server (resendPreFlight) before re-issuing:
   *       'self'    → the "no life" read was wrong / a half-registered
   *                   attempt IS running → mount the bubble + LISTEN.
   *       'other'   → another task owns the chat → roll back + listen.
   *       'unknown' → probe blind → legacy attach fallback (status quo).
   *       'clear'   → START THE TURN — a fresh completions POST with a
   *                   fresh captcha token and controller; the chat record
   *                   itself already exists (handleSend created it before
   *                   this turn ran).
   * Re-issues share the busy-retry episode counter (busyRetryAttemptRef)
   * so a server that keeps accepting-then-dying hits the same caps as the
   * busy path; a completion / clearBusyRetry anywhere resets the episode.
   */
  const resumeOrRestartTurn = useCallback(async (spec: TurnSpec, turnEverStarted: boolean): Promise<void> => {
    // Legacy path first: a turn with stream life is NEVER re-issued.
    if (turnEverStarted) {
      await attachLiveStream(spec.assistantId, { autoRetry: true });
      return;
    }
    // Fire-guards (the busy-retry set): the chat/identity the recovery
    // belongs to must still be on screen, the turn not explicitly stopped,
    // and no newer stream / pending retry may own the transport.
    if (chatIdRef.current !== spec.activeChatId) return;
    if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
    if (hasLiveSendTransport() || busyRetryRef.current !== null) return;
    const gate = await resendPreFlight(spec.activeChatId, spec.assistantId);
    if (chatIdRef.current !== spec.activeChatId) return;
    if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
    if (hasLiveSendTransport() || busyRetryRef.current !== null) return;
    if (gate === 'self') {
      console.warn('[chat] quiet close stood down: the turn is already running server-side — attaching instead of restarting');
      applyMessages(prev =>
        prev.some(m => m.id === spec.assistantId) ? prev : [...prev, spec.assistantMsg],
      );
      activeTurnAssistantIdRef.current = spec.assistantId;
      await attachLiveStream(spec.assistantId);
      return;
    }
    if (gate === 'other') {
      console.warn('[chat] quiet close stood down: another task is running in this chat — rolling the turn back');
      setIsStreaming(false);
      rollbackFailedTurn(spec, 'ongoing', 'Another message is currently running in this chat.');
      await probeRunningTasks({ reattach: true });
      return;
    }
    if (gate === 'unknown') {
      // Probe failed (network/timeout): truth unknown — the legacy
      // continue-listen stays the safe fallback (it degrades into the
      // attachTried + dead-turn-settle machinery on a 404).
      console.warn('[chat] quiet close: running-task probe unavailable — falling back to continue-listen');
      await attachLiveStream(spec.assistantId, { autoRetry: true });
      return;
    }
    // gate === 'clear' — the turn NEVER started server-side. Re-issue the
    // turn start (the completions POST), same wire shape as the busy
    // resend: fresh captcha token, fresh controller, SAME spec/ids.
    const attempt = busyRetryAttemptRef.current + 1;
    busyRetryAttemptRef.current = attempt;
    // [WAVE47] a createdChat turn's restart budget is the same 3-send
    // block budget (conservative: NO dialogue from the quiet-close path —
    // only the busy path asks before a 4th; a transport-death restart
    // just stops at the same wall the busy path asks about).
    if (spec.createdChat && attempt >= NEW_CHAT_BUSY_RETRY_CAP) {
      clearBusyRetry();
      setIsStreaming(false);
      rollbackFailedTurn(
        spec,
        'concurrency',
        'Auto-retry stopped — the chat could not start after repeated attempts. Your message is back in the input.',
      );
      return;
    }
    if (attempt > MAX_BUSY_RETRIES) {
      clearBusyRetry();
      setIsStreaming(false);
      Alert.alert(
        'Auto-retry paused',
        'Automatic retry is paused for a bit to keep your account safe — please try again shortly.\n\nYour message was put back in the input. Please wait a moment for the model to free up, then send it again manually.',
        [{ text: 'OK' }],
      );
      rollbackFailedTurn(
        spec,
        'rate',
        'Automatic retry is paused for a bit to keep your account safe — please try again shortly.',
      );
      return;
    }
    try {
      const token = await requestCaptchaToken(15000);
      if (chatIdRef.current !== spec.activeChatId) return;
      if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
      if (hasLiveSendTransport() || busyRetryRef.current !== null) return;
      if (!token) {
        setIsStreaming(false);
        // [WAVE47] parkedFromBusy — the parked retry recreates the chat
        // (the quiet-closed id never landed either).
        parkTurnForCaptcha({ ...spec, parkedFromBusy: true });
        return;
      }
      // [WAVE47] a createdChat turn's restart rides a FRESH chat (the
      // quiet-closed id never landed server-side).
      let activeSpec = spec;
      if (spec.createdChat) {
        const freshId = await recreateChatForRetry(spec);
        if (!freshId) {
          console.warn('[chat][resumeOrRestartTurn] fresh chat creation failed — rolling the turn back');
          clearBusyRetry();
          setIsStreaming(false);
          rollbackFailedTurn(spec, 'concurrency', 'Could not start a new chat for the retry.');
          return;
        }
        activeSpec = { ...spec, activeChatId: freshId, activeSessionId: freshId };
        if (chatIdRef.current !== freshId) return;
        if (stoppedTurnIdsRef.current.has(spec.assistantId)) return;
        if (hasLiveSendTransport() || busyRetryRef.current !== null) return;
      }
      console.warn('[chat] quiet close on a never-started turn — re-issuing the turn start (attempt ' + attempt + ')');
      activeAttachIdRef.current = null; // a restart is a SEND, not an attach
      const controller = new AbortController();
      abortControllerRef.current = controller;
      activeTurnAssistantIdRef.current = activeSpec.assistantId;
      setIsStreaming(true);
      await runStreamRef.current?.(activeSpec, controller, token);
    } catch (restartErr) {
      console.error('[chat] quiet-close restart failed:', restartErr);
      showErrorToast(restartErr instanceof Error ? restartErr : new Error(String(restartErr)), 'Auto-retry failed');
      discardFailedAssistant(spec.assistantId);
      setIsStreaming(false);
    }
  }, [attachLiveStream, applyMessages, setIsStreaming, rollbackFailedTurn, probeRunningTasks, clearBusyRetry, parkTurnForCaptcha, recreateChatForRetry, hasLiveSendTransport, discardFailedAssistant]);

  /**
   * Stream one completion turn. Fully self-contained (optimistic messages
   * are already on screen): runs the SSE request, routes tokens/status/title
   * into the assistant bubble, handles terminal errors, demands-captcha
   * (opens the challenge modal — the CALLER retries via handleCaptchaSolved),
   * and persists the turn server-side on every terminal outcome.
   */
  const runStream = useCallback(async (
    spec: TurnSpec,
    controller: AbortController,
    captchaVerifyParam?: string | Record<string, unknown>,
  ) => {
    // R2 §2 (api-body-audit N1): full linearized history — recomputed per
    // attempt so a captcha retry carries the same context as the first try.
    // ROLE WHITELIST (2026-09-24): only user/assistant rows may ride the
    // wire. The web's history builder (bundle `for (const Nr of is)`) only
    // ever emits user/assistant/tool entries; a role:'system' row in the
    // STORE (e.g. one the server persisted into a chat the pre-fix build
    // poisoned) must never be re-sent — re-sending it would re-poison the
    // chat on every subsequent turn.
    const historyMessages = messagesRef.current
      .filter(m => (m.role === 'user' || m.role === 'assistant') && m.id !== spec.assistantId && m.id !== spec.userMsgId && (m.content ?? '').trim().length > 0)
      .map(m => ({ role: m.role, content: m.content ?? '' }));

    // Fresh block pipeline per attempt (captcha retry re-streams from zero).
    blockAccumulatorRef.current = null;
    blocksModeRef.current = false;
    // [WAVE64-askUser] EXCEPT the interrupt-resume turn: its accumulator
    // seeds from the PARKED message's blocks so the continuation streams
    // into the same assistant row (the question card stays put; new blocks
    // append after it — the web's same-row continuation).
    if (spec.resumeSeedBlocks && spec.resumeSeedBlocks.length > 0) {
      blockAccumulatorRef.current = createBlockAccumulator();
      blockAccumulatorRef.current.seedBlocks(spec.resumeSeedBlocks);
      blocksModeRef.current = true;
    }

    // Deferred assistant bubble (user: "show the messages only if there is
    // messages, don't try to force it"): the empty bubble is NOT mounted by
    // handleSend — it mounts here on the FIRST sign of stream life (token,
    // block event, status, source). A busy model that never delivers leaves
    // no forced empty bubble in the list; the stop button (isStreaming)
    // is the only indicator until data arrives.
    let assistantMounted = false;
    // NEW-CHAT RETRY FIX (2026-10-02, Windows wave 48): did THIS attempt show
    // ANY sign of server-side life? Every callback that mounts the bubble is
    // a life signal (token / block / status / source / subagent record). A
    // turn that closed silent with ZERO life signals provably never started
    // server-side — its quiet-close must RE-ISSUE the turn start (see
    // resumeOrRestartTurn), never /api/chat/continue ("loading the chat" —
    // the server has nothing to replay for a turn it never registered). A
    // turn WITH life signals keeps the legacy continue recovery (the task
    // exists; the replay is the only correct resume).
    let sawStreamLife = false;
    const ensureAssistantBubble = () => {
      sawStreamLife = true;
      // WAVE49 shape-blind workspace gate (A3 F4 — Windows use-chat-stream
      // :1634-1685, six fire sites folded here): flip on the FIRST stream-life
      // signal of ANY shape — answer AND thinking deltas (both funnel here
      // from onToken), tool-first block/subagent events (onCompletion/
      // onSubagentRecord), status/source records. The pre-w49 gate flipped
      // ONLY on phase:'answer' bytes, so a tool-first agent turn (the NORMAL
      // agent opening) kept the `</>` workspace button hidden for the entire
      // first response while the tools it exists to monitor ran unseen. The
      // same flip marks the workspace store's first-answer signal (I19's
      // ready gate) for the chat that owns THIS turn. Idempotent via the ref.
      if (!chatHasAnsweredRef.current) {
        chatHasAnsweredRef.current = true;
        setChatHasAnswered(true);
        markFirstAnswerSeen(spec.activeChatId);
      }
      if (assistantMounted) return;
      assistantMounted = true;
      applyMessages(prev =>
        prev.some(m => m.id === spec.assistantId) ? prev : [...prev, spec.assistantMsg],
      );
    };

    // Lossless stream buffers + coalesced state writes (see
    // coalesceStreamWrite): the markdown re-renders at the size-aware
    // WAVE68 cadence, not per token. In blocks mode the accumulator IS the
    // buffer; in legacy mode these strings are.
    let answerBuf = '';
    let thinkingBuf = '';
    streamFlushRef.current.legacyBytes = 0;

    // ── SETTLE-CLASS PERSIST GATE (2026-09-27 — the mid-stream-switch
    // bricking root cause, same fix as the Windows port) ────────────────
    // The z.ai server is the SOLE authoritative writer of a chat record
    // while its task runs (it persists the unfinished assistant row, the
    // tool/subagent rows and the completion; /api/chat/continue replays
    // them). A client full-replace (persistTurn → POST /api/v1/chats/{id})
    // that lands in that window races the server's own writes: the
    // optimistic partial (done:false) replaces the in-flight rows and
    // rewires currentId mid-run — the task can wedge (listed in
    // /api/tasks/running forever: the web shows "streaming" with no bytes)
    // and every reopen finds the new turn missing or unlinked. The old
    // "persist on EVERY settle (also covers abort)" is exactly this poison
    // on a mid-stream chat switch / stop / quiet-close. Settle classes:
    //   'completed'       phase:done — server finished writing; safe mirror.
    //   'failed-clean'    rejected before any task started / nothing
    //                     streamed — nothing to clobber.
    //   'failed-midstream' transport died after content streamed — the
    //                     server owns the partial; skip.
    //   'live'            (default) quiet-close / mid-stream switch / stop —
    //                     the server task is still running. NEVER write.
    //   'pending-retry'   captcha park / busy resend — a retry owns it.
    let settleKind:
      | 'completed'
      | 'live'
      | 'pending-retry'
      | 'failed-clean'
      | 'failed-midstream' = 'live';
    const classifyTransportFailure = () => {
      settleKind = turnHasAssistantContent(spec.assistantId) ? 'failed-midstream' : 'failed-clean';
    };
    const turnSettlePersist = () =>
      settleKind === 'completed' || settleKind === 'failed-clean';

    /** Push the accumulator snapshot into the streaming bubble. */
    const syncBlocks = () => {
      const acc = blockAccumulatorRef.current;
      if (!acc) return;
      // [WAVE68] feed the size-aware cadence from the accumulator byte count.
      streamFlushRef.current.legacyBytes = acc.getTextLength();
      coalesceStreamWrite(() => {
        const blocks = acc.getBlocks();
        applyMessages(prev => prev.map(m =>
          m.id === spec.assistantId
            ? { ...m, content_blocks: blocks, content: acc.getText(), thinkingContent: acc.getThinking() }
            : m
        ));
      });
    };

    // ConfigSheet scene sub-options → upstream `extra.scene_option` (web
    // Ke()/Ft(): Tn.scene_option = {scene, options}; item ids are
    // SERVER-GENERATED and resolved from /api/v1/scene-cfg/ by label —
    // lib/scene-cfg.ts). Resolved BEFORE the watchdog arms so its own
    // network latency can never eat the stream's silence budget. NOTE: the
    // `extra` KEY itself always rides the body now (web wire fn defaults
    // extra to {} and never omits it) — see the completions body below.
    const sceneExtra = spec.agentMode ? await buildSceneExtra(spec.cfg) : null;
    // V2 protocol snapshot (worklog R1-R10): read ONCE per attempt so the
    // stream body, the endpoint fork AND the catch-path persist gate all
    // agree on the chat's completion_version — declared OUTSIDE the try so
    // the settle/catch paths can reference it.
    const protocol = completionVersionRef.current;

    try {
      // ── AGENT WORKSPACE PREP — the "Internal error" ROOT CAUSE (2026-09-25) ──
      // The web NEVER sends an agent-scene completions without first bringing
      // the chat's sandbox workspace up: wire fn `const Us=a()[0];
      // if (px.includes(Us)) { await vy({data:{chatId:jt,flags:a(),…}}) }`
      // with px=["general_agent","write","analysis","web_dev","intern",
      // "ppt_agent"] (bundle byte ~86156). The general_agent runtime EXECUTES
      // inside that workspace — with no live workspace the run dies
      // server-side and the SSE returns {"code":"INTERNAL_ERROR","detail":
      // "Oops, something went wrong…"} on EVERY agent send (general agent
      // AND full stack), while chat mode (no workspace) kept working. This
      // app HAD the full up client (workspace-api.ts) but only the workbench
      // IDE ever called it — the chat send flow never did. Parity: run the
      // same gate here on EVERY agent-scene turn (not just the first — the
      // web does it every send; the server answers "existing" in ~1 RTT once
      // the sandbox is warm), BEFORE completions.
      if (spec.agentMode && WORKSPACE_SCENES.includes(spec.cfg.agentScene)) {
        let upError: Error | null = null;
        await upWorkspace(
          spec.activeChatId,
          [spec.cfg.agentScene], // web `flags:a()` — flags[0] IS the scene
          {
            onMessage: (evt) => {
              // initializing/existing/success → keep waiting for the stream
              // to end (upWorkspace resolves on clean stream close). A
              // non-429 error event fails the turn BEFORE completions (web:
              // Sr.error={content}, return null — completions never sent).
              if (evt.status === 'error') {
                // Web parity — the error_type limit family gets its dedicated
                // popup (gy "Cycle management": personal hourly quota) or a
                // toast (global_limit_reached); the turn itself still fails.
                if (
                  evt.error_type === 'user_limit_reached' ||
                  evt.error_type === 'rate_limit_short' ||
                  evt.error_type === 'global_limit_reached'
                ) {
                  void showWorkspaceLimitModal(evt.error_type);
                }
                upError = new Error(evt.message || 'Workspace preparation failed');
              }
            },
            // 429 workspace-limit: the web opens the "Limit Sandbox
            // Concurrency" DASHBOARD (release a workspace → the same up
            // request is re-issued, vy ≤30 attempts). Resolves true only
            // after a successful release — the destructive choice (which
            // sandbox dies) always belongs to the user.
            onWorkspaceLimit: async () => await showWorkspaceLimitModal('concurrency'),
            onError: (err) => {
              // Don't clobber a more specific server message from onMessage.
              if (!upError) upError = err;
            },
          },
          undefined, // workspace_id: intern-only on the web; regular agent sends none
          controller.signal,
        );
        if (upError) throw upError;
      }

      // "Message ongoing" rejection — the per-chat generation lock. The
      // z.ai server rejects a completions POST into a chat whose previous
      // message is still generating (ongoing-class codes/text — chat-api
      // routes them to onMessageOngoing BEFORE onLimitHit/onError). The
      // rejection is HARMLESS — the poison was the AUTO-RETRY matching the
      // same text as "concurrency → busy" and re-POSTing the same
      // current_user_message_id every 10 s while the server turn ran (the
      // double-send feedback loop that bricked chats). The recovery is
      // exact (Windows use-chat-stream.ts:1498-1522):
      //   1. NEVER auto-resend (no busy retry, no id reuse);
      //   2. roll THIS turn back (bubbles removed, text back in the
      //      composer — the message was not consumed);
      //   3. LISTEN to the ongoing turn (probeRunningTasks reattach) so
      //      the chat shows the live answer instead of a dead composer.
      const handleOngoingRejection = (code: string, message: string) => {
        console.warn('[chat] message-ongoing rejection (chat busy server-side):', code, message);
        // PERSIST GATE: the server's task for the ONGOING turn is running
        // right now in this chat — a full-replace here would write our
        // rolled-back view over its in-flight records. 'live' = never.
        settleKind = 'live';
        disarmStreamWatchdog();
        flushStreamWriteNow();
        setIsStreaming(false);
        clearBusyRetry(); // a pending resend must never fire after this
        clearQuietCloseTimer();
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        rollbackFailedTurn(spec, 'ongoing', message || 'A message is ongoing in this chat.');
        // Abort LAST: settle()s the transport synchronously; the trailing
        // onDone sees an aborted controller and owns nothing (the state
        // transition above already happened), exactly like the terminal
        // limit path's ordering.
        controller.abort();
        // Recover the listener onto the server-side ongoing turn — the
        // probe re-attaches when the chat's last assistant record is
        // unfinished (or refreshes the guard's serverRunning truth).
        void probeRunningTasks({ reattach: true });
      };

      // Liveness watchdog (100%-detection invariant): any byte — token,
      // status, heartbeat — resets it; silence past the thresholds aborts
      // the controller and the quiet-close machinery below re-attaches. A
      // wedged completions request can never stick isStreaming forever.
      armStreamWatchdog(controller);
      // ── V2 COMPLETION PROTOCOL FORK (worklog R1/R4, web bundle A5/za maps) ──
      // v2 (completion_version "2" — the live server default): the messages
      // array is TRIMMED to [current user message] — the server rebuilds the
      // conversation context from its OWN rows and anchors the run on
      // current_user_message_id/_parent_id + id. Sending the full client
      // history is off-contract (R4: web `Yr = {currentId, messages:{user,
      // assistantStub}}` → tf flatten → [system?, user]).
      // v1 (legacy chats): the full linearized history rides the wire to the
      // /api/chat/completions endpoint + `model_item` (the web's za map).
      // (declared above the try — the catch path's persist gate uses it)
      const wireMessages =
        protocol === '2'
          ? [{ role: 'user' as const, content: spec.wireText }]
          : [
              ...historyMessages,
              { role: 'user' as const, content: spec.wireText },
            ];
      // V1 model_item (web `za[1]`): the full Model record for the active
      // model — only ever sent on the v1 endpoint. Best-effort: the catalog
      // may not be warm on the very first send (the web's r() is its global
      // model store; a missing item is a degraded-but-valid v1 body).
      const modelItem =
        protocol === '1'
          ? modelCatalogRef.current?.find(m => m.id === spec.activeModel) ?? undefined
          : undefined;
      // V2 PARITY (worklog R1): every file is stamped ref_user_msg_id — the
      // server links uploaded files to the user row it creates for the turn.
      const wireFiles =
        spec.files.length > 0
          ? spec.files.map(f => ({ ...f, ref_user_msg_id: spec.userMsgId }))
          : undefined;
      await streamChatCompletion({
        stream: true,
        model: spec.activeModel,
        // WEB PARITY: v2 → [current user message] ONLY (server-owned context,
        // worklog R4); v1 → [system? (only a real params.system-derived
        // prompt), ...linearized history, current user message]. No
        // client-invented roles ever ride this array; role filtering in
        // historyMessages keeps any server-stored system rows from
        // re-entering the wire.
        messages: wireMessages,
        signature_prompt: spec.wireText,
        params: {},
        // Task 39-3 (R6 §4d, bundle L2168): the standard chat-input flow
        // serializes the uploaded files as-is into the body; empty files is
        // OMITTED (web: `files: undefined` is dropped). ref_user_msg_id
        // stamps each file with the turn's user message id (v2 parity, R1).
        ...(wireFiles ? { files: wireFiles } : {}),
        // [WAVE69/70-PORT] selected plugins (web ChatPage ha[2] — the
        // composer's plugin chips); omitted when nothing is selected.
        ...(spec.pluginRefs.length > 0 ? { plugin_refs: spec.pluginRefs } : {}),
        // Scene sub-option picks (write → ai-writing logics/styles/formats,
        // analysis → data-insight modes) — web body field order: after files.
        // WEB PARITY (2026-09-25): the web's wire fn destructures
        // `extra:xr={}` and ALWAYS rides the key ({} minimum) — omitting it
        // entirely is an off-contract shape.
        // [WAVE64-askUser] an interrupt-resume turn merges the
        // AskUserQuestion payload into extra — the server rewrites the
        // pending tool call's result from it.
        extra: spec.interruptResume
          ? { ...(sceneExtra ?? {}), interrupt_resume: spec.interruptResume }
          : sceneExtra ?? {},
        features: {
          image_generation: false,
          web_search: false,
          auto_web_search: spec.cfg.webSearch,
          preview_mode: false,
          flags: spec.agentMode ? [spec.cfg.agentScene] : [],
          // WEB PARITY (wire fn Wo spread — non-VLM values): the web ALWAYS
          // spreads the vlm trio into features (Ys=false ⇒ all false);
          // absence is an off-contract body.
          vlm_tools_enable: false,
          vlm_web_search_enable: false,
          vlm_website_mode: false,
          enable_thinking: spec.cfg.thinkingEnabled,
          // AGENT-MODE REASONING CONTRACT (2026-09-24, raw-bundle audit):
          // the web never sends a CUSTOM effort in agent mode —
          // `reasoning_effort: o()==="agent" ? "max" : s(Lt)` — the user's
          // low/medium/high pick is a chat-mode-only concept. Agent mode
          // rides the fixed "max" (the agent's own reasoning budget), so a
          // chat-mode 'medium' pick leaking into an agent send is an
          // off-contract custom reasoning configuration.
          ...(spec.cfg.thinkingEnabled
            ? { reasoning_effort: spec.agentMode ? ('max' as const) : spec.cfg.reasoningEffort }
            : {}),
        },
        // WEB PARITY (wire fn mne()): the web ALWAYS sends the 7 prompt
        // template variables — the server substitutes {{USER_NAME}} /
        // {{CURRENT_DATETIME}} / … in chat AND agent prompt templates from
        // this map; an empty object is an off-contract body.
        variables: buildTemplateVariables(user?.name),
        session_id: spec.activeSessionId,
        chat_id: spec.activeChatId,
        id: spec.assistantId,
        // V2 id trio (web za[2]): ONLY on the v2 protocol. v1 carries
        // model_item instead (below) and no current_user_* ids.
        ...(protocol === '2'
          ? {
              current_user_message_id: spec.userMsgId,
              current_user_message_parent_id: spec.userMsgParentId,
            }
          : {}),
        ...(protocol === '1' && modelItem ? { model_item: modelItem } : {}),
        // WEB PARITY (wire fn gate): background_tasks rides TURN 1 ONLY
        // (`Os.length==1 || (2 && system+user)` — later turns never send it).
        // V2 PARITY (worklog R1): the web's tags_generation default is TRUE
        // (`autoTags ?? !0`) — the app's old `false` inverted it.
        ...(spec.isFirstTurn
          ? { background_tasks: { title_generation: true, tags_generation: true } }
          : {}),
      }, {
        onActivity: resetStreamWatchdog,
        onToken: (delta, phase) => {
          // Blocks mode: deltas feed the accumulator (the web appends to the
          // LAST matching block — jr), then the snapshot syncs to state.
          if (blocksModeRef.current && blockAccumulatorRef.current) {
            // push() handles the phase-change block creation AND the delta
            // append (web jr semantics) — one call, then sync state.
            blockAccumulatorRef.current.push({ phase, delta_content: delta } as never);
            syncBlocks();
            return;
          }
          if (phase === 'answer') {
            // WAVE49: the workspace-gate flip moved UP into
            // ensureAssistantBubble (shape-blind — see its comment).
            answerBuf += delta;
          } else if (phase === 'thinking') {
            // Reasoning-channel accumulation (R2 §5.3) — closes the
            // documented follow-up: thinking deltas now render live in the
            // ThinkingPanel instead of being dropped.
            thinkingBuf += delta;
          } else {
            return;
          }
          ensureAssistantBubble();
          // Coalesced write — one render per flush window (buffers keep
          // every delta, the snapshot is lossless).
          // [WAVE68] feed the size-aware cadence from the live buffer size.
          streamFlushRef.current.legacyBytes = answerBuf.length + thinkingBuf.length;
          coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
            m.id === spec.assistantId
              ? { ...m, content: answerBuf, thinkingContent: thinkingBuf }
              : m
          )));
        },
        onCompletion: (data) => {
          // [WAVE70-PORT] selected_model_id echo (send path — same latch +
          // stamp as the attach path above).
          const serverModelId =
            typeof data?.selected_model_id === 'string' && data.selected_model_id ? data.selected_model_id : null;
          if (serverModelId) {
            const seen = serverModelEchoRef.current;
            if (seen?.id !== spec.assistantId || seen.model !== serverModelId) {
              serverModelEchoRef.current = { id: spec.assistantId, model: serverModelId };
              const display =
                modelCatalogRef.current?.find(m => m.id === serverModelId)?.name ?? serverModelId;
              coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
                m.id === spec.assistantId ? { ...m, model: serverModelId, modelName: display } : m
              )));
            }
          }
          const p = data?.phase ?? '';
          const isBlockEvent =
            Array.isArray(data?.content_blocks) || p === 'tool_call' || p === 'tool_response';
          // Round 38-b: subagent-scoped events of ANY phase feed the per-task
          // store (web Qr) — the accumulator routes them, the main block list
          // is never touched. Everything else keeps the legacy gate.
          const isSubagentScope = data?.scope === 'subagent';
          if (!isBlockEvent && !isSubagentScope) return; // answer/thinking deltas → onToken above
          ensureAssistantBubble();
          if (!blockAccumulatorRef.current) blockAccumulatorRef.current = createBlockAccumulator();
          if (!blocksModeRef.current) {
            blocksModeRef.current = true;
            // Mid-stream migration: strings accumulated so far become blocks
            // so nothing renders twice or gets lost. The LOCAL buffers are
            // the truth (state lags them by up to STREAM_FLUSH_MS).
            blockAccumulatorRef.current.seedLegacy(answerBuf, thinkingBuf);
          }
          blockAccumulatorRef.current.push(data);
          syncBlocks();
        },
        onSubagentRecord: (data) => {
          // Round 38-b: subagent:record mini transcript (web uz() input) →
          // the accumulator's per-task subagent store; the delegate call
          // picks it up via getBlocks() decoration.
          ensureAssistantBubble();
          if (!blockAccumulatorRef.current) blockAccumulatorRef.current = createBlockAccumulator();
          blockAccumulatorRef.current.pushRecord(data);
          syncBlocks();
        },
        onStatus: (status) => {
          ensureAssistantBubble();
          // Coalesced append (render-performance round): each event queues
          // its own append write; the flush applies every queued write in
          // order — lossless, ONE messages-array render per STREAM_FLUSH_MS
          // instead of one per status burst event.
          coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
            m.id === spec.assistantId
              ? { ...m, statusHistory: [...(m.statusHistory || []), status] }
              : m
          )));
        },
        onSource: (source) => {
          ensureAssistantBubble();
          // Coalesced append — same contract as onStatus above.
          coalesceStreamWrite(() => applyMessages(prev => prev.map(m =>
            m.id === spec.assistantId
              ? { ...m, sources: [...(m.sources || []), source] }
              : m
          )));
        },
        onTitle: (title) => {
          titleRef.current = title;
          setChatTitle(title);
          // R2 §5.4: the chat:title event refreshes the chat list on the web
          // (Ro.set(1)) — mirror it so the drawer shows the new name.
          historyDrawerRef.current?.refresh();
        },
        onNotification: (type, content) => {
        },
        onDone: ({ completed }) => {
          disarmStreamWatchdog();
          flushStreamWriteNow();
          if (completed) {
            // Real completion (phase:"done") — settle exactly as before.
            settleKind = 'completed';
            // RUN-FINISHED NOTIFICATION (Task-38 contract, Windows
            // ChatScreen.tsx:1341-1353 + notify.cjs): fire ONLY here, the
            // real-completion branch — model-busy retries ('pending-retry'
            // settles), ongoing-rejection rollbacks, stops, captcha parks
            // and quiet-close re-attach loops all settle through OTHER
            // classes and must NEVER ping (the old Windows bug: 30 busy
            // retries produced 30 OS pings). notifyRunFinished self-gates on
            // AppState focus (suppressed while the user is looking) and
            // permissions; fire-and-forget, best-effort. agentMode comes from
            // the spec — the run's own mode truth (mode-aware copy,
            // Windows ChatScreen.tsx:1355-1358).
            void notifyRunFinished({ chatId: spec.activeChatId, completed: true, agentMode: spec.agentMode });
            // A successful turn ends any busy-retry episode: reset the
            // consecutive-failure counter so the next busy streak starts
            // fresh (MAX_BUSY_RETRIES counts CONSECUTIVE failures, not a
            // session total).
            clearBusyRetry();
            applyMessages(prev => prev.map(m =>
              m.id === spec.assistantId ? { ...m, done: true } : m
            ));
            if (abortControllerRef.current === controller) {
              abortControllerRef.current = null;
              setIsStreaming(false);
            }
            return;
          }
          // ── Quiet close (web parity fix) ──
          // The transport ended WITHOUT phase:"done". The z.ai server does
          // this when a tool execution runs long: the SSE stream goes
          // silent and eventually the response just ends — but the
          // server-side agent task keeps running (R2 §6.5). The web knows
          // the stream is alive-but-silent and keeps the pause button; the
          // old mobile behavior settled onDone here, which (a) dropped the
          // stop button mid-task and (b) stranded the turn without a
          // listener. Parity: keep isStreaming true, keep the bubble
          // un-done, and re-attach via POST /api/chat/continue — the
          // server replays the buffered events and continues streaming
          // (attachLiveStream's retry loop owns the backoff).
          if (controller.signal.aborted) {
            // A WATCHDOG abort is a liveness recovery, not a user stop —
            // it must reach the re-attach path below.
            if (watchdogAbortForRef.current !== controller) return;
            watchdogAbortForRef.current = null;
          }
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null; // attachLiveStream installs its own
          }
          attachTriedRef.current.delete(spec.assistantId);
          activeAttachIdRef.current = spec.assistantId;
          clearQuietCloseTimer();
          quietCloseTimerRef.current = setTimeout(() => {
            quietCloseTimerRef.current = null;
            // Stand down if a newer stream/turn took over while we waited.
            if (abortControllerRef.current !== null || activeAttachIdRef.current !== spec.assistantId) return;
            // Quiet-close recovery split (Windows resumeOrRestartTurn): a
            // turn that showed stream life attaches (the task exists
            // server-side — the continue replay is the only correct
            // resume); a never-started turn re-issues the turn start
            // instead of wedging on the continue 404 ("it tries to load
            // the chat but chat has not started yet").
            void resumeOrRestartTurn(spec, sawStreamLife);
          }, ATTACH_RETRY_BASE_MS);
        },
        // R2 §6.3: FRONTEND_CAPTCHA_REQUIRED (also CAPTCHA_VERIFICATION_FAILED
        // / CAPTCHA_UNAVAILABLE on a rejected token) → park the turn, open the
        // Aliyun challenge, retry with the solved captcha_verify_param.
        onCaptchaRequired: (code, message) => {
          console.warn('[chat] captcha required:', code, message);
          disarmStreamWatchdog();
          // PERSIST GATE: the parked turn is owned by the verified retry —
          // its own settle persists. (The >3 give-up below is terminal: a
          // captcha rejection is a pre-model gate, no task ever started —
          // its explicit persistTurn() stays.)
          settleKind = 'pending-retry';
          captchaAttemptsRef.current += 1;
          // FIX 2 (retry hygiene): abort THE outstanding stream of THIS turn
          // before parking it — abort() settles the transport synchronously
          // (page transport: settleSend('done') mid-bridge-call; native:
          // xhr.onabort), so exactly one in-flight request per turn exists
          // when the retry (handleCaptchaSolved) re-issues the SAME spec /
          // chat_id, and the trailing onDone (stream end) cannot
          // double-handle the bubble.
          controller.abort();
          setIsStreaming(false);
          flushStreamWriteNow();
          clearQuietCloseTimer();

          if (captchaAttemptsRef.current > 3) {
            captchaTurnRef.current = null;
            // Give up: drop any surfaced engine + the fallback timer too.
            setCaptchaFullscreen(false);
            clearCaptchaFallback();
            showErrorToast(new Error('Verification failed — please try again.'), 'Verification failed');
            discardFailedAssistant(spec.assistantId);
            void persistTurn({ chatId: spec.activeChatId, protocol });
            return;
          }

          // FIX B: the rejected attempt's param presence decides id reuse —
          // carried a param ⇒ §19.16 parity spread (same ids); token-less ⇒
          // parkTurnForCaptcha regenerates them before the verified retry.
          parkTurnForCaptcha({ ...spec, sentWithParam: !!captchaVerifyParam });
        },
        // R2 §6.3 limit family: MODEL_CONCURRENCY_LIMIT / 429 / usage-limit
        // codes — plus the busy auto-retry (user spec): model-busy class
        // failures wait 10 s and resend the SAME turn again and again; the
        // 1-hour-wait class (quota family / "wait an hour" text) STOPS the
        // mechanism with the classic rollback (bubbles removed, text +
        // files restored to the composer). Either way the dead transport is
        // aborted AFTER the state decision (abort() settles it synchronously
        // and the trailing onDone maps by spec.assistantId — a no-op on the
        // removed/kept bubbles).
        onLimitHit: (kind, code, message) => {
          console.warn('[chat] limit hit:', kind, code, message);
          disarmStreamWatchdog();
          flushStreamWriteNow();
          // SECOND-LINE ongoing check (2026-09-26): a per-chat
          // generation-lock rejection whose text ALSO matched the limit
          // classifier ("a concurrent message is being processed…" →
          // concurrency) must NEVER reach the busy auto-retry — that is
          // the double-send poison. chat-api routes ongoing-class first
          // (onMessageOngoing); this re-check closes the drift window
          // (e.g. a relay build whose phrasing only matches here).
          if (isMessageOngoingRejection(code, message)) {
            handleOngoingRejection(String(code), message);
            return;
          }
          const busyClass = classifyBusyRetry(kind, code, message);
          if (busyClass === 'busy' && !turnHasAssistantContent(spec.assistantId)) {
            // Keep isStreaming TRUE: the message is still ours to answer —
            // the send-guard must keep blocking sends into this chat and
            // the pause button must stay (100%-detection invariant).
            settleKind = 'pending-retry'; // the 10 s resend owns the turn
            controller.abort();
            if (abortControllerRef.current === controller) abortControllerRef.current = null;
            scheduleBusyRetry(spec, message);
            return;
          }
          // Terminal (quota / 1-hour / unknown-limit): stop any pending
          // resend and roll the turn back to the pre-send state.
          // PERSIST GATE: a limit rejection means NO server task ever
          // started for this turn — the rolled-back view is safe to write.
          settleKind = 'failed-clean';
          if (busyClass === 'terminal') {
            showToast({
              variant: 'warning',
              label: 'Retry stopped — usage limit',
              description: 'The service is very busy right now. Auto-retry stopped; your message is back in the input.',
              duration: 7000,
            });
          }
          setIsStreaming(false);
          clearBusyRetry();
          rollbackFailedTurn(spec, kind, message);
          controller.abort();
        },
        // "Message ongoing" rejection — the per-chat generation lock
        // (chat-api routes ongoing-class failures here BEFORE
        // onLimitHit/onError). See handleOngoingRejection above for the
        // full contract: never resend, roll back, listen to the ongoing
        // turn.
        onMessageOngoing: handleOngoingRejection,
        // Errors are toast-only (user directive): the toast carries the
        // failure; the chat never shows error cards or [Error: …] markers.
        onError: (error) => {
          // Detached stream (mid-stream switch / stop) surfacing as an error
          // on this transport: every aborter owns its own state transition —
          // never toast or touch global state from here.
          disarmStreamWatchdog();
          if (controller.signal.aborted) return; // settleKind stays 'live'
          console.error('[chat] stream error:', error);
          flushStreamWriteNow();
          // SECOND-LINE ongoing check (2026-09-26): a transport-level
          // "HTTP 4xx …message ongoing…" whose text would ALSO match the
          // busy classifier ("busy/capacity/concurrent" phrasing) must
          // never schedule a resend — the chat has a live server-side
          // turn and same-id re-POSTs brick it.
          if (isMessageOngoingRejection('', error.message)) {
            handleOngoingRejection('', error.message);
            return;
          }
          // Busy-text failures with no machine code ("Model is currently at
          // capacity…") never reach onLimitHit (classifyLimitError returns
          // null) — the auto-retry covers them here, but ONLY on a clean
          // busy (no partial answer yet; a mid-stream failure with content
          // keeps the partial as the outcome).
          if (classifyBusyRetry(null, '', error.message) === 'busy' && !turnHasAssistantContent(spec.assistantId)) {
            settleKind = 'pending-retry'; // the 10 s resend owns the turn
            if (abortControllerRef.current === controller) abortControllerRef.current = null;
            scheduleBusyRetry(spec, error.message);
            return;
          }
          // PERSIST GATE: content already streamed means the server task
          // started — it may STILL be running (our transport died, the
          // worker did not). The server's own record + the continue replay
          // are the recovery; never full-replace over them.
          classifyTransportFailure();
          showErrorToast(error, 'Stream error');
          discardFailedAssistant(spec.assistantId);
          setIsStreaming(false);
          // Release the controller ref: a terminal error leaves a NON-aborted
          // controller here — hasLiveSendTransport() would keep returning
          // true and the in-flight hard lock (handleSend / handleCaptchaSolved)
          // would refuse EVERY later send on this chat ("Another message is
          // already in flight") until a chat switch nulled it. Identity-
          // guarded: a newer transport's ref is never released.
          if (abortControllerRef.current === controller) abortControllerRef.current = null;
        },
      }, controller.signal, captchaVerifyParam, protocol);

      // Post-settle persistence: GATED (2026-09-27). The old unconditional
      // call — "also covers abort: the SSE reader surfaces AbortError as
      // onDone" — was the mid-stream-switch bricking root cause: a
      // mid-stream switch/stop/quiet-close settle leaves the turn LIVE
      // server-side, and a client full-replace in that window races the
      // server's own writes for the same record. persistTurn now runs only
      // for a TERMINAL settle (completed / clean failure). The server
      // persists the running turn itself; /api/chat/continue replays it on
      // return, and the next completed turn's persist re-syncs the record.
      // V2 (worklog R3/R4): for completion_version "2" chats even the
      // terminal-settle write is OFF-CONTRACT — the web's `vr` gate skips
      // ALL content full-replaces (the server's own task writes are the
      // record). persistTurn's internal v2 gate enforces that; the title
      // sync below still runs (read-only).
      if (turnSettlePersist()) {
        await persistTurn({ chatId: spec.activeChatId, protocol });

        // Server-side background title generation lands shortly after the
        // stream — surface the generated chat name in the header (R2 §5.4).
        scheduleTitleSync(spec.activeChatId);
      }

    } catch (err) {
      // Belt-and-braces: if an abort ever THROWS on some transport (it
      // normally settles as onDone), the switch/stop already owns the state.
      disarmStreamWatchdog();
      if (controller.signal.aborted) return;
      // (Language-lock contract fallback removed 2026-09-24 with the lock
      // itself — see the REMOVED block comment above.)
      console.error('[chat] stream failed:', err);
      classifyTransportFailure();
      // Same ref-release as the onError terminal branch: a non-aborted
      // throw (workspace-prep failure, scene-extra resolution, persist
      // race) must not leave a live-looking controller in the ref — the
      // in-flight hard lock would refuse every later send on this chat.
      if (abortControllerRef.current === controller) abortControllerRef.current = null;
      showErrorToast(err, 'Failed to send message');
      discardFailedAssistant(spec.assistantId);
      setIsStreaming(false);
      // Persist the surviving messages (partial answers stay; empty
      // failures vanish — nothing error-marked is ever written) — but ONLY
      // a clean failure (nothing streamed). A mid-stream failure leaves
      // the server task possibly running: the server's records own the
      // partial; a full-replace here races them.
      if (turnSettlePersist()) {
        await persistTurn({ chatId: spec.activeChatId, protocol });
      }
    }
  }, [applyMessages, persistTurn, parkTurnForCaptcha, clearCaptchaFallback, rollbackFailedTurn, scheduleTitleSync, discardFailedAssistant, attachLiveStream, coalesceStreamWrite, flushStreamWriteNow, clearQuietCloseTimer, clearBusyRetry, scheduleBusyRetry, turnHasAssistantContent, armStreamWatchdog, resetStreamWatchdog, disarmStreamWatchdog, setIsStreaming, probeRunningTasks, resumeOrRestartTurn, user]);

  // Publish the latest park/runStream for the busy auto-retry (ref avoids
  // the scheduleBusyRetry → parkTurnForCaptcha/runStream declaration cycle).
  useEffect(() => {
    parkTurnForCaptchaRef.current = parkTurnForCaptcha;
  }, [parkTurnForCaptcha]);
  useEffect(() => {
    runStreamRef.current = runStream;
  }, [runStream]);

  /** Captcha solved → reset the parked bubble and retry the SAME turn.
   * Idempotent: the captchaTurnRef null-check makes a duplicate solve (late
   * engine token racing the recovery modal, or double delivery) a no-op.
   * 2026-09-26 hardening (Windows retryParkedTurn, use-chat-stream.ts
   * :2433-2511): the verified retry now clears the IN-FLIGHT HARD LOCK and
   * the RESEND PRE-FLIGHT before it may ride the wire ('self' → listen,
   * 'other' → stand down; 'clear' | 'unknown' → proceed — a captcha
   * rejection is an airtight no-start proof), and a parked-from-busy
   * new-chat turn recreates its chat first ([WAVE47]). */
  const handleCaptchaSolved = useCallback(async (captchaVerifyParam: string | Record<string, unknown>) => {
    setCaptchaVisible(false);
    setCaptchaFullscreen(false);
    clearCaptchaFallback();
    setModalActive(false);
    const spec = captchaTurnRef.current;
    captchaTurnRef.current = null;
    if (!spec) return;

    // ── IN-FLIGHT HARD LOCK (2026-09-26) ──
    // Same contract as handleSend's lock: a live transport / pending resend
    // means this verified retry must NOT install a second wire send. Unlike
    // handleSend this cannot throw into a catch (the captcha-solve callers
    // float the promise) — the refusal is handled HERE: roll the parked
    // turn back (text back into the composer) with a clear toast.
    if (hasLiveSendTransport() || busyRetryRef.current !== null) {
      console.error('[chat] captcha retry refused: a send/attach transport is already in flight for this chat');
      rollbackFailedTurn(spec, 'ongoing', 'Another message is already in flight in this chat.');
      return;
    }
    // ── RESEND PRE-FLIGHT (2026-09-26) ──
    // The captcha rejection is an AIRTIGHT no-start proof (the challenge
    // gate runs before the model — R2 §3.8), so id reuse is safe and
    // 'unknown' may proceed (the onMessageOngoing net catches the rare
    // "another task started meanwhile" miss). But the SERVER's own truth
    // still wins when we CAN read it: 'self' → the parked turn is ALREADY
    // running (a half-registered attempt) → listen, never re-send;
    // 'other' → another message owns the chat → stand down.
    const gate = await resendPreFlight(spec.activeChatId, spec.assistantId);
    if (chatIdRef.current !== spec.activeChatId) return; // chat switched under the probe
    // Post-probe re-check (the probe is async — up to 8 s): a user send or
    // a quiet-close re-attach may have taken the wire during the gap. If
    // anything live owns the chat now, this verified retry stands down
    // instead of installing a second wire send.
    if (hasLiveSendTransport() || busyRetryRef.current !== null) {
      console.warn('[chat] captcha retry stood down: a transport took the wire while the pre-flight probe ran');
      return;
    }
    if (gate === 'self') {
      console.warn('[chat] captcha retry stood down: the parked turn is already running server-side — attaching instead of resending');
      applyMessages(prev =>
        prev.some(m => m.id === spec.assistantId) ? prev : [...prev, spec.assistantMsg],
      );
      activeTurnAssistantIdRef.current = spec.assistantId;
      await attachLiveStream(spec.assistantId);
      return;
    }
    if (gate === 'other') {
      console.warn('[chat] captcha retry stood down: another task is running in this chat — rolling the parked turn back');
      rollbackFailedTurn(spec, 'ongoing', 'Another message is currently running in this chat.');
      await probeRunningTasks({ reattach: true });
      return;
    }
    // 'clear' | 'unknown' → the verified retry proceeds.
    // [WAVE47] A PARKED-FROM-BUSY new-chat turn recreates its chat first:
    // nothing reached the server since the busy rejection, so the old id is
    // still dead. (A park fired by an IN-STREAM captcha demand keeps the
    // same id — the server accepted it before challenging.)
    let activeSpec = spec;
    if (spec.createdChat && spec.parkedFromBusy) {
      const freshId = await recreateChatForRetry(spec);
      if (!freshId) {
        console.warn('[chat][handleCaptchaSolved] fresh chat creation failed — rolling the parked turn back');
        rollbackFailedTurn(spec, 'concurrency', 'Could not start a new chat for the retry.');
        return;
      }
      activeSpec = { ...spec, activeChatId: freshId, activeSessionId: freshId, parkedFromBusy: false };
      if (chatIdRef.current !== freshId) return;
      if (hasLiveSendTransport() || busyRetryRef.current !== null) return;
    }
    // Clear any error state from the challenged attempt; the same assistant
    // bubble keeps collecting the retried stream's tokens.
    applyMessages(prev => prev.map(m =>
      m.id === activeSpec.assistantId ? { ...m, done: false, error: null } : m
    ));
    setIsStreaming(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    await runStream(activeSpec, controller, captchaVerifyParam);
  }, [applyMessages, runStream, clearCaptchaFallback, setIsStreaming, rollbackFailedTurn, hasLiveSendTransport, attachLiveStream, probeRunningTasks, recreateChatForRetry]);

  // Task 20 FIX 1c: publish the latest handleCaptchaSolved for
  // parkTurnForCaptcha's background-mint recovery (ref avoids the
  // park → solved → runStream → park useCallback cycle).
  useEffect(() => {
    retryParkedTurnRef.current = handleCaptchaSolved;
  }, [handleCaptchaSolved]);

  /** User closed the challenge without solving → fail the parked turn. */
  const handleCaptchaDismissed = useCallback(() => {
    setCaptchaVisible(false);
    setCaptchaFullscreen(false);
    clearCaptchaFallback();
    setModalActive(false);
    const spec = captchaTurnRef.current;
    captchaTurnRef.current = null;
    if (!spec) return;
    // Toast-only errors (user directive): no error bubble in the chat.
    showToast({
      variant: 'warning',
      label: 'Verification cancelled',
      description: 'Security verification was cancelled — your message was not answered.',
    });
    discardFailedAssistant(spec.assistantId);
    void persistTurn();
  }, [persistTurn, clearCaptchaFallback, discardFailedAssistant]);

  /** SILENT RETRY (Task 16 / T4-stall fix): a late engine auto-pass mints
   * with NO waiter after the 15s park timeout — the engine hands the token
   * here so the parked turn retries with zero UI. handleCaptchaSolved is
   * idempotent (captchaTurnRef null-check) so a token that races the
   * recovery modal or a duplicate delivery stays safe. */
  useEffect(() => {
    setSilentTokenHandler((captchaVerifyParam) => {
      if (!captchaTurnRef.current) return; // nobody parked — token stays cached
      void handleCaptchaSolved(captchaVerifyParam);
    });
    return () => setSilentTokenHandler(null);
  }, [handleCaptchaSolved]);

  /** A REAL interactive challenge just rendered inside the hidden engine
   * page (challenge_visible). Surface THAT WebView fullscreen — the user
   * solves it in-place, in the same page/session that will consume the
   * token. The old CaptchaModal is fallback-only now.
   *
   * Task 20 FIX 5: flip ONLY when something is actually in flight — a
   * parked turn OR an outstanding mint. challenge_visible with neither
   * (engine-page DOM churn between mints) must not blindside the user
   * with a fullscreen takeover; engine.ts still latches challengeMode on
   * the event, and FIX 2 clears that latch on the next solve. */
  const handleChallengeVisible = useCallback(() => {
    if (captchaTurnRef.current || isMintPending()) {
      setCaptchaFullscreen(true);
    }
  }, []);

  /** Task 39-3: `composerAttachments` are the chips the user is sending
   *  with (default [] — the [WAVE64-askUser] resume path bypasses this
   *  entirely: it never carries composer chips).
   *  Only chips whose upload SETTLED as 'uploaded' become turn files; an
   *  in-flight chip can never reach here (the composer blocks send while
   *  uploading) and an 'error' chip is skipped (its failure already toasted
   *  — the turn goes out without it, web-parity behavior). */
  const handleSend = useCallback(async (text: string, composerAttachments: ComposerAttachment[] = []) => {
    if (chatLoadingRef.current) {
      return;
    }

    // ── 100%-detection send guard ────────────────────────────────────
    // (user: "if a message is ongoing, we need to 100% be able to detect
    // it ... if someone tries to send a message in that chat during that
    // time, that chat is loading crashing forever — nothing ever loads")
    // A send into a chat whose previous turn is still generating wedges
    // the chat: the server never delivers for the second turn, the
    // transport hangs, and the screen bricks. THREE positive signals block
    // the send — the local listener (synchronous ref), an unfinished last
    // assistant record (R3 done:false), and the server's /api/tasks/running
    // truth (web parity, R5 §2). Reads are ref-based so they can never see
    // a stale render.
    const lastAssistant = [...messagesRef.current].reverse().find(m => m.role === 'assistant');
    const unfinishedTurn =
      !!lastAssistant &&
      lastAssistant.done === false &&
      !lastAssistant.error &&
      !stoppedTurnIdsRef.current.has(lastAssistant.id);
    const serverRunning = !!chatIdRef.current && runningChatIdsRef.current.has(chatIdRef.current);
    if (isStreamingRef.current || unfinishedTurn || serverRunning) {
      const attachFailed = !!lastAssistant && attachTriedRef.current.has(lastAssistant.id);
      if (unfinishedTurn && !isStreamingRef.current && !serverRunning && runningTasksKnownRef.current) {
        // DEAD turn (NEW-CHAT RETRY FIX, 2026-10-02 — Windows ff3c3f9): the
        // worker is gone — settle it locally (partial stays) and let THIS
        // send proceed. Server truth (a successful tasks/running read — a
        // guest 403 counts — lists no running task for this chat + nothing
        // streams locally) is the sole gate now; the previous extra
        // `attachFailed` requirement forced every failed first turn through
        // one wasted attach round (the "it tries to load the chat but chat
        // has not started yet" report) before the guard was allowed to
        // recover. The chat must never be held hostage by a turn nobody can
        // listen to.
        applyMessages(prev => prev.map(m => (m.id === lastAssistant!.id ? { ...m, done: true } : m)));
      } else {
        showToast({
          variant: 'warning',
          label: 'Still generating',
          description: 'The previous response is still running in this chat. Stop it or wait for it to finish.',
        });
        // Refresh server truth NOW (throttled by the probe lock) — the next
        // attempt settles or the re-attach inside the probe reconnects the
        // listener, so this guard can never wedge into a permanent block.
        void probeRunningTasks({ reattach: true });
        // Recover the listener ONLY when there is server-side evidence the
        // turn actually runs (serverRunning — the running-task map lists
        // this chat). NEW-CHAT RETRY FIX: a never-started turn (fresh chat
        // whose first request died) has no task to continue — attaching
        // here 404'd and wedged the chat; the probe above owns recovery
        // for every case where a task genuinely exists.
        if (lastAssistant && unfinishedTurn && !isStreamingRef.current && !attachFailed && serverRunning) {
          void attachLiveStream(lastAssistant.id);
        }
        return;
      }
    }
    const uploadedChips = composerAttachments.filter(a => a.status === 'uploaded' && a.uploadedFile);
    // R6 §2b/§4a: FileItem wire objects (url = /api/v1/files/{id}, name
    // URI-encoded, full server FileResponse under `file`).
    const turnFiles: MessageFile[] = uploadedChips.map(a => toMessageFile(a.uploadedFile!));

    // File-delivery fallback (user directive, 2026-09-27): append the
    // per-file download URLs (meta.cdn_url signed CDN first, then the
    // id-based /files/{id}/content route) to the outgoing text so the
    // receiving agent can fetch the files itself when the platform's
    // upload→workspace delivery drops them. Plain text turns never get a
    // note. spec.text keeps the ORIGINAL draft (rollback restore);
    // wireText is what rides the wire and the user bubble.
    const fallbackNote = buildFileFallbackNote(turnFiles, { token });
    const outgoingText = fallbackNote
      ? text
        ? `${text}\n\n${fallbackNote}`
        : fallbackNote
      : text;

    // Model is stamped per turn; once messages exist it is locked in the UI
    // (user directive — matches z.ai web behavior).
    const activeModel = modelRef.current;
    const cfg = configRef.current;

    // Add user message — timestamp in unix SECONDS (z.ai contract, R3 §2.6).
    // childrenIds back-linked per R3 id-tree contract (review 4-a B2).
    // Task 39-3: the turn's uploaded files ride the message record
    // (Message.files — same MessageFile shape the server stores).
    const assistantId = uuidv4();
    // handleStop's fallback target for OWN turns (attach mode uses
    // activeAttachIdRef) — the id the server knows as task_id (R5 §16).
    activeTurnAssistantIdRef.current = assistantId;
    const userMsg: Message = {
      id: uuidv4(),
      parentId: messages.length > 0 ? messages[messages.length - 1].id : null,
      childrenIds: [assistantId],
      role: 'user',
      content: outgoingText,
      timestamp: Math.floor(Date.now() / 1000),
      done: true,
      ...(turnFiles.length > 0 ? { files: turnFiles } : {}),
    };

    // Add empty assistant message (will be filled by stream)
    const assistantMsg: Message = {
      id: assistantId,
      parentId: userMsg.id,
      childrenIds: [],
      role: 'assistant',
      content: '',
      timestamp: Math.floor(Date.now() / 1000),
      done: false,
      model: activeModel,
      modelName: selectedModelName,
      modelIdx: 0,
    };

    // Round 36: a FIRST send on a fresh chat mounts the FlatList (0 →
    // populated) — the inverted mount starts at offset 0 (the newest end),
    // so the new turn is on screen by construction; the follower only needs
    // to be armed for the stream flush growth. Later sends keep the same
    // conditional follow-anchor stick.
    const firstSend = messagesRef.current.length === 0;
    applyMessages(prev => {
      // Back-link the previous leaf's childrenIds to this new user message.
      const withBacklink = prev.length
        ? prev.map((m, i) =>
            i === prev.length - 1
              ? { ...m, childrenIds: m.childrenIds.includes(userMsg.id) ? m.childrenIds : [...m.childrenIds, userMsg.id] }
              : m
          )
        : prev;
      // Deferred assistant bubble (user: "show the messages only if there
      // is messages, dont try to force it"): ONLY the user bubble mounts
      // here. The app used to force an empty assistant bubble + shimmer
      // assuming the stream connects — but a busy model can deliver
      // nothing, leaving a stuck empty row. runStream mounts the assistant
      // bubble on the FIRST sign of stream life instead (spec.assistantMsg).
      return [...withBacklink, userMsg];
    });
    if (firstSend) {
      followBottomRef.current = true; // a fresh send re-engages the follower
    }
    setIsStreaming(true);

    try {
      // BN()-parity captcha token (R1 §19.17): the web mints a token via
      // `await BN()` before EVERY completion and attaches it as
      // captcha_verify_param — low-risk sessions auto-pass with no UI. Fire
      // the mint in parallel with chat creation so the warm-engine path adds
      // no serial latency; null ⇒ send without token (the reactive modal
      // path covers FRONTEND_CAPTCHA_REQUIRED).
      // FIX 3: the wait cap is 15s (was 5s) — a cold-start TRACELESS mint
      // took >5s on device, so send #1 went out token-less and burned a
      // round-trip on FRONTEND_CAPTCHA_REQUIRED (modal flash). Awaiting the
      // mint here (after createChat, still before the stream) removes the
      // token-less cold-start send whenever the mint finishes within 15s.
      const captchaTokenPromise = requestCaptchaToken(15000);

      // Create chat if needed
      let activeChatId = chatId;
      let activeSessionId = sessionId;
      // [WAVE47] THIS send creates the chat — a busy-class failure of this
      // turn means the chat NEVER landed server-side, so its retries start
      // FRESH chats (scheduleBusyRetry's new-chat busy path) and a terminal
      // rollback unbinds the dead id (rollbackFailedTurn).
      const chatWasCreated = !activeChatId;

      if (!activeChatId) {
        // R3 §7.9 create-payload parity: agent-mode chats MUST be filed as
        // type 'general_agent' (with the scene flags) — the list endpoint's
        // type=agent filter matches on this, so WITHOUT it agent-mode chats
        // land in the default bucket and the agent history listing is empty
        // (the "agent chat history fetch is missing" root cause).
        //
        // AGENT-MODE "Internal error" ROOT CAUSE (2026-09-25, raw-bundle
        // audit offset 2834624 + 2853329): the web creates the chat with the
        // NEW USER MESSAGE ALREADY INSIDE history —
        //   `er && Ye.messages[Ye.currentId].parentId===null → rr(Ye,Tn)`
        //   rr body: {…, history: jt (clone of Ye), …} — Ye.messages[Mr] is
        //   the just-added user stub. v2 storage keys message ROWS off these
        //   history.messages stubs (see e5e7522: hydration is
        //   "POST /chats/{id}/messages/batch keyed by history.messages
        //   stubs"), so the row exists BEFORE completions is sent and
        //   `current_user_message_id` resolves server-side. This app created
        //   the chat with an EMPTY history — the completions' user-message id
        //   referenced a row that DID NOT EXIST. The default (chat) runtime
        //   ingests the raw messages array and never anchors on the row, so
        //   chat mode kept working; the general_agent runtime anchors the run
        //   on current_user_message_id → unhandled 500 {"detail":"Internal
        //   error"} on EVERY send, new chat included (the turn never
        //   persists, so retries stay poisoned — the "still bricked" report).
        // Fix: create with the web-exact user stub
        // {id, parentId, childrenIds, role:'user', content, timestamp(sec),
        //  models:[model], files?} + currentId = userMsg.id (offset 2834468:
        //  xr={id:Mr,parentId:…,childrenIds:[],role:"user",content:Ye,
        //  files:…,timestamp:Math.floor(Date.now()/1e3),models:s(ke)}).
        // childrenIds rides the LOCAL backlink ([assistantId]); the web's
        // create-time stub has [] (the assistant is tree-linked post-stream)
        // but a backlink on a user row is inert server-side and keeps the
        // on-device shape identical to the persisted turn.
        const chat = await createChat({
          title: 'New Chat',
          models: [activeModel],
          messages: [],
          params: {},
          currentId: userMsg.id,
          history: {
            currentId: userMsg.id,
            messages: {
              [userMsg.id]: {
                id: userMsg.id,
                parentId: userMsg.parentId,
                childrenIds: userMsg.childrenIds,
                role: 'user',
                content: userMsg.content,
                timestamp: userMsg.timestamp,
                models: [activeModel],
                ...(turnFiles.length > 0 ? { files: turnFiles } : {}),
              },
            },
          },
          files: [],
          // V2 PARITY (web `rr`, worklog R10): the web always rides
          // message_version: 1 on /chats/new (st=Ce(1) default — the
          // server-side storage-row version marker).
          message_version: 1,
          ...(isAgentMode
            ? { type: 'general_agent', flags: [cfg.agentScene], timestamp: Date.now() }
            : { type: 'default', timestamp: Date.now() }),
        });
        activeChatId = chat.id;
        activeSessionId = chat.id; // session_id == chat_id for default type
        chatIdRef.current = activeChatId;
        setChatId(activeChatId);
        setSessionId(activeSessionId);
        // V2 protocol resolution for the NEW record: per-chat field ?? the
        // global config (the server stamps new chats per its rollout flag).
        completionVersionRef.current =
          chat.completion_version === '1' || chat.completion_version === '2'
            ? chat.completion_version
            : getCachedCompletionProtocol();
      }

      // Stream the completion (features per R2 §2; agent scene per R5 §7.1).
      // runStream owns the SSE lifecycle, error routing, the captcha
      // challenge flow (R1 §14 / R2 §6.3) and turn persistence.
      // FIX 3: the mint ran in parallel with createChat; await it before
      // starting the stream.
      const captchaToken = await captchaTokenPromise;

      // FIX A (never token-less): the web mints a fresh param before EVERY
      // send (BN parity, R1 §19.17) — a token-less first send is an
      // off-contract flow with no parity guarantee (Task 11), and its
      // verified retry 500s in-stream (INTERNAL_ERROR, 2/2 on device).
      // sentWithParam records the attempt's param state for FIX B id
      // regeneration if a later verified attempt is rejected.
      const spec: TurnSpec = {
        activeChatId,
        activeSessionId: activeSessionId!,
        activeModel,
        text,
        wireText: outgoingText,
        files: turnFiles,
        composerAttachments,
        userMsgId: userMsg.id,
        userMsgParentId: userMsg.parentId,
        assistantId,
        assistantMsg,
        agentMode: isAgentMode,
        cfg,
        // [WAVE69/70-PORT] plugin selection at SEND time — rides every
        // send (and every retry of this spec) as plugin_refs.
        pluginRefs: getSelectedPluginRefs(),
        sentWithParam: !!captchaToken,
        isFirstTurn: firstSend,
        // [WAVE47] chat-creating turn marker (see the capture above).
        createdChat: chatWasCreated,
      };
      // Task 39-3: the spec captured the chips — NOW the composer clears
      // them (mirror of the text clearing; from here the files live on the
      // spec / user message, and a limit-rollback restores them from the
      // spec). The captcha-park branch below also benefits: the parked spec
      // keeps its files through the retry. SUBTRACTIVE clear: chips the
      // user added while this send was in flight (createChat + captcha mint
      // can take seconds) belong to the NEXT turn and must survive.
      // [WAVE63-analog / P-15] the sent chips leave the composer for good
      // unless a rollback restores them — desktop's withoutComposerAttachments
      // reclaims at this exact site; a rollback-restore chip then loses only
      // its local thumbnail (uploads are server-side, re-send unaffected).
      if (composerAttachments.length > 0) {
        releaseAttachmentCacheFiles(composerAttachments);
        setAttachments(prev => prev.filter(a => !composerAttachments.some(c => c.id === a.id)));
      }

      if (!captchaToken) {
        // FIX A: DO NOT call streamChatCompletion — route into the SAME
        // parked-turn + silent-solve machinery as the in-stream
        // FRONTEND_CAPTCHA_REQUIRED demand: the turn parks (toast only —
        // no modal), the hidden engine auto-solves (TRACELESS), and the
        // verified retry carries the param. 25s stall → recovery modal.
        // The mint timeout is this turn's first captcha demand — count it
        // toward the >3 retry cap so a broken mint cannot loop forever.
        captchaAttemptsRef.current = 1;
        setIsStreaming(false);
        parkTurnForCaptcha(spec);
        return;
      }

      // ── IN-FLIGHT HARD LOCK (2026-09-26 — "the double send must NEVER
      // happen, even via bug") ──
      // The render-path send guard above is the FIRST line (isStreaming /
      // unfinishedTurn / serverRunning). This is the LAST line: the engine
      // itself refuses to install a second concurrent send when a live
      // transport, a pending quiet-close re-attach, or a pending busy resend
      // already owns this chat's wire. A refusal can only mean a UI bug
      // raced past the guard — we throw, the catch below discards this
      // turn's leftovers, and NO second completions POST ever rides the
      // wire for the same chat.
      if (hasLiveSendTransport() || busyRetryRef.current !== null) {
        throw new Error('Another message is already in flight in this chat.');
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      captchaAttemptsRef.current = 0;

      await runStream(spec, controller, captchaToken);

    } catch (err) {
      console.error('[chat] send error:', err);
      showErrorToast(err, 'Failed to send message');
      discardFailedAssistant(assistantId);
      // 2026-09-26 hardening: only release the streaming flag when NO live
      // (non-aborted) transport remains. If the in-flight hard lock refused
      // this send because another stream still owns the chat's wire (a UI
      // bug raced past the send guard), blindly flipping streaming false
      // would kill the LIVE stream's pause button — the refusal must cost
      // only THIS turn, never the in-flight one.
      if (!hasLiveSendTransport()) setIsStreaming(false);
      // Task 39-3: createChat failed but the user bubble STAYS (parity) —
      // the message consumed the chips, so clear them like the text
      // (subtractive — later-added chips are the next turn's).
      // [WAVE63-analog / P-15] desktop releases at the catch-path clear too
      // (withoutComposerAttachments, ChatScreen.tsx:1887-1889).
      if (composerAttachments.length > 0) {
        releaseAttachmentCacheFiles(composerAttachments);
        setAttachments(prev => prev.filter(a => !composerAttachments.some(c => c.id === a.id)));
      }
      // Persist the surviving messages — a failed turn must not break the chat.
      await persistTurn();
    }
  }, [chatId, sessionId, selectedModelName, messages, isAgentMode, applyMessages, persistTurn, runStream, parkTurnForCaptcha, discardFailedAssistant, attachLiveStream, probeRunningTasks, setIsStreaming, hasLiveSendTransport, token]);

  /** [WAVE64-askUser] AskUserQuestion answers → the INTERRUPT-RESUME send
   *  (web composer contract, analysis/chatzai/FINDINGS-askuser.md §3 —
   *  Windows ChatScreen handleAskUserResume parity).
   *
   *  The old plain-text follow-up could NEVER be delivered: the 100%-
   *  detection send guard blocked it while the parked turn sat done:false
   *  ("Still generating" toast, answer silently dropped) and the body lacked
   *  extra.interrupt_resume, so even a forced send could not rewrite the
   *  pending tool call. This path is the ONE sanctioned send into a running
   *  turn:
   *    · detaches the quiet-close attach loop (the resume SEND owns the wire);
   *    · flips the card locally (results[i] set on the parked row — the
   *      accumulator seeds from the SAME injected blocks, so the continuation
   *      snapshot keeps the answered state and never reverts it);
   *    · sends messages [{role:'user', content:'_'}] + extra.interrupt_resume
   *      {message_id, tool_call_id, resume_type:'AskUserQuestion',
   *      payload:{answers}|{}, skip} — v2 anchors current_user_message_id
   *      (fresh id for the "_" row) + _parent_id (the parked assistant row —
   *      the tree leaf) and reuses the parked assistant id so the server
   *      continues the SAME row;
   *    · suppresses the "_" user bubble locally (nothing optimistic mounts);
   *    · routes a missing captcha mint through the SAME parked-turn retry
   *      machinery as a normal send (the spec carries interruptResume +
   *      resumeSeedBlocks through parkTurnForCaptcha unchanged). */
  const handleAskUserResume = useCallback(
    async (payload: { answers?: AskUserAnswer[]; skip: boolean }, ref: AskUserCallRef) => {
      const activeChatId = chatIdRef.current;
      if (!activeChatId) return;
      // The parked row must still be the live tail.
      const parked = messagesRef.current.find(m => m.id === ref.messageId && m.role === 'assistant');
      if (!parked || !Array.isArray(parked.content_blocks)) return;

      // (a) Inject the answer result into the parked row's blocks — flips
      //     the card to the answered/skipped state immediately.
      const injectedBlocks = parked.content_blocks.map(b => {
        if (!isToolCallsBlock(b)) return b;
        const idx = b.content.findIndex(
          c => c?.id === ref.toolCallId && c?.function?.name === 'AskUserQuestion',
        );
        if (idx < 0) return b;
        const results = Array.isArray(b.results) ? [...b.results] : [];
        results[idx] = {
          status: 'completed',
          content: payload.skip ? 'skipped' : JSON.stringify({ answers: payload.answers ?? [] }),
        };
        return { ...b, results };
      });
      applyMessages(prev =>
        prev.map(m => (m.id === ref.messageId ? { ...m, content_blocks: injectedBlocks } : m)),
      );

      // (b) The resume SEND owns the wire: kill the quiet-close attach loop
      //     listening to the parked turn (detachStream aborts + resets the
      //     block pipeline + attach-retry hygiene).
      detachStream();

      // (c) Build the interrupt-resume spec. No "_" user bubble mounts —
      //     runStream's ensureAssistantBubble no-ops (the parked row is
      //     already in the list) and nothing else adds a user row on this
      //     path (handleSend's optimistic mount is bypassed entirely).
      const resume: AskUserResume = {
        message_id: ref.messageId,
        tool_call_id: ref.toolCallId,
        resume_type: 'AskUserQuestion',
        payload: payload.skip ? {} : { answers: payload.answers ?? [] },
        skip: !!payload.skip,
      };
      const userMsgId = uuidv4();
      const spec: TurnSpec = {
        activeChatId,
        activeSessionId: sessionId || activeChatId,
        activeModel: modelRef.current,
        text: '_',
        wireText: '_',
        files: [],
        composerAttachments: [],
        userMsgId,
        userMsgParentId: ref.messageId, // v2 anchor: the tree leaf (the parked row)
        assistantId: ref.messageId, // same-row continuation
        assistantMsg: { ...parked, content_blocks: injectedBlocks },
        agentMode: isAgentModeRef.current,
        cfg: { ...configRef.current },
        // [WAVE69/70-PORT] the composer's live plugin selection rides
        // resume turns too (web parity: chips attach to every send).
        pluginRefs: getSelectedPluginRefs(),
        sentWithParam: false, // corrected below when the mint resolves
        isFirstTurn: false,
        interruptResume: resume,
        resumeSeedBlocks: injectedBlocks,
      };

      followBottomRef.current = true;
      setIsStreaming(true);
      try {
        // Same BN()-parity mint as a normal send — a token-less resume
        // routes into the parked-turn + silent-solve machinery.
        const captchaToken = await requestCaptchaToken(15000);
        spec.sentWithParam = !!captchaToken;
        if (!captchaToken) {
          captchaAttemptsRef.current = 1;
          setIsStreaming(false);
          parkTurnForCaptcha(spec);
          return;
        }
        // ── IN-FLIGHT HARD LOCK (same contract as handleSend) ──
        if (hasLiveSendTransport() || busyRetryRef.current !== null) {
          throw new Error('Another message is already in flight in this chat.');
        }
        const controller = new AbortController();
        abortControllerRef.current = controller;
        captchaAttemptsRef.current = 0;
        await runStream(spec, controller, captchaToken);
      } catch (err) {
        console.error('[chat] askUser resume error:', err);
        showErrorToast(err, 'Failed to submit answers');
        // Never discard the parked row here — the injected answers stay
        // visible; only release the streaming flag when no live transport
        // remains (a racing live stream must keep its pause button).
        if (!hasLiveSendTransport()) setIsStreaming(false);
      }
    },
    [applyMessages, detachStream, persistTurn, parkTurnForCaptcha, runStream, sessionId, setIsStreaming, hasLiveSendTransport],
  );

  const handleAskSubmit = useCallback(
    (answers: AskUserAnswer[], ref: AskUserCallRef) => {
      void handleAskUserResume({ answers, skip: false }, ref);
    },
    [handleAskUserResume],
  );
  const handleAskSkip = useCallback(
    (ref: AskUserCallRef) => {
      void handleAskUserResume({ skip: true }, ref);
    },
    [handleAskUserResume],
  );

  const handleStop = useCallback(() => {
    // Which turn is live? Attach mode listens by message id; an own turn by
    // the send's assistant id. Both are the server's task_id (R5 §16: 1).
    const stopId = activeAttachIdRef.current ?? activeTurnAssistantIdRef.current;
    if (stopId) {
      // Register BEFORE aborting: the onDone settle path must see this id as
      // stopped so the quiet-close loop and the running-task poller never
      // resurrect a turn the user explicitly killed.
      stoppedTurnIdsRef.current.add(stopId);
      // Tell the SERVER to stop too — aborting the local listener does not
      // stop the worker (R2 §6.5); without this the task stays listed in
      // /api/tasks/running and every chat open re-attaches to it.
      void stopTask(stopId);
    }
    // Kill the quiet-close re-attach loop AND any pending busy auto-resend:
    // an explicit stop ends the turn locally — no re-attach, no 10 s resend,
    // pause button settles to send.
    clearQuietCloseTimer();
    clearBusyRetry();
    disarmStreamWatchdog();
    attachRetryCountRef.current = 0;
    activeAttachIdRef.current = null;
    activeTurnAssistantIdRef.current = null;
    abortControllerRef.current?.abort();
    setIsStreaming(false);
  }, [clearQuietCloseTimer, clearBusyRetry, disarmStreamWatchdog, setIsStreaming]);

  const handleModelSelect = useCallback((modelId: string, modelName: string) => {
    setSelectedModel(modelId);
    setSelectedModelName(modelName);
    // Preference tracking (user directive): a pick on a NOT-yet-started chat
    // is remembered per mode; opened history chats do NOT touch the pref.
    if (!chatStartedRef.current) {
      void savePreferredModel(isAgentModeRef.current ? 'agent' : 'chat', { id: modelId, name: modelName });
    }
  }, []);

  /** A chat has started the moment its first message is on screen — model
   * AND mode are then locked everywhere (composer toggle/picker + drawer
   * selector) until New chat resets the screen. Moved above the mode
   * handlers so their useCallback deps can read it. */
  const chatStarted = messages.length > 0 || !!chatId;

  /** Composer mode toggle (chat ⇄ agent). Fresh chat only: restore the
   * mode's remembered model (lib/model-prefs) — an active conversation
   * never changes model/mode (locked). */
  const handleToggleMode = useCallback(() => {
    const next = !isAgentMode;
    setIsAgentMode(next);
    // Fresh chat only: restore the mode's remembered model.
    if (!chatStarted) void applyModelPreference(next ? 'agent' : 'chat');
  }, [isAgentMode, chatStarted, applyModelPreference]);

  // (The old handleHistoryModeChange — the pre-round-12 drawer/composer SYNC
  // seam — is REMOVED with the dead drawer props: the drawer's Chat/Agent
  // tabs are drawer-OWNED local filter state (Windows round-12 decoupling,
  // P-01/P-18) and never touch the composer's mode.)

  // ── Task 39-3: the real upload pipeline ────────────────────────────────
  // AttachSheet picked natively → assets arrive here. Chips are added
  // OPTIMISTICALLY (status 'uploading') and each asset uploads in
  // parallel; per-file status transitions 'uploading' → 'uploaded' |
  // 'error', errors toast per file and the rest continue. A chip whose
  // upload failed stays removable; the send gate skips it.
  //
  // (Plan's 'picking' chip status collapsed into 'uploading': picking
  // completes inside AttachSheet BEFORE assets reach the screen, so the
  // screen never sees a mid-pick chip — one state fewer.)
  const handleAssetsPicked = useCallback((assets: PickedAsset[]) => {
    if (assets.length === 0) return;
    // Dedupe by name+size — against the chips already in the composer AND
    // within this batch (re-picking the same photo twice must not stack).
    const seen = new Set(attachmentsRef.current.map(a => `${a.name}::${a.size}`));
    const pending: Array<{ chip: ComposerAttachment; asset: PickedAsset }> = [];
    const oversize: string[] = [];
    for (const asset of assets) {
      const key = `${asset.name}::${asset.size}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // 50 MB per file (user directive) — reject up front with a clear toast;
      // uploadChatFile throws the same error as a second guard.
      if (asset.size > MAX_UPLOAD_BYTES) {
        oversize.push(asset.name);
        continue;
      }
      pending.push({
        chip: {
          id: uuidv4(),
          name: asset.name,
          kind: asset.kind,
          uri: asset.uri,
          mimeType: asset.mimeType,
          size: asset.size,
          status: 'uploading',
        },
        asset,
      });
    }
    if (oversize.length > 0) {
      showToast({
        variant: 'warning',
        label: 'File too large',
        description: `${oversize[0]}${oversize.length > 1 ? ` +${oversize.length - 1} more` : ''} — the limit is 50 MB per file.`,
      });
    }
    // 10 files at a time (user directive) — counted against the chips
    // already in the composer; the overflow is dropped with a toast.
    const room = MAX_ATTACHMENTS - attachmentsRef.current.length;
    if (room <= 0 && pending.length > 0) {
      showToast({
        variant: 'warning',
        label: 'Attachment limit',
        description: `Max ${MAX_ATTACHMENTS} files at a time.`,
      });
      return;
    }
    let accepted = pending;
    if (accepted.length > room) {
      accepted = accepted.slice(0, room);
      showToast({
        variant: 'warning',
        label: 'Attachment limit',
        description: `Only ${room} more allowed (max ${MAX_ATTACHMENTS} files at a time).`,
      });
    }
    if (accepted.length === 0) {
      if (oversize.length === 0) {
        showToast({
          variant: 'default',
          label: 'Already attached',
          description: 'Those files are already in the composer.',
        });
      }
      return;
    }
    const finalPending = accepted;
    setAttachments(prev => [...prev, ...finalPending.map(p => p.chip)]);

    // Loading-variant toast (heroui example, lib/toast.tsx): ONE persistent
    // pill for the whole batch — Spinner + "Uploading N files…" while any
    // upload is in flight, then it morphs to the green check (all ok) or the
    // danger icon (partial/full failure) and auto-hides. Per-file failures
    // still toast individually below.
    const batchToast = showLoadingToast({
      label: `Uploading ${finalPending.length} ${finalPending.length === 1 ? 'file' : 'files'}…`,
      successLabel: finalPending.length === 1 ? 'File uploaded' : 'Files uploaded',
      errorLabel: 'Upload failed',
    });
    let settledCount = 0;
    let failedCount = 0;
    const settleBatchUpload = (failed: boolean) => {
      settledCount += 1;
      if (failed) failedCount += 1;
      if (settledCount < finalPending.length) return;
      if (failedCount === 0) batchToast.succeed();
      else if (failedCount === finalPending.length) batchToast.fail();
      else batchToast.fail(`${failedCount} of ${finalPending.length} uploads failed`);
    };

    // x-chat-id links uploads to the ACTIVE chat (R6 §1 #1); a fresh chat
    // has none yet — the files are then only referenced by the message.
    const chatIdAtPick = chatIdRef.current ?? undefined;
    const tokenAtPick = token;
    for (const { chip, asset } of finalPending) {
      void (async () => {
        try {
          if (!tokenAtPick) throw new Error('Not signed in — files cannot be uploaded.');
          const uploaded = await uploadChatFile(
            { uri: asset.uri, name: asset.name, mimeType: asset.mimeType, size: asset.size },
            { token: tokenAtPick, chatId: chatIdAtPick },
          );
          setAttachments(prev =>
            prev.map(a =>
              a.id === chip.id
                ? { ...a, status: 'uploaded' as const, uploadedFile: uploaded }
                : a,
            ),
          );
          settleBatchUpload(false);
        } catch (e) {
          console.warn('[chat] file upload failed:', chip.name, e);
          setAttachments(prev =>
            prev.map(a => (a.id === chip.id ? { ...a, status: 'error' as const } : a)),
          );
          settleBatchUpload(true);
          showErrorToast(e, `Upload failed: ${chip.name}`);
        }
      })();
    }
  }, [token]);

  const handleRemoveAttachment = useCallback((id: string) => {
    // [P-15 / WAVE63-analog] chip removal discards the attachment for good —
    // delete its local cache copy too (the ✕ sites were the one drop class
    // desktop's WAVE63 sweep missed; on RN the leak is DISK, not just RAM).
    // The rollback-restore path never routes here, so a restored chip is
    // never reclaimed (rollbackFailedTurn is the NEVER-release path).
    const removed = attachmentsRef.current.find(a => a.id === id);
    if (removed) releaseAttachmentCacheFiles([removed]);
    setAttachments(prev => prev.filter(a => a.id !== id));
  }, []);

  // Render-performance round (audit fix — per-flush prop identity churn):
  // renderMessage used to read `isStreaming` + `messages` STATE, so its
  // identity changed on EVERY stream flush → a new renderItem per flush →
  // element re-creation for every mounted row, plus composer/header
  // re-render churn downstream. It now reads the SYNCHRONOUS refs (both are
  // kept current by the single-writer setters) — the streaming row still
  // re-renders on every flush because its message object identity changes,
  // which is exactly when the isStreaming prop is read fresh. handleSend is
  // invoked through the bubble's comparator-shielded onAskSubmit, so its
  // identity stays out of the hot path via handleSendRef.
  const handleSendRef = useRef(handleSend);
  useEffect(() => {
    handleSendRef.current = handleSend;
  }, [handleSend]);

  // ── [WAVE14-S3] The deferred regenerate re-send (Windows ChatScreen.tsx
  // :2899-2917) ──────────────────────────────────────────────────────────
  // Declared AFTER the handleSendRef publisher above ON PURPOSE: in the
  // commit that lands handleRegenerate's store removal, the publisher
  // re-binds handleSendRef to the FRESH messages closure first (messages is
  // a handleSend dep — declaration order runs it before this effect), so the
  // re-sent turn's user message anchors on the POST-removal tail — the
  // branch point — instead of the removed rows. That anchor is not cosmetic:
  // it is the local tree's parentId AND the wire's
  // current_user_message_parent_id (a stale anchor would fork the
  // regenerated turn under the OLD response; the correct one replaces it,
  // VS Code tree-branch semantics). The ref clears BEFORE the call, so a
  // StrictMode double-invoke (or any re-run) can never double-send.
  const pendingRegenerateRef = useRef<{ text: string; attachments: ComposerAttachment[] } | null>(null);
  useEffect(() => {
    const pending = pendingRegenerateRef.current;
    if (!pending) return;
    pendingRegenerateRef.current = null;
    void handleSendRef.current?.(pending.text, pending.attachments);
  }, [messages]);

  // ── REGENERATE / Retry (WAVE14-S3 — VS Code chatTitleActions.ts:172
  // "Retry" parity; Windows ChatScreen.tsx:2926-3043) ─────────────────────
  // The user-facing regenerate on the LAST completed assistant row (the
  // bubble's Retry pill → renderMessage's onRetry). NO client-side
  // branching tree: the turn is removed LOCALLY (optimistic — v2 chats are
  // server-owned, the re-sent turn supersedes; a reload restores the
  // server's rows if the re-send never lands) and the turn's ORIGINAL user
  // text — stripped of the transport notes handleSend appends, attachments
  // re-attached — is re-sent through the PUBLIC controller (handleSendRef),
  // exactly like onAskSubmit. The captcha retry machinery
  // (regenerateTurnIds) is untouched — this is purely the user-facing
  // affordance.
  const handleRegenerate = useCallback(
    (messageId: string) => {
      // ── Guards (handleSend's send-guard trio, re-read synchronously): the
      // pill is hidden while anything streams, but a raced click during the
      // deferred-bubble window (streamingMessageId is still null while the
      // turn is in flight) must NEVER double-send.
      if (isStreamingRef.current) {
        showToast({
          variant: 'warning',
          label: 'Still generating',
          description: 'The previous response is still running in this chat. Stop it or wait for it to finish.',
        });
        return;
      }
      if (captchaTurnRef.current) {
        // A parked captcha turn is invisible to isStreaming — its retry may
        // still fire; a second send under it would race the pre-flight lock.
        showToast({
          variant: 'warning',
          label: 'Verification in progress',
          description: 'A security check is running for your last message — retry once it finishes.',
        });
        return;
      }
      const activeChatId = chatIdRef.current;
      if (activeChatId && runningChatIdsRef.current.has(activeChatId)) {
        showToast({
          variant: 'warning',
          label: 'Still generating',
          description: 'The previous response is still running in this chat. Stop it or wait for it to finish.',
        });
        void probeRunningTasks({ reattach: true });
        return;
      }

      // (a) Tree walk: the target assistant row → its parent user row. The
      // store list is the linearized chain (oldest→newest, parentId links).
      const store = messagesRef.current;
      const assistantIdx = store.findIndex((m) => m.id === messageId);
      if (assistantIdx < 0) return; // vanished (chat switched) — nothing to do
      const assistant = store[assistantIdx];
      // Defensive re-validation of the UI's visibility contract.
      if (assistant.role !== 'assistant' || assistant.done !== true || assistant.error) return;
      for (let i = assistantIdx + 1; i < store.length; i++) {
        if (store[i].role === 'assistant') return; // not the last response
      }
      let userIdx = -1;
      if (typeof assistant.parentId === 'string') {
        userIdx = store.findIndex((m) => m.id === assistant.parentId);
      }
      if (userIdx < 0) {
        // Normalized histories can lose the link — fall back to the nearest
        // preceding user row.
        for (let i = assistantIdx - 1; i >= 0; i--) {
          if (store[i].role === 'user') {
            userIdx = i;
            break;
          }
        }
      }
      if (userIdx < 0) return; // no user row to re-send
      const userMsg = store[userIdx];

      // (c) The ORIGINAL draft: strip the transport notes (the file-delivery
      // fallback note; the desktop relay note for cross-platform records) —
      // the fresh chips below make handleSend rebuild them identically on
      // the new turn.
      const lastUserText = stripAppendedFileNotes(userMsg.content);
      // (d) Re-attach the turn's original attachments (platform uploads
      // rebuilt from the stored MessageFile — attachmentsFromTurn).
      const turnAttachments = attachmentsFromTurn(userMsg);
      if (!lastUserText && turnAttachments.length === 0) return; // nothing to re-send

      // (b) Remove the turn — the parent user row → the store tail (the
      // target assistant + anything trailing it; only user rows can trail
      // the last response, i.e. turns whose assistant was discarded after an
      // error). Optimistic + local; the new turn supersedes.
      applyMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === userMsg.id);
        if (idx < 0) return prev; // vanished (chat switched) — nothing to do
        const next = prev.slice(0, idx);
        // Sever the removed user id from the NEW tail's back-link so the
        // chain stays coherent for the re-send's back-link writer.
        const tail = next[next.length - 1];
        if (tail && tail.childrenIds.includes(userMsg.id)) {
          next[next.length - 1] = {
            ...tail,
            childrenIds: tail.childrenIds.filter((cid) => cid !== userMsg.id),
          };
        }
        return next;
      });
      // The regenerated turn is a fresh send — re-engage the follower (the
      // new user row's re-arm-on-send lands the list on the newest end).
      followBottomRef.current = true;

      // (e) Re-send through the public controller — DEFERRED one commit (the
      // effect above): the store write must render (and handleSendRef must
      // re-bind to the fresh messages closure) so the new user message
      // anchors on the post-removal tail. On a limit-hit rollback,
      // rollbackFailedTurn removes the NEW turn's bubbles and restores this
      // exact text + chips into the composer — the draft survives intact.
      pendingRegenerateRef.current = { text: lastUserText, attachments: turnAttachments };
    },
    [applyMessages, probeRunningTasks],
  );

  // [WAVE14-S3] Retry visibility — VS Code "Retry" parity (desktop
  // MessageList.tsx:599-611 + the per-row canRetry :638-645): the LAST
  // assistant row of the store is the only candidate; the per-row gate
  // additionally requires done + no error + nothing streaming anywhere
  // (isStreamingRef — it covers the deferred-bubble window where the
  // streaming row id is still null but a turn is already in flight).
  // handleRegenerate re-validates the full guard trio synchronously on
  // click. Presence of onRetry IS eligibility (FX-2 contract).
  const renderMessage = useCallback(({ item }: { item: Message }) => {
    let lastAssistantId: string | null = null;
    for (let i = messagesRef.current.length - 1; i >= 0; i--) {
      if (messagesRef.current[i].role === 'assistant') {
        lastAssistantId = messagesRef.current[i].id;
        break;
      }
    }
    const canRetry =
      !isStreamingRef.current
      && item.role === 'assistant'
      && item.id === lastAssistantId
      && item.done === true
      && !item.error;
    return (
      <RowMountReporterMemo id={item.id} onMounted={handleRowMounted}>
        <ChatMessageBubble
          message={item}
          isStreaming={
            isStreamingRef.current
            && item.id === messagesRef.current[messagesRef.current.length - 1]?.id
            && item.role === 'assistant'
          }
          onAskSubmit={handleAskSubmit}
          onAskSkip={handleAskSkip}
          onRetry={canRetry ? () => handleRegenerate(item.id) : undefined}
          // [WAVE71] long-press → SelectTextSheet (the in-list text is no
          // longer natively selectable — the inverted-list selection bug).
          onRequestTextSelection={handleRequestTextSelection}
        />
      </RowMountReporterMemo>
    );
  }, [handleRowMounted, handleRegenerate, handleAskSubmit, handleAskSkip, handleRequestTextSelection]);

  return (
    // [ROUND 13 — fade-away header] The chat column now runs to the TOP EDGE
    // of the screen: the top safe-area inset is dropped here so the list
    // scrolls under the status bar and the floating ChatHeader gradient
    // (which is itself opaque at the top — the status-bar backdrop).
    <ScreenContainer edges={['bottom']}>
      {/* Keyboard avoidance: the WHOLE composer must stay visible while
          typing (user directive). Android SDK 57 runs edge-to-edge —
          adjustResize never resizes the window, so the KAV must do the work:
          'height' shrinks the column and the composer (now in normal flow)
          rides up with the keyboard. iOS keeps the standard 'padding'. */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
      {/* [ROUND 13] The message/empty zone now owns the FULL height (top
          edge included); ChatHeader floats OVER it as an absolute overlay
          with the fade-away gradient — the chat scrolls under the header. */}
      <View style={{ flex: 1 }}>
      <ChatHeader
        title={chatTitle}
        onMenuPress={() => {
          historyDrawerRef.current?.refresh();
          historyDrawerRef.current?.present();
        }}
        onNewChatPress={() => handleNewChat()}
        showWorkspace={isAgentMode && !!chatId && chatHasAnswered}
        onWorkspacePress={() =>
          router.push({
            pathname: '/(chat)/workspace',
            // Auto-init (user directive): the workbench ALWAYS receives the chat
            // id of the chat the user came from — no manual id input anywhere.
            params: chatId ? { chatId } : {},
          })
        }
        // Round 12: the header pill (new chat + workspace) shows only once
        // the chat has started — first message exists or a chat is loaded.
        pillVisible={messages.length > 0 || !!chatId}
      />

      {/* Message list — inverted FlatList (Round 43). The old HeroUI
          ScrollShadow + SVG-gradient shim rendered an OPAQUE dark band over
          the scrolled content (user report: "black part when I scroll") —
          removed. Round 40: the list mounts UNDER the spinner (absolute
          overlay) so a freshly swapped history can finish its mount burst
          invisibly. Round 43: INVERTED — newest at data index 0 = visual
          bottom (RN un-flips each cell automatically), which makes the open
          land at the absolute chat end, makes RN's forced initial region
          mount the newest rows, turns load-older into end-appends that
          never disturb the reader, and turns stick-to-bottom into "stay at
          offset 0" (native MCP autoscroll + the JS follower). */}
      {chatLoading || messages.length > 0 || listRevealing ? (
        <View style={{ flex: 1 }}>
          <FlatList
            ref={listRef}
            data={visibleMessages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            inverted
            style={{ flex: 1 }}
            // [ROUND 13 — fade-away header] The inverted list's PADDING is
            // visually flipped: paddingTop lands at the visual BOTTOM (the
            // newest end, next to the composer) and paddingBottom at the
            // visual TOP (above the oldest row) — so the header clearance
            // goes on paddingBottom: the oldest message can scroll fully
            // clear of the floating gradient header.
            contentContainerStyle={{
              paddingTop: 16,
              paddingBottom: 16 + headerClearance,
              paddingHorizontal: 16,
            }}
            onScroll={handleListScroll}
            scrollEventThrottle={16}
            onScrollBeginDrag={handleScrollBeginDrag}
            onMomentumScrollBegin={() => {
              lastUserScrollAtRef.current = Date.now(); // RC1: intent stamp
            }}
            onContentSizeChange={handleContentSize}
            onLayout={(e) => {
              // Round 36: remember the viewport height for the reveal mask's
              // content-fits rule. No scroll-to-bottom call: an inverted
              // list's initial position IS offset 0 — the newest end.
              listViewportHRef.current = e.nativeEvent.layout.height;
            }}
            onEndReached={handleEndReached}
            onEndReachedThreshold={0.6}
            keyboardShouldPersistTaps="handled"
            // Round 43: the native chat anchor, ALWAYS on (the mcpArmed
            // gating died with the non-inverted prepend design). On an
            // inverted list this is the standard chat pattern (the
            // stream-chat / GetStream flat-list-mvcp recipe, native on iOS
            // AND Android since RN 0.71):
            //   • minIndexForVisible: 1 — new rows arriving at index 0
            //     (newest) must not move a scrolled-up reader: the first
            //     visible row with index >= 1 stays pinned while the new
            //     row slots in below the fold.
            //   • autoscrollToTopThreshold — "top" is offset 0 = the visual
            //     BOTTOM (newest): a reader within this distance of the
            //     newest end is auto-scrolled to it whenever content
            //     changes — the NATIVE stick-to-bottom.
            maintainVisibleContentPosition={MCP_CONFIG}
            // Inverted: the ListHeader renders BEFORE data index 0 = the
            // VISUAL BOTTOM (below the newest row) — exactly where the
            // in-flight turn's loader belongs (Windows MessageList.tsx
            // :198-207 user directive: the dot-grid loader alone rides under
            // the streaming bubble — NO pill, NO "Responding" text). Mounted
            // ONLY while a turn streams (own send/attach listener — including
            // quiet-close re-attach windows, where isStreaming stays true);
            // StreamLoader self-gates on `visible` and is decorative
            // (pointerEvents none inside).
            ListHeaderComponent={
              isStreaming ? (
                <StreamLoader
                  visible
                  /* [WAVE66-CPU] VARIANT SWAP (Windows parity): the 64-dot
                   * wave plays only while the turn has no visible content;
                   * once the streaming row has text/thinking/blocks the
                   * 4-dot mini loader takes over (the wave otherwise burns
                   * the UI thread for the whole stream). visibleMessages is
                   * NEWEST-FIRST (inverted list), so [0] is the streaming
                   * row. */
                  variant={
                    visibleMessages.length > 0 &&
                    visibleMessages[0].role === 'assistant' &&
                    (visibleMessages[0].content.length > 0 ||
                      (visibleMessages[0].thinkingContent ?? '').length > 0 ||
                      (visibleMessages[0].content_blocks?.length ?? 0) > 0)
                      ? 'dots'
                      : 'grid'
                  }
                />
              ) : null
            }
            // Inverted: the ListFooter renders AFTER the last (oldest) item
            // = the VISUAL TOP — exactly where the older-page shimmer
            // belongs (ListHeader would sit at the visual bottom).
            ListFooterComponent={
              loadingOlder ? (
                <View style={{ paddingVertical: 10, alignItems: 'center' }}>
                  {/* W3-SHIM sweep (Windows 4017baf / wave-12): the chat
                      surface carries ONE shimmer language — the seamless
                      linear-infinite TextShimmer sweep replaces the legacy
                      ease-in-out opacity pulse here (desktop MessageList's
                      older-page row). Color is owned by the shimmer;
                      reduced motion is handled inside TextShimmer. */}
                  <TextShimmer duration={1} style={{ fontSize: 12 }}>
                    Loading earlier messages…
                  </TextShimmer>
                </View>
              ) : null
            }
            // Round 43 (the demand-render core — user: "render newest 2-3
            // first, then paginate"): VirtualizedList ALWAYS force-mounts
            // the initial region [0, initialNumToRender-1] synchronously in
            // the first commit (and retains it — the "scroll-to-top"
            // optimization, confirmed in the 0.86 source). Inverted, index 0
            // IS the newest row: 3 = the newest 2-3 messages mount at open,
            // exactly the requirement. The old initialNumToRender=
            // MESSAGE_WINDOW mounted the 10 OLDEST rows of every slice in
            // one blocking burst — the open jank + full-tail mount. Batches
            // pace at PAGE_OLDER rows per 50ms as the render window fills;
            // windowSize={5} keeps ~2 viewports of mounted rows per side
            // (memory: the 1.2GB close spike was windowSize 9 + retention).
            initialNumToRender={INITIAL_TAIL}
            maxToRenderPerBatch={PAGE_OLDER}
            updateCellsBatchingPeriod={50}
            windowSize={5}
          />
          {/* Round 4 (user: "remove the skeleton — spinning loader"): the
              open/reveal surface is ONE centered spinner. chatLoading = the
              history is being fetched; listRevealing = the mount burst is
              still running behind it. */}
          {(chatLoading || listRevealing) && <ChatSpinner />}
        </View>
      ) : (
        /* Premium empty-state hero (Apple-style): soft accent halo + greeting
           that settles in with one gentle spring — no chrome, pure focus. */
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 40, paddingBottom: 24 }}>
          <Reanimated.View entering={FadeInDown.duration(450).easing(Easing.out(Easing.cubic))} style={{ alignItems: 'center' }}>
            {/* The ACTUAL Zynx app icon (user: "in the chat not started
                state show that icon as well instead of a normal icon") —
                the same asset as the launcher / sidebar brand row. The PNG
                carries its own dark rounded-square background, so the old
                accent tile frame is dropped. */}
            <Image
              source={require('@/assets/images/icon.png')}
              alt="Zynx"
              style={{
                width: 64,
                height: 64,
                borderRadius: 15,
                marginBottom: 20,
              }}
            />
            <Text style={{ fontSize: 24, fontWeight: '700', letterSpacing: -0.4, color: c.foreground, textAlign: 'center', marginBottom: 8 }}>
              How can I help you today?
            </Text>
            <Text style={{ fontSize: 14, lineHeight: 20, color: c.muted, textAlign: 'center' }}>
              Using {selectedModelName} · {isAgentMode ? 'Agent mode' : 'Chat mode'}
            </Text>
          </Reanimated.View>
        </View>
      )}
      </View>
      {/* [ROUND 13] end of the full-height message/empty zone — the floating
          header overlays only this zone; the composer stays in normal flow
          below it, clear of the gradient. */}

      {/* Composer — NORMAL FLOW at the column's end (was absolutely pinned
          to the container bottom: absolute children ignore KAV padding and
          stayed behind the keyboard). The "few px above the bottom edge"
          look is kept via the wrapper's paddingBottom. */}
      <View style={{ paddingBottom: 6 }}>
        <ChatInputBar
          ref={inputBarRef}
          // Per-chat draft persistence (FX-3 contract): the ACTIVE chat's id —
          // undefined while brand-new/unsent (desktop's null-key semantics).
          chatId={chatId ?? undefined}
          onSend={handleSend}
          onStop={handleStop}
          isStreaming={isStreaming}
          selectedModel={selectedModel}
          modelName={selectedModelName}
          // [WAVE70-PORT] modelLocked REMOVED — mid-chat model switching is
          // unlocked (fe-1.2.38: enable_switch_model_in_session=true). The
          // composer picker stays interactive for the WHOLE chat; a pick
          // after messages exist changes the NEXT turn's model (the spec
          // stamps model at send time) and the selected_model_id echo keeps
          // the assistant row honest.
          onModelSelect={handleModelSelect}
          isAgentMode={isAgentMode}
          onToggleMode={handleToggleMode}
          modeLocked={chatStarted}
          onReload={handleReloadChat}
          reloading={reloading}
          config={config}
          onConfigChange={patchConfig}
          onAssetsPicked={handleAssetsPicked}
          attachments={attachments}
          onRemoveAttachment={handleRemoveAttachment}
          onAttachmentsReplaced={setAttachments}
        />
      </View>
      </KeyboardAvoidingView>

      {/* Chat history sidebar — Amplify ProjectSidebar port (build-6d/7-d).
          The drawer's Chat/Agent tabs are DRAWER-OWNED local state (Windows
          round-12 decoupling — purely the history-list FILTER, default
          'agent', never locked, never synced with the composer's toggle),
          so the superseded mode/onModeChange/modeLocked sync props are NOT
          passed (P-01/P-18: desktop round-12 removed the store→screen
          reverse sync; the props are deprecated no-ops on the drawer).
          The user bar lives in the drawer FOOTER now (moved from the
          header); opening Settings closes the drawer first so the screen
          pushes above the base screen. */}
      <ChatHistoryDrawer
        ref={historyDrawerRef}
        onOpenChat={handleOpenChat}
        onNewChat={handleNewChat}
        activeChatId={chatId ?? undefined}
        onChatRenamed={(renamedId, nextTitle) => {
          // [round 45] keep the OPEN chat's header in sync when it is the
          // chat that was renamed from the drawer (web: `le===r() && Nh.set(ie)`).
          if (renamedId === chatId) {
            titleRef.current = nextTitle;
            setChatTitle(nextTitle);
          }
        }}
        onOpenSettings={() => {
          historyDrawerRef.current?.close();
          router.push('/(chat)/settings');
        }}
        onOpenAccounts={() => {
          historyDrawerRef.current?.close();
          router.push('/(chat)/settings?tab=accounts');
        }}
      />

      {/* Settings — REAL screen (user directive): lives at app/(chat)/settings.tsx
          (pushed from the header user popup's Settings item); no sheet here. */}

      {/* BN()-parity captcha engine (R1 §19.17), LAZY edition: renders NOTHING
          while idle — the WebView mounts only when a token mint actually needs
          it (ensureEngineActive from the send/park paths) and tears back down
          after the idle window. Opening/browsing chats never boots it. When a
          REAL challenge renders inside it (challenge_visible) it flips to
          fullscreen for in-place solving. */}
      <CaptchaEngineView
        fullscreen={captchaFullscreen}
        onChallengeVisible={handleChallengeVisible}
      />

      {/* [WAVE71] long-press text selection (fixes the inverted-list
          selection scroll-jump: in-list text is no longer natively
          selectable; long-press a bubble opens THIS sheet). */}
      <SelectTextSheet message={selectTextTarget} onClose={() => setSelectTextTarget(null)} />

      {/* Aliyun CAPTCHA challenge (R1 §14 / R2 §6.3) — opened when the
          completions stream demands FRONTEND_CAPTCHA_REQUIRED; the solved
          token retries the parked turn with captcha_verify_param. */}
      <CaptchaModal
        visible={captchaVisible}
        onVerified={handleCaptchaSolved}
        onDismiss={handleCaptchaDismissed}
      />
    </ScreenContainer>
  );
}
