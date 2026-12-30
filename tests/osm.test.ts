import { afterEach, describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import { attachAttribution } from '@video/data';
import {
  asGeoJSON,
  bakeOsmBasemap,
  cameraForSpan,
  clearLayerCache,
  createBakedBasemap,
  Frame,
  type GeoJSONFeatureCollection,
  lightPrintTheme,
  lonLatToBounds,
  lonLatToWorld,
  OSM_STYLES,
  printBasemapStyles,
  printMapKit,
  registerCanvasPlatform,
  resetCanvasPlatform,
  WORLD_SIZE,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';
import { createMockCtx } from './helpers/mock-ctx.ts';

afterEach(() => {
  resetCanvasPlatform();
  clearLayerCache();
});

function makeFrame(camera = { x: 2076, y: 2020, zoom: 1, rotation: 0 }) {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { width: 100, height: 100, time: 0, camera }),
    calls,
    writes,
  };
}

const osmDrawFixture: GeoJSONFeatureCollection = {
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
    const data: GeoJSONFeatureCollection = { type: 'FeatureCollection', features: [] };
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
    expect(() => frame.osm({ type: 'NotGeoJSON' } as unknown as GeoJSONFeatureCollection)).toThrow(
      /GeoJSON/,
    );
  });
});

const waterAndRoadFixture: GeoJSONFeatureCollection = {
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
    const ocean: GeoJSONFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { layer: 'ocean' },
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
      ],
    };
    const { frame, writes } = makeFrame();
    frame.osm(ocean, { variant: 'light' });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#d8e4ec' });
  });
});

describe('f.osm default LOD', () => {
  test('skips tiny buildings by default and allows disabling it', () => {
    const tiny: GeoJSONFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { layer: 'building' },
          geometry: {
            type: 'Polygon',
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

const BAKE_VIEWPORT = { width: 1920, height: 1080 };

const ROAD_FIXTURE: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'road_major' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 0],
        ],
      },
    },
  ],
};

const TINY_BUILDING_FIXTURE: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'building' },
      geometry: {
        type: 'Polygon',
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

const COMPARISON_FIXTURE: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'green' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0.1, 0.05],
            [0.6, 0.05],
            [0.6, 0.35],
            [0.1, 0.35],
            [0.1, 0.05],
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
          [0.05, 0.25],
          [0.95, 0.25],
        ],
      },
    },
  ],
};

function zoomForSpan(span: number, viewport = BAKE_VIEWPORT): number {
  return viewport.width / ((span / 360) * WORLD_SIZE);
}

function registerMockSurface() {
  const surface = createMockCtx();
  const sizes: { width: number; height: number }[] = [];
  registerCanvasPlatform({
    createCanvas: (width, height) => {
      sizes.push({ width, height });
      return { canvas: {} as CanvasImageSource, ctx: surface.ctx };
    },
  });
  return { ...surface, sizes };
}

function lineWidths(writes: { name: string; value: unknown }[]): number[] {
  return writes.filter((write) => write.name === 'lineWidth').map((write) => write.value as number);
}

function hasLineWidth(writes: { name: string; value: unknown }[], expected: number): boolean {
  return lineWidths(writes).some((width) => Math.abs(width - expected) < 1e-9);
}

function renderLive(
  fixture: GeoJSONFeatureCollection,
  camera: { x: number; y: number; zoom: number; rotation: number },
  viewport: { width: number; height: number },
): Uint8ClampedArray {
  const canvas = createCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const frame = new Frame(ctx, { ...viewport, time: 0, camera });
  frame.clear('#000000');
  frame.osm(fixture, { variant: 'light' });
  return ctx.getImageData(0, 0, viewport.width, viewport.height).data;
}

