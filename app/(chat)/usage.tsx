/**
 * Usage dashboard route — [W73] the web's SettingsDashboardPage on mobile:
 * the full-screen usage surface (Tokens used today / Total tokens used,
 * the 7/30-day per-model chart, Daily Trial Quota, plan meters). Reached
 * from the drawer user menu's "Usage dashboard" row (the web's usage-card
 * "Usage" button). Back pops to the chat (router.back() — the settings
 * screen pattern).
 */
import { UsageDashboardScreen } from '@/components/dashboard/UsageDashboardScreen';
import { ScreenContainer } from '@/components/ScreenContainer';

export default function UsageRoute() {
  return (
    <ScreenContainer>
      <UsageDashboardScreen />
    </ScreenContainer>
  );
}
