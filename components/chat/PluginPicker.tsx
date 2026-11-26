/**
 * PluginPicker — the composer's plugins sheet (WAVE69/70 port, mobile
 * edition — same behavior as the Windows app's picker).
 *
 * Tapping the plug icon button in the composer's bottom action row opens
 * this sheet (plain RN Modal — the SelectTextSheet idiom; bottom-sheet drag
 * gestures are kept away from row taps). Rows: name + description +
 * category chip + live state; tap to toggle selection (uninstalled optional
 * plugins install first). [WAVE70] oauth-kind rows carry a Connect button:
 * the OAuth page opens in the SYSTEM browser (Linking.openURL — user
 * directive: never an embedded webview/iframe), the sheet polls the
 * connection request and flips the row when the server reports connected.
 * im-bind (QR) plugins point at chat.z.ai for now.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

import { theme, resolveScheme, type ColorPalette } from '@/constants/tokens';
import { useSession } from '@/lib/session';
import {
  pluginName,
  pluginDescription,
  pluginConnectKind,
  type PluginRecord,
} from '@/lib/plugins-api';
import { store, usePluginStore } from '@/lib/plugin-store';

/** Category chip colors (the Windows picker's mapping). */
function categoryChip(category: string, tokens: ColorPalette): { label: string; color: string; bg: string } {
  const c = (category || '').toLowerCase();
  if (c.includes('product') || c.includes('tool'))
    return { label: 'Productivity', color: tokens.elements.textPrimary, bg: tokens.elements.bgDepth3 };
  if (c.includes('develop') || c.includes('code'))
    return { label: 'Developer', color: '#4099FF', bg: 'rgba(64,153,255,0.14)' };
  if (c.includes('design') || c.includes('creative'))
    return { label: 'Design', color: '#E0912F', bg: 'rgba(224,145,47,0.14)' };
  return { label: 'Tools', color: tokens.elements.textPrimary, bg: tokens.elements.bgDepth3 };
}

