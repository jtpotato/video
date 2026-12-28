import { describe, expect, test } from 'bun:test';

import {
  asGeoJSON,
  bakeOsmBasemap,
  Frame,
  lonLatToWorld,
  OSM_STYLES,
  registerCanvasPlatform,
  resetCanvasPlatform,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

function makeFrame(camera = { x: 2076, y: 2020, zoom: 1, rotation: 0 }) {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { width: 100, height: 100, time: 0, camera }),
    calls,
    writes,
  };
}

const osmDrawFixture = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'green' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'road_major' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'mystery' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    },
  ],
};

describe('asGeoJSON', () => {
  test('validates imported JSON with clear errors', () => {
    const data = { type: 'FeatureCollection' as const, features: [] };
    expect(asGeoJSON(data)).toEqual(data);
    expect(() => asGeoJSON({ type: 'Nope' })).toThrow(/GeoJSON/);
    expect(() => asGeoJSON({ type: 'FeatureCollection', features: [{}] })).toThrow(
      /FeatureCollection/,
    );
    expect(() => asGeoJSON(null)).toThrow(/GeoJSON/);
  });
});

describe('f.osm', () => {
  test('draws the dark default palette and skips unknown layers', () => {
    const { frame, calls, writes } = makeFrame();
    frame.osm(osmDrawFixture);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#13352d' });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#5c7ea3' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 4.5 });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
    expect(calls.filter((call) => call.name === 'stroke')).toHaveLength(1);
  });

  test('supports the light variant, layer filters, and per-layer overrides', () => {
    const { frame, writes } = makeFrame();
    frame.osm(osmDrawFixture, {
      variant: 'light',
      layers: ['green'],
      styles: { green: { fill: '#ff0000' } },
    });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
    expect(writes).not.toContainEqual({ name: 'fillStyle', value: OSM_STYLES.light.green.fill });
    expect(writes).not.toContainEqual({
      name: 'strokeStyle',
      value: OSM_STYLES.light.road_major.stroke,
    });
  });

  test('rejects non-GeoJSON data with a clear error', () => {
    const { frame } = makeFrame();
    expect(() => frame.osm({ type: 'NotGeoJSON' })).toThrow(/GeoJSON/);
  });
});

const waterAndRoadFixture = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'water' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 0],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'road_major' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
    },
  ],
};

describe('f.osm light palette', () => {
  test('fills water polygons and keeps white roads on a light ground', () => {
    const { frame, writes } = makeFrame();
    frame.osm(waterAndRoadFixture, { variant: 'light' });
    expect(writes).toContainEqual({ name: 'fillStyle', value: OSM_STYLES.light.water.fill });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: OSM_STYLES.light.water.stroke });
    expect(writes).toContainEqual({
      name: 'strokeStyle',
      value: OSM_STYLES.light.road_major.stroke,
    });
  });

  test('fills the ocean layer with the pale blue water fill', () => {
    const ocean = {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          properties: { layer: 'ocean' },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 0],
              ],
            ],
          },
        },
      ],
    };
    const { frame, writes } = makeFrame();
    frame.osm(ocean, { variant: 'light' });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#d8e4ec' });
  });
});

describe('f.osm default LOD', () => {
  test('skips tiny buildings by default and allows disabling it', () => {
    const tiny = {
      type: 'FeatureCollection' as const,
      features: [
        {
          type: 'Feature' as const,
          properties: { layer: 'building' },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [
              [
                [0, 0],
                [0.0001, 0],
                [0.0001, 0.0001],
                [0, 0.0001],
                [0, 0],
              ],
            ],
          },
        },
      ],
    };
    const { frame, calls } = makeFrame();
    frame.osm(tiny, { variant: 'light' });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(0);
    frame.osm(tiny, { variant: 'light', lod: false });
    expect(calls.filter((call) => call.name === 'fill')).toHaveLength(1);
  });
});

describe('f.points and GeoJSON point radius', () => {
  test('draws screen-constant circles with optional labels', () => {
    const { frame, calls, writes } = makeFrame({ x: 2048, y: 2048, zoom: 2, rotation: 0 });
    const screen = frame.points(
      [
        [0, 0],
        [1, 1],
      ],
      { radius: 7, color: '#ff0000', stroke: '#fff', lineWidth: 2, labels: ['A', undefined] },
    );
    expect(screen).toHaveLength(2);
    expect(screen[0]).toEqual(frame.screen([0, 0]));
    const arcs = calls.filter((call) => call.name === 'arc');
    expect(arcs).toHaveLength(2);
    expect(arcs[0]!.args[2]).toBe(7);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#fff' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 2 });
    const labels = calls.filter((call) => call.name === 'fillText');
    expect(labels).toHaveLength(1);
    expect(labels[0]!.args[0]).toBe('A');
  });

  test('GeoJSON Point rendering uses the radius option in screen pixels', () => {
    const { frame, calls } = makeFrame({ x: 2048, y: 2048, zoom: 2, rotation: 0 });
    frame.geo({ type: 'Point', coordinates: [0, 0] }, { radius: 12 });
    expect(calls.find((call) => call.name === 'arc')?.args[2]).toBeCloseTo(6, 6);
    calls.length = 0;
    frame.geo({ type: 'Point', coordinates: [0, 0] });
    expect(calls.find((call) => call.name === 'arc')?.args[2]).toBeCloseTo(3, 6);
  });
});

describe('bakeOsmBasemap', () => {
  test('rasterizes into a world-space rectangle', () => {
    const { ctx, calls } = createMockCtx();
    registerCanvasPlatform({
      createCanvas: () => ({ canvas: {} as CanvasImageSource, ctx }),
    });
    const baked = bakeOsmBasemap([0, 0, 1, 1], osmDrawFixture, { variant: 'light', width: 200 });
    resetCanvasPlatform();
    const topLeft = lonLatToWorld([0, 1]);
    const bottomRight = lonLatToWorld([1, 0]);
    expect(baked?.at[0]).toBeCloseTo(topLeft[0]);
    expect(baked?.at[1]).toBeCloseTo(topLeft[1]);
    expect(baked?.size.width).toBeCloseTo(bottomRight[0] - topLeft[0]);
    expect(baked?.size.height).toBeCloseTo(bottomRight[1] - topLeft[1]);
    expect(calls.some((call) => call.name === 'fill')).toBe(true);
  });

  test('returns undefined without offscreen canvas support', () => {
    resetCanvasPlatform();
    const baked = bakeOsmBasemap([0, 0, 1, 1], osmDrawFixture, { variant: 'light', width: 200 });
    expect(baked).toBeUndefined();
  });
});