function renderBaked(
  baked: NonNullable<ReturnType<typeof bakeOsmBasemap>>,
  camera: { x: number; y: number; zoom: number; rotation: number },
  viewport: { width: number; height: number },
): Uint8ClampedArray {
  const canvas = createCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const frame = new Frame(ctx, { ...viewport, time: 0, camera });
  frame.clear('#000000');
  frame.worldImage(baked.image, baked.at, baked.size);
  return ctx.getImageData(0, 0, viewport.width, viewport.height).data;
}

function pixelStats(live: Uint8ClampedArray, rendered: Uint8ClampedArray) {
  let sum = 0;
  let lit = 0;
  for (let i = 0; i < live.length; i += 4) {
    sum +=
      Math.abs(live[i]! - rendered[i]!) +
      Math.abs(live[i + 1]! - rendered[i + 1]!) +
      Math.abs(live[i + 2]! - rendered[i + 2]!);
    if (rendered[i]! + rendered[i + 1]! + rendered[i + 2]! > 30) {
      lit++;
    }
  }
  return { mean: sum / (live.length / 4) / 3, lit };
}

describe('bakeOsmBasemap legacy options', () => {
  test('rasterizes into a world-space rectangle with width/targetZoom', () => {
    const { ctx, calls, writes } = createMockCtx();
    registerCanvasPlatform({
      createCanvas: () => ({ canvas: {} as CanvasImageSource, ctx }),
    });
    const baked = bakeOsmBasemap([0, 0, 1, 1], osmDrawFixture, {
      variant: 'light',
      width: 200,
      targetZoom: 100,
    });
    const topLeft = lonLatToWorld([0, 1]);
    const bottomRight = lonLatToWorld([1, 0]);
    const worldWidth = bottomRight[0] - topLeft[0];
    expect(baked?.at[0]).toBeCloseTo(topLeft[0]);
    expect(baked?.at[1]).toBeCloseTo(topLeft[1]);
    expect(baked?.size.width).toBeCloseTo(worldWidth);
    expect(baked?.size.height).toBeCloseTo(bottomRight[1] - topLeft[1]);
    expect(baked?.pixelSize.width).toBe(200);
    expect(baked?.targetZoom).toBe(100);
    expect(baked?.oversample).toBeCloseTo(200 / worldWidth / 100, 8);
    expect(calls.some((call) => call.name === 'fill')).toBe(true);
    expect(hasLineWidth(writes, 5 / 100)).toBe(true);
  });

  test('returns undefined without offscreen canvas support', () => {
    resetCanvasPlatform();
    const baked = bakeOsmBasemap([0, 0, 1, 1], osmDrawFixture, { variant: 'light', width: 200 });
    expect(baked).toBeUndefined();
  });
});

describe('bakeOsmBasemap span sizing', () => {
  test('derives width, targetZoom, and oversample from viewport and span', () => {
    const mock = registerMockSurface();
    const span = 0.32;
    const baked = bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, {
      variant: 'light',
      span,
      viewport: BAKE_VIEWPORT,
    });
    expect(baked).toBeDefined();
    const bounds = lonLatToBounds([0, 0, 1, 1]);
    const worldWidth = bounds.maxX - bounds.minX;
    const worldHeight = bounds.maxY - bounds.minY;
    const expectedZoom = zoomForSpan(span);
    const expectedWidth = Math.ceil(worldWidth * expectedZoom * 2);
    const expectedHeight = Math.max(1, Math.round((expectedWidth * worldHeight) / worldWidth));
    expect(mock.sizes).toEqual([{ width: expectedWidth, height: expectedHeight }]);
    expect(baked!.targetZoom).toBeCloseTo(expectedZoom, 8);
    expect(baked!.pixelSize).toEqual({ width: expectedWidth, height: expectedHeight });
    expect(baked!.oversample).toBeCloseTo(expectedWidth / worldWidth / expectedZoom, 8);
    expect(baked!.oversample).toBeGreaterThanOrEqual(2);
    expect(baked!.oversample).toBeLessThan(2.01);
    expect(hasLineWidth(mock.writes, 5 / expectedZoom)).toBe(true);
  });
});

