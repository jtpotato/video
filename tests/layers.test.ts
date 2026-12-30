import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import { attachAttribution } from '@video/data';
import {
  basemapLayer,
  cameraForBounds,
  Frame,
  type GeoJSON,
  type GeoJSONFeatureCollection,
  type GeoJSONStyle,
  type GraticuleOptions,
  lonLatBounds,
  lonLatToBounds,
  lonLatToWorld,
  sequence,
  toLonLatBounds,
  video,
  worldLayer,
} from '@video/renderer';
import { captureFrame, drawnTexts } from '@video/renderer/testing';

import { createMockCtx } from './helpers/mock-ctx.ts';

type LayerEvent =
  | { type: 'clear'; color: string | undefined }
  | { type: 'grid'; options: GraticuleOptions | undefined }
  | { type: 'geo'; data: GeoJSON; style: GeoJSONStyle | undefined };

function layerRecorder() {
  const { ctx, calls, writes } = createMockCtx();
  const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
  const events: LayerEvent[] = [];
  frame.clear = (color?: string) => {
    events.push({ type: 'clear', color });
  };
  frame.grid = (options?: GraticuleOptions) => {
    events.push({ type: 'grid', options });
  };
  frame.geo = (data: GeoJSON, style?: GeoJSONStyle) => {
    events.push({ type: 'geo', data, style });
  };
  return { frame, events, calls, writes };
}

const countries: GeoJSON = { type: 'FeatureCollection', features: [] };
const borders: GeoJSON = { type: 'MultiLineString', coordinates: [] };
const land: GeoJSON = { type: 'FeatureCollection', features: [] };

describe('worldLayer defaults', () => {
  test('strokes shared borders once and fills countries when land is absent', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders })(frame);
    expect(events.some((event) => event.type === 'clear')).toBe(false);
    expect(events[0]).toEqual({
      type: 'grid',
      options: { step: 10, alpha: 0.55, labels: true },
    });
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([countries, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
    expect(geos[0]?.style?.stroke).toBeUndefined();
    expect(geos[1]?.style).toEqual({
      stroke: frame.theme.border,
      width: 1.4,
      alpha: 0.85,
    });
  });

  test('uses land polygons for the default fill when available', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders, land })(frame);
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([land, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
    expect(geos[1]?.style).toEqual({
      stroke: frame.theme.border,
      width: 1.4,
      alpha: 0.85,
    });
  });
});

describe('worldLayer coordinate labels', () => {
  const world = { countries, borders };
  const camera = () => ({ x: 2048, y: 2048, zoom: 0.5, rotation: 0 });

  function gridVideo(grid?: GraticuleOptions) {
    return video({
      duration: 1,
      width: 800,
      height: 400,
      camera,
      render: [(f) => f.clear(), worldLayer(world, grid ? { grid } : {})],
    });
  }

  test('draws coordinate labels by default', () => {
    const labels = drawnTexts(captureFrame(gridVideo(), 0).calls);
    expect(labels).toContain('10°E');
    expect(labels).toContain('15°S');
  });

  test('hides coordinate labels with grid.labels false while keeping grid lines', () => {
    const capture = captureFrame(gridVideo({ labels: false }), 0);
    expect(drawnTexts(capture.calls).filter((text) => text.includes('°'))).toEqual([]);
    expect(capture.calls.some((call) => call.name === 'stroke')).toBe(true);
  });
});

describe('worldLayer overrides', () => {
  test('merges partial grid options over the world defaults', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders }, { grid: { labels: false } })(frame);
    expect(events[0]).toEqual({
      type: 'grid',
      options: { step: 10, alpha: 0.55, labels: false },
    });
  });

  test('keeps style overrides and skip flags working', () => {
    const { frame, events } = layerRecorder();
    worldLayer(
      { countries, borders, land },
      {
        grid: false,
        land: false,
        countries: { fill: '#ff0000' },
        borders: false,
      },
    )(frame);
    expect(events).toEqual([{ type: 'geo', data: countries, style: { fill: '#ff0000' } }]);
  });

  test('ignores land style when world has no land', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders }, { land: { fill: '#ff0000' } })(frame);
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([countries, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
  });
});

