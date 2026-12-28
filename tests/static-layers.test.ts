import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  cameraForBounds,
  clearLayerCache,
  drawGraticule,
  drawOsm,
  Frame,
  type GeoJSONFeatureCollection,
  layerCacheSize,
  resetCanvasPlatform,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';

const viewport = { width: 400, height: 240 };
const camera = cameraForBounds(
  { west: 127.07, south: 37.66, east: 127.125, north: 37.677 },
  viewport,
  0.08,
);

const osm: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { layer: 'green' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [127.08, 37.665],
            [127.1, 37.665],
            [127.1, 37.675],
            [127.08, 37.675],
            [127.08, 37.665],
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
            [127.105, 37.665],
            [127.12, 37.665],
            [127.12, 37.672],
            [127.105, 37.672],
            [127.105, 37.665],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: { layer: 'road_minor' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [127.08, 37.67],
          [127.1, 37.668],
          [127.12, 37.67],
        ],
      },
    },
  ],
};

beforeAll(() => {
  registerHostPlatform();
});

afterAll(() => {
  resetCanvasPlatform();
  clearLayerCache();
});

function makeCanvas() {
  const canvas = createCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return { canvas, ctx };
}

function pixels(ctx: CanvasRenderingContext2D): Uint8ClampedArray {
  return ctx.getImageData(0, 0, viewport.width, viewport.height).data;
}

function samePixels(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  return Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}

const gridCamera = cameraForBounds({ west: -20, south: 30, east: 40, north: 65 }, viewport, 0.05);

function renderGraticule(cam = gridCamera): Uint8ClampedArray {
  const { ctx } = makeCanvas();
  const frame = new Frame(ctx, { ...viewport, time: 0, camera: cam });
  frame.clear('#0b1020');
  drawGraticule(frame, { step: 15, alpha: 0.45, labels: true });
  return pixels(ctx);
}

function renderOsm(cam = camera): Uint8ClampedArray {
  const { ctx } = makeCanvas();
  const frame = new Frame(ctx, { ...viewport, time: 0, camera: cam });
  frame.clear('#f4f2ec');
  drawOsm(frame, osm, { variant: 'light' });
  return pixels(ctx);
}

describe('graticule static layer', () => {
  test('cached blit matches direct drawing and invalidates on camera change', () => {
    clearLayerCache();
    const direct = renderGraticule();
    expect(layerCacheSize()).toBe(1);
    expect(samePixels(renderGraticule(), direct)).toBe(true);
    const moved = { ...gridCamera, x: gridCamera.x + 40, zoom: gridCamera.zoom * 1.2 };
    const movedDirect = renderGraticule(moved);
    expect(samePixels(movedDirect, direct)).toBe(false);
    expect(samePixels(renderGraticule(moved), movedDirect)).toBe(true);
    clearLayerCache();
    expect(samePixels(renderGraticule(moved), movedDirect)).toBe(true);
  });
});

describe('basemap static layer', () => {
  test('cached blit matches direct drawing and invalidates on camera change', () => {
    clearLayerCache();
    const direct = renderOsm();
    expect(layerCacheSize()).toBe(1);
    expect(samePixels(renderOsm(), direct)).toBe(true);
    const moved = { ...camera, x: camera.x - 0.04, zoom: camera.zoom * 1.2 };
    const movedDirect = renderOsm(moved);
    expect(samePixels(movedDirect, direct)).toBe(false);
    expect(samePixels(renderOsm(moved), movedDirect)).toBe(true);
    clearLayerCache();
    expect(samePixels(renderOsm(moved), movedDirect)).toBe(true);
  });
});
