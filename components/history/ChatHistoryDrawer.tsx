/**
 * ChatHistoryDrawer — the Amplify ProjectSidebar experience as a mobile
 * LEFT SIDEBAR over the chat screen (build-7d: bottom sheet → true sidebar).
 *
 * HOST (build-7d — replaces the @expo/ui community BottomSheetModal 100%,
 * superseding the old Rule 4.5 70%-sheet note per the user directive
 * "why is there bottom sheet for chat history? should be a sidebar"):
 *   - Full-height panel that slides in from the LEFT edge over a dimmed
 *     touch-to-close scrim (ProjectSidebar backdrop, bg-black/50). Width
 *     ≙ the Amplify sidebar's ~82% viewport, clamped 300–360 px for phone
 *     ergonomics (Dimensions.get('window').width * 0.82).
 *   - RN Animated (no new deps, no reanimated): one progress value
 *     (0 = closed, 1 = open) drives BOTH the panel translateX
 *     (-panelWidth → 0, 250 ms cubic ease-out) and the scrim fade. A small
 *     phase state machine keeps mount/unmount robust:
 *     closed → opening → open → closing → closed (unmounts when closed).
 *   - Hosted in a core RN <Modal> (also always available, no new dep) so
 *     the panel + scrim cover the WHOLE window: the drawer mounts inside
 *     ScreenContainer's SafeAreaView, whose top/bottom padding would
 *     otherwise clip a plain absoluteFill overlay away from the
 *     status/nav-bar strips. statusBarTranslucent keeps the RULES.md
 *     translucent-StatusBar contract; onRequestClose wires the Android
 *     hardware-back button to close (touch translation of Esc).
 *   - Swipe-to-close was SKIPPED on purpose: a PanResponder strong enough
 *     to beat the vertical FlatList scroll would risk swallowing row
 *     presses for a nice-to-have. Touch-to-close scrim + hardware back
 *     cover the exits.
 *   - Safe areas: useSafeAreaInsets from react-native-safe-area-context
 *     (already a dependency; SafeAreaProvider mounts in app/_layout.tsx) —
 *     preferred per charter. Dependency-free fallback guard when no
 *     provider is above us: Android → StatusBar.currentHeight, iOS → fixed
 *     54 pt top / 34 pt bottom heuristic (documented choice, build-7d).
 *
 * MODE FILTER (Windows round-12 parity — drawer/composer DECOUPLING):
 *   - The drawer's Chat/Agent tabs are purely the history-list FILTER —
 *     DRAWER-OWNED local state (default 'agent', the Windows round-12
 *     choice), fully decoupled from the composer's agent toggle and NEVER
 *     locked mid-chat: filtering history never affects a running chat.
 *     The composer keeps owning its own mode flag; opening a chat still
 *     hands the parent a {title,type} hint so it can paint the composer
 *     mode optimistically (onOpenChat).
 *   - `mode='chat'`  → GET /chats/?page=N&type=default (R3 L1).
 *     `mode='agent'` → GET /chats/?page=N&type=general_agent —
 *     LIVE-BUNDLE value (web's ["agentChatList"] query passes
 *     "general_agent", NOT the doc's "agent" which 0-returns).
 *   - Pinned list: fetchPinnedChats() (R3 L2, full Chat[]) takes NO type
 *     param, so it is filtered client-side — agent keeps
 *     type === 'general_agent', chat keeps type === 'default'. Both
 *     Chat.type ('default' | 'intern' | 'general_agent') and
 *     ChatSummary.type (string) are compared as plain strings — no TS
 *     friction between the record shapes.
 *   - On tab switch: rows/page/hasMore/pinned reset, the search filter
 *     resets, and, if the drawer is open, loadInitial() refetches.
 *
 * FORM ports (Amplify, verbatim-adapted — all retained from build-6d):
 *   - Menu.client.tsx sectioning, minus the date bins (Windows round-44
 *     user directive: no "Today / Yesterday / Tuesday / June" bin headers —
 *     only the "Pinned" label remains as a section label; rows keep their
 *     date-descending order straight from the API, which is how R3 L1
 *     returns them): "No previous conversations" / "No matches found"
 *     empties, sticky section header, search input on top, "Start new chat"
 *     button.
 *   - ProjectSidebar.tsx: brand block (logo tile + wordmark + subtitle;
 *     brand click = guarded new chat), search styling, "Recent Chats" list
 *     area. Footer ThemeToggle OMITTED — theme store is future work
 *     (worklog Task 4f); the drawer is dark-first like the app.
 *   - HistoryItem.tsx → HistoryRow.tsx (per-row structure + actions).
 *   - chatListVersion live-refresh concept (ProjectSidebar.tsx:479–490):
 *     the list refetches every time the sidebar is presented, and parents
 *     can call ref.refresh() after createChat / persistTurn / title SSE —
 *     the mobile equivalent of bumping chatListVersion.
 *   - Amplify EMPTY-CHAT GUARD (ProjectSidebar.tsx:651–679): "New Chat" /
 *     brand tap route through the parent's onNewChat(), which MUST no-op
 *     when the current chat is already clean — prevents empty-chat
 *     accumulation.
 *
 * SUBSTANCE (z.ai documented contract, R3 only — never Amplify's IndexedDB):
 *   - Main list: fetchChats(page, type) — paginated (onEndReached →
 *     page++), pages deduped by id, stop when a page returns [].
 *   - Pin/Unpin: POST /api/v1/chats/{id}/pin with explicit {pinned} body
 *     (R3 P1, §8.2 determinism note) → refetch the pinned list.
 *   - Delete: DELETE /api/v1/chats/{id} (R3 C5) → remove row; deleting the
 *     open chat resets the screen in place via onNewChat().
 *   - Search: client-side over fetched pages (no server chat-search
 *     endpoint exists in R1–R12; R3 §8.8) — 300 ms debounced port of
 *     useSearchFilter in lib/history.ts.
 *
 * Props contract for integration (exact — index.tsx keeps working with no
 * changes; the deprecated mode/onModeChange/modeLocked props are accepted
 * but ignored, see below):
 *   ref: ChatHistoryDrawerRef — { present; close; dismiss; refresh }
 *        parent holds `const historyRef = useRef<ChatHistoryDrawerRef>(null)`
 *        and calls historyRef.current?.present() from the header menu.
 *   onOpenChat(chatId, hint?) — called after the drawer closes on tap.
 *     hint = { title, type } from the tapped row so the parent can paint the
 *     header + composer mode optimistically while the record fetch runs.
 *   onNewChat() — guarded new chat (parent owns the empty-chat guard).
 *   activeChatId?: string — highlights the open chat, like Amplify's
 *        urlId === item.urlId active state.
 *   mode? — @deprecated (round-12 parity): the drawer now OWNS its filter
 *        mode internally (default 'agent'); this prop is accepted for host
 *        compile-compat but IGNORED.
 *   onModeChange? — @deprecated: selector taps stay drawer-local now (the
 *        composer's agent toggle is a separate control); never forwarded.
 *   modeLocked? — @deprecated: no mid-chat lock anymore — filtering history
 *        never affects a running chat (Windows round-12 directive).
 */
