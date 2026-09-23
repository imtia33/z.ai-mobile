/**
 * Settings — a REAL screen (user directive: "make it actual screen instead
 * of showing it in bottom sheet"). Renders the full ControlPanel content
 * (components/settings/SettingsScreen.tsx) inside the standard safe-area
 * container; the back button pops back to the chat (router.back()).
 *
 * `?tab=` deep-link (e.g. /(chat)/settings?tab=accounts from the drawer's
 * user menu "Add account" entry) pre-selects the pane; the screen validates
 * the id and falls back to 'profile'.
 */
import { SettingsScreen, type TabId } from '@/components/settings/SettingsScreen';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useLocalSearchParams } from 'expo-router';

export default function SettingsRoute() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return (
    <ScreenContainer>
      <SettingsScreen initialTab={tab as TabId | undefined} />
    </ScreenContainer>
  );
}
