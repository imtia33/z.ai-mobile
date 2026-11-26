/**
 * DrawerUserBar — the chat-history drawer FOOTER's user bar and its popup
 * (moved from the ChatHeader per the round-10 user directive).
 *
 * WHY NOT reuse the header's UserMenu (heroui Popover + Dialog): HeroUI
 * portals render into the PortalHost mounted at the app ROOT (sibling of the
 * app content inside HeroUINativeProvider) — this bar lives inside
 * ChatHistoryDrawer's full-window RN <Modal>, and on Android a Modal is a
 * native window ABOVE the root portal layer, so a portal popup would be
 * invisible/unreachable while the drawer is open. This component therefore
 * renders its popup IN-TREE (an absolute panel inside the same Modal
 * window) — guaranteed above the drawer on both platforms.
 *
 * DESIGN (heroui-native Menu example, rebuilt in-tree for the portal
 * constraint above): the popup mirrors the example's user-menu anatomy —
 * an avatar + name + email header block, a hairline separator, then menu
 * rows (muted leading icon + title, ≥44pt touch target) with the danger
 * variant for Sign out. The old popup was a bare two-row strip with no
 * identity block, hairlines, or sectioning — it read as a generic context
 * menu rather than an account menu.
 *
 * Same two items as the old header popup:
 *   - Settings (cog-outline) → onOpenSettings() — the screen closes the
 *     drawer, then presents the settings sheet above the base screen.
 *   - Sign out (logout, red) → INLINE confirm step (the portal Dialog is
 *     replaced by a second panel state — same "confirm before sign out"
 *     contract), then session signOut() + router.replace('/').
 *
 * ACCOUNTS SECTION (user directive, multi-account round): the popup lists
 * every registered z.ai account (lib/accounts.ts) between the identity block
 * and the menu items — tapping a row calls switchAccount() (token swap, no
 * re-login) and closes the drawer; the ACTIVE row carries a check chip and a
 * "Add account" row deep-links to Settings › Accounts where the Google-prep
 * add-account dialog lives. Stale (expired-token) rows offer re-login.
 *
 * Visuals reuse the header chip language: avatar tile + name + chevron,
 * depth-2 popup card, danger-red sign out. Every string sits in <Text>
 * (RULES.md §6); touch targets ≥44pt.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Switch } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { listAccounts, getAccountToken, type AccountProfile } from '@/lib/accounts';
import { resolveAvatarSource } from '@/lib/avatar';
import { showErrorToast, showToast } from '@/lib/toast';
import { useSession } from '@/lib/session';
import { useAppTheme } from '@/lib/theme';
import { theme, dropdownShadowStyle, alpha, type ColorPalette } from '@/constants/tokens';
// [W73 mobile port] the usage widget + dashboard surface (Windows W69/W73
// parity — the fixed response shapes).
import {
  fetchSubscription,
  fetchFeatureQuotaSummary,
  fetchPlanUsage,
  pickAgentModeCredits,
  pickFiveHourLimit,
  pickWeeklyLimit,
  limitRemainingPercent,
  formatResetTime,
  type FeatureQuotaItem,
  type PlanLimit,
} from '@/lib/usage-api';

/** Avatar <Image> sources resolve through lib/avatar.ts — the shared
 *  authenticated resolver. Absolute OAuth-provider URLs pass through; the
 *  relative z.ai file paths are COOKIE-gated (R6 §5 L122, Bearer-only →
 *  401), so the session JWT from the user response rides along as
 *  `Cookie: token=…` + `Authorization: Bearer` headers (see lib/avatar.ts
 *  for the full evidence trail). "/user.png"/empty/no-token → glyph. */

interface Props {
  /** Opens the settings sheet — the screen closes the drawer first. */
  onOpenSettings: () => void;
  /** Deep-link to Settings › Accounts (add-account + re-auth live there).
   * Falls back to onOpenSettings when absent. */
  onOpenAccounts?: () => void;
  /** Closes the drawer (after a successful switch — the drawer list behind
   * belongs to the PREVIOUS account until its next present()). */
  onCloseDrawer?: () => void;
}