import React, {
  forwardRef,
  useImperativeHandle,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Easing,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { BrandLogo } from '@/components/BrandLogo';
import { AgentIcon, ChatModeIcon } from '@/components/icons/amplify-icons';

import { fetchChats, fetchPinnedChats, deleteChat, pinChat, renameChat } from '@/lib/chat-api';
import type { Chat, ChatSummary } from '@/lib/types';
import { DrawerUserBar } from '@/components/history/DrawerUserBar';
import { useChatSearchFilter, filterChats, withTimeRanges } from '@/lib/history';
import { HistoryRow, type HistoryChat } from './HistoryRow';
import {
  theme,
  resolveScheme,
  dropdownShadowStyle,
  generateAlphaPalette,
  primitives,
  agentScenes,
} from '@/constants/tokens';

/**
 * Imperative handle — exact build-7d contract (the old BottomSheetMethods
 * extension is gone): present/close/dismiss/refresh.
 */
export interface ChatHistoryDrawerRef {
  /** Open the sidebar AND refetch (chatListVersion port). */
  present: () => void;
  /** Close (animated slide-out). */
  close: () => void;
  /** Alias of close() — keeps sheet-era callers working. */
  dismiss: () => void;
  /** Refetch page 1 + pinned (call after createChat / persistTurn / title SSE). */
  refresh: () => void;
}

/** Conversation-mode filter for the history list. */
export type HistoryMode = 'chat' | 'agent';

interface ChatHistoryDrawerProps {
  onOpenChat: (chatId: string, hint?: { title?: string; type?: string }) => void;
  onNewChat: () => void;
  activeChatId?: string;
  /** @deprecated (round-12 parity): the drawer owns its filter mode
   *  internally (default 'agent') — decoupled from the composer's agent
   *  toggle. Accepted so existing host wiring keeps compiling; ignored. */
  mode?: HistoryMode;
  /** @deprecated: selector taps stay drawer-local now (pure history
   *  filter); never forwarded to the host. Accepted for host compile
   *  compat; ignored. */
  onModeChange?: (next: HistoryMode) => void;
  /** @deprecated: no mid-chat lock — filtering history never affects a
   *  running chat (Windows round-12 directive). Accepted for host compile
   *  compat; ignored. */
  modeLocked?: boolean;
  /** Opens the settings screen (app/(chat)/settings.tsx) — the screen
   * closes the drawer first, then pushes the route (round 11: settings is
   * a REAL screen, not a sheet; the user bar lives in this footer). */
  onOpenSettings?: () => void;
  /** Deep-link to Settings › Accounts — the user menu's "Add account" and
   *  stale-account rows route here (Google-prep dialog + re-auth live there). */
  onOpenAccounts?: () => void;
  /** [round 45] Fires when a chat is renamed from a row — called AFTER the
   *  server accepted the new title, with (chatId, nextTitle). The host
   *  updates the open chat's header if the renamed chat is the active one
   *  (web: `le===r() && Nh.set(ie)`). */
  onChatRenamed?: (chatId: string, nextTitle: string) => void;
}

/** FlatList rows: one optional "Pinned" section header + chat rows (the
 *  HistoryChat payload shape is owned/exported by HistoryRow.tsx so the
 *  memoized row and the drawer share one contract without a runtime
 *  import cycle). */
type Row =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'chat'; key: string; chat: HistoryChat; pinned: boolean };

