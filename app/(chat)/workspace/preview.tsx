/**
 * PreviewScreen (route: `/(chat)/workspace/preview`) — full-screen preview.
 *
 * Route compatibility: the workbench lives on `files` (Code | Preview | Logs segmented
 * tabs); this route stays reachable for deep links and renders the SAME PreviewPane
 * component with the workspace resolved from params or the workspace store.
 */

import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { ScreenContainer } from '@/components/ScreenContainer';
import { PreviewPane } from '@/components/workbench/PreviewPane';
import { EmptyState } from '@/components/workbench/WorkspaceStates';
import { getActiveWorkspace, type ActiveWorkspace } from '@/components/workbench/workspace-store';
import { previewUrlFor } from '@/components/workbench/workspace-api';
import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';

export default function PreviewScreen() {
  const router = useRouter();
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const styles = useMemo(() => createStyles(c), [c]);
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
          <Icon name="arrow-left" size={22} color={c.foreground} />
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
          fullUrl={`${previewUrlFor(ws.chatId)}/`}
          reloadToken={0}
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

/** Scheme-aware styles — factory over the sanctioned token palette. */
const createStyles = (c: ColorPalette) =>
  StyleSheet.create({
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
      backgroundColor: c.background,
    },
    headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    headerCenter: { flex: 1, alignItems: 'center', marginHorizontal: 4 },
    title: { color: c.foreground, fontSize: 16, fontWeight: '600' },
    subtitle: { color: c.muted, fontSize: 11, marginTop: 2 },
  });
