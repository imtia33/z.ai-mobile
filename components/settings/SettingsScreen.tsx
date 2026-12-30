/**
 * SettingsScreen — mobile port of Amplify's `@settings` ControlPanel.
 *
 * FORM (Amplify, ported — see /home/z/my-project/Amplify/app/components/@settings/):
 *   - core/ControlPanel.tsx → header (back + "Control Panel" title) + tabs list + content panes
 *     (getTabComponent switch). Here: back header + segmented tab rail (phone) / left tab rail
 *     (wide) + pane switch — the exact tabs-list + panes anatomy, mobile-adapted.
 *   - core/constants.tsx    → TAB_LABELS / TAB_DESCRIPTIONS / TAB_ICONS → TABS config below.
 *   - shared/components/TabTile.tsx → active-tab styling (blue-500/10 bg, blue text).
 *   - tabs/settings/SettingsTab.tsx → row anatomy: label + description + control (justify-between)
 *     inside rounded-lg cards → SettingsRow / SectionCard below.
 *   - tabs/profile/ProfileTab.tsx   → identity card (avatar + name + email) → ProfilePane.
 *   - styles/variables.scss         → primary/border/depth-surface intent
 *     (all of it re-anchored onto constants/tokens.ts in theme-fix-F).
 *
 * MOUNTING (user directive, round 8): the /settings route is gone — this
 * screen now mounts inside SettingsSheet, a two-detent (60%/92%)
 * HeroUI-styled @expo/ui bottom sheet
 * presented from the chat screen (opened via the header user popup's
 * Settings item). Pass `onClose` to re-target the header's back button at
 * sheet dismissal; without it the screen behaves as before (router.back()).
 *
 * SUBSTANCE (z.ai documented APIs only — zai-docs R1–R12):
 *   Profile   → GET /api/v1/auths/ session shape (R1 §4.1–4.3) via useSession.
 *   Appearance→ R12 §5.2 theme vocabulary (light/dark/oled-dark/system), stored in SecureStore
 *               'theme-pref' as groundwork only (no runtime wiring — RULES.md dark-first).
 *   Models    → GET /api/models (R4) via lib/chat-api fetchModels, read-only.
 *   Workspace → R8 facts: server-side sandboxes, user_limit_reached SSE error_type, exact
 *               quota count is server-side (unknown) → "See dashboard" link-out.
 *   Data      → R3 §5.1 export shape: GET /api/v1/chats/all/archived → Chat[] → JSON file.
 *   About     → app version, charter statement, R1–R12 research refs.
 */
