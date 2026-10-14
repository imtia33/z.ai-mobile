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
// FX-5 — device licensing (Settings → License pane: status, server URL,
// manage/rebind entry). Read-only surface over lib/license.ts.
import {
  getLicenseSummary,
  isLicenseEnforced,
  recheck as recheckLicense,
  type LicenseSummary,
} from '@/lib/license';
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

import { AuthBottomSheet, type AuthBottomSheetRef, type AuthSheetMode, type CapturedAccountProfile } from '@/components/AuthWebView';
import { WorkspaceDashboardBody } from '@/components/workbench/WorkspaceDashboard';
import { alpha, resolveScheme, theme, type ColorPalette } from '@/constants/tokens';
import { listAccounts, getAccountToken, removeAccount, saveAccount, type AccountProfile } from '@/lib/accounts';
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

export type TabId = 'profile' | 'accounts' | 'appearance' | 'models' | 'workspace' | 'license' | 'data' | 'about';

interface TabDef {
  id: TabId;
  label: string;
  description: string;
  icon: string;
}

const TABS: TabDef[] = [
  { id: 'profile', label: 'Profile', description: 'Session identity and sign-out', icon: 'account-circle-outline' },
  { id: 'accounts', label: 'Accounts', description: 'Switch without re-login (39-2)', icon: 'account-multiple-outline' },
  { id: 'appearance', label: 'Appearance', description: 'Theme preference (R12 vocabulary)', icon: 'theme-light-dark' },
  { id: 'models', label: 'Models', description: 'Platform catalog + capability chips (R4)', icon: 'cube-outline' },
  { id: 'workspace', label: 'Workspace', description: 'Agent containers and quota (R8)', icon: 'server' },
  { id: 'license', label: 'License', description: 'Device activation (6h checks, 24h window)', icon: 'lock-outline' },
  { id: 'data', label: 'Data', description: 'Chat export (R3 §5.1)', icon: 'database-outline' },
  { id: 'about', label: 'About', description: 'Version, charter, research refs', icon: 'information-outline' },
];

// ─── Theme preference (R12 §5.2 vocabulary — LIVE via lib/theme) ────────────

// The pref type + persistence live in lib/theme.tsx (the provider that
// APPLIES the choice through Appearance.setColorScheme at the app root).
// This pane reads/writes the same context — Settings, the drawer user-menu
// switch and every useColorScheme() consumer stay in sync by construction.

