/**
 * ConfigSheet — the sliders button's bottom sheet: everything configurable
 * per mode.
 *
 * REDESIGN (user directive: Stitch prototype
 * `stitch_chat_config_bottom_sheet_redesign.zip`, "apple_minimalist" variants):
 * iOS inset-grouped settings anatomy on the SAME @expo/ui sheet shell.
 *   - Header: 20/600 title + 13 muted subtitle + heroui CloseButton.
 *   - Grabber pill (36×4) at the sheet's top edge.
 *   - Display-only mode status card (icon tile + "… mode active" + status
 *     dot / READY badge). The prototype's Chat↔Agent segmented control is
 *     deliberately NOT reproduced: mode switching is owned by the composer
 *     toggle (user directive) — the sheet only mirrors `isAgentMode`.
 *   - CHAT: one grouped card for Deep Thinking + inline Reasoning-Effort
 *     segmented control (heroui Tabs), then a Web Search card.
 *   - AGENT: horizontal scene chips (dot + label + check), then per-scene
 *     cascade cards — Writing: mode segmented control + Tone & Style
 *     check list (heroui ListGroup) + Primary Output mini segmented control;
 *     Data Insight: mode segmented control + attach hint + Primary Output;
 *     Full-Stack / AI Slides: static hint cards.
 *   - "Done" button closes the sheet (config still applies live via onChange).
 *
 * Prototype → token color mapping (zero hardcoded hex/rgba):
 *   sheet #161618            → theme().overlay            (unchanged)
 *   cards #1C1C1E            → heroui Surface (theme-native surface)
 *   hairlines white/[0.06]   → c.border @ StyleSheet.hairlineWidth
 *   muted text #8E8E93       → c.muted
 *   titles white             → c.foreground
 *   iOS blue tiles/checks    → alpha.chatAccent[15] / c.chatAccent
 *   iOS green switches/dots  → c.success + c.successSoft
 *   active segment #3A3A3C   → c.segment (heroui's segmented-control token)
 *   black/20+black/60 wells  → c.background (deepest depth token)
 *   grabber #636366/60       → c.separator
 *   white Done + black label → c.foreground bg + c.background label
 *     (token inversion — correct contrast in BOTH schemes)
 * Prototype details deliberately NOT adopted:
 *   - Scene dot colors (#BF5AF2 …): the ratified `agentScenes` token map
 *     stays the source of truth for scene identities.
 *   - Plus Jakarta Sans / JetBrains Mono: the app loads no web fonts
 *     (global.css) — system font stack per repo convention.
 *   - "Response Conciseness" row: prototype-only flourish with no backing
 *     ChatConfig field — skipped rather than inventing a dead control.
 *
 * SUBSTANCE (z.ai contracts, unchanged):
 *   CHAT MODE  [R2 §2]:  thinking toggle, reasoning level (low/medium/high/max,
 *                        only meaningful when thinking on), web search toggle.
 *   AGENT MODE [R5 §7]:  scene picker (General Agent / Full-Stack / Writing /
 *                        Data Insight / AI Slides) + cascading per-scene
 *                        options (Writing: mode/style/format; Data Insight:
 *                        quick-chat vs insight, format).
 *
 * Per Rule 4.5: @expo/ui community BottomSheet, NEVER HeroUI.
 * Per Rule 4: heroui-native controls (Tabs / Switch / Chip / ListGroup /
 * Surface / Separator / Button / CloseButton) — nothing hand-rolled.
 */
