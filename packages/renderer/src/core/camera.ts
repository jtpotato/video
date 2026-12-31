/** @layout Camera type, keyframe interpolation, and world/screen transforms */

import { type BBox, type GeoBounds, lonLatToBounds } from '../map/projection.ts';
import { clamp01, type Easing, type Keyframe, lerp, MOTION_EASE, tween } from './animation.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

export type Vec2 = [number, number];
export interface Size {
  width: number;
  height: number;
}
export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
}

export const identityCamera: Camera = { x: 0, y: 0, zoom: 1, rotation: 0 };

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

export function screenToWorld(point: Vec2, camera: Camera, viewport: Size): Vec2 {
  const px = (point[0] - viewport.width / 2) / camera.zoom;
  const py = (point[1] - viewport.height / 2) / camera.zoom;
  const cos = Math.cos(-camera.rotation);
  const sin = Math.sin(-camera.rotation);
  return [camera.x + px * cos - py * sin, camera.y + px * sin + py * cos];
}

export function applyCamera(ctx: CanvasRenderingContext2D, camera: Camera, viewport: Size): void {
  ctx.translate(viewport.width / 2, viewport.height / 2);
  if (camera.rotation !== 0) {
    ctx.rotate(camera.rotation);
  }
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);
}

const PRECISION_COORD_LIMIT = 2 ** 21;
const ORIGIN_CELL_PIXELS = 2 ** 16;

function boundsReach(bounds: Bounds | null): number {
  if (!bounds) {
    return 0;
  }
  return Math.max(
    Math.abs(bounds.minX),
    Math.abs(bounds.maxX),
    Math.abs(bounds.minY),
    Math.abs(bounds.maxY),
  );
}

export function cameraNeedsPrecision(camera: Camera, bounds: Bounds | null = null): boolean {
  const reach = Math.max(Math.abs(camera.x), Math.abs(camera.y), boundsReach(bounds));
  return reach * Math.abs(camera.zoom) > PRECISION_COORD_LIMIT;
}

export function cameraOrigin(camera: Camera): Vec2 {
  const octave = Math.floor(Math.log2(Math.max(Math.abs(camera.zoom), 1e-6)));
  const cell = ORIGIN_CELL_PIXELS / 2 ** octave;
  return [Math.floor(camera.x / cell) * cell, Math.floor(camera.y / cell) * cell];
}

export function applyCameraOrigin(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  viewport: Size,
  origin: Vec2,
): void {
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  const zoom = camera.zoom;
  const dx = origin[0] - camera.x;
  const dy = origin[1] - camera.y;
  ctx.transform(
    zoom * cos,
    zoom * sin,
    -zoom * sin,
    zoom * cos,
    viewport.width / 2 + zoom * (dx * cos - dy * sin),
    viewport.height / 2 + zoom * (dx * sin + dy * cos),
  );
}

const MAP_SCALE_REFERENCE_ZOOM = 480;
const MAP_SCALE_EXPONENT = 0.35;
const MAP_SCALE_MIN = 0.62;
const MAP_SCALE_MAX = 1.1;

export function mapScale(camera: Camera): number {
  const raw = (Math.max(camera.zoom, 1e-6) / MAP_SCALE_REFERENCE_ZOOM) ** MAP_SCALE_EXPONENT;
  return Math.min(MAP_SCALE_MAX, Math.max(MAP_SCALE_MIN, raw));
}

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

export type CameraValue = Partial<Camera> | GeoBounds;

export type CameraKeyframe = Keyframe<Partial<Camera>>;

export type CameraKey = CameraKeyframe | [at: number, value: CameraValue, ease?: Easing];

export type CameraTimedKey<K extends string = string> =
  | { at: TimeRef<K>; value: CameraValue; ease?: Easing }
  | [at: TimeRef<K>, value: CameraValue, ease?: Easing];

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