const THEME_OPTIONS: Array<{ value: ThemePref; label: string; description: string }> = [
  { value: 'dark', label: 'Dark Mode', description: 'Default — dark-first per RULES.md' },
  { value: 'oled-dark', label: 'OLED Dark Mode', description: 'Deeper blacks (R12 §5.2 value)' },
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
  t,
}: {
  label: string;
  description?: string;
  control?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  last?: boolean;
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
        <Text style={{ fontSize: 15, fontWeight: '500', color: danger ? t.danger : t.text }}>{label}</Text>
        {description ? (
          <Text style={{ fontSize: 13, color: t.muted, marginTop: 2 }}>{description}</Text>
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
      'Clear the stored session on this device? A guest session is re-minted automatically on next boot (R1 §4.1).',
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

  const perms = user.permissions;
  const workspaceAccess = perms.workspace.models || perms.workspace.knowledge || perms.workspace.prompts || perms.workspace.tools;
  const publishing = perms.sharing.public_models || perms.sharing.public_knowledge || perms.sharing.public_prompts || perms.sharing.public_tools;
  const methodLabel = authMethod === 'guest' ? 'Guest (auto-minted)' : 'z.ai account';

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
        <SettingsRow label="User ID" description="Session UUID (R1 §4.3)" control={<ValueText value={user.id} t={t} />} t={t} />
        <SettingsRow label="Sign-in method" description="How this device authenticated" control={<ValueText value={methodLabel} t={t} />} t={t} />
        <SettingsRow label="Identity provider" description="idp claim" control={<ValueText value={user.idp} t={t} />} t={t} />
        <SettingsRow
          label="Session expiry"
          description="expires_at — guest JWTs carry none (R1 §4.1)"
          last
          control={<ValueText value={user.expires_at ? formatDate(user.expires_at) : 'None (no exp)'} t={t} />}
          t={t}
        />
      </SectionCard>

      <SectionCard title="Entitlements" icon="shield-account-outline" t={t}>
        <SettingsRow
          label="Chat persistence"
          description="chat.temporary_enforced (R1 §4.3)"
          control={<ValueText value={perms.chat.temporary_enforced ? 'Temporary' : 'Saved server-side'} t={t} />}
          t={t}
        />
        <SettingsRow
          label="Workspace access"
          description="workspace.models / knowledge / prompts / tools"
          control={<ValueText value={workspaceAccess ? 'Granted' : 'None (guest)'} t={t} />}
          t={t}
        />
        <SettingsRow
          label="Publishing"
          description="sharing.public_* permissions"
          control={<ValueText value={publishing ? 'Granted' : 'None (guest)'} t={t} />}
          t={t}
        />
        <SettingsRow
          label="Web search"
          description="features.web_search"
          last
          control={<ValueText value={perms.features.web_search ? 'Available' : 'Off'} t={t} />}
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

// ─── Appearance pane (R12 §5.2 vocabulary, groundwork only) ──────────────────

function AppearancePane({ t }: { t: Palette }) {
  // lib/theme context — setPref persists AND applies immediately.
  const { pref, setPref } = useAppTheme();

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

      <SectionCard title="Note" icon="information-outline" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19 }}>
          The choice applies instantly across the whole app (Appearance override in lib/theme) and persists
          under the theme-pref storage key. The drawer account menu has the same toggle as a switch. Dark is
          the default (RULES.md dark-first); System follows the OS setting.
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
            <Text style={{ fontSize: 14, color: t.muted, marginLeft: 10 }}>Loading GET /api/models …</Text>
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
          (each turn stamps its own model — R3 §2; FEATURES.md §5). This list is informational.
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
          description="Full-stack agent runs in server-side sandboxes (Next.js dev server) — the client is a viewer (R8)."
          control={<ValueText value="Server-side" t={t} />}
          t={t}
        />
        <SettingsRow
          label="When the limit is hit"
          description="429 → release dashboard → auto-retry (≤30); personal hourly quota and global limits surface their own popup/toast (web vy parity)."
          control={<ValueText value="Dashboard + retry" t={t} />}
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

// ─── License pane (FX-5 — desktop license-window + LICENSING-SERVER-URL.md) ──

/** Status label for the summary card (desktop status-pill vocabulary). */
function licenseStatusLabel(s: LicenseSummary | null): { label: string; degradedNote?: string } {
  if (!s) return { label: '—' };
  if (s.mode === 'ACTIVATED') {
    return {
      label: s.degraded ? 'Activated (reconnect soon)' : 'Activated',
      degradedNote: s.degraded ? s.message : undefined,
    };
  }
  if (s.mode === 'BRICKED') return { label: `Locked — ${s.reason ?? 'license problem'}`, degradedNote: s.message };
  if (s.mode === 'NEEDS_ACTIVATION') return { label: 'Not activated', degradedNote: s.message };
  return { label: 'Unknown' };
}

function licenseServerHost(url: string): string {
  try {
    return url.replace(/^https?:\/\//i, '').split('/')[0] || url;
  } catch {
    return url;
  }
}

function formatLeaseEpoch(epochS: number): string {
  try {
    const d = new Date(epochS * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch {
    return String(epochS);
  }
}

function LicensePane({ t }: { t: Palette }) {
  const router = useRouter();
  const [summary, setSummary] = useState<LicenseSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSummary(await getLicenseSummary());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // queueMicrotask: same react-hooks/set-state-in-effect deferral as the
    // Models pane — load() sets `loading` synchronously before its await.
    queueMicrotask(() => void load());
  }, [load]);

  const handleCheckAgain = async () => {
    setChecking(true);
    setNotice(null);
    try {
      const gate = await recheckLicense();
      setNotice(
        gate.mode === 'ACTIVATED'
          ? 'License verified with the server.'
          : (gate.message ?? 'This installation cannot be used right now.'),
      );
    } catch {
      setNotice('Could not reach the license server.');
    } finally {
      setChecking(false);
      void load();
    }
  };

  const status = licenseStatusLabel(summary);
  const enforced = isLicenseEnforced();

  return (
    <>
      <SectionCard title="Device license" icon="lock-outline" t={t}>
        {loading ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8 }}>
            <ActivityIndicator size="small" color={t.primary} />
            <Text style={{ fontSize: 14, color: t.muted, marginLeft: 10 }}>Reading activation state…</Text>
          </View>
        ) : (
          <>
            <SettingsRow
              label="Status"
              description={status.degradedNote ?? 'Startup ping + 6h heartbeat against the license server'}
              control={
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color: summary?.mode === 'ACTIVATED' ? t.success : t.danger,
                    maxWidth: 170,
                  }}
                  numberOfLines={1}
                >
                  {status.label}
                </Text>
              }
              t={t}
            />
            <SettingsRow
              label="License key"
              description="Last 4 of the activated key (lease lk4)"
              control={<ValueText value={summary?.licenseKeyTail ? `•••• ${summary.licenseKeyTail}` : '—'} t={t} />}
              t={t}
            />
            <SettingsRow
              label="Valid until"
              description="Signed lease expiry — the 24h no-contact window"
              control={<ValueText value={summary?.exp ? formatLeaseEpoch(summary.exp) : '—'} t={t} />}
              t={t}
            />
            <SettingsRow
              label="Seat"
              description="One license = one Windows PC + one phone"
              control={<ValueText value="PC + phone" t={t} />}
              t={t}
            />
            <SettingsRow
              label="License server"
              description={summary?.serverUrl ?? '—'}
              last
              control={<ValueText value={summary ? licenseServerHost(summary.serverUrl) : '—'} t={t} />}
              t={t}
            />
          </>
        )}
        {!enforced ? (
          <Text style={{ fontSize: 12, color: t.muted, lineHeight: 17, marginTop: 4 }}>
            Licensing is not enforced in this build (dev bypass — the release build always enforces).
          </Text>
        ) : null}
      </SectionCard>

      <SectionCard title="Manage" icon="open-in-new" t={t}>
        <SettingsRow
          label="Check again"
          description="Re-run the verification gate now (also happens automatically every 6 hours)"
          onPress={() => void handleCheckAgain()}
          control={checking ? <ActivityIndicator size="small" color={t.primary} /> : <Icon name="refresh" size={20} color={t.primary} />}
          t={t}
        />
        <SettingsRow
          label="Manage / re-activate"
          description="Re-enter the key, paste a rebind code, or view the activation screen"
          last
          onPress={() => router.push('/license')}
          control={<Icon name="chevron-right" size={20} color={t.muted} />}
          t={t}
        />
        {notice ? (
          <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19, marginTop: 10 }}>{notice}</Text>
        ) : null}
      </SectionCard>

      <SectionCard title="How licensing works" icon="information-outline" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19 }}>
          The app verifies the license with the server periodically (about every 6 hours). If the server cannot be
          reached for 24 hours, the app locks until the next successful check. Reinstalling the app on this same
          phone re-activates automatically; moving to a new phone needs a one-time rebind code from the
          administrator. Server responses are Ed25519-signed and verified against a pinned key — an unsigned deny
          never locks the app.
        </Text>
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
        `${count} archived chat${count === 1 ? '' : 's'} fetched for ${filename}.\n\nSaving the JSON file to disk lands with the R6 file pipeline (no storage package installed yet).`,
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
          description="R3 §5.1 — same shape as the web client's archived-chats export."
          control={<ValueText value="GET /api/v1/chats/all/archived" t={t} />}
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
              Guests keep temporary chats only (R1 §4.1) — expect an empty result.
            </Text>
          </View>
          <Button variant="primary" onPress={() => void handleExport()} isDisabled={exporting}>
            {exporting ? 'Exporting…' : 'Export'}
          </Button>
        </View>
      </SectionCard>

      <SectionCard title="Import (read-only)" icon="import" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19 }}>
          The server-side counterpart is POST /api/v1/chats/import (R3 §5.2, one call per chat record).
          Mobile import lands with the R6 file pipeline once files can be picked from disk.
        </Text>
      </SectionCard>
    </>
  );
}

