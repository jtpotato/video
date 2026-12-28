/** @layout Perspective 3D camera, keyframe interpolation, and projection */

import {
  type LonLat,
  type LonLatBounds,
  lonLatToBounds,
  lonLatToWorld,
  worldToLonLat,
  worldUnitsPerMetre,
} from '../map/projection.ts';
import { clamp01, easeInOutCubic, type Easing, type Keyframe, lerp, tween } from './animation.ts';
import type { BBox, Size, Vec2 } from './camera.ts';
import { resolveMarkerTime } from './timeline.ts';

/** A 3D world point `[x, y, z]` in Web Mercator world pixels with `z` pointing up. */
export type Vec3 = [number, number, number];

/** Default vertical field of view in degrees for a 3D camera. */
export const DEFAULT_FOV_3D = 45;

const MAX_PITCH = 89;
const DEG = Math.PI / 180;

/**
 * Perspective 3D camera that orbits a ground target.
 *
 * The camera sits above the target point and looks down at `pitch` degrees from
 * straight-down (0 = top-down map, 45–60 = classic oblique map view, 90 = horizon).
 * `zoom` stays in the same units as the 2D `Camera.zoom`: screen pixels per world
 * unit at the target. `heading` rotates the view clockwise from north-up.
 */
export interface Camera3D {
  /** Target longitude in degrees at the center of the view. */
  lon: number;
  /** Target latitude in degrees at the center of the view. */
  lat: number;
  /** Screen pixels per world unit at the target plane. */
  zoom: number;
  /** Tilt from straight-down in degrees (0 = top-down, clamped to 0..89 by projection). */
  pitch: number;
  /** Compass heading in degrees clockwise from north (0 = north up). */
  heading: number;
  /** Vertical field of view in degrees (default 45; wider = stronger perspective). */
  fov: number;
}

/** Identity 3D camera: centered on 0,0 looking straight down with zoom 1. */
export const identityCamera3D: Camera3D = {
  lon: 0,
  lat: 0,
  zoom: 1,
  pitch: 0,
  heading: 0,
  fov: DEFAULT_FOV_3D,
};

/**
 * Create a full `Camera3D` from partial overrides, filling missing fields from the identity.
 *
 * @param overrides Partial camera fields.
 */
export function createCamera3D(overrides: Partial<Camera3D> = {}): Camera3D {
  return { ...identityCamera3D, ...overrides };
}

/** Raised region (or point) with elevation in metres. */
export type Elevation = number;

/**
 * Convert lon/lat plus elevation in metres into a 3D world point.
 *
 * @param location Location `[lon, lat]` in degrees.
 * @param elevation Elevation above ground in metres (default 0).
 */
export function locationToWorld3D(location: LonLat, elevation: Elevation = 0): Vec3 {
  const [x, y] = lonLatToWorld(location);
  return [x, y, elevation * worldUnitsPerMetre(location[1])];
}

/** Projected 3D point: screen pixels, camera-space depth, and visibility. */
export interface Projection3D {
  /** Screen x in pixels (NaN when not visible). */
  x: number;
  /** Screen y in pixels (NaN when not visible). */
  y: number;
  /** Depth in front of the camera in world units (larger = farther). */
  depth: number;
  /** False when the point is at or behind the camera plane. */
  visible: boolean;
}

interface CameraBasis {
  target: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  distance: number;
  focal: number;
}

function clampPitch(pitch: number): number {
  return Math.max(0, Math.min(MAX_PITCH, pitch));
}

function cameraBasis(camera: Camera3D, viewport: Size): CameraBasis {
  const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
  const heading = camera.heading * DEG;
  const pitch = clampPitch(camera.pitch) * DEG;
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const forward: Vec3 = [sinH * sinP, -cosH * sinP, -cosP];
  const right: Vec3 = [cosH, sinH, 0];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  const fov = Math.max(1, Math.min(170, camera.fov)) * DEG;
  const focal = viewport.height / 2 / Math.tan(fov / 2);
  const distance = focal / Math.max(1e-9, camera.zoom);
  return { target: [tx, ty, 0], forward, right, up, distance, focal };
}

