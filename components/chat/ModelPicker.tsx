/**
 * ModelPicker — bottom sheet for selecting a model.
 * Uses @expo/ui BottomSheet (per Rule 4.5).
 * Fetches models from GET /api/models (R4 research).
 */
import React, { useState, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import { View, Text, Pressable, FlatList, useColorScheme, ActivityIndicator } from 'react-native';
import { BottomSheetModal, BottomSheetView, type BottomSheetMethods } from '@expo/ui/community/bottom-sheet';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { fetchModels } from '@/lib/chat-api';
import type { Model } from '@/lib/types';

export interface ModelPickerRef extends BottomSheetMethods {}

interface Props {
  selectedModel: string;
  onSelect: (modelId: string, modelName: string) => void;
}

export const ModelPicker = forwardRef<ModelPickerRef, Props>(({ selectedModel, onSelect }, ref) => {
  const sheetRef = React.useRef<BottomSheetMethods>(null);
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [models, setModels] = useState<Model[]>([]);
  const [loading, setLoading] = useState(true);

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

  useEffect(() => {
    loadModels();
  }, []);

  const loadModels = async () => {
    try {
      const res = await fetchModels();
      setModels(res.data || []);
    } catch (err) {
      console.error('[ModelPicker] failed to load models:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSelect = useCallback((model: Model) => {
    onSelect(model.id, model.name);
    sheetRef.current?.close();
  }, [onSelect]);

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';

  const renderItem = ({ item }: { item: Model }) => {
    const isSelected = item.id === selectedModel;
    const caps = item.info?.meta?.capabilities;
    return (
      <Pressable
        onPress={() => handleSelect(item)}
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 12,
          paddingHorizontal: 20, paddingVertical: 14,
          backgroundColor: isSelected ? 'rgba(13, 159, 255, 0.1)' : 'transparent',
        }}
      >
        {/* Selection dot */}
        <View style={{
          width: 8, height: 8, borderRadius: 4,
          backgroundColor: isSelected ? '#0d9fff' : 'transparent',
        }} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: textColor }}>
            {item.name}
          </Text>
          {item.info?.meta?.description && (
            <Text style={{ fontSize: 12, color: mutedColor, marginTop: 2 }}>
              {item.info.meta.description}
            </Text>
          )}
          {/* Capability badges */}
          <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
            {caps?.vision && <Badge label="Vision" color="#0d9fff" />}
            {caps?.think && <Badge label="Thinking" color="#8b5cf6" />}
            {caps?.web_search && <Badge label="Web" color="#22c55e" />}
            {caps?.reasoning_effort && <Badge label="Reasoning" color="#f59e0b" />}
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={['60%']}
      enablePanDownToClose={true}
      backgroundStyle={{ backgroundColor: isDark ? '#0a0a0c' : '#fff' }}
    >
      <BottomSheetView style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: textColor }}>
            Select Model
          </Text>
        </View>

        {loading ? (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
            <ActivityIndicator size="large" color="#0d9fff" />
          </View>
        ) : (
          <FlatList
            data={models}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            contentContainerStyle={{ paddingBottom: 40 }}
          />
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
});

function Badge({ label, color }: { label: string; color: string }) {
  return (
    <View style={{
      backgroundColor: color + '20',
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
    }}>
      <Text style={{ fontSize: 10, fontWeight: '600', color }}>{label}</Text>
    </View>
  );
}