type Phase = 'closed' | 'opening' | 'open' | 'closing';

/** Amplify sidebar ≙ ~82% of the viewport, clamped 300–360 px. */
function computePanelWidth(windowWidth: number): number {
  return Math.min(Math.max(Math.round(windowWidth * 0.82), 300), 360);
}

/** Drawer backdrop scrim — ProjectSidebar bg-black/50, scheme-invariant.
 *  Sourced from the gray-950 alpha ramp at step 50. */
const SCRIM_50 = generateAlphaPalette(primitives.gray[950])[50];

export const ChatHistoryDrawer = forwardRef<ChatHistoryDrawerRef, ChatHistoryDrawerProps>(
  // mode/onModeChange/modeLocked are intentionally NOT destructured — they
  // are deprecated no-ops kept in the interface for host compile compat
  // (round-12 parity; see the props contract in the file header).
  ({ onOpenChat, onNewChat, activeChatId, onOpenSettings, onOpenAccounts, onChatRenamed }, ref) => {
    const colorScheme = useColorScheme();
    const scheme = resolveScheme(colorScheme);
    const c = theme(scheme);

    // Role colors — all token reads now (was isDark hex/rgba ternaries):
    const textColor = c.foreground;
    const mutedColor = c.muted;
    // History-tabs idle contrast (Windows round-14 parity — desktop
    // globals.css --zai-tab-idle, commit e426d27): desktop diagnosed the
    // unselected history tab's var(--muted) paint (oklch 55%, ≈2.9:1 on the
    // sidebar panel — "unfocused text is not quite visible") and replaced
    // it with
    //   color-mix(in oklab, var(--foreground) 68%, var(--zai-sidebar))
    // scoped to the history tabs. RN cannot consume color-mix(), so the same
    // 68/32 oklab mix is precomputed against this drawer's own token
    // endpoints: light foreground #18181B over panel #F5F5F5 → #565658
    // (≈6.7:1, up from muted #71717A's 4.4:1 — the exact value desktop
    // diagnosed as too faint); dark foreground #FCFCFC over #060607 →
    // #A2A2A3 (≈7.9:1). Both remain clearly subordinate to the selected
    // tab's accent/scene paint.
    const tabIdleColor = scheme === 'light' ? '#565658' : '#A2A2A3';
    const rowBg = c.surfaceSecondary;
    const borderColor = c.border;
    const sheetBg = c.background;
    // Menu.client new-chat button blue — one accent token for BOTH schemes
    // (was light/dark Tailwind-blue literals before theme-fix-F).
    const accent = c.accent;

    // ── Mode filter (R3 L1 type param + client-side pinned filter) ───────
    // DRAWER-OWNED (round-12 parity): the Chat/Agent tabs are purely the
    // history-list filter — local state, default 'agent' (the Windows
    // round-12 choice), NOT bound to the composer's agent toggle and never
    // locked mid-chat (filtering history never affects a running chat).
    const [mode, setMode] = useState<HistoryMode>('agent');
    // LIVE-BUNDLE CORRECTION (worklog Task 24): the web's agent sidebar query
    // is wc(token, page, "general_agent", channel) — the doc's "agent" value
    // returns [] on the live API. The param matches Chat.type exactly.
    const chatType = mode === 'agent' ? 'general_agent' : 'default';

    // ── Safe areas (see header note) ─────────────────────────────────────
    const insets = useSafeAreaInsets();
    const safeTop =
      insets.top || (Platform.OS === 'android' ? StatusBar.currentHeight ?? 0 : 54);
    const safeBottom = insets.bottom || (Platform.OS === 'ios' ? 34 : 12);

    // ── Sidebar geometry (tracks Dimension changes, e.g. rotation) ───────
    const [panelWidth, setPanelWidth] = useState(() =>
      computePanelWidth(Dimensions.get('window').width),
    );
    useEffect(() => {
      const sub = Dimensions.addEventListener('change', ({ window }) => {
        setPanelWidth(computePanelWidth(window.width));
      });
      return () => sub.remove();
    }, []);

    // ── Phase state machine (closed → opening → open → closing) ──────────
    const [phase, setPhaseState] = useState<Phase>('closed');
    const phaseRef = useRef<Phase>('closed');
    const setPhase = useCallback((p: Phase) => {
      phaseRef.current = p;
      setPhaseState(p);
    }, []);

    // One progress value (0 closed → 1 open) drives the panel slide AND the
    // scrim fade — they stay perfectly in sync.
    const progress = useRef(new Animated.Value(0)).current;
    const animRef = useRef<Animated.CompositeAnimation | null>(null);

    useEffect(() => {
      if (phase === 'opening') {
        animRef.current?.stop();
        animRef.current = Animated.timing(progress, {
          toValue: 1,
          duration: 250, // charter: ~250 ms slide-in
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        });
        animRef.current.start(({ finished }) => {
          if (finished) setPhase('open');
        });
      } else if (phase === 'closing') {
        animRef.current?.stop();
        animRef.current = Animated.timing(progress, {
          toValue: 0,
          duration: 220,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        });
        animRef.current.start(({ finished }) => {
          if (finished) setPhase('closed');
        });
      }
    }, [phase, progress, setPhase]);

    const requestClose = useCallback(() => {
      if (phaseRef.current === 'closed' || phaseRef.current === 'closing') return;
      setPhase('closing');
    }, [setPhase]);

    // ── Data (R3 L1 + L2) ────────────────────────────────────────────────
    const [chats, setChats] = useState<ChatSummary[]>([]);
    const [pinned, setPinned] = useState<Chat[]>([]);
    const [page, setPage] = useState(1);
    const [hasMore, setHasMore] = useState(true);
    const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
    const [loadingMore, setLoadingMore] = useState(false);
    const [menuOpenKey, setMenuOpenKey] = useState<string | null>(null);

    // Sequence guard: refresh()+present() (as called by index.tsx's header
    // menu) and mode switches can overlap in flight — only the newest load
    // may commit its response.
    const loadSeq = useRef(0);

    const loadInitial = useCallback(async () => {
      const seq = ++loadSeq.current;
      setStatus('loading');
      try {
        const [list, pinnedList] = await Promise.all([
          fetchChats(1, chatType).then(withTimeRanges), // R3 §7.11: client-side time_range stamp
          fetchPinnedChats(), // R3 L2 → full Chat[]
        ]);
        if (seq !== loadSeq.current) return; // superseded by a newer load
        setChats(list);
        setPinned(pinnedList);
        setPage(1);
        setHasMore(list.length > 0);
        setStatus('idle');
      } catch (e) {
        if (seq !== loadSeq.current) return;
        console.warn('[history] load failed:', e);
        setStatus('error');
      }
    }, [chatType]);

    const loadMore = useCallback(async () => {
      if (loadingMore || !hasMore || status !== 'idle') return;
      setLoadingMore(true);
      try {
        const next = await fetchChats(page + 1, chatType).then(withTimeRanges);
        if (next.length === 0) {
          setHasMore(false);
        } else {
          setChats((prev) => {
            const seen = new Set(prev.map((c) => c.id));
            return [...prev, ...next.filter((c) => !seen.has(c.id))];
          });
          setPage((p) => p + 1);
        }
      } catch (e) {
        console.warn('[history] loadMore failed:', e);
      } finally {
        setLoadingMore(false);
      }
    }, [page, loadingMore, hasMore, status, chatType]);

    // ── Search (useSearchFilter port, 300 ms debounce, client-side) ──────
    const { searchQuery, filteredItems, handleSearchChange } = useChatSearchFilter(chats);

    // ── Tab switch: reset list state, refetch when open ──────────────────
    // (Selector taps flip the drawer-local `mode`; the reset empties the
    //  lists first, so the next render shows the full loading spinner —
    //  correct, same trade-off Windows accepted for its mode switch.)
    const modeRef = useRef(mode);
    useEffect(() => {
      if (modeRef.current === mode) return;
      modeRef.current = mode;
      setChats([]);
      setPinned([]);
      setPage(1);
      setHasMore(true);
      // Clear the filter across the switch; the input text stays (uncontrolled
      // Amplify-style field) but filtering resets to show the new mode.
      handleSearchChange('');
      if (phaseRef.current === 'open' || phaseRef.current === 'opening') {
        loadInitial();
      }
    }, [mode, loadInitial, handleSearchChange]);

    // ── Imperative handle (exact contract: present/close/dismiss/refresh) ─
    useImperativeHandle(
      ref,
      () => ({
        present: () => {
          // Slide in from wherever we are: reset the progress only from a
          // fully closed state, so a present() during 'closing' reverses
          // the close mid-flight instead of jumping.
          if (phaseRef.current === 'closed') {
            progress.setValue(0);
            setPhase('opening');
          } else if (phaseRef.current === 'closing') {
            setPhase('opening');
          }
          // chatListVersion port: refetch on every present so a chat created
          // / persisted / retitled since the last open shows up immediately.
          loadInitial();
        },
        close: () => requestClose(),
        dismiss: () => requestClose(),
        refresh: () => {
          // Refetch immediately (same behavior as the sheet era).
          loadInitial();
        },
      }),
      [loadInitial, requestClose, setPhase, progress],
    );

    // ── Pinned section, filtered by mode (client-side — R3 L2 has no type
    //    query param). Chat.type union and ChatSummary.type string both
    //    compare as plain strings, so one predicate serves both shapes. ──
    const pinnedForMode = useMemo(
      () => pinned.filter((c) => (mode === 'agent' ? c.type === 'general_agent' : c.type === 'default')),
      [pinned, mode],
    );

    const filteredPinned = useMemo(
      () => filterChats(pinnedForMode, searchQuery),
      [pinnedForMode, searchQuery],
    );
    // Exclusion set uses ALL pinned ids — a pinned chat of the other mode is
    // hidden from the pinned section AND must never double up in the list.
    const pinnedIds = useMemo(() => new Set(pinned.map((c) => c.id)), [pinned]);

    // ── Sections: Pinned on top, then the flat main list ─────────────────
    const rows = useMemo<Row[]>(() => {
      const out: Row[] = [];

      if (filteredPinned.length > 0) {
        out.push({ kind: 'header', key: 'h-pinned', label: 'Pinned' });
        for (const p of filteredPinned) {
          out.push({ kind: 'chat', key: `pin-${p.id}`, chat: p, pinned: true });
        }
      }

      // Pinned chats already render in the pinned section — exclude them
      // from the main list so a chat never appears twice.
      const unpinned = filteredItems.filter((c) => !pinnedIds.has(c.id));

      // (Windows round-44 user directive: no "Today / Yesterday / Tuesday /
      // June" bin headers — only "Pinned" remains as a section label. The
      // rows keep their date-descending order straight from the API, which
      // is how R3 L1 returns them, so no client-side sort is needed.)
      for (const item of unpinned) {
        out.push({ kind: 'chat', key: item.id, chat: item, pinned: false });
      }

      return out;
    }, [filteredPinned, filteredItems, pinnedIds]);

    const stickyHeaderIndices = useMemo(
      () => rows.map((r, i) => (r.kind === 'header' ? i : -1)).filter((i) => i >= 0),
      [rows],
    );

    // ── Actions ──────────────────────────────────────────────────────────
    const handleOpen = useCallback(
      (row: HistoryChat) => {
        // Auto-close on selection (R11 §5 mobile behavior: the sidebar
        // collapses after a chat is selected).
        requestClose();
        // Row hint (title/type) → parent paints the header + composer mode
        // optimistically while its record + batch fetches run (both
        // ChatSummary and Chat rows carry these fields).
        onOpenChat(row.id, { title: row.title, type: row.type });
      },
      [requestClose, onOpenChat],
    );

    const handleNewChatPress = useCallback(() => {
      requestClose();
      // Parent owns the EMPTY-CHAT GUARD (ProjectSidebar.tsx:651–679):
      // no-op when the current chat is already clean, reset-in-place otherwise.
      onNewChat();
    }, [requestClose, onNewChat]);

    const handleTogglePin = useCallback(async (chatId: string, next: boolean) => {
      try {
        // Explicit {pinned} body (R3 P1 + §8.2: deterministic, not a toggle).
        await pinChat(chatId, next);
        const fresh = await fetchPinnedChats();
        setPinned(fresh);
      } catch (e) {
        console.warn('[history] pin failed:', e);
        Alert.alert('Pin failed', e instanceof Error ? e.message : String(e));
      }
    }, []);

    const handleDelete = useCallback(
      async (chatId: string) => {
        try {
          await deleteChat(chatId); // R3 C5 → bare boolean true
          setChats((prev) => prev.filter((c) => c.id !== chatId));
          setPinned((prev) => prev.filter((c) => c.id !== chatId));
          // Menu.client.tsx:197–201 — deleting the open chat navigates home;
          // the mobile translation is a guarded reset-in-place (onNewChat).
          if (chatId === activeChatId) {
            onNewChat();
          }
        } catch (e) {
          console.warn('[history] delete failed:', e);
          Alert.alert('Delete failed', e instanceof Error ? e.message : String(e));
        }
      },
      [activeChatId, onNewChat],
    );

    // [round 45] REAL rename — the web's exact contract (live bundle
    // prod-fe-1.1.103: `V1(token, id, {title})` → POST /api/v1/chats/{id}
    // body {chat:{title}} — a title-only PARTIAL update; messages/history
    // are untouched, so renaming from a summary row is safe). On success the
    // local lists are patched in place (no refetch needed — the drawer owns
    // both arrays) and the host is notified so the OPEN chat's header can
    // rebind (web: `le===r() && Nh.set(ie)`).
    const handleRename = useCallback(
      async (chatId: string, nextTitle: string) => {
        try {
          await renameChat(chatId, nextTitle);
          setChats((prev) =>
            prev.map((c) => (c.id === chatId ? { ...c, title: nextTitle } : c)),
          );
          setPinned((prev) =>
            prev.map((c) => (c.id === chatId ? { ...c, title: nextTitle } : c)),
          );
          onChatRenamed?.(chatId, nextTitle);
        } catch (e) {
          console.warn('[history] rename failed:', e);
          Alert.alert('Rename failed', e instanceof Error ? e.message : String(e));
        }
      },
      [onChatRenamed],
    );

    // ── List rendering ───────────────────────────────────────────────────
    // Single-open ⋯-menu tracker — a STABLE setter the rows call with their
    // own rowKey (no per-row closures baked into the render output, so
    // HistoryRow's memo comparator holds: a menu toggle re-renders only the
    // one row whose `menuOpen` flipped, not every visible row).
    const handleRowMenuOpenChange = useCallback((key: string, open: boolean) => {
      setMenuOpenKey(open ? key : null);
    }, []);

    const renderItem = useCallback(
      ({ item }: { item: Row }) => {
        if (item.kind === 'header') {
          // Section label ("Pinned") — Menu.client.tsx:487 header styling,
          // text-xs muted, sticky. (Date-bin headers were dropped — Windows
          // round-44 user directive; see the rows memo above.)
          return (
            <Text
              style={{
                fontSize: 12,
                fontWeight: '600',
                color: mutedColor,
                paddingHorizontal: 12,
                paddingVertical: 6,
                marginTop: 10,
                backgroundColor: sheetBg,
              }}
            >
              {item.label}
            </Text>
          );
        }
        // HistoryRow is memoized with a comparator over its FULL prop
        // surface — every callback below is a drawer-owned stable
        // useCallback, so unrelated re-renders (e.g. a ⋯-menu toggle
        // flipping menuOpenKey → new renderItem identity) bail out for
        // every row except the one whose props actually changed.
        return (
          <HistoryRow
            rowKey={item.key}
            chat={item.chat}
            isActive={item.chat.id === activeChatId}
            pinned={item.pinned}
            menuOpen={menuOpenKey === item.key}
            onMenuOpenChange={handleRowMenuOpenChange}
            onOpen={handleOpen}
            onTogglePin={handleTogglePin}
            onDelete={handleDelete}
            onRename={handleRename}
          />
        );
      },
      [
        activeChatId,
        menuOpenKey,
        mutedColor,
        sheetBg,
        handleRowMenuOpenChange,
        handleOpen,
        handleTogglePin,
        handleDelete,
        handleRename,
      ],
    );

    const isEmpty = rows.length === 0;

    // Full-area spinner ONLY when there are no rows to hold open (initial
    // load / post-reset). Background refreshes — present() re-opening the
    // drawer with cached rows, refresh() after a title SSE, loadMore
    // commits — keep the current rows visible and interactive; they are
    // stale for at most one round-trip, the same trade-off Windows accepted
    // for its persistent sidebar (src/components/history/
    // ChatHistoryDrawer.tsx:403-408 there). The tab-switch reset empties
    // chats/pinned first, so a mode switch still shows the full spinner —
    // correct.
    const showFullLoading = status === 'loading' && chats.length === 0 && pinned.length === 0;

    // Interpolations are built in render so they track the current panel
    // width (Dimensions change) against the single progress value.
    const translateX = progress.interpolate({
      inputRange: [0, 1],
      outputRange: [-panelWidth, 0],
    });

    // Fully unmounted while closed (Modal not attached at all).
    if (phase === 'closed') return null;

    return (
      <Modal
        // Always true here: the early return above already unmounted us in
        // the 'closed' phase; during 'closing' the Modal stays visible while
        // the slide-out animation runs, then 'closed' unmounts everything.
        visible
        transparent
        animationType="none" // we drive the animation ourselves
        statusBarTranslucent // RULES.md translucent StatusBar — scrim draws behind it
        hardwareAccelerated
        onRequestClose={requestClose} // Android hardware back ≙ Esc on web
      >
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {/* 1) Dimmed touch-to-close backdrop — ProjectSidebar scrim
                 (bg-black/50), fades with the same progress value. */}
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: SCRIM_50, opacity: progress },
            ]}
          >
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={requestClose}
              accessibilityRole="button"
              accessibilityLabel="Close chat history"
            />
          </Animated.View>

          {/* 2) Full-height LEFT panel — slides in from the left edge
                 (translateX -panelWidth → 0 over the same progress). */}
          <Animated.View
            style={[
              styles.panel,
              dropdownShadowStyle(scheme),
              {
                width: panelWidth,
                backgroundColor: sheetBg,
                borderColor,
                transform: [{ translateX }],
              },
            ]}
          >
            <View
              style={{
                flex: 1,
                paddingHorizontal: 16,
                paddingTop: safeTop,
                paddingBottom: safeBottom,
              }}
            >
              {/* Brand block — ProjectSidebar.tsx:688–716 STRUCTURE (brand
                  tile + wordmark; brand click = guarded new chat, 697–703).
                  The mark is the Zynx BrandLogo — since Task 10 it renders
                  the REAL app icon (assets/images/icon.png, the launcher
                  mark) + the "Zynx" wordmark, per user directive. */}
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Pressable
                  onPress={handleNewChatPress}
                  accessibilityRole="button"
                  accessibilityLabel="Zynx — start new chat"
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    padding: 8,
                    borderRadius: 10,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <BrandLogo sizeVariant="md" />
                </Pressable>

                {/* Mode SELECTOR (round-12 parity — DECOUPLED from the
                    composer): two-segment control that is purely the
                    history-list FILTER. Tapping flips the DRAWER-OWNED
                    `mode` state; the list resets + refetches and the search
                    filter clears. It never touches the composer's agent
                    toggle and is never locked mid-chat — filtering history
                    never affects a running chat (Windows round-12 user
                    directive, which supersedes the old "linked to the chat
                    input" directive). Default tab: 'agent'. */}
                <View
                  accessibilityRole="tablist"
                  accessibilityLabel="History mode: chat or agent"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    padding: 2,
                    borderRadius: 999,
                    backgroundColor: rowBg,
                    borderWidth: 1,
                    borderColor,
                  }}
                >
                  {(['chat', 'agent'] as const).map((m) => {
                    const active = mode === m;
                    const segColor = m === 'agent' ? agentScenes.web_dev : accent;
                    return (
                      <Pressable
                        key={m}
                        onPress={() => {
                          if (active) return;
                          setMode(m);
                        }}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        accessibilityLabel={
                          m === 'agent'
                            ? 'Show agent chat history'
                            : 'Show chat history'
                        }
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                          borderRadius: 999,
                          backgroundColor: active
                            ? m === 'agent'
                              ? `${agentScenes.web_dev}24` // ≈14% alpha of the scene hue
                              : c.elements.itemBackgroundAccent
                            : pressed
                              ? `${c.foreground}14`
                              : 'transparent',
                        })}
                      >
                        {/* THE agent icon (fluent:agents-16-filled) — same
                            identity as the composer toggle + chat badges. */}
                        {m === 'agent' ? (
                          <AgentIcon size={13} color={active ? segColor : tabIdleColor} />
                        ) : (
                          <ChatModeIcon size={13} color={active ? segColor : tabIdleColor} />
                        )}
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '600',
                            color: active ? segColor : tabIdleColor,
                          }}
                        >
                          {m === 'agent' ? 'Agent' : 'Chat'}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* New chat — Menu.client.tsx:413–419 ("Start new chat", blue tint).
                  The Amplify EMPTY-CHAT GUARD lives in the parent's onNewChat. */}
              <Pressable
                onPress={handleNewChatPress}
                accessibilityRole="button"
                accessibilityLabel="Start new chat"
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  minHeight: 44,
                  borderRadius: 8,
                  paddingHorizontal: 16,
                  marginTop: 8,
                  backgroundColor: c.elements.itemBackgroundAccent, // blue-500/10 dark · blue-50 light — one accent-soft token
                  opacity: pressed ? 0.8 : 1,
                })}
              >
                <Icon name="plus-circle" size={18} color={accent} />
                <Text style={{ fontSize: 14, fontWeight: '500', color: accent }}>
                  Start new chat
                </Text>
              </Pressable>

              {/* Search — Menu.client.tsx:433–444 styling (magnifier + rounded
                  input, "Search chats..."), 300 ms debounced via lib/history.ts. */}
              <View style={{ marginTop: 12, marginBottom: 4 }}>
                <View
                  pointerEvents="none"
                  style={{ position: 'absolute', left: 12, top: 0, bottom: 0, justifyContent: 'center', zIndex: 1 }}
                >
                  <Icon name="magnify" size={18} color={mutedColor} />
                </View>
                <TextInput
                  placeholder="Search chats..."
                  placeholderTextColor={mutedColor}
                  onChangeText={handleSearchChange}
                  accessibilityLabel="Search chats"
                  style={{
                    height: 44,
                    backgroundColor: rowBg,
                    borderWidth: 1,
                    borderColor,
                    borderRadius: 8,
                    paddingLeft: 38,
                    paddingRight: 12,
                    fontSize: 14,
                    color: textColor,
                  }}
                />
              </View>

              {/* List area — showFullLoading gate: a background refresh
                  (present()/refresh()) keeps the cached rows on screen
                  while it revalidates; only a truly empty list blanks to
                  the full-area spinner. */}
              {showFullLoading ? (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  <ActivityIndicator size="small" color={mutedColor} />
                  <Text style={{ fontSize: 13, color: mutedColor }}>Loading chats...</Text>
                </View>
              ) : status === 'error' ? (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                  <Text style={{ fontSize: 14, color: mutedColor, textAlign: 'center' }}>
                    {"Couldn't load your chats."}
                  </Text>
                  <Pressable
                    onPress={loadInitial}
                    accessibilityRole="button"
                    accessibilityLabel="Retry"
                    style={({ pressed }) => ({
                      minHeight: 44,
                      paddingHorizontal: 20,
                      borderRadius: 8,
                      borderWidth: 1,
                      borderColor,
                      backgroundColor: rowBg,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }}>Retry</Text>
                  </Pressable>
                </View>
              ) : isEmpty ? (
                // Menu.client.tsx:479–483 — empty copy depends on whether the
                // list itself is empty or the search found no matches.
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                  <Text style={{ fontSize: 14, color: mutedColor, textAlign: 'center' }}>
                    {chats.length === 0 && pinned.length === 0
                      ? mode === 'agent'
                        ? 'No agent conversations yet'
                        : 'No previous conversations'
                      : 'No matches found'}
                  </Text>
                </View>
              ) : (
                <FlatList
                  data={rows}
                  keyExtractor={(item) => item.key}
                  renderItem={renderItem}
                  stickyHeaderIndices={stickyHeaderIndices}
                  keyboardShouldPersistTaps="handled"
                  onEndReached={searchQuery.trim() ? undefined : loadMore}
                  onEndReachedThreshold={0.5}
                  contentContainerStyle={{ paddingBottom: 16 }}
                  ListFooterComponent={
                    loadingMore ? (
                      <View style={{ paddingVertical: 12, alignItems: 'center' }}>
                        <ActivityIndicator size="small" color={mutedColor} />
                      </View>
                    ) : null
                  }
                />
              )}

              {/* Footer — user bar (moved from the ChatHeader, round 10):
                  avatar + name trigger → in-tree popup with Settings /
                  Sign out (in-tree because heroui portals render at the app
                  ROOT, below this drawer's RN Modal on Android). */}
              <DrawerUserBar
                onOpenSettings={onOpenSettings ?? (() => {})}
                onOpenAccounts={onOpenAccounts}
                onCloseDrawer={() => requestClose()}
              />
            </View>
          </Animated.View>
        </View>
      </Modal>
    );
  },
);

ChatHistoryDrawer.displayName = 'ChatHistoryDrawer';

const styles = StyleSheet.create({
  // Full-height left panel: absolute left/top/bottom, width set inline
  // (panelWidth). Border + shadow mark the right edge, like a drawer.
  panel: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRightWidth: 1,
    // shadow + elevation come from dropdownShadowStyle(scheme) spread at the
    // panel's style (theme-fix-F) — was a hardcoded black shadow block.
  },
});
