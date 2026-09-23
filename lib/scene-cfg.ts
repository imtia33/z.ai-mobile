/**
 * scene-cfg.ts — GET /api/v1/scene-cfg/ client + ConfigSheet→wire resolver.
 *
 * The agent scenes' sub-option config (writing logics/styles/formats,
 * data-insight modes/charts, slides prompts, …) is SERVER-OWNED: the web
 * renders the scene-cfg response directly and the option/item ids are
 * generated server-side (`opt-VKWwE7` / `item-YKUQwU` shape) — they are NOT
 * stable across deploys, so no client may hardcode them (live capture
 * 2026-09-23, guest token; bundle `${kr}/scene-cfg/` with kr = /api/v1).
 *
 * Serialization contract (bundle index-BjHUnlhR.js Ke()/Ft(), cross-checked
 * against the live capture):
 *  · The v2 completions body carries a top-level `extra` OBJECT; the scene
 *    picks ride `extra.scene_option = {scene, options: [...]}` where each
 *    entry is {option_id, item_id, on_finish} (web: the yn options store →
 *    `options: Object.values(s(yn)).map(...)`).
 *  · Scene ids: ConfigSheet 'write' → scene-cfg 'ai-writing'; 'analysis' →
 *    'data-insight'. `on_finish` values observed live:
 *    'write_by_section' (ai-writing.logics "Section By Section"),
 *    'visual_charts_gen_report' (data-insight.modes "Quick Charts"). The web
 *    client restores its UI FROM these on_finish values after a reload
 *    (flags[0]==='write' + scene_option … 'write_by_section'), so sending
 *    them verbatim keeps round-tripping intact.
 *  · The web sends scene_option whenever the write/analysis scene is active
 *    (defaults are initialized into the store on scene activation), and
 *    nothing for the other scenes.
 *
 * Resolution strategy: match the ConfigSheet's semantic UI ids to scene-cfg
 * items by their ENGLISH LABEL (exact, case-insensitive, trimmed). If
 * scene-cfg is unavailable or a label drifts, the builder returns null and
 * the send site OMITS `extra` — the request degrades to the pre-serialization
 * shape instead of shipping ids the server never issued.
 */

import { api } from './api';
import type { ChatCompletionExtra, SceneOption, SceneOptionEntry } from './types';

// ─── scene-cfg response shape (live capture 2026-09-23) ─────────────────

interface SceneCfgContents {
  cn?: string;
  en?: string;
}

export interface SceneCfgItem {
  id: string;
  type?: string;
  labels?: SceneCfgContents | null;
  on_finish?: string | null;
}

export interface SceneCfgOption {
  id: string;
  type?: string;
  items?: SceneCfgItem[] | null;
}

export interface SceneCfgScene {
  namespace: string;
  model: string;
  scene: string;
  options: Record<string, SceneCfgOption>;
}

interface SceneCfgResponse {
  code?: number;
  data?: SceneCfgScene[];
}

// ─── In-memory cache ─────────────────────────────────────────────────────
// Single-flight + 10-min TTL. The web refetches per scene-UI mount; the ids
// can rotate server-side, so never cache across app restarts or pin failures.

const CACHE_TTL_MS = 10 * 60 * 1000;
let cachePromise: Promise<SceneCfgScene[]> | null = null;
let cacheAt = 0;

/** All scene configs (one entry per scene × model). Throws on network/401. */
export async function fetchSceneCfg(): Promise<SceneCfgScene[]> {
  const now = Date.now();
  if (cachePromise && now - cacheAt < CACHE_TTL_MS) return cachePromise;
  cacheAt = now;
  cachePromise = (async () => {
    const res = await api.request<SceneCfgResponse>('/api/v1/scene-cfg/', {
      auth: true,
      timeoutMs: 8000,
    });
    return Array.isArray(res?.data) ? res.data : [];
  })();
  try {
    return await cachePromise;
  } catch (e) {
    cachePromise = null; // a failed fetch must not poison the TTL window
    cacheAt = 0;
    throw e;
  }
}

