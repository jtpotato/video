import { describe, expect, test } from 'bun:test';

import {
  createTheme,
  defaultTheme,
  lightPrintPalette,
  lightPrintTheme,
  printCodeStyle,
  printPinStyle,
  printStationStyle,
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
