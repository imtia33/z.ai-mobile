/**
 * ChatInputBar — full port of Amplify's ChatBox composer (THE core surface),
 * mobile-adapted for Expo/RN. Dark-first, R12 accent.
 *
 * Amplify anatomy being ported (app/components/chat/ChatBox.tsx, lines ~1669-1804):
 *   1. Attachment preview chips (ChatBox.tsx 733-783, FilePreview.tsx) — above
 *      the card: image thumb (32x32 rounded-lg object-cover) or doc icon +
 *      name (max-w 120, truncate) + size KB + X remove button.
 *   2. Input card: `w-full bg-background-depth-2 border border-borderColor
 *      rounded-2xl shadow-xl p-3 flex flex-col gap-2`.
 *   3. Textarea: bg-transparent, text-sm, placeholder "How can Amplify help
 *      you today?" (→ "How can Zynx help you today?"), react-textarea-autosize
 *      min 32px / max 200-400px → RN multiline TextInput min 40 / max 112
 *      (~5 lines, mobile directive).
 *   4. Bottom action row (`justify-between pt-1`):
 *      LEFT  — attach (lucide:plus), model picker trigger, [ChatModeToggle
 *              (agent: bg-accent/15 + accent icon + accent/40 border; chat:
 *              bg-depth-3 + transparent border) BEFORE a chat exists | RELOAD
 *              button once modeLocked (Round 45 slot, Task 4-b)], sliders
 *              (lucide:sliders-horizontal). EXACT left-cluster order
 *              preserved.
 *      RIGHT — ContextBudgetIndicator (DESCOPED: token counting is
 *              provider-side on z.ai — see review note) + send button.
 *   5. SendButton.client.tsx logic ported 1:1: send (paper-plane glyph,
 *      MaterialCommunityIcons `send` — user directive 7-c "use the actual
 *      airplane icon" replaced the arrow-right) vs stop (square) states,
 *      disabled when empty input OR streaming, disabled visual = transparent
 *      bg + tertiary icon + opacity-50; enabled = accent-500 bg + white icon.
 *      ChatBox's loader-circle spinner replaced by the stop state (mobile:
 *      stop must be instantly reachable while streaming).
 *   6. Subtle accent hairline under the input (left-10 right-10, via-accent/10
 *      gradient) — rendered with react-native-svg LinearGradient.
 *   7. SpeechRecognition.tsx mic button REMOVED (user directive 7-c: "remove
 *      the voice input thing") — no mic UI, no `micAvailable`/`onMicPress`
 *      props, no listening state. The RIGHT cluster is just send/stop.
 *
 * Enter-to-send (Amplify: Enter sends / Shift+Enter newline / Enter-while-
 * streaming stops) is mobile-adapted: soft keyboards insert newlines in
 * multiline inputs, so sending stays on the explicit send button (standard
 * mobile pattern); stop is the visible button state swap while streaming.
 *
 * [Task 9-e port] PER-CHAT DRAFT PERSISTENCE: the composer text is keyed by
 * the chatId prop through lib/use-chat-draft (desktop c5be84c parity) — a
 * chat switch flushes the old chat's draft and restores the new chat's own
 * (fixes the old cross-chat draft leak); drafts survive app restarts via a
 * JSON store (native) / localStorage (web).
 *
 * [WAVE14-S1] LONG PROMPT → TEXT-FILE ATTACHMENT (desktop 9f8c521 + 8d7126e
 * parity, user-ordered): drafts over 20,000 chars convert AT SEND CLICK
 * into a prompt-*.txt attachment through the same onAssetsPicked pipeline
 * (lib/long-prompt), the composer keeps an 800-char lead-in + pointer line,
 * a muted hint row warns above the chips while over the threshold, and a
 * toast confirms the conversion. Failed mint → plain raw-text send (the
 * draft is never lost).
 *
 * [W13-F3 RN adaptation] PASTE→ATTACH: RN TextInput paste events cannot
 * carry files, so the clipboard IMAGE is probed on composer focus
 * (expo-clipboard) and offered as a one-tap attach row here plus the
 * AttachSheet's "Paste from clipboard" entry (lib/files
 * pickedAssetFromClipboardImage) — same pipeline as the pickers.
 *
 * Touch targets: all buttons ≥44pt effective (visual size + hitSlop).
 * Every text string sits inside <Text> (RULES.md §6).
 */