// ─── ConfigSheet UI ids → scene-cfg EN labels (live capture) ────────────
// The UI keeps the prototype's ids/labels; this map is the ONLY place the
// wire naming is known. "Quick Chat" (prototype label) → the server's
// "Quick Charts" item, by explicit decision 2026-09-23.

const WRITING_MODE_LABELS: Record<string, string> = {
  research: 'Research-Backed Writing',
  fast: 'Fast Writing',
  section: 'Section By Section', // on_finish 'write_by_section' (server-owned)
};

const WRITING_STYLE_LABELS: Record<string, string> = {
  business_professional: 'Business Professional',
  academic_paper: 'Academic Paper',
  critical_review: 'Critical Review',
  creative_writing: 'Creative Writing',
  technical_documentation: 'Technical Documentation',
};

const OUTPUT_FORMAT_LABELS: Record<string, string> = {
  doc: 'doc',
  pdf: 'pdf',
};

const DS_MODE_LABELS: Record<string, string> = {
  quick_chat: 'Quick Charts', // on_finish 'visual_charts_gen_report'
  data_insight: 'Data Analysis',
};

// ─── Resolver ────────────────────────────────────────────────────────────

const normLabel = (item: SceneCfgItem): string => (item.labels?.en ?? '').trim().toLowerCase();

/** {option_id, item_id, on_finish} for the option-group item whose EN label
 *  matches, or null when the group/label is gone from scene-cfg. */
function resolveEntry(scene: SceneCfgScene, groupKey: string, uiLabel: string): SceneOptionEntry | null {
  const option = scene.options?.[groupKey];
  if (!option) return null;
  const want = uiLabel.trim().toLowerCase();
  const item = (option.items ?? []).find((it) => normLabel(it) === want);
  if (!item) return null;
  return { option_id: option.id, item_id: item.id, on_finish: item.on_finish ?? null };
}

/** The scene-cfg entry for a ConfigSheet agent scene, or null. */
function findScene(scenes: SceneCfgScene[], scene: string): SceneCfgScene | null {
  return scenes.find((s) => s.scene === scene) ?? null;
}

export interface SceneConfigInput {
  agentScene: string;
  writingMode: string;
  writingStyle: string;
  outputFormat: string;
  dsMode: string;
}

/**
 * Build the completions-body `extra` from the ConfigSheet state (agent mode
 * only — chat mode has no scene picks and the send site passes nothing).
 *
 * Resolution is best-effort per option group: whatever matches ships, and if
 * NOTHING resolves (scene-cfg down, 401, every label drifted) the builder
 * returns null so the request goes out WITHOUT `extra` — the exact body the
 * app sent before serialization existed.
 */
export async function buildSceneExtra(cfg: SceneConfigInput): Promise<ChatCompletionExtra | null> {
  try {
    const scenes = await fetchSceneCfg();

    if (cfg.agentScene === 'write') {
      const scene = findScene(scenes, 'ai-writing');
      if (!scene) return null;
      const options = [
        resolveEntry(scene, 'logics', WRITING_MODE_LABELS[cfg.writingMode] ?? ''),
        resolveEntry(scene, 'styles', WRITING_STYLE_LABELS[cfg.writingStyle] ?? ''),
        resolveEntry(scene, 'formats', OUTPUT_FORMAT_LABELS[cfg.outputFormat] ?? ''),
      ].filter((e): e is SceneOptionEntry => e !== null);
      if (options.length === 0) return null;
      const sceneOption: SceneOption = { scene: scene.scene, options };
      return { scene_option: sceneOption };
    }

    if (cfg.agentScene === 'analysis') {
      const scene = findScene(scenes, 'data-insight');
      if (!scene) return null;
      const options = [
        resolveEntry(scene, 'modes', DS_MODE_LABELS[cfg.dsMode] ?? ''),
      ].filter((e): e is SceneOptionEntry => e !== null);
      if (options.length === 0) return null;
      const sceneOption: SceneOption = { scene: scene.scene, options };
      return { scene_option: sceneOption };
    }

    // general_agent / web_dev / ppt_composer: the app offers no sub-options
    // yet (ppt template picking is a separate feature) — no scene_option.
    return null;
  } catch {
    // Network/401/etc — degrade to the no-extra body (documented above).
    return null;
  }
}
