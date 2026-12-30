/** @layout Default theme, light print preset, and partial theme overrides */

import { loadProjectImage } from '../core/image.ts';
import type { OsmLayer, OsmVariant } from '../map/osm.ts';
import type { PinStyle } from '../map/overlay.ts';
import type { StationCodeStyle, StationStyle } from '../map/transit.ts';
import type { ShapeStyle } from './shapes.ts';

/** Theme colors, fonts, and type scale used by `Frame` and the drawing helpers. */
export interface Theme {
  /** Canvas background color. */
  background: string;
  /** Primary text and icon color. */
  foreground: string;
  /** Secondary text and graticule label color. */
  muted: string;
  /** Highlight color for routes, markers, and pins. */
  accent: string;
  /** Water fill color for map themes. */
  water: string;
  /** Land fill color for map themes. */
  land: string;
  /** Default rail/border color. */
  border: string;
  /** Default graticule line color. */
  grid: string;
  /** Neutral tint for frosted-glass plates (ink on dark themes, white on light). */
  plate: string;
  /** Hairline border for frosted-glass plates. */
  plateBorder: string;
  /** Sans-serif font stack (Noto Sans + Noto Sans KR). */
  fontSans: string;
  /** Monospace font stack (Noto Sans Mono). */
  fontMono: string;
  /** Font sizes in pixels for titles, headings, body copy, and labels. */
  fontSize: {
    /** Title size in pixels (default 84). */
    title: number;
    /** Heading size in pixels (default 56). */
    heading: number;
    /** Body size in pixels (default 36). */
    body: number;
    /** Label size in pixels (default 26). */
    label: number;
  };
  /** Default OSM basemap palette for `f.osm()` / `basemapLayer()` (default `'dark'`). */
  mapVariant: OsmVariant;
  /** Per-layer OSM basemap style overrides merged over the palette (default `{}`). */
  mapStyles: Partial<Record<OsmLayer, ShapeStyle>>;
}

/** Default dark theme used when `video()` has no `theme` override. */
export const defaultTheme: Theme = {
  background: '#0b1020',
  foreground: '#f4f7ff',
  muted: '#9aa7c7',
  accent: '#58d5ff',
  water: '#0e1933',
  land: '#1d2b4a',
  border: '#3c527c',
  grid: '#26375b',
  plate: '#0b1020',
  plateBorder: 'rgba(255, 255, 255, 0.22)',
  fontSans: '"Noto Sans", "Noto Sans KR", sans-serif',
  fontMono: '"Noto Sans Mono", monospace',
  fontSize: {
    title: 84,
    heading: 56,
    body: 36,
    label: 26,
  },
  mapVariant: 'dark',
  mapStyles: {},
};

/** Partial theme overrides, including partial `fontSize` overrides. */
export type ThemeOverrides = Partial<Omit<Theme, 'fontSize'>> & {
  fontSize?: Partial<Theme['fontSize']>;
};

/** Merge partial theme overrides over `defaultTheme`. */
export function createTheme(overrides: ThemeOverrides = {}): Theme {
  return {
    ...defaultTheme,
    ...overrides,
    fontSize: { ...defaultTheme.fontSize, ...overrides.fontSize },
  };
}

/** Warm paper, ink, and muted blue palette for light print-style maps. */
export const lightPrintPalette = {
  paper: '#f4f2ec',
  ink: '#1c2430',
  muted: '#6f7680',
  border: '#c9c4b8',
  grid: '#e2ded4',
  water: '#d8e4ec',
  accent: '#00A4E3',
  amber: '#d98a2b',
} as const;

/** Warm light-print OSM overrides (building warmth + road_path ink). */
export const printBasemapStyles: Partial<Record<OsmLayer, ShapeStyle>> = {
  building: { fill: '#dfdbd1' },
  road_path: { stroke: '#cec8bb' },
};

/** Light print theme preset: warm paper ground, ink foreground, muted blue accent, light basemap. */
export const lightPrintTheme: ThemeOverrides = {
  background: lightPrintPalette.paper,
  water: lightPrintPalette.water,
  land: lightPrintPalette.paper,
  border: lightPrintPalette.border,
  foreground: lightPrintPalette.ink,
  muted: lightPrintPalette.muted,
  accent: lightPrintPalette.accent,
  grid: lightPrintPalette.grid,
  plate: '#ffffff',
  plateBorder: 'rgba(28, 36, 48, 0.14)',
  mapVariant: 'light',
  mapStyles: printBasemapStyles,
};

/** Station code pill for light print maps: white pill, hairline border, ink text. */
export const printCodeStyle: StationCodeStyle = {
  fill: '#ffffff',
  stroke: lightPrintPalette.border,
  lineWidth: 1.5,
  color: lightPrintPalette.ink,
  fontWeight: 600,
};

/** Flat print station badge: white fill, colored ring, ink dot, print code pill. */
export const printStationStyle: StationStyle = {
  radius: 14,
  color: lightPrintPalette.accent,
  fill: '#ffffff',
  dotColor: lightPrintPalette.ink,
  ringWidth: 4,
  codeStyle: printCodeStyle,
};

/** Flat print pin: white ring, neutral drop shadow, no glow. */
export const printPinStyle: PinStyle = {
  color: lightPrintPalette.amber,
  ring: '#ffffff',
  ringWidth: 5,
  glow: false,
  shadow: { color: 'rgba(28, 36, 48, 0.22)', blur: 16, offsetY: 5 },
};

