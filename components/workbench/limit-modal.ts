/**
 * limit-modal.ts — mobile port of Amplify/z.ai web's workspace-limit flow:
 *   · vy wrapper's onWorkspaceLimit pause (R8 §2.6) — user releases a sandbox, we retry
 *   · "Limit Sandbox Concurrency" modal (`my`, R8 §5.1) — lists user-fc workspaces
 *   · "Personal Limit Exceeded" modal (`gy`, R8 §5.1) — user_limit_reached quota message
 *
 * RN shape: React Native Alert chains (no HeroUI dialog is wired for portal flows yet).
 */

import { Alert } from 'react-native';
import { listUserWorkspaces, releaseWorkspace, type UserWorkspace } from './workspace-api';

function quotaMessage(errorType: string): string {
  switch (errorType) {
    case 'user_limit_reached':
      return 'Your sandbox quota is full. Release a running workspace to continue (R8 user_limit_reached).';
    case 'rate_limit_short':
      return 'You are creating workspaces too quickly. Please wait a moment and try again.';
    case 'global_limit_reached':
      return 'The platform workspace limit has been reached. Please try again later.';
    default:
      return `Workspace limit reached (${errorType}).`;
  }
}

/** Surface the quota modal. Resolves true only after the user releases a workspace. */
export async function showWorkspaceLimitModal(errorType: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    Alert.alert('Sandbox limit reached', quotaMessage(errorType), [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      {
        text: 'Release a workspace',
        onPress: () => {
          void (async () => {
            try {
              const workspaces = await listUserWorkspaces(); // GET /workspaces/user-fc (R8 §3.2)
              if (workspaces.length === 0) {
                Alert.alert('No running workspaces', 'Nothing to release. Try again shortly.');
                resolve(false);
                return;
              }
              resolve(await pickAndRelease(workspaces));
            } catch {
              Alert.alert('Error', 'Could not load your running workspaces.');
              resolve(false);
            }
          })();
        },
      },
    ]);
  });
}

function pickAndRelease(workspaces: UserWorkspace[]): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const buttons = workspaces.slice(0, 6).map((ws) => ({
      text: `Release "${ws.chat_title || ws.chat_id}"`,
      style: 'destructive' as const,
      onPress: () => {
        void (async () => {
          try {
            await releaseWorkspace(ws.chat_id); // DELETE /workspaces/{chatId} (R8 §3.3)
            resolve(true);
          } catch {
            Alert.alert('Error', 'Could not release that workspace.');
            resolve(false);
          }
        })();
      },
    }));
    Alert.alert(
      'Running workspaces',
      'Release one to free a sandbox slot.',
      [...buttons, { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) }],
    );
  });
}
