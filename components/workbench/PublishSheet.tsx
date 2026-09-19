/**
 * PublishSheet — the workspace publish dialog, web `Oze` parity (bundle
 * publish modal; R8 §3.5/§3.6) + HeroUI/Apple-style presentation.
 *
 * The user: "the publish option does not have a custom domain selector
 * menu. Web z.ai shows to pick a subdomain." On the web the "subdomain" IS
 * the `deploymentId` slug: the dialog lets you edit it, validates it
 * (lowercase start, [a-z0-9-], 4–50 chars), prefills from the existing
 * deployment (GET /web-dev/deployments → Publish vs **Update** mode), and
 * the deployed URL is `https://{deploymentId}.space-z.ai`.
 *
 * Web flow ported verbatim:
 *   1. open → deployments prefill (query "deployments" staleTime 30s): an
 *      existing deployment puts its id in the field and flips the button to
 *      "Update"; otherwise a fresh Tze()-shaped id is generated.
 *   2. validate (web F()) → publish → success view: "Deployment Successful!"
 *      + "Your project has been successfully deployed and is now live!" +
 *      URL + Copy URL (+ Open).
 *   3. server errors surface `{detail}` ("Deployment failed: {{error}}") —
 *      e.g. an occupied subdomain.
 *
 * Per Rule 4.5: @expo/ui community BottomSheet, NEVER HeroUI. Visual
 * anatomy follows the house sheet pattern (AttachSheet): title + subtitle
 * header, rounded field card, hairline borders, generous padding,
 * pressable feedback.
 */
import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Share, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import {
  BottomSheetModal,
  BottomSheetView,
  type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  deployWorkspace,
  generateDeploymentId,
  listDeployments,
  validateDeploymentName,
} from './workspace-api';
import { getClipboard } from '@/lib/native-caps';
import { showToast, showErrorToast } from '@/lib/toast';
import { hapticLight, hapticSuccess } from '@/lib/haptics';

/** Imperative handle — the workbench only needs present/close/dismiss. */
export type PublishSheetRef = Pick<BottomSheetMethods, 'present' | 'close' | 'dismiss'>;

interface Props {
  chatId: string | null;
  workspaceId?: string;
  /** Fired after a successful deploy (the workbench tints its publish icon). */
  onPublished?: (url: string) => void;
}

type Phase = 'form' | 'busy' | 'success';

