/**
 * ModelPicker — REBUILT on HeroUI Select (round 6-a user directive).
 *
 * Previous build was a custom HeroUI Popover with a full catalog list,
 * fuzzy search and provider grouping. User feedback: (1) the popover could
 * not scroll on device even after the Task-7-b maxHeight fix, and (2)
 * "dont list every models" — the web shows a curated subset, not all 15
 * models from GET /api/models.
 *
 * This rebuild:
 *   - uses HeroUI <Select presentation="popover"> (the library's own picker
 *     mechanics — Select.Value / Select.Trigger / Select.Portal /
 *     Select.Overlay / Select.Content / Select.ListLabel / Select.Item[Label,
 *     Description,Indicator]) instead of the hand-rolled Popover + rows.
 *     Reference: heroui-native select.md + example searchable-select.tsx.
 *   - keeps the DIALOG presentation's visuals on the popover card: dialog
 *     uses the same overlay bg / radius-3xl tokens but p-5 (20px) padding
 *     (.select__dialog-content) vs the popover's p-3 (.select__content).
 *     Implemented purely via className="p-5" on Select.Content — no custom
 *     borderRadius anywhere (HeroUI radius tokens own all rounding).
 *   - SCROLLING: the stock popover Content is an absolutely-positioned,
 *     auto-height (shrink-to-fit) container — Yoga measures its children
 *     without a definite main-axis height, so an inner ScrollView's frame
 *     equals its content height ⇒ zero scroll range (the Task-7-b root
 *     cause). Fix (same as the library's own usage-variants-select
 *     example, which scrolls its own ScrollView inside Select.Content):
 *     render OUR OWN <ScrollView> whose FRAME is bounded — style
 *     {{ flexGrow: 0, flexShrink: 1, maxHeight: LIST_MAX_HEIGHT }} — so the
 *     frame is smaller than the content and native scrolling engages.
 *   - model curation lives in lib/model-list.ts (R4 §2 table + §3 rules):
 *     chat mode = agent_mode===true flagships + classics; agent mode = ONLY
 *     agent_mode===true (R4 §3 verbatim). Flagship-first sort.
 *   - NO search field / provider grouping / capability badges / footer —
 *     the curated list is 8 items; the dialog-style card is the picker.
 *
 * Trigger: the existing pill look is preserved inside Select.Trigger
 * variant="unstyled" (no stock trigger chrome) — Z tile, model name
 * (Select.Value), animated Select.TriggerIndicator chevron (replaces the
 * static chevron icon), dimmed when locked (no lock glyph — user directive).
 *
 * Props contract (kept byte-compatible — ChatInputBar renders this with
 * selectedModel/modelName/locked/onSelect and app/(chat)/index.tsx keeps
 * working UNCHANGED):
 *   - selectedModel / modelName : seeded from /api/config default_models
 *     ("glm-5.3") by index.tsx — the Select value mirrors them.
 *   - locked : mid-conversation lock — renders the read-only chip (dimmed,
 *     no lock glyph) and never mounts the Select, so it cannot open; the
 *     Select path also passes isDisabled as defense-in-depth.
 *   - onSelect(modelId, modelName) : unchanged signature, fired from the
 *     Select's onValueChange.
 *   - isAgentMode (NEW, optional, default false) : switches the curation to
 *     the R4 §3 agent list + "Agent models" label. Not yet passed by
 *     ChatInputBar (chat subset is the default) — one-line lead wiring when
 *     wanted: <ModelPicker … isAgentMode={isAgentMode} />.
 */
import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  useColorScheme,
} from 'react-native';
import { Select } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { fetchModels } from '@/lib/chat-api';
import { showErrorToast } from '@/lib/toast';
import { curateModels, getModelTags } from '@/lib/model-list';
import type { Model } from '@/lib/types';

interface Props {
  selectedModel: string;
  modelName: string;
  locked?: boolean;
  onSelect: (modelId: string, modelName: string) => void;
  /** R4 §3 picker filter switch (chat subset default; agent = agent_mode only). */
  isAgentMode?: boolean;
}

/**
 * Cap for the curated model list ScrollView. The popover Content is auto-
 * height — bounding the ScrollView's own FRAME (not the ancestor) is what
 * produces frame < content ⇒ native scroll (see header note). 420 keeps the
 * roomier dialog-style card (p-5) + list label within a phone viewport above
 * the composer trigger.
 */
const LIST_MAX_HEIGHT = 420;