describe('bakeOsmBasemap region targetZoom', () => {
  test('region spans derive their own targetZoom instead of a close span', () => {
    const mock = registerMockSurface();
    const regionZoom = zoomForSpan(0.55);
    const baked = bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, {
      variant: 'light',
      span: 0.55,
      viewport: BAKE_VIEWPORT,
    });
    expect(baked?.targetZoom).toBeCloseTo(regionZoom, 8);
    expect(baked?.targetZoom).not.toBeCloseTo(zoomForSpan(0.32), 2);
    expect(hasLineWidth(mock.writes, 5 / regionZoom)).toBe(true);
  });
});

describe('bakeOsmBasemap oversample', () => {
  test('oversample multiplies raster density without changing strokes', () => {
    const single = registerMockSurface();
    const base = bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, {
      variant: 'light',
      span: 0.32,
      viewport: BAKE_VIEWPORT,
      oversample: 1,
    });
    const doubled = registerMockSurface();
    const high = bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, {
      variant: 'light',
      span: 0.32,
      viewport: BAKE_VIEWPORT,
      oversample: 2,
    });
    expect(base).toBeDefined();
    expect(high).toBeDefined();
    expect(high!.pixelSize.width).toBeGreaterThanOrEqual(base!.pixelSize.width * 2 - 1);
    expect(high!.targetZoom).toBeCloseTo(base!.targetZoom, 8);
    expect(high!.size).toEqual(base!.size);
    expect(high!.oversample / base!.oversample).toBeCloseTo(2, 2);
    expect(lineWidths(doubled.writes)[0]).toBeCloseTo(lineWidths(single.writes)[0]!, 8);
  });
});

describe('bakeOsmBasemap LOD', () => {
  test('scales LOD thresholds for display zoom, not oversampled bake zoom', () => {
    const mock = registerMockSurface();
    const skipSpan = (BAKE_VIEWPORT.width * 360) / (WORLD_SIZE * 1000);
    const skipped = bakeOsmBasemap([0, 0, 1, 1], TINY_BUILDING_FIXTURE, {
      variant: 'light',
      span: skipSpan,
      viewport: BAKE_VIEWPORT,
    });
    expect(skipped?.targetZoom).toBeCloseTo(1000, 6);
    expect(mock.calls.filter((call) => call.name === 'fill')).toHaveLength(0);
    mock.calls.length = 0;
    const keepSpan = (BAKE_VIEWPORT.width * 360) / (WORLD_SIZE * 1200);
    const kept = bakeOsmBasemap([0, 0, 1, 1], TINY_BUILDING_FIXTURE, {
      variant: 'light',
      span: keepSpan,
      viewport: BAKE_VIEWPORT,
    });
    expect(kept?.targetZoom).toBeCloseTo(1200, 6);
    expect(mock.calls.filter((call) => call.name === 'fill').length).toBeGreaterThan(0);
  });
});

describe('bakeOsmBasemap bounds and spans', () => {
  test('accepts object bounds and a [lonSpan, latSpan] tuple span', () => {
    registerMockSurface();
    const center: [number, number] = [127, 37.5];
    const bbox = {
      west: center[0] - 0.1,
      south: center[1] - 0.1,
      east: center[0] + 0.1,
      north: center[1] + 0.1,
    };
    const baked = bakeOsmBasemap(bbox, ROAD_FIXTURE, {
      variant: 'light',
      span: [0.4, 0.2],
      viewport: BAKE_VIEWPORT,
    });
    const expected = cameraForSpan(center, [0.4, 0.2], BAKE_VIEWPORT).zoom;
    expect(baked?.targetZoom).toBeCloseTo(expected, 2);
    const tuple = bakeOsmBasemap([bbox.west, bbox.south, bbox.east, bbox.north], ROAD_FIXTURE, {
      variant: 'light',
      span: [0.4, 0.2],
      viewport: BAKE_VIEWPORT,
    });
    expect(tuple?.targetZoom).toBeCloseTo(baked?.targetZoom ?? 0, 8);
    expect(tuple?.pixelSize).toEqual(baked?.pixelSize);
  });
});

