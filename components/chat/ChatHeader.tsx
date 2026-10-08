/**
 * ChatHeader — top bar of the chat screen.
 * Menu button (left) + chat title + RIGHT cluster: workspace toggle (only
 * when showWorkspace).
 *
 * Per Amplify pattern: no back chevron, menu icon + title + workspace cube.
 *
 * User directives (round 8 + round 10 + icon round):
 *   - NO bottom border (the old borderBottomWidth: 1 hairline is removed).
 *   - Compact height: 36px controls + 8px vertical padding ≈ 52px.
 *   - The workspace button renders ONLY when `showWorkspace` is true
 *     (agent mode with an existing chat) — the chat screen passes
 *     `showWorkspace={isAgentMode && !!chatId}`.
 *   - ICON ROUND: the literal `</>` monospace text glyph is replaced by the
 *     ant-design CUBE (the docs-site "AI Workflow" glyph — the user's
 *     explicit pick, "specially the workspace button"); 20px to echo the
 *     docs sidebar, rendered via CubeIcon (react-native-svg).
 *   - The user bar was REMOVED from the header (round 10) — it lives in the
 *     chat-history drawer's footer now (DrawerUserBar).
 */
import React from 'react';
import { View, Text, useColorScheme } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { PressableFeedback } from 'heroui-native';
import { pressScaleIcon } from '@/lib/motion';
import { CubeIcon } from '@/components/icons/amplify-icons';
import { theme, resolveScheme, primitives } from '@/constants/tokens';

interface Props {
  title: string;
  onMenuPress: () => void;
  onWorkspacePress: () => void;
  /** The workspace (cube) button renders ONLY when true. */
  showWorkspace: boolean;
  workspaceActive?: boolean;
}

export function ChatHeader({
  title,
  onMenuPress,
  onWorkspacePress,
  showWorkspace,
  workspaceActive,
}: Props) {
  const scheme = resolveScheme(useColorScheme());
  const c = theme(scheme);
  const textColor = c.foreground;
  const surfaceColor = c.surface;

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
      {/* Menu button — Apple-style press-scale (compact icon button) */}
      <PressableFeedback
        onPress={onMenuPress}
        hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
        animation={pressScaleIcon}
        style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}
        accessibilityRole="button"
        accessibilityLabel="Chat history"
      >
        {/* User-provided menu glyph (three staggered bars: short top-right,
            full middle, short bottom-left) — rendered with react-native-svg
            primitives so the fill tracks the theme (the source SVG's
            hardcoded #FFF is replaced by the palette foreground). */}
        <Svg width={21} height={14} viewBox="0 0 21 14" fill="none">
          <Rect x={7} y={0} width={14} height={3} rx={1} fill={textColor} />
          <Rect x={0} y={5} width={21} height={4} rx={1} fill={textColor} />
          <Rect x={0} y={11} width={13} height={3} rx={1} fill={textColor} />
        </Svg>
      </PressableFeedback>

      {/* Title */}
      <Text
        style={{ flex: 1, fontSize: 16, fontWeight: '600', color: textColor, textAlign: 'center', marginHorizontal: 8 }}
        numberOfLines={1}
      >
        {title}
      </Text>

      {/* RIGHT cluster — conditional workspace toggle (user bar moved to
          the history drawer footer, round 10) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {showWorkspace && (
          <PressableFeedback
            onPress={onWorkspacePress}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            animation={pressScaleIcon}
            style={{
              width: 36, height: 36, borderRadius: 10,
              backgroundColor: workspaceActive ? c.chatAccent : surfaceColor,
              alignItems: 'center', justifyContent: 'center',
            }}
            accessibilityRole="button"
            accessibilityLabel="Workspace"
          >
            {/* Docs-site workspace glyph (ant-design cube, "AI Workflow") —
                the user's explicit pick for this button. Fill-mode SVG in a
                1024 viewBox scaled to 20px; fill=currentColor semantics map
                to the theme (white on the accent bg when active, foreground
                on surface when idle). */}
            <CubeIcon
              size={20}
              color={workspaceActive ? primitives.white : textColor}
            />
          </PressableFeedback>
        )}
      </View>
    </View>
  );
}
