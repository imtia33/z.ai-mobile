/**
 * ConfigSheet — the sliders button's bottom sheet: everything configurable
 * per mode.
 *
 * REDESIGN (user directive: Stitch prototype
 * `stitch_chat_config_bottom_sheet_redesign.zip`, "apple_minimalist" variants;
 * polish round 2026-09-23 — user: no mode card, no close icon, no duplicate
 * handle bar, scenes as Tabs, no Done button, tighter padding, no row
 * icons):
 * iOS inset-grouped settings anatomy on the SAME @expo/ui sheet shell.
 *
 * PARITY ROUND (2026-09-23, user):
 *   - Scene Tabs start with NOTHING selected — no 'General' tab. Unselected
 *     = General Agent (web parity: web's general agent sends
 *     flags ["general_agent"], R2 §2). Tapping a focused tab again unselects
 *     it (heroui Tabs.Trigger always fires onValueChange, even re-tapping the
 *     active one — verified in lib/module/primitives/tabs/tabs.js — so the
 *     toggle lives in our onChange). A value matching no Trigger hides the
 *     indicator (tabs.animation.js renders width/height 0 + opacity 0 when
 *     the value has no measurement), so 'general_agent' as Tabs value is the
 *     clean "none focused" state.
 *   - Every agent sub-section (Writing Mode, Tone & Style, Primary Output,
 *     Data Insight Mode) is the SAME rounded inset card as the scene picker
 *     (InsetCard below) — user: "like how agent scene container is rounded,
 *     we need to round writing mode / primary output / data insight mode
 *     container".
 *   - Sheet is AUTO-FIT (user: "the bottom sheet needs to go up auto when
 *     picked writing or insight, but only the amount the contents needs"):
 *     no snapPoints → enableDynamicSizing. Verified per platform in
 *     @expo/ui src/community/bottom-sheet/: iOS = SwiftUI
 *     .presentationDetents([.height(measuredContentHeight)]) re-computed via
 *     a GeometryReader preference (BottomSheetView.swift) so the sheet
 *     animates up/down as cascade cards mount/unmount; Android = Material3
 *     ModalBottomSheet + RNHostView matchContents; web = vaul with natural
 *     content height. Content must therefore be INTRINSIC height — no
 *     flex:1/ScrollView inside the sheet (flex would collapse to 0 in the
 *     content-sized host). If content exceeds the screen the native sheet
 *     clamps (SwiftUI caps .height detents) — acceptable: cascade content
 *     fits every supported device.
 *   - Header: 20/600 title + 13 muted subtitle. NO CloseButton (pan-down +
 *     the native grabber close the sheet; user directive).
 *   - NO custom grabber pill (the native sheet already draws one — the added
 *     pill read as a duplicate handle bar) and NO mode status card (mode is
 *     owned by the composer toggle; the sheet only mirrors `isAgentMode`).
 *   - CHAT: one grouped card for Deep Thinking + inline Reasoning-Effort
 *     segmented control (heroui Tabs), then a Web Search card. NO leading
 *     icon tiles (user directive) — label + description + switch.
 *   - UNIVERSAL (both modes): the "Render Reasoning Contents" card (see
 *     LOCKING ROUND below).
 *   - AGENT: scene picker as a heroui Tabs segmented control (user: "should
 *     be tabs not custom diy toggle") with the full scene name as the header
 *     readout, then per-scene cascade cards — Writing: mode segmented control
 *     + Tone & Style check list (heroui ListGroup) + Primary Output;
 *     Data Insight: mode segmented control + attach hint + Primary Output;
 *     Full-Stack / AI Slides: static hint cards. All cascade sections are
 *     InsetCards matching the scene picker (see PARITY ROUND above).
 *   - NO "Done" button (user: "there should not be any need for done button"
 *     — every change applies live via onChange; pan-down dismisses).
 *   - LOCKING ROUND (2026-09-23, user): the previous blanket lock ("every
 *     onChange is gated once a chat exists") was WRONG — lock ONLY the
 *     configs that are NOT reconfigurable once a chat started, keep the
 *     reconfigurable ones live, and always allow the sheet to open:
 *       CHAT MODE  — thinking capability (Deep Thinking + Reasoning Effort)
 *                    is part of the conversation's request contract →
 *                    LOCKED mid-chat.
 *       AGENT MODE — scene + cascading scene sub-options ride the chat's
 *                    agent flags → LOCKED mid-chat.
 *       ALWAYS LIVE — Web Search (re-consulted per turn), and the NEW
 *                    universal "Render Reasoning Contents" toggle (pure
 *     render-side: strips reasoning from the data sent to the renderer —
 *     never affects the request; see lib/blocks.ts stripReasoningFromMessage
 *     and the provider wiring in app/(chat)/index.tsx visibleMessages).
 *   - The composer's sliders button now ALWAYS presents the sheet (the
 *     reconfigurable controls remain useful mid-chat); locked rows render
 *     dimmed with disabled controls and explain themselves.
 *
 * Prototype → token color mapping (zero hardcoded hex/rgba):
 *   sheet #161618            → theme().overlay            (unchanged)
 *   cards #1C1C1E            → heroui Surface (theme-native surface)
 *   hairlines white/[0.06]   → c.border @ StyleSheet.hairlineWidth
 *   muted text #8E8E93       → c.muted
 *   titles white             → c.foreground
 *   iOS blue accents         → alpha.chatAccent[15] / c.chatAccent
 *   iOS green switches/dots  → c.success + c.successSoft
 *   active segment #3A3A3C   → c.segment (heroui's segmented-control token)
 *   black/20+black/60 wells  → c.background (deepest depth token)
 * Prototype details deliberately NOT adopted:
 *   - Scene dot colors (#BF5AF2 …): the ratified `agentScenes` token map
 *     stays the source of truth for scene identities (rendered by the
 *     composer's agent chip, not here).
 *   - Plus Jakarta Sans / JetBrains Mono: the app loads no web fonts
 *     (global.css) — system font stack per repo convention.
 *   - "Response Conciseness" row: prototype-only flourish with no backing
 *     ChatConfig field — skipped rather than inventing a dead control.
 *
 * SUBSTANCE (z.ai contracts, unchanged):
 *   CHAT MODE  [R2 §2]:  thinking toggle, reasoning level (low/medium/high/max,
 *                        only meaningful when thinking on), web search toggle,
 *                        + the universal render-reasoning switch.
 *   AGENT MODE [R5 §7]:  scene picker (General Agent / Full-Stack / Writing /
 *                        Data Insight / AI Slides) + cascading per-scene
 *                        options (Writing: mode/style/format; Data Insight:
 *                        quick-chat vs insight, format).
 *
 * Per Rule 4.5: @expo/ui community BottomSheet, NEVER HeroUI.
 * Per Rule 4: heroui-native controls (Tabs / Switch / ListGroup / Surface /
 * Separator) — nothing hand-rolled.
 */
