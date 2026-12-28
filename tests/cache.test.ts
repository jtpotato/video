import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  cachedLinearGradient,
  cachedPattern,
  cachedRadialGradient,
  cameraForBounds,
  clearLayerCache,
  clearStyleCaches,
  createOffscreenSurface,
  createPath2D,
  drawCachedLayer,
  drawRoute,
  drawTrack,
  Frame,
  layerCacheSize,
  type LonLat,
  Path2DCache,
  polygonPath,
  polylinePath,
  registerCanvasPlatform,
  resetCanvasPlatform,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';
import { clearGeometryCaches } from '../packages/renderer/src/map/geometry-cache.ts';
import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 320, height: 200 };
const camera = cameraForBounds(
  { west: 127.07, south: 37.66, east: 127.125, north: 37.677 },
  viewport,
  0.08,
);
const route: LonLat[] = [
  [127.08, 37.67],
  [127.1, 37.669],
  [127.1163, 37.6678],
];
const track: LonLat[] = [
  [127.08, 37.67],
  [127.095, 37.675],
  [127.108, 37.668],
  [127.1163, 37.6678],
];

beforeAll(() => {
  registerHostPlatform();
});

afterAll(() => {
  resetCanvasPlatform();
  clearStyleCaches();
  clearLayerCache();
  clearGeometryCaches();
});

function makeCanvas(width = viewport.width, height = viewport.height) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  return { canvas, ctx };
}

function samePixels(a: Uint8ClampedArray | Buffer, b: Uint8ClampedArray | Buffer): boolean {
  return Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}

function maxChannelDiff(a: Uint8ClampedArray | Buffer, b: Uint8ClampedArray | Buffer): number {
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff = Math.max(diff, Math.abs(a[i]! - b[i]!));
  }
  return diff;
}

function pixels(ctx: CanvasRenderingContext2D): Uint8ClampedArray {
  return ctx.getImageData(0, 0, viewport.width, viewport.height).data;
}

function renderRouteFrame(points: LonLat[], progress: number, cam = camera): Uint8ClampedArray {
  const { ctx } = makeCanvas();
  const frame = new Frame(ctx, { ...viewport, time: 0, camera: cam });
  frame.clear('#0b1020');
  drawRoute(frame, { points, progress, color: '#58d5ff', width: 6, head: true });
  return pixels(ctx);
}

function renderTrackFrame(points: LonLat[], progress: number, cam = camera): Uint8ClampedArray {
  const { ctx } = makeCanvas();
  const frame = new Frame(ctx, { ...viewport, time: 0, camera: cam });
  frame.clear('#0b1020');
  drawTrack(frame, {
    points,
    progress,
    color: '#00A4E3',
    width: 10,
    casing: { color: '#ffffff', width: 16 },
    ties: true,
    tieSpacing: 100,
    glow: true,
  });
  return pixels(ctx);
}

