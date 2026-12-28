/** @layout Default theme, light print preset, and partial theme overrides */

import type { PinStyle } from '../map/overlay.ts';
import type { StationCodeStyle, StationStyle } from '../map/transit.ts';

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

/** Light print theme preset: warm paper ground, ink foreground, muted blue accent. */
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

/** Options for `printMapKit()`. */
export interface PrintMapKitOptions {
  /** Avatar image shown in the travelling pin head. */
  avatar?: PinStyle['image'];
  /** Ground-metre pin size for street-level maps (default 160). */
  pinMetres?: number;
  /** Extra theme overrides merged over `lightPrintTheme`. */
  theme?: ThemeOverrides;
  /** Extra pin style overrides. */
  pin?: Partial<PinStyle>;
}

/** Light print map theme plus reusable pin and station styles from `printMapKit()`. */
export interface PrintMapKit {
  /** Light print theme overrides. */
  theme: ThemeOverrides;
  /** Station badge style for arrival scenes (hidden path, arrival pin). */
  stationStyle: StationStyle;
  /** Ground-sized avatar pin for street-level maps. */
  pinStyle: PinStyle;
  /** Screen-sized pin for world/flight maps (no ground metres, 88px). */
  flightPinStyle: PinStyle;
}

/**
 * Bundle the light print map look: theme overrides, station badge style, a ground-sized
 * avatar pin, and a screen-sized pin for world maps.
 *
 * @param options Avatar image, pin size, and extra theme/pin overrides.
 *
 * @example
 * ```ts
 * const { theme, stationStyle, pinStyle, flightPinStyle } = printMapKit({ avatar });
 * ```
 */
export function printMapKit(options: PrintMapKitOptions = {}): PrintMapKit {
  const pinStyle: PinStyle = {
    ...printPinStyle,
    metres: options.pinMetres ?? 160,
    ...(options.avatar === undefined ? {} : { image: options.avatar }),
    ...options.pin,
  };
  return {
    theme: options.theme ? { ...lightPrintTheme, ...options.theme } : lightPrintTheme,
    stationStyle: printStationStyle,
    pinStyle,
    flightPinStyle: { ...pinStyle, metres: undefined, size: 88 },
  };
}
