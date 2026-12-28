import { describe, expect, test } from 'bun:test';

import { loadWorldMap } from '@video/data';

describe('loadWorldMap', () => {
  test('returns GeoJSON countries, borders, and land for the renderer', async () => {
    const { countries, borders, land } = await loadWorldMap();
    expect(countries.type).toBe('FeatureCollection');
    expect(countries.features.length).toBeGreaterThan(100);
    expect(borders.type).toBe('MultiLineString');
    expect(land.type).toBe('FeatureCollection');
    expect(land.features.length).toBeGreaterThan(0);
  });
});