/** OSM palette options matching a theme (for frame-less baked basemaps). */
export interface PrintBasemapOptions {
  /** Built-in OSM palette variant. */
  variant: OsmVariant;
  /** Per-layer OSM style overrides. */
  styles: Partial<Record<OsmLayer, ShapeStyle>>;
}

/** Options for `printMapKit()`. */
export interface PrintMapKitOptions {
  /** Avatar image for the travelling pin head (optional; omit for pinless scenes). */
  avatar?: PinStyle['image'];
  /** Ground-metre pin size for street-level maps (default 160). */
  pinMetres?: number;
  /** Extra theme overrides merged over `lightPrintTheme`. */
  theme?: ThemeOverrides;
  /** Extra pin style overrides. */
  pin?: Partial<PinStyle>;
  /** Extra basemap layer style overrides merged over `printBasemapStyles`. */
  basemap?: Partial<Record<OsmLayer, ShapeStyle>>;
}

/** Light print map theme plus reusable pin, station, and basemap styles from `printMapKit()`. */
export interface PrintMapKit {
  /** Light print theme overrides. */
  theme: ThemeOverrides;
  /** Station badge style for arrival scenes (hidden path, arrival pin). */
  stationStyle: StationStyle;
  /** Ground-sized avatar pin for street-level maps. */
  pinStyle: PinStyle;
  /** Screen-sized pin for world/flight maps (no ground metres, 88px). */
  flightPinStyle: PinStyle;
  /** OSM palette options matching `theme`, for `bakeOsmBasemap` / `createBakedBasemap`. */
  basemapOptions: PrintBasemapOptions;
}

/** Ground and flight pin styles produced by `printPinKit()` and `loadPrintPinKit()`. */
export type PrintPinStyles = Pick<PrintMapKit, 'pinStyle' | 'flightPinStyle'>;

/**
 * Light print theme overrides only (no pins, no avatar, no basemap load).
 *
 * @param overrides Extra theme overrides merged over `lightPrintTheme`.
 */
export function printTheme(overrides: ThemeOverrides = {}): ThemeOverrides {
  return {
    ...lightPrintTheme,
    ...overrides,
    mapVariant: overrides.mapVariant ?? 'light',
    mapStyles: { ...printBasemapStyles, ...overrides.mapStyles },
  };
}

function printPinStyles(
  options: Pick<PrintMapKitOptions, 'avatar' | 'pinMetres' | 'pin'>,
): PrintPinStyles {
  const pinStyle: PinStyle = {
    ...printPinStyle,
    metres: options.pinMetres ?? 160,
    ...(options.avatar === undefined ? {} : { image: options.avatar }),
    ...options.pin,
  };
  return {
    pinStyle,
    flightPinStyle: { ...pinStyle, metres: undefined, size: 88 },
  };
}

/**
 * Pin styles only (no theme, no avatar required).
 *
 * @param options Avatar image, pin size, and extra pin overrides.
 */
export function printPinKit(
  options: Pick<PrintMapKitOptions, 'avatar' | 'pinMetres' | 'pin'> = {},
): PrintPinStyles {
  return printPinStyles(options);
}

/** Options for `loadPrintPinKit()`. */
export interface LoadPrintPinKitOptions extends Pick<PrintMapKitOptions, 'pinMetres' | 'pin'> {
  /** Label used in the fallback warning when the avatar is absent (default `Avatar image`). */
  label?: string;
  /** Called with the load error instead of logging a warning. */
  onError?: (error: unknown) => void;
}

/**
 * Load the project avatar from `assets/` and build the light print ground and
 * flight pin styles. Missing assets warn and fall back to pin styles without an
 * avatar.
 *
 * @param asset File name inside the project's `assets/` folder.
 * @param metaUrl The calling module's `import.meta.url`.
 * @param options Optional warning label, error hook, and pin style overrides.
 */
export async function loadPrintPinKit(
  asset: string,
  metaUrl: string | URL,
  options: LoadPrintPinKitOptions = {},
): Promise<PrintPinStyles> {
  const { label = 'Avatar image', onError, pinMetres, pin } = options;
  const avatar = await loadProjectImage(asset, metaUrl, { label, onError });
  return printPinKit({ avatar, pinMetres, pin });
}

/**
 * Bundle the light print map look: theme overrides (including the light basemap
 * palette), station badge style, a ground-sized avatar pin, a screen-sized pin for
 * world maps, and `basemapOptions` for frame-less baked basemaps. `avatar` is optional.
 *
 * @param options Avatar image, pin size, and extra theme/pin/basemap overrides.
 *
 * @example
 * ```ts
 * const { theme, stationStyle, pinStyle, flightPinStyle, basemapOptions } = printMapKit();
 * ```
 */
export function printMapKit(options: PrintMapKitOptions = {}): PrintMapKit {
  const theme = printTheme({
    ...options.theme,
    mapVariant: options.theme?.mapVariant ?? 'light',
    mapStyles: { ...options.theme?.mapStyles, ...options.basemap },
  });
  const { pinStyle, flightPinStyle } = printPinStyles(options);
  return {
    theme,
    stationStyle: printStationStyle,
    pinStyle,
    flightPinStyle,
    basemapOptions: {
      variant: theme.mapVariant ?? 'light',
      styles: theme.mapStyles ?? printBasemapStyles,
    },
  };
}
