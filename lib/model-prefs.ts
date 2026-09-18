/**
 * Per-mode model preference (user directive): for NEW chats the model is
 * freely pickable; remember the pick per mode (chat / agent) so a new chat
 * restores it and the user never re-picks. SecureStore on native,
 * localStorage on web — same pattern as the theme-pref groundwork.
 */
import { Platform } from 'react-native';
import { SecureStore } from './secure-store-weak';

export type PrefMode = 'chat' | 'agent';

export interface ModelPreference {
  id: string;
  name: string;
}

const keyFor = (mode: PrefMode) => `model-pref-${mode}`;

export async function loadPreferredModel(mode: PrefMode): Promise<ModelPreference | null> {
  try {
    const raw = Platform.OS === 'web'
      ? localStorage.getItem(keyFor(mode))
      : await SecureStore.getItemAsync(keyFor(mode));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ModelPreference> | null;
    if (parsed && typeof parsed.id === 'string' && typeof parsed.name === 'string') {
      return { id: parsed.id, name: parsed.name };
    }
  } catch {
    // unreadable/corrupt — default model stays
  }
  return null;
}

export async function savePreferredModel(mode: PrefMode, pref: ModelPreference): Promise<void> {
  try {
    const raw = JSON.stringify(pref);
    if (Platform.OS === 'web') localStorage.setItem(keyFor(mode), raw);
    else await SecureStore.setItemAsync(keyFor(mode), raw);
  } catch {
    // preference persistence is best-effort
  }
}