/**
 * Perspective-project a 3D world point onto screen pixels.
 *
 * @param point World point `[x, y, z]` in Web Mercator pixels (z up).
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 */
export function project3D(point: Vec3, camera: Camera3D, viewport: Size): Projection3D {
  const basis = cameraBasis(camera, viewport);
  const rx = point[0] - basis.target[0];
  const ry = point[1] - basis.target[1];
  const rz = point[2] - basis.target[2];
  const { forward, right, up } = basis;
  const depth = rx * forward[0] + ry * forward[1] + rz * forward[2] + basis.distance;
  if (!(depth > 1e-4)) {
    return { x: Number.NaN, y: Number.NaN, depth, visible: false };
  }
  const cx = rx * right[0] + ry * right[1] + rz * right[2];
  const cy = rx * up[0] + ry * up[1] + rz * up[2];
  const scale = basis.focal / depth;
  return {
    x: viewport.width / 2 + cx * scale,
    y: viewport.height / 2 - cy * scale,
    depth,
    visible: true,
  };
}

/** A projected 3D point filled in place by `Projector3D.project()`. */
export interface ProjectedPoint3D {
  /** Screen x in pixels (NaN when not visible). */
  x: number;
  /** Screen y in pixels (NaN when not visible). */
  y: number;
  /** Depth in front of the camera in world units (larger = farther). */
  depth: number;
}

/** Reusable perspective projector bound to one camera and viewport. */
export interface Projector3D {
  /**
   * Project a world point onto screen pixels into `out`.
   *
   * @param x World x in Web Mercator pixels.
   * @param y World y in Web Mercator pixels.
   * @param z World z (elevation) in Web Mercator pixels.
   * @param out Target receiving screen position and depth.
   * @returns `true` when the point is in front of the camera.
   */
  project(x: number, y: number, z: number, out: ProjectedPoint3D): boolean;
}

/**
 * Create a reusable perspective projector for many points sharing a camera and viewport.
 *
 * Computes the camera basis once instead of per point, and writes into a caller-owned
 * `out` object so projecting thousands of vertices allocates nothing.
 *
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 */
export function createProjector3D(camera: Camera3D, viewport: Size): Projector3D {
  const basis = cameraBasis(camera, viewport);
  const { target, forward, right, up, distance, focal } = basis;
  const halfWidth = viewport.width / 2;
  const halfHeight = viewport.height / 2;
  return {
    project(x: number, y: number, z: number, out: ProjectedPoint3D): boolean {
      const rx = x - target[0];
      const ry = y - target[1];
      const rz = z - target[2];
      const depth = rx * forward[0] + ry * forward[1] + rz * forward[2] + distance;
      if (!(depth > 1e-4)) {
        out.x = Number.NaN;
        out.y = Number.NaN;
        out.depth = depth;
        return false;
      }
      const cx = rx * right[0] + ry * right[1] + rz * right[2];
      const cy = rx * up[0] + ry * up[1] + rz * up[2];
      const scale = focal / depth;
      out.x = halfWidth + cx * scale;
      out.y = halfHeight - cy * scale;
      out.depth = depth;
      return true;
    },
  };
}

/**
 * Perspective-project a lon/lat location at an elevation onto screen pixels.
 *
 * @param location Location `[lon, lat]` in degrees.
 * @param elevation Elevation above ground in metres (default 0).
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 */
export function projectLocation3D(
  location: LonLat,
  elevation: Elevation,
  camera: Camera3D,
  viewport: Size,
): Projection3D {
  return project3D(locationToWorld3D(location, elevation), camera, viewport);
}

/**
 * Projected screen pixels per world unit at a 3D world point.
 *
 * Multiply a world-space length by this to get its screen size at that depth.
 * Returns 0 when the point is at or behind the camera plane.
 *
 * @param point World point `[x, y, z]` in Web Mercator pixels (z up).
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 */
export function projectScale3D(point: Vec3, camera: Camera3D, viewport: Size): number {
  const basis = cameraBasis(camera, viewport);
  const rx = point[0] - basis.target[0];
  const ry = point[1] - basis.target[1];
  const rz = point[2] - basis.target[2];
  const depth =
    rx * basis.forward[0] + ry * basis.forward[1] + rz * basis.forward[2] + basis.distance;
  return depth > 1e-4 ? basis.focal / depth : 0;
}

