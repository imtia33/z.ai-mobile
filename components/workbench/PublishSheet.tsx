/**
 * PublishSheet — the workspace publish dialog, web `Oze` parity (bundle
 * publish modal; R8 §3.5/§3.6) with VS Code modal-dialog chrome
 * [WAVE13-S18] (A18 finding 4, P2 port).
 *
 * The user: "the publish option does not have a custom domain selector
 * menu. Web z.ai shows to pick a subdomain." On the web the "subdomain" IS
 * the `deploymentId` slug: the dialog lets you edit it, validates it
 * (lowercase start, [a-z0-9-], 4–50 chars), prefills from the existing
 * deployment (GET /web-dev/deployments → Publish vs **Update** mode), and
 * the deployed URL is `https://{deploymentId}.space-z.ai`.
 *
 * Web flow ported verbatim (FUNCTIONALITY — unchanged):
 *   1. open → deployments prefill (query "deployments" staleTime 30s): an
 *      existing deployment puts its id in the field and flips the button to
 *      "Update"; otherwise a fresh Tze()-shaped id is generated.
 *   2. validate (web F()) → publish → success view: "Deployment Successful!"
 *      + "Your project has been successfully deployed and is now live!" +
 *      URL + Copy URL (+ Open).
 *   3. server errors surface `{detail}` ("Deployment failed: {{error}}") —
 *      e.g. an occupied subdomain.
 *
 * PRESENTATION (WAVE13-S18 — VS Code modal-dialog tokens):
 *   · host      stays the @expo/ui community `BottomSheetModal` (mobile
 *               Rule 4.5: NEVER HeroUI) — only the inner chrome changed.
 *   · scrim     `.monaco-dialog-modal-block.dimmed` rgba(0,0,0,0.5)
 *               (dialog.css:19-21) is NOT reachable through the community
 *               host (no scrim/backdrop prop; native = system dim, web =
 *               fixed rgba(0,0,0,0.4)) — A18's RN port note sanctions
 *               accepting the platform scrim and porting only the
 *               surface/typography/control metrics, which is what this
 *               file does. `enablePanDownToClose={!busy}` additionally
 *               locks backdrop-tap + back-button dismissal mid-deploy on
 *               both native platforms (the host ties them together),
 *               covering A18 finding 5's `isDismissable={!busy}`.
 *   · surface   dialogBackground = editorWidget.background #202020 dark /
 *               #F8F8F8 light via backgroundStyle (applied on every
 *               platform); radius cornerRadius.xLarge 12 + shadow
 *               `0 0 8px widget.shadow` (dialog.css:24-36 + dialog.ts:608)
 *               ride backgroundStyle too — web applies the full style,
 *               native extracts backgroundColor only and keeps the
 *               platform sheet corner/elevation.
 *   · message   14px/600 title (dialog.css:126-136); detail line-height 20
 *               (dialog.css:139-143).
 *   · input     `.monaco-inputbox` (inputBox.css:6-44): radius 4, inner
 *               padding 4px 6px, font 13, height 26; error border
 *               inputValidation.errorBorder #BE1100 (inputColors.ts:87-89).
 *   · buttons   `.monaco-text-button` (button.css:6-20): minHeight 26,
 *               padding 4px 8px, radius 4, 12px/16px; primary =
 *               button.background #0078D4/#005FB8 + #FFFFFF; secondary =
 *               button.secondaryBackground transparent/#E5E5E5 with
 *               #CCCCCC/#3B3B3B foreground (dark/light_modern.json:15-21).
 *               Glyphs 16px (button.css:68-70).
 *   · error     errorForeground #F85149 (dark/light_modern.json).
 *   · rows      buttons row margin-top 20, right-aligned (dialog.css:180-212,
 *               195-199); input row inherits the dialog spacing.
 *
 * Colors are the exact reference hex, declared LOCALLY (A18 RN note: do not
 * port workbench-theme.ts — no RN wbTheme exists yet; TreeSearchBar.tsx set
 * the same local-token precedent). Touch geometry keeps the pinned 26px
 * dialog scale with hitSlop 8 on every control (≥42px effective targets —
 * the TreeSearchBar sanctioned divergence note); web-only affordances
 * (onKeyDown, title attr, hover states) are not ported.
 *
 * Web-flow content kept OUTSIDE the VS Code contract (honest): the success
 * hero badge + "Deployment URL" card (VS Code dialogs have no success
 * variant) — retokenized onto the inputbox palette — and the field label +
 * validation hint (VS Code dialog inputs carry no inline hint UI).
 */
