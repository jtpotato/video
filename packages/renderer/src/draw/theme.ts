/** @layout Default theme, light print preset, and partial theme overrides */

import { loadProjectImage } from '../core/image.ts';
import type { DesignCode, DesignStation } from '../design/types.ts';
import type { OsmLayer, OsmVariant } from '../map/osm.ts';
import type { PinStyle } from '../map/overlay.ts';
import type { StationStyle } from '../map/transit.ts';
import { darkMapPalette } from './contrast.ts';
import type { ShapeStyle } from './shapes.ts';

export interface Theme {
  background: string;
  foreground: string;
  muted: string;
  accent: string;
  water: string;
  land: string;
  border: string;
  grid: string;
  plate: string;
  plateBorder: string;
  fontSans: string;
  fontMono: string;
  fontSize: {
    title: number;
    heading: number;
    body: number;
    label: number;
  };
  mapVariant: OsmVariant;
  mapStyles: Partial<Record<OsmLayer, ShapeStyle>>;
}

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

export type ThemeOverrides = Partial<Omit<Theme, 'fontSize'>> & {
  fontSize?: Partial<Theme['fontSize']>;
};

function floorDarkMap(theme: Theme): Theme {
  if (theme.mapVariant !== 'dark') {
    return theme;
  }
  const palette = darkMapPalette({
    background: theme.background,
    land: theme.land,
    coast: theme.border,
  });
  return { ...theme, land: palette.land, border: palette.coast };
}

export function createTheme(overrides: ThemeOverrides = {}): Theme {
  return floorDarkMap({
    ...defaultTheme,
    ...overrides,
    fontSize: { ...defaultTheme.fontSize, ...overrides.fontSize },
  });
}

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

export const printBasemapStyles: Partial<Record<OsmLayer, ShapeStyle>> = {
  building: { fill: '#dfdbd1' },
  road_path: { stroke: '#cec8bb' },
};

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

export const printCodeStyle: DesignCode = {
  fill: '#ffffff',
  stroke: lightPrintPalette.border,
  lineWidth: 1.5,
  color: lightPrintPalette.ink,
  fontSize: 20,
  fontWeight: 600,
  fontFamily: '"Noto Sans Mono", monospace',
  paddingX: 13,
  minWidth: 56,
  heightRatio: 1.7,
  radius: 9,
};

export const printStationStyle: DesignStation = {
  radius: 14,
  color: lightPrintPalette.accent,
  fill: '#ffffff',
  dotColor: lightPrintPalette.ink,
  ringWidth: 4,
  codeStyle: printCodeStyle,
};

export const printPinStyle: PinStyle = {
  color: lightPrintPalette.amber,
  ring: '#ffffff',
  ringWidth: 5,
  glow: false,
  shadow: { color: 'rgba(28, 36, 48, 0.22)', blur: 16, offsetY: 5 },
};

export interface PrintBasemapOptions {
  variant: OsmVariant;
  styles: Partial<Record<OsmLayer, ShapeStyle>>;
}

export interface PrintMapKitOptions {
  avatar?: PinStyle['image'];
  pinMetres?: number;
  theme?: ThemeOverrides;
  pin?: Partial<PinStyle>;
  basemap?: Partial<Record<OsmLayer, ShapeStyle>>;
}

export interface PrintMapKit {
  theme: ThemeOverrides;
  stationStyle: StationStyle;
  pinStyle: PinStyle;
  flightPinStyle: PinStyle;
  basemapOptions: PrintBasemapOptions;
}

export type PrintPinStyles = Pick<PrintMapKit, 'pinStyle' | 'flightPinStyle'>;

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

export function printPinKit(
  options: Pick<PrintMapKitOptions, 'avatar' | 'pinMetres' | 'pin'> = {},
): PrintPinStyles {
  return printPinStyles(options);
}

export interface LoadPrintPinKitOptions extends Pick<PrintMapKitOptions, 'pinMetres' | 'pin'> {
  label?: string;
  onError?: (error: unknown) => void;
}

export async function loadPrintPinKit(
  asset: string,
  metaUrl: string | URL,
  options: LoadPrintPinKitOptions = {},
): Promise<PrintPinStyles> {
  const { label = 'Avatar image', onError, pinMetres, pin } = options;
  const avatar = await loadProjectImage(asset, metaUrl, { label, onError });
  return printPinKit({ avatar, pinMetres, pin });
}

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
