/**
 * Settings — a REAL screen (user directive: "make it actual screen instead
 * of showing it in bottom sheet"). Renders the full ControlPanel content
 * (components/settings/SettingsScreen.tsx) inside the standard safe-area
 * container; the back button pops back to the chat (router.back()).
 */
import { SettingsScreen } from '@/components/settings/SettingsScreen';
import { ScreenContainer } from '@/components/ScreenContainer';

export default function SettingsRoute() {
  return (
    <ScreenContainer>
      <SettingsScreen />
    </ScreenContainer>
  );
}
