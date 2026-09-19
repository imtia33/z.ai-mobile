/**
 * ConfigSheet — the sliders button's bottom sheet: everything configurable
 * per mode.
 *
 * FORM (user directive: Amplify's exact identity):
 *   - Mode banner uses the ChatModeToggle pill anatomy verbatim (32×32
 *     rounded-lg icon squares; active = bg accent-500/15 + text accent-500
 *     + border accent-500/40 with the chat accent (c.chatAccent); inactive =
 *     depth-3 bg + textSecondary + transparent border). Display-only: the
 *     chat↔agent toggle itself is owned by index.tsx (composer button).
 *   - Control rows use Amplify's settings-row anatomy (FeaturesTab):
 *     rounded-lg card, icon + label left, control (Switch) right,
 *     description below, tooltip-style hints last.
 *
 * SUBSTANCE (z.ai contracts, unchanged):
 *   CHAT MODE  [R2 §2]:  thinking toggle, reasoning level (low/medium/high/max,
 *                        only meaningful when thinking on), web search toggle.
 *   AGENT MODE [R5 §7]:  scene picker (General Agent / Full-Stack / Writing /
 *                        Data Insight / AI Slides) + cascading per-scene
 *                        options (Writing: mode/style/format; Data Insight:
 *                        quick-chat vs insight, format) — mirrors
 *                        `GET /api/v1/scene-cfg` options.{modes,styles,formats}.
 *
 * Per Rule 4.5: @expo/ui community BottomSheet, NEVER HeroUI.
 * DESIGN (heroui-native example ideology, rebuilt on @expo/ui): follows the
 * example's "scrollable with snap points" sheet — two detents (45% / 85%)
 * instead of one fixed 70% wall, a header row with Title + close button, a
 * hairline separator, then the scrollable body. Over-drag is disabled so the
 * top detent behaves like the example's capped scroll sheet.
 */
import React, { useRef, forwardRef, useImperativeHandle } from 'react';
import { View, Text, ScrollView, Pressable, useColorScheme } from 'react-native';
import {
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import { Chip, Switch } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  theme,
  resolveScheme,
  alpha,
  agentScenes,
  type ColorPalette,
  type SchemeName,
} from '@/constants/tokens';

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

const SCENES: Array<{ id: AgentScene; label: string; color: string }> = [
  { id: 'general_agent', label: 'General Agent', color: agentScenes.general_agent },
  { id: 'web_dev', label: 'Full-Stack', color: agentScenes.web_dev },
  { id: 'write', label: 'Writing', color: agentScenes.write },
  { id: 'analysis', label: 'Data Insight', color: agentScenes.analysis },
  { id: 'ppt_composer', label: 'AI Slides', color: agentScenes.ppt_composer },
];