/**
 * Screen-size factor at a lon/lat anchor relative to the camera target plane.
 *
 * A component designed at a size in pixels on the target plane keeps its world size when
 * multiplied by this factor: nearer points return > 1, farther points < 1. Returns 0
 * when the anchor is at or behind the camera plane.
 *
 * @param location Location `[lon, lat]` in degrees.
 * @param elevation Elevation above ground in metres (default 0).
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 */
export function locationScale3D(
  location: LonLat,
  elevation: Elevation,
  camera: Camera3D,
  viewport: Size,
): number {
  const scale = projectScale3D(locationToWorld3D(location, elevation), camera, viewport);
  return scale > 0 ? scale / Math.max(1e-9, camera.zoom) : 0;
}

/** Partial camera, geographic bounds, or a `[w, s, e, n, padding?]` bbox to fit. */
export type Camera3DValue = Partial<Camera3D> | (LonLatBounds & { padding?: number }) | BBox;

/** A full 3D camera keyframe `{ at, value, ease? }`. */
export type Camera3DKeyframe = Keyframe<Camera3DValue> & { value: Camera3DValue };

/** Compact `[at, value, ease?]` 3D camera keyframe. */
export type Camera3DKey = Camera3DKeyframe | [at: number, value: Camera3DValue, ease?: Easing];

/** Options for fitting a 3D camera to geographic bounds. */
export interface Camera3DFitOptions {
  /** Tilt from straight-down in degrees (default 45). */
  pitch?: number;
  /** Compass heading in degrees (default 0). */
  heading?: number;
  /** Vertical field of view in degrees (default 45). */
  fov?: number;
  /** Fraction of the viewport kept as margin on each side (default 0.1). */
  padding?: number;
}

/**
 * Interpolate between two 3D cameras; zoom interpolates geometrically.
 *
 * @param a Start camera.
 * @param b End camera.
 * @param t Interpolation factor 0..1.
 */
export function lerpCamera3D(a: Camera3D, b: Camera3D, t: number): Camera3D {
  const zoom = Math.exp(
    lerp(Math.log(Math.max(1e-6, a.zoom)), Math.log(Math.max(1e-6, b.zoom)), t),
  );
  return {
    lon: lerp(a.lon, b.lon, t),
    lat: lerp(a.lat, b.lat, t),
    zoom,
    pitch: lerp(a.pitch, b.pitch, t),
    heading: lerp(a.heading, b.heading, t),
    fov: lerp(a.fov, b.fov, t),
  };
}

function projectedExtent(corners: Vec2[], camera: Camera3D, viewport: Size) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const corner of corners) {
    const projected = project3D([corner[0], corner[1], 0], camera, viewport);
    if (!projected.visible) {
      return null;
    }
    minX = Math.min(minX, projected.x);
    minY = Math.min(minY, projected.y);
    maxX = Math.max(maxX, projected.x);
    maxY = Math.max(maxY, projected.y);
  }
  return { minX, minY, maxX, maxY };
}

function shiftTarget(camera: Camera3D, dx: number, dy: number, zoom: number): Camera3D {
  const heading = camera.heading * DEG;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
  const next = worldToLonLat([
    tx + (cos * dx - sin * dy) / zoom,
    ty + (sin * dx + cos * dy) / zoom,
  ]);
  return { ...camera, lon: next[0], lat: next[1] };
}

function fitStep(camera: Camera3D, corners: Vec2[], viewport: Size, padding: number): Camera3D {
  const extent = projectedExtent(corners, camera, viewport);
  if (!extent) {
    return { ...camera, zoom: camera.zoom * 0.5 };
  }
  const factor = 1 - clamp01(padding) * 2;
  const width = Math.max(1e-3, extent.maxX - extent.minX);
  const height = Math.max(1e-3, extent.maxY - extent.minY);
  const scale = Math.min((viewport.width * factor) / width, (viewport.height * factor) / height);
  const dx = (extent.minX + extent.maxX) / 2 - viewport.width / 2;
  const dy = (extent.minY + extent.maxY) / 2 - viewport.height / 2;
  const moved = shiftTarget(camera, dx, dy, camera.zoom);
  return { ...moved, zoom: camera.zoom * scale * 0.999 };
}