// ─── About pane ──────────────────────────────────────────────────────────────

const RESEARCH_DOCS: Array<[string, string]> = [
  ['R1', 'Auth & session'],
  ['R2', 'Chat SSE'],
  ['R3', 'Chats CRUD'],
  ['R4', 'Models'],
  ['R5', 'Agent tasks'],
  ['R6', 'Files & storage'],
  ['R7', 'MCP tools'],
  ['R8', 'Web-dev workspace'],
  ['R9', 'PPT feature'],
  ['R10', 'Artifacts & shares'],
  ['R11', 'UI/UX'],
  ['R12', 'Theme & boot'],
];

function AboutPane({ t }: { t: Palette }) {
  const version = Constants.expoConfig?.version ?? '1.0.0';

  return (
    <>
      <SectionCard title="App" icon="information-outline" t={t}>
        <SettingsRow label="Version" description="expo-constants — app.json version" control={<ValueText value={version} t={t} />} t={t} />
        <SettingsRow
          label="Platform"
          description="Runtime OS (Platform module)"
          last
          control={<ValueText value={`${Platform.OS} ${String(Platform.Version ?? '')}`.trim()} t={t} />}
          t={t}
        />
      </SectionCard>

      <SectionCard title="Charter" icon="shield-account-outline" t={t}>
        <Text style={{ fontSize: 13, color: t.text, lineHeight: 20, fontWeight: '600' }}>
          Amplify = FORM · z.ai documented APIs = SUBSTANCE
        </Text>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19, marginTop: 8 }}>
          UI architecture, screen anatomy and interaction patterns are ported from the Amplify
          codebase — this screen mirrors app/components/@settings/core/ControlPanel.tsx (tabs list +
          content panes) with SettingsTab row styling. Every network call targets a documented z.ai
          endpoint (zai-docs R1–R12 + MASTER_SPEC). Amplify’s backend stack is not ported; no invented
          endpoints. Auth stays the R1 WebView token-exchange flow — there is no server auth to invent.
        </Text>
      </SectionCard>

      <SectionCard title="Research basis" icon="book-open-variant" t={t}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {RESEARCH_DOCS.map(([id, name]) => (
            <View
              key={id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                height: 26,
                paddingHorizontal: 9,
                borderRadius: 8,
                backgroundColor: t.surfaceAlt,
                borderWidth: 1,
                borderColor: t.border,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: '700', color: t.primary }}>{id}</Text>
              <Text style={{ fontSize: 11, color: t.muted, marginLeft: 5 }}>{name}</Text>
            </View>
          ))}
        </View>
        <Text style={{ fontSize: 12, color: t.muted, marginTop: 10, lineHeight: 18 }}>
          Full verified reports live in /home/z/my-project/zai-docs/ (R1-auth-session.md … R12-theme-boot.md).
        </Text>
      </SectionCard>
    </>
  );
}

