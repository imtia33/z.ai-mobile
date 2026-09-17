/**
 * UserMenu — the header's user bar (avatar + name + chevron-down) and its
 * popup.
 *
 * FORM (user directive): a compact user chip in ChatHeader's RIGHT cluster
 * that opens a HeroUI Native Popover anchored to the chip with exactly two
 * items:
 *   - Settings  (cog-outline) → opens the settings bottom sheet
 *   - Sign out  (logout)      → confirms, then signs out
 * Sign out is confirmed with a HeroUI Dialog (a bare second tap is not
 * acceptable). HeroUI's own radius tokens win — no custom borderRadius is
 * passed to any HeroUI component (Popover.Content / Dialog.Content / Button);
 * the only radii here are the chip's own pill shape and the avatar circle.
 *
 * SUBSTANCE:
 *   Settings → onOpenSettings() (the chat screen presents the settings sheet).
 *   Sign out → session helper signOut() (lib/session.tsx): calls
 *   api.signout() best-effort (GET /api/v1/auths/signout, R1), clears the
 *   stored token + auth method, re-boots into a guest session, then
 *   router.replace('/') re-runs the root session gate (app/index.tsx).
 */
import React, { useCallback, useState } from 'react';
import { Image, Pressable, Text, View, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Dialog, Popover } from 'heroui-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useSession } from '@/lib/session';

interface Props {
  /** Opens the settings sheet — wired by the chat screen. */
  onOpenSettings: () => void;
}

/** Header user chip → HeroUI Popover (Settings / Sign out) + confirm Dialog. */
export function UserMenu({ onOpenSettings }: Props) {
  const router = useRouter();
  const { user, signOut } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Theme-aware pair matching ChatHeader (dark-first).
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const surfaceColor = isDark ? '#1a1a1f' : '#f4f4f5';
  const dangerColor = '#ef4444';
  const accentColor = '#0d9fff';

  const displayName = user?.name && user.name.trim().length > 0 ? user.name : 'Account';

  const closeMenu = useCallback(() => setMenuOpen(false), []);

  const handleSettingsPress = useCallback(() => {
    closeMenu();
    onOpenSettings();
  }, [closeMenu, onOpenSettings]);

  const handleSignOutPress = useCallback(() => {
    closeMenu();
    setConfirmOpen(true);
  }, [closeMenu]);

  // signOut() (lib/session.tsx) already treats the api.signout() network call
  // as best-effort and clears the stored token + auth method. Navigation to
  // '/' re-runs the session gate, which decides (auth) vs (chat).
  const handleConfirmSignOut = useCallback(async () => {
    if (signingOut) return;
    setSigningOut(true);
    setConfirmOpen(false);
    try {
      await signOut();
    } catch {
      // Best-effort by directive — never block navigation on sign-out.
    }
    router.replace('/');
  }, [signingOut, signOut, router]);

  // R1 §4.1: profile_image_url is "/user.png" (relative) unless the user has
  // uploaded one — only http(s) URLs are renderable by <Image>; anything else
  // falls back to the account glyph tile (same rule as SettingsScreen's Avatar).
  const avatarUri = user?.profile_image_url;
  const isHttpAvatar = !!avatarUri && /^https?:\/\//.test(avatarUri);

  const avatar = isHttpAvatar ? (
    <Image
      source={{ uri: avatarUri }}
      alt={`${displayName} avatar`}
      style={{ width: 26, height: 26, borderRadius: 13 }}
    />
  ) : (
    <View
      style={{
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: isDark ? 'rgba(13,159,255,0.15)' : 'rgba(13,159,255,0.12)',
        borderWidth: 1,
        borderColor: isDark ? 'rgba(13,159,255,0.4)' : 'rgba(13,159,255,0.35)',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name="account-circle-outline" size={18} color={accentColor} />
    </View>
  );

  return (
    <View>
      <Popover isOpen={menuOpen} onOpenChange={setMenuOpen}>
        <Popover.Trigger>
          {/* No own onPress — Popover.Trigger injects the press handlers
              (double-handling would open+instantly close the popover). */}
          <Pressable
            hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              height: 36,
              paddingLeft: 5,
              paddingRight: 8,
              borderRadius: 18, // own chip pill shape — no HeroUI override
              backgroundColor: surfaceColor,
              opacity: pressed ? 0.7 : 1,
            })}
            accessibilityRole="button"
            accessibilityLabel="Account menu"
          >
            {avatar}
            <Text
              numberOfLines={1}
              style={{
                maxWidth: 90,
                fontSize: 13,
                fontWeight: '600',
                color: textColor,
                marginLeft: 6,
              }}
            >
              {displayName}
            </Text>
            <Icon name="chevron-down" size={16} color={mutedColor} style={{ marginLeft: 2 }} />
          </Pressable>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Overlay />
          <Popover.Content
            presentation="popover"
            placement="bottom"
            align="end"
            width={200}
            style={{ backgroundColor: surfaceColor }}
          >
            {/* Item 1 — Settings */}
            <Pressable
              onPress={handleSettingsPress}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                minHeight: 44,
                paddingHorizontal: 12,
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
                paddingHorizontal: 12,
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
          </Popover.Content>
        </Popover.Portal>
      </Popover>

      {/* Sign-out confirmation — HeroUI Dialog, controlled (no trigger part). */}
      <Dialog isOpen={confirmOpen} onOpenChange={setConfirmOpen}>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content>
            <Dialog.Title>Sign out</Dialog.Title>
            <Dialog.Description>
              Clear the stored session on this device? A guest session is re-minted automatically on next boot.
            </Dialog.Description>
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 16 }}>
              <Button variant="ghost" size="sm" onPress={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                size="sm"
                isDisabled={signingOut}
                onPress={() => void handleConfirmSignOut()}
              >
                Sign out
              </Button>
            </View>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog>
    </View>
  );
}
