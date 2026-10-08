/**
 * components/icons/amplify-icons.tsx — icon set adopted from the Amplytic-Labs/Amplify
 * repo (user directive, round 39): the agent icon (fluent:agents-16-filled), the
 * Phosphor tool glyphs Amplify's chat uses (globe / search / book / pencil /
 * terminal / plan / brain / wrench / tree), and lucide status glyphs.
 * Sources: https://api.iconify.design/<prefix>/<name>.svg (downloaded 2026-09-19).
 * Rendered with react-native-svg; single `color` prop replaces currentColor.
 */
import React from 'react';
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect } from 'react-native-svg';

import { theme } from '@/constants/tokens';

/** Scheme-invariant dark-first default for the `color` prop (RULES.md Rule
 *  5: dark is the default). Every real call site passes an explicit
 *  token-derived color — this only covers the default parameter. */
const DEFAULT_ICON_COLOR = theme('dark').foreground;

export type AmplifyIconProps = {
  size?: number;
  color?: string;
  strokeWidth?: number;
};

type Geometry =
  | { k: 'path'; d: string; fill?: boolean; sw?: number; lo?: 'round' | 'butt' | 'square'; lj?: 'round' | 'bevel' | 'miter' }
  | { k: 'circle'; cx: number; cy: number; r: number; fill?: boolean; sw?: number }
  | { k: 'rect'; x: number; y: number; w: number; h: number; rx?: number; fill?: boolean; sw?: number }
  | { k: 'polyline'; pts: string; fill?: boolean; sw?: number; lo?: 'round' | 'butt' | 'square' }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; sw?: number };

const AGENT_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 16 16",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M8.056 2.747c.087-.274.218-.526.384-.747H5.102a1.5 1.5 0 0 0-1.3.75l-2.597 4.5a1.5 1.5 0 0 0 0 1.5l2.31 4A2.5 2.5 0 0 0 5.61 14a1.5 1.5 0 0 0 1.377-1.048l3.033-9.603a.5.5 0 0 1 .954.302l-3.033 9.602a2.5 2.5 0 0 1-.384.747h3.34a1.5 1.5 0 0 0 1.3-.75l2.597-4.5a1.5 1.5 0 0 0 0-1.5l-2.31-4A2.5 2.5 0 0 0 10.389 2A1.5 1.5 0 0 0 9.01 3.049l-3.033 9.603a.5.5 0 1 1-.954-.302z", fill: true, sw: undefined },
  ],
};

export function AgentIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = AGENT_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const GLOBE_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M128 24a104 104 0 1 0 104 104A104.12 104.12 0 0 0 128 24m88 104a87.6 87.6 0 0 1-3.33 24h-38.51a157.4 157.4 0 0 0 0-48h38.51a87.6 87.6 0 0 1 3.33 24m-114 40h52a115.1 115.1 0 0 1-26 45a115.3 115.3 0 0 1-26-45m-3.9-16a140.8 140.8 0 0 1 0-48h59.88a140.8 140.8 0 0 1 0 48ZM40 128a87.6 87.6 0 0 1 3.33-24h38.51a157.4 157.4 0 0 0 0 48H43.33A87.6 87.6 0 0 1 40 128m114-40h-52a115.1 115.1 0 0 1 26-45a115.3 115.3 0 0 1 26 45m52.33 0h-35.62a135.3 135.3 0 0 0-22.3-45.6A88.29 88.29 0 0 1 206.37 88Zm-98.74-45.6A135.3 135.3 0 0 0 85.29 88H49.63a88.29 88.29 0 0 1 57.96-45.6M49.63 168h35.66a135.3 135.3 0 0 0 22.3 45.6A88.29 88.29 0 0 1 49.63 168m98.78 45.6a135.3 135.3 0 0 0 22.3-45.6h35.66a88.29 88.29 0 0 1-57.96 45.6", fill: true, sw: undefined },
  ],
};

