/** @layout GeoJSON plan cache: stable featureStyle reuse, cacheKey invalidation, and OSM restyles */

import { describe, expect, test } from 'bun:test';

import {
  drawGeoJSON,
  drawOsm,
  type Frame,
  Frame as RenderFrame,
  type GeoJSONFeatureCollection,
  lonLatToWorld,
} from '@video/renderer';
import { createMockContext } from '@video/renderer/testing';

const DATA: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'water' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
            [-1, -1],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'water' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [2, -1],
            [4, -1],
            [4, 1],
            [2, 1],
            [2, -1],
          ],
        ],
      },
    },
  ],
};

function makeFrame(): { frame: Frame; mock: ReturnType<typeof createMockContext> } {
  const mock = createMockContext();
  const [x, y] = lonLatToWorld([0, 0]);
  const frame = new RenderFrame(mock.ctx, {
    width: 400,
    height: 300,
    time: 0,
    camera: { x, y, zoom: 100, rotation: 0 },
  });
  return { frame, mock };
}

describe('drawGeoJSON plan cache', () => {
  test('reuses the compiled plan for a stable featureStyle', () => {
    let calls = 0;
    const featureStyle = () => {
      calls++;
      return { fill: '#e2434b' };
    };
    const { frame } = makeFrame();
    drawGeoJSON(frame, DATA, { featureStyle });
    drawGeoJSON(frame, DATA, { featureStyle });
    expect(calls).toBe(DATA.features.length);
  });

  test('re-resolves a stable featureStyle when cacheKey changes', () => {
    let calls = 0;
    let fill = '#e2434b';
    const featureStyle = () => {
      calls++;
      return { fill };
    };
    const { frame, mock } = makeFrame();
    drawGeoJSON(frame, DATA, { featureStyle, cacheKey: 'a' });
    drawGeoJSON(frame, DATA, { featureStyle, cacheKey: 'a' });
    expect(calls).toBe(DATA.features.length);
    fill = '#3d8bff';
    drawGeoJSON(frame, DATA, { featureStyle, cacheKey: 'b' });
    expect(calls).toBe(DATA.features.length * 2);
    expect(mock.writes).toContainEqual({ name: 'fillStyle', value: '#3d8bff' });
  });
});

describe('drawOsm style cache', () => {
  test('re-resolves styles when options change', () => {
    const { frame, mock } = makeFrame();
    drawOsm(frame, DATA, {
      variant: 'dark',
      layers: ['water'],
      styles: { water: { fill: '#111111' } },
    });
    drawOsm(frame, DATA, {
      variant: 'dark',
      layers: ['water'],
      styles: { water: { fill: '#222222' } },
    });
    expect(mock.writes).toContainEqual({ name: 'fillStyle', value: '#111111' });
    expect(mock.writes).toContainEqual({ name: 'fillStyle', value: '#222222' });
  });
});