describe('worldLayer alpha', () => {
  test('applies layer alpha to drawn content without clearing', () => {
    const { frame, events } = layerRecorder();
    const alphas: number[] = [];
    const originalGeo = frame.geo.bind(frame);
    frame.geo = (data, style) => {
      alphas.push(frame.ctx.globalAlpha);
      originalGeo(data, style);
    };
    worldLayer({ countries, borders }, { land: { fill: '#ff0000' }, alpha: 0.5 })(frame);
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([countries, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
    expect(alphas).toEqual([0.5, 0.5]);
    expect(events.some((event) => event.type === 'clear')).toBe(false);
  });

  test('accepts a per-frame alpha function and skips when it returns 0', () => {
    const { frame, events } = layerRecorder();
    const alphas: number[] = [];
    const originalGeo = frame.geo.bind(frame);
    frame.geo = (data, style) => {
      alphas.push(frame.ctx.globalAlpha);
      originalGeo(data, style);
    };
    worldLayer({ countries, borders }, { grid: false, alpha: () => 0.25 })(frame);
    expect(alphas).toEqual([0.25, 0.25]);
    events.length = 0;
    alphas.length = 0;
    worldLayer({ countries, borders }, { grid: false, alpha: () => 0 })(frame);
    expect(events).toEqual([]);
  });
});

describe('Frame.worldImage', () => {
  test('draws under the camera transform like withCamera + image', () => {
    const image = {} as CanvasImageSource;
    const camera = { x: 120, y: -40, zoom: 2.5, rotation: 0.3 };
    const initial = { x: 0, y: 0, zoom: 1, rotation: 0 };
    const a = createMockCtx();
    const frameA = new Frame(a.ctx, { width: 400, height: 300, time: 0, camera: initial });
    frameA.worldImage(image, [10, 20], { width: 30, height: 40 }, camera);
    const b = createMockCtx();
    const frameB = new Frame(b.ctx, { width: 400, height: 300, time: 0, camera: initial });
    frameB.withCamera(camera, () => frameB.image(image, [10, 20], { width: 30, height: 40 }));
    expect(a.calls).toEqual(b.calls);
    expect(frameA.camera).toEqual(initial);
    expect(a.calls.find((call) => call.name === 'drawImage')?.args).toEqual([
      image,
      10,
      20,
      30,
      40,
    ]);
  });
});

describe('Frame.worldImage defaults', () => {
  test('defaults to the current camera and natural size', () => {
    const image = {} as CanvasImageSource;
    const camera = { x: 2048, y: 2048, zoom: 2, rotation: 0 };
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera });
    frame.worldImage(image, [2040, 2040]);
    expect(calls.find((call) => call.name === 'drawImage')?.args).toEqual([image, 2040, 2040]);
    expect(calls.filter((call) => call.name === 'scale')[0]?.args).toEqual([2, 2]);
    expect(frame.camera).toEqual(camera);
  });
});

describe('Frame.worldImage pixels', () => {
  test('places a raster in world space on a real canvas', () => {
    const source = createCanvas(4, 4);
    const sourceCtx = source.getContext('2d');
    sourceCtx.fillStyle = '#ff0000';
    sourceCtx.fillRect(0, 0, 4, 4);
    const dest = createCanvas(100, 100);
    const destCtx = dest.getContext('2d') as unknown as CanvasRenderingContext2D;
    const frame = new Frame(destCtx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: 0, y: 0, zoom: 1, rotation: 0 },
    });
    frame.clear('#000000');
    frame.worldImage(source as unknown as CanvasImageSource, [0, 0], { width: 10, height: 10 });
    const data = destCtx.getImageData(0, 0, 100, 100).data;
    const pixel = (x: number, y: number) => {
      const index = (y * 100 + x) * 4;
      return [data[index], data[index + 1], data[index + 2]];
    };
    expect(pixel(55, 55)).toEqual([255, 0, 0]);
    expect(pixel(45, 55)).toEqual([0, 0, 0]);
    expect(pixel(65, 55)).toEqual([0, 0, 0]);
  });
});

describe('Frame.screen and worldToScreen', () => {
  test('screen projects lon/lat locations and worldToScreen projects world points', () => {
    const { ctx } = createMockCtx();
    const camera = { x: 2100, y: 1900, zoom: 3, rotation: 0.2 };
    const frame = new Frame(ctx, { width: 400, height: 300, time: 0, camera });
    const location: [number, number] = [127, 37.5];
    expect(frame.screen(location)).toEqual(frame.worldToScreen(lonLatToWorld(location)));
    const other = { x: 2000, y: 2000, zoom: 1.5, rotation: 0 };
    expect(frame.screen(location, other)).toEqual(
      frame.worldToScreen(lonLatToWorld(location), other),
    );
    expect(frame.camera).toEqual(camera);
  });
});

describe('geographic bounds shapes', () => {
  test('projection helpers accept both objects and [west, south, east, north] tuples', () => {
    const object = { west: -10, south: 35, east: 30, north: 60 };
    const tuple = [-10, 35, 30, 60] as const;
    expect(toLonLatBounds(object)).toEqual(object);
    expect(toLonLatBounds(tuple)).toEqual(object);
    expect(lonLatToBounds(tuple)).toEqual(lonLatToBounds(object));
    const viewport = { width: 1920, height: 1080 };
    expect(cameraForBounds(tuple, viewport, 0.1)).toEqual(cameraForBounds(object, viewport, 0.1));
    expect(cameraForBounds(tuple, viewport)).toEqual(cameraForBounds(object, viewport));
  });

  test('cameraForBounds uses padding carried by lonLatBounds() unless overridden', () => {
    const bounds = lonLatBounds(
      [
        [0, 0],
        [10, 10],
      ],
      0.25,
    );
    const viewport = { width: 1920, height: 1080 };
    const plain = { west: 0, south: 0, east: 10, north: 10 };
    expect(cameraForBounds(bounds, viewport).zoom).toBeCloseTo(
      cameraForBounds(plain, viewport, 0.25).zoom,
      8,
    );
    expect(cameraForBounds(bounds, viewport, 0.05).zoom).toBeCloseTo(
      cameraForBounds(plain, viewport, 0.05).zoom,
      8,
    );
  });
});