import {
    resolveScheme,
    theme,
    type ColorPalette,
} from '@/constants/tokens';
import {
    BottomSheetModal,
    BottomSheetView,
    type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import {
    ListGroup,
    Separator,
    Surface,
    Switch,
    Tabs,
} from 'heroui-native';
import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import {
    ScrollView,
    StyleSheet,
    Text,
    useColorScheme,
    useWindowDimensions,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

export type AgentScene = 'general_agent' | 'web_dev' | 'write' | 'analysis' | 'ppt_composer';
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'max';

export interface ChatConfig {
  // chat mode [R2]
  thinkingEnabled: boolean;
  reasoningEffort: ReasoningEffort;
  webSearch: boolean;
  // universal (every mode + model — pure render-side, reconfigurable at
  // ANY time, even mid-chat): when false the reasoning content is stripped
  // from the data handed to the renderer (thinking panels, chain reasoning
  // steps and legacy <details type="reasoning"> tokens — lib/blocks.ts
  // stripReasoningFromMessage). The API request contract is untouched.
  renderReasoning: boolean;
  // agent mode [R5]
  agentScene: AgentScene;
  // writing cascade (scene-cfg options.{modes,styles,formats})
  writingMode: string; // 'research' | 'fast' | 'section'
  writingStyle: string;
  // data-insight cascade (options.{modes,formats})
  dsMode: string; // 'quick_chat' | 'data_insight'
  outputFormat: 'doc' | 'pdf';
}

export const DEFAULT_CONFIG: ChatConfig = {
  thinkingEnabled: false,
  reasoningEffort: 'medium',
  webSearch: false,
  renderReasoning: true,
  agentScene: 'general_agent',
  writingMode: 'research',
  writingStyle: 'business_professional',
  dsMode: 'data_insight',
  outputFormat: 'pdf',
};

export interface ConfigSheetRef extends BottomSheetMethods {}

interface Props {
  isAgentMode: boolean;
  config: ChatConfig;
  onChange: (patch: Partial<ChatConfig>) => void;
  /** True once a conversation exists (chat started or an existing chat
   *  loaded) — locks ONLY the non-reconfigurable configs mid-chat (agent
   *  mode scene + cascades; chat mode thinking capability). Web Search and
   *  Render Reasoning Contents stay live (LOCKING ROUND 2026-09-23 — the
   *  old blanket lock was the user's bug report). The sheet itself stays
   *  openable at all times. */
  locked?: boolean;
}

// Focusable scene tabs — 'general_agent' is deliberately NOT a tab:
// unselected = General Agent (user: "remove the general option — on default
// agent mode picked general will be selected… unfocus by clicking again",
// web parity). The tabs therefore only carry scenes WITH cascade options.
const SCENES: { id: AgentScene; label: string; tab: string }[] = [
  { id: 'web_dev', label: 'Full-Stack', tab: 'Full-Stack' },
  { id: 'write', label: 'Writing', tab: 'Writing' },
  { id: 'analysis', label: 'Data Insight', tab: 'Insight' },
  { id: 'ppt_composer', label: 'AI Slides', tab: 'Slides' },
];

// Prototype labels ("Research / Fast / Sectioned") — ids unchanged.
const WRITING_MODES = [
  { id: 'research', label: 'Research' },
  { id: 'fast', label: 'Fast' },
  { id: 'section', label: 'Sectioned' },
];

const WRITING_STYLES = [
  { id: 'business_professional', label: 'Business Professional' },
  { id: 'academic_paper', label: 'Academic Paper' },
  { id: 'critical_review', label: 'Critical Review' },
  { id: 'creative_writing', label: 'Creative Writing' },
  { id: 'technical_documentation', label: 'Technical Documentation' },
];

const DS_MODES = [
  { id: 'quick_chat', label: 'Quick Chat' },
  { id: 'data_insight', label: 'Data Insight' },
];

const EFFORTS = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'max', label: 'Max' },
];

