/** @layout Named map style theme presets and theme interpolation */

import { clamp01 } from '../core/animation.ts';
import { OSM_LAYERS, OSM_STYLES, type OsmLayer, type OsmVariant } from '../map/osm.ts';
import type { ShapeStyle } from './shapes.ts';
import {
  createTheme,
  lightPrintTheme,
  printBasemapStyles,
  type Theme,
  type ThemeOverrides,
} from './theme.ts';

/** Names of the bundled map style presets. */
export type MapStylePresetName = 'print' | 'midnight' | 'blueprint' | 'terracotta' | 'neon';

function mapStylesFor(
  base: OsmVariant,
  overrides: Partial<Record<OsmLayer, ShapeStyle>>,
): Partial<Record<OsmLayer, ShapeStyle>> {
  const styles: Partial<Record<OsmLayer, ShapeStyle>> = {};
  for (const layer of OSM_LAYERS) {
    styles[layer] = { ...OSM_STYLES[base][layer], ...overrides[layer] };
  }
  return styles;
}

/**
 * Complete map-look theme overrides for five named styles: light paper `print`,
 * deep navy `midnight` with cyan accent, blue `blueprint` with white linework,
 * warm clay `terracotta` with cream roads, and dark `neon` with magenta/cyan roads.
 * Each preset styles every OSM basemap layer and works directly as `video({ theme })`.
 *
 * @example
 * ```ts
 * video({ theme: mapStylePresets.midnight, duration: 4, render: [...] });
 * ```
 */
export const mapStylePresets: Record<MapStylePresetName, ThemeOverrides> = {
  print: {
    ...lightPrintTheme,
    mapStyles: mapStylesFor('light', printBasemapStyles),
  },
  midnight: {
    background: '#070c18',
    foreground: '#eef4ff',
    muted: '#8fa0c4',
    accent: '#58d5ff',
    water: '#0a1730',
    land: '#15233f',
    border: '#2e4470',
    grid: '#1d2e52',
    plate: '#0a1122',
    plateBorder: 'rgba(88, 213, 255, 0.28)',
    mapVariant: 'dark',
    mapStyles: mapStylesFor('dark', {
      ocean: { fill: '#081428' },
      green: { fill: '#123229' },
      water: { fill: '#0a1c38', stroke: '#2f86b8' },
      building: { fill: '#1a2c4a', alpha: 0.9 },
      road_major: { stroke: '#6d9ac4', alpha: 0.95 },
      road_minor: { stroke: '#3d5f86', alpha: 0.85 },
      road_path: { stroke: '#2b4568', alpha: 0.65 },
      rail: { stroke: '#4a7098', alpha: 0.75 },
    }),
  },
  blueprint: {
    background: '#0a2a52',
    foreground: '#f4f8ff',
    muted: '#a8c6e8',
    accent: '#7cc4ff',
    water: '#06203f',
    land: '#0d3a6b',
    border: '#7fb2e5',
    grid: '#5c8fc4',
    plate: '#0a2a52',
    plateBorder: 'rgba(214, 232, 255, 0.35)',
    mapVariant: 'dark',
    mapStyles: mapStylesFor('dark', {
      ocean: { fill: '#06203f' },
      green: { fill: '#114a78' },
      water: { fill: '#06203f', stroke: '#cfe6ff' },
      building: {
        fill: 'rgba(210, 231, 255, 0.12)',
        stroke: '#d6e8ff',
        lineWidth: 1.2,
        alpha: 0.9,
      },
      road_major: { stroke: '#ffffff', alpha: 1 },
      road_minor: { stroke: '#d6e8ff', alpha: 0.9 },
      road_path: { stroke: '#a9c8e8', alpha: 0.75 },
      rail: { stroke: '#8fb8e0', alpha: 0.8 },
    }),
  },
  terracotta: {
    background: '#f2e3cc',
    foreground: '#33201a',
    muted: '#7a5c4c',
    accent: '#1f7a8c',
    water: '#7fb3b8',
    land: '#c97a55',
    border: '#a8674a',
    grid: '#dcc7ab',
    plate: '#fff6e8',
    plateBorder: 'rgba(51, 32, 26, 0.16)',
    mapVariant: 'light',
    mapStyles: mapStylesFor('light', {
      ocean: { fill: '#7fb3b8' },
      green: { fill: '#a9a878' },
      water: { fill: '#7fb3b8', stroke: '#5d9499', alpha: 1 },
      building: { fill: '#b96845', alpha: 0.95 },
      road_major: { stroke: '#fff4e0', lineWidth: 5, alpha: 1 },
      road_minor: { stroke: '#f7e8cf', alpha: 0.95 },
      road_path: { stroke: '#e6cfa8', alpha: 0.9 },
      rail: { stroke: '#8c5a44', alpha: 0.85 },
    }),
  },
  neon: {
    background: '#050817',
    foreground: '#f2ecff',
    muted: '#9c8fd0',
    accent: '#3df5ff',
    water: '#061a3d',
    land: '#151238',
    border: '#2a2a6e',
    grid: '#1a1a4a',
    plate: '#0a0a24',
    plateBorder: 'rgba(61, 245, 255, 0.35)',
    mapVariant: 'dark',
    mapStyles: mapStylesFor('dark', {
      ocean: { fill: '#061632' },
      green: { fill: '#0b2b3f' },
      water: { fill: '#061632', stroke: '#3df5ff', alpha: 0.9 },
      building: { fill: '#161a4a', alpha: 0.9 },
      road_major: { stroke: '#ff4dd2', alpha: 0.95 },
      road_minor: { stroke: '#3df5ff', alpha: 0.85 },
      road_path: { stroke: '#8a7dff', alpha: 0.7 },
      rail: { stroke: '#b388ff', alpha: 0.8 },
    }),
  },
};

