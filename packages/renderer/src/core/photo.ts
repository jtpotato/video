/** @layout Photographic camera model: focal/sensor framing, depth of field, shutter */

import { worldToLonLat, worldUnitsPerMetre } from '../map/projection.ts';
import type { Camera, Size, Vec2 } from './camera.ts';
import { type Camera3D, cameraTargetDepth, groundDepthField, type Vec3 } from './camera3d.ts';
import { cameraBasis } from './projector3d.ts';

export interface PhotoCameraSpec {
  eye: Vec3;
  target: Vec3;
  focal?: number;
  sensorHeight?: number;
  stop?: number;
  focus?: number;
}

export interface PhotoCamera {
  eye: Vec3;
  target: Vec3;
  forward: Vec3;
  focal: number;
  sensorHeight: number;
  stop: number;
  focus: number;
  fov: number;
  lensRadius: number;
}

export interface PhotoLens {
  focal?: number;
  sensorHeight?: number;
  stop: number;
  focus?: number;
  maxBlur?: number;
}

export const DEFAULT_FOCAL_MM = 50;
export const DEFAULT_SENSOR_HEIGHT_MM = 24;
export const DEFAULT_STOP = 5.6;

const DEG = Math.PI / 180;

function finitePositive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`photograph() ${label} must be a positive finite number, got ${String(value)}`);
  }
  return value;
}

function unit(from: Vec3, to: Vec3): Vec3 {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const length = Math.hypot(dx, dy, dz);
  if (!(length > 1e-9)) {
    throw new Error('photograph() eye and target must be distinct points');
  }
  return [dx / length, dy / length, dz / length];
}

export function photograph(spec: PhotoCameraSpec): PhotoCamera {
  const focal = finitePositive(spec.focal ?? DEFAULT_FOCAL_MM, 'focal');
  const sensorHeight = finitePositive(
    spec.sensorHeight ?? DEFAULT_SENSOR_HEIGHT_MM,
    'sensorHeight',
  );
  const stop = spec.stop ?? DEFAULT_STOP;
  if (!Number.isFinite(stop) || stop < 0) {
    throw new Error(`photograph() stop must be a non-negative finite number, got ${String(stop)}`);
  }
  const forward = unit(spec.eye, spec.target);
  const reach = Math.hypot(
    spec.target[0] - spec.eye[0],
    spec.target[1] - spec.eye[1],
    spec.target[2] - spec.eye[2],
  );
  const focus = finitePositive(spec.focus ?? reach, 'focus');
  const fov = (2 * Math.atan(sensorHeight / (2 * focal))) / DEG;
  return {
    eye: [...spec.eye] as Vec3,
    target: [...spec.target] as Vec3,
    forward,
    focal,
    sensorHeight,
    stop,
    focus,
    fov,
    lensRadius: stop > 0 ? focal / (2 * stop) : 0,
  };
}

export function photoCamera3D(photo: PhotoCamera, viewport: Size): Camera3D {
  const forward = photo.forward;
  if (!(forward[2] < -1e-4)) {
    throw new Error('photoCamera3D() needs the photo camera aimed down at the ground plane');
  }
  const eyeZ = photo.eye[2];
  if (!(eyeZ > 0)) {
    throw new Error('photoCamera3D() needs the photo camera above the ground plane');
  }
  const distance = eyeZ / -forward[2];
  const groundX = photo.eye[0] + forward[0] * distance;
  const groundY = photo.eye[1] + forward[1] * distance;
  const [lon, lat] = worldToLonLat([groundX, groundY]);
  const pitch = Math.min(89, Math.max(0, Math.acos(Math.max(-1, Math.min(1, -forward[2]))) / DEG));
  const heading = Math.atan2(forward[0], -forward[1]) / DEG;
  const focalPixels = (viewport.height * photo.focal) / photo.sensorHeight;
  return {
    lon,
    lat,
    zoom: focalPixels / distance,
    pitch,
    heading,
    fov: photo.fov,
  };
}

export interface PhotoMapFraming {
  subjectHeight?: number;
  fill?: number;
  rotation?: number;
}

export function photoMapCamera(
  photo: PhotoCamera,
  viewport: Size,
  framing: PhotoMapFraming = {},
): Camera {
  const coverage = 2 * photo.focus * Math.tan((photo.fov * DEG) / 2);
  const zoom =
    framing.subjectHeight !== undefined
      ? (viewport.height * (framing.fill ?? 1)) / Math.max(1e-9, framing.subjectHeight)
      : viewport.height / Math.max(1e-9, coverage);
  return {
    x: photo.target[0],
    y: photo.target[1],
    zoom,
    rotation: framing.rotation ?? 0,
  };
}