import { useAppTheme, type ThemePref } from '@/lib/theme';
import {
    BottomSheetModal,
    BottomSheetView,
    type BottomSheetMethods,
} from '@expo/ui/community/bottom-sheet';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { Button } from 'heroui-native';
import {
    forwardRef,
    useCallback,
    useEffect,
    useImperativeHandle,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react';
import {
    ActivityIndicator,
    Alert,
    Image,
    Platform,
    Pressable,
    ScrollView,
    Text,
    useColorScheme,
    useWindowDimensions,
    View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { WorkspaceDashboardBody } from '@/components/workbench/WorkspaceDashboard';
import { alpha, resolveScheme, theme, type ColorPalette } from '@/constants/tokens';
import { useFontPrefs, resolveFontFamily, type FontOption } from '@/lib/font-prefs';
import { resolveAvatarSource } from '@/lib/avatar';
import type { AuthMethod, SessionUser } from '@/lib/api';
import { api } from '@/lib/api';
import { fetchModels } from '@/lib/chat-api';
import { useSession } from '@/lib/session';
import { showErrorToast, showToast } from '@/lib/toast';
import type { Chat, Model, ModelCapabilities } from '@/lib/types';

// ─── Palette (token-anchored — constants/tokens.ts is the single source) ────
// theme-fix-F: the hand-written Palette interface + hardcoded palette(isDark)
// function are DELETED. The legacy Amplify key names survive as a thin MAPPED
// VIEW over theme(scheme) so every pane call site below stays untouched —
// each value is a pure token read now.

function makePalette(c: ColorPalette) {
  return {
    bg: c.background,
    surface: c.surface,
    surfaceAlt: c.surfaceSecondary,
    border: c.border,
    text: c.foreground,
    muted: c.muted,
    primary: c.chatAccent, // ratified chat identity
    primarySoft: c.elements.itemBackgroundAccent, // accent-soft
    primaryBorder: alpha.chatAccent[30],
    danger: c.danger,
    success: c.success,
  };
}

type Palette = ReturnType<typeof makePalette>;

// ─── Tabs config (mirrors core/constants.tsx TAB_LABELS/DESCRIPTIONS/ICONS) ─

export type TabId = 'profile' | 'appearance' | 'models' | 'workspace' | 'data' | 'about';

interface TabDef {
  id: TabId;
  label: string;
  description: string;
  icon: string;
}

const TABS: TabDef[] = [
  { id: 'profile', label: 'Profile', description: 'Session identity and sign-out', icon: 'account-circle-outline' },
  { id: 'appearance', label: 'Appearance', description: 'Theme preference', icon: 'theme-light-dark' },
  { id: 'models', label: 'Models', description: 'Platform catalog + capability chips', icon: 'cube-outline' },
  { id: 'workspace', label: 'Workspace', description: 'Agent workspaces and quota', icon: 'server' },
  { id: 'data', label: 'Data', description: 'Chat export', icon: 'database-outline' },
  { id: 'about', label: 'About', description: 'Version and platform', icon: 'information-outline' },
];

// ─── Theme preference (R12 §5.2 vocabulary — LIVE via lib/theme) ────────────

// The pref type + persistence live in lib/theme.tsx (the provider that
// APPLIES the choice through Appearance.setColorScheme at the app root).
// This pane reads/writes the same context — Settings, the drawer user-menu
// switch and every useColorScheme() consumer stay in sync by construction.

const THEME_OPTIONS: Array<{ value: ThemePref; label: string; description: string }> = [
  { value: 'dark', label: 'Dark Mode', description: 'Default — dark-first per RULES.md' },
  { value: 'oled-dark', label: 'OLED Dark Mode', description: 'Deeper blacks' },
  { value: 'light', label: 'Light Mode', description: 'Light theme' },
  { value: 'system', label: 'System', description: 'Follow the OS setting' },
];

// ─── Capability chips (R4 §1 — sparse booleans; truthy only) ────────────────

const CAPABILITIES: Array<[keyof ModelCapabilities, string]> = [
  ['agent_mode', 'Agent'],
  ['vision', 'Vision'],
  ['think', 'Thinking'],
  ['web_search', 'Web Search'],
  ['reasoning_effort', 'Reasoning'],
  ['preview_mode', 'Preview'],
  ['file_qa', 'File QA'],
];

// ─── Shared building blocks ──────────────────────────────────────────────────

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

/** Avatar — authenticated source resolution via lib/avatar.ts: absolute
 *  OAuth-provider URLs render directly; RELATIVE z.ai paths (the
 *  cookie-gated files endpoint, R6 §5 L122) load with the session JWT as
 *  `Cookie: token=…` + Bearer headers when a token is supplied — without a
 *  token they would 401, so they fall back to the initial tile. */
function Avatar({ uri, name, size, t, token }: { uri?: string; name: string; size: number; t: Palette; token?: string | null }) {
  const source = resolveAvatarSource(uri, token ?? null);
  if (source) {
    return <Image source={source} alt={`${name} avatar`} style={{ width: size, height: size, borderRadius: size / 2 }} />;
  }
  // "/user.png" (R1 §4.1), empty, or an unauthenticated relative path — render an initial tile.
  const initial = (name || 'Z').charAt(0).toUpperCase();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: t.primarySoft,
        borderWidth: 1,
        borderColor: t.primaryBorder,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: size * 0.42, fontWeight: '700', color: t.primary }}>{initial}</Text>
    </View>
  );
}