import { resolveScheme, theme } from '@/constants/tokens';
import { copyText } from '@/lib/native-caps';
import { showErrorToast, showMiniToast, showToast } from '@/lib/toast';
import {
    BottomSheetModal,
    BottomSheetView,
    type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View, useColorScheme } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
    deployWorkspace,
    generateDeploymentId,
    listDeployments,
    validateDeploymentName,
} from './workspace-api';

/** Imperative handle — the workbench only needs present/close/dismiss. */
export type PublishSheetRef = Pick<BottomSheetMethods, 'present' | 'close' | 'dismiss'>;

interface Props {
  chatId: string | null;
  workspaceId?: string;
  /** Fired after a successful deploy (the workbench tints its publish icon). */
  onPublished?: (url: string) => void;
}

type Phase = 'form' | 'busy' | 'success';

/** VS Code modal-dialog palette (WAVE13-S18) — exact reference hex per
 *  scheme (citations in the header comment; values mirror the Windows
 *  workbench-theme.ts tokens this sheet consumes). */
interface DialogPalette {
  /** editorWidget.background — the dialog surface (dialogBackground). */
  widgetBg: string;
  /** widget.shadow — the `0 0 8px` box glow, split for RN shadow props. */
  widgetShadowColor: string;
  widgetShadowOpacity: number;
  /** input.background (.monaco-inputbox). */
  inputBg: string;
  /** input.border. */
  inputBorder: string;
  /** input.placeholderForeground. */
  inputPlaceholderFg: string;
  /** foreground — dialog message text. */
  textFg: string;
  /** descriptionForeground — dialog detail/hint text. */
  textMutedFg: string;
  /** textLink.foreground — the deployed URL. */
  textLinkFg: string;
  /** button.background — the primary .monaco-text-button fill. */
  accent: string;
}

const DIALOG_DARK: DialogPalette = {
  widgetBg: '#202020', // dark_modern.json:46 editorWidget.background
  widgetShadowColor: '#000000', // `0 0 8px rgba(0,0,0,.36)` (dialog.ts:608)
  widgetShadowOpacity: 0.36,
  inputBg: '#313131', // dark_modern.json:51 input.background
  inputBorder: '#3C3C3C', // dark_modern.json:52 input.border
  inputPlaceholderFg: '#989898', // dark_modern.json:55 input.placeholderForeground
  textFg: '#CCCCCC', // dark_modern.json foreground
  textMutedFg: '#9D9D9D', // dark_modern.json descriptionForeground
  textLinkFg: '#4daafc', // dark_modern.json:122 textLink.foreground
  accent: '#0078D4', // dark_modern.json:15 button.background (= workbenchAccent)
};

const DIALOG_LIGHT: DialogPalette = {
  widgetBg: '#F8F8F8', // light_modern.json:48
  widgetShadowColor: '#000000', // `0 0 8px rgba(0,0,0,.16)`
  widgetShadowOpacity: 0.16,
  inputBg: '#FFFFFF', // light_modern.json:53
  inputBorder: '#CECECE', // light_modern.json:54
  inputPlaceholderFg: '#767676', // light_modern.json:54
  textFg: '#3B3B3B', // light_modern.json foreground
  textMutedFg: '#3B3B3B', // light_modern.json:27 descriptionForeground
  textLinkFg: '#005FB8', // light_modern.json:142
  accent: '#005FB8', // light_modern.json:15 (= colors.light.workbenchAccent)
};

/** inputValidation.errorBorder (inputColors.ts:87-89) — same on both schemes. */
const INPUT_ERROR_BORDER = '#BE1100';

/** errorForeground (dark/light_modern.json) — same on both schemes. */
const ERROR_FG = '#F85149';

/** button.secondary{Background,Foreground} (dark_modern.json:19-21 /
 *  light_modern.json:19-21). Hover states are N/A on touch — pressed
 *  opacity carries the feedback instead. */
const VS_SECONDARY_BUTTON: Record<'dark' | 'light', { bg: string; fg: string }> = {
  dark: { bg: 'transparent', fg: '#CCCCCC' },
  light: { bg: '#E5E5E5', fg: '#3B3B3B' },
};

