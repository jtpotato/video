import { describe, expect, test } from 'bun:test';

import type { GeoJSONFeature, GeoJSONFeatureCollection } from '@video/renderer';

import { simplifyBasemap } from '../videos/south-korea/src/data/simplify.ts';

function collection(
  features: GeoJSONFeature[],
  extra: Record<string, unknown> = {},
): GeoJSONFeatureCollection {
  return { type: 'FeatureCollection', features, ...extra } as GeoJSONFeatureCollection;
}

function building(west: number, south: number, size: number): GeoJSONFeature {
  const east = west + size;
  const north = south + size;
  return {
    type: 'Feature',
    properties: { layer: 'building' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [west, south],
          [east, south],
          [east, north],
          [west, north],
          [west, south],
        ],
      ],
    },
  };
}

function lineFeature(layer: string, coordinates: [number, number][]): GeoJSONFeature {
  return {
    type: 'Feature',
    properties: { layer },
    geometry: { type: 'LineString', coordinates },
  };
}

function coordinatesOf(feature: GeoJSONFeature): unknown[] {
  return (feature.geometry as { coordinates: unknown[] }).coordinates;
}

describe('simplifyBasemap', () => {
  test('drops sub-threshold buildings and simplifies other layers', () => {
    const tiny = building(127, 37.5, 0.00001);
    const large = building(127, 37.5, 0.002);
    const road = lineFeature('road_minor', [
      [127, 37.5],
      [127.000005, 37.5],
      [127.00001, 37.5],
    ]);
    const result = simplifyBasemap(collection([tiny, large, road]));
    expect(result.features).toHaveLength(2);
    expect(result.features[0]).toEqual(large);
    expect(coordinatesOf(result.features[1]!)).toHaveLength(2);
  });

  test('keeps endpoints and preserves collection attribution', () => {
    const track: [number, number][] = [
      [127, 37.5],
      [127.001, 37.5],
      [127.001, 37.501],
    ];
    const attribution = [{ label: 'OSM' }];
    const result = simplifyBasemap(
      collection([lineFeature('road_major', track)], { attribution }),
      {
        tolerance: 0.002,
      },
    );
    const coordinates = coordinatesOf(result.features[0]!);
    expect(coordinates).toHaveLength(2);
    expect(coordinates[0]).toEqual(track[0]!);
    expect(coordinates[1]).toEqual(track[2]!);
    const kept = result as GeoJSONFeatureCollection & { attribution?: unknown };
    expect(kept.attribution).toEqual(attribution);
  });
});
