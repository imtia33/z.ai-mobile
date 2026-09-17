/**
 * Settings route — wraps SettingsScreen (the @settings ControlPanel port) in
 * the standard ScreenContainer (RULES.md: StatusBar + SafeAreaView structure).
 *
 * Reachable via router.push('/(chat)/settings') — the (chat) Tabs navigator
 * auto-registers child routes, so no _layout change is required. Integration:
 * wire ChatHeader's onMenuPress (currently a no-op in app/(chat)/index.tsx)
 * to this route — mirrors Amplify's UserDropdown → "Settings" menu item.
 */
import { ScreenContainer } from '@/components/ScreenContainer';
import { SettingsScreen } from '@/components/settings/SettingsScreen';

export default function Settings() {
  return (
    <ScreenContainer>
      <SettingsScreen />
    </ScreenContainer>
  );
}