export const PublishSheet = forwardRef<PublishSheetRef, Props>(({ chatId, workspaceId, onPublished }, ref) => {
  const sheetRef = useRef<BottomSheetModal>(null);
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';

  const [phase, setPhase] = useState<Phase>('form');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isUpdate, setIsUpdate] = useState(false);
  const [loadingPrefill, setLoadingPrefill] = useState(false);
  const [deployedUrl, setDeployedUrl] = useState('');

  // Palette — same family as the workbench header (dark-first surfaces).
  const textColor = isDark ? '#f5f5f7' : '#0a0a0c';
  const mutedColor = isDark ? '#9aa0a8' : '#667085';
  const cardBg = isDark ? '#141418' : '#f8f8fa';
  const separatorColor = isDark ? '#232329' : '#ececf0';
  const sheetBg = isDark ? '#0a0a0c' : '#ffffff';
  const accent = '#0d9fff';

  const reset = () => {
    setPhase('form');
    setError(null);
  };

  const prefill = (id: string | null) => {
    if (id) {
      // Web parity: existing deployment ⇒ field = its id, button = "Update".
      setName(id);
      setIsUpdate(true);
    } else {
      setName(generateDeploymentId());
      setIsUpdate(false);
    }
  };

  const loadPrefill = (targetChatId: string) => {
    setLoadingPrefill(true);
    listDeployments(targetChatId, workspaceId)
      .then((deployments) => {
        prefill(deployments[0]?.deploymentId ?? null);
      })
      .catch(() => prefill(null))
      .finally(() => setLoadingPrefill(false));
  };

  useImperativeHandle(ref, () => ({
    present: () => {
      if (!chatId) return;
      reset();
      setPhase('form');
      prefill(null);
      sheetRef.current?.present();
      loadPrefill(chatId); // web: TanStack query ["deployments", chatId]
    },
    close: () => sheetRef.current?.close(),
    dismiss: () => sheetRef.current?.dismiss(),
  }));

  const handlePublish = () => {
    if (!chatId || phase === 'busy') return;
    const verdict = validateDeploymentName(name);
    if (verdict !== true) {
      setError(verdict);
      return;
    }
    setError(null);
    const slug = name.replace(/[\r\n\t\s]/g, '');
    setPhase('busy');
    deployWorkspace(chatId, workspaceId, slug)
      .then((url) => {
        setDeployedUrl(url);
        setPhase('success');
        hapticSuccess(); // Apple-style success tick on deploy
        showToast({
          variant: 'success',
          label: isUpdate ? 'URL saved successfully!' : 'Published',
          description: url,
          duration: 6000,
        });
        onPublished?.(url);
      })
      .catch((err: unknown) => {
        setPhase('form');
        showErrorToast(err, isUpdate ? 'Save failed' : 'Deployment failed');
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
      });
  };

  const copyUrl = () => {
    if (!deployedUrl) return;
    const clip = getClipboard();
    if (clip) {
      clip
        .setStringAsync(deployedUrl)
        .then(() => showToast({ variant: 'success', label: 'URL copied' }))
        .catch(() => void 0);
    } else {
      // Clipboard native module missing on this dev build — Share fallback.
      Share.share({ title: 'Deployment URL', message: deployedUrl }).catch(() => void 0);
    }
  };

  const openUrl = () => {
    if (deployedUrl) void Linking.openURL(deployedUrl);
  };

  const busy = phase === 'busy';
  const buttonLabel = busy ? (isUpdate ? 'Updating…' : 'Publishing…') : isUpdate ? 'Update' : 'Publish';

  return (
    <BottomSheetModal
      ref={sheetRef}
      enablePanDownToClose={!busy}
      backgroundStyle={{ backgroundColor: sheetBg }}
    >
      <BottomSheetView style={styles.content}>
        {phase === 'success' ? (
          <>
            {/* Success — web dialog: "Deployment Successful!" */}
            <View style={styles.successHero}>
              <View style={[styles.successBadge, { backgroundColor: 'rgba(90,247,142,0.14)' }]}>
                <Icon name="check-circle" size={26} color="#5af78e" />
              </View>
              <Text style={[styles.title, { color: textColor }]}>Deployment Successful!</Text>
              <Text style={[styles.subtitle, { color: mutedColor }]}>
                Your project has been successfully deployed and is now live!
              </Text>
            </View>

            <View style={[styles.urlCard, { backgroundColor: cardBg, borderColor: separatorColor }]}>
              <Text style={[styles.urlLabel, { color: mutedColor }]}>Deployment URL:</Text>
              <Text selectable style={[styles.urlValue, { color: accent }]} numberOfLines={1}>
                {deployedUrl}
              </Text>
            </View>

            <View style={styles.successActions}>
              <Pressable
                onPress={copyUrl}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  { borderColor: separatorColor },
                  pressed && { opacity: 0.7 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Copy URL"
              >
                <Icon name="content-copy" size={17} color={textColor} />
                <Text style={[styles.secondaryBtnText, { color: textColor }]}>Copy URL</Text>
              </Pressable>
              <Pressable
                onPress={openUrl}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  { backgroundColor: accent, opacity: pressed ? 0.85 : 1 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Open deployed site"
              >
                <Icon name="open-in-new" size={17} color="#ffffff" />
                <Text style={styles.primaryBtnText}>Open</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            {/* Form — web dialog: "Publish" / "Publish to bring your idea to life!" */}
            <View style={styles.header}>
              <Text style={[styles.title, { color: textColor }]}>Publish</Text>
              <Text style={[styles.subtitle, { color: mutedColor }]}>
                Publish to bring your idea to life!
              </Text>
            </View>

            <Text style={[styles.fieldLabel, { color: mutedColor }]}>URL</Text>
            <View
              style={[
                styles.urlField,
                { backgroundColor: cardBg, borderColor: error ? '#e03131' : separatorColor },
              ]}
            >
              <Text style={[styles.urlFixed, { color: mutedColor }]} numberOfLines={1}>
                https://
              </Text>
              <TextInput
                value={name}
                onChangeText={(t) => {
                  setName(t);
                  if (error) setError(null);
                }}
                editable={!busy && !loadingPrefill}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                keyboardType="ascii-capable"
                placeholder="my-project"
                placeholderTextColor={isDark ? '#4a4f57' : '#b0b6bf'}
                selectionColor={accent}
                style={[styles.urlInput, { color: accent }]}
              />
              <Text style={[styles.urlFixed, { color: mutedColor }]} numberOfLines={1}>
                .space-z.ai
              </Text>
            </View>
            {/* Validation / hint — web F() messages, shown under the field */}
            <Text style={[styles.fieldHint, { color: error ? '#e03131' : mutedColor }]} numberOfLines={2}>
              {error ??
                'Lowercase letters, numbers and hyphens — this is the address people will visit.'}
            </Text>

            <Pressable
              onPress={() => {
                hapticLight();
                handlePublish();
              }}
              disabled={busy || loadingPrefill}
              style={({ pressed }) => [
                styles.publishBtn,
                { backgroundColor: accent, opacity: pressed ? 0.85 : busy ? 0.6 : 1 },
              ]}
              accessibilityRole="button"
              accessibilityLabel={buttonLabel}
            >
              {busy ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Icon name={isUpdate ? 'pencil' : 'cloud-upload-outline'} size={17} color="#ffffff" />
              )}
              <Text style={styles.publishBtnText}>{buttonLabel}</Text>
            </Pressable>

            {isUpdate && !busy && (
              <Text style={[styles.updateNote, { color: mutedColor }]}>
                This project is already published — updating keeps the same address.
              </Text>
            )}
          </>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
});

PublishSheet.displayName = 'PublishSheet';

const styles = StyleSheet.create({
  content: {
    width: '100%',
    paddingHorizontal: 20,
    paddingBottom: 32,
    paddingTop: 6,
  },
  header: {
    marginBottom: 16,
    gap: 3,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 8,
  },
  urlField: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    height: 48,
    gap: 2,
  },
  urlFixed: {
    fontSize: 14,
    flexShrink: 1,
  },
  urlInput: {
    flex: 1,
    minWidth: 60,
    fontSize: 15,
    fontWeight: '600',
    paddingVertical: 0,
  },
  fieldHint: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 8,
    marginBottom: 4,
  },
  publishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 48,
    borderRadius: 14,
    marginTop: 12,
  },
  publishBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  updateNote: {
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: 10,
  },
  successHero: {
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 16,
    gap: 8,
  },
  successBadge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  urlCard: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  urlLabel: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  urlValue: {
    fontSize: 14,
    fontWeight: '600',
  },
  successActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 46,
    borderRadius: 14,
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
});
