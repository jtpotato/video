import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import { attachAttribution } from '@video/data';
import {
  boundsDepthBand,
  cameraTargetDepth,
  createCamera3D,
  depthBlurAmount,
  depthBlurWeight,
  depthToLocation,
  Frame,
  type GeoJSONFeatureCollection,
  resetCanvasPlatform,
  resolveDepthBlurSettings,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';

beforeAll(() => {
  registerHostPlatform();
});

afterAll(() => {
  resetCanvasPlatform();
});

const camera = createCamera3D({
  lon: 126.98,
  lat: 37.55,
  zoom: 400,
  pitch: 50,
  heading: 0,
  fov: 45,
});
const viewport = { width: 240, height: 180 };

describe('depth blur mapping', () => {
  test('keeps a sharp band around focus and ramps blur on both sides', () => {
    const settings = resolveDepthBlurSettings(1000, [100, 200], 400);
    expect(depthBlurAmount(1000, settings)).toBe(0);
    expect(depthBlurAmount(900, settings)).toBe(0);
    expect(depthBlurAmount(1200, settings)).toBe(0);
    expect(depthBlurAmount(700, settings)).toBeCloseTo(0.5, 6);
    expect(depthBlurAmount(1400, settings)).toBeCloseTo(0.5, 6);
    expect(depthBlurAmount(0, settings)).toBe(1);
    expect(depthBlurAmount(5000, settings)).toBe(1);
    expect(depthBlurAmount(Number.POSITIVE_INFINITY, settings)).toBe(1);
    expect(depthBlurAmount(Number.NaN, settings)).toBe(0);
  });
});

describe('depth blur settings and focus', () => {
  test('uses focus-relative default ranges and falloff', () => {
    const settings = resolveDepthBlurSettings(2000);
    expect(settings.nearRange).toBeCloseTo(300, 6);
    expect(settings.farRange).toBeCloseTo(500, 6);
    expect(settings.falloff).toBeCloseTo(1200, 6);
    const symmetric = resolveDepthBlurSettings(1000, 250);
    expect(symmetric.nearRange).toBe(250);
    expect(symmetric.farRange).toBe(250);
    expect(depthBlurAmount(600, settings)).toBeGreaterThan(0);
    expect(depthBlurAmount(2000, settings)).toBe(0);
    expect(depthBlurAmount(1500, settings)).toBeGreaterThan(0);
  });

  test('crossfades pyramid levels from sharp to full blur', () => {
    expect(depthBlurWeight(0, 1, 4)).toBe(0);
    expect(depthBlurWeight(1, 4, 4)).toBe(1);
    expect(depthBlurWeight(0.5, 1, 4)).toBe(1);
    expect(depthBlurWeight(0.5, 2, 4)).toBe(1);
    expect(depthBlurWeight(0.5, 3, 4)).toBe(0);
    expect(depthBlurWeight(0.3, 2, 4)).toBeCloseTo(0.2, 6);
    expect(depthBlurWeight(0.5, 0, 4)).toBe(0);
  });

  test('resolves focus depth from target, numbers, and scene locations', () => {
    const target = cameraTargetDepth(camera, viewport);
    expect(target).toBeGreaterThan(0);
    expect(depthToLocation([camera.lon, camera.lat], camera, viewport)).toBeCloseTo(target, 6);
    expect(depthToLocation([camera.lon, camera.lat + 0.02], camera, viewport)).toBeGreaterThan(
      target,
    );
  });
});

function drawStripes(scene: Frame): void {
  scene.clear('#ffffff');
  for (let x = 0; x < scene.width; x += 12) {
    scene.rect([x, 0, 6, scene.height], '#000000');
  }
}

function rowContrast(ctx: CanvasRenderingContext2D, y: number): number {
  const row = ctx.getImageData(0, y, 240, 1).data;
  let min = 255;
  let max = 0;
  for (let x = 0; x < 240; x++) {
    const value = row[x * 4]!;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return max - min;
}

describe('drawBokeh compositing', () => {
  test('keeps the focus band sharp and blurs farther and nearer regions', () => {
    const canvas = createCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, viewport.width, viewport.height);
    const frame = new Frame(ctx, {
      width: viewport.width,
      height: viewport.height,
      time: 0,
      camera3d: camera,
    });
    frame.bokeh(
      { focus: [camera.lon, camera.lat], range: [50, 50], falloff: 600, maxBlur: 14, levels: 4 },
      drawStripes,
    );
    expect(rowContrast(ctx, 95)).toBeGreaterThan(150);
    expect(viewport.width).toBeGreaterThan(20);
    const top = rowContrast(ctx, 8);
    const bottom = rowContrast(ctx, 172);
    expect(top).toBeLessThan(120);
    expect(bottom).toBeLessThan(120);
    expect(top + bottom).toBeLessThan(rowContrast(ctx, 95));
  });
});

describe('drawBokeh options and fallback', () => {
  test('falls back to a direct draw when focus blur is disabled', () => {
    const canvas = createCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const frame = new Frame(ctx, {
      width: viewport.width,
      height: viewport.height,
      time: 0,
      camera3d: camera,
    });
    frame.bokeh({ maxBlur: 0 }, drawStripes);
    const pixel = ctx.getImageData(2, 90, 1, 1).data;
    expect(Array.from(pixel.slice(0, 3))).toEqual([0, 0, 0]);
    expect(rowContrast(ctx, 90)).toBe(255);
  });

  test('accepts a focus location object and elevation', () => {
    const canvas = createCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const frame = new Frame(ctx, {
      width: viewport.width,
      height: viewport.height,
      time: 0,
      camera3d: camera,
    });
    frame.bokeh(
      {
        focus: { lon: camera.lon, lat: camera.lat, elevation: 500 },
        range: [100, 100],
        falloff: 800,
        maxBlur: 12,
      },
      drawStripes,
    );
    const sharp = ctx.getImageData(0, 0, 1, 1).data;
    expect(sharp[3]).toBe(255);
  });
});

describe('bounds focus', () => {
  test('derives the sharp band from the projected depth span of bounds', () => {
    const bounds = { west: 126.97, south: 37.54, east: 126.99, north: 37.56 };
    const band = boundsDepthBand(bounds, camera, viewport)!;
    expect(band.focus).toBeCloseTo(depthToLocation([126.98, 37.55], camera, viewport), 6);
    expect(band.near).toBeLessThan(band.focus);
    expect(band.far).toBeGreaterThan(band.focus);
    const settings = resolveDepthBlurSettings(band.focus, [
      band.focus - band.near,
      band.far - band.focus,
    ]);
    expect(depthBlurAmount(band.focus, settings)).toBe(0);
    expect(depthBlurAmount(band.near + 1, settings)).toBe(0);
    expect(depthBlurAmount(band.far - 1, settings)).toBe(0);
  });
});

describe('bokeh credit sink', () => {
  test('credits drawn inside the bokeh child frame propagate to the outer frame', () => {
    const canvas = createCanvas(viewport.width, viewport.height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const frame = new Frame(ctx, {
      width: viewport.width,
      height: viewport.height,
      time: 0,
      camera3d: camera,
    });
    const data = attachAttribution(
      { type: 'FeatureCollection', features: [] } as GeoJSONFeatureCollection,
      [{ text: 'Bokeh geology' }],
    );
    frame.bokeh({ focus: [camera.lon, camera.lat] }, (scene) => {
      scene.geo(data);
    });
    expect(frame.credits).toEqual([{ text: 'Bokeh geology' }]);
  });
});