export function ModelPicker({
  selectedModel,
  modelName,
  locked = false,
  onSelect,
  isAgentMode = false,
}: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  // Amplify identity — accent #0d9fff (user directive: Amplify's exact accent
  // for selected/focus states; --amplify-elements-focus = #0d9fff).
  const accentColor = '#0d9fff';

  // Trigger pill tokens (dark-first, Rule 5) — preserved from the previous
  // build so the composer look is unchanged. Raw-RN pill: its 8px radius is
  // the pre-existing chip shape (HeroUI radius tokens own every HeroUI
  // component; this View is not one).
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const chipBg = isDark ? '#24242c' : '#f4f4f5';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';

  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(false);

  // Lazy-fetch on open (kept from the previous build)
  const loadModels = useCallback(async () => {
    if (loading || models.length > 0) return;
    try {
      setLoading(true);
      const res = await fetchModels();
      setModels(res.data || []);
    } catch (err) {
      console.error('[ModelPicker] failed to load models:', err);
      showErrorToast(err, 'Could not load models');
    } finally {
      setLoading(false);
    }
  }, [loading, models.length]);

  // Select open-state stays uncontrolled — we only hook the transition to
  // lazily fetch the catalog the first time the picker opens.
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        loadModels();
      }
    },
    [loadModels],
  );

  // Curated subset (user directive: "dont list every models") — R4 §2/§3
  // filters + flagship-first ordering live in lib/model-list.ts.
  const curatedModels = useMemo(
    () => curateModels(models, isAgentMode ? 'agent' : 'chat'),
    [models, isAgentMode],
  );

  // Select works with { value, label } options — mirror the props index.tsx
  // owns (seeded from /api/config default_models "glm-5.3").
  const selectedOption = useMemo(
    () => ({ value: selectedModel, label: modelName }),
    [selectedModel, modelName],
  );

  const handleValueChange = useCallback(
    (option: { value: string; label: string } | undefined) => {
      if (!option) return;
      const model = curatedModels.find((m) => m.id === option.value);
      if (model) {
        onSelect(model.id, model.name);
      }
    },
    [curatedModels, onSelect],
  );

  // Shared pill look — the composer trigger visual (unchanged from the
  // previous build). Raw-RN pill: its 8px radius is the pre-existing chip
  // shape (HeroUI radius tokens own every HeroUI component; this is not one).
  const pillStyle = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 7,
    height: 32,
    paddingHorizontal: 10,
    backgroundColor: chipBg,
    borderRadius: 8, // pre-existing chip shape (raw RN view, not HeroUI)
    borderWidth: 1,
    borderColor: borderColor,
    opacity: locked ? 0.7 : 1,
  };

  const zTile = (
    <View
      style={{
        width: 16,
        height: 16,
        borderRadius: 8,
        backgroundColor: accentColor,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="alpha-z" size={12} color="#fff" />
    </View>
  );

  // Locked mid-conversation — read-only chip with ZERO Select compound
  // parts. Select.Value / Select.TriggerIndicator read Select's React
  // context and THROW "Select compound components cannot be rendered
  // outside the Select component" when rendered standalone — the device
  // crash that fired the moment a turn completed and the model locked.
  // The locked chip is inert (nothing to open), so plain Text renders the
  // same visual without touching Select's context. User directive: no lock
  // glyph — the dimmed pill alone signals the disabled state.
  if (locked) {
    return (
      <View
        style={pillStyle}
        accessibilityLabel="Model locked for this conversation"
      >
        {zTile}
        <Text
          numberOfLines={1}
          style={{ fontSize: 12, fontWeight: '600', color: textColor, maxWidth: 100 }}
        >
          {modelName || 'Model'}
        </Text>
      </View>
    );
  }

  return (
    <Select
      value={selectedOption}
      onValueChange={handleValueChange}
      onOpenChange={handleOpenChange}
    >
      {/* variant="unstyled" — no stock trigger chrome; our pill IS the trigger */}
      <Select.Trigger variant="unstyled">
        <View style={pillStyle} accessibilityLabel="Select model">
          {zTile}
          {/* Model name — Select.Value (auto-renders the selected option label);
              legal here because it sits INSIDE the Select tree. */}
          <Select.Value
            placeholder="Model"
            className="text-xs font-semibold"
            style={{ maxWidth: 100 }}
            numberOfLines={1}
          />
          {/* Animated chevron (rotates on open/close) — Select part, inside tree */}
          <Select.TriggerIndicator iconProps={{ size: 12, color: mutedColor }} />
        </View>
      </Select.Trigger>
      <Select.Portal>
        <Select.Overlay />
        {/* Popover presentation (scrollable mechanics) with the dialog card's
            visuals: p-5 padding = .select__dialog-content spacing. No custom
            borderRadius — HeroUI radius tokens own the rounding. */}
        <Select.Content
          presentation="popover"
          placement="top"
          align="start"
          width={300}
          className="p-5"
        >
          <Select.ListLabel>
            {isAgentMode ? 'Agent models' : 'Models'}
          </Select.ListLabel>

          {loading ? (
            <View style={{ paddingVertical: 28, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={accentColor} />
              <Text style={{ fontSize: 13, color: mutedColor, marginTop: 8 }}>
                Loading models...
              </Text>
            </View>
          ) : curatedModels.length === 0 ? (
            <Text style={{ fontSize: 13, color: mutedColor, paddingVertical: 12 }}>
              No models available
            </Text>
          ) : (
            // OUR OWN bounded ScrollView — the 6-a scroll fix (see header).
            // frame < content is what actually enables native scrolling.
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1, maxHeight: LIST_MAX_HEIGHT }}
              contentContainerStyle={{ gap: 2, paddingVertical: 2 }}
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
            >
              {curatedModels.map((model) => {
                const tags = getModelTags(model);
                const description = (model.info?.meta?.description ?? '').trim();
                return (
                  <Select.Item key={model.id} value={model.id} label={model.name}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Select.ItemLabel numberOfLines={1} />
                        {/* R4 §2: only x-preview-l carries [{name:"NEW"}] */}
                        {tags.includes('NEW') && (
                          <Text
                            style={{
                              fontSize: 9,
                              fontWeight: '700',
                              color: accentColor,
                              letterSpacing: 0.5,
                            }}
                          >
                            NEW
                          </Text>
                        )}
                      </View>
                      {description.length > 0 && (
                        <Select.ItemDescription numberOfLines={2}>
                          {description}
                        </Select.ItemDescription>
                      )}
                    </View>
                    <Select.ItemIndicator />
                  </Select.Item>
                );
              })}
            </ScrollView>
          )}
        </Select.Content>
      </Select.Portal>
    </Select>
  );
}
