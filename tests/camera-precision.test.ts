import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import { type Camera, renderFrame, type VideoSpec } from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';
import { HIGH_ZOOM_CAMERA, precisionScene } from './fixtures/camera-precision.ts';

registerHostPlatform();

function renderPixels(video: VideoSpec, time = 0): Uint8ClampedArray {
  const canvas = createCanvas(video.width, video.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  renderFrame(video, ctx, time);
  return ctx.getImageData(0, 0, video.width, video.height).data;
}

function diffPixels(a: ArrayLike<number>, b: ArrayLike<number>): { max: number; over2: number } {
  let max = 0;
  let over2 = 0;
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(
      Math.abs(a[i]! - b[i]!),
      Math.abs(a[i + 1]! - b[i + 1]!),
      Math.abs(a[i + 2]! - b[i + 2]!),
    );
    if (delta > max) {
      max = delta;
    }
    if (delta > 2) {
      over2++;
    }
  }
  return { max, over2 };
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
    const left = renderPixels(withCamera({ x: HIGH_ZOOM_CAMERA.x - 1e-8 }));
    const right = renderPixels(withCamera({ x: HIGH_ZOOM_CAMERA.x + 1e-8 }));
    const diff = diffPixels(left, right);
    expect(diff.max).toBeLessThanOrEqual(2);
    expect(diff.over2).toBe(0);
  });

  test('a visible pan still changes pixels', () => {
    const base = renderPixels(withCamera({}));
    const moved = renderPixels(withCamera({ x: HIGH_ZOOM_CAMERA.x + 4 / HIGH_ZOOM_CAMERA.zoom }));
    expect(diffPixels(base, moved).over2).toBeGreaterThan(200);
  });
});