/** Amplify SettingsTab section card: rounded container + icon + title. */
function SectionCard({ title, icon, t, children }: { title: string; icon?: string; t: Palette; children: ReactNode }) {
  return (
    <View
      style={{
        backgroundColor: t.surface,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: t.border,
        padding: 16,
        marginBottom: 16,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        {icon ? <Icon name={icon} size={16} color={t.primary} /> : null}
        <Text style={{ fontSize: 14, fontWeight: '600', color: t.text, marginLeft: icon ? 8 : 0 }}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

/**
 * Amplify settings row: label + description on the left, control on the right
 * (`flex items-center justify-between` in tabs/settings/SettingsTab.tsx).
 */
function SettingsRow({
  label,
  description,
  control,
  onPress,
  danger,
  last,
  labelStyle,
  t,
}: {
  label: string;
  description?: string;
  control?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  last?: boolean;
  /** [round 45] font-picker rows preview each option in its own face. */
  labelStyle?: { fontFamily?: string };
  t: Palette;
}) {
  const rowBase = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    minHeight: 48,
    paddingVertical: 10,
    borderBottomWidth: last ? 0 : 1,
    borderBottomColor: t.border,
  };
  const inner = (
    <>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={[{ fontSize: 15, fontWeight: '500', color: danger ? t.danger : t.text }, labelStyle]}>
          {label}
        </Text>
        {description ? (
          <Text style={[{ fontSize: 13, color: t.muted, marginTop: 2 }, labelStyle]}>{description}</Text>
        ) : null}
      </View>
      {control}
    </>
  );
  if (!onPress) {
    return <View style={rowBase}>{inner}</View>;
  }
  return (
    <Pressable
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [rowBase, { opacity: pressed ? 0.55 : 1 }]}
    >
      {inner}
    </Pressable>
  );
}

function ValueText({ value, t }: { value: string; t: Palette }) {
  return (
    <Text style={{ fontSize: 13, fontWeight: '500', color: t.muted, maxWidth: 170 }} numberOfLines={1}>
      {value}
    </Text>
  );
}

function CapabilityChip({ label, t }: { label: string; t: Palette }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        height: 24,
        paddingHorizontal: 8,
        borderRadius: 7,
        backgroundColor: t.primarySoft,
        borderWidth: 1,
        borderColor: t.primaryBorder,
      }}
    >
      <Icon name="check" size={11} color={t.primary} />
      <Text style={{ fontSize: 11, fontWeight: '600', color: t.primary, marginLeft: 3 }}>{label}</Text>
    </View>
  );
}

// ─── Profile pane (R1 §4.1–4.3 session shape) ────────────────────────────────

function ProfilePane({
  t,
  user,
  authMethod,
  token,
  onSignOut,
}: {
  t: Palette;
  user: SessionUser | null;
  authMethod: AuthMethod | null;
  /** Session JWT — authenticates the avatar when profile_image_url is a
   *  relative (cookie-gated) z.ai path (lib/avatar.ts). */
  token?: string | null;
  onSignOut: () => Promise<void>;
}) {
  const confirmSignOut = () => {
    Alert.alert(
      'Sign out',
      'Clear the stored session on this device? A guest session is created automatically on next boot.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: () => void onSignOut() },
      ],
    );
  };

  if (!user) {
    return (
      <SectionCard title="Session" icon="account-circle-outline" t={t}>
        <Text style={{ fontSize: 14, color: t.muted }}>No active session.</Text>
      </SectionCard>
    );
  }

  const methodLabel = authMethod === 'guest' ? 'Guest session' : 'Zynx account';

  return (
    <>
      <SectionCard title="Identity" icon="account-circle-outline" t={t}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
          <Avatar uri={user.profile_image_url} name={user.name} size={56} token={token} t={t} />
          <View style={{ flex: 1, marginLeft: 14 }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: t.text }} numberOfLines={1}>
              {user.name}
            </Text>
            <Text style={{ fontSize: 13, color: t.muted, marginTop: 2 }} numberOfLines={1}>
              {user.email || '—'}
            </Text>
            <View style={{ flexDirection: 'row', marginTop: 6 }}>
              <View style={{ paddingHorizontal: 8, height: 22, borderRadius: 7, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 11, fontWeight: '600', color: t.primary }}>{user.role}</Text>
              </View>
            </View>
          </View>
        </View>
        <SettingsRow label="User ID" description="Account identifier" control={<ValueText value={user.id} t={t} />} t={t} />
        <SettingsRow label="Sign-in method" description="How this device authenticated" control={<ValueText value={methodLabel} t={t} />} t={t} />
        <SettingsRow label="Identity provider" description="Service used to sign in" control={<ValueText value={user.idp} t={t} />} t={t} />
        <SettingsRow
          label="Session expiry"
          description="When the current session ends"
          last
          control={<ValueText value={user.expires_at ? formatDate(user.expires_at) : 'None (no exp)'} t={t} />}
          t={t}
        />
      </SectionCard>

      <Button variant="ghost" onPress={confirmSignOut} style={{ minHeight: 48 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="logout-variant" size={18} color={t.danger} />
          <Text style={{ fontSize: 15, fontWeight: '600', color: t.danger, marginLeft: 8 }}>Sign out</Text>
        </View>
      </Button>
    </>
  );
}