describe('bakeOsmBasemap default fit', () => {
  test('fits the bbox across the viewport when span and width are omitted', () => {
    registerMockSurface();
    const baked = bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, { variant: 'light' });
    const bounds = lonLatToBounds([0, 0, 1, 1]);
    const worldWidth = bounds.maxX - bounds.minX;
    expect(baked?.targetZoom).toBeCloseTo(1920 / worldWidth, 8);
    expect(baked?.pixelSize.width).toBe(Math.ceil(worldWidth * (baked?.targetZoom ?? 0) * 2));
    expect(Math.abs((baked?.pixelSize.width ?? 0) - 3840)).toBeLessThanOrEqual(1);
  });
});

describe('bakeOsmBasemap validation', () => {
  test('validates bake options with clear errors', () => {
    registerMockSurface();
    expect(() => bakeOsmBasemap([1, 0, 0, 1], ROAD_FIXTURE, { variant: 'light' })).toThrow(
      /non-empty bbox/,
    );
    expect(() => bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, { span: 0 })).toThrow(/span/);
    expect(() => bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, { oversample: -1 })).toThrow(
      /oversample/,
    );
    expect(() => bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, { targetZoom: 0 })).toThrow(
      /targetZoom/,
    );
    expect(() =>
      bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, { viewport: { width: 0, height: 100 } }),
    ).toThrow(/viewport/);
    expect(() => bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, { edgeFade: 0.6 })).toThrow(/edgeFade/);
    expect(() => bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, { edgeFade: -0.1 })).toThrow(
      /edgeFade/,
    );
  });
});

describe('bakeOsmBasemap edge fade and background', () => {
  test('fills the background and feathers raster edges to transparent', () => {
    registerHostPlatform();
    const baked = bakeOsmBasemap([0, 0, 1, 1], ROAD_FIXTURE, {
      variant: 'light',
      width: 200,
      background: '#ff0000',
      edgeFade: 0.1,
    });
    expect(baked).toBeDefined();
    const { width, height } = baked!.pixelSize;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.drawImage(baked!.image, 0, 0);
    const midY = Math.floor(height / 2);
    const edge = ctx.getImageData(0, midY, 1, 1).data;
    const feather = ctx.getImageData(Math.round(width * 0.05), midY, 1, 1).data;
    const center = ctx.getImageData(Math.floor(width / 2), midY, 1, 1).data;
    expect(edge[3]).toBeLessThan(20);
    expect(feather[3]).toBeGreaterThan(60);
    expect(feather[3]).toBeLessThan(200);
    expect(center[3]).toBe(255);
    expect(center[0]).toBeGreaterThan(200);
    expect(center[1]).toBeLessThan(20);
  });
});

describe('bakeOsmBasemap real canvas', () => {
  test('baked raster matches live drawing at targetZoom', () => {
    registerHostPlatform();
    const viewport = { width: 400, height: 240 };
    const bbox = { west: 0, south: 0, east: 1, north: 0.5 };
    const baked = bakeOsmBasemap(bbox, COMPARISON_FIXTURE, {
      variant: 'light',
      span: 1,
      viewport,
      oversample: 2,
    });
    expect(baked).toBeDefined();
    const bounds = lonLatToBounds(bbox);
    const camera = {
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
      zoom: baked!.targetZoom,
      rotation: 0,
    };
    const live = renderLive(COMPARISON_FIXTURE, camera, viewport);
    const rendered = renderBaked(baked!, camera, viewport);
    const stats = pixelStats(live, rendered);
    expect(stats.lit).toBeGreaterThan(1000);
    expect(stats.mean).toBeLessThan(3);
  });
});