function fitCorners(box: { minX: number; minY: number; maxX: number; maxY: number }): Vec2[] {
  return [
    [box.minX, box.minY],
    [box.maxX, box.minY],
    [box.maxX, box.maxY],
    [box.minX, box.maxY],
  ];
}

function initialFitCamera(
  box: { minX: number; minY: number; maxX: number; maxY: number },
  viewport: Size,
  options: Camera3DFitOptions,
): Camera3D {
  const center = worldToLonLat([(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2]);
  const factor = 1 - clamp01(options.padding ?? 0.1) * 2;
  const zoom = Math.min(
    (viewport.width * factor) / Math.max(1e-6, box.maxX - box.minX),
    (viewport.height * factor) / Math.max(1e-6, box.maxY - box.minY),
  );
  return {
    lon: center[0],
    lat: center[1],
    zoom,
    pitch: options.pitch ?? 45,
    heading: options.heading ?? 0,
    fov: options.fov ?? DEFAULT_FOV_3D,
  };
}

function refineFit(camera: Camera3D, corners: Vec2[], viewport: Size, padding: number): Camera3D {
  let current = camera;
  for (let i = 0; i < 10; i++) {
    const next = fitStep(current, corners, viewport, padding);
    const stable =
      Math.abs(next.zoom / current.zoom - 1) < 1e-3 &&
      Math.abs(next.lon - current.lon) < 1e-7 &&
      Math.abs(next.lat - current.lat) < 1e-7;
    current = next;
    if (stable) {
      break;
    }
  }
  return current;
}

/**
 * Camera that centers and fits geographic bounds in the viewport at a given tilt.
 *
 * @param bounds Geographic bounds in degrees.
 * @param viewport Viewport size in pixels.
 * @param options Pitch, heading, fov, and padding.
 */
export function fitCamera3DBounds(
  bounds: LonLatBounds,
  viewport: Size,
  options: Camera3DFitOptions = {},
): Camera3D {
  const box = lonLatToBounds(bounds);
  const initial = initialFitCamera(box, viewport, options);
  return refineFit(initial, fitCorners(box), viewport, options.padding ?? 0.1);
}

function resolveValue(value: Camera3DValue, viewport: Size, current: Camera3D): Partial<Camera3D> {
  if (Array.isArray(value)) {
    const bbox = value as BBox;
    const fitted = fitCamera3DBounds(
      { west: bbox[0], south: bbox[1], east: bbox[2], north: bbox[3] },
      viewport,
      { pitch: current.pitch, heading: current.heading, fov: current.fov, padding: bbox[4] ?? 0.1 },
    );
    return { ...fitted, pitch: current.pitch, heading: current.heading, fov: current.fov };
  }
  if ('west' in value) {
    const fitted = fitCamera3DBounds(value, viewport, {
      pitch: current.pitch,
      heading: current.heading,
      fov: current.fov,
      padding: value.padding ?? 0.1,
    });
    return { ...fitted, pitch: current.pitch, heading: current.heading, fov: current.fov };
  }
  return value;
}

function resolveKeys(
  frames: Camera3DKey[],
  viewport: Size,
  defaultEase: Easing,
): Keyframe<Camera3D>[] {
  const full: Keyframe<Camera3D>[] = [];
  let current: Camera3D = { ...identityCamera3D };
  for (const key of frames) {
    const [at, value, ease] = Array.isArray(key) ? key : [key.at, key.value, key.ease];
    current = { ...current, ...resolveValue(value, viewport, current) };
    full.push({ at, value: { ...current }, ease: ease ?? defaultEase });
  }
  return full.sort((a, b) => a.at - b.at);
}

/**
 * Smoothly orbit a 3D camera through keyframes as a pure function of time.
 *
 * Each key's value can be a partial `Camera3D`, a `{ west, south, east, north, padding? }`
 * geographic bounds object, or a `[west, south, east, north, padding?]` bbox. Partial
 * cameras inherit unspecified fields from the previous key; zoom interpolates
 * geometrically, pitch/heading/fov linearly.
 *
 * @param time Current time in seconds.
 * @param frames 3D camera keys in `[at, value, ease?]` or `{ at, value, ease? }` form.
 * @param defaultEase Easing used when a key omits `ease` (default `easeInOutCubic`).
 * @param viewport Viewport used to fit geographic bounds (default 1920×1080).
 */
export function camera3DKeyframes(
  time: number,
  frames: Camera3DKey[],
  defaultEase: Easing = easeInOutCubic,
  viewport: Size = { width: 1920, height: 1080 },
): Camera3D {
  if (frames.length === 0) {
    return { ...identityCamera3D };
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
      return lerpCamera3D(prev.value, next.value, k);
    }
  }
  return { ...full[full.length - 1]!.value };
}

