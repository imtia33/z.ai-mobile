/**
 * ChatHeader — top bar of the chat screen.
 *
 * [WAVE66-UI — HEADER RESTYLE, user round 11 directives 1-4]:
 *   1. FADING VEIL GRADIENT — a deep-dark veil on the top edge fading to
 *      fully transparent at the bottom edge (expo-linear-gradient overlay
 *      over the page background); NO bottom border (already removed round
 *      8 — the fade itself separates the header from the body).
 *   2. MENU TRIGGER — padded chip look: a 40px rounded container on the
 *      drawer-track color (surfaceSecondary — the same tone the history
 *      drawer's rows sit on, the mobile analog of the Windows app's
 *      sidebar-colored chip), burger glyph centered inside.
 *   3. CHAT NAME REMOVED — the header renders chrome only. The `title`
 *      prop stays in the interface so callers are untouched, but nothing
 *      renders it (the chat is identified by its content; the drawer
 *      highlights the active row).
 *   4. RIGHT PILL — ONE rounded container (same chip language) holding
 *      the NEW-CHAT icon button (LEFT) and the workspace toggle (RIGHT,
 *      only when `showWorkspace`) so they read as a single pill. New chat
 *      was previously reachable only from the drawer's "Start new chat"
 *      row; it now lives one tap away in the header, mirroring Windows.
 *
 * [ROUND 12 — HEADER POLISH, user directives]:
 *   - PILL VISIBILITY — the whole right pill hides until the chat actually
 *     starts (`pillVisible`: first message sent or an existing chat loaded);
 *     the left menu chip stays always visible.
 *   - PILL SURFACE — brighter grey than the drawer-track chip tone.
 *   - NEW-CHAT GLYPH — owner-provided pencil-square SVG (was a plus).
 *   - SCALE — cube 16→19; pill radius 12→15; button radius 9→11.
 *
 * Prior directives preserved: compact height (36px controls + 8px vertical
 * padding), workspace button gated on `showWorkspace` (agent mode with an
 * answered chat), cube glyph for workspace, user bar lives in the drawer
 * footer (round 10).
 */
import React from 'react';
import { View, useColorScheme } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableFeedback } from 'heroui-native';
import { pressScaleIcon } from '@/lib/motion';
import { CubeIcon } from '@/components/icons/amplify-icons';
import { theme, resolveScheme, primitives } from '@/constants/tokens';

interface Props {
  /** Accepted for interface stability; NOT rendered (round 11 directive 3 —
   *  the chat name is gone from the header). */
  title: string;
  onMenuPress: () => void;
  /** Round 11 directive 4 — starts a new chat from the header pill. */
  onNewChatPress: () => void;
  onWorkspacePress: () => void;
  /** The workspace (cube) button renders ONLY when true. */
  showWorkspace: boolean;
  workspaceActive?: boolean;
  /** Round 12 — the ENTIRE right pill (new chat + workspace) renders only
   *  when the chat has started (first message exists or an existing chat is
   *  loaded). The left menu chip is always visible. */
  pillVisible: boolean;
}

