/**
 * AttachSheet — the "+" button's bottom sheet (user directive).
 * Three options: Camera, Photos, Files.
 * Actual upload pipeline lands with R6 (files/storage) — this phase wires
 * the picker surface and returns the user's choice to the parent.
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

export type AttachSource = 'camera' | 'photos' | 'files';

export interface AttachSheetRef extends BottomSheetMethods {}

interface Props {
  onPick: (source: AttachSource) => void;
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

export const AttachSheet = forwardRef<AttachSheetRef, Props>(({ onPick }, ref) => {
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

  const handlePick = useCallback(
    (source: AttachSource) => {
      sheetRef.current?.close();
      onPick(source);
    },
    [onPick],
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
          File upload pipeline arrives with the storage phase (R6)
        </Text>
      </BottomSheetView>
    </BottomSheetModal>
  );
});