export interface DepthField {
  field: Float32Array;
  cols: number;
  rows: number;
  relative?: boolean;
}

export function photoDepthField(
  camera: Camera3D,
  viewport: Size,
  cols = 48,
  rows = 27,
): DepthField {
  const c = Math.max(2, Math.floor(cols));
  const r = Math.max(2, Math.floor(rows));
  return { field: groundDepthField(camera, viewport, c, r), cols: c, rows: r, relative: true };
}

export function cameraFocusDistance(camera: Camera3D, viewport: Size): number {
  return cameraTargetDepth(camera, viewport);
}

export interface CoCModel {
  focus: number;
  maxBlur: number;
  term: number;
}

export interface CoCOptions {
  heightPx?: number;
  relative?: boolean;
}

function cocLens(lens: PhotoLens): { focal: number; sensor: number } | undefined {
  const focal = lens.focal ?? DEFAULT_FOCAL_MM;
  const sensor = lens.sensorHeight ?? DEFAULT_SENSOR_HEIGHT_MM;
  if (!(lens.stop > 0) || !(focal > 0) || !(sensor > 0)) {
    return undefined;
  }
  return { focal, sensor };
}

function cocTerm(
  lens: PhotoLens,
  focusMetres: number,
  maxBlur: number,
  options: CoCOptions,
): number | undefined {
  const parts = cocLens(lens);
  if (!parts || !(focusMetres > 0) || !Number.isFinite(focusMetres) || !(maxBlur > 0)) {
    return undefined;
  }
  if (options.relative) {
    return maxBlur * (parts.focal / 50) * (2.8 / lens.stop) * 0.5;
  }
  const focusMm = focusMetres * 1000;
  const lensTerm =
    (parts.focal * parts.focal) / (lens.stop * Math.max(1e-6, Math.abs(focusMm - parts.focal)));
  return (lensTerm * 0.5 * (options.heightPx ?? 1080)) / parts.sensor;
}

export function cocModel(
  lens: PhotoLens,
  focusMetres: number,
  maxBlur: number,
  options: CoCOptions = {},
): CoCModel | undefined {
  const term = cocTerm(lens, focusMetres, maxBlur, options);
  return term === undefined ? undefined : { focus: focusMetres, maxBlur, term };
}

export function signedCoC(model: CoCModel, depthMetres: number): number {
  const depth = Number.isFinite(depthMetres)
    ? Math.max(depthMetres, 1e-6)
    : Number.POSITIVE_INFINITY;
  if (depth === model.focus) {
    return 0;
  }
  const relative = Number.isFinite(depth) ? Math.abs(depth - model.focus) / depth : 1;
  const magnitude = Math.min(model.maxBlur, model.term * relative);
  return depth < model.focus ? -magnitude : magnitude;
}

export function circleOfConfusion(
  lens: PhotoLens,
  depthMetres: number,
  focusMetres: number,
  maxBlur: number,
): number {
  const model = cocModel(lens, focusMetres, maxBlur);
  return model === undefined ? 0 : Math.abs(signedCoC(model, depthMetres));
}

export const SHUTTER_SAMPLE_COUNT = 8;

export interface ShutterTaps {
  u: Float32Array;
  weights: Float32Array;
}

let cachedTaps: ShutterTaps | undefined;

function normalizedTaps(u: Float32Array, weights: Float32Array): void {
  let sum = 0;
  for (let i = 0; i < u.length; i++) {
    const weight = i === 0 || i === u.length - 1 ? 0.5 : 1;
    u[i] = -1 + (2 * i) / (u.length - 1);
    weights[i] = weight;
    sum += weight;
  }
  for (let i = 0; i < weights.length; i++) {
    weights[i] = weights[i]! / sum;
  }
}

export function shutterTaps(count = SHUTTER_SAMPLE_COUNT): ShutterTaps {
  if (count === SHUTTER_SAMPLE_COUNT && cachedTaps !== undefined) {
    return cachedTaps;
  }
  const n = Math.max(2, Math.floor(count));
  const u = new Float32Array(n);
  const weights = new Float32Array(n);
  normalizedTaps(u, weights);
  const taps = { u, weights };
  if (count === SHUTTER_SAMPLE_COUNT) {
    cachedTaps = taps;
  }
  return taps;
}

