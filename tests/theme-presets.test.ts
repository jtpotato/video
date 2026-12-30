import { describe, expect, test } from 'bun:test';

import { video } from '@video/renderer';
import { captureFrame } from '@video/renderer/testing';

import { mapStylePresets, mixTheme } from '../packages/renderer/src/draw/theme-presets.ts';
import { createTheme, defaultTheme } from '../packages/renderer/src/draw/theme.ts';

const PRESET_NAMES = ['print', 'midnight', 'blueprint', 'terracotta', 'neon'] as const;
const LOOK_KEYS = [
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
  'mapVariant',
  'mapStyles',
] as const;
const OSM_LAYER_NAMES = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
  'rail',
] as const;

describe('mapStylePresets', () => {
  test('every preset defines the complete map look and resolves through createTheme', () => {
    for (const name of PRESET_NAMES) {
      const preset = mapStylePresets[name] as Record<string, unknown>;
      for (const key of LOOK_KEYS) {
        expect(preset[key]).toBeDefined();
      }
      const theme = createTheme(mapStylePresets[name]);
      expect(Object.keys(theme).sort()).toEqual(Object.keys(defaultTheme).sort());
      expect(theme.fontSize).toEqual(defaultTheme.fontSize);
      expect(theme.fontSans).toBe(defaultTheme.fontSans);
    }
  });

  test('each preset styles every OSM layer with a fill or stroke', () => {
    for (const name of PRESET_NAMES) {
      const styles = createTheme(mapStylePresets[name]).mapStyles;
      for (const layer of OSM_LAYER_NAMES) {
        const style = styles[layer];
        expect(style).toBeDefined();
        expect(style?.fill ?? style?.stroke).toBeString();
      }
    }
  });
});

describe('mapStylePresets palettes', () => {
  test('presets keep water distinct from land and accent distinct from background', () => {
    for (const name of PRESET_NAMES) {
      const theme = createTheme(mapStylePresets[name]);
      expect(theme.water).not.toBe(theme.land);
      expect(theme.accent).not.toBe(theme.background);
      expect(theme.foreground).not.toBe(theme.background);
    }
  });

  test('print and terracotta use the light palette, the other looks use dark', () => {
    expect(mapStylePresets.print.mapVariant).toBe('light');
    expect(mapStylePresets.terracotta.mapVariant).toBe('light');
    expect(mapStylePresets.midnight.mapVariant).toBe('dark');
    expect(mapStylePresets.blueprint.mapVariant).toBe('dark');
    expect(mapStylePresets.neon.mapVariant).toBe('dark');
    expect(mapStylePresets.blueprint.mapStyles?.road_major?.stroke).toBe('#ffffff');
    expect(mapStylePresets.terracotta.mapStyles?.road_major?.stroke).toBe('#fff4e0');
  });
});

describe('mixTheme endpoints', () => {
  test('returns resolved endpoint themes at t=0 and t=1 and clamps outside 0..1', () => {
    const print = createTheme(mapStylePresets.print);
    const midnight = createTheme(mapStylePresets.midnight);
    expect(mixTheme(mapStylePresets.print, mapStylePresets.midnight, 0)).toEqual(print);
    expect(mixTheme(mapStylePresets.print, mapStylePresets.midnight, 1)).toEqual(midnight);
    expect(mixTheme(print, midnight, -0.5)).toEqual(print);
    expect(mixTheme(print, midnight, 1.5)).toEqual(midnight);
  });

  test('is idempotent when both inputs match', () => {
    const neon = createTheme(mapStylePresets.neon);
    expect(mixTheme(mapStylePresets.neon, mapStylePresets.neon, 0.3)).toEqual(neon);
    const resolved = createTheme({ background: '#123456', accent: '#abcdef' });
    expect(mixTheme(resolved, resolved, 0.7)).toEqual(resolved);
  });
});

