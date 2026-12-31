/** @layout Perspective 3D camera, keyframe interpolation, and projection */

import {
  type BBox,
  type GeoBounds,
  type LonLat,
  type LonLatBounds,
  lonLatToBounds,
  lonLatToWorld,
  worldToLonLat,
  worldUnitsPerMetre,
} from '../map/projection.ts';
import { clamp01, type Easing, type Keyframe, lerp, MOTION_EASE, tween } from './animation.ts';
import type { Size, Vec2 } from './camera.ts';
import { type Mat4, perspectiveView } from './matrix.ts';
import { cameraBasis } from './projector3d.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

export type Vec3 = [number, number, number];

export const DEFAULT_FOV_3D = 45;

const DEG = Math.PI / 180;

export interface Camera3D {
  lon: number;
  lat: number;
  zoom: number;
  pitch: number;
  heading: number;
  fov: number;
}

export const identityCamera3D: Camera3D = {
  lon: 0,
  lat: 0,
  zoom: 1,
  pitch: 0,
  heading: 0,
  fov: DEFAULT_FOV_3D,
};

export function createCamera3D(overrides: Partial<Camera3D> = {}): Camera3D {
  return { ...identityCamera3D, ...overrides };
}

export type Elevation = number;

export function locationToWorld3D(location: LonLat, elevation: Elevation = 0): Vec3 {
  const [x, y] = lonLatToWorld(location);
  return [x, y, elevation * worldUnitsPerMetre(location[1])];
}

export interface Projection3D {
  x: number;
  y: number;
  depth: number;
  visible: boolean;
}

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

export function projectLocation3D(
  location: LonLat,
  elevation: Elevation,
  camera: Camera3D,
  viewport: Size,
): Projection3D {
  return project3D(locationToWorld3D(location, elevation), camera, viewport);
}

export function projectScale3D(point: Vec3, camera: Camera3D, viewport: Size): number {
  const basis = cameraBasis(camera, viewport);
  const rx = point[0] - basis.target[0];
  const ry = point[1] - basis.target[1];
  const rz = point[2] - basis.target[2];
  const depth =
    rx * basis.forward[0] + ry * basis.forward[1] + rz * basis.forward[2] + basis.distance;
  return depth > 1e-4 ? basis.focal / depth : 0;
}

export interface CameraMatrices {
  eye: Vec3;
  target: Vec3;
  up: Vec3;
  right: Vec3;
  forward: Vec3;
  distance: number;
  focal: number;
  fov: number;
  near: number;
  far: number;
  view: Mat4;
  projection: Mat4;
  viewProjection: Mat4;
}

export interface CameraMatrixOptions {
  near?: number;
  far?: number;
  origin?: Vec3;
}

function relativeTarget(basisTarget: Vec3, origin: Vec3): Vec3 {
  return [basisTarget[0] - origin[0], basisTarget[1] - origin[1], basisTarget[2] - origin[2]];
}

function eyeBehindTarget(target: Vec3, forward: Vec3, distance: number): Vec3 {
  return [
    target[0] - forward[0] * distance,
    target[1] - forward[1] * distance,
    target[2] - forward[2] * distance,
  ];
}

export function camera3DMatrices(
  camera: Camera3D,
  viewport: Size,
  options: CameraMatrixOptions = {},
): CameraMatrices {
  const basis = cameraBasis(camera, viewport);
  const target = relativeTarget(basis.target, options.origin ?? [0, 0, 0]);
  const forward = basis.forward;
  const eye = eyeBehindTarget(target, forward, basis.distance);
  const near = options.near ?? Math.max(1e-5, basis.distance * 0.01);
  const far = options.far ?? Math.max(near * 100, basis.distance * 100);
  const matrices = perspectiveView({
    eye,
    right: basis.right,
    up: basis.up,
    forward,
    fov: camera.fov,
    viewport,
    near,
    far,
  });
  return {
    eye,
    target,
    up: basis.up,
    right: basis.right,
    forward,
    distance: basis.distance,
    focal: basis.focal,
    fov: camera.fov,
    near,
    far,
    ...matrices,
  };
}

export function locationScale3D(
  location: LonLat,
  elevation: Elevation,
  camera: Camera3D,
  viewport: Size,
): number {
  const scale = projectScale3D(locationToWorld3D(location, elevation), camera, viewport);
  return scale > 0 ? scale / Math.max(1e-9, camera.zoom) : 0;
}

export type Camera3DValue = Partial<Camera3D> | GeoBounds;

export type Camera3DKeyframe = Keyframe<Camera3DValue> & { value: Camera3DValue };

export type Camera3DKey = Camera3DKeyframe | [at: number, value: Camera3DValue, ease?: Easing];

export interface Camera3DFitOptions {
  pitch?: number;
  heading?: number;
  fov?: number;
  padding?: number;
}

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

export function fitCamera3DBounds(
  bounds: LonLatBounds,
  viewport: Size,
  options: Camera3DFitOptions = {},
): Camera3D {
  const box = lonLatToBounds(bounds);
  const initial = initialFitCamera(box, viewport, options);
  return refineFit(initial, fitCorners(box), viewport, options.padding ?? 0.1);
}

function isBBox(value: Camera3DValue): value is BBox {
  return Array.isArray(value);
}

function resolveValue(value: Camera3DValue, viewport: Size, current: Camera3D): Partial<Camera3D> {
  if (isBBox(value)) {
    const bbox = value;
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

export function camera3DKeyframes(
  time: number,
  frames: Camera3DKey[],
  defaultEase: Easing = MOTION_EASE,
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

export type Camera3DTimedKey<K extends string = string> =
  | { at: TimeRef<K>; value: Camera3DValue; ease?: Easing }
  | [at: TimeRef<K>, value: Camera3DValue, ease?: Easing];

export function resolveCamera3DTimedKeys<K extends string = string>(
  keys: readonly Camera3DTimedKey<K>[],
  markers: MarkerSource = {},
  context?: string,
): Camera3DKey[] {
  return keys.map((key) => {
    const [at, value, ease] = Array.isArray(key) ? key : [key.at, key.value, key.ease];
    if (typeof at === 'number') {
      return [at, value, ease] as Camera3DKey;
    }
    return [resolveMarkerTime(at, markers, context), value, ease] as Camera3DKey;
  });
}

export function cameraTargetDepth(camera: Camera3D, viewport: Size): number {
  const basis = cameraBasis(camera, viewport);
  return basis.distance / worldUnitsPerMetre(camera.lat);
}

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
