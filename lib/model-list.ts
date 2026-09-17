/**
 * lib/model-list.ts — curated model-list helpers for the model pickers.
 *
 * Source of truth (documented z.ai APIs only — PORT CHARTER §2):
 *   - R4 §2 "Model Table (all 15)": the live GET /api/models payload mapped
 *     1:1. Only a curated subset is user-selectable in the web UI; everything
 *     else is internal/experimental (0727-*, GLM-4.1V-Thinking-FlashX,
 *     glm-4-flash, 0808-360B-DR, glm-4-air-250414, zero) and must NOT be
 *     listed in the picker.
 *   - R4 §3 `agent_mode`: "If agent_mode === true, the model is selectable in
 *     the Agent workspace; otherwise it is filtered out of the agent-mode
 *     model picker." (verbatim documented filter)
 *
 * Curated subsets (user directive: "dont list every models"):
 *   - CHAT mode picker  = agent_mode === true models (R4 §2 rows 1–5) PLUS the
 *     classics { glm-4.7, glm-4.6v, deep-research } (R4 §2 rows 6/7/11).
 *   - AGENT mode picker = ONLY agent_mode === true models (R4 §3, verbatim).
 *
 * Pure functions, no React/RN imports — unit-testable and reusable.
 */

import type { Model } from './types';

/** R4 §2 classics the web shows alongside the agent-capable flagships. */
const CLASSIC_MODEL_IDS: readonly string[] = ['glm-4.7', 'glm-4.6v', 'deep-research'];

/**
 * R4 §2 flagship order (table rows 1–5). The API id of row 5 is
 * `GLM-5v-Turbo` (lowercase "v" id, "GLM-5V-Turbo" display name) — ranking
 * compares case-insensitively so either casing ranks.
 */
const FLAGSHIP_ORDER: readonly string[] = [
  'x-preview-l',
  'glm-5.3',
  'glm-5.2',
  'GLM-5-Turbo',
  'GLM-5v-Turbo',
];

/** Full curated display order: flagships first, then the classics. */
const CURATED_ORDER: readonly string[] = [...FLAGSHIP_ORDER, ...CLASSIC_MODEL_IDS];

/** Which picker the curation serves (chat = default mode, agent = R4 §3). */
export type ModelListMode = 'chat' | 'agent';

/** R4 §3: `agent_mode === true` gates agent-mode selectability. */
export function isAgentCapable(model: Model): boolean {
  return model?.info?.meta?.capabilities?.agent_mode === true;
}

/** True when the model belongs to the curated chat-mode subset. */
export function isCuratedChatModel(model: Model): boolean {
  return isAgentCapable(model) || CLASSIC_MODEL_IDS.includes(model.id);
}

/** Stable sort into the documented display order (unknown ids keep API order). */
export function sortCuratedModels(models: readonly Model[]): Model[] {
  const rank = (id: string): number => {
    const i = CURATED_ORDER.findIndex((x) => x.toLowerCase() === id.toLowerCase());
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return models
    .map((model, index) => ({ model, index }))
    .sort((a, b) => rank(a.model.id) - rank(b.model.id) || a.index - b.index)
    .map((entry) => entry.model);
}

/** CHAT mode: agent-capable flagships + documented classics, curated order. */
export function curateChatModels(models: readonly Model[]): Model[] {
  return sortCuratedModels(models.filter(isCuratedChatModel));
}

/** AGENT mode: ONLY agent_mode === true (R4 §3 verbatim filter), curated order. */
export function curateAgentModels(models: readonly Model[]): Model[] {
  return sortCuratedModels(models.filter(isAgentCapable));
}

/** Dispatch by picker mode. */
export function curateModels(models: readonly Model[], mode: ModelListMode): Model[] {
  return mode === 'agent' ? curateAgentModels(models) : curateChatModels(models);
}

/**
 * Safe tag-name extraction (e.g. the "NEW" tag — R4 §2: "only x-preview-l
 * carries [{name:"NEW"}]"). The wire shape appears at BOTH `model.tags` and
 * `model.info.meta.tags`; lib/types.ts declares neither as a string[], so
 * both are read defensively as unknown.
 */
export function getModelTags(model: Model): string[] {
  const sources: readonly unknown[] = [
    (model as { tags?: unknown }).tags,
    model?.info?.meta?.tags,
  ];
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    const names = source
      .map((tag) => {
        if (tag && typeof tag === 'object' && 'name' in tag) {
          return (tag as { name?: unknown }).name;
        }
        return tag;
      })
      .filter((name): name is string => typeof name === 'string' && name.length > 0);
    if (names.length > 0) return names;
  }
  return [];
}