describe('mixTheme colours', () => {
  test('interpolates colour fields in sRGB including rgba alpha', () => {
    const from = createTheme({
      background: '#102030',
      accent: '#000000',
      plateBorder: 'rgba(0, 0, 0, 0)',
    });
    const to = createTheme({
      background: '#304050',
      accent: '#ffffff',
      plateBorder: 'rgba(255, 255, 255, 1)',
    });
    const mid = mixTheme(from, to, 0.5);
    expect(mid.background).toBe('rgb(32, 48, 64)');
    expect(mid.accent).toBe('rgb(128, 128, 128)');
    expect(mid.plateBorder).toBe('rgba(128, 128, 128, 0.5)');
    expect(mixTheme(from, to, 0.25).background).toBe('rgb(24, 40, 56)');
  });
});

describe('mixTheme non-colour fields', () => {
  test('switches non-colour fields at t >= 0.5 and lerps font sizes', () => {
    const from = createTheme({
      mapVariant: 'light',
      fontSans: 'Sans A',
      fontMono: 'Mono A',
      fontSize: { title: 100, heading: 60, body: 40, label: 20 },
    });
    const to = createTheme({
      mapVariant: 'dark',
      fontSans: 'Sans B',
      fontMono: 'Mono B',
      fontSize: { title: 60, heading: 20, body: 10, label: 8 },
    });
    const before = mixTheme(from, to, 0.49);
    expect(before.mapVariant).toBe('light');
    expect(before.fontSans).toBe('Sans A');
    expect(before.fontMono).toBe('Mono A');
    expect(before.fontSize.title).toBeCloseTo(80.4, 5);
    expect(before.fontSize.heading).toBeCloseTo(40.4, 5);
    expect(before.fontSize.body).toBeCloseTo(25.3, 5);
    expect(before.fontSize.label).toBeCloseTo(14.12, 5);
    const at = mixTheme(from, to, 0.5);
    expect(at.mapVariant).toBe('dark');
    expect(at.fontSans).toBe('Sans B');
    expect(at.fontMono).toBe('Mono B');
    expect(at.fontSize).toEqual({ title: 80, heading: 40, body: 25, label: 14 });
  });
});

describe('mixTheme mapStyles', () => {
  test('interpolates mapStyles colours and numbers per OSM layer', () => {
    const from = createTheme({
      mapStyles: {
        road_major: { stroke: '#000000', lineWidth: 4 },
        building: { fill: '#101010' },
      },
    });
    const to = createTheme({
      mapStyles: {
        road_major: { stroke: '#ffffff', lineWidth: 8 },
        building: { fill: '#303030' },
      },
    });
    const mid = mixTheme(from, to, 0.5);
    expect(mid.mapStyles.road_major).toEqual({ stroke: 'rgb(128, 128, 128)', lineWidth: 6 });
    expect(mid.mapStyles.building?.fill).toBe('rgb(32, 32, 32)');
  });

  test('switches OSM layers present on only one side at t >= 0.5', () => {
    const from = createTheme({ mapStyles: { rail: { stroke: '#111111' } } });
    const to = createTheme({ mapStyles: { road_path: { stroke: '#222222' } } });
    const before = mixTheme(from, to, 0.25);
    expect(before.mapStyles.rail).toEqual({ stroke: '#111111' });
    expect(before.mapStyles.road_path).toBeUndefined();
    const after = mixTheme(from, to, 0.5);
    expect(after.mapStyles.rail).toBeUndefined();
    expect(after.mapStyles.road_path).toEqual({ stroke: '#222222' });
  });
});

describe('mapStylePresets in video()', () => {
  test('presets type-check as a video theme and draw with its accent', () => {
    const spec = video({
      width: 320,
      height: 180,
      duration: 1,
      theme: mapStylePresets.midnight,
      render: (f) => {
        f.rect([20, 20, 120, 60], f.theme.accent);
      },
    });
    const capture = captureFrame(spec, 0.5);
    expect(capture.calls.some((call) => call.name === 'fillRect')).toBe(true);
    expect(
      capture.writes.some(
        (write) =>
          write.name === 'fillStyle' &&
          write.value === createTheme(mapStylePresets.midnight).accent,
      ),
    ).toBe(true);
  });
});
