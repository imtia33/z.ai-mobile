/**
 * ImageViewer — RN port of the Windows workbench image viewer
 * (src/components/workbench/viewers/ImageViewer.tsx, commits 87fee4f +
 * 0c1897e + d3cf144): VS Code's built-in media-preview image webview —
 * contain-fit center canvas, pinch zoom, pan while zoomed, double-tap reset.
 *
 * Windows maps the zoom state to VS Code status-bar entries
 * (zoomStatusBarEntry "Whole Image"/"N%"); RN has no status bar surface, so
 * the zoom lives purely in the gestures here (pinch 1×–8×, pan while zoomed,
 * double-tap resets) and only the SOURCE DIMENSIONS pump upward through
 * `onMetrics` (the viewer header's `image · W×H` subtitle parity).
 *
 * Image source: a cache-dir file:// URI written from the single bounded
 * fetchWorkspaceEntry bytes (workspace-downloads.writeCacheFile) — the RN
 * equivalent of the Windows blob-URL handoff. expo-image renders it with
 * contentFit contain.
 *
 * Repo worklet conventions (TextShimmer.tsx / WorkbenchSlider.tsx): shared
 * values are written only inside gesture callbacks (the snap-home reset is
 * INLINED per callback — a shared non-worklet helper would cross the UI
 * thread), no explicit 'worklet' directives (babel
 * react-native-worklets/plugin marks gesture callbacks), animation configs
 * are module constants.
 */

import React, { memo, useCallback } from 'react';
import { StyleSheet, View, useColorScheme } from 'react-native';
import { Image } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { resolveScheme, theme, type ColorPalette } from '@/constants/tokens';

/** Touch zoom clamp — VS Code's media preview allows 0.07×–20×; touch UX
 *  keeps a tighter 1×–8× band (fit is the floor — zooming out past fit only
 *  adds dead space around a contain-fit image). */
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
/** Double-tap / snap-home timing (module constant — a re-render must never
 *  hand Reanimated a fresh config). */
const RESET_TIMING = { duration: 180 } as const;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export interface ImageViewerProps {
  /** Cache-dir file:// URI of the fetched image bytes. */
  uri: string;
  /** Response Content-Type (kept for the viewer contract parity; expo-image
   *  sniffs the file itself). */
  contentType?: string;
  /** Source-dimension pump (VS Code sizeStatusBarEntry "W×H" parity — the
   *  viewer header renders `image · W×H`). */
  onMetrics?: (metrics: { width: number; height: number }) => void;
}

function ImageViewerImpl({ uri, onMetrics }: ImageViewerProps) {
  const scheme = resolveScheme(useColorScheme());
  const t = theme(scheme);
  const styles = memoStyles(t);

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = clamp(savedScale.value * e.scale, MIN_ZOOM, MAX_ZOOM);
    })
    .onEnd(() => {
      if (scale.value <= MIN_ZOOM + 0.001) {
        // Released at/below fit → snap home (pan offsets die with the zoom).
        scale.value = withTiming(1, RESET_TIMING);
        translateX.value = withTiming(0, RESET_TIMING);
        translateY.value = withTiming(0, RESET_TIMING);
        savedScale.value = 1;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
      } else {
        savedScale.value = scale.value;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (scale.value <= 1) return; // pan only while zoomed in
      translateX.value = savedTranslateX.value + e.translationX;
      translateY.value = savedTranslateY.value + e.translationY;
    })
    .onEnd(() => {
      if (scale.value <= 1) {
        scale.value = withTiming(1, RESET_TIMING);
        translateX.value = withTiming(0, RESET_TIMING);
        translateY.value = withTiming(0, RESET_TIMING);
        savedScale.value = 1;
        savedTranslateX.value = 0;
        savedTranslateY.value = 0;
        return;
      }
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      scale.value = withTiming(1, RESET_TIMING);
      translateX.value = withTiming(0, RESET_TIMING);
      translateY.value = withTiming(0, RESET_TIMING);
      savedScale.value = 1;
      savedTranslateX.value = 0;
      savedTranslateY.value = 0;
    });

  // Pinch + pan run together (two-finger zoom-pan); double-tap waits its turn.
  const composed = Gesture.Exclusive(Gesture.Simultaneous(pinch, pan), doubleTap);

  const zoomStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const handleLoad = useCallback(
    (e: { source?: { width?: number; height?: number } }) => {
      const w = e.source?.width;
      const h = e.source?.height;
      if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
        onMetrics?.({ width: Math.round(w), height: Math.round(h) });
      }
    },
    [onMetrics],
  );

  return (
    <View style={styles.fill}>
      <GestureDetector gesture={composed}>
        <Reanimated.View style={[styles.fill, zoomStyle]}>
          <Image
            source={{ uri }}
            style={styles.fill}
            contentFit="contain"
            onLoad={handleLoad}
            recyclingKey={uri}
            transition={0}
          />
        </Reanimated.View>
      </GestureDetector>
    </View>
  );
}

const memoStyles = (t: ColorPalette) =>
  StyleSheet.create({
    fill: { flex: 1, backgroundColor: t.background },
  });

export const ImageViewer = memo(ImageViewerImpl);
ImageViewer.displayName = 'ImageViewer';