describe('createBakedBasemap lazy draw', () => {
  test('bakes lazily once and draws in world space', () => {
    let bakes = 0;
    const surface = createMockCtx();
    registerCanvasPlatform({
      createCanvas: () => {
        bakes++;
        return { canvas: {} as CanvasImageSource, ctx: surface.ctx };
      },
    });
    const handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
      variant: 'light',
      width: 200,
    });
    expect(handle.baked).toBe(false);
    expect(bakes).toBe(0);
    const first = handle.get();
    expect(first).toBeDefined();
    expect(handle.baked).toBe(true);
    expect(bakes).toBe(1);
    expect(handle.get()).toBe(first);
    expect(bakes).toBe(1);
    const { ctx, calls } = createMockCtx();
    const camera = { x: 2048, y: 2048, zoom: 2, rotation: 0 };
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera });
    expect(handle.draw(frame)).toBe(true);
    expect(bakes).toBe(1);
    expect(calls.find((call) => call.name === 'drawImage')?.args).toEqual([
      first!.image,
      first!.at[0],
      first!.at[1],
      first!.size.width,
      first!.size.height,
    ]);
    expect(calls.some((call) => call.name === 'scale')).toBe(true);
  });
});

describe('createBakedBasemap missing platform', () => {
  test('warns once and draw returns false', () => {
    resetCanvasPlatform();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
        variant: 'light',
        width: 200,
        fallback: false,
      });
      expect(handle.get()).toBeUndefined();
      const { ctx } = createMockCtx();
      const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
      expect(handle.draw(frame)).toBe(false);
      expect(handle.baked).toBe(false);
    } finally {
      console.warn = original;
    }
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('offscreen canvas');
  });
});

describe('createBakedBasemap missing platform modes', () => {
  test('supports throw and silent modes', () => {
    resetCanvasPlatform();
    const throwing = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
      variant: 'light',
      width: 200,
      missingPlatform: 'throw',
    });
    expect(() => throwing.get()).toThrow(/offscreen canvas/);
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const silent = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
        variant: 'light',
        width: 200,
        missingPlatform: 'silent',
      });
      expect(silent.get()).toBeUndefined();
    } finally {
      console.warn = original;
    }
    expect(warnings).toHaveLength(0);
  });
});

describe('createBakedBasemap late platform', () => {
  test('retries baking when a canvas platform is registered later', () => {
    resetCanvasPlatform();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    let handle;
    try {
      handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
        variant: 'light',
        width: 200,
      });
      expect(handle.get()).toBeUndefined();
    } finally {
      console.warn = original;
    }
    const surface = createMockCtx();
    registerCanvasPlatform({
      createCanvas: () => ({ canvas: {} as CanvasImageSource, ctx: surface.ctx }),
    });
    expect(handle?.get()).toBeDefined();
    expect(handle?.baked).toBe(true);
    expect(warnings).toHaveLength(1);
  });
});

const BUILDING_AND_PATH_FIXTURE: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'green' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0.1, 0.05],
            [0.6, 0.05],
            [0.6, 0.35],
            [0.1, 0.35],
            [0.1, 0.05],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'building' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0.2, 0.1],
            [0.4, 0.1],
            [0.4, 0.25],
            [0.2, 0.25],
            [0.2, 0.1],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'road_path' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.05, 0.2],
          [0.95, 0.2],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'road_major' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [0.05, 0.25],
          [0.95, 0.25],
        ],
      },
    },
  ],
};

describe('f.osm theme-driven palette', () => {
  test('omitting variant uses theme mapVariant and merges theme mapStyles under options.styles', () => {
    const { ctx, writes } = createMockCtx();
    const frame = new Frame(ctx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: 2076, y: 2020, zoom: 1, rotation: 0 },
      theme: { mapVariant: 'light', mapStyles: { green: { fill: '#00ff00' } } },
    });
    frame.osm(osmDrawFixture);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#00ff00' });
    expect(writes).toContainEqual({
      name: 'strokeStyle',
      value: OSM_STYLES.light.road_major.stroke,
    });
    const overrideWrites = createMockCtx();
    const overrideFrame = new Frame(overrideWrites.ctx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: 2076, y: 2020, zoom: 1, rotation: 0 },
      theme: { mapVariant: 'light', mapStyles: { green: { fill: '#00ff00' } } },
    });
    overrideFrame.osm(osmDrawFixture, { styles: { green: { fill: '#0000ff' } } });
    expect(overrideWrites.writes).toContainEqual({ name: 'fillStyle', value: '#0000ff' });
  });
});

