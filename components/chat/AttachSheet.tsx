/**
 * AttachSheet — the "+" button's bottom sheet (user directive).
 * Three options: Camera, Photos, Files — ALL REAL (Task 39-3, user:
 * "file upload, are you handling it?").
 *   Photos → expo-image-picker library (multi-select, quality 0.8)
 *   Camera → expo-image-picker camera (quality 0.8)
 *   Files  → expo-document-picker (multiple, copyToCacheDirectory)
 *
 * Native modules are NOT in the current dev build — every launch goes
 * through lib/native-caps guards + try/catch; when a guard trips the user
 * gets the "Update the app (rebuild)" toast and the app never crashes.
 * Picked assets flow up via onAssets (PickedAsset[]) — the chat screen owns
 * chips + upload state.
 *
 * Per Rule 4.5: @expo/ui community BottomSheet, 70% snap point (user
 * directive: sheets open at 70%, not full height).
 */
import React, { useRef, useCallback, forwardRef, useImperativeHandle } from 'react';
import { View, Text, Pressable, useColorScheme } from 'react-native';
import {
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { getImagePicker, getDocumentPicker } from '@/lib/native-caps';
import { showToast } from '@/lib/toast';
import type { PickedAsset } from '@/lib/files';

export type AttachSource = 'camera' | 'photos' | 'files';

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
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const rowBg = isDark ? '#161619' : '#f4f4f5';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';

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

  const handlePick = useCallback(
    (source: AttachSource) => {
      sheetRef.current?.close();
      if (source === 'photos') void pickPhotos();
      else if (source === 'camera') void pickCamera();
      else void pickFiles();
    },
    [pickPhotos, pickCamera, pickFiles],
  );

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={['70%']}
      enablePanDownToClose={true}
      backgroundStyle={{ backgroundColor: isDark ? '#0a0a0c' : '#fff' }}
    >
      <BottomSheetView style={{ flex: 1, paddingHorizontal: 16 }}>
        <View style={{ paddingBottom: 12 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: textColor }}>Add to chat</Text>
          <Text style={{ fontSize: 12, color: mutedColor, marginTop: 2 }}>
            Attach content to your message
          </Text>
        </View>

        {OPTIONS.map((opt) => (
          <Pressable
            key={opt.id}
            onPress={() => handlePick(opt.id)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 14,
              padding: 14,
              borderRadius: 14,
              borderWidth: 1,
              borderColor,
              backgroundColor: rowBg,
              opacity: pressed ? 0.7 : 1,
              marginBottom: 10,
            })}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
          >
            <View style={{
              width: 40, height: 40, borderRadius: 12,
              backgroundColor: 'rgba(64, 153, 255, 0.12)',
              alignItems: 'center', justifyContent: 'center',
            }}>
              <Icon name={opt.icon} size={20} color="#4099ff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: textColor }}>{opt.label}</Text>
              <Text style={{ fontSize: 12, color: mutedColor, marginTop: 1 }}>{opt.description}</Text>
            </View>
            <Icon name="chevron-right" size={18} color={mutedColor} />
          </Pressable>
        ))}

        <Text style={{ fontSize: 11, color: mutedColor, textAlign: 'center', marginTop: 6 }}>
          Images & documents upload to your z.ai account · max 25 MB per file
        </Text>
      </BottomSheetView>
    </BottomSheetModal>
  );
});