import {
    agentScenes,
    alpha,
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
    Button,
    Chip,
    CloseButton,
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
    View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

export type AgentScene = 'general_agent' | 'web_dev' | 'write' | 'analysis' | 'ppt_composer';
export type ReasoningEffort = 'low' | 'medium' | 'high' | 'max';

export interface ChatConfig {
  // chat mode [R2]
  thinkingEnabled: boolean;
  reasoningEffort: ReasoningEffort;
  webSearch: boolean;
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
}

const SCENES: { id: AgentScene; label: string; color: string }[] = [
  { id: 'general_agent', label: 'General Agent', color: agentScenes.general_agent },
  { id: 'web_dev', label: 'Full-Stack', color: agentScenes.web_dev },
  { id: 'write', label: 'Writing', color: agentScenes.write },
  { id: 'analysis', label: 'Data Insight', color: agentScenes.analysis },
  { id: 'ppt_composer', label: 'AI Slides', color: agentScenes.ppt_composer },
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

// 32×32 rounded-xl icon tile from the prototype's inset-grouped rows.
function ModeTile({
  icon,
  tileBg,
  iconColor,
}: {
  icon: string;
  tileBg: string;
  iconColor: string;
}) {
  return (
    <View
      style={{
        width: 32,
        height: 32,
        borderRadius: 12, // rounded-xl
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: tileBg,
      }}
    >
      <Icon name={icon} size={18} color={iconColor} />
    </View>
  );
}

// Uppercase micro section label ("AGENT SCENE", "TONE & STYLE", …).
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
function OptionTabs({
  options,
  value,
  onChange,
  c,
  compact = false,
}: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
  c: ColorPalette;
  compact?: boolean;
}) {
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
        }}
      >
        <Tabs.Indicator
          style={{
            backgroundColor: c.segment,
            borderRadius: compact ? 6 : 8,
          }}
        />
        {options.map((option) => (
          <Tabs.Trigger
            key={option.id}
            value={option.id}
            style={{ flex: 1, paddingVertical: compact ? 4 : 6, borderRadius: compact ? 6 : 8 }}
          >
            {({ isSelected }: { isSelected: boolean }) => (
              <Tabs.Label
                style={{
                  fontSize: 12,
                  fontWeight: '500',
                  color: isSelected ? c.foreground : c.muted,
                }}
              >
                {option.label}
              </Tabs.Label>
            )}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
    </Tabs>
  );
}

// Inset-grouped toggle row: icon tile + title/description left, control
// right (prototype's Deep Thinking / Web Search rows).
function ToggleRow({
  icon,
  tileBg,
  iconColor,
  label,
  description,
  control,
  c,
}: {
  icon: string;
  tileBg: string;
  iconColor: string;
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
        padding: 14,
      }}
    >
      <ModeTile icon={icon} tileBg={tileBg} iconColor={iconColor} />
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
  ({ isAgentMode, config, onChange }, ref) => {
    const sheetRef = useRef<BottomSheetMethods>(null);
    const scheme = resolveScheme(useColorScheme());
    const c = theme(scheme);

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

    const effortLabel =
      EFFORTS.find((e) => e.id === config.reasoningEffort)?.label ?? 'Medium';
    const writingModeLabel =
      WRITING_MODES.find((m) => m.id === config.writingMode)?.label ?? 'Research';
    const dsModeLabel =
      DS_MODES.find((m) => m.id === config.dsMode)?.label ?? 'Data Insight';

    // iOS-green prototype switches, expressed through the library's
    // animation API ([unselected, selected] track colors) — token-pure.
    const switchAnimation = {
      backgroundColor: { value: [c.default, c.success] as [string, string] },
    };

    const renderDoneButton = () => (
      // Prototype's inverted "Done" pill: foreground bg + background label
      // stays contrast-correct in both schemes (token inversion).
      <Button
        variant="secondary"
        size="lg"
        style={{ backgroundColor: c.foreground, marginTop: 20 }}
        onPress={() => sheetRef.current?.dismiss()}
      >
        <Button.Label style={{ color: c.background, fontSize: 15, fontWeight: '600' }}>
          Done
        </Button.Label>
      </Button>
    );

    const renderPrimaryOutputRow = () => (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: 14,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 14, fontWeight: '500', color: c.foreground }}>
            Primary Output
          </Text>
          <Text style={{ fontSize: 12, color: c.muted, marginTop: 2 }}>
            Default format for compiled artifacts
          </Text>
        </View>
        <OptionTabs
          options={FORMATS}
          value={config.outputFormat}
          onChange={(f) => onChange({ outputFormat: f as ChatConfig['outputFormat'] })}
          c={c}
          compact
        />
      </View>
    );

    return (
      <BottomSheetModal
        ref={sheetRef}
        snapPoints={['45%', '85%']}
        enableDynamicSizing={false}
        enableOverDrag={false}
        enablePanDownToClose={true}
        backgroundStyle={{ backgroundColor: c.overlay }}
      >
        <BottomSheetView style={{ flex: 1 }}>
          {/* Grabber pill — prototype's iOS drag affordance. The native
              sheet gesture still owns dragging; this is display-only. */}
          <View
            style={{
              alignItems: 'center',
              paddingTop: 8,
              paddingBottom: 6,
            }}
          >
            <View
              style={{
                width: 36,
                height: 4,
                borderRadius: 2,
                backgroundColor: c.separator,
              }}
            />
          </View>

          {/* Header — title + subtitle left, heroui CloseButton right. */}
          <View
            style={{
              paddingHorizontal: 20,
              paddingTop: 4,
              paddingBottom: 12,
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 12,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 20, fontWeight: '600', color: c.foreground }}>
                {isAgentMode ? 'Agent Mode Settings' : 'Chat Settings'}
              </Text>
              <Text style={{ fontSize: 13, color: c.muted, marginTop: 2 }}>
                {isAgentMode
                  ? 'Pick a scene — options cascade like the web platform'
                  : 'Reasoning and web search capabilities'}
              </Text>
            </View>
            <CloseButton
              onPress={() => sheetRef.current?.dismiss()}
              iconProps={{ size: 16, color: c.muted }}
              style={{ backgroundColor: c.default, marginTop: 2 }}
            />
          </View>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingTop: 4,
              paddingBottom: 32,
            }}
            showsVerticalScrollIndicator={false}
          >
            {/* Mode status card — display-only mirror of the composer's
                chat↔agent toggle (user directive: no in-sheet switcher). */}
            <Surface
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingHorizontal: 14,
                paddingVertical: 12,
                marginBottom: 16,
              }}
            >
              <ModeTile
                icon={isAgentMode ? 'robot-outline' : 'chat-processing-outline'}
                tileBg={isAgentMode ? alpha.chatAccent[15] : c.default}
                iconColor={isAgentMode ? c.chatAccent : c.foreground}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: c.foreground }}>
                  {isAgentMode ? 'Agent Mode Active' : 'Chat Mode Active'}
                </Text>
                <Text style={{ fontSize: 12, color: c.muted, marginTop: 1 }}>
                  {isAgentMode
                    ? 'Switch via mode toggle in composer'
                    : 'Switched from composer toggle'}
                </Text>
              </View>
              {isAgentMode ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: c.chatAccent,
                    }}
                  />
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: '600',
                      color: c.chatAccent,
                      letterSpacing: 0.8,
                    }}
                  >
                    READY
                  </Text>
                </View>
              ) : (
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: c.success,
                  }}
                />
              )}
            </Surface>

            {!isAgentMode ? (
              <>
                {/* ── Card 1: Deep Thinking + inline Reasoning Effort [R2 §2] ── */}
                <Surface style={{ overflow: 'hidden', marginBottom: 16 }}>
                  <ToggleRow
                    icon="lightbulb-on-outline"
                    tileBg={alpha.chatAccent[15]}
                    iconColor={c.chatAccent}
                    label="Deep Thinking"
                    description="Display step-by-step reasoning process before synthesizing answers"
                    c={c}
                    control={
                      <Switch
                        isSelected={config.thinkingEnabled}
                        onSelectedChange={(v) => onChange({ thinkingEnabled: v })}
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
                          padding: 14,
                          gap: 10,
                        }}
                      >
                        <InsetHeader label="Reasoning Effort" value={effortLabel} c={c} />
                        <OptionTabs
                          options={EFFORTS}
                          value={config.reasoningEffort}
                          onChange={(level) =>
                            onChange({ reasoningEffort: level as ReasoningEffort })
                          }
                          c={c}
                        />
                      </View>
                    </>
                  )}
                </Surface>

                {/* ── Card 2: Web Search ── */}
                <Surface style={{ overflow: 'hidden', marginBottom: 16 }}>
                  <ToggleRow
                    icon="web"
                    tileBg={c.successSoft}
                    iconColor={c.success}
                    label="Web Search"
                    description="Allow searching live internet sources for grounded answers"
                    c={c}
                    control={
                      <Switch
                        isSelected={config.webSearch}
                        onSelectedChange={(v) => onChange({ webSearch: v })}
                        animation={switchAnimation}
                      />
                    }
                  />
                </Surface>

                {renderDoneButton()}
              </>
            ) : (
              <>
                {/* ── Agent scene header + horizontal chip rail [R5 §7.1] ── */}
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingHorizontal: 4,
                    marginBottom: 10,
                  }}
                >
                  <SectionLabel color={c.muted}>Agent Scene</SectionLabel>
                  <Text style={{ fontSize: 12, color: c.muted }}>
                    5 active capabilities
                  </Text>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8, paddingRight: 20, marginBottom: 16 }}
                >
                  {SCENES.map((scene) => {
                    const selected = config.agentScene === scene.id;
                    return (
                      <Chip
                        key={scene.id}
                        size="sm"
                        variant={selected ? 'secondary' : 'tertiary'}
                        color={selected ? 'accent' : 'default'}
                        onPress={() => onChange({ agentScene: scene.id })}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <View
                            style={{
                              width: 7,
                              height: 7,
                              borderRadius: 4,
                              backgroundColor: scene.color,
                            }}
                          />
                          <Text
                            style={{
                              fontSize: 12,
                              fontWeight: selected ? '600' : '500',
                              color: selected ? c.foreground : c.muted,
                            }}
                          >
                            {scene.label}
                          </Text>
                          {selected && (
                            <Icon name="check" size={14} color={c.chatAccent} />
                          )}
                        </View>
                      </Chip>
                    );
                  })}
                </ScrollView>

                {/* ── Writing cascade [R5 §7.3 options.{modes,styles,formats}] ── */}
                {config.agentScene === 'write' && (
                  <Surface style={{ overflow: 'hidden', marginBottom: 12 }}>
                    <View style={{ backgroundColor: c.background, padding: 14, gap: 10 }}>
                      <InsetHeader label="Writing Mode" value={writingModeLabel} c={c} />
                      <OptionTabs
                        options={WRITING_MODES}
                        value={config.writingMode}
                        onChange={(m) => onChange({ writingMode: m })}
                        c={c}
                      />
                    </View>
                    <Separator
                      orientation="horizontal"
                      style={{ backgroundColor: c.border }}
                    />
                    <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 4 }}>
                      <SectionLabel color={c.muted}>Tone &amp; Style</SectionLabel>
                    </View>
                    <ListGroup variant="transparent">
                      {WRITING_STYLES.map((style) => {
                        const selected = config.writingStyle === style.id;
                        return (
                          <ListGroup.Item
                            key={style.id}
                            onPress={() => onChange({ writingStyle: style.id })}
                            style={{ paddingHorizontal: 14, paddingVertical: 12 }}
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
                    <Separator
                      orientation="horizontal"
                      style={{ backgroundColor: c.border }}
                    />
                    {renderPrimaryOutputRow()}
                  </Surface>
                )}

                {/* ── Data Insight cascade [user observation + R6 file flow] ── */}
                {config.agentScene === 'analysis' && (
                  <Surface style={{ overflow: 'hidden', marginBottom: 12 }}>
                    <View style={{ backgroundColor: c.background, padding: 14, gap: 10 }}>
                      <InsetHeader label="Data Insight Mode" value={dsModeLabel} c={c} />
                      <OptionTabs
                        options={DS_MODES}
                        value={config.dsMode}
                        onChange={(m) => onChange({ dsMode: m })}
                        c={c}
                      />
                    </View>
                    <View style={{ paddingHorizontal: 14, paddingVertical: 12 }}>
                      <Text style={{ fontSize: 12, color: c.muted }}>
                        Attach a data file with the + button to analyze.
                      </Text>
                    </View>
                    <Separator
                      orientation="horizontal"
                      style={{ backgroundColor: c.border }}
                    />
                    {renderPrimaryOutputRow()}
                  </Surface>
                )}

                {/* ── Static scene hint cards ── */}
                {config.agentScene === 'web_dev' && (
                  <Surface style={{ marginBottom: 12 }}>
                    <View style={{ padding: 14, gap: 4 }}>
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
                    <View style={{ padding: 14, gap: 4 }}>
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

                {renderDoneButton()}
              </>
            )}
          </ScrollView>
        </BottomSheetView>
      </BottomSheetModal>
    );
  },
);

ConfigSheet.displayName = 'ConfigSheet';
