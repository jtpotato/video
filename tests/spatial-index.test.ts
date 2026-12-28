import { describe, expect, test } from 'bun:test';

import {
  buildSpatialIndex,
  querySpatialIndex,
  snapSpatialBounds,
} from '../packages/renderer/src/map/spatial-index.ts';

const box = (x: number, y: number) => ({
  minX: x,
  minY: y,
  maxX: x + 1,
  maxY: y + 1,
});

describe('spatial index snapping', () => {
  test('queries intersecting features in ascending order', () => {
    const index = buildSpatialIndex([box(10, 10), box(0, 0), box(5, 5)]);
    expect(querySpatialIndex(index, { minX: 4, minY: 4, maxX: 6, maxY: 6 })).toEqual([2]);
    expect(querySpatialIndex(index, { minX: -1, minY: -1, maxX: 20, maxY: 20 })).toEqual([0, 1, 2]);
  });

  test('snapped bounds contain the query bounds and keep the same hits', () => {
    const boxes = Array.from({ length: 64 }, (_, i) => box(i % 8, Math.floor(i / 8)));
    const index = buildSpatialIndex(boxes);
    const query = { minX: 2.2, minY: 1.4, maxX: 3.7, maxY: 2.6 };
    const snapped = snapSpatialBounds(index, query);
    expect(snapped.minX).toBeLessThanOrEqual(query.minX);
    expect(snapped.minY).toBeLessThanOrEqual(query.minY);
    expect(snapped.maxX).toBeGreaterThanOrEqual(query.maxX);
    expect(snapped.maxY).toBeGreaterThanOrEqual(query.maxY);
    const hits = querySpatialIndex(index, query);
    const snappedHits = querySpatialIndex(index, snapped);
    expect(snappedHits).toEqual(expect.arrayContaining(hits));
  });

  test('returns bounds unchanged when the index has no grid', () => {
    const bounds = { minX: 1, minY: 2, maxX: 3, maxY: 4 };
    expect(snapSpatialBounds(buildSpatialIndex([null, null]), bounds)).toBe(bounds);
  });
});