export function GlobeIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = GLOBE_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const SEARCH_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "m229.66 218.34l-50.07-50.06a88.11 88.11 0 1 0-11.31 11.31l50.06 50.07a8 8 0 0 0 11.32-11.32M40 112a72 72 0 1 1 72 72a72.08 72.08 0 0 1-72-72", fill: true, sw: undefined },
  ],
};

export function SearchIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = SEARCH_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const BOOK_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M232 48h-72a40 40 0 0 0-32 16a40 40 0 0 0-32-16H24a8 8 0 0 0-8 8v144a8 8 0 0 0 8 8h72a24 24 0 0 1 24 24a8 8 0 0 0 16 0a24 24 0 0 1 24-24h72a8 8 0 0 0 8-8V56a8 8 0 0 0-8-8M96 192H32V64h64a24 24 0 0 1 24 24v112a39.8 39.8 0 0 0-24-8m128 0h-64a39.8 39.8 0 0 0-24 8V88a24 24 0 0 1 24-24h64Z", fill: true, sw: undefined },
  ],
};

export function BookIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = BOOK_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const PENCIL_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "m227.31 73.37l-44.68-44.69a16 16 0 0 0-22.63 0L36.69 152A15.86 15.86 0 0 0 32 163.31V208a16 16 0 0 0 16 16h44.69a15.86 15.86 0 0 0 11.31-4.69L227.31 96a16 16 0 0 0 0-22.63M92.69 208H48v-44.69l88-88L180.69 120ZM192 108.68L147.31 64l24-24L216 84.68Z", fill: true, sw: undefined },
  ],
};

export function PencilIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = PENCIL_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const TERMINAL_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M128 128a8 8 0 0 1-3 6.25l-40 32a8 8 0 1 1-10-12.5L107.19 128L75 102.25a8 8 0 1 1 10-12.5l40 32a8 8 0 0 1 3 6.25m48 24h-40a8 8 0 0 0 0 16h40a8 8 0 0 0 0-16m56-96v144a16 16 0 0 1-16 16H40a16 16 0 0 1-16-16V56a16 16 0 0 1 16-16h176a16 16 0 0 1 16 16m-16 144V56H40v144z", fill: true, sw: undefined },
  ],
};

export function TerminalIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = TERMINAL_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const PLAN_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M224 128a8 8 0 0 1-8 8h-88a8 8 0 0 1 0-16h88a8 8 0 0 1 8 8m-96-56h88a8 8 0 0 0 0-16h-88a8 8 0 0 0 0 16m88 112h-88a8 8 0 0 0 0 16h88a8 8 0 0 0 0-16M82.34 42.34L56 68.69L45.66 58.34a8 8 0 0 0-11.32 11.32l16 16a8 8 0 0 0 11.32 0l32-32a8 8 0 0 0-11.32-11.32m0 64L56 132.69l-10.34-10.35a8 8 0 0 0-11.32 11.32l16 16a8 8 0 0 0 11.32 0l32-32a8 8 0 0 0-11.32-11.32m0 64L56 196.69l-10.34-10.35a8 8 0 0 0-11.32 11.32l16 16a8 8 0 0 0 11.32 0l32-32a8 8 0 0 0-11.32-11.32", fill: true, sw: undefined },
  ],
};

export function PlanIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = PLAN_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const BRAIN_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M248 124a56.11 56.11 0 0 0-32-50.61V72a48 48 0 0 0-88-26.49A48 48 0 0 0 40 72v1.39a56 56 0 0 0 0 101.2V176a48 48 0 0 0 88 26.49A48 48 0 0 0 216 176v-1.41A56.09 56.09 0 0 0 248 124M88 208a32 32 0 0 1-31.81-28.56A56 56 0 0 0 64 180h8a8 8 0 0 0 0-16h-8a40 40 0 0 1-13.33-77.73A8 8 0 0 0 56 78.73V72a32 32 0 0 1 64 0v68.26A47.8 47.8 0 0 0 88 128a8 8 0 0 0 0 16a32 32 0 0 1 0 64m104-44h-8a8 8 0 0 0 0 16h8a56 56 0 0 0 7.81-.56A32 32 0 1 1 168 144a8 8 0 0 0 0-16a47.8 47.8 0 0 0-32 12.26V72a32 32 0 0 1 64 0v6.73a8 8 0 0 0 5.33 7.54A40 40 0 0 1 192 164m16-52a8 8 0 0 1-8 8h-4a36 36 0 0 1-36-36v-4a8 8 0 0 1 16 0v4a20 20 0 0 0 20 20h4a8 8 0 0 1 8 8m-148 8h-4a8 8 0 0 1 0-16h4a20 20 0 0 0 20-20v-4a8 8 0 0 1 16 0v4a36 36 0 0 1-36 36", fill: true, sw: undefined },
  ],
};