export function PluginPicker({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const scheme = resolveScheme(useColorScheme());
  const tokens = theme(scheme);
  const styles = useMemo(() => makeStyles(tokens), [tokens]);
  const { user } = useSession();
  const { catalog, loading, selectedRefs, installingIds, installErrors, connectingIds, version } =
    usePluginStore();
  const [filter, setFilter] = useState<'all' | 'installed'>('all');

  useEffect(() => {
    if (visible) void store.refresh();
  }, [visible]);

  const rows = useMemo(() => {
    const list = filter === 'installed'
      ? catalog.filter(p => p.state === 'installed' || selectedRefs.includes(p.plugin_id))
      : catalog;
    return [...list].sort((a, b) => {
      const sa = selectedRefs.includes(a.plugin_id) ? 0 : 1;
      const sb = selectedRefs.includes(b.plugin_id) ? 0 : 1;
      return sa - sb || a.sort - b.sort;
    });
    // version: catalog/selection bumps re-derive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, filter, selectedRefs, version]);

  const toggle = useCallback((p: PluginRecord) => {
    if (!user) return; // guest — rows render dimmed; taps stay no-ops
    void store.toggleSelected(p.plugin_id);
  }, [user]);

  const renderRow = (p: PluginRecord) => {
    const kind = pluginConnectKind(p);
    const unsupported = kind === 'unsupported' || !p.enabled;
    const selected = selectedRefs.includes(p.plugin_id);
    const installing = installingIds.includes(p.plugin_id);
    const connecting = connectingIds.includes(p.plugin_id);
    const error = installErrors[p.plugin_id];
    const chip = categoryChip(p.category, tokens);
    return (
      <Pressable
        key={p.plugin_id}
        accessibilityRole="button"
        accessibilityLabel={`${pluginName(p)} plugin${selected ? ' — selected' : ''}`}
        onPress={() => (unsupported ? undefined : toggle(p))}
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: pressed ? tokens.elements.bgDepth2 : 'transparent', opacity: unsupported ? 0.45 : 1 },
        ]}
      >
        <View
          style={[
            styles.rowIcon,
            { backgroundColor: selected ? '#4099FF' : tokens.elements.bgDepth3 },
          ]}
        >
          <MaterialCommunityIcons
            name={selected ? 'check-circle' : 'power-plug-outline'}
            size={16}
            color={selected ? '#fff' : tokens.elements.textSecondary}
          />
        </View>
        <View style={styles.rowBody}>
          <View style={styles.rowTitleLine}>
            <Text style={styles.rowTitle} numberOfLines={1}>
              {pluginName(p)}
            </Text>
            <View style={[styles.chip, { backgroundColor: chip.bg }]}>
              <Text style={[styles.chipText, { color: chip.color }]}>{chip.label}</Text>
            </View>
          </View>
          <Text style={styles.rowDesc} numberOfLines={2}>
            {error
              ? error
              : installing
                ? 'Installing…'
                : unsupported
                  ? 'Not available in this client yet'
                  : pluginDescription(p)}
          </Text>
          {kind === 'oauth' && !error ? (
            <Text style={styles.rowKind}>
              {connecting
                ? 'Waiting for authorization in your browser…'
                : p.state === 'installed'
                  ? 'Connected via OAuth'
                  : 'Connects via OAuth — authorize in your browser'}
            </Text>
          ) : null}
          {kind === 'im_bind' && !error ? (
            <Text style={styles.rowKind}>Connects via QR code binding (connect on chat.z.ai for now)</Text>
          ) : null}
        </View>
        {kind === 'oauth' ? (
          connecting ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Cancel connecting ${pluginName(p)}`}
              onPress={() => store.cancelConnect(p.plugin_id)}
              style={styles.connectCancel}
              hitSlop={{ top: 8, bottom: 8, left: 8 }}
            >
              <ActivityIndicator size="small" color="#4099FF" />
              <MaterialCommunityIcons name="close" size={13} color={tokens.elements.textSecondary} />
            </Pressable>
          ) : p.state !== 'installed' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Connect ${pluginName(p)}`}
              onPress={() => void store.connectExternal(p.plugin_id)}
              style={({ pressed }) => [
                styles.connectBtn,
                { opacity: pressed ? 0.8 : installing ? 0.5 : 1 },
              ]}
            >
              <Text style={styles.connectBtnText}>Connect</Text>
            </Pressable>
          ) : null
        ) : null}
        {p.state === 'installed' && p.uninstallable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Uninstall ${pluginName(p)}`}
            onPress={() => void store.uninstall(p.plugin_id)}
            style={styles.uninstallBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8 }}
          >
            <MaterialCommunityIcons name="close-circle-outline" size={16} color={tokens.elements.textSecondary} />
          </Pressable>
        ) : null}
      </Pressable>
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={onClose}
      accessibilityLabel="Plugins"
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityLabel="Close plugins" onPress={onClose} />
        <View style={styles.panel}>
          <View style={styles.header}>
            <Text style={styles.title}>Plugins</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              style={styles.closeBtn}
              hitSlop={{ top: 8, bottom: 8, left: 8 }}
            >
              <MaterialCommunityIcons name="close" size={20} color={tokens.elements.textPrimary} />
            </Pressable>
          </View>
          <View style={styles.filterRow}>
            {(['all', 'installed'] as const).map(f => (
              <Pressable
                key={f}
                accessibilityRole="button"
                accessibilityLabel={f === 'all' ? 'All plugins' : 'Installed plugins'}
                onPress={() => setFilter(f)}
                style={[styles.filterTab, filter === f && styles.filterTabActive]}
              >
                <Text style={[styles.filterTabText, filter === f && styles.filterTabTextActive]}>
                  {f === 'all' ? 'All' : 'Installed'}
                </Text>
              </Pressable>
            ))}
            <View style={{ flex: 1 }} />
            {selectedRefs.length > 0 ? (
              <Text style={styles.selectedCount}>{selectedRefs.length} selected</Text>
            ) : null}
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
            {loading && catalog.length === 0 ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color="#4099FF" />
                <Text style={styles.loadingText}>Loading plugins…</Text>
              </View>
            ) : rows.length === 0 ? (
              <Text style={styles.emptyText}>
                {filter === 'installed' ? 'No installed plugins yet.' : 'No plugins available.'}
              </Text>
            ) : (
              rows.map(renderRow)
            )}
          </ScrollView>
          <Text style={styles.footer}>
            Selected plugins attach to your next message. OAuth connects open in your browser.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

type PickerStyles = ReturnType<typeof makeStyles>;

function makeStyles(tokens: ColorPalette) {
  return StyleSheet.create({
    backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
    panel: {
      maxHeight: '82%',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      backgroundColor: tokens.elements.bgDepth1,
      borderTopWidth: 1,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: tokens.border,
      paddingBottom: 20,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 4,
    },
    title: { fontSize: 16, fontWeight: '600', color: tokens.elements.textPrimary },
    closeBtn: { padding: 8 },
    filterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 6,
    },
    filterTab: {
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 14,
      backgroundColor: tokens.elements.bgDepth3,
    },
    filterTabActive: { backgroundColor: 'rgba(64,153,255,0.18)' },
    filterTabText: { fontSize: 12, fontWeight: '500', color: tokens.elements.textSecondary },
    filterTabTextActive: { color: '#4099FF' },
    selectedCount: { fontSize: 11, color: tokens.elements.textTertiary },
    scroll: { flexGrow: 0 },
    scrollContent: { paddingHorizontal: 12, paddingTop: 4, paddingBottom: 8 },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 64,
      paddingHorizontal: 8,
      paddingVertical: 10,
      borderRadius: 12,
    },
    rowIcon: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rowBody: { flex: 1, minWidth: 0 },
    rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    rowTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: tokens.elements.textPrimary,
      flexShrink: 1,
    },
    chip: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
    chipText: { fontSize: 10, fontWeight: '600' },
    rowDesc: {
      fontSize: 12,
      color: tokens.elements.textSecondary,
      marginTop: 1,
    },
    rowKind: { fontSize: 10.5, color: tokens.elements.textTertiary, marginTop: 1 },
    connectBtn: {
      minHeight: 26,
      paddingHorizontal: 12,
      borderRadius: 13,
      backgroundColor: '#4099FF',
      alignItems: 'center',
      justifyContent: 'center',
    },
    connectBtnText: { fontSize: 12, fontWeight: '600', color: '#fff' },
    connectCancel: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6 },
    uninstallBtn: { padding: 6 },
    loadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      justifyContent: 'center',
      paddingVertical: 24,
    },
    loadingText: { fontSize: 13, color: tokens.elements.textSecondary },
    emptyText: { fontSize: 13, color: tokens.elements.textSecondary, textAlign: 'center', paddingVertical: 24 },
    footer: {
      fontSize: 11,
      color: tokens.elements.textTertiary,
      paddingHorizontal: 16,
      paddingTop: 6,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: tokens.border,
    },
  });
}