/** HeroUI Menu.Item anatomy: muted leading icon + title, ≥44pt row.
 *  MODULE SCOPE on purpose (react-hooks/static-components): defining it
 *  inside DrawerUserBar created a new component identity every render —
 *  the parent now passes its resolved palette in via `c`. */
function MenuItem({
  icon,
  label,
  danger = false,
  onPress,
  disabled = false,
  c,
}: {
  icon: string;
  label: string;
  danger?: boolean;
  onPress: () => void;
  disabled?: boolean;
  c: ColorPalette;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 44,
        paddingHorizontal: 14,
        paddingVertical: 10,
        opacity: disabled ? 0.5 : pressed ? 0.55 : 1,
      })}
    >
      <View
        style={{
          width: 30,
          height: 30,
          borderRadius: 15,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: danger ? c.dangerSoft : c.surfaceSecondary,
        }}
      >
        <Icon name={icon} size={16} color={danger ? c.danger : c.muted} />
      </View>
      <Text
        style={{
          fontSize: 14,
          fontWeight: '500',
          color: danger ? c.danger : c.foreground,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function DrawerUserBar({ onOpenSettings, onOpenAccounts, onCloseDrawer }: Props) {
  const router = useRouter();
  const { user, token, signOut, switchAccount } = useSession();
  // The theme context IS the effective scheme (Appearance override applied
  // at the root) — the popup repaints with the switch flip automatically.
  const { isDark, setPref } = useAppTheme();

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // Registered accounts (multi-account) — loaded when the popup opens and
  // re-loaded when the active user changes (a switch swaps the check chip).
  const [accounts, setAccounts] = useState<AccountProfile[]>([]);
  // Per-account stored JWTs — a relative-path account avatar can only be
  // fetched with THAT account's token (files are per-user server-side).
  const [accountTokens, setAccountTokens] = useState<Record<string, string | null>>({});
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  // [W73] Usage-remaining snapshot (the web sidebar's user-menu widget —
  // Windows W69/W73 parity): loaded when the popup opens; all failures
  // degrade to null rows (the section simply hides, the web's pattern).
  interface UsageSnapshot {
    free: boolean;
    level: string | null;
    credits: FeatureQuotaItem | null;
    fiveHour: PlanLimit | undefined;
    weekly: PlanLimit | undefined;
  }
  const [usageSnapshot, setUsageSnapshot] = useState<UsageSnapshot | null>(null);
  useEffect(() => {
    if (!menuOpen || !user) return;
    let cancelled = false;
    void (async () => {
      const [sub, quota] = await Promise.all([fetchSubscription(), fetchFeatureQuotaSummary()]);
      if (cancelled) return;
      const team =
        sub?.planType === 'team' && sub.organizationId && sub.projectId
          ? { org_id: sub.organizationId, project_id: sub.projectId }
          : undefined;
      const planUsage = await fetchPlanUsage(team);
      if (cancelled) return;
      const free = !!sub && sub.planType === 'personal' && String(sub.level ?? '').toLowerCase() === 'free';
      const credits = pickAgentModeCredits(quota.items) ?? null;
      const limits = planUsage?.limits;
      const snap = {
        free,
        level: sub?.level ?? null,
        credits,
        fiveHour: pickFiveHourLimit(limits),
        weekly: pickWeeklyLimit(limits),
      };
      if (!sub && !credits && !snap.fiveHour && !snap.weekly) {
        setUsageSnapshot(null);
        return;
      }
      setUsageSnapshot(snap);
    })();
    return () => {
      cancelled = true;
    };
  }, [menuOpen, user]);

  useEffect(() => {
    if (!menuOpen) return;
    let cancelled = false;
    listAccounts()
      .then(async (list) => {
        if (cancelled) return;
        setAccounts(list);
        const tokens: Record<string, string | null> = {};
        await Promise.all(
          list.map(async (a) => {
            tokens[a.userId] = await getAccountToken(a.userId).catch(() => null);
          }),
        );
        if (!cancelled) setAccountTokens(tokens);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [menuOpen, user?.id]);

  // Token-anchored role colors (was isDark hex/rgba ternaries) — see the
  // note at useAppTheme: the theme context IS the effective scheme.
  const c = theme(isDark ? 'dark' : 'light');

  const textColor = c.foreground;
  const mutedColor = c.muted;
  const surfaceColor = c.overlay;
  const borderColor = c.border;
  const separatorColor = c.separator;
  const dangerColor = c.danger;
  const accentColor = c.chatAccent;

  const displayName = user?.name && user.name.trim().length > 0 ? user.name : 'Account';
  const subtitle = user?.email && user.email.trim().length > 0 ? user.email : 'z.ai account';

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setConfirming(false);
  }, []);

  const handleSettingsPress = useCallback(() => {
    closeMenu();
    onOpenSettings();
  }, [closeMenu, onOpenSettings]);

  // [W73] Usage dashboard — the web's usage-card "Usage" button: the
  // full-screen dashboard (tokens today/MTD, the 7/30-day model chart,
  // trial quotas). Closes the menu + drawer, then pushes the route.
  const handleUsagePress = useCallback(() => {
    closeMenu();
    onCloseDrawer?.();
    router.push('/(chat)/usage');
  }, [closeMenu, onCloseDrawer, router]);

  const handleSignOutPress = useCallback(() => {
    setConfirming(true); // inline confirm — second tap never signs out directly
  }, []);

  // Seamless switch (user directive): tap a row → token swap, no re-login.
  // The drawer closes on success — its list still belongs to the previous
  // account until the next present(). Stale rows route to re-auth instead.
  const handleSwitchAccount = useCallback(
    async (account: AccountProfile) => {
      if (switchingId) return;
      if (user && account.userId === user.id) {
        closeMenu();
        return;
      }
      if (account.staleAt) {
        closeMenu();
        if (onOpenAccounts) {
          Alert.alert(
            'Re-login required',
            `${account.name || 'This account'} needs to sign in again.`,
            [{ text: 'Cancel' }, { text: 'Open Settings', onPress: onOpenAccounts }],
          );
        } else {
          Alert.alert('Re-login required', `${account.name || 'This account'} needs to sign in again.`);
        }
        return;
      }
      setSwitchingId(account.userId);
      try {
        const session = await switchAccount(account.userId);
        if (session) {
          closeMenu();
          onCloseDrawer?.();
          showToast({ variant: 'success', label: `Switched to ${session.name || account.name}` });
        } else {
          showToast({
            variant: 'warning',
            label: `Could not switch to ${account.name}`,
            description: 'Re-login required for this account.',
          });
        }
      } catch (err) {
        showErrorToast(err, `Could not switch to ${account.name}`);
      } finally {
        setSwitchingId(null);
      }
    },
    [switchingId, user, switchAccount, closeMenu, onCloseDrawer, onOpenAccounts],
  );

  const handleAddAccountPress = useCallback(() => {
    closeMenu();
    if (onOpenAccounts) onOpenAccounts();
    else onOpenSettings();
  }, [closeMenu, onOpenAccounts, onOpenSettings]);

  const handleConfirmSignOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    closeMenu();
    try {
      // session signOut() is best-effort by contract (clears token + auth
      // method, re-boots a guest session) — never block navigation.
      await signOut();
    } catch {
      // ignore — navigation proceeds regardless
    }
    router.replace('/');
  }, [signingOut, signOut, router, closeMenu]);

  // R1 §4.1 + OAuth avatar parity (user: "web uses to show actual oauth2
  // provider identity avatar icon but we dont show it in the mobile app"):
  // the avatar now loads AUTHENTICATED — the session JWT from the user data
  // response authenticates the cookie-gated files endpoint via Image
  // headers; only "/user.png"/empty/no-token falls back to the glyph.
  const avatarSource = resolveAvatarSource(user?.profile_image_url, token);

  const renderAvatar = (size: number) =>
    avatarSource ? (
      <Image
        source={avatarSource}
        alt={`${displayName} avatar`}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    ) : (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: c.elements.itemBackgroundAccent,
          borderWidth: 1,
          borderColor: alpha.chatAccent[40],
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="account-circle-outline" size={size * 0.68} color={accentColor} />
      </View>
    );

  /** Mini avatar for account rows — the same authenticated rule as the
   *  identity avatar, but with THAT account's stored JWT (files are
   *  per-user server-side, so the active token cannot fetch them). */
  const renderAccountAvatar = (account: AccountProfile, size: number) => {
    const accountAvatarSource = resolveAvatarSource(
      account.avatar,
      accountTokens[account.userId] ?? null,
    );
    return accountAvatarSource ? (
      <Image
        source={accountAvatarSource}
        alt={`${account.name || 'Account'} avatar`}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    ) : (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: c.surfaceSecondary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: size * 0.42, fontWeight: '700', color: mutedColor }}>
          {(account.name || 'A').charAt(0).toUpperCase()}
        </Text>
      </View>
    );
  };

  /** HeroUI Menu.Item anatomy — rendered via the module-scope MenuItem
   *  (see top of file); the palette is threaded so it stays scheme-aware. */

  return (
    <View style={{ position: 'relative' }}>
      {/* Popup panel — IN-TREE (absolute inside the drawer Modal's window):
          either the account menu or the sign-out confirm. */}
      {menuOpen && (
        <View
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: 60,
            zIndex: 10,
            ...dropdownShadowStyle(isDark ? 'dark' : 'light'),
            elevation: 10,
            backgroundColor: surfaceColor,
            borderWidth: 1,
            borderColor,
            borderRadius: 18,
            overflow: 'hidden',
          }}
        >
          {confirming ? (
            <>
              {/* Confirm state — same card, HeroUI alert-style content */}
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: '600',
                  color: textColor,
                  paddingHorizontal: 16,
                  paddingTop: 14,
                }}
              >
                Sign out
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  color: mutedColor,
                  paddingHorizontal: 16,
                  paddingTop: 4,
                  paddingBottom: 14,
                }}
              >
                Clear the stored session on this device? A guest session is re-minted automatically on next boot.
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingBottom: 12 }}>
                <Pressable
                  onPress={closeMenu}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel sign out"
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 40,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: c.surfaceSecondary,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text style={{ fontSize: 14, fontWeight: '600', color: textColor }}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={() => void handleConfirmSignOut()}
                  disabled={signingOut}
                  accessibilityRole="button"
                  accessibilityLabel="Confirm sign out"
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 40,
                    borderRadius: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: dangerColor,
                    opacity: signingOut ? 0.5 : pressed ? 0.8 : 1,
                  })}
                >
                  <Text style={{ fontSize: 14, fontWeight: '600', color: c.dangerForeground }}>
                    {signingOut ? 'Signing out…' : 'Sign out'}
                  </Text>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              {/* Identity block — the example's user-menu header
                  (Avatar + name + email), then a hairline, then items. */}
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 14,
                  paddingTop: 14,
                  paddingBottom: 12,
                }}
              >
                {renderAvatar(40)}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 15, fontWeight: '600', color: textColor }}
                  >
                    {displayName}
                  </Text>
                  <Text numberOfLines={1} style={{ fontSize: 12, color: mutedColor, marginTop: 1 }}>
                    {subtitle}
                  </Text>
                </View>
              </View>
              <View style={{ height: 1, backgroundColor: separatorColor }} />
              {/* Accounts section — every registered z.ai account on this
                  device; tap = seamless switch (token swap, no re-login).
                  Capped + scrollable so a long list cannot push the menu
                  items off-screen. */}
              <View style={{ maxHeight: 216 }}>
                <ScrollView nestedScrollEnabled={true}>
                  {/* [W73] the usage section header — gated by the snapshot
                      (not the accounts list). */}
                  {usageSnapshot ? (
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: mutedColor,
                        letterSpacing: 0.6,
                        paddingHorizontal: 14,
                        paddingTop: 10,
                        paddingBottom: 2,
                      }}
                    >
                      USAGE REMAINING
                    </Text>
                  ) : null}
                  {usageSnapshot ? (
                    <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 8 }}>
                      {usageSnapshot.free ? (
                        <>
                          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                            <Text style={{ fontSize: 13, fontWeight: '500', color: textColor }}>Free</Text>
                            <Pressable
                              onPress={() => void Linking.openURL('https://chat.z.ai/subscribe/plans')}
                              accessibilityRole="button"
                              accessibilityLabel="Upgrade plan"
                              style={{
                                minHeight: 24,
                                paddingLeft: 10,
                                paddingRight: 10,
                                borderRadius: 12,
                                backgroundColor: accentColor,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Text style={{ fontSize: 11.5, fontWeight: '600', color: '#fff' }}>Upgrade</Text>
                            </Pressable>
                          </View>
                          {usageSnapshot.credits ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                              <Text style={{ fontSize: 13, fontWeight: '500', color: textColor }}>Credits</Text>
                              <Text style={{ fontSize: 12, color: mutedColor, fontVariant: ['tabular-nums'] as const }}>
                                {usageSnapshot.credits.remaining} {usageSnapshot.credits.remaining === 1 ? 'use' : 'uses'}
                              </Text>
                            </View>
                          ) : null}
                        </>
                      ) : (
                        <>
                          {[usageSnapshot.fiveHour, usageSnapshot.weekly].map((limit, i) =>
                            limit && limitRemainingPercent(limit) != null ? (
                              <View
                                key={limit.type + String(i)}
                                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
                              >
                                <Text style={{ fontSize: 13, fontWeight: '500', color: textColor }}>
                                  {i === 0 ? '5 hours' : 'Weekly'}
                                </Text>
                                <Text style={{ fontSize: 12, color: mutedColor, fontVariant: ['tabular-nums'] as const }}>
                                  {limitRemainingPercent(limit)}%{formatResetTime(limit) ? ` · ${formatResetTime(limit)}` : ''}
                                </Text>
                              </View>
                            ) : null,
                          )}
                        </>
                      )}
                    </View>
                  ) : null}
                  {accounts.length > 0 ? (
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: mutedColor,
                        letterSpacing: 0.6,
                        paddingLeft: 14,
                        paddingTop: 10,
                        paddingBottom: 2,
                      }}
                    >
                      ACCOUNTS
                    </Text>
                  ) : null}
                  {accounts.map((account) => {
                    const isActive = !!user && account.userId === user.id;
                    return (
                      <Pressable
                        key={account.userId}
                        onPress={() => void handleSwitchAccount(account)}
                        disabled={switchingId === account.userId}
                        accessibilityRole="button"
                        accessibilityLabel={`Switch to ${account.name || 'account'}`}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 12,
                          minHeight: 48,
                          paddingHorizontal: 14,
                          paddingVertical: 8,
                          opacity:
                            switchingId === account.userId ? 0.5 : pressed ? 0.55 : 1,
                        })}
                      >
                        {renderAccountAvatar(account, 30)}
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            numberOfLines={1}
                            style={{
                              fontSize: 14,
                              fontWeight: '500',
                              color: account.staleAt ? mutedColor : textColor,
                            }}
                          >
                            {account.name || 'Account'}
                          </Text>
                          <Text numberOfLines={1} style={{ fontSize: 11, color: mutedColor, marginTop: 1 }}>
                            {account.staleAt ? 'Re-login required' : account.email || account.userId}
                          </Text>
                        </View>
                        {switchingId === account.userId ? (
                          <ActivityIndicator size="small" color={accentColor} />
                        ) : isActive ? (
                          <Icon name="check-circle" size={18} color={accentColor} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                  {/* Add account — deep-links to Settings › Accounts where
                      the Google-prep add-account dialog lives. */}
                  <Pressable
                    onPress={handleAddAccountPress}
                    accessibilityRole="button"
                    accessibilityLabel="Add account"
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      minHeight: 48,
                      paddingHorizontal: 14,
                      paddingVertical: 8,
                      opacity: pressed ? 0.55 : 1,
                    })}
                  >
                    <View
                      style={{
                        width: 30,
                        height: 30,
                        borderRadius: 15,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: c.surfaceSecondary,
                      }}
                    >
                      <Icon name="account-plus-outline" size={16} color={accentColor} />
                    </View>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: accentColor }}>
                      Add account
                    </Text>
                  </Pressable>
                </ScrollView>
              </View>
              <View style={{ height: 1, backgroundColor: separatorColor }} />
              <View style={{ paddingVertical: 6 }}>
                {/* [W73] Item 0 — Usage dashboard (the web's usage-card
                    "Usage" button — the full dashboard screen). */}
                <MenuItem icon="chart-bar" label="Usage dashboard" onPress={handleUsagePress} c={c} />
                {/* Item 1 — Settings */}
                <MenuItem icon="cog-outline" label="Settings" onPress={handleSettingsPress} c={c} />
                {/* Item 2 — Dark mode (HeroUI Switch — user directive: the
                    heroui example's switch variant in the user menu). Flip
                    drives the Appearance override at the app root. When the
                    stored pref is 'system' the switch mirrors the OS until
                    the user flips it (then it pins dark/light). */}
                <Pressable
                  onPress={() => setPref(isDark ? 'light' : 'dark')}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: isDark }}
                  accessibilityLabel="Dark mode"
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    minHeight: 44,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    opacity: pressed ? 0.55 : 1,
                  })}
                >
                  <View
                    style={{
                      width: 30,
                      height: 30,
                      borderRadius: 15,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: c.surfaceSecondary,
                    }}
                  >
                    <Icon
                      name="theme-light-dark"
                      size={16}
                      color={mutedColor}
                    />
                  </View>
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: '500',
                      color: textColor,
                      flex: 1,
                    }}
                  >
                    Dark mode
                  </Text>
                  <Switch isSelected={isDark} onSelectedChange={(v) => setPref(v ? 'dark' : 'light')} />
                </Pressable>
                {/* Item 3 — Sign out (danger variant) */}
                <MenuItem
                  icon="logout"
                  label="Sign out"
                  danger
                  onPress={handleSignOutPress}
                  c={c}
                />
              </View>
            </>
          )}
        </View>
      )}

      {/* Footer trigger — avatar + name + chevron (the old header chip,
          full-width for the drawer footer) */}
      <Pressable
        onPress={() => {
          if (menuOpen) {
            closeMenu();
          } else {
            setConfirming(false);
            setMenuOpen(true);
          }
        }}
        accessibilityRole="button"
        accessibilityLabel="Account menu"
        accessibilityState={{ expanded: menuOpen }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 48,
          marginTop: 8,
          paddingTop: 8,
          paddingHorizontal: 4,
          borderTopWidth: 1,
          borderTopColor: borderColor,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        {renderAvatar(28)}
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: textColor }}>
            {displayName}
          </Text>
          {/* The user's EMAIL (user directive — the old literal
              "Account · Settings · Sign out" read like a raw i18n key). */}
          <Text numberOfLines={1} style={{ fontSize: 11, color: mutedColor, marginTop: 1 }}>
            {subtitle}
          </Text>
        </View>
        <Icon name={menuOpen ? 'chevron-down' : 'chevron-up'} size={18} color={mutedColor} />
      </Pressable>
    </View>
  );
}
