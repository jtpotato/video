/** @layout Map plane camera: perspective matrices derived from Camera, lens, and viewport */

import { worldToLonLat, worldUnitsPerMetre } from '../map/projection.ts';
import { type Camera, type Size, type Vec2 } from './camera.ts';
import { type Camera3D, type CameraMatrices, type Vec3 } from './camera3d.ts';
import { mat4ProjectPoint, perspectiveView } from './matrix.ts';
import {
  cameraFocusDistance,
  DEFAULT_FOCAL_MM,
  DEFAULT_SENSOR_HEIGHT_MM,
  DEFAULT_STOP,
  type DepthField,
  photoDepthField,
  type PhotoLens,
} from './photo.ts';

const DEG = Math.PI / 180;

export interface MapLens {
  focal: number;
  sensorHeight: number;
  stop: number;
}

export const DEFAULT_MAP_LENS: MapLens = {
  focal: DEFAULT_FOCAL_MM,
  sensorHeight: DEFAULT_SENSOR_HEIGHT_MM,
  stop: DEFAULT_STOP,
};

function positive(value: number | undefined, fallback: number): number {
  return value !== undefined && value > 0 ? value : fallback;
}

export function mapLensOf(lens?: PhotoLens): MapLens {
  return {
    focal: positive(lens?.focal, DEFAULT_FOCAL_MM),
    sensorHeight: positive(lens?.sensorHeight, DEFAULT_SENSOR_HEIGHT_MM),
    stop: lens?.stop ?? DEFAULT_STOP,
  };
}

export function mapLensFov(lens?: PhotoLens): number {
  const resolved = mapLensOf(lens);
  return (2 * Math.atan(resolved.sensorHeight / (2 * resolved.focal))) / DEG;
}

export function mapFocalPixels(viewport: Size, lens?: PhotoLens): number {
  const resolved = mapLensOf(lens);
  return (viewport.height * resolved.focal) / resolved.sensorHeight;
}

export interface MapCameraMatrices extends CameraMatrices {
  height: number;
  lens: MapLens;
  origin: Vec2;
}

export interface MapCameraOptions {
  lens?: PhotoLens;
  near?: number;
  far?: number;
  origin?: Vec2;
}

export interface MapSampleOptions {
  height?: number;
  lens?: PhotoLens;
}

export function mapCameraMatrices(
  camera: Camera,
  viewport: Size,
  options: MapCameraOptions = {},
): MapCameraMatrices {
  const lens = mapLensOf(options.lens);
  const fov = (2 * Math.atan(lens.sensorHeight / (2 * lens.focal))) / DEG;
  const focal = (viewport.height * lens.focal) / lens.sensorHeight;
  const height = focal / Math.max(1e-9, camera.zoom);
  const origin = options.origin ?? [0, 0];
  const target: Vec3 = [camera.x - origin[0], camera.y - origin[1], 0];
  const eye: Vec3 = [target[0], target[1], height];
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  const right: Vec3 = [cos, -sin, 0];
  const up: Vec3 = [-sin, -cos, 0];
  const forward: Vec3 = [0, 0, -1];
  const near = options.near ?? Math.max(1e-6, height * 0.02);
  const far = options.far ?? Math.max(near * 100, height * 20);
  const matrices = perspectiveView({ eye, right, up, forward, fov, viewport, near, far });
  return {
    eye,
    target,
    up,
    right,
    forward,
    distance: height,
    focal,
    fov,
    near,
    far,
    ...matrices,
    height,
    lens,
    origin,
  };
}

export interface MapCameraPoint {
  x: number;
  y: number;
  depth: number;
  scale: number;
  visible: boolean;
}

export interface MapBillboardPoint {
  x: number;
  y: number;
  lift: number;
  scale: number;
  depth: number;
  visible: boolean;
}

export function projectOnMapCamera(
  matrices: MapCameraMatrices,
  viewport: Size,
  point: Vec2,
  height = 0,
): MapCameraPoint {
  const projected = mat4ProjectPoint(
    matrices.viewProjection,
    [point[0] - matrices.origin[0], point[1] - matrices.origin[1], height],
    viewport,
  );
  const scale = projected.depth > 1e-4 ? matrices.focal / projected.depth : 0;
  return {
    x: projected.x,
    y: projected.y,
    depth: projected.depth,
    scale,
    visible: projected.visible,
  };
}