// ─── Accounts pane (39-2 multi-account switcher) ─────────────────────────────
// Row anatomy mirrors SettingsRow (minHeight/padding/border + press dim);
// the sheet is the SAME AuthBottomSheet the auth screens mount (R1 flow).

function AccountRow({
  account,
  isActive,
  switching,
  removeArmed,
  onSwitchPress,
  onRemovePress,
  last,
  token,
  t,
}: {
  account: AccountProfile;
  isActive: boolean;
  switching: boolean;
  removeArmed: boolean;
  onSwitchPress: () => void;
  onRemovePress: () => void;
  last: boolean;
  /** That account's stored JWT — relative-path avatars are per-user
   *  server-side and can only load with their own token. */
  token?: string | null;
  t: Palette;
}) {
  return (
    <Pressable
      onPress={onSwitchPress}
      disabled={switching}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 56,
        paddingVertical: 10,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: t.border,
        opacity: pressed && !switching ? 0.55 : 1,
      })}
    >
      <Avatar uri={account.avatar || undefined} name={account.name} size={38} token={token} t={t} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text
            numberOfLines={1}
            style={{
              fontSize: 15,
              fontWeight: '600',
              color: account.staleAt ? t.muted : t.text,
              flexShrink: 1,
            }}
          >
            {account.name || 'Account'}
          </Text>
          {isActive ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                marginLeft: 6,
                paddingHorizontal: 6,
                height: 18,
                borderRadius: 6,
                backgroundColor: t.primarySoft,
              }}
            >
              <Icon name="check" size={11} color={t.primary} />
              <Text style={{ fontSize: 10, fontWeight: '700', color: t.primary, marginLeft: 2 }}>Active</Text>
            </View>
          ) : null}
        </View>
        <Text numberOfLines={1} style={{ fontSize: 13, color: t.muted, marginTop: 2 }}>
          {account.email || account.userId}
        </Text>
        {account.staleAt ? (
          <Text numberOfLines={1} style={{ fontSize: 12, color: t.danger, marginTop: 2 }}>
            Re-login required — tap to sign in again
          </Text>
        ) : isActive ? (
          <Text numberOfLines={1} style={{ fontSize: 12, color: t.muted, marginTop: 2 }}>
            Sign out from Profile first to remove
          </Text>
        ) : null}
      </View>
      {switching ? (
        <ActivityIndicator size="small" color={t.primary} style={{ marginLeft: 8 }} />
      ) : isActive ? (
        <Icon name="check-circle" size={22} color={t.primary} style={{ marginLeft: 8 }} />
      ) : null}
      {!isActive ? (
        <Pressable
          onPress={onRemovePress}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={({ pressed }) => ({
            minWidth: 36,
            height: 36,
            alignItems: 'center',
            justifyContent: 'center',
            marginLeft: 4,
            opacity: pressed ? 0.55 : 1,
          })}
        >
          {removeArmed ? (
            <Text style={{ fontSize: 11, fontWeight: '700', color: t.danger }}>Remove?</Text>
          ) : (
            <Icon name="trash-can-outline" size={18} color={t.muted} />
          )}
        </Pressable>
      ) : (
        <Icon name="lock-outline" size={16} color={t.muted} style={{ marginLeft: 10, opacity: 0.5 }} />
      )}
    </Pressable>
  );
}