describe('f.osm explicit variant', () => {
  test('an explicit variant opts out of theme mapStyles', () => {
    const { ctx, writes } = createMockCtx();
    const frame = new Frame(ctx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: 2076, y: 2020, zoom: 1, rotation: 0 },
      theme: { mapVariant: 'light', mapStyles: { green: { fill: '#00ff00' } } },
    });
    frame.osm(osmDrawFixture, { variant: 'dark' });
    expect(writes).not.toContainEqual({ name: 'fillStyle', value: '#00ff00' });
    expect(writes).toContainEqual({ name: 'fillStyle', value: OSM_STYLES.dark.green.fill });
  });
});

describe('f.osm alpha', () => {
  test('OsmOptions.alpha wraps drawing and alpha 0 skips drawing', () => {
    const { ctx, writes } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
    frame.osm(waterAndRoadFixture, { variant: 'light', alpha: 0.5 });
    expect(writes).toContainEqual({ name: 'globalAlpha', value: 0.5 });
    const skipped = createMockCtx();
    const skippedFrame = new Frame(skipped.ctx, { width: 100, height: 100, time: 0 });
    skippedFrame.osm(waterAndRoadFixture, { variant: 'light', alpha: 0 });
    expect(skipped.calls.filter((call) => call.name === 'fill')).toHaveLength(0);
    expect(skipped.calls.filter((call) => call.name === 'stroke')).toHaveLength(0);
  });
});

describe('f.points color precedence', () => {
  test('canonical color wins over fill', () => {
    const { frame, writes } = makeFrame({ x: 2048, y: 2048, zoom: 2, rotation: 0 });
    frame.points([[0, 0]], { color: '#ff0000', fill: '#00ff00' });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
    const fillOnly = makeFrame({ x: 2048, y: 2048, zoom: 2, rotation: 0 });
    fillOnly.frame.points([[0, 0]], { fill: '#00ff00' });
    expect(fillOnly.writes).toContainEqual({ name: 'fillStyle', value: '#00ff00' });
  });
});

describe('createBakedBasemap fallback and credits', () => {
  test('falls back to live drawing with the same options and returns true', () => {
    resetCanvasPlatform();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
        variant: 'light',
        width: 200,
      });
      const { ctx, calls, writes } = createMockCtx();
      const frame = new Frame(ctx, {
        width: 100,
        height: 100,
        time: 0,
        camera: { x: 2076, y: 2020, zoom: 1, rotation: 0 },
      });
      expect(handle.draw(frame)).toBe(true);
      expect(handle.baked).toBe(false);
      expect(calls.some((call) => call.name === 'fill')).toBe(true);
      expect(writes).toContainEqual({ name: 'fillStyle', value: OSM_STYLES.light.green.fill });
    } finally {
      console.warn = original;
    }
    expect(warnings).toHaveLength(1);
  });
});

describe('createBakedBasemap background fallback', () => {
  test('live fallback fills the bbox background before drawing layers', () => {
    resetCanvasPlatform();
    const handle = createBakedBasemap([0, 0, 1, 1], ROAD_FIXTURE, {
      variant: 'light',
      width: 200,
      background: '#ff0000',
      missingPlatform: 'silent',
    });
    const { ctx, calls, writes } = createMockCtx();
    const frame = new Frame(ctx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: 2076, y: 2020, zoom: 1, rotation: 0 },
    });
    expect(handle.draw(frame)).toBe(true);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
    const fillIndex = calls.findIndex((call) => call.name === 'fill');
    const strokeIndex = calls.findIndex((call) => call.name === 'stroke');
    expect(fillIndex).toBeGreaterThanOrEqual(0);
    expect(fillIndex).toBeLessThan(strokeIndex);
  });
});

