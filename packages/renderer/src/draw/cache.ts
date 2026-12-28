/** @layout Cached gradients, patterns, and Path2D geometry */

import type { Camera, Vec2 } from '../core/camera.ts';
import { createPath2D } from '../core/platform.ts';

/** One color stop in a cached gradient. */
export interface GradientStop {
  /** Position along the gradient in 0..1. */
  offset: number;
  /** CSS color at this stop. */
  color: string;
}

/** Linear gradient definition used as a cache key. */
export interface LinearGradientOptions {
  /** Start point `[x0, y0]` in canvas pixels. */
  from: Vec2;
  /** End point `[x1, y1]` in canvas pixels. */
  to: Vec2;
  /** Color stops in order. */
  stops: readonly GradientStop[];
}

/** Radial gradient definition used as a cache key. */
export interface RadialGradientOptions {
  /** Inner circle center `[x0, y0]` in canvas pixels. */
  from: Vec2;
  /** Inner circle radius in pixels. */
  innerRadius: number;
  /** Outer circle center `[x1, y1]` in canvas pixels. */
  to: Vec2;
  /** Outer circle radius in pixels. */
  outerRadius: number;
  /** Color stops in order. */
  stops: readonly GradientStop[];
}

let gradientCaches = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasGradient>>();
let patternCaches = new WeakMap<
  CanvasRenderingContext2D,
  WeakMap<object, Map<string, CanvasPattern>>
>();

function stopsKey(stops: readonly GradientStop[]): string {
  return stops.map((stop) => `${stop.offset}:${stop.color}`).join(';');
}

function addStops(gradient: CanvasGradient, stops: readonly GradientStop[]): CanvasGradient {
  for (const stop of stops) {
    gradient.addColorStop(stop.offset, stop.color);
  }
  return gradient;
}

function cachedGradient(
  ctx: CanvasRenderingContext2D,
  key: string,
  build: () => CanvasGradient,
): CanvasGradient {
  let cache = gradientCaches.get(ctx);
  if (!cache) {
    cache = new Map();
    gradientCaches.set(ctx, cache);
  }
  const hit = cache.get(key);
  if (hit) {
    return hit;
  }
  const gradient = build();
  cache.set(key, gradient);
  return gradient;
}

/**
 * Return a cached linear gradient for `ctx`; repeated frames reuse the same object.
 *
 * @param ctx Canvas2D context the gradient belongs to.
 * @param options Gradient endpoints and color stops.
 */
export function cachedLinearGradient(
  ctx: CanvasRenderingContext2D,
  options: LinearGradientOptions,
): CanvasGradient {
  const { from, to, stops } = options;
  const key = `L|${from[0]},${from[1]},${to[0]},${to[1]}|${stopsKey(stops)}`;
  return cachedGradient(ctx, key, () =>
    addStops(ctx.createLinearGradient(from[0], from[1], to[0], to[1]), stops),
  );
}

/**
 * Return a cached radial gradient for `ctx`; repeated frames reuse the same object.
 *
 * @param ctx Canvas2D context the gradient belongs to.
 * @param options Gradient circles and color stops.
 */
export function cachedRadialGradient(
  ctx: CanvasRenderingContext2D,
  options: RadialGradientOptions,
): CanvasGradient {
  const { from, innerRadius, to, outerRadius, stops } = options;
  const key = `R|${from[0]},${from[1]},${innerRadius},${to[0]},${to[1]},${outerRadius}|${stopsKey(stops)}`;
  return cachedGradient(ctx, key, () =>
    addStops(
      ctx.createRadialGradient(from[0], from[1], innerRadius, to[0], to[1], outerRadius),
      stops,
    ),
  );
}

/**
 * Return a cached pattern for `ctx` keyed by the source image and repetition.
 *
 * @param ctx Canvas2D context the pattern belongs to.
 * @param source Image, canvas, or video used as the pattern tile.
 * @param repetition Tiling mode (default `'repeat'`).
 */
export function cachedPattern(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  repetition: string = 'repeat',
): CanvasPattern | null {
  let bySource = patternCaches.get(ctx);
  if (!bySource) {
    bySource = new WeakMap();
    patternCaches.set(ctx, bySource);
  }
  let byKey = bySource.get(source as unknown as object);
  if (!byKey) {
    byKey = new Map();
    bySource.set(source as unknown as object, byKey);
  }
  const hit = byKey.get(repetition);
  if (hit) {
    return hit;
  }
  const pattern = ctx.createPattern(source, repetition);
  if (pattern) {
    byKey.set(repetition, pattern);
  }
  return pattern;
}

/** Drop all cached gradients and patterns (e.g. after changing a source image). */
export function clearStyleCaches(): void {
  gradientCaches = new WeakMap();
  patternCaches = new WeakMap();
}

const dataIds = new WeakMap<object, number>();
let nextDataId = 1;

/**
 * Stable numeric id for an input object (array, GeoJSON, style) used in cache keys.
 *
 * @param value Object to identify.
 */
export function dataId(value: object): number {
  let id = dataIds.get(value);
  if (id === undefined) {
    id = nextDataId++;
    dataIds.set(value, id);
  }
  return id;
}

/**
 * Cache key for a camera and viewport; identical cameras produce identical keys.
 *
 * @param camera Camera state.
 * @param width Viewport width in pixels.
 * @param height Viewport height in pixels.
 */
export function cameraKey(camera: Camera, width: number, height: number): string {
  return `${camera.x},${camera.y},${camera.zoom},${camera.rotation},${width},${height}`;
}

/** Bounded LRU cache of `Path2D` objects keyed by data, camera, and progress. */
export class Path2DCache {
  private readonly entries = new Map<string, Path2D>();
  private readonly limit: number;

  /**
   * @param limit Maximum entries retained (default 16).
   */
  constructor(limit = 16) {
    this.limit = Math.max(1, limit);
  }

  /** Number of cached paths. */
  get size(): number {
    return this.entries.size;
  }

  /**
   * Return the cached path for `key`, building and storing it on a miss.
   *
   * @param key Cache key identifying the geometry and camera.
   * @param build Builder returning a path, or `undefined` when Path2D is unavailable.
   */
  get(key: string, build: () => Path2D | undefined): Path2D | undefined {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const path = build();
    if (!path) {
      return undefined;
    }
    this.entries.set(key, path);
    if (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
      }
    }
    return path;
  }

  /** Drop every cached path. */
  clear(): void {
    this.entries.clear();
  }
}

/**
 * Build a `Path2D` for an open polyline, or `undefined` when Path2D is unavailable.
 *
 * @param points Ordered points in pixels.
 */
export function polylinePath(points: readonly Vec2[]): Path2D | undefined {
  const path = createPath2D();
  if (!path || points.length === 0) {
    return path;
  }
  path.moveTo(points[0]![0], points[0]![1]);
  for (let i = 1; i < points.length; i++) {
    path.lineTo(points[i]![0], points[i]![1]);
  }
  return path;
}

/**
 * Build a `Path2D` for closed polygon rings, or `undefined` when Path2D is unavailable.
 *
 * @param rings Polygon rings in pixels (first outer, rest holes).
 */
export function polygonPath(rings: readonly (readonly Vec2[])[]): Path2D | undefined {
  const path = createPath2D();
  if (!path) {
    return undefined;
  }
  for (const ring of rings) {
    if (ring.length === 0) {
      continue;
    }
    path.moveTo(ring[0]![0], ring[0]![1]);
    for (let i = 1; i < ring.length; i++) {
      path.lineTo(ring[i]![0], ring[i]![1]);
    }
    path.closePath();
  }
  return path;
}