function AccountsPane({
  t,
  epoch,
  activeUser,
  onSwitch,
}: {
  t: Palette;
  /** sessionEpoch — reload the list after any login/logout/switch. */
  epoch: number;
  activeUser: SessionUser | null;
  onSwitch: (userId: string) => Promise<SessionUser | null>;
}) {
  const [accounts, setAccounts] = useState<AccountProfile[]>([]);
  // Per-account stored JWTs — relative-path avatars load with their own
  // account's token (files are per-user server-side).
  const [accountTokens, setAccountTokens] = useState<Record<string, string | null>>({});
  const [loading, setLoading] = useState(true);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  // AuthBottomSheet presentation mode — 'default' for same-account re-auth,
  // 'add' / 'google-prep' for the Add-account dialog paths (AuthWebView docs).
  const [authMode, setAuthMode] = useState<AuthSheetMode>('default');
  const removeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authRef = useRef<AuthBottomSheetRef>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listAccounts();
      setAccounts(list);
      const tokens: Record<string, string | null> = {};
      await Promise.all(
        list.map(async (a) => {
          tokens[a.userId] = await getAccountToken(a.userId).catch(() => null);
        }),
      );
      setAccountTokens(tokens);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // queueMicrotask: same react-hooks/set-state-in-effect deferral as the
    // Models pane — reload() sets `loading` synchronously before its await.
    queueMicrotask(() => void reload());
  }, [reload, epoch]);

  useEffect(() => {
    return () => {
      if (removeTimer.current) clearTimeout(removeTimer.current);
    };
  }, []);

  const isGuestActive = !!activeUser && activeUser.role === 'guest';

  const sorted = useMemo(
    () => [...accounts].sort((a, b) => (a.lastUsedAt < b.lastUsedAt ? 1 : -1)),
    [accounts],
  );

  const handleSwitch = async (account: AccountProfile) => {
    if (switchingId) return;
    if (activeUser && account.userId === activeUser.id) return;
    setSwitchingId(account.userId);
    try {
      const session = await onSwitch(account.userId);
      if (session) {
        showToast({ variant: 'success', label: `Switched to ${session.name || account.name}` });
      } else {
        showToast({
          variant: 'warning',
          label: `Could not switch to ${account.name}`,
          description: 'Re-login required for this account.',
        });
      }
    } catch (err) {
      showErrorToast(err, `Could not switch to ${account.name}`);
    } finally {
      setSwitchingId(null);
      void reload();
    }
  };

  // Two-tap confirm (no window.confirm on RN): first tap arms, second tap
  // within 4 s removes. The ACTIVE account's slot is never removable —
  // its token is the one currently powering the app (sign out first).
  const handleRemove = (account: AccountProfile) => {
    if (activeUser && account.userId === activeUser.id) return;
    if (confirmRemoveId === account.userId) {
      if (removeTimer.current) clearTimeout(removeTimer.current);
      setConfirmRemoveId(null);
      void (async () => {
        try {
          await removeAccount(account.userId);
          showToast({ label: `Removed ${account.name || 'account'}` });
        } catch (err) {
          showErrorToast(err, 'Could not remove account');
        } finally {
          void reload();
        }
      })();
    } else {
      setConfirmRemoveId(account.userId);
      if (removeTimer.current) clearTimeout(removeTimer.current);
      removeTimer.current = setTimeout(() => {
        setConfirmRemoveId((cur) => (cur === account.userId ? null : cur));
      }, 4000);
    }
  };

  // AuthBottomSheet capture (Add account / stale re-auth): register the
  // exchanged account, then switch the active session to it.
  const handleAccountCaptured = async (profile: CapturedAccountProfile, token: string) => {
    try {
      await saveAccount(
        {
          userId: profile.userId,
          email: profile.email,
          name: profile.name,
          avatar: profile.avatar,
          authMethod: 'email',
        },
        token,
      );
      const session = await onSwitch(profile.userId);
      if (session) {
        showToast({ variant: 'success', label: `Switched to ${session.name || profile.name}` });
      } else {
        showToast({
          variant: 'warning',
          label: 'Account added',
          description: 'Sign-in saved, but the session could not be validated yet.',
        });
      }
    } catch (err) {
      showErrorToast(err, 'Account saved, but switching failed');
    } finally {
      void reload();
    }
  };

  return (
    <>
      <SectionCard title="Accounts" icon="account-multiple-outline" t={t}>
        {isGuestActive ? (
          <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19, marginBottom: 8 }}>
            You are browsing as a guest. Sign-ins you add below are kept on this device so you can
            switch accounts without logging in again.
          </Text>
        ) : null}

        {loading ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10 }}>
            <ActivityIndicator size="small" color={t.primary} />
            <Text style={{ fontSize: 14, color: t.muted, marginLeft: 10 }}>Loading saved accounts…</Text>
          </View>
        ) : sorted.length === 0 ? (
          <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19, paddingVertical: 4 }}>
            No saved accounts yet. Use “Add account” below — the sign-in is stored on this device
            and switching is instant.
          </Text>
        ) : (
          sorted.map((account, i) => (
            <AccountRow
              key={account.userId}
              account={account}
              isActive={!!activeUser && account.userId === activeUser.id}
              switching={switchingId === account.userId}
              removeArmed={confirmRemoveId === account.userId}
              token={accountTokens[account.userId] ?? null}
              onSwitchPress={() => {
                if (switchingId) return;
                if (activeUser && account.userId === activeUser.id) return;
                if (account.staleAt) {
                  // Dead token → re-auth via the z.ai sign-in sheet; the
                  // capture handler upserts (clearing staleness) + switches.
                  // SAME-account re-auth: keep the web session (mode default).
                  setAuthMode('default');
                  authRef.current?.present();
                  return;
                }
                void handleSwitch(account);
              }}
              onRemovePress={() => handleRemove(account)}
              last={false}
              t={t}
            />
          ))
        )}

        <SettingsRow
          label="Add account"
          description="Asks whether Google sign-in is used — Google needs its account added to the built-in browser first."
          last
          onPress={() => {
            // Add-account decision dialog (user directive): the built-in
            // browser keeps its own Google cookie jar. When Google only sees
            // ONE session, its OAuth auto-picks that account — so a Google
            // sign-in must add the OTHER Google account to the jar first
            // (google-prep). Email/password can go straight to /auth.
            Alert.alert(
              'Add account — signing in with Google?',
              'The built-in browser keeps its own Google sessions. If it only has one, Google auto-picks it. For Google sign-in, add the other Google account to the browser first — the account chooser then lets you pick.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'No — email/password',
                  onPress: () => {
                    setAuthMode('add');
                    authRef.current?.present();
                  },
                },
                {
                  text: 'Yes — with Google',
                  onPress: () => {
                    setAuthMode('google-prep');
                    authRef.current?.present();
                  },
                },
              ],
            );
          }}
          control={<Icon name="plus-circle-outline" size={22} color={t.primary} />}
          t={t}
        />
      </SectionCard>

      <SectionCard title="How switching works" icon="information-outline" t={t}>
        <Text style={{ fontSize: 13, color: t.muted, lineHeight: 19 }}>
          Each account’s session token is stored securely on this device. Switching rewrites the
          active token — no password re-entry, and the other account stays signed in on the server.
          Removing an account only forgets it here; it does not sign that account out of z.ai.
        </Text>
      </SectionCard>

      <AuthBottomSheet
        ref={authRef}
        mode={authMode}
        onClose={() => {
          void reload();
        }}
        onAccountCaptured={(profile, token) => void handleAccountCaptured(profile, token)}
      />
    </>
  );
}

// ─── Screen (ControlPanel anatomy: header + tabs list + content pane) ────────

interface SettingsScreenProps {
  /** Sheet mode: closes the sheet instead of router.back(). */
  onClose?: () => void;
  /** Pre-selected pane (e.g. 'accounts' from the user menu's add/switch
   * entries). Invalid ids fall back to 'profile'. */
  initialTab?: TabId;
}

export function SettingsScreen({ onClose, initialTab }: SettingsScreenProps) {
  const router = useRouter();
  const { user, token, authMethod, signOut, sessionEpoch, switchAccount } = useSession();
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
      case 'accounts':
        return <AccountsPane t={t} epoch={sessionEpoch} activeUser={user} onSwitch={switchAccount} />;
      case 'appearance':
        return <AppearancePane t={t} />;
      case 'models':
        return <ModelsPane t={t} />;
      case 'workspace':
        return <WorkspacePane t={t} />;
      case 'license':
        return <LicensePane t={t} />;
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
