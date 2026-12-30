/** @layout Cached gradients, patterns, and Path2D geometry */

import type { Camera, Vec2 } from '../core/camera.ts';
import { createPath2D } from '../core/platform.ts';

export interface GradientStop {
  offset: number;
  color: string;
}

export interface LinearGradientOptions {
  from: Vec2;
  to: Vec2;
  stops: readonly GradientStop[];
}

export interface RadialGradientOptions {
  from: Vec2;
  innerRadius: number;
  to: Vec2;
  outerRadius: number;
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

export function clearStyleCaches(): void {
  gradientCaches = new WeakMap();
  patternCaches = new WeakMap();
}

const dataIds = new WeakMap<object, number>();
let nextDataId = 1;

export function dataId(value: object): number {
  let id = dataIds.get(value);
  if (id === undefined) {
    id = nextDataId++;
    dataIds.set(value, id);
  }
  return id;
}

export function cameraKey(camera: Camera, width: number, height: number): string {
  return `${camera.x},${camera.y},${camera.zoom},${camera.rotation},${width},${height}`;
}

export class Path2DCache {
  private readonly entries = new Map<string, Path2D>();
  private readonly limit: number;

  constructor(limit = 16) {
    this.limit = Math.max(1, limit);
  }

  get size(): number {
    return this.entries.size;
  }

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

  clear(): void {
    this.entries.clear();
  }
}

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