const WRITING_MODES = [
  { id: 'research', label: 'Research-based' },
  { id: 'fast', label: 'Fast' },
  { id: 'section', label: 'Section by section' },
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

// Amplify ChatModeToggle pill anatomy (32×32, rounded-lg, 16px icon):
// active = bg-accent-500/15 text-accent-500 border-accent-500/40
// inactive = bg-background-depth-3 text-textSecondary border-transparent
function ModePill({ active, icon, scheme }: { active: boolean; icon: string; scheme: SchemeName }) {
  const c = theme(scheme);
  return (
    <View
      style={{
        width: 32,
        height: 32,
        borderRadius: 8, // rounded-lg
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? alpha.chatAccent[15] : c.default,
        borderColor: active ? alpha.chatAccent[40] : 'transparent',
      }}
    >
      <Icon name={icon} size={16} color={active ? c.chatAccent : c.muted} />
    </View>
  );
}

// Module-level render helpers — react-hooks/static-components: components
// created during render reset their state every render.

function SectionTitle({ children, color }: { children: string; color: string }) {
  return (
    <Text
      style={{
        fontSize: 12,
        fontWeight: '700',
        color,
        letterSpacing: 0.8,
        marginBottom: 10,
      }}
    >
      {children}
    </Text>
  );
}

// Amplify settings-row anatomy (FeaturesTab): rounded-lg card, header row
// (icon + label left, control right), description under the header row.
function SettingRow({
  icon,
  iconColor,
  label,
  description,
  control,
  c,
}: {
  icon: string;
  iconColor: string;
  label: string;
  description: string;
  control: React.ReactNode;
  c: ColorPalette;
}) {
  return (
    <View
      style={{
        backgroundColor: c.surface,
        borderRadius: 8, // rounded-lg
        borderWidth: 1,
        borderColor: c.border,
        padding: 12,
        marginBottom: 12,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          <Icon name={icon} size={18} color={iconColor} />
          <Text style={{ fontSize: 15, fontWeight: '600', color: c.foreground }}>{label}</Text>
        </View>
        {control}
      </View>
      {description.length > 0 && (
        <Text style={{ fontSize: 12, color: c.muted, marginTop: 4 }}>{description}</Text>
      )}
    </View>
  );
}

export const ConfigSheet = forwardRef<ConfigSheetRef, Props>(
  ({ isAgentMode, config, onChange }, ref) => {
    const sheetRef = useRef<BottomSheetMethods>(null);
    const scheme = resolveScheme(useColorScheme());
    const c = theme(scheme);

    const textColor = c.foreground;
    const mutedColor = c.muted;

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

    // Selected/unselected chip pair — Amplify accent for the selected state
    const chipProps = (selected: boolean) => ({
      size: 'sm' as const,
      variant: selected ? ('secondary' as const) : ('tertiary' as const),
      color: selected ? ('accent' as const) : ('default' as const),
    });

    return (
      <BottomSheetModal
        ref={sheetRef}
        snapPoints={['45%', '85%']}
        enableDynamicSizing={false}
        enableOverDrag={false}
        enablePanDownToClose={true}
        backgroundStyle={{ backgroundColor: c.background }}
      >
        <BottomSheetView style={{ flex: 1 }}>
          {/* Header — HeroUI scrollable-sheet anatomy: Title + Close on one
              row, hairline separator, scrollable body below. */}
          <View
            style={{
              paddingHorizontal: 16,
              paddingTop: 4,
              paddingBottom: 12,
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 12,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: textColor }}>
                {isAgentMode ? 'Agent Mode Settings' : 'Chat Mode Settings'}
              </Text>
              <Text style={{ fontSize: 12, color: mutedColor, marginTop: 2 }}>
                {isAgentMode
                  ? 'Pick a scene — options cascade like the web platform (R5 §7)'
                  : 'Reasoning, thinking and web search (R2 contract)'}
              </Text>
            </View>
            <Pressable
              onPress={() => sheetRef.current?.close()}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel="Close settings"
              style={({ pressed }) => ({
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: c.default,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Icon name="close" size={17} color={mutedColor} />
            </Pressable>
          </View>
          <View
            style={{
              height: 1,
              backgroundColor: c.elements.dividerColor,
            }}
          />

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 14, paddingBottom: 40 }}
            showsVerticalScrollIndicator={false}
          >
            {/* Mode banner — ChatModeToggle anatomy. Display-only: the
                chat↔agent switch itself is the composer toggle (index.tsx). */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <ModePill active={!isAgentMode} icon="chat-processing-outline" scheme={scheme} />
              <ModePill active={isAgentMode} icon="robot-outline" scheme={scheme} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: textColor }}>
                  {isAgentMode ? 'Agent mode active' : 'Chat mode active'}
                </Text>
                <Text style={{ fontSize: 11, color: mutedColor, marginTop: 1 }}>
                  Switch with the mode toggle in the composer
                </Text>
              </View>
            </View>

            {!isAgentMode ? (
              <>
                {/* ── Chat mode: thinking + reasoning [R2 §2] ── */}
                <SettingRow
                  icon="lightbulb-on-outline"
                  iconColor={c.chatAccent}
                  label="Thinking"
                  description="Show the model's reasoning"
                  c={c}
                  control={
                    <Switch
                      isSelected={config.thinkingEnabled}
                      onSelectedChange={(v) => onChange({ thinkingEnabled: v })}
                    />
                  }
                />

                {config.thinkingEnabled && (
                  <View style={{ marginBottom: 12 }}>
                    <SectionTitle color={c.muted}>REASONING LEVEL</SectionTitle>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {(['low', 'medium', 'high', 'max'] as ReasoningEffort[]).map((level) => (
                        <Chip
                          key={level}
                          {...chipProps(config.reasoningEffort === level)}
                          onPress={() => onChange({ reasoningEffort: level })}
                        >
                          {level.toUpperCase()}
                        </Chip>
                      ))}
                    </View>
                  </View>
                )}

                <SettingRow
                  icon="web"
                  iconColor={c.success}
                  label="Web Search"
                  description="Let the model search the web"
                  c={c}
                  control={
                    <Switch
                      isSelected={config.webSearch}
                      onSelectedChange={(v) => onChange({ webSearch: v })}
                    />
                  }
                />
              </>
            ) : (
              <>
                {/* ── Agent mode: scene picker [R5 §7.1/7.2] ── */}
                <SectionTitle color={c.muted}>SCENE</SectionTitle>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
                  {SCENES.map((scene) => (
                    <Chip
                      key={scene.id}
                      {...chipProps(config.agentScene === scene.id)}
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
                        <Text style={{ fontSize: 12, fontWeight: '600', color: textColor }}>
                          {scene.label}
                        </Text>
                      </View>
                    </Chip>
                  ))}
                </View>

                {/* ── Writing cascade [R5 §7.3 options.{modes,styles,formats}] ── */}
                {config.agentScene === 'write' && (
                  <>
                    <SectionTitle color={c.muted}>WRITING MODE</SectionTitle>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                      {WRITING_MODES.map((m) => (
                        <Chip
                          key={m.id}
                          {...chipProps(config.writingMode === m.id)}
                          onPress={() => onChange({ writingMode: m.id })}
                        >
                          {m.label}
                        </Chip>
                      ))}
                    </View>

                    <SectionTitle color={c.muted}>STYLE</SectionTitle>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                      {WRITING_STYLES.map((s) => (
                        <Chip
                          key={s.id}
                          {...chipProps(config.writingStyle === s.id)}
                          onPress={() => onChange({ writingStyle: s.id })}
                        >
                          {s.label}
                        </Chip>
                      ))}
                    </View>
                  </>
                )}

                {/* ── Data Insight cascade [user observation + R6 file flow] ── */}
                {config.agentScene === 'analysis' && (
                  <>
                    <SectionTitle color={c.muted}>DATA INSIGHT MODE</SectionTitle>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                      {DS_MODES.map((m) => (
                        <Chip
                          key={m.id}
                          {...chipProps(config.dsMode === m.id)}
                          onPress={() => onChange({ dsMode: m.id })}
                        >
                          {m.label}
                        </Chip>
                      ))}
                    </View>
                    <Text style={{ fontSize: 12, color: mutedColor, marginBottom: 14 }}>
                      Attach a data file with the + button to analyze.
                    </Text>
                  </>
                )}

                {/* ── Output format (doc/pdf) [scene-cfg options.formats] ── */}
                {(config.agentScene === 'write' || config.agentScene === 'analysis') && (
                  <>
                    <SectionTitle color={c.muted}>OUTPUT FORMAT</SectionTitle>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {(['doc', 'pdf'] as const).map((f) => (
                        <Chip
                          key={f}
                          {...chipProps(config.outputFormat === f)}
                          onPress={() => onChange({ outputFormat: f })}
                        >
                          {f.toUpperCase()}
                        </Chip>
                      ))}
                    </View>
                  </>
                )}

                {config.agentScene === 'web_dev' && (
                  <Text style={{ fontSize: 12, color: mutedColor }}>
                    Full-Stack runs in a server-side workspace with a live preview (R8).
                    Container quota applies.
                  </Text>
                )}
                {config.agentScene === 'ppt_composer' && (
                  <Text style={{ fontSize: 12, color: mutedColor }}>
                    AI Slides generates presentations via the server-side ppt-maker (R9).
                  </Text>
                )}
              </>
            )}
          </ScrollView>
        </BottomSheetView>
      </BottomSheetModal>
    );
  },
);

ConfigSheet.displayName = 'ConfigSheet';
