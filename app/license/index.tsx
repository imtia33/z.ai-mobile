/**
 * app/license/index.tsx — Zai activation & license screen (FX-5).
 *
 * RN port of the desktop activation window (electron/license-window.html +
 * license-window.js + license-preload.cjs). Two mounting contexts:
 *
 *   · GATE MODE — rendered by the root LicenseGate (app/_layout.tsx) while
 *     the app is NOT licensed: the entire product UI stays cold (the RN
 *     analog of desktop main.cjs:1046-1053 "product UI + all services stay
 *     cold until activation succeeds"). Mirrors the window's two views:
 *     activation form (key + optional rebind code) and brick view (per-reason
 *     copy table), plus the status pill, spinner buttons, 6h/24h footer copy,
 *     the license-server host line, and Quit → BackHandler exit.
 *
 *   · MANAGE MODE — pushed as the /license route from Settings while the app
 *     IS licensed: current status (key tail, valid-until, server) + "Check
 *     again" + "Enter a different license key" (the rebind path after e.g.
 *     DEVICE_REPLACED). Desktop has no direct analog (the window only lives
 *     pre-boot); the mobile Settings entry point needs a manage surface, and
 *     the brick-copy/button-visibility rules are identical.
 *
 * Port fidelity notes (license-window.js):
 *   · BRICK_COPY table (lines 32-40) — copy adapted PC→phone, semantics kept.
 *   · Per-reason button visibility (lines 60-61): "Check again" hidden for
 *     REVOKED / DEVICE_REPLACED; "Enter a different license key" shown for
 *     DEVICE_REPLACED / OFFLINE_EXPIRED / LAPSED.
 *   · DENY_NEW_DEVICE / INVALID_REBIND_TOKEN errors auto-reveal the rebind
 *     row (license-window.js:90-92).
 *   · ACTIVATED gate → "License verified. Opening Zai…" handover view.
 *   · Fixed dark palette from license-window.html (the desktop window is
 *     dark-only by design; this screen sits above the theme provider).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SplashScreen, useRouter } from 'expo-router';

import {
  activate as activateLicense,
  getLicenseSummary,
  getServerUrl,
  recheck as recheckLicense,
  type ActivateResult,
  type GateDecision,
  type GateStatus,
  type LicenseSummary,
} from '@/lib/license';

// ─── Palette (fixed dark — license-window.html values) ───────────────────────

const C = {
  bg: '#060607',
  card: '#0a0a0c',
  text: '#e4e4e7',
  muted: '#8b8b93',
  label: '#a1a1aa',
  inputBg: '#101012',
  inputBorder: '#27272a',
  focus: '#2e63f6',
  ghostBorder: '#27272a',
  ghostText: '#a1a1aa',
  footer: '#4c4c53',
  serverLine: '#52525b',
  act: { bg: '#0d2416', text: '#86e2ab' },
  brick: { bg: '#2a1214', text: '#fca5a5' },
  new: { bg: '#0f1c33', text: '#9ec1ff' },
  err: { bg: '#2a1214', border: '#58181c', text: '#fca5a5' },
  info: { bg: '#0f1c33', border: '#1e3a68', text: '#9ec1ff' },
  ok: { bg: '#0d2416', border: '#1c5232', text: '#86e2ab' },
};

// ─── Brick copy table (license-window.js:32-40, PC→phone adapted) ────────────

const BRICK_COPY: Record<string, [string, string]> = {
  REVOKED: [
    'LICENSE REVOKED',
    'This license has been revoked by the administrator. If you believe this is a mistake, contact support.',
  ],
  LAPSED: [
    'SUBSCRIPTION EXPIRED',
    'The subscription for this license has expired. Ask the administrator to renew it — once renewed, tap Check again and this installation will unlock without re-activation.',
  ],
  DEVICE_REPLACED: [
    'SEAT MOVED',
    'This license seat was moved to another phone. To activate on this phone, ask the administrator for a one-time rebind code, then use Enter a different license key below and paste it.',
  ],
  OFFLINE_EXPIRED: [
    'COULD NOT VERIFY',
    'This phone has not been able to verify the license for more than 24 hours. Reconnect to the internet and tap Check again.',
  ],
  CLOCK_ROLLBACK: [
    'CLOCK PROBLEM',
    'The clock on this phone appears to have been changed. Fix the date & time, connect to the internet, then tap Check again.',
  ],
  INVALID_LEASE: [
    'ACTIVATION DATA INVALID',
    'The stored activation is not valid. Re-enter your license key to re-activate this device.',
  ],
  NOT_ACTIVATED: ['ACTIVATION REQUIRED', 'Enter your license key to activate Zai on this phone.'],
};

/** license-window.js renderGate per-reason button visibility (lines 60-61). */
const SHOW_CHECK_AGAIN = (reason?: string) => reason !== 'REVOKED' && reason !== 'DEVICE_REPLACED';
const SHOW_ENTER_KEY = (reason?: string) =>
  reason === 'DEVICE_REPLACED' || reason === 'OFFLINE_EXPIRED' || reason === 'LAPSED';