export function BrainIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = BRAIN_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const WRENCH_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M226.76 69a8 8 0 0 0-12.84-2.88l-40.3 37.19l-17.23-3.7l-3.7-17.23l37.19-40.3A8 8 0 0 0 187 29.24A72 72 0 0 0 88 96a72.3 72.3 0 0 0 6 28.94L33.79 177c-.15.12-.29.26-.43.39a32 32 0 0 0 45.26 45.26c.13-.13.27-.28.39-.42L131.06 162A72 72 0 0 0 232 96a71.6 71.6 0 0 0-5.24-27M160 152a56.14 56.14 0 0 1-27.07-7a8 8 0 0 0-9.92 1.77l-55.9 64.74a16 16 0 0 1-22.62-22.62L109.18 133a8 8 0 0 0 1.77-9.93a56 56 0 0 1 58.36-82.31l-31.2 33.81a8 8 0 0 0-1.94 7.1l5.66 26.33a8 8 0 0 0 6.14 6.14l26.35 5.66a8 8 0 0 0 7.1-1.94l33.81-31.2A56.06 56.06 0 0 1 160 152", fill: true, sw: undefined },
  ],
};

export function WrenchIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = WRENCH_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const TREE_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M160 112h48a16 16 0 0 0 16-16V48a16 16 0 0 0-16-16h-48a16 16 0 0 0-16 16v16h-16a24 24 0 0 0-24 24v32H72v-8a16 16 0 0 0-16-16H24a16 16 0 0 0-16 16v32a16 16 0 0 0 16 16h32a16 16 0 0 0 16-16v-8h32v32a24 24 0 0 0 24 24h16v16a16 16 0 0 0 16 16h48a16 16 0 0 0 16-16v-48a16 16 0 0 0-16-16h-48a16 16 0 0 0-16 16v16h-16a8 8 0 0 1-8-8V88a8 8 0 0 1 8-8h16v16a16 16 0 0 0 16 16M56 144H24v-32h32zm104 16h48v48h-48Zm0-112h48v48h-48Z", fill: true, sw: undefined },
  ],
};

/** Zap (bolt) — Phosphor "lightning-fill" (user directive: replace the wrench
 *  as the generic tool-call glyph with a zap/bolt). Same 256×256 fill family
 *  as the other Phosphor tool glyphs in this set. */
const ZAP_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 256 256",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "m213.85 125.46l-112 120a8 8 0 0 1-13.69-7l14.66-73.33l-57.63-21.64a8 8 0 0 1-3-13l112-120a8 8 0 0 1 13.69 7l-14.7 73.41l57.63 21.61a8 8 0 0 1 3 12.95Z", fill: true, sw: undefined },
  ],
};

export function ZapIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = ZAP_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

export function TreeIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = TREE_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const CHATBUBBLE_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092a10 10 0 1 0-4.777-4.719", fill: false, sw: 2 },
  ],
};

export function ChatBubbleIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = CHATBUBBLE_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const ALERTCIRCLE_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'circle', cx: 12, cy: 12, r: 10, fill: true, sw: 2 },
  { k: 'path', d: "M12 8v4m0 4h.01", fill: true, sw: undefined },
  ],
};

export function AlertCircleIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = ALERTCIRCLE_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const LOADER_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "M21 12a9 9 0 1 1-6.219-8.56", fill: false, sw: 2 },
  ],
};

export function LoaderIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = LOADER_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const CHECK_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "M20 6L9 17l-5-5", fill: false, sw: 2 },
  ],
};

