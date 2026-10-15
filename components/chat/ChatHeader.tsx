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
 * Prior directives preserved: compact height (36px controls + 8px vertical
 * padding), workspace button gated on `showWorkspace` (agent mode with an
 * answered chat), cube glyph for workspace, user bar lives in the drawer
 * footer (round 10).
 */
import React from 'react';
import { View, useColorScheme } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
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
}

export function ChatHeader({
  onMenuPress,
  onNewChatPress,
  onWorkspacePress,
  showWorkspace,
  workspaceActive,
}: Props) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const textColor = c.foreground;
  // Chip/pill surface — the drawer-track tone (the mobile "sidebar" color).
  const chipColor = c.surfaceSecondary;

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
          (new chat LEFT of the workspace toggle, per the directive). */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 2,
          borderRadius: 12,
          backgroundColor: chipColor,
          padding: 4,
        }}
      >
        {/* New chat — icon-only plus glyph (two rounded rects, the same
            SVG idiom as the menu burger). */}
        <PressableFeedback
          onPress={onNewChatPress}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          animation={pressScaleIcon}
          style={{
            width: 32,
            height: 32,
            borderRadius: 9,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          accessibilityRole="button"
          accessibilityLabel="Start new chat"
        >
          <Svg width={16} height={16} viewBox="0 0 16 16" fill="none">
            <Rect x={7} y={2} width={2} height={12} rx={1} fill={textColor} />
            <Rect x={2} y={7} width={12} height={2} rx={1} fill={textColor} />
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
              borderRadius: 9,
              backgroundColor: workspaceActive ? c.chatAccent : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            accessibilityRole="button"
            accessibilityLabel="Workspace"
          >
            <CubeIcon
              size={16}
              color={workspaceActive ? primitives.white : textColor}
            />
          </PressableFeedback>
        )}
      </View>
    </View>
  );
}