describe('Path2D cache', () => {
  test('reuses paths, evicts the oldest entry, and clears', () => {
    const cache = new Path2DCache(2);
    let builds = 0;
    const build = () => {
      builds++;
      return polylinePath([
        [0, 0],
        [10, 10],
      ]);
    };
    const a = cache.get('a', build);
    const b = cache.get('b', build);
    expect(cache.get('a', build)).toBe(a);
    expect(builds).toBe(2);
    cache.get('c', build);
    expect(cache.size).toBe(2);
    expect(cache.get('b', build)).not.toBe(b);
    expect(builds).toBe(4);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe('Path2D builders', () => {
  test('builds polyline and polygon paths when Path2D is registered', () => {
    expect(
      polylinePath([
        [0, 0],
        [5, 5],
      ]),
    ).toBeDefined();
    expect(
      polygonPath([
        [
          [0, 0],
          [10, 0],
          [10, 10],
        ],
      ]),
    ).toBeDefined();
  });
});

describe('Path2D fallback', () => {
  test('returns undefined when no host platform is registered', () => {
    resetCanvasPlatform();
    try {
      expect(createPath2D()).toBeUndefined();
      expect(createOffscreenSurface(10, 10)).toBeUndefined();
      expect(polylinePath([[0, 0]])).toBeUndefined();
      expect(polygonPath([[[0, 0]]])).toBeUndefined();
    } finally {
      registerHostPlatform();
    }
  });
});

describe('gradient and pattern caches', () => {
  const stops = [
    { offset: 0, color: '#000000' },
    { offset: 1, color: '#ffffff' },
  ];

  test('reuses gradients per context and invalidates on spec change', () => {
    const { ctx } = makeCanvas(100, 100);
    const linear = { from: [0, 0] as [number, number], to: [100, 0] as [number, number], stops };
    const first = cachedLinearGradient(ctx, linear);
    expect(cachedLinearGradient(ctx, linear)).toBe(first);
    expect(cachedLinearGradient(ctx, { ...linear, to: [0, 100] })).not.toBe(first);
    const radial = {
      from: [50, 50] as [number, number],
      innerRadius: 0,
      to: [50, 50] as [number, number],
      outerRadius: 40,
      stops,
    };
    const radialFirst = cachedRadialGradient(ctx, radial);
    expect(cachedRadialGradient(ctx, radial)).toBe(radialFirst);
    clearStyleCaches();
    expect(cachedLinearGradient(ctx, linear)).not.toBe(first);
  });

  test('reuses patterns keyed by source and repetition', () => {
    const { ctx } = makeCanvas(100, 100);
    const tile = createCanvas(8, 8) as unknown as CanvasImageSource;
    const pattern = cachedPattern(ctx, tile, 'repeat');
    expect(pattern).not.toBeNull();
    expect(cachedPattern(ctx, tile, 'repeat')).toBe(pattern);
    expect(cachedPattern(ctx, tile, 'no-repeat')).not.toBe(pattern);
  });
});

describe('route geometry cache', () => {
  test('repeats identical output and invalidates on camera, data, and progress', () => {
    const first = renderRouteFrame(route, 1);
    expect(samePixels(renderRouteFrame(route, 1), first)).toBe(true);
    const moved = { ...camera, x: camera.x + 0.05, zoom: camera.zoom * 1.2 };
    const movedPixels = renderRouteFrame(route, 1, moved);
    expect(samePixels(movedPixels, first)).toBe(false);
    clearGeometryCaches();
    expect(samePixels(renderRouteFrame(route, 1, moved), movedPixels)).toBe(true);
    const other: LonLat[] = [
      [-10, 5],
      [0, -2],
      [10, 3],
    ];
    const otherPixels = renderRouteFrame(other, 1);
    clearGeometryCaches();
    expect(samePixels(renderRouteFrame(other, 1), otherPixels)).toBe(true);
    const partial = renderRouteFrame(route, 0.5);
    clearGeometryCaches();
    expect(samePixels(renderRouteFrame(route, 0.5), partial)).toBe(true);
  });
});

describe('track geometry cache', () => {
  test('matches fallback tracing and invalidates on camera change', () => {
    const cached = renderTrackFrame(track, 1);
    expect(samePixels(renderTrackFrame(track, 1), cached)).toBe(true);
    const moved = { ...camera, x: camera.x - 0.04, zoom: camera.zoom * 1.2 };
    const movedPixels = renderTrackFrame(track, 1, moved);
    expect(samePixels(movedPixels, cached)).toBe(false);
    clearGeometryCaches();
    expect(samePixels(renderTrackFrame(track, 1, moved), movedPixels)).toBe(true);
    resetCanvasPlatform();
    try {
      expect(samePixels(renderTrackFrame(track, 1), cached)).toBe(true);
      expect(samePixels(renderTrackFrame(track, 0.4), renderTrackFrame(track, 0.4))).toBe(true);
    } finally {
      registerHostPlatform();
    }
  });
});

function drawLayerContent(layer: Frame): void {
  layer.circle([80, 60], 30, { fill: '#58d5ff' });
  layer.rect([120, 40, 80, 50], { fill: '#ffcf5c' });
  layer.text('Layer', 130, 120, 24);
}

function renderLayerDirect(): Uint8ClampedArray {
  const { ctx } = makeCanvas();
  const frame = new Frame(ctx, { ...viewport, time: 0, camera });
  frame.clear('#0b1020');
  drawLayerContent(frame);
  return pixels(ctx);
}

function layerFrame(cam = camera, width = viewport.width): Frame {
  const { ctx } = makeCanvas(width, viewport.height);
  return new Frame(ctx, { width, height: viewport.height, time: 0, camera: cam });
}

describe('static layer cache', () => {
  test('draws directly on the first frame, then blits an identical cached layer', () => {
    clearLayerCache();
    let draws = 0;
    const draw = (layer: Frame) => {
      draws++;
      drawLayerContent(layer);
    };
    const first = layerFrame();
    first.clear('#0b1020');
    expect(drawCachedLayer(first, 'layer', {}, draw)).toBe(false);
    drawLayerContent(first);
    const second = layerFrame();
    second.clear('#0b1020');
    expect(drawCachedLayer(second, 'layer', {}, draw)).toBe(true);
    expect(draws).toBe(1);
    expect(maxChannelDiff(pixels(second.ctx), renderLayerDirect())).toBeLessThanOrEqual(1);
    const third = layerFrame();
    third.clear('#0b1020');
    expect(drawCachedLayer(third, 'layer', {}, draw)).toBe(true);
    expect(draws).toBe(1);
  });
});

describe('static layer cache invalidation', () => {
  test('invalidates on camera, key, and viewport changes', () => {
    clearLayerCache();
    let draws = 0;
    const draw = (layer: Frame) => {
      draws++;
      drawLayerContent(layer);
    };
    expect(drawCachedLayer(layerFrame(), 'invalidate', {}, draw)).toBe(false);
    expect(drawCachedLayer(layerFrame(), 'invalidate', {}, draw)).toBe(true);
    expect(draws).toBe(1);
    const moved = { ...camera, x: camera.x + 50 };
    expect(drawCachedLayer(layerFrame(moved), 'invalidate', {}, draw)).toBe(false);
    expect(drawCachedLayer(layerFrame(moved), 'invalidate', {}, draw)).toBe(true);
    expect(draws).toBe(2);
    expect(drawCachedLayer(layerFrame(moved), 'other-key', {}, draw)).toBe(false);
    expect(drawCachedLayer(layerFrame(moved, 400), 'invalidate', {}, draw)).toBe(false);
    expect(layerCacheSize()).toBeGreaterThan(0);
    clearLayerCache('invalidate');
    expect(drawCachedLayer(layerFrame(moved), 'invalidate', {}, draw)).toBe(false);
  });

  test('reuses a slow-moving camera within tolerance and invalidates beyond it', () => {
    clearLayerCache();
    let draws = 0;
    const draw = (layer: Frame) => {
      draws++;
      drawLayerContent(layer);
    };
    const at = (dx: number) => layerFrame({ ...camera, x: camera.x + dx });
    expect(drawCachedLayer(at(0), 'tolerance', { tolerance: 2 }, draw)).toBe(false);
    expect(drawCachedLayer(at(0), 'tolerance', { tolerance: 2 }, draw)).toBe(true);
    expect(drawCachedLayer(at(0.002), 'tolerance', { tolerance: 2 }, draw)).toBe(true);
    expect(draws).toBe(1);
    expect(drawCachedLayer(at(0.02), 'tolerance', { tolerance: 2 }, draw)).toBe(false);
    expect(draws).toBe(1);
  });
});

describe('camera-tracking layer cache', () => {
  test('blits a moving camera from the baked surface without re-rendering', () => {
    clearLayerCache();
    let draws = 0;
    const draw = (layer: Frame) => {
      draws++;
      drawLayerContent(layer);
    };
    const at = (cam: typeof camera) => {
      const frame = layerFrame(cam);
      frame.clear('#0b1020');
      return frame;
    };
    const moved = { ...camera, x: camera.x + 5 / camera.zoom };
    expect(drawCachedLayer(at(camera), 'track', { track: true }, draw)).toBe(true);
    expect(draws).toBe(1);
    expect(drawCachedLayer(at(moved), 'track', { track: true }, draw)).toBe(true);
    expect(draws).toBe(1);
    expect(drawCachedLayer(at(moved), 'track', { track: true }, draw)).toBe(true);
  });
});

describe('camera re-baking', () => {
  test('re-bakes when the pan leaves the overscan or the zoom outgrows maxUpscale', () => {
    clearLayerCache();
    let draws = 0;
    const draw = (layer: Frame) => {
      draws++;
      drawLayerContent(layer);
    };
    const at = (cam: typeof camera) => layerFrame(cam);
    expect(drawCachedLayer(at(camera), 'rebake', { track: true }, draw)).toBe(true);
    expect(drawCachedLayer(at(camera), 'rebake', { track: true }, draw)).toBe(true);
    expect(draws).toBe(1);
    const far = { ...camera, x: camera.x + 10 };
    expect(drawCachedLayer(at(far), 'rebake', { track: true }, draw)).toBe(true);
    expect(draws).toBe(2);
    const zoomed = { ...camera, zoom: camera.zoom * 1.5 };
    expect(drawCachedLayer(at(zoomed), 'rebake', { track: true }, draw)).toBe(false);
    expect(drawCachedLayer(at(zoomed), 'rebake', { track: true }, draw)).toBe(true);
    expect(draws).toBe(3);
  });
});

describe('fast-moving camera tracking', () => {
  test('returns false (caller draws directly) while moving, then re-bakes when the camera holds', () => {
    clearLayerCache();
    let draws = 0;
    const draw = (layer: Frame) => {
      draws++;
      drawLayerContent(layer);
    };
    const at = (cam: typeof camera) => layerFrame(cam);
    expect(drawCachedLayer(at(camera), 'fast', { track: true }, draw)).toBe(true);
    expect(draws).toBe(1);
    const moved = { ...camera, x: camera.x + 10 };
    expect(drawCachedLayer(at(moved), 'fast', { track: true }, draw)).toBe(false);
    expect(drawCachedLayer(at(moved), 'fast', { track: true }, draw)).toBe(true);
    expect(draws).toBe(2);
  });
});

describe('static layer cache fallback', () => {
  test('returns false when no offscreen canvas is available', () => {
    clearLayerCache();
    resetCanvasPlatform();
    try {
      const { ctx } = createMockCtx();
      const frame = new Frame(ctx, { ...viewport, time: 0, camera });
      expect(drawCachedLayer(frame, 'mock', {}, () => {})).toBe(false);
      expect(drawCachedLayer(frame, 'mock', {}, () => {})).toBe(false);
    } finally {
      registerHostPlatform();
    }
  });
});

describe('Frame.child', () => {
  test('shares size, time, theme, markers, and camera on a new context', () => {
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, {
      ...viewport,
      time: 2.5,
      markers: { cue: 1 },
      theme: { accent: '#ff0000' },
      camera: { x: 1, y: 2, zoom: 3, rotation: 0 },
    });
    const { ctx: childCtx } = createMockCtx();
    const child = frame.child(childCtx);
    expect(child.ctx).toBe(childCtx);
    expect(child.width).toBe(viewport.width);
    expect(child.height).toBe(viewport.height);
    expect(child.time).toBe(2.5);
    expect(child.theme.accent).toBe('#ff0000');
    expect(child.markers).toEqual({ cue: 1 });
    expect(child.camera).toEqual(frame.camera);
  });
});

describe('platform registration', () => {
  test('registerCanvasPlatform merges hooks and reset clears them', () => {
    resetCanvasPlatform();
    try {
      registerCanvasPlatform({ Path2D: undefined });
      expect(createPath2D()).toBeUndefined();
      registerCanvasPlatform({ createCanvas: () => undefined as never });
      expect(createOffscreenSurface(1, 1)).toBeUndefined();
    } finally {
      registerHostPlatform();
    }
  });
});