const FORMATS = [
  { id: 'doc', label: 'DOC' },
  { id: 'pdf', label: 'PDF' },
];

const HAIRLINE = StyleSheet.hairlineWidth;

// ─── Module-level render helpers ────────────────────────────────────────────
// (react-hooks/static-components: components created during render reset
// their state every render — everything is hoisted to module scope.)

// Uppercase micro section label ("REASONING EFFORT", "TONE & STYLE", …).
function SectionLabel({ children, color }: { children: string; color: string }) {
  return (
    <Text
      style={{
        fontSize: 11,
        fontWeight: '600',
        color,
        letterSpacing: 0.8,
        textTransform: 'uppercase',
      }}
    >
      {children}
    </Text>
  );
}

// Rounded inset card — the ONE container treatment for every agent
// sub-section (scene picker, Writing Mode, Tone & Style, Primary Output,
// Data Insight Mode). c.background well + hairline border + 12 radius, so
// all cards read as the same control (user parity round).
function InsetCard({
  c,
  children,
  style,
}: {
  c: ColorPalette;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        {
          backgroundColor: c.background,
          borderRadius: 12,
          borderWidth: HAIRLINE,
          borderColor: c.border,
          padding: 12,
          gap: 10,
          marginBottom: 12,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

// Inset header row: uppercase label left, live value readout right
// (prototype: "REASONING EFFORT · Medium", "WRITING MODE · …").
function InsetHeader({
  label,
  value,
  c,
}: {
  label: string;
  value?: string;
  c: ColorPalette;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <SectionLabel color={c.muted}>{label}</SectionLabel>
      {value !== undefined && (
        <Text style={{ fontSize: 12, fontWeight: '500', color: c.chatAccent }}>
          {value}
        </Text>
      )}
    </View>
  );
}

// Segmented control built on heroui-native Tabs (the library's iOS-style
// segmented control: animated indicator, pressable triggers). `background`
// is nulled so the well color comes from our tokens, not the library's
// glass theme layer.
//
// Round 46 (user, two directives):
//   - TAB LABEL SIZE: 12 → 14 — the tab labels were too small to read.
//   - SCROLLABLE (hero-UI-demo parity): `scrollable` wraps the indicator +
//     triggers in the library's Tabs.ScrollView — triggers size to their
//     CONTENT (flex: 1 dropped) and the row scrolls horizontally when the
//     labels overflow, auto-centering the selected tab (scrollAlign default
//     "center", the demo's behavior). The agent SCENE switcher opts in;
//     short option sets keep the equal-width segmented look.
function OptionTabs({
  options,
  value,
  onChange,
  c,
  compact = false,
  scrollable = false,
}: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
  c: ColorPalette;
  compact?: boolean;
  scrollable?: boolean;
}) {
  const indicator = (
    <Tabs.Indicator
      style={{
        backgroundColor: c.segment,
        borderRadius: compact ? 6 : 8,
      }}
    />
  );
  const triggers = options.map((option) => (
    <Tabs.Trigger
      key={option.id}
      value={option.id}
      style={{
        ...(scrollable ? null : { flex: 1 }),
        paddingVertical: compact ? 4 : 6,
        borderRadius: compact ? 6 : 8,
      }}
    >
      {({ isSelected }: { isSelected: boolean }) => (
        <Tabs.Label
          style={{
            fontSize: 14,
            fontWeight: '500',
            color: isSelected ? c.foreground : c.muted,
          }}
        >
          {option.label}
        </Tabs.Label>
      )}
    </Tabs.Trigger>
  ));
  return (
    <Tabs value={value} onValueChange={(v: string) => onChange(v)}>
      <Tabs.List
        background={null}
        style={{
          flexDirection: 'row',
          gap: 4,
          padding: compact ? 2 : 4,
          borderRadius: compact ? 8 : 12,
          borderWidth: HAIRLINE,
          borderColor: c.border,
          ...(scrollable ? { overflow: 'hidden' as const } : null),
        }}
      >
        {scrollable ? (
          // The ONLY child of Tabs.List must be the ScrollView — the list's
          // layout handler detects scroll mode by exactly that shape
          // (children.length === 1 && displayName SCROLL_VIEW) and switches
          // the indicator's measurement base from the list to the content.
          <Tabs.ScrollView contentContainerStyle={{ flexDirection: 'row', gap: 4 }}>
            {indicator}
            {triggers}
          </Tabs.ScrollView>
        ) : (
          <>
            {indicator}
            {triggers}
          </>
        )}
      </Tabs.List>
    </Tabs>
  );
}

// Inset-grouped toggle row: title/description left, control right — NO
// leading icon tile (user directive: "remove the deep thinking icon on the
// left, same for web search").
function ToggleRow({
  label,
  description,
  control,
  c,
}: {
  label: string;
  description: string;
  control: React.ReactNode;
  c: ColorPalette;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 12,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 15, fontWeight: '500', color: c.foreground }}>
          {label}
        </Text>
        <Text style={{ fontSize: 12, color: c.muted, marginTop: 2 }}>{description}</Text>
      </View>
      {control}
    </View>
  );
}