describe('createBakedBasemap callable layer', () => {
  test('layer form draws the live fallback', () => {
    resetCanvasPlatform();
    const handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
      variant: 'light',
      width: 200,
      missingPlatform: 'silent',
    });
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: 2076, y: 2020, zoom: 1, rotation: 0 },
    });
    handle(frame);
    expect(calls.some((call) => call.name === 'fill')).toBe(true);
  });
});

describe('createBakedBasemap per-frame alpha (baked)', () => {
  test('resolves alpha per frame for the baked raster and skips at zero', () => {
    const surface = createMockCtx();
    registerCanvasPlatform({
      createCanvas: () => ({ canvas: {} as CanvasImageSource, ctx: surface.ctx }),
    });
    const handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
      variant: 'light',
      width: 200,
      alpha: (frame) => (frame.time < 1 ? 0.25 : frame.time < 2 ? 0.75 : 0),
    });
    const camera = { x: 2048, y: 2048, zoom: 2, rotation: 0 };
    const drawAt = (time: number) => {
      const mock = createMockCtx();
      const frame = new Frame(mock.ctx, { width: 100, height: 100, time, camera });
      return { ...mock, drew: handle.draw(frame) };
    };
    const early = drawAt(0.5);
    expect(early.drew).toBe(true);
    expect(early.writes).toContainEqual({ name: 'globalAlpha', value: 0.25 });
    expect(early.calls.some((call) => call.name === 'drawImage')).toBe(true);
    const mid = drawAt(1.5);
    expect(mid.drew).toBe(true);
    expect(mid.writes).toContainEqual({ name: 'globalAlpha', value: 0.75 });
    const off = drawAt(2.5);
    expect(off.drew).toBe(false);
    expect(off.calls.some((call) => call.name === 'drawImage')).toBe(false);
    expect(off.writes.some((write) => write.name === 'globalAlpha')).toBe(false);
  });
});

describe('createBakedBasemap per-frame alpha (fallback)', () => {
  test('resolves alpha per frame for the live fallback and skips at zero', () => {
    resetCanvasPlatform();
    const handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
      variant: 'light',
      width: 200,
      missingPlatform: 'silent',
      background: '#ff0000',
      alpha: (frame) => (frame.time < 1 ? 0.5 : 0),
    });
    const camera = { x: 2076, y: 2020, zoom: 1, rotation: 0 };
    const drawAt = (time: number) => {
      const mock = createMockCtx();
      const frame = new Frame(mock.ctx, { width: 100, height: 100, time, camera });
      return { ...mock, drew: handle.draw(frame) };
    };
    const faded = drawAt(0.5);
    expect(faded.drew).toBe(true);
    expect(faded.writes).toContainEqual({ name: 'globalAlpha', value: 0.5 });
    expect(faded.writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
    expect(faded.calls.some((call) => call.name === 'fill')).toBe(true);
    const off = drawAt(1.5);
    expect(off.drew).toBe(false);
    expect(off.calls.filter((call) => call.name === 'fill')).toHaveLength(0);
    expect(off.writes).not.toContainEqual({ name: 'fillStyle', value: '#ff0000' });
  });
});

describe('createBakedBasemap credits and throw', () => {
  test('missingPlatform throw throws from draw even with fallback enabled', () => {
    resetCanvasPlatform();
    const handle = createBakedBasemap([0, 0, 1, 1], osmDrawFixture, {
      variant: 'light',
      width: 200,
      missingPlatform: 'throw',
    });
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
    expect(() => handle.draw(frame)).toThrow(/offscreen canvas/);
  });

  test('credits data and attribution extras and exposes sources', () => {
    resetCanvasPlatform();
    const data = attachAttribution({ ...osmDrawFixture }, [{ text: 'Baked OSM' }]);
    const extra = { attribution: [{ text: 'Baked extra' }] };
    const handle = createBakedBasemap([0, 0, 1, 1], data, {
      variant: 'light',
      width: 200,
      missingPlatform: 'silent',
      attribution: extra,
    });
    expect(handle.sources).toEqual([data, extra]);
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
    handle.draw(frame);
    expect(frame.credits).toEqual([{ text: 'Baked OSM' }, { text: 'Baked extra' }]);
  });
});

