/**
 * ModelPicker — port of Amplify's ModelSelector (app/components/chat/
 * ModelSelector.tsx) rendered inside the HeroUI Popover (user directive:
 * keep the Popover form).
 *
 * Amplify anatomy, mapped 1:1:
 *   - search input at top (magnifier icon, clear button, 150ms debounce,
 *     Levenshtein fuzzy match over name + id, "N models found" count)
 *   - models GROUPED BY PROVIDER (provider derived from model.owned_by /
 *     id prefix per R4 — the live payload's owned_by is always "openai",
 *     so family heuristics apply: Z1 specials vs GLM family)
 *   - model rows: name, provider sub (+ context size), capability chips,
 *     selected check on the right (Amplify) tinted with the accent
 *   - loading ("Loading models…" lazy-fetch on open) + empty states
 *   - footer: current model details (description from info.meta.description)
 *
 * z.ai substance: models come from GET /api/models (R4); the selected
 * model id/name flow to the R2 completions contract via index.tsx.
 *
 * Mid-conversation lock (unchanged contract): once `locked` is set the chip
 * renders read-only with a lock hint instead of opening the popover.
 *
 * Visual identity: Amplify accent #0d9fff for selected/focus states, Amplify
 * radii (rounded-lg 8 / rounded-md 6), dark-first (Rule 5).
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, Pressable, TextInput, ScrollView, useColorScheme, ActivityIndicator } from 'react-native';
import { Popover } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { fetchModels } from '@/lib/chat-api';
import type { Model } from '@/lib/types';

interface Props {
  selectedModel: string;
  modelName: string;
  locked?: boolean;
  onSelect: (modelId: string, modelName: string) => void;
}

// ── Fuzzy search utilities (verbatim port from Amplify ModelSelector) ────

const levenshteinDistance = (str1: string, str2: string): number => {
  const matrix: number[][] = [];

  for (let i = 0; i <= str2.length; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= str1.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= str2.length; i++) {
    for (let j = 1; j <= str1.length; j++) {
      if (str2.charAt(i - 1) === str1.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1,
        );
      }
    }
  }

  return matrix[str2.length][str1.length];
};

const fuzzyMatch = (query: string, text: string): { score: number; matches: boolean } => {
  if (!query) {
    return { score: 0, matches: true };
  }

  if (!text) {
    return { score: 0, matches: false };
  }

  const queryLower = query.toLowerCase();
  const textLower = text.toLowerCase();

  // Exact substring match gets highest score
  if (textLower.includes(queryLower)) {
    return { score: 100 - (textLower.indexOf(queryLower) / textLower.length) * 20, matches: true };
  }

  // Fuzzy match with reasonable threshold
  const distance = levenshteinDistance(queryLower, textLower);
  const maxLen = Math.max(queryLower.length, textLower.length);
  const similarity = 1 - distance / maxLen;

  return {
    score: similarity > 0.6 ? similarity * 80 : 0,
    matches: similarity > 0.6,
  };
};

// Amplify's formatContextSize — renders info.params.max_tokens (R4) as "128K"
const formatContextSize = (tokens: number): string => {
  if (tokens >= 1000000) {
    return `${(tokens / 1000000).toFixed(1)}M`;
  }

  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(0)}K`;
  }

  return tokens.toString();
};

// ── R4 provider grouping ─────────────────────────────────────────────────
// R4 §1: `owned_by` is "openai" (the generic OpenAI-compat blob) for every
// model in the live payload, so ownership alone cannot group. R4's own
// field notes split the catalog by id/urlIdx: Z1 specials (deep-research,
// zero — urlIdx null) vs the GLM family (glm*/GLM* ids and the date-coded
// 0727-/0808- API ids that map to GLM-4.5/4.5-Air/360B). A non-generic
// owned_by (future payload) always wins.

const getProviderName = (model: Model): string => {
  const owned = (model.owned_by || '').trim();
  if (owned && owned.toLowerCase() !== 'openai') return owned;

  const id = (model.id || '').toLowerCase();
  if (id.startsWith('z1') || id === 'deep-research' || id === 'zero') return 'Z1';
  return 'GLM';
};

// ── Capability chips (same badges as before) ─────────────────────────────

function Badge({ label, color }: { label: string; color: string }) {
  return (
    <View
      style={{
        backgroundColor: color + '20',
        borderRadius: 6,
        paddingHorizontal: 6,
        paddingVertical: 2,
      }}
    >
      <Text style={{ fontSize: 10, fontWeight: '600', color }}>{label}</Text>
    </View>
  );
}

