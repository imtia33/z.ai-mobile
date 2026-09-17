/**
 * Workspace index — the (chat)/workspace group has no implicit initial route,
 * but ChatHeader pushes '/(chat)/workspace' (app/(chat)/index.tsx:209).
 * Redirect to the files tab as the workspace entry point.
 */
import { Redirect } from 'expo-router';

export default function WorkspaceIndex() {
  return <Redirect href="/(chat)/workspace/files" />;
}
