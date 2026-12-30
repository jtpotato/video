import { describe, expect, test } from 'bun:test';

import {
  type BBox,
  bboxViewportCoverage,
  cameraForBounds,
  cameraForSpan,
  type GeoBounds,
  type GeoJSONGeometry,
  geometryBounds,
  lonLatBounds,
  lonLatToBounds,
  lonLatToWorld,
  toBBoxTuple,
  validateGeoBounds,
  WORLD_SIZE,
  worldToLonLat,
} from '@video/renderer';

const cities: [number, number][] = [
  [0, 0],
  [-0.1276, 51.5072],
  [2.3522, 48.8566],
  [12.4964, 41.9028],
  [-122.4194, 37.7749],
  [139.6917, 35.6895],
];

describe('Web Mercator projection', () => {
  test('round-trips lon/lat within a small tolerance', () => {
    for (const [lon, lat] of cities) {
      const [lon2, lat2] = worldToLonLat(lonLatToWorld([lon, lat]));
      expect(lon2).toBeCloseTo(lon, 6);
      expect(lat2).toBeCloseTo(lat, 6);
    }
  });

  test('maps (0, 0) to center of world', () => {
    expect(lonLatToWorld([0, 0])).toEqual([WORLD_SIZE / 2, WORLD_SIZE / 2]);
    expect(lonLatToWorld([-180, 0])[0]).toBe(0);
    expect(lonLatToWorld([180, 0])[0]).toBe(WORLD_SIZE);
  });

  test('clamps latitude beyond Mercator limits', () => {
    const [x1, y1] = lonLatToWorld([10, 90]);
    const [x2, y2] = lonLatToWorld([10, 85.05112878]);
    expect(x1).toBe(x2);
    expect(y1).toBeCloseTo(y2, 8);
  });
});

describe('bounds helpers', () => {
  test('lonLatToBounds and cameraForBounds center the geographic box', () => {
    const bounds = { west: -10, south: 35, east: 30, north: 60 };
    const box = lonLatToBounds(bounds);
    expect(box.minX).toBeLessThan(box.maxX);
    expect(box.minY).toBeLessThan(box.maxY);
    const camera = cameraForBounds(bounds, { width: 1920, height: 1080 }, 0.1);
    expect(camera.x).toBeCloseTo((box.minX + box.maxX) / 2, 8);
    expect(camera.y).toBeCloseTo((box.minY + box.maxY) / 2, 8);
  });

  test('geometryBounds handles nested geometry and empty collections', () => {
    expect(geometryBounds({ type: 'GeometryCollection', geometries: [] })).toBeNull();

    const geometry: GeoJSONGeometry = {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', coordinates: [0, 0] },
        {
          type: 'LineString',
          coordinates: [
            [-10, 10],
            [20, -20],
          ],
        },
      ],
    };
    const bounds = geometryBounds(geometry);
    expect(bounds).not.toBeNull();
    expect(bounds!.minX).toBeCloseTo(lonLatToWorld([-10, 10])[0], 8);
    expect(bounds!.maxX).toBeCloseTo(lonLatToWorld([20, -20])[0], 8);
  });
});

describe('bboxViewportCoverage', () => {
  const viewport = { width: 100, height: 100 };
  const bbox: BBox = [4, 4, 6, 6];

  test('reports full coverage while the bbox contains the viewport', () => {
    const camera = cameraForSpan([5, 5], 2, viewport);
    expect(bboxViewportCoverage(bbox, camera, viewport)).toBeCloseTo(1, 8);
    const inside = cameraForSpan([5, 5], 1, viewport);
    expect(bboxViewportCoverage(bbox, inside, viewport)).toBe(1);
  });

  test('reports partial and zero coverage as the camera pans away', () => {
    const half = cameraForSpan([6, 5], 2, viewport);
    const partial = bboxViewportCoverage(bbox, half, viewport);
    expect(partial).toBeCloseTo(0.5, 2);
    const gone = cameraForSpan([8, 5], 2, viewport);
    expect(bboxViewportCoverage(bbox, gone, viewport)).toBe(0);
    const far = cameraForSpan([50, 50], 2, viewport);
    expect(bboxViewportCoverage(bbox, far, viewport)).toBe(0);
  });
});

describe('lonLatBounds', () => {
  test('covers all locations tightly and passes camera padding through', () => {
    expect(
      lonLatBounds([
        [1, 2],
        [3, -1],
        [2, 0],
      ]),
    ).toEqual({ west: 1, south: -1, east: 3, north: 2 });
    expect(lonLatBounds([[1, 2]], 0.1)).toEqual({
      west: 1,
      south: 2,
      east: 1,
      north: 2,
      padding: 0.1,
    });
  });

  test('rejects an empty list', () => {
    expect(() => lonLatBounds([])).toThrow('at least one location');
  });
});

describe('canonical bounds', () => {
  test('toBBoxTuple normalizes objects and tuples and ignores padding', () => {
    expect(toBBoxTuple({ west: 1, south: 2, east: 3, north: 4, padding: 0.2 })).toEqual([
      1, 2, 3, 4,
    ]);
    expect(toBBoxTuple([1, 2, 3, 4, 0.2])).toEqual([1, 2, 3, 4]);
    const box: BBox = [1, 2, 3, 4] as const;
    const bounds: GeoBounds = box;
    expect(validateGeoBounds(bounds)).toEqual({ west: 1, south: 2, east: 3, north: 4 });
  });

  test('validateGeoBounds rejects non-finite and inverted bounds', () => {
    expect(validateGeoBounds({ west: 1, south: 2, east: 3, north: 4, padding: 0.1 })).toEqual({
      west: 1,
      south: 2,
      east: 3,
      north: 4,
    });
    expect(() => validateGeoBounds([1, 2, 3, Number.NaN], 'osm')).toThrow(
      'Invalid geographic bounds for osm',
    );
    expect(() => validateGeoBounds({ west: 3, south: 2, east: 3, north: 4 })).toThrow(
      'west (3) must be less than east (3)',
    );
    expect(() => validateGeoBounds({ west: 1, south: 5, east: 3, north: 4 })).toThrow(
      'south (5) must be less than north (4)',
    );
  });
});