export function ChatHeader({
  onMenuPress,
  onNewChatPress,
  onWorkspacePress,
  showWorkspace,
  workspaceActive,
  pillVisible,
}: Props) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const textColor = c.foreground;
  // Chip surface — the drawer-track tone (the mobile "sidebar" color);
  // used by the LEFT menu chip only.
  const chipColor = c.surfaceSecondary;
  // Right-pill surface — one step BRIGHTER than the drawer-track tone
  // (round 12 directive: the pill buttons should read as raised off the
  // header veil).
  const pillColor = scheme === 'dark' ? '#2b2b2f' : '#efeff2';

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 8,
        backgroundColor: c.background,
      }}
    >
      {/* 1. FADING VEIL — deep dark at the top edge, transparent at the
          bottom. AbsoluteFill overlay UNDER the controls; light scheme gets
          a soft shadow band, dark scheme a deep black veil (same values as
          the Windows port's .zai-chat-header gradient). */}
      <LinearGradient
        colors={
          scheme === 'dark'
            ? ['rgba(0,0,0,0.65)', 'rgba(0,0,0,0)']
            : ['rgba(0,0,0,0.07)', 'rgba(0,0,0,0)']
        }
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        pointerEvents="none"
      />

      {/* 2. Menu trigger — padded chip on the drawer-track color. */}
      <PressableFeedback
        onPress={onMenuPress}
        hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
        animation={pressScaleIcon}
        style={{
          width: 40,
          height: 40,
          borderRadius: 12,
          backgroundColor: chipColor,
          alignItems: 'center',
          justifyContent: 'center',
        }}
        accessibilityRole="button"
        accessibilityLabel="Chat history"
      >
        {/* User-provided menu glyph (three staggered bars: short top-right,
            full middle, short bottom-left) — react-native-svg primitives so
            the fill tracks the theme. */}
        <Svg width={21} height={14} viewBox="0 0 21 14" fill="none">
          <Rect x={7} y={0} width={14} height={3} rx={1} fill={textColor} />
          <Rect x={0} y={5} width={21} height={4} rx={1} fill={textColor} />
          <Rect x={0} y={11} width={13} height={3} rx={1} fill={textColor} />
        </Svg>
      </PressableFeedback>

      {/* 3. Chat name — REMOVED (round 11 directive 3). */}

      {/* 4. RIGHT PILL — [new chat | workspace] in ONE rounded container
          (new chat LEFT of the workspace toggle, per the directive). Round 12:
          the whole pill renders only while `pillVisible` — on a brand-new
          chat there is nothing to restart or switch workspaces on, so the
          header shows the menu chip alone. */}
      {pillVisible && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            borderRadius: 15,
            backgroundColor: pillColor,
            padding: 4,
          }}
        >
          {/* New chat — owner-provided pencil-square glyph (16×16 bootstrap
              path drawn at 20×20 so it reads at pill scale). */}
          <PressableFeedback
            onPress={onNewChatPress}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            animation={pressScaleIcon}
            style={{
              width: 32,
              height: 32,
              borderRadius: 11,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            accessibilityRole="button"
            accessibilityLabel="Start new chat"
          >
            <Svg width={20} height={20} viewBox="0 0 16 16" fill="none">
              <Path d="M0 0h16v16H0z" fill="none" />
              <Path
                fill={textColor}
                d="M14.452 1.548a1.865 1.865 0 0 0-2.644 0L6.979 6.377a2.2 2.2 0 0 0-.578 1.021l-.374 1.498a.89.89 0 0 0 1.079 1.079l1.498-.374a2.2 2.2 0 0 0 1.021-.578l4.829-4.829c.73-.73.73-1.914 0-2.645zm-.707 1.937L8.916 8.314a1.2 1.2 0 0 1-.556.315l-1.32.333l.331-1.322c.053-.21.161-.403.315-.556l4.83-4.829a.866.866 0 0 1 1.23 0a.87.87 0 0 1 0 1.231zM13 7.768l1-1V11.5c0 1.378-1.121 2.5-2.5 2.5h-7A2.503 2.503 0 0 1 2 11.5v-7C2 3.122 3.121 2 4.5 2h4.736l-1 1H4.5C3.673 3 3 3.673 3 4.5v7c0 .827.673 1.5 1.5 1.5h7c.827 0 1.5-.673 1.5-1.5z"
              />
            </Svg>
          </PressableFeedback>

          {/* Workspace toggle — cube glyph, chatAccent when active (same
              ternary as before the restyle). */}
          {showWorkspace && (
            <PressableFeedback
              onPress={onWorkspacePress}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              animation={pressScaleIcon}
              style={{
                width: 32,
                height: 32,
                borderRadius: 11,
                backgroundColor: workspaceActive ? c.chatAccent : 'transparent',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              accessibilityRole="button"
              accessibilityLabel="Workspace"
            >
              <CubeIcon
                size={19}
                color={workspaceActive ? primitives.white : textColor}
              />
            </PressableFeedback>
          )}
        </View>
      )}
    </View>
  );
}
