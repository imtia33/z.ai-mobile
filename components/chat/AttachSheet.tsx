/**
 * AttachSheet — the "+" button's bottom sheet (user directive).
 * Four options: Camera, Photos, Files, Paste from clipboard — ALL REAL
 * (Task 39-3, user: "file upload, are you handling it?").
 *   Photos → expo-image-picker library (multi-select, quality 0.8)
 *   Camera → expo-image-picker camera (quality 0.8)
 *   Files  → expo-document-picker (multiple, copyToCacheDirectory)
 *   Paste  → expo-clipboard image read (W13-F3 paste→attachments, RN
 *           adaptation — desktop 8f74b47 parity; an RN paste event cannot
 *           carry files, so the clipboard IMAGE is read on demand and
 *           minted into a cache-file PickedAsset by lib/files)
 *
 * Native modules are NOT in the current dev build — every launch goes
 * through lib/native-caps guards + try/catch; when a guard trips the user
 * gets the "Update the app (rebuild)" toast and the app never crashes.
 * Picked assets flow up via onAssets (PickedAsset[]) — the chat screen owns
 * chips + upload state.
 *
 * Per Rule 4.5: @expo/ui community BottomSheet, NEVER HeroUI.
 * DESIGN (heroui-native example ideology, rebuilt on @expo/ui): the old
 * build pinned snapPoints={['70%']} so even three rows opened a 70%-tall
 * wall. The HeroUI example's "basic bottom sheet" hugs its content instead
 * — no snapPoints → enableDynamicSizing (fitToContents) measures the view
 * and the sheet opens exactly as tall as the menu. Visual anatomy follows
 * the example's grouped list: title + description header, one rounded
 * bordered card, hairline-separated rows, 44px rounded icon tiles,
 * generous bottom padding.
 */
