/**
 * File tree screen — shows the project file tree.
 * Uses z.ai workspace API: POST /api/v1/web-dev/workspaces/files/ls-tree
 * (per R8 research).
 */
import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, FlatList, Pressable, useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';
import { useSession } from '@/lib/session';

interface FileNode {
  path: string;
  name: string;
  isDirectory: boolean;
}

export default function FilesScreen() {
  const router = useRouter();
  const { token } = useSession();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const [files, setFiles] = useState<FileNode[]>([]);
  const [loading, setLoading] = useState(true);

  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa' : '#666';
  const borderColor = isDark ? '#2a2a30' : '#e4e4e7';

  // Placeholder file list — will be populated from the workspace API
  // when a chat with a workspace is active
  useEffect(() => {
    // TODO: fetch from /api/v1/web-dev/workspaces/files/ls-tree
    // when we have an active workspace (chatId with workspace_id)
    setLoading(false);
  }, []);

  const getFileIcon = (name: string) => {
    if (name.endsWith('.ts') || name.endsWith('.tsx')) return 'language-typescript';
    if (name.endsWith('.js') || name.endsWith('.jsx')) return 'language-javascript';
    if (name.endsWith('.css')) return 'language-css3';
    if (name.endsWith('.html')) return 'language-html5';
    if (name.endsWith('.json')) return 'code-json';
    if (name.endsWith('.md')) return 'language-markdown';
    if (name.endsWith('.py')) return 'language-python';
    if (name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.svg')) return 'image';
    return 'file-document-outline';
  };

  const renderItem = ({ item }: { item: FileNode }) => (
    <Pressable
      onPress={() => router.push('/(chat)/workspace/viewer')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 20,
        paddingVertical: 12,
        backgroundColor: pressed ? (isDark ? '#1a1a1f' : '#f4f4f5') : 'transparent',
      })}
    >
      <Icon
        name={item.isDirectory ? 'folder' : getFileIcon(item.name)}
        size={20}
        color={item.isDirectory ? '#f59e0b' : mutedColor}
      />
      <Text style={{ fontSize: 14, color: textColor, flex: 1 }} numberOfLines={1}>
        {item.name}
      </Text>
      {item.isDirectory && <Icon name="chevron-right" size={18} color={mutedColor} />}
    </Pressable>
  );

  return (
    <ScreenContainer>
      {/* Header */}
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingHorizontal: 16, paddingVertical: 12,
        borderBottomWidth: 1, borderBottomColor: borderColor,
      }}>
        <Pressable onPress={() => router.back()} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Icon name="arrow-left" size={22} color={textColor} />
        </Pressable>
        <Text style={{ fontSize: 16, fontWeight: '600', color: textColor }}>Files</Text>
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => router.push('/(chat)/workspace/preview')} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
          <Icon name="eye-outline" size={22} color={mutedColor} />
        </Pressable>
      </View>

      {/* File list */}
      {files.length === 0 ? (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 40 }}>
          <Icon name="folder-open-outline" size={48} color={mutedColor} />
          <Text style={{ fontSize: 14, color: mutedColor, marginTop: 12, textAlign: 'center' }}>
            No files yet. Start an agent task to generate files.
          </Text>
        </View>
      ) : (
        <FlatList
          data={files}
          keyExtractor={(item) => item.path}
          renderItem={renderItem}
        />
      )}
    </ScreenContainer>
  );
}
