import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  cameraForBounds,
  Frame,
  type GeoJSON,
  type GeoJSONStyle,
  type GraticuleOptions,
  lonLatBounds,
  lonLatToBounds,
  lonLatToWorld,
  toLonLatBounds,
  worldLayer,
} from '@video/renderer';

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
    expect(events[0]).toEqual({ type: 'clear', color: frame.theme.water });
    expect(events[1]).toEqual({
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

describe('worldLayer overrides', () => {
  test('keeps style overrides and skip flags working', () => {
    const { frame, events } = layerRecorder();
    worldLayer(
      { countries, borders, land },
      {
        clear: false,
        grid: false,
        land: false,
        countries: { fill: '#ff0000' },
        borders: false,
      },
    )(frame);
    expect(events).toEqual([{ type: 'geo', data: countries, style: { fill: '#ff0000' } }]);
  });

  test('applies layer alpha to drawn content after clearing', () => {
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
    expect(events[0]).toEqual({ type: 'clear', color: frame.theme.water });
  });

  test('ignores land style when world has no land', () => {
    const { frame, events } = layerRecorder();
    worldLayer({ countries, borders }, { land: { fill: '#ff0000' } })(frame);
    const geos = events.filter((event) => event.type === 'geo');
    expect(geos.map((event) => event.data)).toEqual([countries, borders]);
    expect(geos[0]?.style).toEqual({ fill: frame.theme.land });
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

describe('Frame.screen and toScreen', () => {
  test('screen projects lon/lat locations and accepts an explicit camera', () => {
    const { ctx } = createMockCtx();
    const camera = { x: 2100, y: 1900, zoom: 3, rotation: 0.2 };
    const frame = new Frame(ctx, { width: 400, height: 300, time: 0, camera });
    const location: [number, number] = [127, 37.5];
    expect(frame.screen(location)).toEqual(frame.toScreen(lonLatToWorld(location)));
    const other = { x: 2000, y: 2000, zoom: 1.5, rotation: 0 };
    expect(frame.screen(location, other)).toEqual(frame.toScreen(lonLatToWorld(location), other));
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