import { alpha, resolveScheme, theme } from '@/constants/tokens';
import { getClipboard, getDocumentPicker, getImagePicker } from '@/lib/native-caps';
import { pickedAssetFromClipboardImage, type PickedAsset } from '@/lib/files';
import { showToast } from '@/lib/toast';
import {
    BottomSheetModal,
    BottomSheetView,
    type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import { Pressable, Text, useColorScheme, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

export type AttachSource = 'camera' | 'photos' | 'files' | 'clipboard';

export interface AttachSheetRef extends BottomSheetMethods {}

interface Props {
  /** Real picker results (uri/name/mimeType/size) flow to the chat screen. */
  onAssets: (assets: PickedAsset[]) => void;
}

const OPTIONS: Array<{
  id: AttachSource;
  icon: string;
  label: string;
  description: string;
}> = [
  { id: 'camera', icon: 'camera-outline', label: 'Camera', description: 'Take a new photo' },
  { id: 'photos', icon: 'image-multiple-outline', label: 'Photos', description: 'Choose from your library' },
  { id: 'files', icon: 'file-document-outline', label: 'Files', description: 'Documents and other files' },
  // [W13-F3 RN adaptation] desktop 8f74b47 paste→attachments parity: the
  // clipboard IMAGE rides the same pipeline (P-06 #89 / P-17 §6d).
  { id: 'clipboard', icon: 'clipboard-outline', label: 'Paste from clipboard', description: 'Attach an image copied to the clipboard' },
];

/** The dev-build toast (native modules not linked yet — lib/native-caps). */
const showRebuildToast = () =>
  showToast({
    variant: 'warning',
    label: 'Attachments unavailable',
    description: 'Update the app (rebuild) to enable attachments.',
  });

export const AttachSheet = forwardRef<AttachSheetRef, Props>(({ onAssets }, ref) => {
  const sheetRef = useRef<BottomSheetMethods>(null);
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);

  const textColor = c.foreground;
  const mutedColor = c.muted;
  const cardBg = c.surface;
  const separatorColor = c.elements.dividerColor;

  useImperativeHandle(ref, () => ({
    present: () => sheetRef.current?.present(),
    close: () => sheetRef.current?.close(),
    dismiss: () => sheetRef.current?.dismiss(),
    expand: () => sheetRef.current?.expand(),
    collapse: () => sheetRef.current?.collapse(),
    snapToIndex: (i: number) => sheetRef.current?.snapToIndex(i),
    snapToPosition: (p: string | number) => sheetRef.current?.snapToPosition(p),
    forceClose: () => sheetRef.current?.forceClose(),
  }));

  const pickPhotos = useCallback(async () => {
    const picker = getImagePicker();
    if (!picker) {
      showRebuildToast();
      return;
    }
    try {
      const result = await picker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 0.8,
      });
      if (result.canceled) return;
      const assets: PickedAsset[] = result.assets.map((a, i) => ({
        uri: a.uri,
        name: a.fileName || `photo_${Date.now()}${i > 0 ? `_${i}` : ''}.jpg`,
        mimeType: a.mimeType || 'image/jpeg',
        size: a.fileSize ?? 0,
        kind: 'image',
      }));
      if (assets.length > 0) onAssets(assets);
    } catch (e) {
      // Native module missing on this build (or picker crash) — degrade.
      console.warn('[attach] photo picker failed:', e);
      showRebuildToast();
    }
  }, [onAssets]);

  const pickCamera = useCallback(async () => {
    const picker = getImagePicker();
    if (!picker) {
      showRebuildToast();
      return;
    }
    try {
      const result = await picker.launchCameraAsync({ quality: 0.8 });
      if (result.canceled) return;
      const assets: PickedAsset[] = result.assets.map((a, i) => ({
        uri: a.uri,
        name: a.fileName || `camera_${Date.now()}${i > 0 ? `_${i}` : ''}.jpg`,
        mimeType: a.mimeType || 'image/jpeg',
        size: a.fileSize ?? 0,
        kind: 'image',
      }));
      if (assets.length > 0) onAssets(assets);
    } catch (e) {
      console.warn('[attach] camera failed:', e);
      showRebuildToast();
    }
  }, [onAssets]);

  const pickFiles = useCallback(async () => {
    const picker = getDocumentPicker();
    if (!picker) {
      showRebuildToast();
      return;
    }
    try {
      const result = await picker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const assets: PickedAsset[] = result.assets.map((a) => ({
        uri: a.uri,
        name: a.name || a.uri.split('/').pop() || `file_${Date.now()}`,
        mimeType: a.mimeType || 'application/octet-stream',
        size: a.size ?? 0,
        kind: 'file',
      }));
      if (assets.length > 0) onAssets(assets);
    } catch (e) {
      console.warn('[attach] document picker failed:', e);
      showRebuildToast();
    }
  }, [onAssets]);

  /* [W13-F3 RN adaptation] Read the clipboard IMAGE and mint it as a
   * cache-file PickedAsset (lib/files pickedAssetFromClipboardImage —
   * expo-clipboard getImageAsync + expo-file-system base64 write). Same
   * pipeline as the pickers: identical chips, uploads, 10-file/50 MB
   * guards. Distinguishes "module missing" (rebuild toast, native-caps
   * contract) from "no image" (a plain hint toast). */
  const pickClipboardImage = useCallback(async () => {
    if (!getClipboard()) {
      showRebuildToast();
      return;
    }
    const asset = await pickedAssetFromClipboardImage();
    if (!asset) {
      showToast({
        variant: 'default',
        label: 'No image in clipboard',
        description: 'Copy an image first, then try Paste from clipboard.',
      });
      return;
    }
    onAssets([asset]);
  }, [onAssets]);

  const handlePick = useCallback(
    (source: AttachSource) => {
      sheetRef.current?.close();
      if (source === 'photos') void pickPhotos();
      else if (source === 'camera') void pickCamera();
      else if (source === 'clipboard') void pickClipboardImage();
      else void pickFiles();
    },
    [pickPhotos, pickCamera, pickFiles, pickClipboardImage],
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose={true}
      backgroundStyle={{ backgroundColor: c.overlay }}
    >
      <BottomSheetView style={{ width: '100%', paddingHorizontal: 16, paddingBottom: 28, paddingTop: 4 }}>
        {/* Header — HeroUI BottomSheet.Title/Description anatomy */}
        <View style={{ marginBottom: 14 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: textColor }}>
            Add to chat
          </Text>
          <Text style={{ fontSize: 13, color: mutedColor, marginTop: 3 }}>
            Attach content to your message
          </Text>
        </View>

        {/* Grouped menu card — one rounded container, hairline-separated rows
            (the example's menu-in-sheet look, rebuilt with raw RN views) */}
        <View
          style={{
            borderRadius: 20,
            borderWidth: 1,
            borderColor: separatorColor,
            backgroundColor: cardBg,
            overflow: 'hidden',
          }}
        >
          {OPTIONS.map((opt, index) => (
            <React.Fragment key={opt.id}>
              {index > 0 && (
                <View
                  style={{
                    height: 1,
                    backgroundColor: separatorColor,
                    marginStart: 72,
                  }}
                />
              )}
              <Pressable
                onPress={() => handlePick(opt.id)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 14,
                  padding: 14,
                  opacity: pressed ? 0.55 : 1,
                })}
                accessibilityRole="button"
                accessibilityLabel={opt.label}
              >
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: alpha.chatAccent[10],
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Icon name={opt.icon} size={21} color={c.chatAccent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: textColor }}>
                    {opt.label}
                  </Text>
                  <Text style={{ fontSize: 12, color: mutedColor, marginTop: 1 }}>
                    {opt.description}
                  </Text>
                </View>
                <Icon name="chevron-right" size={18} color={mutedColor} />
              </Pressable>
            </React.Fragment>
          ))}
        </View>

        <Text style={{ fontSize: 11, color: mutedColor, textAlign: 'center', marginTop: 12, paddingHorizontal: 8 }}>
          Uploads go to your z.ai account · max 10 files · 50 MB each
        </Text>
      </BottomSheetView>
    </BottomSheetModal>
  );
});

AttachSheet.displayName = 'AttachSheet';
