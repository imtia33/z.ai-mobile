/**
 * PreviewScreen (route: `/(chat)/workspace/preview`) — full-screen preview.
 *
 * Route compatibility: the workbench lives on `files` (Code | Preview | Logs segmented
 * tabs); this route stays reachable for deep links and renders the SAME PreviewPane
 * component with the workspace resolved from params or the workspace store.
 */

import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';
import { PreviewPane } from '@/components/workbench/PreviewPane';
import { EmptyState } from '@/components/workbench/WorkspaceStates';
import { getActiveWorkspace, type ActiveWorkspace } from '@/components/workbench/workspace-store';
import { parseRoutes } from '@/components/workbench/workspace-api';

export default function PreviewScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ chatId?: string; workspace_id?: string }>();

  const ws = useMemo<ActiveWorkspace | null>(() => {
    if (typeof params.chatId === 'string' && params.chatId) {
      return {
        chatId: params.chatId,
        workspaceId: typeof params.workspace_id === 'string' ? params.workspace_id : undefined,
        flags: ['web_dev'],
      };
    }
    return getActiveWorkspace();
  }, [params.chatId, params.workspace_id]);

  return (
    <ScreenContainer>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.headerBtn}>
          <Icon name="arrow-left" size={22} color="#f5f5f7" />
        </Pressable>
        <View style={styles.headerCenter}>
          <Text style={styles.title}>Preview</Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {ws ? `preview-chat-${ws.chatId.replace(/^chat-/, '')}.space-z.ai` : 'no active workspace'}
          </Text>
        </View>
        <View style={{ width: 44 }} />
      </View>

      {ws ? (
        <PreviewPane
          chatId={ws.chatId}
          workspaceId={ws.workspaceId}
          routes={parseRoutes([])} // full route list loads on the workbench screen
          currentRoute="/"
          onRouteChange={() => undefined}
        />
      ) : (
        <EmptyState
          icon="eye-outline"
          title="No active preview"
          hint="Open the workbench from a Full-Stack agent chat first."
        />
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#23252b',
    backgroundColor: '#0a0a0c',
  },
  headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerCenter: { flex: 1, alignItems: 'center', marginHorizontal: 4 },
  title: { color: '#f5f5f7', fontSize: 16, fontWeight: '600' },
  subtitle: { color: '#7a8087', fontSize: 11, marginTop: 2 },
});