// ─── Appearance pane (R12 §5.2 vocabulary + round-45 font pickers) ──────────

function AppearancePane({ t }: { t: Palette }) {
  // lib/theme context — setPref persists AND applies immediately.
  const { pref, setPref } = useAppTheme();
  // [round 45] font prefs — app font + markdown font are TWO INDEPENDENT
  // knobs (user directive: "they can have one font for markdown and another
  // for app preferences"). setAppFont/setMarkdownFont persist, apply the
  // module state the render patch reads, and bump fontEpoch → the root shell
  // re-keys the navigator so every mounted <Text> re-renders with the new
  // face. Each row label previews in its own family.
  const { appFont, markdownFont, setAppFont, setMarkdownFont, options: fontOptions } = useFontPrefs();

  const renderFontRow = (
    option: FontOption,
    isActive: boolean,
    onPick: (id: string) => void,
    isLast: boolean,
  ) => (
    <SettingsRow
      key={option.id || 'default'}
      label={option.label}
      description={option.description}
      last={isLast}
      onPress={() => onPick(option.id)}
      control={
        <Icon
          name={isActive ? 'check-circle' : 'circle-outline'}
          size={22}
          color={isActive ? t.primary : t.muted}
        />
      }
      labelStyle={option.family ? { fontFamily: resolveFontFamily(option.family) } : undefined}
      t={t}
    />
  );

  return (
    <>
      <SectionCard title="Theme" icon="theme-light-dark" t={t}>
        {THEME_OPTIONS.map((opt, i) => (
          <SettingsRow
            key={opt.value}
            label={opt.label}
            description={opt.description}
            last={i === THEME_OPTIONS.length - 1}
            onPress={() => setPref(opt.value)}
            control={
              <Icon name={pref === opt.value ? 'check-circle' : 'circle-outline'} size={22} color={pref === opt.value ? t.primary : t.muted} />
            }
            t={t}
          />
        ))}
      </SectionCard>

      <SectionCard title="App font" icon="format-font" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19, marginBottom: 4 }}>
          The typeface for the whole app — screens, menus, composer and headers. Each option
          previews in its own face.
        </Text>
        {fontOptions.map((opt, i) =>
          renderFontRow(opt, appFont === opt.id, setAppFont, i === fontOptions.length - 1),
        )}
      </SectionCard>

      <SectionCard title="Markdown font" icon="file-document-outline" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19, marginBottom: 4 }}>
          The typeface for chat answers and markdown prose — independent from the app font, so
          you can read in a serif while the UI stays sans. Code blocks keep the mono face.
        </Text>
        {fontOptions.map((opt, i) =>
          renderFontRow(opt, markdownFont === opt.id, setMarkdownFont, i === fontOptions.length - 1),
        )}
      </SectionCard>

      <SectionCard title="Note" icon="information-outline" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19 }}>
          The choice applies instantly across the whole app (Appearance override in lib/theme) and persists
          under the theme-pref storage key. The drawer account menu has the same toggle as a switch. Dark is
          the default (RULES.md dark-first); System follows the OS setting. The accent color and both font
          picks persist separately.
        </Text>
      </SectionCard>
    </>
  );
}

// ─── Models pane (GET /api/models, R4 — read-only) ───────────────────────────

