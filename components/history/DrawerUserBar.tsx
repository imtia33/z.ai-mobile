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
 * Visuals reuse the header chip language: avatar tile + name + chevron,
 * depth-2 popup card, danger-red sign out. Every string sits in <Text>
 * (RULES.md §6); touch targets ≥44pt.
 */
import React, { useCallback, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Switch } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useSession } from '@/lib/session';
import { useAppTheme } from '@/lib/theme';

interface Props {
  /** Opens the settings sheet — the screen closes the drawer first. */
  onOpenSettings: () => void;
}

export function DrawerUserBar({ onOpenSettings }: Props) {
  const router = useRouter();
  const { user, signOut } = useSession();
  // The theme context IS the effective scheme (Appearance override applied
  // at the root) — the popup repaints with the switch flip automatically.
  const { isDark, setPref } = useAppTheme();

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const surfaceColor = isDark ? '#1a1a1f' : '#ffffff';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const separatorColor = isDark ? '#26262c' : '#ececf0';
  const dangerSoftBg = isDark ? 'rgba(239,68,68,0.12)' : 'rgba(239,68,68,0.08)';
  const dangerColor = '#ef4444';
  const accentColor = '#0d9fff';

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

  const handleSignOutPress = useCallback(() => {
    setConfirming(true); // inline confirm — second tap never signs out directly
  }, []);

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

  // R1 §4.1: only http(s) profile URLs are renderable by <Image>; the rest
  // falls back to the account glyph tile (same rule as SettingsScreen).
  const avatarUri = user?.profile_image_url;
  const isHttpAvatar = !!avatarUri && /^https?:\/\//.test(avatarUri);

  const renderAvatar = (size: number) =>
    isHttpAvatar ? (
      <Image
        source={{ uri: avatarUri }}
        alt={`${displayName} avatar`}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    ) : (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: isDark ? 'rgba(13,159,255,0.15)' : 'rgba(13,159,255,0.12)',
          borderWidth: 1,
          borderColor: isDark ? 'rgba(13,159,255,0.4)' : 'rgba(13,159,255,0.35)',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="account-circle-outline" size={size * 0.68} color={accentColor} />
      </View>
    );

  /** HeroUI Menu.Item anatomy: muted leading icon + title, ≥44pt row. */
  const MenuItem = ({
    icon,
    label,
    danger = false,
    onPress,
    disabled = false,
  }: {
    icon: string;
    label: string;
    danger?: boolean;
    onPress: () => void;
    disabled?: boolean;
  }) => (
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
          backgroundColor: danger ? dangerSoftBg : isDark ? '#24242c' : '#f0f0f2',
        }}
      >
        <Icon name={icon} size={16} color={danger ? dangerColor : mutedColor} />
      </View>
      <Text
        style={{
          fontSize: 14,
          fontWeight: '500',
          color: danger ? dangerColor : textColor,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );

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
            elevation: 10,
            backgroundColor: surfaceColor,
            borderWidth: 1,
            borderColor,
            borderRadius: 18,
            overflow: 'hidden',
            shadowColor: '#000',
            shadowOpacity: 0.35,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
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
                    backgroundColor: isDark ? '#24242c' : '#f4f4f5',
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
                  <Text style={{ fontSize: 14, fontWeight: '600', color: '#ffffff' }}>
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
              <View style={{ paddingVertical: 6 }}>
                {/* Item 1 — Settings */}
                <MenuItem icon="cog-outline" label="Settings" onPress={handleSettingsPress} />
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
                      backgroundColor: isDark ? '#24242c' : '#f0f0f2',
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
          <Text numberOfLines={1} style={{ fontSize: 11, color: mutedColor, marginTop: 1 }}>
            Account · Settings · Sign out
          </Text>
        </View>
        <Icon name={menuOpen ? 'chevron-down' : 'chevron-up'} size={18} color={mutedColor} />
      </Pressable>
    </View>
  );
}