import React, { useState, useRef, useCallback, useImperativeHandle, forwardRef } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  Image,
  ActivityIndicator,
  useColorScheme,
  type ViewStyle,
} from 'react-native';
import Svg, { Defs, Rect, Stop, LinearGradient } from 'react-native-svg';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { AgentIcon, SlidersIcon, ChatModeIcon } from '@/components/icons/amplify-icons';
import { ModelPicker } from './ModelPicker';
import { AttachSheet, type AttachSheetRef } from './AttachSheet';
import { PluginPicker } from './PluginPicker';
import { ConfigSheet, type ChatConfig, type ConfigSheetRef } from './ConfigSheet';
import {
  clipboardHasImage,
  pickedAssetFromClipboardImage,
  type PickedAsset,
  type UploadedFile,
} from '@/lib/files';
import { useChatDraft } from '@/lib/use-chat-draft';
import {
  LONG_PROMPT_THRESHOLD_CHARS,
  LONG_PROMPT_LEAD_IN_CHARS,
  mintPromptAttachment,
  splitLongPromptLeadIn,
} from '@/lib/long-prompt';
import { showToast } from '@/lib/toast';
import { theme, resolveScheme, alpha, generateAlphaPalette, primitives } from '@/constants/tokens';

/* ── Composer attachment model (R6 file pipeline, live in Task 39-3) ──────
 * Mirrors Amplify's `uploadedFiles: File[]` + `imageDataList: string[]` pair
 * collapsed into one typed item (RN has no File objects). `kind` decides the
 * chip visual exactly like ChatBox's `file.type.startsWith('image/')`.
 * `status` tracks the per-file upload (chip spinner / error tint); the
 * server-side UploadedFile rides along once the upload settles so the chat
 * screen can map chips → completions `files` without a parallel lookup. */
export interface ComposerAttachment {
  id: string;
  name: string;
  kind: 'image' | 'file';
  uri?: string;
  mimeType?: string;
  size?: number;
  /** Upload lifecycle: 'uploading' → 'uploaded' | 'error'. */
  status?: 'uploading' | 'uploaded' | 'error';
  /** Set once uploadChatFile resolved (status 'uploaded'). */
  uploadedFile?: UploadedFile;
}

interface Props {
  onSend: (text: string, attachments: ComposerAttachment[]) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  // Per-chat draft persistence (Task 9-e port): the ACTIVE chat's id — the
  // composer keys its draft store by this id (lib/use-chat-draft), so a
  // chat switch flushes the old chat's draft and restores the new chat's
  // own (fixes the cross-chat draft leak). undefined = brand-new/unsent
  // chat → desktop's null-key semantics (memory-only draft, cleared on
  // swap; nothing leaks across different fresh chats).
  chatId?: string;
  // model (Popover-based — [WAVE70-PORT] ALWAYS interactive: mid-chat
  // model switching unlocked, fe-1.2.38 enable_switch_model_in_session)
  selectedModel: string;
  modelName: string;
  onModelSelect: (modelId: string, modelName: string) => void;
  // mode toggle (chat ↔ agent) — ChatModeToggle port
  isAgentMode?: boolean;
  onToggleMode?: () => void;
  /** Once a chat has started the mode is locked (user directive — the MODE
   *  stays per-chat; [WAVE70-PORT] only the MODEL picker was unlocked). */
  modeLocked?: boolean;
  // Chat RELOAD (Task 4-b, A6 F3 — Round 45 slot repurposed): REPLACES the
  // mode toggle in the left cluster once modeLocked (a chat exists). A
  // reload is a FULL re-fetch + RESET (handleReloadChat in the chat screen):
  // fetchChat + fetchChatMessages + leaf-pick + parent-walk + RESET
  // applyMessages + auto-attach to a running server-side turn. Deliberately
  // NOT disabled while streaming — the whole point is to interrupt a
  // stuck/hung local listener and reconnect (the handler detaches FIRST,
  // then re-attaches to the server-side stream).
  onReload?: () => void;
  /** True while a reload round-trip is in flight (button shows a spinner). */
  reloading?: boolean;
  // per-mode config (sliders sheet)
  config: ChatConfig;
  onConfigChange: (patch: Partial<ChatConfig>) => void;
  // attach (+ sheet) — AttachSheet picks natively and hands assets up;
  // the chat screen owns the upload pipeline + chip state.
  onAssetsPicked?: (assets: PickedAsset[]) => void;
  // attachment chips (FilePreview port — LIVE in Task 39-3). The screen owns
  // the list; the composer renders it and routes removals back.
  attachments?: ComposerAttachment[];
  onRemoveAttachment?: (id: string) => void;
  /** Imperative-handle plumbing: ref.setAttachments(list) routes here so
   *  the screen's state stays the single owner (limit-rollback restore). */
  onAttachmentsReplaced?: (list: ComposerAttachment[]) => void;
  placeholder?: string;
}

