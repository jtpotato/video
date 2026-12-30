import { describe, expect, test } from 'bun:test';

import {
  createTheme,
  defaultTheme,
  lightPrintPalette,
  lightPrintTheme,
  loadPrintPinKit,
  printBasemapStyles,
  printCodeStyle,
  printMapKit,
  printPinKit,
  printPinStyle,
  printStationStyle,
  printTheme,
} from '@video/renderer';

describe('light print theme preset', () => {
  test('exports the warm paper palette and theme overrides', () => {
    expect(lightPrintPalette.paper).toBe('#f4f2ec');
    expect(lightPrintPalette.ink).toBe('#1c2430');
    expect(lightPrintTheme).toEqual({
      background: '#f4f2ec',
      water: '#d8e4ec',
      land: '#f4f2ec',
      border: '#c9c4b8',
      foreground: '#1c2430',
      muted: '#6f7680',
      accent: '#00A4E3',
      grid: '#e2ded4',
      plate: '#ffffff',
      plateBorder: 'rgba(28, 36, 48, 0.14)',
      mapVariant: 'light',
      mapStyles: printBasemapStyles,
    });
    expect(printBasemapStyles).toEqual({
      building: { fill: '#dfdbd1' },
      road_path: { stroke: '#cec8bb' },
    });
  });

  test('merges with default fonts and font sizes', () => {
    const theme = createTheme(lightPrintTheme);
    expect(theme.background).toBe('#f4f2ec');
    expect(theme.fontSans).toBe(defaultTheme.fontSans);
    expect(theme.fontMono).toBe(defaultTheme.fontMono);
    expect(theme.fontSize).toEqual(defaultTheme.fontSize);
  });
});

describe('light print style presets', () => {
  test('station, code, and pin presets use flat print styling without glows', () => {
    expect(printCodeStyle).toEqual({
      fill: '#ffffff',
      stroke: '#c9c4b8',
      lineWidth: 1.5,
      color: '#1c2430',
      fontWeight: 600,
    });
    expect(printStationStyle).toEqual({
      radius: 14,
      color: '#00A4E3',
      fill: '#ffffff',
      dotColor: '#1c2430',
      ringWidth: 4,
      codeStyle: printCodeStyle,
    });
    expect(printPinStyle).toEqual({
      color: '#d98a2b',
      ring: '#ffffff',
      ringWidth: 5,
      glow: false,
      shadow: { color: 'rgba(28, 36, 48, 0.22)', blur: 16, offsetY: 5 },
    });
  });
});

describe('theme basemap fields', () => {
  test('defaultTheme uses the dark palette with no map style overrides', () => {
    expect(defaultTheme.mapVariant).toBe('dark');
    expect(defaultTheme.mapStyles).toEqual({});
  });

  test('printTheme returns light print overrides with merged basemap styles', () => {
    const theme = printTheme();
    expect(theme.mapVariant).toBe('light');
    expect(theme.mapStyles).toEqual(printBasemapStyles);
    const custom = printTheme({
      background: '#000000',
      mapStyles: { building: { fill: '#111111' } },
    });
    expect(custom.background).toBe('#000000');
    expect(custom.mapStyles).toEqual({
      building: { fill: '#111111' },
      road_path: { stroke: '#cec8bb' },
    });
  });
});

describe('printPinKit', () => {
  test('returns pin styles only and omits the avatar unless provided', () => {
    const kit = printPinKit({ pinMetres: 100 });
    expect(Object.keys(kit).sort()).toEqual(['flightPinStyle', 'pinStyle']);
    expect(kit.pinStyle.metres).toBe(100);
    expect(kit.pinStyle.image).toBeUndefined();
    expect(kit.flightPinStyle.size).toBe(88);
    const image = {} as CanvasImageSource;
    const withAvatar = printPinKit({ avatar: image });
    expect(withAvatar.pinStyle.image).toBe(image);
    expect(withAvatar.flightPinStyle.image).toBe(image);
  });
});

describe('loadPrintPinKit', () => {
  test('warns with the default label and falls back when the avatar is missing', async () => {
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    let kit;
    try {
      kit = await loadPrintPinKit('missing.png', import.meta.url);
    } finally {
      console.warn = original;
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Avatar image not loaded');
    expect(kit.pinStyle.image).toBeUndefined();
    expect(kit.flightPinStyle.image).toBeUndefined();
    expect(kit.pinStyle.metres).toBe(160);
  });

  test('forwards pin overrides and reports errors through onError', async () => {
    const errors: unknown[] = [];
    const kit = await loadPrintPinKit('missing.png', import.meta.url, {
      label: 'Custom avatar',
      pinMetres: 100,
      pin: { size: 64 },
      onError: (error) => errors.push(error),
    });
    expect(errors).toHaveLength(1);
    expect(kit.pinStyle.metres).toBe(100);
    expect(kit.pinStyle.size).toBe(64);
    expect(kit.pinStyle.image).toBeUndefined();
  });
});

describe('printMapKit basemap options', () => {
  test('exposes basemapOptions matching the theme and accepts basemap overrides', () => {
    const kit = printMapKit();
    expect(kit.basemapOptions).toEqual({
      variant: 'light',
      styles: printBasemapStyles,
    });
    expect(kit.pinStyle.image).toBeUndefined();
    expect(kit.stationStyle).toEqual(printStationStyle);
    const custom = printMapKit({
      basemap: { building: { fill: '#222222' } },
      theme: { mapVariant: 'dark' },
    });
    expect(custom.basemapOptions).toEqual({
      variant: 'dark',
      styles: { building: { fill: '#222222' }, road_path: { stroke: '#cec8bb' } },
    });
    expect(custom.theme.mapVariant).toBe('dark');
  });

  test('passes the avatar only when supplied', () => {
    const image = {} as CanvasImageSource;
    const kit = printMapKit({ avatar: image });
    expect(kit.pinStyle.image).toBe(image);
    expect(kit.flightPinStyle.image).toBe(image);
  });
});
