import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  type Camera,
  cameraOrigin,
  lonLatToWorld,
  renderFrame,
  type VideoSpec,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';
import {
  graticuleScene,
  HIGH_ZOOM_CAMERA,
  precisionScene,
  vectorScene,
} from './fixtures/camera-precision.ts';

registerHostPlatform();

interface PixelStats {
  max: number;
  mean: number;
  over2: number;
  over10: number;
}

function renderPixels(video: VideoSpec, time = 0): Uint8ClampedArray {
  const canvas = createCanvas(video.width, video.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  renderFrame(video, ctx, time);
  return ctx.getImageData(0, 0, video.width, video.height).data;
}

function diffPixels(a: ArrayLike<number>, b: ArrayLike<number>): PixelStats {
  let max = 0;
  let sum = 0;
  let over2 = 0;
  let over10 = 0;
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(
      Math.abs(a[i]! - b[i]!),
      Math.abs(a[i + 1]! - b[i + 1]!),
      Math.abs(a[i + 2]! - b[i + 2]!),
    );
    max = Math.max(max, delta);
    sum += delta;
    if (delta > 2) {
      over2++;
    }
    if (delta > 10) {
      over10++;
    }
  }
  return { max, mean: sum / (a.length / 4), over2, over10 };
}

function withCamera(overrides: Partial<Camera>): VideoSpec {
  return precisionScene({ ...HIGH_ZOOM_CAMERA, ...overrides });
}

function maxChannel(pixels: ArrayLike<number>): number {
  let max = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    max = Math.max(max, pixels[i]!, pixels[i + 1]!, pixels[i + 2]!);
  }
  return max;
}

function shiftedDiff(moved: ArrayLike<number>, base: ArrayLike<number>, shift: number): number {
  const width = 320;
  const height = 180;
  let max = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width - shift; x++) {
      const a = (y * width + x) * 4;
      const b = (y * width + x + shift) * 4;
      max = Math.max(
        max,
        Math.abs(moved[a]! - base[b]!),
        Math.abs(moved[a + 1]! - base[b + 1]!),
        Math.abs(moved[a + 2]! - base[b + 2]!),
      );
    }
  }
  return max;
}

describe('high-zoom camera precision', () => {
  test('sub-pixel camera nudges at zoom 31400 leave pixels stable', () => {
    const base = renderPixels(withCamera({}));
    expect(maxChannel(base)).toBeGreaterThan(200);
    const zoomNudge = diffPixels(
      base,
      renderPixels(withCamera({ zoom: HIGH_ZOOM_CAMERA.zoom + 0.005 })),
    );
    expect(zoomNudge.max).toBeLessThanOrEqual(1);
    expect(zoomNudge.over2).toBe(0);
    const panNudge = diffPixels(base, renderPixels(withCamera({ x: HIGH_ZOOM_CAMERA.x + 1e-8 })));
    expect(panNudge.max).toBeLessThanOrEqual(1);
    expect(panNudge.over2).toBe(0);
  });

  test('a sub-pixel pan across an origin grid boundary stays continuous', () => {
    const leftCamera = { ...HIGH_ZOOM_CAMERA, x: HIGH_ZOOM_CAMERA.x - 1e-8 };
    const rightCamera = { ...HIGH_ZOOM_CAMERA, x: HIGH_ZOOM_CAMERA.x + 1e-8 };
    expect(cameraOrigin(leftCamera)).not.toEqual(cameraOrigin(rightCamera));
    const diff = diffPixels(
      renderPixels(withCamera(leftCamera)),
      renderPixels(withCamera(rightCamera)),
    );
    expect(diff.max).toBeLessThanOrEqual(16);
    expect(diff.over10).toBe(0);
  });

  test('a 4 px pan shifts pixels by exactly 4 px', () => {
    const base = renderPixels(withCamera({}));
    const moved = renderPixels(withCamera({ x: HIGH_ZOOM_CAMERA.x + 4 / HIGH_ZOOM_CAMERA.zoom }));
    expect(shiftedDiff(moved, base, 4)).toBeLessThanOrEqual(1);
  });
});

describe('origin-rebased camera equivalence', () => {
  test('origin-rebased vectors match the same vectors drawn near the world origin', () => {
    const rotation = 0.35;
    const reference = renderPixels(vectorScene([4, 4], rotation));
    expect(maxChannel(reference)).toBeGreaterThan(200);
    const highZoom = renderPixels(vectorScene([3696, 2512], rotation));
    const diff = diffPixels(reference, highZoom);
    expect(diff.mean).toBeLessThan(0.05);
    expect(diff.over10).toBeLessThanOrEqual(20);
  });

  test('origin-rebased graticule matches the same line drawn at the world origin', () => {
    const zoom = HIGH_ZOOM_CAMERA.zoom;
    const reference = renderPixels(graticuleScene({ x: 0, y: 0, zoom, rotation: 0 }));
    expect(maxChannel(reference)).toBeGreaterThan(200);
    const x = lonLatToWorld([0, 0])[0];
    const highZoom = renderPixels(graticuleScene({ x, y: 0, zoom, rotation: 0 }));
    const diff = diffPixels(reference, highZoom);
    expect(diff.max).toBeLessThanOrEqual(1);
    expect(diff.over2).toBe(0);
  });
});