export function CheckIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = CHECK_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const X_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "M18 6L6 18M6 6l12 12", fill: false, sw: 2 },
  ],
};

export function XIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = X_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const CHEVRONDOWN_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "m6 9l6 6l6-6", fill: false, sw: 2 },
  ],
};

export function ChevronDownIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = CHEVRONDOWN_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const SENDSOLID_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "M3.291 3.309a.75.75 0 0 0-.976.996l3.093 6.945H13a.75.75 0 0 1 0 1.5H5.408l-3.093 6.945a.75.75 0 0 0 .976.996l19-8a.75.75 0 0 0 0-1.382z", fill: true, sw: undefined },
  ],
};

export function SendSolidIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = SENDSOLID_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

/* ════════════════════════════════════════════════════════════════════════
 *  Docs-site sidebar icon set (user directive — "some icons are to be
 *  improved, specially the workspace button; if possible use some icons
 *  used here")
 * ════════════════════════════════════════════════════════════════════════
 *  Adopted from the user's docs-site sidebar set (catalogued in
 *  analysis/A13-icons.md + analysis/icon-catalog.json):
 *    - ant-design cube ("AI Workflow")  — CubeIcon: THE workspace button
 *      glyph, replacing the literal `</>` text (P0, both platforms).
 *    - ci sliders ("Configuration")     — SlidersIcon: chat-settings
 *      (composer tune) glyph.
 *    - lucide chat-mode ("Chat Mode")   — ChatModeIcon: the chat side of
 *      the composer's chat⇄agent mode toggle (agent side is AgentIcon —
 *      docs #9 IS that glyph).
 *    - icon-park-outline home ("Home")  — HomeIcon.
 *  Plus the two Windows-repo round-44 Iconify glyphs ported back for
 *  parity (byte-identical geometry tables):
 *    - bxl:git             — GitIcon (workbench version-history control).
 *    - akar-icons:download — DownloadIcon (workspace download affordances).
 *  All render through the same Geometry table + react-native-svg switch
 *  as the icons above; `color` replaces currentColor. Fill icons get
 *  fill=color; stroke icons get the shared round caps/joins.
 */

const CUBE_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 1024 1024",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "m709.6 210l.4-.2h.2L512 96L313.9 209.8h-.2l.7.3L151.5 304v416L512 928l360.5-208V304zM482.7 843.6L339.6 761V621.4L210 547.8V372.9l272.7 157.3zM238.2 321.5l134.7-77.8l138.9 79.7l139.1-79.9l135.2 78l-273.9 158zM814 548.3l-128.8 73.1v139.1l-143.9 83V530.4L814 373.1z", fill: true, sw: undefined },
  ],
};

/** Ant-design cube — the docs-site "AI Workflow" glyph and the user's
 *  explicit pick for the workspace button. Isometric open cube (exploded
 *  box); fill-mode, 1024x1024 viewBox, reads as "workspace / project
 *  files" at 16–22px. Replaces the literal `</>` text glyph in
 *  ChatHeader (mobile + Windows). */
export function CubeIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = CUBE_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const SLIDERS_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "M10 18h11M3 18h3m0 0v2m0-2v-2m14-4h1M3 12h13m0 0v2m0-2v-2m-2-4h7M3 6h7m0 0v2m0-2V4", fill: false, sw: 2 },
  ],
};

/** CI sliders — the docs-site "Configuration" glyph; a direct semantic
 *  match for the composer's chat-settings (tune) button. Stroke-mode,
 *  24x24 viewBox, 2px round-join stroke. */
export function SlidersIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = SLIDERS_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const CHATMODE_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092a10 10 0 1 0-4.777-4.719", fill: false, sw: 2 },
  ],
};

/** Lucide chat-mode — the docs-site "Chat Mode" glyph; pairs with
 *  AgentIcon (docs "Agent Mode" IS that glyph) on the composer's
 *  chat⇄agent mode toggle. Stroke-mode, 24x24 viewBox, 2px round stroke. */
