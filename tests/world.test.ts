import { describe, expect, test } from 'bun:test';

import { attributionOf, loadWorldMap, NATURAL_EARTH_ATTRIBUTION } from '@video/data';

describe('loadWorldMap', () => {
  test('returns GeoJSON countries, borders, and land for the renderer', async () => {
    const { countries, borders, land, attribution } = await loadWorldMap();
    expect(countries.type).toBe('FeatureCollection');
    expect(countries.features.length).toBeGreaterThan(100);
    expect(borders.type).toBe('MultiLineString');
    expect(land.type).toBe('FeatureCollection');
    expect(land.features.length).toBeGreaterThan(0);
    expect(attribution).toEqual([NATURAL_EARTH_ATTRIBUTION]);
  });

  test('credits Natural Earth', async () => {
    const map = await loadWorldMap();
    expect(map.attribution).toEqual([NATURAL_EARTH_ATTRIBUTION]);
    expect(map.attribution[0]!.licence).toBe('Public domain');
  });
});

test('tags countries, borders, and land non-enumerably while keeping map attribution enumerable', async () => {
  const map = await loadWorldMap();
  for (const piece of [map.countries, map.borders, map.land]) {
    expect(attributionOf(piece)).toEqual([NATURAL_EARTH_ATTRIBUTION]);
    expect(Object.getOwnPropertyDescriptor(piece, 'attribution')?.enumerable).toBe(false);
    expect(Object.keys(piece)).not.toContain('attribution');
  }
  expect(Object.getOwnPropertyDescriptor(map, 'attribution')?.enumerable).toBe(true);
});