export const ConfigSheet = forwardRef<ConfigSheetRef, Props>(
  ({ isAgentMode, config, onChange, locked = false }, ref) => {
    const sheetRef = useRef<BottomSheetMethods>(null);
    const scheme = resolveScheme(useColorScheme());
    const c = theme(scheme);
    // Auto-fit cap: the sheet fits its content, but never taller than 85% of
    // the window — beyond that the content SCROLLS inside the sheet instead
    // of pushing the scene tabs above the top edge (observed on short
    // viewports: a bottom-anchored sheet clips its TOP, making the tabs
    // unreachable). A ScrollView with ONLY maxHeight (no flex/height) keeps
    // the intrinsic-height measuring the dynamic sizing needs: height =
    // min(content, cap) — no scrolling below the cap, scrolling above it.
    const windowHeight = useWindowDimensions().height;

    useImperativeHandle(ref, () => ({
      present: () => sheetRef.current?.present(),
      close: () => sheetRef.current?.close(),
      dismiss: () => sheetRef.current?.dismiss(),
      expand: () => sheetRef.current?.expand(),
      collapse: () => sheetRef.current?.collapse(),
      snapToIndex: (i: number) => sheetRef.current?.snapToIndex(i),
      snapToPosition: (p: string | number) => sheetRef.current?.snapToPosition(p),
      forceClose: () => sheetRef.current?.forceClose(),
    }));

    // Chat-started gates (LOCKING ROUND 2026-09-23 — the old blanket gate
    // was the user's bug report: "you have to lock specific configs that are
    // not reconfigureable when a chat started"):
    //   - `lockedChange` — mid-chat-reconfigureable=FALSE configs (they ride
    //     the conversation's request contract): chat thinking capability,
    //     agent scene + cascades. No-ops the patch once a chat exists.
    //   - `change` — ALWAYS-live configs: Web Search (re-consulted per turn)
    //     and Render Reasoning Contents (pure render-side).
    const lockedChange = (patch: Partial<ChatConfig>) => {
      if (!locked) onChange(patch);
    };
    const change = (patch: Partial<ChatConfig>) => {
      onChange(patch);
    };

    const effortLabel =
      EFFORTS.find((e) => e.id === config.reasoningEffort)?.label ?? 'Medium';
    const writingModeLabel =
      WRITING_MODES.find((m) => m.id === config.writingMode)?.label ?? 'Research';
    const dsModeLabel =
      DS_MODES.find((m) => m.id === config.dsMode)?.label ?? 'Data Insight';
    const sceneLabel =
      SCENES.find((s) => s.id === config.agentScene)?.label ?? 'General Agent';
    const formatLabel =
      FORMATS.find((f) => f.id === config.outputFormat)?.label ?? 'PDF';

    // iOS-green prototype switches, expressed through the library's
    // animation API ([unselected, selected] track colors) — token-pure.
    const switchAnimation = {
      backgroundColor: { value: [c.default, c.success] as [string, string] },
    };

    // Primary Output card — STACKED like the other segmented groups
    // (user: "the primary output button is flawed — i don't see the 'Docx'
    // or 'Pdf' text"): its own rounded InsetCard (parity round) with header
    // readout + full-width heroui Tabs, never a squeezed mini toggle.
    const renderPrimaryOutputCard = () => (
      <InsetCard c={c} style={locked ? { opacity: 0.45 } : undefined}>
        <InsetHeader label="Primary Output" value={formatLabel} c={c} />
        <OptionTabs
          options={FORMATS}
          value={config.outputFormat}
          onChange={(f) => lockedChange({ outputFormat: f as ChatConfig['outputFormat'] })}
          c={c}
        />
      </InsetCard>
    );

    return (
      <BottomSheetModal
        ref={sheetRef}
        enablePanDownToClose={true}
        backgroundStyle={{ backgroundColor: c.overlay }}
      >
        {/* AUTO-FIT sheet: no snapPoints → enableDynamicSizing (default true).
            iOS measures the content via a GeometryReader preference and drives
            a .height() detent, so the sheet grows when Writing/Insight cascade
            cards mount and shrinks back to the compact General/Full-Stack
            presentation when they unmount (user directive). Content is
            intrinsic-height — NO flex:1 / ScrollView in here (flex collapses
            to 0 inside the content-sized native host). */}
        <BottomSheetView>
          {/* NO custom grabber pill here — the native sheet already renders
              its own handle; the added pill read as a duplicate handle bar
              (user directive). NO CloseButton — pan-down closes. */}

          {/* Header — title + subtitle only. */}
          <View
            style={{
              paddingHorizontal: 16,
              paddingTop: 2,
              paddingBottom: 10,
            }}
          >
            <Text style={{ fontSize: 20, fontWeight: '600', color: c.foreground }}>
              {isAgentMode ? 'Agent Mode Settings' : 'Chat Settings'}
            </Text>
            <Text style={{ fontSize: 13, color: c.muted, marginTop: 2 }}>
              {isAgentMode
                ? 'General Agent by default — tap a scene to focus it'
                : 'Reasoning and web search capabilities'}
            </Text>
          </View>

          {/* Auto-fit content: ScrollView with maxHeight only — intrinsic
              height below the cap (the sheet hugs the content), internal
              scroll above it (tabs stay reachable on short viewports). */}
          <ScrollView
            style={{ maxHeight: Math.round(windowHeight * 0.85) }}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 2,
              paddingBottom: 24,
            }}
            showsVerticalScrollIndicator={false}
          >
            {/* NO mode status card — mode is owned by the composer's chat⇄
                agent toggle (user directive); the sheet only mirrors it. */}

            {!isAgentMode ? (
              <>
                {/* ── Card 1: Deep Thinking + inline Reasoning Effort [R2 §2] ──
                    LOCKED mid-chat (LOCKING ROUND): the thinking capability
                    rides the conversation's request contract — dimmed row,
                    disabled switch, no-op tabs once a chat exists. */}
                <Surface
                  style={{
                    overflow: 'hidden',
                    marginBottom: 12,
                    ...(locked ? { opacity: 0.45 } : null),
                  }}
                >
                  <ToggleRow
                    label="Deep Thinking"
                    description={
                      locked
                        ? 'Thinking capability is fixed for this conversation'
                        : 'Display step-by-step reasoning process before synthesizing answers'
                    }
                    c={c}
                    control={
                      <Switch
                        isSelected={config.thinkingEnabled}
                        isDisabled={locked}
                        onSelectedChange={(v) => lockedChange({ thinkingEnabled: v })}
                        animation={switchAnimation}
                      />
                    }
                  />
                  {config.thinkingEnabled && (
                    <>
                      <Separator
                        orientation="horizontal"
                        style={{ backgroundColor: c.border }}
                      />
                      <View
                        style={{
                          backgroundColor: c.background,
                          padding: 12,
                          gap: 10,
                        }}
                      >
                        <InsetHeader label="Reasoning Effort" value={effortLabel} c={c} />
                        <OptionTabs
                          options={EFFORTS}
                          value={config.reasoningEffort}
                          onChange={(level) =>
                            lockedChange({ reasoningEffort: level as ReasoningEffort })
                          }
                          c={c}
                        />
                      </View>
                    </>
                  )}
                </Surface>

                {/* ── Card 2: Web Search — ALWAYS LIVE (LOCKING ROUND: web
                    search is re-consulted every turn, so it reconfigures even
                    mid-chat; the user's directive). */}
                <Surface style={{ overflow: 'hidden', marginBottom: 12 }}>
                  <ToggleRow
                    label="Web Search"
                    description="Allow searching live internet sources for grounded answers"
                    c={c}
                    control={
                      <Switch
                        isSelected={config.webSearch}
                        onSelectedChange={(v) => change({ webSearch: v })}
                        animation={switchAnimation}
                      />
                    }
                  />
                </Surface>
              </>
            ) : (
              <>
                {/* ── Agent scene segmented control [R5 §7.1] — heroui Tabs
                    (user: "the agent scene should be tabs not custom diy
                    toggle"); NO 'General' tab — nothing focused = General
                    Agent, tapping the focused tab again unfocuses (web
                    parity); the full scene name rides the header readout.
                    LOCKED mid-chat (LOCKING ROUND): the scene rides the
                    chat's agent flags — dimmed once a chat exists. */}
                <InsetCard c={c} style={locked ? { opacity: 0.45 } : undefined}>
                  <InsetHeader label="Agent Scene" value={sceneLabel} c={c} />
                  <OptionTabs
                    options={SCENES.map((s) => ({ id: s.id, label: s.tab }))}
                    value={config.agentScene}
                    onChange={(scene) =>
                      lockedChange({
                        agentScene:
                          scene === config.agentScene ? 'general_agent' : (scene as AgentScene),
                      })
                    }
                    c={c}
                    scrollable
                  />
                </InsetCard>

                {/* ── Writing cascade [R5 §7.3 options.{modes,styles,formats}]
                    — three rounded InsetCards (parity round): Writing Mode,
                    Tone & Style list, Primary Output. LOCKED mid-chat
                    (LOCKING ROUND — cascade options ride the scene). */}
                {config.agentScene === 'write' && (
                  <>
                    <InsetCard c={c} style={locked ? { opacity: 0.45 } : undefined}>
                      <InsetHeader label="Writing Mode" value={writingModeLabel} c={c} />
                      <OptionTabs
                        options={WRITING_MODES}
                        value={config.writingMode}
                        onChange={(m) => lockedChange({ writingMode: m })}
                        c={c}
                      />
                    </InsetCard>
                    <InsetCard c={c} style={[{ padding: 0, gap: 0 }, locked ? { opacity: 0.45 } : undefined]}>
                      <View
                        style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 2 }}
                      >
                        <SectionLabel color={c.muted}>Tone &amp; Style</SectionLabel>
                      </View>
                      <ListGroup variant="transparent">
                        {WRITING_STYLES.map((style) => {
                          const selected = config.writingStyle === style.id;
                          return (
                            <ListGroup.Item
                              key={style.id}
                              onPress={() => lockedChange({ writingStyle: style.id })}
                              style={{ paddingHorizontal: 12, paddingVertical: 10 }}
                            >
                              <ListGroup.ItemContent>
                                <ListGroup.ItemTitle
                                  style={{
                                    fontSize: 14,
                                    fontWeight: selected ? '500' : '400',
                                    color: selected ? c.foreground : c.muted,
                                  }}
                                >
                                  {style.label}
                                </ListGroup.ItemTitle>
                              </ListGroup.ItemContent>
                              <ListGroup.ItemSuffix>
                                {selected && (
                                  <Icon name="check" size={19} color={c.chatAccent} />
                                )}
                              </ListGroup.ItemSuffix>
                            </ListGroup.Item>
                          );
                        })}
                      </ListGroup>
                    </InsetCard>
                    {renderPrimaryOutputCard()}
                  </>
                )}

                {/* ── Data Insight cascade [user observation + R6 file flow]
                    — rounded InsetCards (parity round): mode + attach hint,
                    then Primary Output. LOCKED mid-chat (LOCKING ROUND). */}
                {config.agentScene === 'analysis' && (
                  <>
                    <InsetCard c={c} style={locked ? { opacity: 0.45 } : undefined}>
                      <InsetHeader label="Data Insight Mode" value={dsModeLabel} c={c} />
                      <OptionTabs
                        options={DS_MODES}
                        value={config.dsMode}
                        onChange={(m) => lockedChange({ dsMode: m })}
                        c={c}
                      />
                      <Text style={{ fontSize: 12, color: c.muted }}>
                        Attach a data file with the + button to analyze.
                      </Text>
                    </InsetCard>
                    {renderPrimaryOutputCard()}
                  </>
                )}

                {/* ── Static scene hint cards ── */}
                {config.agentScene === 'web_dev' && (
                  <Surface style={{ marginBottom: 12 }}>
                    <View style={{ padding: 12, gap: 4 }}>
                      <Text style={{ fontSize: 14, fontWeight: '500', color: c.foreground }}>
                        Full-Stack
                      </Text>
                      <Text style={{ fontSize: 12, color: c.muted }}>
                        Runs in a server-side workspace with a live preview (R8).
                        Container quota applies.
                      </Text>
                    </View>
                  </Surface>
                )}
                {config.agentScene === 'ppt_composer' && (
                  <Surface style={{ marginBottom: 12 }}>
                    <View style={{ padding: 12, gap: 4 }}>
                      <Text style={{ fontSize: 14, fontWeight: '500', color: c.foreground }}>
                        AI Slides
                      </Text>
                      <Text style={{ fontSize: 12, color: c.muted }}>
                        Generates presentations via the server-side ppt-maker (R9).
                      </Text>
                    </View>
                  </Surface>
                )}

                {/* Prototype's cascade footnote (Writing scene only). */}
                {config.agentScene === 'write' && (
                  <Text
                    style={{
                      fontSize: 11,
                      color: c.muted,
                      paddingHorizontal: 4,
                      marginBottom: 8,
                    }}
                  >
                    Output format and style settings cascade to generated artifacts and
                    live preview canvas.
                  </Text>
                )}
              </>
            )}

            {/* ── UNIVERSAL card (both modes, every model — LOCKING ROUND
                2026-09-23, user spec): "Render Reasoning Contents". Off =
                reasoning content is stripped from the DATA the renderer
                receives (thinking panels, subagent-chain reasoning steps,
                legacy <details type="reasoning"> tokens —
                lib/blocks.ts stripReasoningFromMessage). Pure render-side:
                the request contract (enable_thinking / reasoning_effort /
                agent flags) is untouched, and the toggle reconfigures at
                ANY time — even mid-chat, even mid-stream. */}

            <Surface
              style={{
                overflow: 'hidden',
                marginTop: 4,
                marginBottom: 12,
                borderWidth: HAIRLINE,
                borderColor: c.border,
              }}
            >
              <ToggleRow
                label="Render Reasoning Contents"
                description={
                  config.renderReasoning
                    ? 'Thinking text renders in collapsible panels and chains'
                    : 'Reasoning stays out of the renderer — lighter rendering for heavy thinking'
                }
                c={c}
                control={
                  <Switch
                    isSelected={config.renderReasoning}
                    onSelectedChange={(v) => change({ renderReasoning: v })}
                    animation={switchAnimation}
                  />
                }
              />
            </Surface>
          </ScrollView>
        </BottomSheetView>
      </BottomSheetModal>
    );
  },
);

ConfigSheet.displayName = 'ConfigSheet';