function ModelsPane({ t }: { t: Palette }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<Model[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchModels();
      setModels(res?.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // queueMicrotask: load() flips `loading` synchronously, and calling it
    // directly in the effect body is a react-hooks/set-state-in-effect
    // violation. Deferring keeps the exact same semantics (the Retry button
    // still calls load() directly from its event handler).
    queueMicrotask(() => void load());
  }, [load]);

  return (
    <>
      <SectionCard title={`Model catalog${models.length ? ` — ${models.length}` : ''}`} icon="cube-outline" t={t}>
        {loading ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }}>
            <ActivityIndicator size="small" color={t.primary} />
            <Text style={{ fontSize: 14, color: t.muted, marginLeft: 10 }}>Loading models…</Text>
          </View>
        ) : error ? (
          <View>
            <Text style={{ fontSize: 13, color: t.danger, lineHeight: 19 }}>{error}</Text>
            <View style={{ marginTop: 10 }}>
              <Button variant="ghost" onPress={() => void load()} style={{ minHeight: 44, alignSelf: 'flex-start' }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: t.primary }}>Retry</Text>
              </Button>
            </View>
          </View>
        ) : (
          models.map((m, i) => {
            const caps = m.info?.meta?.capabilities;
            const chips = CAPABILITIES.filter(([key]) => caps?.[key] === true).map(([, label]) => label);
            const desc = m.info?.meta?.description;
            return (
              <View
                key={m.id}
                style={{
                  paddingVertical: 12,
                  borderBottomWidth: i === models.length - 1 ? 0 : 1,
                  borderBottomColor: t.border,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: t.text, flex: 1 }} numberOfLines={1}>
                    {m.name}
                  </Text>
                  <Text style={{ fontSize: 11, color: t.muted, marginLeft: 8 }}>{m.owned_by}</Text>
                </View>
                <Text style={{ fontSize: 12, color: t.muted, fontFamily: 'monospace', marginTop: 2 }} numberOfLines={1}>
                  {m.id}
                </Text>
                {desc ? (
                  <Text style={{ fontSize: 13, color: t.muted, marginTop: 4, lineHeight: 18 }} numberOfLines={2}>
                    {desc}
                  </Text>
                ) : null}
                {chips.length ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                    {chips.map((c) => (
                      <CapabilityChip key={c} label={c} t={t} />
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </SectionCard>

      <SectionCard title="Read-only" icon="lock-outline" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19 }}>
          Model selection happens in the composer and is locked once a conversation has messages
          (each turn stamps its own model). This list is informational.
        </Text>
      </SectionCard>
    </>
  );
}

// ─── Workspace pane (R8 facts — quota count is server-side) ──────────────────

function WorkspacePane({ t }: { t: Palette }) {
  return (
    <>
      <SectionCard title="Agent workspaces" icon="server" t={t}>
        <SettingsRow
          label="Execution"
          description="Full-stack agent projects run on our servers — this app is the viewer."
          control={<ValueText value="Server-side" t={t} />}
          t={t}
        />
        <SettingsRow
          label="When the limit is hit"
          description="If the service is busy, the app retries automatically."
          control={<ValueText value="Automatic retry" t={t} />}
          t={t}
        />
      </SectionCard>

      {/* Live active-workspace dashboard — the web's "Active workspace
          management" panel, natively: GET /workspaces/user-fc list with
          Last Conversation / TTL columns and per-row Release (DELETE
          /workspaces/{id}). Releases free a sandbox slot so a new agent
          chat can start (the 3-concurrent sandbox limit). */}
      <SectionCard title="Active workspaces" icon="open-in-new" t={t}>
        <View style={{ paddingBottom: 4 }}>
          <WorkspaceDashboardBody />
        </View>
      </SectionCard>
    </>
  );
}

// ─── Data pane (R3 §5.1 export shape) ────────────────────────────────────────

function DataPane({ t }: { t: Palette }) {
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    setExporting(true);
    try {
      // R3 §5.1 — the web client exports archived chats client-side:
      // GET /api/v1/chats/all/archived → Chat[] → Blob → archived-chat-export-<ts>.json
      const chats = await api.request<Chat[]>('/api/v1/chats/all/archived', { auth: true });
      const count = Array.isArray(chats) ? chats.length : 0;
      const filename = `archived-chat-export-${Date.now()}.json`;
      // TODO(6-f): writing the file to disk needs a storage/share capability
      // (not installed — no-new-packages rule). The fetch + filename above
      // match R3 §5.1 exactly; the blob save lands with the R6 file pipeline.
      Alert.alert(
        'Export ready',
        `${count} archived chat${count === 1 ? '' : 's'} fetched for ${filename}.\n\nExport is being improved — not available yet.`,
      );
    } catch (err) {
      Alert.alert('Export failed', err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <SectionCard title="Export chats" icon="database-outline" t={t}>
        <SettingsRow
          label="Endpoint"
          description="All archived chats on this account."
          control={<ValueText value="Archived chats" t={t} />}
          t={t}
        />
        <SettingsRow
          label="Output format"
          description="JSON array of full Chat records (messages, history, params, meta)."
          control={<ValueText value="archived-chat-export-<ts>.json" t={t} />}
          t={t}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, marginTop: 4 }}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={{ fontSize: 15, fontWeight: '500', color: t.text }}>Run export</Text>
            <Text style={{ fontSize: 13, color: t.muted, marginTop: 2 }}>
              Guests keep temporary chats only — expect an empty result.
            </Text>
          </View>
          <Button variant="primary" onPress={() => void handleExport()} isDisabled={exporting}>
            {exporting ? 'Exporting…' : 'Export'}
          </Button>
        </View>
      </SectionCard>

      <SectionCard title="Import (read-only)" icon="import" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19 }}>
          Importing chats from a file is not available yet — it will arrive with
          file picking support.
        </Text>
      </SectionCard>
    </>
  );
}

// ─── About pane ──────────────────────────────────────────────────────────────
// [WAVE66-UI] Charter + Research-basis sections REMOVED (internal-mechanics
// sweep): the port lineage, API research corpus and dev-machine paths stay
// out of the shipped UI — only version + platform remain.

function AboutPane({ t }: { t: Palette }) {
  const version = Constants.expoConfig?.version ?? '1.0.0';

  return (
    <>
      <SectionCard title="App" icon="information-outline" t={t}>
        <SettingsRow label="Version" description="App version" control={<ValueText value={version} t={t} />} t={t} />
        <SettingsRow
          label="Platform"
          description="Runtime environment"
          last
          control={<ValueText value={`${Platform.OS} ${String(Platform.Version ?? '')}`.trim()} t={t} />}
          t={t}
        />
      </SectionCard>

    </>
  );
}

// ─── Screen (ControlPanel anatomy: header + tabs list + content pane) ────────

interface SettingsScreenProps {
  /** Sheet mode: closes the sheet instead of router.back(). */
  onClose?: () => void;
  /** Pre-selected pane. Invalid ids fall back to 'profile'. */
  initialTab?: TabId;
}

export function SettingsScreen({ onClose, initialTab }: SettingsScreenProps) {
  const router = useRouter();
  const { user, token, authMethod, signOut } = useSession();
  // The theme context IS the effective scheme (Appearance override applied at
  // the root) — same source DrawerUserBar reads.
  const { isDark } = useAppTheme();
  const t = useMemo(() => makePalette(theme(isDark ? 'dark' : 'light')), [isDark]);
  const [activeTab, setActiveTab] = useState<TabId>(
    initialTab && TABS.some((d) => d.id === initialTab) ? initialTab : 'profile',
  );
  const { width } = useWindowDimensions();
  const isWide = width >= 768;

  const activeDef = TABS.find((d) => d.id === activeTab) ?? TABS[0];

  // Mirrors Amplify getTabComponent(activeTab) switch.
  const renderPane = () => {
    switch (activeTab) {
      case 'profile':
        return <ProfilePane t={t} user={user} authMethod={authMethod} token={token} onSignOut={signOut} />;
      case 'appearance':
        return <AppearancePane t={t} />;
      case 'models':
        return <ModelsPane t={t} />;
      case 'workspace':
        return <WorkspacePane t={t} />;
      case 'data':
        return <DataPane t={t} />;
      case 'about':
        return <AboutPane t={t} />;
      default:
        return null;
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      {/* Header — ControlPanel.tsx: back chevron + title (+ session chip instead of AvatarDropdown) */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 8,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderBottomColor: t.border,
        }}
      >
        <Pressable
          onPress={onClose ?? (() => router.back())}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="arrow-left" size={22} color={t.text} />
        </Pressable>
        <View style={{ flex: 1, marginLeft: 4 }}>
          <Text style={{ fontSize: 17, fontWeight: '600', color: t.text }}>Control Panel</Text>
          <Text style={{ fontSize: 11, color: t.muted, marginTop: 1 }} numberOfLines={1}>
            {activeDef.label} — {activeDef.description}
          </Text>
        </View>
        <View
          style={{
            paddingHorizontal: 9,
            height: 26,
            borderRadius: 8,
            backgroundColor: t.surfaceAlt,
            borderWidth: 1,
            borderColor: t.border,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 8,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: '600', color: t.muted }}>{authMethod ?? 'no session'}</Text>
        </View>
      </View>

      {isWide ? (
        // Wide layout — the literal left tab rail + content pane.
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={{ width: 224, borderRightWidth: 1, borderRightColor: t.border, padding: 8 }}>
            <ScrollView showsVerticalScrollIndicator={false}>
              {TABS.map((def) => {
                const active = def.id === activeTab;
                return (
                  <Pressable
                    key={def.id}
                    onPress={() => setActiveTab(def.id)}
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      minHeight: 48,
                      paddingHorizontal: 12,
                      borderRadius: 10,
                      marginBottom: 4,
                      backgroundColor: active ? t.primarySoft : pressed ? t.surfaceAlt : 'transparent',
                    })}
                  >
                    <Icon name={def.icon} size={20} color={active ? t.primary : t.muted} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={{ fontSize: 15, fontWeight: active ? '600' : '500', color: active ? t.primary : t.text }}>
                        {def.label}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
            {renderPane()}
          </ScrollView>
        </View>
      ) : (
        // Phone layout — segmented tab rail (TabTile active styling) + content pane.
        <View style={{ flex: 1 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8, gap: 8 }}
          >
            {TABS.map((def) => {
              const active = def.id === activeTab;
              return (
                <Pressable
                  key={def.id}
                  onPress={() => setActiveTab(def.id)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    minHeight: 44,
                    paddingHorizontal: 14,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: active ? t.primaryBorder : t.border,
                    backgroundColor: active ? t.primarySoft : pressed ? t.surfaceAlt : 'transparent',
                  })}
                >
                  <Icon name={def.icon} size={18} color={active ? t.primary : t.muted} />
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: active ? '600' : '500',
                      color: active ? t.primary : t.text,
                      marginLeft: 7,
                    }}
                  >
                    {def.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
            {renderPane()}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

// ─── Settings sheet (user directive: settings opens as a bottom sheet) ─────
// Same mounting pattern as ConfigSheet/AttachSheet (Rule 4.5): @expo/ui
// community BottomSheetModal, ref exposes the BottomSheetMethods surface,
// themed background, pan-down to close.
// DESIGN (heroui-native example ideology): two detents (60% / 92%) instead
// of a single fixed 70% — the sheet opens at a comfortable height and the
// user can pull it near full-screen for the deep panes (Accounts, Models).
// Over-drag is disabled so the top detent feels like a capped screen.

export type SettingsSheetRef = BottomSheetMethods;

export const SettingsSheet = forwardRef<SettingsSheetRef>(function SettingsSheet(_props, ref) {
  const sheetRef = useRef<BottomSheetMethods>(null);
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);

  useImperativeHandle(ref, () => ({
    present: () => sheetRef.current?.present(),
    close: () => sheetRef.current?.close(),
    dismiss: () => sheetRef.current?.dismiss(),
    expand: () => sheetRef.current?.expand(),
    collapse: () => sheetRef.current?.collapse(),
    snapToIndex: (i: number) => sheetRef.current?.snapToIndex(i),
    snapToPosition: (p: string | number) => sheetRef.current?.snapToPosition(p),
    forceClose: () => sheetRef.current?.forceClose(),
  }));

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={['60%', '92%']}
      enableDynamicSizing={false}
      enableOverDrag={false}
      enablePanDownToClose={true}
      backgroundStyle={{ backgroundColor: c.overlay }}
    >
      <BottomSheetView style={{ flex: 1 }}>
        <SettingsScreen onClose={() => sheetRef.current?.close()} />
      </BottomSheetView>
    </BottomSheetModal>
  );
});