export function ChatModeIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = CHATMODE_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const HOME_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 48 48",
  defaultMode: 'stroke',
  geoms: [
  { k: 'path', d: "M9 18v24h30V18L24 6z", fill: false, sw: 4 },
  { k: 'path', d: "M19 29v13h10V29z", fill: false, sw: 4 },
  { k: 'path', d: "M9 42h30", fill: false, sw: 4 },
  ],
};

/** Icon-park-outline home — the docs-site "Home" glyph. Stroke-mode,
 *  48x48 viewBox, 4px round stroke (reads as the docs proportions when
 *  rendered at 20px). */
export function HomeIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = HOME_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const BXL_GIT_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'fill' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'fill',
  geoms: [
  { k: 'path', d: "m21.62 11.108l-8.731-8.729a1.29 1.29 0 0 0-1.823 0L9.257 4.19l2.299 2.3a1.532 1.532 0 0 1 1.939 1.95l2.214 2.217a1.53 1.53 0 0 1 1.583 2.531c-.599.6-1.566.6-2.166 0a1.54 1.54 0 0 1-.337-1.662l-2.074-2.063V14.9c.146.071.286.169.407.29a1.537 1.537 0 0 1 0 2.166a1.536 1.536 0 0 1-2.174 0a1.53 1.53 0 0 1 0-2.164q.23-.226.504-.339v-5.49a1.53 1.53 0 0 1-.83-2.008l-2.26-2.271l-5.987 5.982c-.5.504-.5 1.32 0 1.824l8.731 8.729a1.286 1.286 0 0 0 1.821 0l8.69-8.689a1.284 1.284 0 0 0 .003-1.822", fill: true, sw: undefined },
  ],
};

/** Boxicons LG git mark (Iconify `bxl:git`, Windows round-44 port).
 *  Fill-mode, 24x24 viewBox. Replaces MDI `source-branch` at the
 *  workspace version-history control. */
export function GitIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = BXL_GIT_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}

const DOWNLOAD_GEOM: { viewBox: string; geoms: Geometry[]; defaultMode: 'stroke' } = {
  viewBox: "0 0 24 24",
  defaultMode: 'stroke',
  geoms: [
  { k: 'line', x1: 12, y1: 15, x2: 12, y2: 3, sw: 2 },
  { k: 'polyline', pts: "8 11 12 15 16 11", fill: false, sw: 2 },
  { k: 'polyline', pts: "2 17 2.621 19.485 4.561 21 19.439 21 21.379 19.485 22 17", fill: false, sw: 2 },
  ],
};

/** Akar download glyph (Iconify `akar-icons:download`, Windows round-44
 *  port). Stroke-mode, 24x24 viewBox, 2px round-join stroke. Source path
 *  "M12 15V3m0 12l-4-4m4 4l4-4M2 17l.621 2.485A2 2 0 0 0 4.561 21h14.877
 *  a2 2 0 0 0 1.94-1.515L22 17" split into 3 primitives (vertical line +
 *  arrow V + tray polyline) so each carries the same stroke props. */
export function DownloadIcon({ size = 16, color = DEFAULT_ICON_COLOR, strokeWidth }: AmplifyIconProps) {
  const g = DOWNLOAD_GEOM;
  const s = strokeWidth;
  return (
    <Svg width={size} height={size} viewBox={g.viewBox} fill="none">
      {g.geoms.map((it, i) => {
        switch (it.k) {
          case 'path':
            return <Path key={i} d={it.d} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'circle':
            return <Circle key={i} cx={it.cx} cy={it.cy} r={it.r} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'rect':
            return <Rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.rx} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} />;
          case 'polyline':
            return <Polyline key={i} points={it.pts} fill={it.fill ? color : 'none'} stroke={it.fill ? undefined : color} strokeWidth={s ?? it.sw} strokeLinecap="round" strokeLinejoin="round" />;
          case 'line':
            return <Line key={i} x1={it.x1} y1={it.y1} x2={it.x2} y2={it.y2} stroke={color} strokeWidth={s ?? it.sw} strokeLinecap="round" />;
          default:
            return null;
        }
      })}
    </Svg>
  );
}