export interface MapShutter {
  kind: 'map';
  a: Float32Array;
  b: Float32Array;
  count: number;
}

export interface SceneBasis {
  target: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  distance: number;
  focal: number;
}

export interface SceneShutter {
  kind: 'scene';
  center: SceneBasis;
  samples: SceneBasis[];
  weights: Float32Array;
  upm: number;
}

export type ShutterField = MapShutter | SceneShutter;

export interface SceneSample {
  x: number;
  y: number;
  depth: number;
  upm: number;
}

function affineFor(
  center: Camera,
  sample: Camera,
  viewport: Size,
): [number, number, number, number, number, number] | undefined {
  const values = [
    center.x,
    center.y,
    center.zoom,
    center.rotation,
    sample.x,
    sample.y,
    sample.zoom,
    sample.rotation,
  ];
  if (!values.every(Number.isFinite) || !(center.zoom > 0) || !(sample.zoom > 0)) {
    return undefined;
  }
  const k = sample.zoom / center.zoom;
  const dr = sample.rotation - center.rotation;
  const cd = Math.cos(dr);
  const sd = Math.sin(dr);
  const a00 = k * cd;
  const a01 = -k * sd;
  const a10 = k * sd;
  const a11 = k * cd;
  const dx = center.x - sample.x;
  const dy = center.y - sample.y;
  const cs = Math.cos(sample.rotation);
  const sn = Math.sin(sample.rotation);
  const bx = sample.zoom * (cs * dx - sn * dy);
  const by = sample.zoom * (sn * dx + cs * dy);
  const cx = viewport.width / 2;
  const cy = viewport.height / 2;
  return [a00, a01, a10, a11, cx + bx - (a00 * cx + a01 * cy), cy + by - (a10 * cx + a11 * cy)];
}

export function mapShutter(
  center: Camera,
  samples: readonly Camera[],
  weights: Float32Array,
  viewport: Size,
): MapShutter | undefined {
  const n = Math.min(samples.length, weights.length);
  if (!(n > 0)) {
    return undefined;
  }
  const a = new Float32Array(n * 4);
  const b = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const affine = affineFor(center, samples[i]!, viewport);
    if (!affine) {
      return undefined;
    }
    a[i * 4] = affine[0];
    a[i * 4 + 1] = affine[1];
    a[i * 4 + 2] = affine[2];
    a[i * 4 + 3] = affine[3];
    b[i * 3] = affine[4];
    b[i * 3 + 1] = affine[5];
    b[i * 3 + 2] = weights[i]!;
  }
  return { kind: 'map', a, b, count: n };
}

function finiteCamera3D(camera: Camera3D): boolean {
  return (
    Number.isFinite(camera.lon) &&
    Number.isFinite(camera.lat) &&
    Number.isFinite(camera.zoom) &&
    Number.isFinite(camera.pitch) &&
    Number.isFinite(camera.heading) &&
    Number.isFinite(camera.fov)
  );
}

function sameCamera3D(a: Camera3D, b: Camera3D): boolean {
  return (
    a.lon === b.lon &&
    a.lat === b.lat &&
    a.zoom === b.zoom &&
    a.pitch === b.pitch &&
    a.heading === b.heading &&
    a.fov === b.fov
  );
}

function basisOf(camera: Camera3D, viewport: Size): SceneBasis {
  const basis = cameraBasis(camera, viewport);
  return {
    target: [basis.target[0], basis.target[1], basis.target[2]],
    forward: [basis.forward[0], basis.forward[1], basis.forward[2]],
    right: [basis.right[0], basis.right[1], basis.right[2]],
    up: [basis.up[0], basis.up[1], basis.up[2]],
    distance: basis.distance,
    focal: basis.focal,
  };
}

export function sceneShutter(
  center: Camera3D,
  samples: readonly Camera3D[],
  weights: Float32Array,
  viewport: Size,
): SceneShutter | undefined {
  const n = Math.min(samples.length, weights.length);
  if (!(n > 0) || !finiteCamera3D(center)) {
    return undefined;
  }
  let moved = false;
  const sampleBases: SceneBasis[] = [];
  for (let i = 0; i < n; i++) {
    const sample = samples[i]!;
    if (!finiteCamera3D(sample)) {
      return undefined;
    }
    moved = moved || !sameCamera3D(center, sample);
    sampleBases.push(basisOf(sample, viewport));
  }
  if (!moved) {
    return undefined;
  }
  return {
    kind: 'scene',
    center: basisOf(center, viewport),
    samples: sampleBases,
    weights: Float32Array.from(weights.subarray(0, n)),
    upm: worldUnitsPerMetre(center.lat),
  };
}

