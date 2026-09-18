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
import { Image, Pressable, Text, View, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useSession } from '@/lib/session';

interface Props {
  /** Opens the settings sheet — the screen closes the drawer first. */
  onOpenSettings: () => void;
}

export function DrawerUserBar({ onOpenSettings }: Props) {
  const router = useRouter();
  const { user, signOut } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const surfaceColor = isDark ? '#1a1a1f' : '#f4f4f5';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';
  const rowBg = isDark ? '#161619' : '#f4f4f5';
  const dangerColor = '#ef4444';
  const accentColor = '#0d9fff';

  const displayName = user?.name && user.name.trim().length > 0 ? user.name : 'Account';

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

  const avatar = isHttpAvatar ? (
    <Image
      source={{ uri: avatarUri }}
      alt={`${displayName} avatar`}
      style={{ width: 28, height: 28, borderRadius: 14 }}
    />
  ) : (
    <View
      style={{
        width: 28,
        height: 28,
        borderRadius: 14,
        backgroundColor: isDark ? 'rgba(13,159,255,0.15)' : 'rgba(13,159,255,0.12)',
        borderWidth: 1,
        borderColor: isDark ? 'rgba(13,159,255,0.4)' : 'rgba(13,159,255,0.35)',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="account-circle-outline" size={19} color={accentColor} />
    </View>
  );

  return (
    <View style={{ position: 'relative' }}>
      {/* Popup panel — IN-TREE (absolute inside the drawer Modal's window):
          either the menu (Settings / Sign out) or the sign-out confirm. */}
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
            borderRadius: 14,
            paddingVertical: 6,
            shadowColor: '#000',
            shadowOpacity: 0.35,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
          }}
        >
          {confirming ? (
            <>
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: '600',
                  color: textColor,
                  paddingHorizontal: 14,
                  paddingTop: 8,
                  paddingBottom: 2,
                }}
              >
                Sign out
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 18,
                  color: mutedColor,
                  paddingHorizontal: 14,
                  paddingBottom: 8,
                }}
              >
                Clear the stored session on this device? A guest session is re-minted automatically on next boot.
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingHorizontal: 10, paddingBottom: 6 }}>
                <Pressable
                  onPress={closeMenu}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel sign out"
                  style={({ pressed }) => ({
                    minHeight: 40,
                    paddingHorizontal: 16,
                    borderRadius: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: rowBg,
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
                    minHeight: 40,
                    paddingHorizontal: 16,
                    borderRadius: 10,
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
              {/* Item 1 — Settings */}
              <Pressable
                onPress={handleSettingsPress}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  minHeight: 44,
                  paddingHorizontal: 14,
                  opacity: pressed ? 0.6 : 1,
                })}
                accessibilityRole="button"
                accessibilityLabel="Settings"
              >
                <Icon name="cog-outline" size={18} color={textColor} />
                <Text style={{ fontSize: 14, fontWeight: '500', color: textColor, marginLeft: 10 }}>
                  Settings
                </Text>
              </Pressable>
              {/* Item 2 — Sign out */}
              <Pressable
                onPress={handleSignOutPress}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  minHeight: 44,
                  paddingHorizontal: 14,
                  paddingBottom: 4,
                  opacity: pressed ? 0.6 : 1,
                })}
                accessibilityRole="button"
                accessibilityLabel="Sign out"
              >
                <Icon name="logout" size={18} color={dangerColor} />
                <Text style={{ fontSize: 14, fontWeight: '500', color: dangerColor, marginLeft: 10 }}>
                  Sign out
                </Text>
              </Pressable>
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
        {avatar}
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
