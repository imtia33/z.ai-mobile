/**
 * ChatHeader — FLOATING overlay over the chat's top edge (ChatGPT-style).
 *
 * [ROUND 13 — FADE-AWAY RESTRUCTURE, user directives]:
 *   - The chat list now expands to the TOP EDGE of the screen and scrolls
 *     UNDER this header; the header is an ABSOLUTE overlay (zIndex 10),
 *     no longer an in-flow opaque bar above the list.
 *   - FADE GRADIENT — OPAQUE at the very top (a solid backdrop for the
 *     status-bar icons + the control row, masking scrolled content behind
 *     the buttons) fading to fully transparent below the row, so content
 *     dissolves away as it scrolls up under the header. [ROUND 14] the
 *     gradient color is the EXACT chat-area background (derived from the
 *     same c.background token ScreenContainer paints — dark #060607 /
 *     light #F5F5F5; the round-11 tint tones are dropped so the header
 *     band and the chat body are the very same color and only the CONTENT
 *     fades). The gradient extends one FADE_TAIL_PX band below the
 *     control row for the dissolve; the page background shows through
 *     seamlessly at rest.
 *   - POINTER PASS-THROUGH — the overlay root and the control row are
 *     `box-none`: only the buttons themselves take touches, so taps in
 *     the fade zone reach the list underneath.
 *   - COLORS — menu chip AND right pill sit on #303030 in dark (user
 *     round-13 directive; light keeps the round-12 surfaces).
 *
 * Prior directives preserved: compact control row (40px chips + 8px
 * vertical padding), chat name removed (round 11), pill gated on
 * `pillVisible` (round 12), pencil-square new-chat glyph (round 12),
 * cube glyph for workspace gated on `showWorkspace`, user bar lives in
 * the drawer footer (round 10).
 */
import React from "react";
import { View, useColorScheme } from "react-native";
import Svg, { Path } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PressableFeedback } from "heroui-native";
import { pressScaleIcon } from "@/lib/motion";
import { CubeIcon } from "@/components/icons/amplify-icons";
import { theme, resolveScheme, primitives } from "@/constants/tokens";

/** Extra gradient band below the control row — the dissolve zone where
 * scrolled content fades away instead of hitting a hard edge. */
const FADE_TAIL_PX = 28;
/** Control row height: 8px vertical padding × 2 + the 40px chips. */
const ROW_H = 56;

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
  const insets = useSafeAreaInsets();
  const textColor = c.foreground;
  // Round 13 directive — both chips sit on #303030 in dark (the user's
  // picked tone); light keeps the round-12 surfaces.
  const chipColor = scheme === "dark" ? "#3b3b3bff" : c.surfaceSecondary;
  const pillColor = scheme === "dark" ? "#303030" : "#efeff2";

  // [ROUND 14 — exact-bg veil] "the gradient color needs to be exactly
  // same as chat area bg color": the fade is derived from the SAME
  // `c.background` token the ScreenContainer paints (dark #060607 /
  // light #F5F5F5), so the header band and the chat body are the very
  // same color and only the scrolling CONTENT fades away under it. (The
  // round-11 tint tones rgba(3,3,3)/rgba(228,228,228) read as a separate
  // band — dropped.)
  const bg = c.background; // '#rrggbb'
  const bgRgb =
    bg.length === 7
      ? `${parseInt(bg.slice(1, 3), 16)},${parseInt(bg.slice(3, 5), 16)},${parseInt(bg.slice(5, 7), 16)}`
      : "6,6,7";
  const veil = (alpha: number) => `rgba(${bgRgb},${alpha})`;

  // The fade covers the status-bar inset + the control row + the dissolve
  // tail. Opaque at the top edge → transparent at the bottom of the band.
  const fadeH = insets.top + ROW_H + FADE_TAIL_PX;

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 10,
        paddingTop: insets.top - 10,
      }}
    >
      {/* FADE-AWAY VEIL — the EXACT chat-area background (c.background)
          opaque at the top edge, dissolving to transparent over
          FADE_TAIL_PX below the row so the scrolling chat content fades
          out under the header. */}
      <LinearGradient
        colors={[veil(1), veil(0)]}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: fadeH,
        }}
        pointerEvents="none"
      />

      {/* Control row — box-none so the empty span between the chips passes
          taps through to the list scrolling underneath. */}
      <View
        pointerEvents="box-none"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
        }}
      >
        {/* Menu trigger — padded chip (round-13: #5c5c5cff in dark). */}
        <PressableFeedback
          onPress={onMenuPress}
          hitSlop={{ top: 8, bottom: 8, left: 10, right: 10 }}
          animation={pressScaleIcon}
          className="border-[#5c5c5c] border-1"
          style={{
            width: 42,
            height: 42,
            borderRadius: 30,
            backgroundColor: chipColor,
            alignItems: "center",
            justifyContent: "center",
          }}
          accessibilityRole="button"
          accessibilityLabel="Chat history"
        >
          <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
            <Path d="M0 0h24v24H0z" fill="none" />
            <Path
              fill="none"
              stroke={textColor}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.5}
              d="M4 12h10M4 5h16M4 19h16"
            />
          </Svg>
        </PressableFeedback>

        {/* RIGHT PILL — [new chat | workspace] in ONE rounded container
            (round 13: #303030 in dark; renders only while `pillVisible`). */}
        {pillVisible && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              borderRadius: 20,
              backgroundColor: pillColor,
              padding: 4,
            }}
            className="border-[#5c5c5c] border-1"
          >
            {/* New chat — owner-provided pencil-square glyph (16×16 bootstrap
                path drawn at 20×20 so it reads at pill scale). */}
            <PressableFeedback
              onPress={onNewChatPress}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              animation={pressScaleIcon}
              style={{
                width: 38,
                height: 38,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
              }}
              accessibilityRole="button"
              accessibilityLabel="Start new chat"
            >
              <Svg width={24} height={24} viewBox="0 0 16 16" fill="none">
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
                  backgroundColor: workspaceActive
                    ? c.chatAccent
                    : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                accessibilityRole="button"
                accessibilityLabel="Workspace"
              >
                <CubeIcon
                  size={24}
                  color={workspaceActive ? primitives.white : textColor}
                />
              </PressableFeedback>
            )}
          </View>
        )}
      </View>
    </View>
  );
}