type ThemeColorKey =
  | 'background'
  | 'foreground'
  | 'muted'
  | 'accent'
  | 'water'
  | 'land'
  | 'border'
  | 'grid'
  | 'plate'
  | 'plateBorder';

const THEME_COLOR_KEYS: readonly ThemeColorKey[] = [
  'background',
  'foreground',
  'muted',
  'accent',
  'water',
  'land',
  'border',
  'grid',
  'plate',
  'plateBorder',
];

type Rgba = [number, number, number, number];

const RGB_PATTERN = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/;
const STYLE_COLOR_KEYS: ReadonlySet<string> = new Set(['fill', 'stroke', 'shadowColor']);

function parseHexRgba(hex: string): Rgba | null {
  const digits = hex.slice(1);
  if (digits.length === 3) {
    const channel = (index: number): number => Number.parseInt(digits[index]! + digits[index]!, 16);
    return [channel(0), channel(1), channel(2), 1];
  }
  if ((digits.length !== 6 && digits.length !== 8) || !/^[0-9a-fA-F]+$/.test(digits)) {
    return null;
  }
  const channel = (index: number): number =>
    Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16);
  const alpha = digits.length === 8 ? channel(3) / 255 : 1;
  return [channel(0), channel(1), channel(2), alpha];
}

function parseRgbFunction(color: string): Rgba | null {
  const match = RGB_PATTERN.exec(color);
  if (!match) {
    return null;
  }
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
}

function parseRgba(color: string): Rgba | null {
  const value = color.trim();
  if (value.startsWith('#')) {
    return parseHexRgba(value);
  }
  return parseRgbFunction(value);
}

function formatRgba([r, g, b, a]: Rgba): string {
  const channels = `${r}, ${g}, ${b}`;
  if (a >= 1) {
    return `rgb(${channels})`;
  }
  return `rgba(${channels}, ${Math.round(a * 1000) / 1000})`;
}