export function billboardOnMapCamera(
  matrices: MapCameraMatrices,
  viewport: Size,
  point: Vec2,
  height = 0,
): MapBillboardPoint {
  const ground = projectOnMapCamera(matrices, viewport, point, 0);
  const elevated = projectOnMapCamera(matrices, viewport, point, height);
  if (!ground.visible || !elevated.visible) {
    return { x: ground.x, y: ground.y, lift: 0, scale: 0, depth: elevated.depth, visible: false };
  }
  const lift = height * elevated.scale;
  return {
    x: ground.x,
    y: ground.y - lift,
    lift,
    scale: elevated.scale,
    depth: elevated.depth,
    visible: true,
  };
}

export function mapLabelFactor(
  matrices: MapCameraMatrices,
  height: number,
  referenceZoom?: number,
): number {
  const depth = matrices.height - height;
  if (!(depth > 1e-4)) {
    return 0;
  }
  const scale = matrices.focal / depth;
  if (referenceZoom === undefined || !(referenceZoom > 0)) {
    return scale;
  }
  const correction = (matrices.focal - height * referenceZoom) / matrices.focal;
  return correction * (scale / referenceZoom);
}

export function mapHeightForScreen(
  matrices: MapCameraMatrices,
  pixels: number,
  referenceZoom: number,
): number {
  if (!(referenceZoom > 0)) {
    return pixels;
  }
  return pixels / referenceZoom / (1 + pixels / matrices.focal);
}

export function mapSizeForScreen(
  matrices: MapCameraMatrices,
  pixels: number,
  height: number,
  referenceZoom: number,
): number {
  if (!(referenceZoom > 0)) {
    return pixels;
  }
  return (pixels * (1 - (height * referenceZoom) / matrices.focal)) / referenceZoom;
}

export function mapCameraPoint(
  camera: Camera,
  viewport: Size,
  point: Vec2,
  options: MapSampleOptions = {},
): MapCameraPoint {
  const matrices = mapCameraMatrices(camera, viewport, { lens: options.lens });
  return projectOnMapCamera(matrices, viewport, point, options.height ?? 0);
}

export function mapCameraBillboard(
  camera: Camera,
  viewport: Size,
  point: Vec2,
  options: MapSampleOptions = {},
): MapBillboardPoint {
  const matrices = mapCameraMatrices(camera, viewport, { lens: options.lens });
  return billboardOnMapCamera(matrices, viewport, point, options.height ?? 0);
}

export function mapCameraScale(
  camera: Camera,
  viewport: Size,
  options: MapSampleOptions = {},
): number {
  const matrices = mapCameraMatrices(camera, viewport, { lens: options.lens });
  const depth = matrices.height - (options.height ?? 0);
  return depth > 1e-4 ? matrices.focal / depth : 0;
}

export function mapCamera3D(camera: Camera, viewport: Size, lens?: PhotoLens): Camera3D {
  const [lon, lat] = worldToLonLat([camera.x, camera.y]);
  return {
    lon,
    lat,
    zoom: camera.zoom,
    pitch: 0,
    heading: -camera.rotation / DEG,
    fov: mapLensFov(lens),
  };
}

export function mapCameraDepthField(camera: Camera, viewport: Size, lens?: PhotoLens): DepthField {
  return photoDepthField(mapCamera3D(camera, viewport, lens), viewport);
}

export function mapCameraFocusDepth(camera: Camera, viewport: Size, lens?: PhotoLens): number {
  return cameraFocusDistance(mapCamera3D(camera, viewport, lens), viewport);
}

export function mapCameraElementDepth(
  camera: Camera,
  viewport: Size,
  options: MapSampleOptions = {},
): number {
  const [, lat] = worldToLonLat([camera.x, camera.y]);
  const heightWorld = mapFocalPixels(viewport, options.lens) / Math.max(1e-9, camera.zoom);
  return (heightWorld - (options.height ?? 0)) / worldUnitsPerMetre(lat);
}