/** Imperative handle (limit-rollback restore, R2 §6.3 web parity): the chat
 * screen puts an UNSENT message's text — AND its attachments (Task 39-3:
 * "all the picked files got cleared... very annoying") — back into the
 * composer when the server rejects the turn with MODEL_CONCURRENCY_LIMIT /
 * 429 / usage-limit codes. */
export interface ChatInputBarRef {
  /** Replace the composer text (restores an unsent message for retry). */
  setText: (text: string) => void;
  /** Focus the composer input (keyboard up, ready to re-send). */
  focus: () => void;
  /** Replace the attachment chips (restores the unsent turn's files).
   *  Routes through onAttachmentsReplaced — the screen stays the owner. */
  setAttachments: (list: ComposerAttachment[]) => void;
  /** Current chips (the props mirror — the screen's state is the truth). */
  getAttachments: () => ComposerAttachment[];
}

/* Amplify BaseChat: TEXTAREA_MIN_HEIGHT = 32 (px) — raised to 40 on mobile for
 * comfortable touch entry. Max: Amplify allows 200 (empty) / 400 (started);
 * mobile directive caps growth at ~5 lines (fontSize 15 × lineHeight 21 ≈ 105
 * + vertical padding). */
const TEXTAREA_MIN_HEIGHT = 40;
const TEXTAREA_MAX_HEIGHT = 112;

/* Amplify gap-2 = 8 between the card's children and inside the action row. */
const ROW_GAP = 8;

/* Black scrims dimming image previews while the upload runs / at the remove
 * button — gray[950] alpha ramp (primitives #0A0A0A + NN hex, tokens idiom). */
const SCRIM_35 = generateAlphaPalette(primitives.gray[950])[35];
const SCRIM_55 = generateAlphaPalette(primitives.gray[950])[55];