function lerp(a: number, b: number, t: number): number {
  if (t <= 0) {
    return a;
  }
  if (t >= 1) {
    return b;
  }
  return a + (b - a) * t;
}

function lerpColor(from: string, to: string, t: number): string {
  if (from === to || t <= 0) {
    return from;
  }
  if (t >= 1) {
    return to;
  }
  const a = parseRgba(from);
  const b = parseRgba(to);
  if (!a || !b) {
    return t >= 0.5 ? to : from;
  }
  const channel = (index: number): number => Math.round(lerp(a[index]!, b[index]!, t));
  return formatRgba([channel(0), channel(1), channel(2), lerp(a[3], b[3], t)]);
}

function mixStyleProp(key: string, from: ShapeStyle, to: ShapeStyle, t: number): unknown {
  const a = from[key as keyof ShapeStyle];
  const b = to[key as keyof ShapeStyle];
  if (a === b) {
    return a;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return lerp(a, b, t);
  }
  if (STYLE_COLOR_KEYS.has(key) && typeof a === 'string' && typeof b === 'string') {
    return lerpColor(a, b, t);
  }
  return t >= 0.5 ? b : a;
}

function mixStyle(from: ShapeStyle, to: ShapeStyle, t: number): ShapeStyle {
  const out: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  for (const key of keys) {
    const value = mixStyleProp(key, from, to, t);
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as ShapeStyle;
}

function mixMapStyles(
  from: Partial<Record<OsmLayer, ShapeStyle>>,
  to: Partial<Record<OsmLayer, ShapeStyle>>,
  t: number,
): Partial<Record<OsmLayer, ShapeStyle>> {
  const out: Partial<Record<OsmLayer, ShapeStyle>> = {};
  for (const layer of OSM_LAYERS) {
    const a = from[layer];
    const b = to[layer];
    if (!a && !b) {
      continue;
    }
    if (!a) {
      if (t >= 0.5) {
        out[layer] = { ...b };
      }
      continue;
    }
    if (!b) {
      if (t < 0.5) {
        out[layer] = { ...a };
      }
      continue;
    }
    out[layer] = mixStyle(a, b, t);
  }
  return out;
}

function mixColors(from: Theme, to: Theme, t: number): Pick<Theme, ThemeColorKey> {
  const out = {} as Pick<Theme, ThemeColorKey>;
  for (const key of THEME_COLOR_KEYS) {
    out[key] = lerpColor(from[key], to[key], t);
  }
  return out;
}

/**
 * Interpolate two themes into a full `Theme`, resolving partial overrides with
 * `createTheme()` first. Colour fields (including rgba alpha) and numeric font
 * sizes and map-style widths/alphas lerp; OSM map-style colours lerp per layer;
 * non-colour fields (`fontSans`, `fontMono`, `mapVariant`, and OSM layers present
 * on only one side) switch at `t >= 0.5`. Clamped to 0..1; equal inputs return equal output.
 *
 * @param a Start theme or partial overrides.
 * @param b End theme or partial overrides.
 * @param t Interpolation factor (0 = `a`, 1 = `b`).
 */
export function mixTheme(a: ThemeOverrides, b: ThemeOverrides, t: number): Theme {
  const from = createTheme(a);
  const to = createTheme(b);
  const k = clamp01(t);
  const late = k >= 0.5;
  return {
    ...mixColors(from, to, k),
    fontSans: late ? to.fontSans : from.fontSans,
    fontMono: late ? to.fontMono : from.fontMono,
    fontSize: {
      title: lerp(from.fontSize.title, to.fontSize.title, k),
      heading: lerp(from.fontSize.heading, to.fontSize.heading, k),
      body: lerp(from.fontSize.body, to.fontSize.body, k),
      label: lerp(from.fontSize.label, to.fontSize.label, k),
    },
    mapVariant: late ? to.mapVariant : from.mapVariant,
    mapStyles: mixMapStyles(from.mapStyles, to.mapStyles, k),
  };
}