export const PublishSheet = forwardRef<PublishSheetRef, Props>(({ chatId, workspaceId, onPublished }, ref) => {
  const sheetRef = useRef<BottomSheetModal>(null);
  const scheme = resolveScheme(useColorScheme());
  const t = theme(scheme);
  const wb = scheme === 'light' ? DIALOG_LIGHT : DIALOG_DARK;
  const secondary = VS_SECONDARY_BUTTON[scheme];

  const [phase, setPhase] = useState<Phase>('form');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isUpdate, setIsUpdate] = useState(false);
  const [loadingPrefill, setLoadingPrefill] = useState(false);
  const [deployedUrl, setDeployedUrl] = useState('');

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
    // Round 40: real clipboard copy + the compact success pill — the Share
    // fallback is gone (user: copy buttons must not open the share sheet).
    void copyText(deployedUrl).then((ok) => {
      if (ok) showMiniToast('URL copied');
      else showMiniToast('Copy unavailable — update the app', 'error');
    });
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
      backgroundStyle={{
        // .monaco-dialog-box (dialog.css:24-36): editorWidget.background,
        // cornerRadius.xLarge 12, `0 0 8px widget.shadow` (dialog.ts:608).
        // The host extracts backgroundColor on native (containerColor /
        // presentationBackground) and applies the full style on web; the
        // scrim is the platform default (see the header comment).
        backgroundColor: wb.widgetBg,
        borderRadius: 12,
        shadowColor: wb.widgetShadowColor,
        shadowOpacity: wb.widgetShadowOpacity,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 0 },
      }}
    >
      <BottomSheetView style={styles.content}>
        {phase === 'success' ? (
          <>
            {/* Success — web dialog: "Deployment Successful!" (the badge/hero
                is the web flow's success content; VS Code dialogs have no
                success variant). */}
            <View style={styles.successHero}>
              <View style={[styles.successBadge, { backgroundColor: t.successSoft }]}>
                <Icon name="check-circle" size={26} color={t.success} />
              </View>
              {/* .dialog-message 14px/600 (dialog.css:126-136). */}
              <Text style={[styles.title, { color: wb.textFg }]}>Deployment Successful!</Text>
              {/* .dialog-message-detail line-height 20 (dialog.css:139-143). */}
              <Text style={[styles.subtitle, { color: wb.textMutedFg }]}>
                Your project has been successfully deployed and is now live!
              </Text>
            </View>

            {/* URL card on .monaco-inputbox tokens (inputBox.css:6-44). */}
            <View style={[styles.urlCard, { backgroundColor: wb.inputBg, borderColor: wb.inputBorder }]}>
              <Text style={[styles.urlLabel, { color: wb.textMutedFg }]}>Deployment URL:</Text>
              <Text selectable style={[styles.urlValue, { color: wb.textLinkFg }]} numberOfLines={1}>
                {deployedUrl}
              </Text>
            </View>

            {/* .dialog-buttons-row: right-aligned (dialog.css:195-199). */}
            <View style={styles.successActions}>
              <Pressable
                onPress={copyUrl}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.textButton,
                  styles.secondaryButton,
                  { backgroundColor: secondary.bg, opacity: pressed ? 0.7 : 1 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Copy URL"
              >
                <Icon name="content-copy" size={16} color={secondary.fg} />
                <Text style={[styles.textButtonText, { color: secondary.fg }]}>Copy URL</Text>
              </Pressable>
              <Pressable
                onPress={openUrl}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.textButton,
                  styles.primaryButton,
                  { backgroundColor: wb.accent, opacity: pressed ? 0.85 : 1 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Open deployed site"
              >
                <Icon name="open-in-new" size={16} color="#FFFFFF" />
                <Text style={[styles.textButtonText, { color: '#FFFFFF' }]}>Open</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            {/* Form — web dialog: "Publish" / "Publish to bring your idea to
                life!" (message/detail on the dialog css scale). */}
            <View style={styles.header}>
              <Text style={[styles.title, { color: wb.textFg }]}>Publish</Text>
              <Text style={[styles.subtitle, { color: wb.textMutedFg }]}>
                Publish to bring your idea to life!
              </Text>
            </View>

            <Text style={[styles.fieldLabel, { color: wb.textMutedFg }]}>URL</Text>
            <View
              style={[
                styles.urlField,
                {
                  backgroundColor: wb.inputBg,
                  borderColor: error ? INPUT_ERROR_BORDER : wb.inputBorder,
                },
              ]}
            >
              <Text style={[styles.urlFixed, { color: wb.textMutedFg }]} numberOfLines={1}>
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
                placeholderTextColor={wb.inputPlaceholderFg}
                selectionColor={wb.textFg}
                style={[styles.urlInput, { color: wb.textFg }]}
              />
              <Text style={[styles.urlFixed, { color: wb.textMutedFg }]} numberOfLines={1}>
                .space-z.ai
              </Text>
            </View>
            {/* Validation / hint — web F() messages, shown under the field
                (VS Code dialogs have no inline hint UI — this stays as the
                web flow's validation surface). Error text = errorForeground
                #F85149. */}
            <Text style={[styles.fieldHint, { color: error ? ERROR_FG : wb.textMutedFg }]} numberOfLines={2}>
              {error ??
                'Lowercase letters, numbers and hyphens — this is the address people will visit.'}
            </Text>

            {/* .dialog-buttons-row (dialog.css:180-187, 195-199): margin-top
                20, right-aligned; the button carries its own 26px
                .monaco-text-button frame. */}
            <View style={styles.buttonsRow}>
              <Pressable
                onPress={handlePublish}
                disabled={busy || loadingPrefill}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.textButton,
                  styles.primaryButton,
                  { backgroundColor: wb.accent, opacity: pressed ? 0.85 : busy ? 0.6 : 1 },
                ]}
                accessibilityRole="button"
                accessibilityLabel={buttonLabel}
              >
                {busy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Icon name={isUpdate ? 'pencil' : 'cloud-upload-outline'} size={16} color="#FFFFFF" />
                )}
                <Text style={[styles.textButtonText, { color: '#FFFFFF' }]}>{buttonLabel}</Text>
              </Pressable>
            </View>

            {isUpdate && !busy && (
              <Text style={[styles.updateNote, { color: wb.textMutedFg }]}>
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

// Values are the VS Code dialog geometry (citations in the header
// doc-comment); the 26px control scale is the pinned WAVE13-S18 spec with
// hitSlop 8 on every Pressable for the touch target.
const styles = StyleSheet.create({
  // .monaco-dialog-box padding 8 (dialog.css:32) + .dialog-message-row
  // padding 0 8px 0 12px (dialog.css:53-61) → 20px horizontal inset.
  content: {
    width: '100%',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 20,
  },
  header: {
    marginBottom: 12,
    gap: 4,
  },
  // .dialog-message: 14px/600 (dialog.css:126-136).
  title: {
    fontSize: 14,
    fontWeight: '600',
  },
  // .dialog-message-detail: line-height 20px (dialog.css:139-143).
  subtitle: {
    fontSize: 13,
    lineHeight: 20,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  // .monaco-inputbox (inputBox.css:6-44): radius 4, inner padding 4px 6px,
  // font 13, height 26.
  urlField: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 4,
    borderWidth: 1,
    paddingHorizontal: 6,
    minHeight: 26,
    gap: 2,
  },
  urlFixed: {
    fontSize: 13,
    flexShrink: 1,
  },
  urlInput: {
    flex: 1,
    minWidth: 60,
    fontSize: 13,
    paddingVertical: 0,
    includeFontPadding: false,
  },
  fieldHint: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 8,
    marginBottom: 4,
  },
  // .dialog-buttons-row (dialog.css:180-187 + 195-199): margin-top 20,
  // right-aligned; buttons carry their own 26px .monaco-text-button frame.
  buttonsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 20,
  },
  // .monaco-text-button (button.css:6-20): minHeight 26, padding 4px 8px,
  // radius 4, 12px/16px, 1px transparent border. hitSlop 8 lifts the
  // effective target to ≥42px (TreeSearchBar touch-divergence sanction).
  textButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 26,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  primaryButton: {
    // fill + foreground ride inline (wb.accent / #FFFFFF)
  },
  secondaryButton: {
    // fill + foreground ride inline (VS_SECONDARY_BUTTON[scheme])
  },
  textButtonText: {
    fontSize: 12,
    lineHeight: 16,
  },
  updateNote: {
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: 10,
  },
  // ── success-phase web-flow content (no VS Code counterpart) ────────────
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
  // URL card on .monaco-inputbox tokens: radius 4, 4px/6px padding.
  urlCard: {
    borderRadius: 4,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 4,
    gap: 2,
  },
  urlLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  urlValue: {
    fontSize: 13,
  },
  successActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 20,
  },
});