export function ModelPicker({ selectedModel, modelName, locked = false, onSelect }: Props) {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  // Amplify identity — accent #0d9fff (user directive: Amplify's exact accent
  // for selected/focus states; --amplify-elements-focus = #0d9fff).
  const accentColor = '#0d9fff';

  // Amplify element tokens (dark-first, Rule 5):
  //   depth-2 = card (dropdown surface) · depth-3 = muted (rows/input)
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const tertiaryColor = isDark ? '#7d7d86' : '#8f8f96';
  const surfaceBg = isDark ? '#1c1c1f' : '#fff'; // depth-2 (dropdown)
  const rowBg = isDark ? '#24242c' : '#f4f4f5'; // depth-3 (rows / search input)
  const chipBg = rowBg;
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const accentTint = 'rgba(13, 159, 255, 0.08)';

  /**
   * Cap for the model list ScrollView (scroll fix). Popover.Content is an
   * absolutely-positioned, auto-height View capped by maxHeight: 460
   * (heroui-native .popover__content is position:absolute). Yoga sizes
   * auto-height nodes shrink-to-fit — their children are measured WITHOUT a
   * definite main-axis height, so flex-shrink never engages and an inner
   * ScrollView keeps its full content height: frame == content ⇒ scroll
   * range 0 (this is why the list would not scroll on device). Bounding the
   * ScrollView directly makes its frame smaller than its content, which is
   * what actually enables native scrolling. Value derived from the Content
   * budget: 460 − 24 (.popover__content css padding-block: 3 × --spacing
   * = 12px top + bottom) − ≤72 (search block incl. the "N models found"
   * line) − ≤91 (footer: border + padding + up to 3 text lines).
   */
  const LIST_MAX_HEIGHT = 270;

  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Lazy-fetch on open (kept from the previous version)
  const loadModels = useCallback(async () => {
    if (loading || models.length > 0) return;
    try {
      setLoading(true);
      const res = await fetchModels();
      setModels(res.data || []);
    } catch (err) {
      console.error('[ModelPicker] failed to load models:', err);
    } finally {
      setLoading(false);
    }
  }, [loading, models.length]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (next) {
        loadModels();
      } else {
        // Amplify clears the search when the dropdown closes
        setSearchQuery('');
        setDebouncedQuery('');
      }
    },
    [loadModels],
  );

  // Amplify's 150ms search debounce
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 150);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Amplify's filteredModels: fuzzy over label(=name) + name(=id),
  // score-sorted while searching, label-sorted otherwise
  const filteredModels = useMemo(() => {
    return models
      .map((model) => {
        const labelMatch = fuzzyMatch(debouncedQuery, model.name);
        const idMatch = fuzzyMatch(debouncedQuery, model.id);
        const bestScore = Math.max(labelMatch.score, idMatch.score);
        const matches = labelMatch.matches || idMatch.matches || !debouncedQuery;
        return { model, searchScore: bestScore, matches };
      })
      .filter((entry) => entry.matches)
      .sort((a, b) => {
        if (debouncedQuery) {
          return b.searchScore - a.searchScore;
        }
        return a.model.name.localeCompare(b.model.name);
      })
      .map((entry) => entry.model);
  }, [models, debouncedQuery]);

  // Amplify's groupedModels — insertion order preserves GET /api/models order
  const providerGroups = useMemo(() => {
    const groups: Array<{ name: string; models: Model[] }> = [];
    const indexOf = new Map<string, number>();
    for (const model of filteredModels) {
      const provider = getProviderName(model);
      let i = indexOf.get(provider);
      if (i === undefined) {
        i = groups.length;
        indexOf.set(provider, i);
        groups.push({ name: provider, models: [] });
      }
      groups[i].models.push(model);
    }
    return groups;
  }, [filteredModels]);

  const handleSelect = useCallback(
    (model: Model) => {
      onSelect(model.id, model.name);
      handleOpenChange(false);
    },
    [onSelect, handleOpenChange],
  );

  const selectedModelData = useMemo(
    () => models.find((m) => m.id === selectedModel),
    [models, selectedModel],
  );

  const renderRow = (item: Model) => {
    const isSelected = item.id === selectedModel;
    const caps = item.info?.meta?.capabilities;
    const maxTokens = item.info?.params?.max_tokens;
    const provider = getProviderName(item);

    return (
      <Pressable
        key={item.id}
        onPress={() => handleSelect(item)}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12, // px-3
          paddingVertical: 8, // py-2
          backgroundColor: isSelected ? accentTint : pressed ? rowBg : 'transparent',
        })}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          {/* name (Amplify row label) */}
          <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }} numberOfLines={1}>
            {item.name}
          </Text>
          {/* provider sub + context size (Amplify: "N tokens" line) */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <Text style={{ fontSize: 11, color: tertiaryColor }} numberOfLines={1}>
              {provider}
              {maxTokens ? ` · ${formatContextSize(maxTokens)} tokens` : ''}
            </Text>
          </View>
          {/* capability chips — same badges as before */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
            {caps?.vision && <Badge label="Vision" color="#4099ff" />}
            {caps?.think && <Badge label="Thinking" color="#8b5cf6" />}
            {caps?.web_search && <Badge label="Web" color="#22c55e" />}
            {caps?.reasoning_effort && <Badge label="Reasoning" color="#f59e0b" />}
          </View>
        </View>
        {/* selected state (Amplify: check at row end, accent per directive) */}
        {isSelected && <Icon name="check" size={16} color={accentColor} />}
      </Pressable>
    );
  };

  const chip = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        height: 32,
        paddingHorizontal: 10,
        backgroundColor: chipBg,
        borderRadius: 8, // Amplify rounded-lg
        borderWidth: 1,
        borderColor: borderColor,
        opacity: locked ? 0.7 : 1,
      }}
    >
      {/* Z.ai provider icon */}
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
      <Text style={{ fontSize: 12, fontWeight: '600', color: textColor, maxWidth: 100 }} numberOfLines={1}>
        {modelName}
      </Text>
      {locked ? (
        <Icon name="lock-outline" size={12} color={mutedColor} />
      ) : (
        <Icon name="chevron-down" size={12} color={mutedColor} />
      )}
    </View>
  );

  // Locked mid-conversation — read-only chip, no popover (unchanged contract)
  if (locked) return chip;

  return (
    <Popover isOpen={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger>
        {/* No own onPress — Popover.Trigger injects the press handlers
            (double-handling would open+instantly close the popover). */}
        <View accessibilityLabel="Select model">{chip}</View>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Overlay />
        <Popover.Content
          presentation="popover"
          placement="top"
          align="start"
          style={{ width: 300, maxHeight: 460, backgroundColor: surfaceBg, borderRadius: 8 }}
        >
          {/* ── Search field (Amplify: magnifier left, clear right) ── */}
          <View style={{ paddingHorizontal: 10, paddingTop: 10, paddingBottom: 6 }}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                height: 36,
                borderRadius: 6, // rounded-md
                backgroundColor: rowBg,
                borderWidth: 1,
                borderColor,
                paddingHorizontal: 8,
              }}
            >
              <Icon name="magnify" size={16} color={tertiaryColor} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search models..."
                placeholderTextColor={tertiaryColor}
                accessibilityLabel="Search models"
                style={{
                  flex: 1,
                  fontSize: 14,
                  color: textColor,
                  paddingVertical: 0,
                  paddingHorizontal: 6,
                }}
              />
              {searchQuery.length > 0 && (
                <Pressable
                  onPress={() => setSearchQuery('')}
                  accessibilityLabel="Clear search"
                  hitSlop={8}
                  style={{ padding: 2 }}
                >
                  <Icon name="close" size={14} color={tertiaryColor} />
                </Pressable>
              )}
            </View>
            {/* Search result count (Amplify) */}
            {debouncedQuery.length > 0 && filteredModels.length > 0 && (
              <Text style={{ fontSize: 11, color: tertiaryColor, paddingHorizontal: 4, marginTop: 6 }}>
                {filteredModels.length} model{filteredModels.length !== 1 ? 's' : ''} found
              </Text>
            )}
          </View>

          {/* ── Grouped list ── */}
          {loading ? (
            <View style={{ paddingVertical: 28, alignItems: 'center' }}>
              <ActivityIndicator size="small" color={accentColor} />
              <Text style={{ fontSize: 13, color: mutedColor, marginTop: 8 }}>Loading models...</Text>
            </View>
          ) : filteredModels.length === 0 ? (
            <Text style={{ fontSize: 13, color: mutedColor, paddingHorizontal: 12, paddingVertical: 12 }}>
              {debouncedQuery ? `No models match "${debouncedQuery}"` : 'No models available'}
            </Text>
          ) : (
            <ScrollView
              style={{ flexGrow: 0, flexShrink: 1, maxHeight: LIST_MAX_HEIGHT }}
              contentContainerStyle={{ paddingBottom: 4 }}
              nestedScrollEnabled
            >
              {providerGroups.map((group) => (
                <View key={group.name}>
                  {/* Provider group header (Amplify: px-3 py-1 text-xs semibold) */}
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '600',
                      color: mutedColor,
                      paddingHorizontal: 12,
                      paddingVertical: 4,
                    }}
                  >
                    {group.name}
                  </Text>
                  {group.models.map(renderRow)}
                </View>
              ))}
            </ScrollView>
          )}

          {/* ── Footer: current model details ── */}
          <View style={{ borderTopWidth: 1, borderTopColor: borderColor, paddingHorizontal: 12, paddingVertical: 10 }}>
            <Text style={{ fontSize: 10, fontWeight: '700', color: tertiaryColor, letterSpacing: 0.6 }}>
              CURRENT MODEL
            </Text>
            <Text style={{ fontSize: 13, fontWeight: '600', color: textColor, marginTop: 2 }} numberOfLines={1}>
              {selectedModelData?.name || modelName}
            </Text>
            <Text style={{ fontSize: 12, color: mutedColor, marginTop: 2 }} numberOfLines={2}>
              {selectedModelData?.info?.meta?.description || 'No description available for this model.'}
            </Text>
          </View>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}
