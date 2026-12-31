/** @layout Design-system parity test against printMapKit and role-aware defaults */

import { describe, expect, test } from 'bun:test';

import {
  createTheme,
  defineDesignSystem,
  designKit,
  printCodeStyle,
  printDesign,
  printMapKit,
} from '@video/renderer';

describe('designKit', () => {
  test('printDesign reproduces printMapKit theme, basemap, station, and pin values', () => {
    const legacy = printMapKit();
    const kit = designKit(printDesign);
    expect(createTheme(kit.theme)).toEqual(createTheme(legacy.theme));
    expect(kit.basemapOptions).toEqual(legacy.basemapOptions);
    expect(kit.stationStyle).toEqual(legacy.stationStyle);
    expect(kit.codeStyle).toEqual(printCodeStyle);
    expect(kit.pinStyle).toEqual(legacy.pinStyle);
    expect(kit.flightPinStyle).toEqual(legacy.flightPinStyle);
  });

  test('defineDesignSystem rejects empty names and missing signature devices', () => {
    expect(() => defineDesignSystem({ ...printDesign, name: '' })).toThrow();
    expect(() => defineDesignSystem({ ...printDesign, signature: [] })).toThrow();
  });

  test('designKit merges project overrides into a full film look', () => {
    const kit = designKit(printDesign);
    expect(kit.look.grain).toBe(0.02);
    expect(kit.look.lens).toEqual({ focal: 90, sensorHeight: 24, stop: 4 });
  });
});