interface ThemedLiveOptions {
  fixture: GeoJSONFeatureCollection;
  camera: { x: number; y: number; zoom: number; rotation: number };
  viewport: { width: number; height: number };
  theme?: typeof lightPrintTheme;
  osmOptions?: Parameters<Frame['osm']>[1];
}

function renderThemedLive(options: ThemedLiveOptions): Uint8ClampedArray {
  const { fixture, camera, viewport, theme, osmOptions } = options;
  const canvas = createCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const frame = new Frame(ctx, { ...viewport, time: 0, camera, theme });
  frame.clear('#000000');
  frame.osm(fixture, osmOptions);
  return ctx.getImageData(0, 0, viewport.width, viewport.height).data;
}

function renderBakedHandle(
  handle: ReturnType<typeof createBakedBasemap>,
  camera: { x: number; y: number; zoom: number; rotation: number },
  viewport: { width: number; height: number },
): Uint8ClampedArray {
  const canvas = createCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const frame = new Frame(ctx, { ...viewport, time: 0, camera });
  frame.clear('#000000');
  handle(frame);
  return ctx.getImageData(0, 0, viewport.width, viewport.height).data;
}

describe('createBakedBasemap palette parity (C12)', () => {
  test('lightPrintTheme + basemapOptions match live theme drawing', () => {
    registerHostPlatform();
    const viewport = { width: 400, height: 240 };
    const bbox = { west: 0, south: 0, east: 1, north: 0.5 };
    const kit = printMapKit();
    const handle = createBakedBasemap(bbox, BUILDING_AND_PATH_FIXTURE, {
      ...kit.basemapOptions,
      span: 1,
      viewport,
      oversample: 2,
    });
    const baked = handle.get();
    expect(baked).toBeDefined();
    const bounds = lonLatToBounds(bbox);
    const camera = {
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
      zoom: baked!.targetZoom,
      rotation: 0,
    };
    const live = renderThemedLive({
      fixture: BUILDING_AND_PATH_FIXTURE,
      camera,
      viewport,
      theme: lightPrintTheme,
    });
    const rendered = renderBakedHandle(handle, camera, viewport);
    const stats = pixelStats(live, rendered);
    expect(stats.lit).toBeGreaterThan(1000);
    expect(stats.mean).toBeLessThan(3);
    expect(printBasemapStyles.building).toEqual({ fill: '#dfdbd1' });
  });
});

describe('createBakedBasemap default dark palette', () => {
  test('frame-less defaults resolve dark for both bake and live paths', () => {
    registerHostPlatform();
    const viewport = { width: 400, height: 240 };
    const bbox = { west: 0, south: 0, east: 1, north: 0.5 };
    const handle = createBakedBasemap(bbox, BUILDING_AND_PATH_FIXTURE, {
      span: 1,
      viewport,
      oversample: 2,
    });
    const baked = handle.get();
    expect(baked).toBeDefined();
    const bounds = lonLatToBounds(bbox);
    const camera = {
      x: (bounds.minX + bounds.maxX) / 2,
      y: (bounds.minY + bounds.maxY) / 2,
      zoom: baked!.targetZoom,
      rotation: 0,
    };
    const live = renderThemedLive({ fixture: BUILDING_AND_PATH_FIXTURE, camera, viewport });
    const rendered = renderBakedHandle(handle, camera, viewport);
    const stats = pixelStats(live, rendered);
    expect(stats.lit).toBeGreaterThan(1000);
    expect(stats.mean).toBeLessThan(3);
  });
});
