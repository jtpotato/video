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

function maxChannelDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff = Math.max(diff, Math.abs(a[i]! - b[i]!));
  }
  return diff;
}

function meanChannelDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i]! - b[i]!);
  }
  return sum / a.length;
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
    expect(maxChannelDiff(renderGraticule(), direct)).toBeLessThanOrEqual(2);
    const moved = { ...gridCamera, x: gridCamera.x + 40, zoom: gridCamera.zoom * 1.2 };
    const movedDirect = renderGraticule(moved);
    expect(samePixels(movedDirect, direct)).toBe(false);
    expect(maxChannelDiff(renderGraticule(moved), movedDirect)).toBeLessThanOrEqual(2);
    clearLayerCache();
    expect(samePixels(renderGraticule(moved), movedDirect)).toBe(true);
  });
});

describe('basemap static layer', () => {
  test('cached blit matches direct drawing and tracks a panning camera', () => {
    clearLayerCache();
    const direct = renderOsm();
    expect(layerCacheSize()).toBe(1);
    expect(maxChannelDiff(renderOsm(), direct)).toBeLessThanOrEqual(1);
    const moved = { ...camera, x: camera.x - 0.004, zoom: camera.zoom * 1.1 };
    const tracked = renderOsm(moved);
    expect(samePixels(tracked, direct)).toBe(false);
    clearLayerCache();
    const movedDirect = renderOsm(moved);
    expect(meanChannelDiff(tracked, movedDirect)).toBeLessThan(1);
    expect(maxChannelDiff(tracked, movedDirect)).toBeLessThan(64);
  });
});
