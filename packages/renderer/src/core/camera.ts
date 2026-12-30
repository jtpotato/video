/** @layout Camera type, keyframe interpolation, and world/screen transforms */

import { type BBox, type GeoBounds, lonLatToBounds } from '../map/projection.ts';
import { clamp01, type Easing, type Keyframe, lerp, MOTION_EASE, tween } from './animation.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

/** A 2D point or vector `[x, y]` in world or screen pixels. */
export type Vec2 = [number, number];
/** Viewport or canvas size in pixels. */
export interface Size {
  /** Width in pixels. */
  width: number;
  /** Height in pixels. */
  height: number;
}
/** Axis-aligned world-space bounding box. */
export interface Bounds {
  /** Minimum world x. */
  minX: number;
  /** Minimum world y. */
  minY: number;
  /** Maximum world x. */
  maxX: number;
  /** Maximum world y. */
  maxY: number;
}

/** World-space camera: `(x, y)` is the world point at the center of the screen. */
export interface Camera {
  /** World x coordinate at the center of the screen. */
  x: number;
  /** World y coordinate at the center of the screen. */
  y: number;
  /** Screen pixels per world unit. */
  zoom: number;
  /** Clockwise rotation in radians. */
  rotation: number;
}

/** Identity camera centered at the world origin with zoom 1 and no rotation. */
export const identityCamera: Camera = { x: 0, y: 0, zoom: 1, rotation: 0 };

/** Project a world-space point to screen pixels under `camera` and `viewport`. */
export function worldToScreen(point: Vec2, camera: Camera, viewport: Size): Vec2 {
  const dx = point[0] - camera.x;
  const dy = point[1] - camera.y;
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  return [
    viewport.width / 2 + camera.zoom * (dx * cos - dy * sin),
    viewport.height / 2 + camera.zoom * (dx * sin + dy * cos),
  ];
}

/** Unproject a screen-pixel point to world coordinates under `camera` and `viewport`. */
export function screenToWorld(point: Vec2, camera: Camera, viewport: Size): Vec2 {
  const px = (point[0] - viewport.width / 2) / camera.zoom;
  const py = (point[1] - viewport.height / 2) / camera.zoom;
  const cos = Math.cos(-camera.rotation);
  const sin = Math.sin(-camera.rotation);
  return [camera.x + px * cos - py * sin, camera.y + px * sin + py * cos];
}

/** Apply a camera transform to a Canvas2D context (call inside save/restore). */
export function applyCamera(ctx: CanvasRenderingContext2D, camera: Camera, viewport: Size): void {
  ctx.translate(viewport.width / 2, viewport.height / 2);
  if (camera.rotation !== 0) {
    ctx.rotate(camera.rotation);
  }
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);
}

const MAP_SCALE_REFERENCE_ZOOM = 480;
const MAP_SCALE_EXPONENT = 0.35;
const MAP_SCALE_MIN = 0.62;
const MAP_SCALE_MAX = 1.1;

/**
 * Scale factor for world-anchored map sprites and labels at `camera.zoom`.
 *
 * Grows gently as the camera zooms in and shrinks as it zooms out, clamped so
 * markers stay legible on wide views without turning into giant slabs up close.
 *
 * @param camera Camera whose zoom drives the scale.
 */
export function mapScale(camera: Camera): number {
  const raw = (Math.max(camera.zoom, 1e-6) / MAP_SCALE_REFERENCE_ZOOM) ** MAP_SCALE_EXPONENT;
  return Math.min(MAP_SCALE_MAX, Math.max(MAP_SCALE_MIN, raw));
}

/** Interpolate between two cameras; zoom interpolates geometrically. */
export function lerpCamera(a: Camera, b: Camera, t: number): Camera {
  // Interpolating zoom geometrically avoids jarring speed changes on map zooms.
  const zoom = Math.exp(
    lerp(Math.log(Math.max(1e-6, a.zoom)), Math.log(Math.max(1e-6, b.zoom)), t),
  );
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    zoom,
    rotation: lerp(a.rotation, b.rotation, t),
  };
}

/** A partial camera or geographic bounds (`BBox` tuple or object form) to fit. */
export type CameraValue = Partial<Camera> | GeoBounds;

/** A full numeric camera keyframe `{ at, value, ease? }`. */
export type CameraKeyframe = Keyframe<Partial<Camera>>;

/** Compact numeric `[at, value, ease?]` camera keyframe, or the `{ at, value, ease? }` form. */
export type CameraKey = CameraKeyframe | [at: number, value: CameraValue, ease?: Easing];

/**
 * Camera key whose `at` is seconds, a marker name, or `[name, offset]`:
 * `[at, value, ease?]` or `{ at, value, ease? }`. Resolve references with
 * `resolveCameraTimedKeys()` before passing numeric keys to `cameraKeyframes()`;
 * `video({ camera })` resolves them automatically against `video.markers`.
 */
