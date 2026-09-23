/**
 * AgentOutput.tsx — mobile port of the ArtifactRenderer concept (Amplify
 * `workbench/ArtifactRenderer.tsx` + chat artifact handoff, parity U29).
 *
 * Amplify renders in-chat artifacts (md/mermaid/chartjs/svg/html) from the WebContainer
 * FileMap. On z.ai the equivalent artifact surface is the persisted chat record's
 * `chat.files` (R6 file pipeline via R3 GET /api/v1/chats/{id}) — each MessageFile has
 * {type, url, name?}. HTML artifacts additionally map to the R10 `/space/<id>` deploy
 * (out of scope here — opened via Linking).
 *
 * Structure port: card list ("Agent output"), per-card type icon + name + host, tap →
 * open. If a file happens to be a workspace path (no URL), it hands off to the viewer.
 */

import React, { memo, useMemo } from 'react';
import { Linking, Pressable, StyleSheet, Text, View, useColorScheme } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import type { MessageFile } from '../../lib/types';
import { SetiGlyph } from './SetiGlyph';
import { resolveSetiIcon, SETI_DEFS, type IconScheme, type SetiIcon } from './seti-icons';
import { agentScenes, resolveScheme, theme, type ColorPalette } from '@/constants/tokens';

interface AgentOutputProps {
  files: MessageFile[];
  onOpenWorkspaceFile?: (path: string) => void;
}

/** Known artifact MIME-ish type words → Seti definition ids (vs-seti theme,
 *  same associations VS Code's own picker would make). Seti has NO PowerPoint
 *  icon — .pptx shows the generic file icon in VS Code too, so 'powerpoint'
 *  and bare 'code'/'text' fall back to _default. */
const TYPE_DEFS: Record<string, string> = {
  image: '_image',
  pdf: '_pdf',
  html: '_html',
  video: '_video',
  audio: '_audio',
  csv: '_csv',
  code: '_default',
  text: '_default',
  word: '_word',
  excel: '_xls',
  powerpoint: '_default',
  markdown: '_markdown',
};

/** VS Code resolution: filename (fileNames/fileExtensions tables) first, then
 * the artifact type word, then the generic file icon. */
function iconDefFor(file: MessageFile, scheme: IconScheme): SetiIcon {
  const name = file.name || file.url.split('/').pop() || '';
  if (name.includes('.')) return resolveSetiIcon(name, scheme);
  const type = (file.type || '').toLowerCase();
  const defId = TYPE_DEFS[type];
  if (defId) return SETI_DEFS[defId] ?? SETI_DEFS._default;
  if (type) return resolveSetiIcon(`${type}.txt`, scheme);
  return SETI_DEFS._default;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/**
 * Web-dev scene identity — section icon/title/badge keep the sanctioned
 * agentScenes.web_dev hue via hex-alpha derivation (token-derived, no raw
 * literals): B3 ≈ 70% text alpha, 2E ≈ 18% badge fill.
 */
const WEB_DEV = agentScenes.web_dev;
const SCENE_TEXT = `${WEB_DEV}B3`;
const SCENE_FILL = `${WEB_DEV}2E`;

const createStyles = (t: ColorPalette) =>
  StyleSheet.create({
    section: { marginTop: 8, paddingHorizontal: 12 },
    sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
    sectionTitle: { color: SCENE_TEXT, fontSize: 11, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
    count: {
      color: SCENE_TEXT,
      fontSize: 10,
      fontWeight: '700',
      backgroundColor: SCENE_FILL,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 8,
      overflow: 'hidden',
    },
    card: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 44,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: t.surfaceSecondary,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: t.border,
      marginBottom: 6,
    },
    cardText: { flex: 1 },
    cardName: { color: t.foreground, fontSize: 13, fontWeight: '500' },
    cardMeta: { color: t.muted, fontSize: 11, marginTop: 1 },
    more: { color: t.muted, fontSize: 11, textAlign: 'center', paddingVertical: 4 },
  });

export const AgentOutput = memo(({ files, onOpenWorkspaceFile }: AgentOutputProps) => {
  const scheme = resolveScheme(useColorScheme()) as IconScheme;
  const t = theme(scheme);
  const styles = useMemo(() => createStyles(t), [t]);
  if (!files || files.length === 0) return null;

  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Icon name="gesture-tap-button" size={15} color={WEB_DEV} />
        <Text style={styles.sectionTitle}>Agent output</Text>
        <Text style={styles.count}>{files.length}</Text>
      </View>
      {files.slice(0, 12).map((file, i) => {
        const name = file.name || file.url.split('/').pop() || `artifact ${i + 1}`;
        const def = iconDefFor(file, scheme);
        const isUrl = typeof file.url === 'string' && file.url.startsWith('http');
        const handlePress = (): void => {
          if (isUrl) void Linking.openURL(file.url);
          else onOpenWorkspaceFile?.(file.url);
        };
        return (
          <Pressable
            key={`${file.url}-${i}`}
            accessibilityRole="button"
            accessibilityLabel={`Open artifact ${name}`}
            onPress={handlePress}
            style={({ pressed }) => [styles.card, pressed && { opacity: 0.7 }]}
          >
            {/* VS Code file representation — Seti glyph in its 16px box with
                the theme's own fontColor (unaffected by app palette).
                boxSize/height are PINNED to the pre-2× tree scale (20/26):
                these are artifact-card icons, not the file tree, so the 2×
                tree request (2026-09-23) doesn't inflate them; the height-
                derived glyph font keeps the rendering pixel-identical. */}
            <SetiGlyph def={def} boxSize={20} height={26} />
            <View style={styles.cardText}>
              <Text style={styles.cardName} numberOfLines={1}>
                {name}
              </Text>
              <Text style={styles.cardMeta} numberOfLines={1}>
                {file.type ? `${file.type} · ` : ''}
                {isUrl ? hostOf(file.url) : 'workspace file'}
              </Text>
            </View>
            <Icon name="chevron-right" size={16} color={t.muted} />
          </Pressable>
        );
      })}
      {files.length > 12 && (
        <Text style={styles.more}>+{files.length - 12} more artifacts</Text>
      )}
    </View>
  );
});

AgentOutput.displayName = 'AgentOutput';