/** Keyframe with seconds or a timeline marker name for `at`. */
export type Camera3DTimedKey =
  | { at: number | string; value: Camera3DValue; ease?: Easing }
  | [at: number | string, value: Camera3DValue, ease?: Easing];

/**
 * Resolve timeline marker names in 3D camera keys into numeric times.
 *
 * @param keys Keys whose `at` may be a marker name.
 * @param markers Named timeline markers in seconds.
 */
export function resolveCamera3DTimedKeys(
  keys: Camera3DTimedKey[],
  markers: Record<string, number> = {},
): Camera3DKey[] {
  return keys.map((key) => {
    const [at, value, ease] = Array.isArray(key) ? key : [key.at, key.value, key.ease];
    if (typeof at === 'number') {
      return [at, value, ease] as Camera3DKey;
    }
    return [resolveMarkerTime(at, markers), value, ease] as Camera3DKey;
  });
}

/**
 * Camera-space depth of the camera target in metres (distance along the view axis).
 *
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 */
export function cameraTargetDepth(camera: Camera3D, viewport: Size): number {
  const basis = cameraBasis(camera, viewport);
  return basis.distance / worldUnitsPerMetre(camera.lat);
}

/**
 * Camera-space depth in metres from the camera to a lon/lat location at an elevation.
 *
 * @param location Location `[lon, lat]` in degrees.
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 * @param elevation Elevation above ground in metres (default 0).
 */
export function depthToLocation(
  location: LonLat,
  camera: Camera3D,
  viewport: Size,
  elevation = 0,
): number {
  const projected = projectLocation3D(location, elevation, camera, viewport);
  if (!projected.visible) {
    return Number.POSITIVE_INFINITY;
  }
  return projected.depth / worldUnitsPerMetre(camera.lat);
}

/**
 * Camera-space ground depth in metres at the center of each cell of a
 * `columns × rows` grid covering the viewport. Cells whose ray misses the ground
 * plane (at or above the horizon) get `Infinity`. Used to build depth-of-field masks.
 *
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 * @param columns Mask columns (e.g. viewport width at a reduced scale).
 * @param rows Mask rows.
 */
export function groundDepthField(
  camera: Camera3D,
  viewport: Size,
  columns: number,
  rows: number,
): Float32Array {
  const cols = Math.max(1, Math.floor(columns));
  const count = Math.max(1, Math.floor(rows));
  const basis = cameraBasis(camera, viewport);
  const { forward, right, up, target, distance, focal } = basis;
  const cameraZ = target[2] - forward[2] * distance;
  const scale = 1 / worldUnitsPerMetre(camera.lat);
  const field = new Float32Array(cols * count);
  for (let row = 0; row < count; row++) {
    const sy = ((row + 0.5) * viewport.height) / count;
    const uy = (viewport.height / 2 - sy) / focal;
    for (let col = 0; col < cols; col++) {
      const sx = ((col + 0.5) * viewport.width) / cols;
      const ux = (sx - viewport.width / 2) / focal;
      const dz = forward[2] + right[2] * ux + up[2] * uy;
      const index = row * cols + col;
      if (dz >= -1e-9) {
        field[index] = Number.POSITIVE_INFINITY;
        continue;
      }
      const t = -cameraZ / dz;
      field[index] = t > 1e-4 ? t * scale : Number.POSITIVE_INFINITY;
    }
  }
  return field;
}