export type CameraTimedKey<K extends string = string> =
  | { at: TimeRef<K>; value: CameraValue; ease?: Easing }
  | [at: TimeRef<K>, value: CameraValue, ease?: Easing];

/**
 * Resolve timeline marker names and relative references in 2D camera keys into numeric times.
 *
 * Throws a clear error listing available markers when a name is unknown.
 *
 * @param keys Keys whose `at` may be a marker name or `[name, offset]` reference.
 * @param markers Marker source (`timeline()` result or plain map).
 * @param context Optional owner name shown in the error (e.g. the video name).
 */
export function resolveCameraTimedKeys<K extends string = string>(
  keys: readonly CameraTimedKey<K>[],
  markers: MarkerSource = {},
  context?: string,
): CameraKey[] {
  return keys.map((key) => {
    const [at, value, ease] = Array.isArray(key) ? key : [key.at, key.value, key.ease];
    if (typeof at === 'number') {
      return [at, value, ease] as CameraKey;
    }
    return [resolveMarkerTime(at, markers, context), value, ease] as CameraKey;
  });
}

function bboxCamera(box: BBox, viewport: Size): Camera {
  return fitBounds(
    lonLatToBounds({ west: box[0]!, south: box[1]!, east: box[2]!, north: box[3]! }),
    viewport,
    box[4] ?? 0.1,
  );
}

function isBBox(value: CameraValue): value is BBox {
  return Array.isArray(value);
}

function resolveCameraValue(value: CameraValue, viewport: Size): Partial<Camera> {
  if (isBBox(value)) {
    return bboxCamera(value, viewport);
  }
  if ('west' in value) {
    return fitBounds(lonLatToBounds(value), viewport, value.padding ?? 0.1);
  }
  return value;
}

function resolveKeys(frames: CameraKey[], viewport: Size, defaultEase: Easing): Keyframe<Camera>[] {
  const full: Keyframe<Camera>[] = [];
  let current: Camera = { ...identityCamera };
  for (const key of frames) {
    const [at, value, ease] = Array.isArray(key) ? key : [key.at, key.value, key.ease];
    current = { ...current, ...resolveCameraValue(value, viewport) };
    full.push({ at, value: { ...current }, ease: ease ?? defaultEase });
  }
  return full.sort((a, b) => a.at - b.at);
}

/**
 * Smoothly move a camera through a list of keyframes as a pure function of time.
 *
 * Each key's value can be a partial `Camera`, a `{ west, south, east, north, padding? }`
 * geographic bounds object, or a `[west, south, east, north, padding?]` bbox. Partial
 * cameras inherit unspecified fields from the previous key.
 *
 * Keys use numeric `at` times; resolve marker names with `resolveCameraTimedKeys()`
 * first (or pass marker-named keys to `video({ camera })`, which does this for you).
 *
 * @param time Current time in seconds.
 * @param frames Numeric camera keys in `[at, value, ease?]` or `{ at, value, ease? }` form.
 * @param defaultEase Easing used when a key omits `ease` (default `MOTION_EASE` = `easeInOutCubic`).
 * @param viewport Viewport used to fit geographic bounds (default 1920×1080).
 */
export function cameraKeyframes(
  time: number,
  frames: CameraKey[],
  defaultEase: Easing = MOTION_EASE,
  viewport: Size = { width: 1920, height: 1080 },
): Camera {
  if (frames.length === 0) {
    return { ...identityCamera };
  }
  const full = resolveKeys(frames, viewport, defaultEase);
  if (time <= full[0]!.at) {
    return { ...full[0]!.value };
  }
  for (let i = 1; i < full.length; i++) {
    const prev = full[i - 1]!;
    const next = full[i]!;
    if (time <= next.at) {
      const k = tween(time, prev.at, next.at - prev.at, next.ease);
      return lerpCamera(prev.value, next.value, k);
    }
  }
  return { ...full[full.length - 1]!.value };
}

/**
 * Camera that centers and fits a world-space bounding box inside the viewport.
 *
 * @param bounds World-space bounds to fit.
 * @param viewport Viewport size in pixels.
 * @param padding Fraction of the viewport kept as margin on each side (default 0.1).
 */
export function fitBounds(bounds: Bounds, viewport: Size, padding = 0.1): Camera {
  const width = Math.max(1e-6, bounds.maxX - bounds.minX);
  const height = Math.max(1e-6, bounds.maxY - bounds.minY);
  const factor = 1 - clamp01(padding) * 2;
  const zoom = Math.min((viewport.width * factor) / width, (viewport.height * factor) / height);
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
    zoom,
    rotation: 0,
  };
}