export const ChatInputBar = forwardRef<ChatInputBarRef, Props>(function ChatInputBar({
  onSend, onStop, isStreaming, disabled,
  chatId,
  selectedModel, modelName, onModelSelect,
  isAgentMode = false,
  onToggleMode,
  modeLocked = false,
  onReload,
  reloading = false,
  config, onConfigChange,
  onAssetsPicked,
  attachments,
  onRemoveAttachment,
  onAttachmentsReplaced,
  placeholder,
}, ref) {
  const colorScheme = useColorScheme();
  const scheme = resolveScheme(colorScheme); // dark-first (RULES.md §5)
  const c = theme(scheme);
  const [text, setText] = useState('');
  /* ── Per-chat draft persistence (Task 9-e port of desktop use-chat-draft,
   * commit c5be84c): the composer's text is saved per chat id, debounced,
   * restored on every id change, and dropped on send — a chat switch can
   * never show chat A's half-typed draft in chat B (the old behavior). A
   * brand-new chat has no id yet (chatId undefined → null): its draft stays
   * memory-only until the first send mints one (edge documented in
   * lib/use-chat-draft.ts). Restore is a plain state set — it never fires
   * input events, so IME composition and the multiline autosize behave
   * exactly like the existing limit-rollback ref.setText path. */
  const { notifySent } = useChatDraft({
    chatId: chatId ?? null,
    text,
    onRestore: setText,
  });
  const inputRef = useRef<TextInput>(null);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const attachSheetRef = useRef<AttachSheetRef>(null);
  const configSheetRef = useRef<ConfigSheetRef>(null);

  // Imperative handle — text + attachment restore + focus for the
  // limit-rollback flow. setAttachments routes through the prop so the
  // screen's state (the single owner) is what actually changes.
  useImperativeHandle(ref, () => ({
    setText: (t: string) => setText(t),
    focus: () => inputRef.current?.focus(),
    setAttachments: (list: ComposerAttachment[]) => onAttachmentsReplaced?.(list),
    getAttachments: () => attachments ?? [],
  }), [onAttachmentsReplaced, attachments]);

  /* ── Theme tokens — theme(scheme) semantic palette (the Amplify ramp maps
   * 1:1: textPrimary→foreground, depth-2→surface, depth-3→default,
   * elements-borderColor→border, R12 accent→workbenchAccent). */
  const textColor = c.foreground;        // textPrimary
  const mutedColor = c.muted;            // textSecondary/Tertiary
  const cardBg = c.surface;              // bg-depth-2 (card)
  const btnBg = c.default;               // bg-depth-3 (muted)
  const borderColor = c.border;          // elements-borderColor
  const accentColor = c.workbenchAccent; // R12 accent (4-f)

  /* ── [WAVE14-S1] Long prompt → text-file attachment (user direct order:
   * "too long prompt → convert into text file and attach it"; desktop
   * commits 9f8c521 + 8d7126e, findings P-08 #112 / P-17 §Area 2). Drafts
   * over LONG_PROMPT_THRESHOLD_CHARS (20k, boundary EXCLUSIVE) convert AT
   * SEND CLICK — no modal, the same auto-attach precedent as the paste
   * path: the full draft becomes a prompt-*.txt PickedAsset through the
   * SAME onAssetsPicked pipeline the AttachSheet uses (chips + upload +
   * guards in the screen's handleAssetsPicked), the composer keeps a
   * ~800-char lead-in + pointer line (lib/long-prompt), and a toast
   * explains it. THIS click does not send: the chip mounts 'uploading' and
   * canSend blocks on hasUploading until it settles — the next click sends
   * lead-in + file (the wire's buildFileFallbackNote appends the file's
   * URL so the agent opens it). A failed mint (no FS module on this
   * build) falls back to the plain raw-text send — the draft is never
   * lost. */
  const convertLongPrompt = useCallback(
    async (draft: string, list: ComposerAttachment[]) => {
      const asset = await mintPromptAttachment(draft);
      if (!asset) {
        // Never lose the draft: mirror handleSend's normal path below
        // (the send button's canSend gate already passed at click time).
        const trimmed = draft.trim();
        if (!trimmed && list.length === 0) return;
        onSend(trimmed, list);
        notifySent();
        setText('');
        return;
      }
      onAssetsPicked?.([asset]);
      setText(splitLongPromptLeadIn(draft, asset.name));
      showToast({
        variant: 'default',
        label: 'Long prompt attached',
        description: `${asset.name} — it sends with your message once uploaded.`,
      });
    },
    [onAssetsPicked, onSend, notifySent],
  );

  /* Send delivers text AND the attachment chips; the composer clears only
   * its own text — the screen clears the chips AFTER the turn spec captures
   * them (so a failed send can put both back, Task 39-3 rollback). */
  const handleSend = useCallback(() => {
    // WAVE14-S1 intercept — BEFORE the empty/streaming guards (spec): a
    // >20k draft converts instead of sending this round. The send button's
    // canSend gate has already filtered disabled/streaming/uploading, so
    // the only sends reaching here with a long draft are genuine clicks.
    if (text.length > LONG_PROMPT_THRESHOLD_CHARS) {
      void convertLongPrompt(text, attachments ?? []);
      return;
    }
    const trimmed = text.trim();
    const list = attachments ?? [];
    if ((!trimmed && list.length === 0) || isStreaming || disabled) return; // SendButton disabled gate
    onSend(trimmed, list);
    // Task 9-e: the screen accepted the turn (the optimistic user bubble is
    // enqueued synchronously inside onSend) — drop THIS chat's draft key
    // now, before the composer clears. The limit-rollback ref.setText path
    // re-enters the save loop and re-persists a restored unsent message.
    notifySent();
    setText('');
  }, [text, attachments, isStreaming, disabled, onSend, notifySent, convertLongPrompt]);

  /* ── [W13-F3 paste→attachments, RN adaptation] Clipboard image
   * auto-offer: RN has no paste-with-files event, so on composer FOCUS the
   * clipboard is probed (expo-clipboard hasImageAsync — cheap) and a muted
   * affordance row surfaces above the card when an image is detected.
   * Attaching routes through the SAME onAssetsPicked pipeline as the
   * AttachSheet's "Paste from clipboard" row (lib/files
   * pickedAssetFromClipboardImage). Dismissal lasts until the next focus
   * (per-focus offer — P-06's recommended affordance). */
  const [clipboardOffer, setClipboardOffer] = useState(false);
  const clipboardOfferDismissedRef = useRef(false);

  const probeClipboardImage = useCallback(async () => {
    clipboardOfferDismissedRef.current = false;
    const has = await clipboardHasImage();
    setClipboardOffer(has && !clipboardOfferDismissedRef.current);
  }, []);

  const attachClipboardImage = useCallback(async () => {
    setClipboardOffer(false);
    clipboardOfferDismissedRef.current = true;
    const asset = await pickedAssetFromClipboardImage();
    if (!asset) {
      showToast({
        variant: 'default',
        label: 'No image in clipboard',
        description: 'Copy an image first, then try again.',
      });
      return;
    }
    onAssetsPicked?.([asset]);
  }, [onAssetsPicked]);

  /* SendButton.client.tsx semantics: `disabled` blocks the click entirely.
   * Task 39-3: attachments make an otherwise-empty message sendable; an
   * IN-FLIGHT upload blocks the send (its bytes are not on the server yet —
   * sending would silently drop the file; web parity). 'error' chips do NOT
   * block — the turn goes out without them (their failure already toasted). */
  const hasUploading = !!attachments && attachments.some(a => a.status === 'uploading');
  const canSend =
    (text.trim().length > 0 || (!!attachments && attachments.length > 0)) &&
    !hasUploading && !isStreaming && !disabled;
  const hasAttachments = !!attachments && attachments.length > 0;

  /* Shared icon-button style — Amplify: h-8 w-8 rounded-lg (32px visual);
   * mobile: 38px visual + hitSlop 3 ⇒ 44pt effective touch target. */
  const iconBtn = (): ViewStyle => ({
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  });

  return (
    <View>
      {/* ── [WAVE14-S1] Long-prompt hint row (desktop ChatInputBar.tsx:1181
          parity): a small muted line shown the moment the draft crosses the
          conversion threshold so the send click's auto-attach is never a
          surprise (the file name is minted at click time; prompt-*.txt is
          the pattern it will match). Sits ABOVE the chips, like desktop. */}
      {text.length > LONG_PROMPT_THRESHOLD_CHARS && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingTop: 10,
            paddingHorizontal: 4,
          }}
        >
          <Icon name="file-document-outline" size={14} color={mutedColor} />
          <Text numberOfLines={1} style={{ fontSize: 12, color: mutedColor, flexShrink: 1 }}>
            Long prompt ({text.length.toLocaleString()} chars) — it will be attached as a
            text file when you send.
          </Text>
        </View>
      )}

      {/* ── Attachment preview strip (ChatBox 733-783 / FilePreview port) ── */}
      {hasAttachments && (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 10,
            paddingVertical: 10,
            paddingHorizontal: 4,
          }}
        >
          {attachments!.map((file) => {
            const isImage = file.kind === 'image' && !!file.uri;
            // User directive: an image chip is JUST the small square preview
            // (no name, no size); a non-image file shows icon + name + size.
            const fmtSize = (n: number) =>
              n >= 1024 * 1024
                ? `${(n / (1024 * 1024)).toFixed(1)} MB`
                : `${Math.max(1, Math.round(n / 1024))} KB`;
            return isImage ? (
              /* ── Image chip: square preview tile with remove/spinner ── */
              <View
                key={file.id}
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: file.status === 'error' ? c.danger : borderColor,
                  overflow: 'hidden',
                }}
              >
                <Image
                  source={{ uri: file.uri! }}
                  style={{ width: '100%', height: '100%' }}
                  resizeMode="cover"
                  accessibilityLabel={`Image attachment${file.status === 'error' ? ' (upload failed)' : ''}`}
                />
                {file.status === 'uploading' && (
                  <View
                    style={{
                      position: 'absolute',
                      left: 0,
                      right: 0,
                      top: 0,
                      bottom: 0,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: SCRIM_35,
                    }}
                    pointerEvents="none"
                  >
                    <ActivityIndicator size="small" color={primitives.white} />
                  </View>
                )}
                {file.status !== 'uploading' && (
                  <Pressable
                    onPress={() => onRemoveAttachment?.(file.id)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Remove image attachment"
                    style={{
                      position: 'absolute',
                      right: 3,
                      top: 3,
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: SCRIM_55,
                    }}
                  >
                    <Icon name="close" size={13} color={primitives.white} />
                  </Pressable>
                )}
              </View>
            ) : (
              /* ── File chip: icon tile + name + size (user directive) ── */
              <View
                key={file.id}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  padding: 6,
                  paddingRight: 26,
                  backgroundColor: btnBg,
                  borderWidth: 1,
                  borderColor: file.status === 'error' ? c.danger : borderColor,
                  borderRadius: 12,
                  // shadow: tokens dropdownShadow idiom
                  shadowColor: '#000',
                  shadowOpacity: 0.2,
                  shadowRadius: 3,
                  shadowOffset: { width: 0, height: 1 },
                  elevation: 2,
                }}
              >
                <View
                  style={{
                    padding: 6,
                    backgroundColor: c.default,
                    borderRadius: 8,
                  }}
                >
                  <Icon
                    name={
                      file.mimeType?.startsWith('video/')
                        ? 'filmstrip'
                        : file.kind === 'image'
                          ? 'image-outline'
                          : 'file-document-outline'
                    }
                    size={16}
                    color={textColor}
                  />
                </View>
                <View>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 12,
                      fontWeight: '500',
                      color: file.status === 'error' ? c.danger : textColor,
                      maxWidth: 120,
                    }}
                  >
                    {file.name}
                  </Text>
                  {typeof file.size === 'number' && file.size > 0 ? (
                    <Text style={{ fontSize: 10, color: mutedColor, marginTop: 1 }}>
                      {fmtSize(file.size)}
                    </Text>
                  ) : file.status === 'uploading' ? (
                    <Text style={{ fontSize: 10, color: mutedColor, marginTop: 1 }}>Uploading…</Text>
                  ) : null}
                </View>
                {/* Uploading → spinner (removal opens up once settled);
                 *  otherwise X remove — Amplify: absolute right, destructive
                 *  on hover. 24px visual + hitSlop 10 ⇒ 44pt effective. */}
                {file.status === 'uploading' ? (
                  <View
                    style={{
                      position: 'absolute',
                      right: 6,
                      top: '50%' as const,
                      marginTop: -12,
                      width: 24,
                      height: 24,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <ActivityIndicator size="small" color={accentColor} />
                  </View>
                ) : (
                  <Pressable
                    onPress={() => onRemoveAttachment?.(file.id)}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove attachment ${file.name}`}
                    style={{
                      position: 'absolute',
                      right: 6,
                      top: '50%' as const,
                      marginTop: -12,
                      width: 24,
                      height: 24,
                      borderRadius: 6,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon name="close" size={14} color={mutedColor} />
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      )}

      {/* ── [W13-F3 RN adaptation] Clipboard-image offer (focus-time probe):
          tap the row to attach through the standard pipeline; ✕ dismisses
          until the next composer focus. */}
      {clipboardOffer && !disabled && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingTop: 6,
            paddingHorizontal: 4,
          }}
        >
          <Icon name="clipboard-outline" size={14} color={mutedColor} />
          <Pressable
            onPress={() => void attachClipboardImage()}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel="Attach the image from the clipboard"
            style={{ flexShrink: 1 }}
          >
            <Text numberOfLines={1} style={{ fontSize: 12, color: mutedColor }}>
              Clipboard image detected — tap to attach it.
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              clipboardOfferDismissedRef.current = true;
              setClipboardOffer(false);
            }}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Dismiss clipboard image offer"
            style={{ padding: 2 }}
          >
            <Icon name="close" size={13} color={mutedColor} />
          </Pressable>
        </View>
      )}

      {/* ── Input card — bg-depth-2 / border / rounded-2xl / shadow-xl / p-3 / gap-2 ── */}
      <View
        style={{
          backgroundColor: cardBg,
          borderRadius: 16, // rounded-2xl
          borderWidth: 1,
          borderColor,
          padding: 12, // p-3
          gap: ROW_GAP,
          // shadow: tokens dropdownShadow idiom
          shadowColor: '#000',
          shadowOpacity: 0.35,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 8 },
          elevation: 6, // shadow-xl on Android
        }}
      >
        {/* ── Textarea (auto-resize multiline, ~5-line cap) ── */}
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={setText}
          placeholder={placeholder || (isAgentMode ? 'Describe a task for the agent…' : 'How can Zynx help you today?')}
          placeholderTextColor={mutedColor}
          multiline
          style={{
            fontSize: 15,
            lineHeight: 21,
            color: textColor,
            backgroundColor: 'transparent',
            minHeight: TEXTAREA_MIN_HEIGHT,
            maxHeight: TEXTAREA_MAX_HEIGHT,
            paddingVertical: 4, // py-1
            textAlignVertical: 'top',
          }}
          editable={!disabled}
          onFocus={() => {
            // W13-F3 RN adaptation: probe the clipboard for an image on
            // focus — surfaces the one-tap attach offer below when found.
            void probeClipboardImage();
          }}
        />

        {/* ── Bottom action row ── */}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 4, // pt-1
          }}
        >
          {/* LEFT cluster — attach → model → mode toggle → sliders (EXACT Amplify order) */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: ROW_GAP }}>
            {/* Attach (lucide:plus) → AttachSheet */}
            <Pressable
              onPress={() => attachSheetRef.current?.present()}
              hitSlop={3}
              accessibilityRole="button"
              accessibilityLabel="Attach content"
              style={({ pressed }) => [
                iconBtn(),
                {
                  backgroundColor: pressed ? `${c.foreground}22` : btnBg,
                },
              ]}
            >
              <Icon name="plus" size={18} color={mutedColor} />
            </Pressable>

            {/* Plugins (MDI power-plug-outline) → PluginPicker
                (WAVE69/70 port — fe-1.2.38 research §3/§5): selected
                plugins ride every send as plugin_refs; oauth rows connect
                via the SYSTEM browser (user directive — never a webview). */}
            <Pressable
              onPress={() => setPluginsOpen(true)}
              hitSlop={3}
              accessibilityRole="button"
              accessibilityLabel="Plugins"
              style={({ pressed }) => [
                iconBtn(),
                {
                  backgroundColor: pressed ? `${c.foreground}22` : btnBg,
                },
              ]}
            >
              <Icon name="power-plug-outline" size={18} color={mutedColor} />
            </Pressable>

            {/* Model picker trigger — [WAVE70-PORT] ALWAYS interactive: the
                mid-conversation lock is GONE (fe-1.2.38
                enable_switch_model_in_session=true — the web picker stays
                open too). A mid-chat pick changes the NEXT turn's model. */}
            <ModelPicker
              selectedModel={selectedModel}
              modelName={modelName}
              onSelect={onModelSelect}
              isAgentMode={isAgentMode}
            />

            {/* [ChatModeToggle | RELOAD] slot (Round 45, user spec
             * 2026-09-23; Task 4-b repurposed): BEFORE a chat exists this is
             * the agent/chat mode toggle; once modeLocked (a chat exists) it
             * becomes the RELOAD button — the mode is locked anyway, the
             * slot serves reload instead.
             *
             * TASK 4-b (2026-09-30, Windows ChatInputBar.tsx:1447-1479): the
             * previous append-only SYNC button was converted into a RELOAD
             * button (mirrors the web's reload). UNLIKE sync, the reload
             * button is NOT disabled while the app is streaming — the whole
             * point is to interrupt a stuck/hung stream and reconnect to an
             * ongoing server-side stream. The handler (handleReloadChat in
             * the chat screen) detaches the local listener FIRST, then
             * re-fetches + RESETs + auto-attaches. Spinner while a reload
             * round-trip is in flight; the icon stays the sync/refresh glyph
             * (appropriate for "reload"). */}
            {modeLocked ? (
              <Pressable
                onPress={onReload}
                disabled={!onReload || reloading}
                hitSlop={3}
                accessibilityRole="button"
                accessibilityLabel={reloading ? 'Reloading chat…' : 'Reload chat'}
                accessibilityState={{ disabled: !onReload || reloading }}
                style={({ pressed }) => [
                  iconBtn(),
                  {
                    backgroundColor: pressed ? `${c.foreground}22` : btnBg,
                  },
                ]}
              >
                {reloading ? (
                  <ActivityIndicator size="small" color={accentColor} />
                ) : (
                  <Icon name="sync" size={18} color={mutedColor} />
                )}
              </Pressable>
            ) : (
              /* ChatModeToggle port — agent-active vs chat-inactive visual
               * states. Unlocked (no chat yet): the toggle switches modes. */
              <Pressable
                onPress={modeLocked ? undefined : onToggleMode}
                disabled={modeLocked}
                hitSlop={3}
                accessibilityRole="switch"
                accessibilityState={{ checked: isAgentMode, disabled: modeLocked }}
                accessibilityLabel={
                  modeLocked
                    ? 'Mode is locked for this chat — start a new chat to switch'
                    : isAgentMode
                      ? 'Agent mode enabled — switch to chat mode'
                      : 'Chat mode enabled — switch to agent mode'
                }
                style={({ pressed }) => [
                  iconBtn(),
                  {
                    backgroundColor: isAgentMode
                      ? alpha.workbenchAccent[15] // bg-accent-500/15
                      : pressed
                        ? `${c.foreground}22` // item-backgroundActive
                        : btnBg,
                    borderWidth: isAgentMode ? 1 : 0,
                    borderColor: isAgentMode ? alpha.workbenchAccent[40] : 'transparent',
                    opacity: modeLocked ? 0.45 : 1,
                  },
                ]}
              >
                {/* THE agent icon (fluent:agents-16-filled) — the SAME glyph
                    the chat's subagent badges use (user directive: one agent
                    identity across chat, composer and sidebar). Chat state:
                    the docs-site chat-mode glyph (pairs with AgentIcon). */}
                {isAgentMode ? (
                  <AgentIcon size={18} color={accentColor} />
                ) : (
                  <ChatModeIcon size={18} color={mutedColor} />
                )}
              </Pressable>
            )}

            {/* Sliders (lucide:sliders-horizontal) → ConfigSheet. ALWAYS
                presents (LOCKING ROUND 2026-09-23): the sheet keeps live,
                reconfigurable controls after a chat starts (Web Search, the
                universal Render Reasoning Contents toggle) — only the
                non-reconfigurable rows lock themselves inside the sheet
                (`locked` prop). The old refuse-to-open + toast behavior was
                the user's bug report. */}
            <Pressable
              onPress={() => {
                configSheetRef.current?.present();
              }}
              hitSlop={3}
              accessibilityRole="button"
              accessibilityLabel="Chat settings"
              style={({ pressed }) => [
                iconBtn(),
                { backgroundColor: pressed ? `${c.foreground}22` : btnBg },
              ]}
            >
              <SlidersIcon size={18} color={mutedColor} />
            </Pressable>
          </View>

          {/* RIGHT cluster — [ContextBudgetIndicator DESCOPED] + send/stop.
           * (Mic button removed per user directive 7-c — see header §7.) */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: ROW_GAP }}>
            {/* SendButton.client.tsx port — send vs stop(square) states.
             * Amplify visual: w-10 h-10 rounded-full, accent-500 bg + white
             * icon when actionable; transparent + tertiary + opacity-50 when
             * disabled. Mobile: 44pt visual (≥40pt Amplify + touch rule). */}
            <Pressable
              onPress={() => {
                if (isStreaming) {
                  onStop();
                  return;
                }
                if (!canSend) return; // disabled → click is a no-op (SendButton guard)
                handleSend();
              }}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={isStreaming ? 'Stop generating' : 'Send message'}
              accessibilityState={{ disabled: !canSend && !isStreaming }}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: 22, // rounded-full
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                opacity: !canSend && !isStreaming ? 0.5 : pressed ? 0.8 : 1,
                backgroundColor: canSend || isStreaming ? accentColor : 'transparent',
              })}
            >
              {isStreaming ? (
                /* stop state — the "square": white rounded square inside the
                 * accent circle (ph:stop-circle-bold glyph ported natively). */
                <View
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: 3,
                    backgroundColor: primitives.white,
                  }}
                />
              ) : (
                <Icon
                  name="send" // MaterialCommunityIcons paper-plane (user directive 7-c)
                  size={22}
                  color={canSend ? primitives.white : mutedColor}
                />
              )}
            </Pressable>
          </View>
        </View>
      </View>

      {/* ── Subtle accent line under the input (ChatBox: left-10 right-10,
       *    h-1px, transparent → accent-500/10 → transparent, blur 1px) ── */}
      <View style={{ height: 1, marginTop: 1, marginHorizontal: 40 }} pointerEvents="none">
        <Svg height={1} width="100%">
          <Defs>
            <LinearGradient id="composerHairline" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={accentColor} stopOpacity="0" />
              <Stop offset="0.5" stopColor={accentColor} stopOpacity="0.16" />
              <Stop offset="1" stopColor={accentColor} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="1" fill="url(#composerHairline)" />
        </Svg>
      </View>

      {/* ── Sheets — community bottom sheet (Rule 4.5 exception), 70% snap ── */}
      <AttachSheet
        ref={attachSheetRef}
        onAssets={(assets) => onAssetsPicked?.(assets)}
      />
      <ConfigSheet
        ref={configSheetRef}
        isAgentMode={isAgentMode}
        config={config}
        onChange={onConfigChange}
        locked={modeLocked}
      />

      {/* [WAVE69/70 port] Plugins sheet — plain Modal (SelectTextSheet
          idiom): selection toggles + system-browser OAuth connects. */}
      <PluginPicker visible={pluginsOpen} onClose={() => setPluginsOpen(false)} />
    </View>
  );
});