export function sceneWorldPoint(basis: SceneBasis, viewport: Size, sample: SceneSample): Vec3 {
  const ux = (sample.x - viewport.width / 2) / basis.focal;
  const uy = (viewport.height / 2 - sample.y) / basis.focal;
  const depth = Number.isFinite(sample.depth) ? Math.min(sample.depth, 1e9) : 1e9;
  const reach = depth * sample.upm;
  const ox = basis.target[0] - basis.forward[0] * basis.distance;
  const oy = basis.target[1] - basis.forward[1] * basis.distance;
  const oz = basis.target[2] - basis.forward[2] * basis.distance;
  return [
    ox + reach * (basis.forward[0] + basis.right[0] * ux + basis.up[0] * uy),
    oy + reach * (basis.forward[1] + basis.right[1] * ux + basis.up[1] * uy),
    oz + reach * (basis.forward[2] + basis.right[2] * ux + basis.up[2] * uy),
  ];
}

export function projectSceneBasis(
  basis: SceneBasis,
  viewport: Size,
  point: Vec3,
): Vec2 | undefined {
  const rx = point[0] - basis.target[0];
  const ry = point[1] - basis.target[1];
  const rz = point[2] - basis.target[2];
  const depth =
    rx * basis.forward[0] + ry * basis.forward[1] + rz * basis.forward[2] + basis.distance;
  if (!(depth > 1e-4)) {
    return undefined;
  }
  const cx = rx * basis.right[0] + ry * basis.right[1] + rz * basis.right[2];
  const cy = rx * basis.up[0] + ry * basis.up[1] + rz * basis.up[2];
  const scale = basis.focal / depth;
  return [viewport.width / 2 + cx * scale, viewport.height / 2 - cy * scale];
}

function affineReach(shutter: MapShutter, index: number, probes: Vec2[]): number {
  const a00 = shutter.a[index * 4]!;
  const a01 = shutter.a[index * 4 + 1]!;
  const a10 = shutter.a[index * 4 + 2]!;
  const a11 = shutter.a[index * 4 + 3]!;
  const tx = shutter.b[index * 3]!;
  const ty = shutter.b[index * 3 + 1]!;
  let max = 0;
  for (const p of probes) {
    const dx = a00 * p[0] + a01 * p[1] + tx - p[0];
    const dy = a10 * p[0] + a11 * p[1] + ty - p[1];
    max = Math.max(max, Math.hypot(dx, dy));
  }
  return max;
}

function mapShutterReach(shutter: MapShutter, viewport: Size): number {
  const probes: Vec2[] = [
    [0.5, 0.5],
    [viewport.width - 0.5, 0.5],
    [viewport.width - 0.5, viewport.height - 0.5],
    [0.5, viewport.height - 0.5],
    [viewport.width / 2, viewport.height / 2],
  ];
  let max = 0;
  for (let i = 0; i < shutter.count; i++) {
    max = Math.max(max, affineReach(shutter, i, probes));
  }
  return max;
}

function sceneCellReach(shutter: SceneShutter, viewport: Size, sample: SceneSample): number {
  const point = sceneWorldPoint(shutter.center, viewport, sample);
  let max = 0;
  for (const basis of shutter.samples) {
    const projected = projectSceneBasis(basis, viewport, point);
    if (projected) {
      max = Math.max(max, Math.hypot(projected[0] - sample.x, projected[1] - sample.y));
    }
  }
  return max;
}

function sceneShutterReach(shutter: SceneShutter, viewport: Size, depth: DepthField): number {
  const cols = Math.max(1, Math.floor(depth.cols));
  const rows = Math.max(1, Math.floor(depth.rows));
  let max = 0;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const value = depth.field[row * cols + col];
      if (value === undefined || !Number.isFinite(value)) {
        continue;
      }
      const x = ((col + 0.5) * viewport.width) / cols;
      const y = ((row + 0.5) * viewport.height) / rows;
      max = Math.max(
        max,
        sceneCellReach(shutter, viewport, { x, y, depth: value, upm: shutter.upm }),
      );
    }
  }
  return max;
}

export function shutterReachPixels(
  shutter: ShutterField,
  viewport: Size,
  depth?: DepthField,
): number {
  if (shutter.kind === 'map') {
    return mapShutterReach(shutter, viewport);
  }
  return depth === undefined ? 0 : sceneShutterReach(shutter, viewport, depth);
}
