/** @layout Photographic camera model: focal/sensor framing, depth of field, shutter */

import { worldToLonLat } from '../map/projection.ts';
import type { Camera, Size } from './camera.ts';
import { type Camera3D, cameraTargetDepth, groundDepthField, type Vec3 } from './camera3d.ts';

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
}

export function photoDepthField(
  camera: Camera3D,
  viewport: Size,
  cols = 48,
  rows = 27,
): DepthField {
  const c = Math.max(2, Math.floor(cols));
  const r = Math.max(2, Math.floor(rows));
  return { field: groundDepthField(camera, viewport, c, r), cols: c, rows: r };
}

export function cameraFocusDistance(camera: Camera3D, viewport: Size): number {
  return cameraTargetDepth(camera, viewport);
}

export function circleOfConfusion(
  lens: PhotoLens,
  depthMetres: number,
  focusMetres: number,
  maxBlur: number,
): number {
  const stop = lens.stop;
  if (!(stop > 0) || !(focusMetres > 0) || !Number.isFinite(focusMetres)) {
    return 0;
  }
  const depth = Number.isFinite(depthMetres)
    ? Math.max(depthMetres, 1e-6)
    : Number.POSITIVE_INFINITY;
  const relative = Number.isFinite(depth)
    ? Math.abs(depth - focusMetres) / Math.max(depth, 1e-9)
    : 1;
  const focal = lens.focal ?? DEFAULT_FOCAL_MM;
  const aperture = (focal / 50) * (2.8 / stop) * 0.5;
  return Math.min(maxBlur, maxBlur * Math.min(1, aperture * relative));
}