const coverCountries: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-170, -80],
            [170, -80],
            [170, 80],
            [-170, 80],
            [-170, -80],
          ],
        ],
      },
    },
  ],
};

const coverBasemap: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'green' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-170, -80],
            [170, -80],
            [170, 80],
            [-170, 80],
            [-170, -80],
          ],
        ],
      },
    },
  ],
};

const centerCamera = { x: 2048, y: 2048, zoom: 1, rotation: 0 };

function canvasFrame(
  width = 100,
  height = 100,
): {
  ctx: CanvasRenderingContext2D;
  frame: Frame;
} {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    frame: new Frame(ctx, { width, height, time: 0, camera: centerCamera }),
  };
}

function pixelAt(ctx: CanvasRenderingContext2D, x: number, y: number): number[] {
  const data = ctx.getImageData(x, y, 1, 1).data;
  return [data[0]!, data[1]!, data[2]!];
}

describe('composable layer pixels', () => {
  test('worldLayer alpha blends over an existing background on a real canvas', () => {
    const { ctx, frame } = canvasFrame();
    frame.clear('#ff0000');
    worldLayer(
      { countries: coverCountries, borders },
      { grid: false, countries: { fill: '#0000ff' }, borders: false, alpha: 0.5 },
    )(frame);
    const [r, g, b] = pixelAt(ctx, 50, 50);
    expect(r).toBeGreaterThan(100);
    expect(b).toBeGreaterThan(100);
    expect(g).toBeLessThan(30);
  });

  test('basemapLayer fades inside a scene window instead of clearing', () => {
    const full = canvasFrame();
    full.frame.clear('#ff0000');
    basemapLayer(coverBasemap, { variant: 'dark' })(full.frame);
    const opaque = pixelAt(full.ctx, 50, 50);

    const faded = canvasFrame();
    faded.frame.clear('#ff0000');
    const draw = sequence([0, 2, basemapLayer(coverBasemap, { variant: 'dark' }), [0.4, 0.4]]);
    draw(new Frame(faded.ctx, { width: 100, height: 100, time: 0.2, camera: centerCamera }));
    const blended = pixelAt(faded.ctx, 50, 50);
    expect(blended).not.toEqual(opaque);
    expect(blended).not.toEqual([255, 0, 0]);
  });
});

describe('stacking layers', () => {
  test('stacking worldLayer and basemapLayer draws both without clearing', () => {
    const { ctx, calls } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    const clearCalls: string[] = [];
    frame.clear = (color?: string) => {
      clearCalls.push(color ?? 'default');
    };
    worldLayer({ countries: coverCountries, borders }, { grid: false, borders: false })(frame);
    basemapLayer(coverBasemap, { variant: 'dark' })(frame);
    expect(clearCalls).toEqual([]);
    expect(calls.filter((call) => call.name === 'fill').length).toBeGreaterThanOrEqual(2);
  });
});

describe('basemapLayer sources and credits', () => {
  test('resolver data is credited and appended to sources on draw', () => {
    const credited = attachAttribution({ ...coverBasemap }, [{ text: 'Resolver OSM' }]);
    const extra = { attribution: [{ text: 'Extra source' }] };
    const layer = basemapLayer(() => credited, { attribution: extra });
    expect(layer.sources).toEqual([extra]);
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    layer(frame);
    expect(layer.sources).toEqual([extra, credited]);
    expect(frame.credits).toEqual([{ text: 'Extra source' }, { text: 'Resolver OSM' }]);
  });

  test('static attributed data is listed in sources immediately and credited on draw', () => {
    const credited = attachAttribution({ ...coverBasemap }, [{ text: 'Static OSM' }]);
    const layer = basemapLayer(credited, { variant: 'dark' });
    expect(layer.sources).toEqual([credited]);
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    layer(frame);
    expect(frame.credits).toEqual([{ text: 'Static OSM' }]);
  });
});

describe('worldLayer sources', () => {
  test('sources include attributed world data and drawing credits it', () => {
    const world = attachAttribution({ countries: coverCountries, borders }, [
      { text: 'Natural Earth' },
    ]);
    const layer = worldLayer(world, { grid: false });
    expect(layer.sources).toEqual([world]);
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera: centerCamera });
    layer(frame);
    expect(frame.credits).toEqual([{ text: 'Natural Earth' }]);
  });
});