function serverHost(url: string): string {
  try {
    return url.replace(/^https?:\/\//i, '').split('/')[0] || url;
  } catch {
    return url;
  }
}

// ─── Shared atoms ─────────────────────────────────────────────────────────────

function StatusPill({ kind, text }: { kind: 'act' | 'brick' | 'new'; text: string }) {
  const s = kind === 'act' ? C.act : kind === 'brick' ? C.brick : C.new;
  return (
    <View
      style={{
        backgroundColor: s.bg,
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 4,
        alignSelf: 'flex-start',
        marginBottom: 14,
      }}
    >
      <Text style={{ color: s.text, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.8 }}>{text}</Text>
    </View>
  );
}

function Msg({ kind, text }: { kind: 'err' | 'info' | 'ok'; text: string }) {
  const s = C[kind];
  return (
    <View
      style={{
        backgroundColor: s.bg,
        borderColor: s.border,
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginTop: 14,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {kind === 'info' ? <ActivityIndicator size="small" color={s.text} /> : null}
        <Text
          style={{ color: s.text, fontSize: 12.5, lineHeight: 19, marginLeft: kind === 'info' ? 8 : 0 }}
        >
          {text}
        </Text>
      </View>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  busy,
  ghost,
  disabled,
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  ghost?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      style={({ pressed }) => ({
        marginTop: 14,
        paddingVertical: 12,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        backgroundColor: ghost ? 'transparent' : C.focus,
        borderWidth: ghost ? 1 : 0,
        borderColor: ghost ? C.ghostBorder : 'transparent',
        opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
      })}
    >
      {busy ? <ActivityIndicator size="small" color={ghost ? C.ghostText : '#ffffff'} /> : null}
      <Text
        style={{
          color: ghost ? C.ghostText : '#ffffff',
          fontSize: 13.5,
          fontWeight: '600',
          marginLeft: busy ? 8 : 0,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const monoInput = {
  backgroundColor: C.inputBg,
  color: '#f4f4f5',
  borderColor: C.inputBorder,
  borderWidth: 1,
  borderRadius: 9,
  paddingHorizontal: 13,
  paddingVertical: 11,
  fontSize: 14,
  fontFamily: 'monospace',
  letterSpacing: 0.8,
} as const;

// ─── Controller types ─────────────────────────────────────────────────────────

/** Provided by the root gate (app/_layout.tsx) in gate mode. */
export interface LicenseGateController {
  status: GateStatus;
  recheck: () => Promise<GateDecision | null>;
  activate: (licenseKey: string, rebindToken?: string | null) => Promise<ActivateResult>;
}

/**
 * LicenseScreen — activation + brick UI.
 *
 * `controller` (gate mode): status/recheck/activate come from the root gate.
 * Omitted (manage mode, /license route): a local controller talks to
 * lib/license.ts directly and renders a status card first.
 */
export function LicenseScreen({ controller }: { controller?: LicenseGateController }) {
  const router = useRouter();
  const isGateMode = !!controller;

  // ── shared state (license-window.js msg/pill/views) ──
  const [key, setKey] = useState('');
  const [token, setToken] = useState('');
  const [rebindOpen, setRebindOpen] = useState(false);
  const [activating, setActivating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'err' | 'info' | 'ok'; text: string } | null>(null);
  const [justActivated, setJustActivated] = useState(false);
  /** Brick view → "Enter a different license key" switch (license-window.js
   *  checkActivateBtn: showView('activate') + pill 'ACTIVATION REQUIRED'). */
  const [forceActivateForm, setForceActivateForm] = useState(false);
  const [summary, setSummary] = useState<LicenseSummary | null>(null);
  const keyInputRef = useRef<TextInput>(null);

  // Splash: in gate mode RootShell never mounts, so THIS screen hides it.
  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  // Quit → exit the app (desktop: window.licenseAPI.quit() → app.quit()).
  // Gate mode only — the hardware back button also exits instead of
  // navigating into a product route that must stay cold.
  useEffect(() => {
    if (!isGateMode) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      BackHandler.exitApp();
      return true;
    });
    return () => sub.remove();
  }, [isGateMode]);

  // Manage mode: load the current summary on mount.
  useEffect(() => {
    if (isGateMode) return;
    let alive = true;
    void (async () => {
      const s = await getLicenseSummary();
      if (alive) setSummary(s);
    })();
    return () => {
      alive = false;
    };
  }, [isGateMode]);

  const initialGate: GateDecision | null =
    controller && controller.status.phase === 'locked' ? controller.status.gate : null;

  const doActivate = useCallback(async () => {
    const k = key.trim();
    if (!k) {
      setMsg({ kind: 'err', text: 'Enter your license key first.' });
      return;
    }
    setMsg({ kind: 'info', text: 'Activating…' });
    setActivating(true);
    try {
      const r = controller
        ? await controller.activate(k, token.trim() || null)
        : await activateLicense(k, token.trim() || null);
      if (r && r.ok) {
        setJustActivated(true);
        setMsg({ kind: 'ok', text: 'Activated on this device. Starting Zai…' });
      } else {
        setMsg({ kind: 'err', text: (r && r.message) || 'Activation failed.' });
        // license-window.js:90-92 — these errors imply a rebind is needed.
        // SEAT_TAKEN is the mobile-bind endpoint's vocabulary for the same
        // situation (the one mobile seat is held by another phone).
        if (r && (r.code === 'DENY_NEW_DEVICE' || r.code === 'SEAT_TAKEN' || r.code === 'INVALID_REBIND_TOKEN')) {
          setRebindOpen(true);
        }
      }
    } finally {
      setActivating(false);
    }
  }, [controller, key, token]);

  const doCheckAgain = useCallback(async () => {
    setMsg({ kind: 'info', text: 'Checking…' });
    setChecking(true);
    try {
      if (controller) {
        // Gate mode: a revived gate hands over to the product after the
        // desktop's 600ms delay (main.cjs:952-963) — show the handover view
        // while the root gate flips; anything else re-renders the brick /
        // activation view through controller.status (renderGate analog).
        const gate = await controller.recheck();
        if (gate && gate.mode === 'ACTIVATED') {
          setJustActivated(true);
          setMsg({ kind: 'ok', text: 'License verified. Opening Zai…' });
        }
      } else {
        const g = await recheckLicense();
        if (g.mode === 'ACTIVATED') {
          setJustActivated(true);
          setMsg({ kind: 'ok', text: 'License verified.' });
        } else {
          setMsg({ kind: 'err', text: g.message || 'This installation cannot be used right now.' });
        }
        const s = await getLicenseSummary();
        setSummary(s);
      }
      // Gate mode: the controller flips the root gate itself; nothing else
      // to do here (the screen unmounts when the app boots).
    } finally {
      setChecking(false);
    }
  }, [controller]);

  // ── view selection (license-window.js renderGate) ──
  let view: 'activate' | 'brick' | 'handover';
  let pill: { kind: 'act' | 'brick' | 'new'; text: string };
  let brickText: string | null = null;
  let brickReason: string | undefined;

  if (justActivated) {
    // ACTIVATED handover (license-window.js:46-53).
    view = 'handover';
    pill = { kind: 'act', text: 'ACTIVATED' };
  } else if (!forceActivateForm && initialGate && initialGate.mode === 'BRICKED') {
    const copy = BRICK_COPY[initialGate.reason || ''] || [
      'LICENSE PROBLEM',
      initialGate.message || 'This installation cannot be used right now.',
    ];
    view = 'brick';
    pill = { kind: 'brick', text: copy[0] };
    brickText =
      copy[1] + (initialGate.message && !BRICK_COPY[initialGate.reason || ''] ? `\n\n${initialGate.message}` : '');
    brickReason = initialGate.reason;
  } else {
    // NEEDS_ACTIVATION (or the manage-mode form)
    view = 'activate';
    const copy = BRICK_COPY[initialGate?.reason || 'NOT_ACTIVATED'] || [
      'ACTIVATION REQUIRED',
      initialGate?.message || 'Enter your license key.',
    ];
    pill = { kind: 'new', text: copy[0] };
  }

  const submitEnabled = !activating && !!key.trim();

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      {/* Top bar — gate mode: Exit (desktop Quit); manage mode: back */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingTop: Platform.OS === 'android' ? 38 : 8,
          paddingHorizontal: 8,
          paddingBottom: 4,
        }}
      >
        {!isGateMode ? (
          <Pressable
            onPress={() => router.back()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: C.muted, fontSize: 22 }}>‹</Text>
          </Pressable>
        ) : (
          <View style={{ width: 44 }} />
        )}
        <View style={{ flex: 1 }} />
        {isGateMode ? (
          <Pressable
            onPress={() => BackHandler.exitApp()}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={{ paddingHorizontal: 10, height: 36, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: '#52525b', fontSize: 12 }}>Exit</Text>
          </Pressable>
        ) : null}
      </View>

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          <View
            style={{
              maxWidth: 460,
              width: '100%',
              alignSelf: 'center',
              backgroundColor: C.card,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: C.inputBorder,
              padding: 24,
            }}
          >
            {/* Logo row (license-window.html .logo) */}
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  backgroundColor: C.focus,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ color: '#ffffff', fontSize: 17, fontWeight: '700' }}>Z</Text>
              </View>
              <Text style={{ color: C.text, fontSize: 17, fontWeight: '600', marginLeft: 12 }}>Zai</Text>
            </View>

            <StatusPill kind={pill.kind} text={pill.text} />

            {/* ── Manage-mode status card (route context only) ── */}
            {!isGateMode && summary ? (
              <View style={{ marginBottom: 14 }}>
                <InfoRow label="License" value={summary.licenseKeyTail ? `•••• ${summary.licenseKeyTail}` : '—'} />
                <InfoRow label="Valid until" value={summary.exp ? formatEpoch(summary.exp) : '—'} />
                <InfoRow label="License server" value={serverHost(summary.serverUrl)} last />
              </View>
            ) : null}

            {/* ── Activation view (license-window.html #activate-view) ── */}
            {view === 'activate' ? (
              <View>
                <Text style={{ color: C.muted, fontSize: 12.5, lineHeight: 20, marginVertical: 8 }}>
                  Enter the license key you received. This license activates one Windows PC and one phone —
                  reinstalling the app on this same phone will re-activate automatically.
                </Text>
                <Text style={{ color: C.label, fontSize: 11.5, letterSpacing: 0.3, marginBottom: 6 }}>LICENSE KEY</Text>
                <TextInput
                  ref={keyInputRef}
                  value={key}
                  onChangeText={setKey}
                  placeholder="ZA-XXXXX-XXXXX-XXXXX-XXXXX"
                  placeholderTextColor="#3f3f46"
                  autoCapitalize="characters"
                  autoCorrect={false}
                  autoComplete="off"
                  spellCheck={false}
                  style={monoInput}
                  onSubmitEditing={submitEnabled ? () => void doActivate() : undefined}
                  editable={!activating}
                />
                {rebindOpen ? (
                  <View style={{ marginTop: 12 }}>
                    <Text style={{ color: C.label, fontSize: 11.5, letterSpacing: 0.3, marginBottom: 6 }}>
                      REBIND CODE (from administrator)
                    </Text>
                    <TextInput
                      value={token}
                      onChangeText={setToken}
                      placeholder="RB-…"
                      placeholderTextColor="#3f3f46"
                      autoCapitalize="characters"
                      autoCorrect={false}
                      autoComplete="off"
                      spellCheck={false}
                      style={monoInput}
                      onSubmitEditing={submitEnabled ? () => void doActivate() : undefined}
                      editable={!activating}
                    />
                  </View>
                ) : null}
                <ActionButton label="Activate" busy={activating} onPress={() => void doActivate()} disabled={!key.trim()} />
                <Pressable onPress={() => setRebindOpen((v) => !v)} style={{ marginTop: 16, alignSelf: 'flex-start' }}>
                  <Text style={{ color: '#63636b', fontSize: 12 }}>Moving to a new phone? I have a rebind code</Text>
                </Pressable>
              </View>
            ) : null}

            {/* ── Brick view (license-window.html #brick-view) ── */}
            {view === 'brick' ? (
              <View>
                <Text style={{ color: C.muted, fontSize: 12.5, lineHeight: 20, marginVertical: 8 }}>{brickText}</Text>
                {SHOW_CHECK_AGAIN(brickReason) ? (
                  <ActionButton label="Check again" busy={checking} onPress={() => void doCheckAgain()} />
                ) : null}
                {SHOW_ENTER_KEY(brickReason) ? (
                  <ActionButton
                    ghost
                    label="Enter a different license key"
                    onPress={() => {
                      setMsg(null);
                      setKey('');
                      setToken('');
                      setForceActivateForm(true);
                      setTimeout(() => keyInputRef.current?.focus(), 50);
                    }}
                  />
                ) : null}
              </View>
            ) : null}

            {/* ── Handover (just activated — license-window.js:46-53) ── */}
            {view === 'handover' ? (
              <View>
                <Text style={{ color: C.muted, fontSize: 12.5, lineHeight: 20, marginVertical: 8 }}>
                  License verified. Opening Zai…
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 6 }}>
                  <ActivityIndicator size="small" color={C.act.text} />
                  <Text style={{ color: C.act.text, fontSize: 12.5, marginLeft: 8 }}>Starting the app…</Text>
                </View>
                {!isGateMode ? <ActionButton ghost label="Done" onPress={() => router.back()} /> : null}
              </View>
            ) : null}

            {msg ? <Msg kind={msg.kind} text={msg.text} /> : null}

            {/* Footer (license-window.html .footer + .server-line) */}
            <Text style={{ color: C.footer, fontSize: 11, lineHeight: 18, marginTop: 26 }}>
              The app verifies the license with the server periodically (about every 6 hours). If the server cannot
              be reached for 24 hours, the app locks until the next successful check.
            </Text>
            <Text style={{ color: '#3f3f46', fontSize: 10.5, fontFamily: 'monospace', marginTop: 8 }}>
              license server: <Text style={{ color: C.serverLine }}>{serverHost(getServerUrl())}</Text>
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function InfoRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 40,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: C.inputBorder,
      }}
    >
      <Text style={{ color: C.label, fontSize: 12.5, flex: 1 }}>{label}</Text>
      <Text style={{ color: C.text, fontSize: 12.5, fontFamily: 'monospace' }} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function formatEpoch(epochS: number): string {
  try {
    const d = new Date(epochS * 1000);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch {
    return String(epochS);
  }
}

// ─── Route default export (manage mode — /license from Settings) ─────────────

/**
 * /license route: mounted only while the app is LICENSED (the gate keeps
 * every route cold until activation). Renders the manage surface: current
 * status + Check again + re-enter key (the Settings "manage/rebind entry").
 */
export default function LicenseRoute() {
  return <LicenseScreen />;
}
