/**
 * Workspace index — the (chat)/workspace group has no implicit initial route, but
 * ChatHeader pushes '/(chat)/workspace' (app/(chat)/index.tsx). Redirect to the files
 * tab as the workspace entry point, FORWARDING any params (?chatId=…&workspace_id=…)
 * so a param'd push survives the hop (task 5-c: the workbench screen reads them via
 * useLocalSearchParams; with no params it falls back to the workspace-store handoff
 * and then R3 discovery — see components/workbench/useWorkspace.ts).
 */
import { Redirect, useLocalSearchParams } from 'expo-router';

export default function WorkspaceIndex() {
  const params = useLocalSearchParams<{ chatId?: string; workspace_id?: string }>();
  const forwarded: Record<string, string> = {};
  if (typeof params.chatId === 'string' && params.chatId) forwarded.chatId = params.chatId;
  if (typeof params.workspace_id === 'string' && params.workspace_id) {
    forwarded.workspace_id = params.workspace_id;
  }
  return (
    <Redirect
      href={
        Object.keys(forwarded).length > 0
          ? { pathname: '/(chat)/workspace/files', params: forwarded }
          : '/(chat)/workspace/files'
      }
    />
  );
}
