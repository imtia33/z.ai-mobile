/**
 * ConfigSheet — the sliders button's bottom sheet: everything configurable
 * per mode.
 *
 * FORM (user directive: Amplify's exact identity):
 *   - Mode banner uses the ChatModeToggle pill anatomy verbatim (32×32
 *     rounded-lg icon squares; active = bg accent-500/15 + text accent-500
 *     + border accent-500/40 with the Amplify accent #0d9fff; inactive =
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
import React, { useRef, useCallback, forwardRef, useImperativeHandle } from 'react';
import { View, Text, ScrollView, Pressable, useColorScheme } from 'react-native';
import {
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import { Chip, Switch } from 'heroui-native';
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

const SCENES: Array<{ id: AgentScene; label: string; color: string }> = [
  { id: 'general_agent', label: 'General Agent', color: '#0d9fff' },
  { id: 'web_dev', label: 'Full-Stack', color: '#8945E9' },
  { id: 'write', label: 'Writing', color: '#f59e0b' },
  { id: 'analysis', label: 'Data Insight', color: '#9c27b0' },
  { id: 'ppt_composer', label: 'AI Slides', color: '#F07010' },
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
function ModePill({ active, icon, isDark }: { active: boolean; icon: string; isDark: boolean }) {
  return (
    <View
      style={{
        width: 32,
        height: 32,
        borderRadius: 8, // rounded-lg
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? 'rgba(13, 159, 255, 0.15)' : isDark ? '#24242c' : '#e4e4e7',
        borderColor: active ? 'rgba(13, 159, 255, 0.4)' : 'transparent',
      }}
    >
      <Icon name={icon} size={16} color={active ? '#0d9fff' : isDark ? '#9aa' : '#666'} />
    </View>
  );
}

export const ConfigSheet = forwardRef<ConfigSheetRef, Props>(
  ({ isAgentMode, config, onChange }, ref) => {
    const sheetRef = useRef<BottomSheetMethods>(null);
    const colorScheme = useColorScheme();
    const isDark = colorScheme === 'dark';

    // Amplify identity: accent #0d9fff for selected states, dark-first.
    const accentColor = '#0d9fff';
    const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
    const mutedColor = isDark ? '#9aa' : '#666';
    const sectionBg = isDark ? '#161619' : '#f4f4f5';
    const borderColor = isDark ? '#2a2a30' : '#e4e4e7';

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

    const SectionTitle = useCallback(
      ({ children }: { children: string }) => (
        <Text
          style={{
            fontSize: 12,
            fontWeight: '700',
            color: mutedColor,
            letterSpacing: 0.8,
            marginBottom: 10,
          }}
        >
          {children}
        </Text>
      ),
      [mutedColor],
    );

    // Amplify settings-row anatomy (FeaturesTab): rounded-lg card, header row
    // (icon + label left, control right), description under the header row.
    const SettingRow = useCallback(
      ({
        icon,
        iconColor,
        label,
        description,
        control,
      }: {
        icon: string;
        iconColor: string;
        label: string;
        description: string;
        control: React.ReactNode;
      }) => (
        <View
          style={{
            backgroundColor: sectionBg,
            borderRadius: 8, // rounded-lg
            borderWidth: 1,
            borderColor,
            padding: 12,
            marginBottom: 12,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
              <Icon name={icon} size={18} color={iconColor} />
              <Text style={{ fontSize: 15, fontWeight: '600', color: textColor }}>{label}</Text>
            </View>
            {control}
          </View>
          {description.length > 0 && (
            <Text style={{ fontSize: 12, color: mutedColor, marginTop: 4 }}>{description}</Text>
          )}
        </View>
      ),
      [sectionBg, borderColor, textColor, mutedColor],
    );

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
        backgroundStyle={{ backgroundColor: isDark ? '#0a0a0c' : '#fff' }}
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
                backgroundColor: isDark ? '#24242c' : '#f0f0f2',
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Icon name="close" size={17} color={mutedColor} />
            </Pressable>
          </View>
          <View
            style={{
              height: 1,
              backgroundColor: isDark ? '#232329' : '#ececf0',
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
              <ModePill active={!isAgentMode} icon="chat-processing-outline" isDark={isDark} />
              <ModePill active={isAgentMode} icon="robot-outline" isDark={isDark} />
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
                  iconColor="#7b5ce5"
                  label="Thinking"
                  description="Show the model's reasoning"
                  control={
                    <Switch
                      isSelected={config.thinkingEnabled}
                      onSelectedChange={(v) => onChange({ thinkingEnabled: v })}
                    />
                  }
                />

                {config.thinkingEnabled && (
                  <View style={{ marginBottom: 12 }}>
                    <SectionTitle>REASONING LEVEL</SectionTitle>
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
                  iconColor="#46bf72"
                  label="Web Search"
                  description="Let the model search the web"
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
                <SectionTitle>SCENE</SectionTitle>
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
                    <SectionTitle>WRITING MODE</SectionTitle>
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

                    <SectionTitle>STYLE</SectionTitle>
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
                    <SectionTitle>DATA INSIGHT MODE</SectionTitle>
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
                    <SectionTitle>OUTPUT FORMAT</SectionTitle>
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
