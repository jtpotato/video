/** @layout Photographic lens camera and film look derived from the south-korea design system */

import {
  type Camera,
  cameraForBounds,
  designKit,
  type FilmLook,
  filmLook,
  type GeoBounds,
  photograph,
  type PhotoLens,
  photoMapCamera,
} from '@video/renderer';

import { design } from './design.ts';

export const VIEWPORT = { width: 1920, height: 1080 } as const;

export const MAP_LENS: PhotoLens = design.motion.camera.lens;

const DEFAULT_FOCAL = 50;
const DEFAULT_SENSOR = 24;

function lensFocus(zoom: number, lens: PhotoLens): number {
  const focal = lens.focal ?? DEFAULT_FOCAL;
  const sensor = lens.sensorHeight ?? DEFAULT_SENSOR;
  return (VIEWPORT.height / zoom) * (focal / sensor);
}

function lensRig(x: number, y: number, zoom: number, lens: PhotoLens): Camera {
  const focal = lens.focal ?? DEFAULT_FOCAL;
  const sensorHeight = lens.sensorHeight ?? DEFAULT_SENSOR;
  const focus = lensFocus(zoom, lens);
  const photo = photograph({
    eye: [x, y - focus * design.motion.camera.tilt, focus],
    target: [x, y, 0],
    focal,
    sensorHeight,
    stop: lens.stop,
    focus,
  });
  return photoMapCamera(photo, VIEWPORT);
}

export function lensCameraFor(camera: Camera, lens: PhotoLens = MAP_LENS): Camera {
  return lensRig(camera.x, camera.y, camera.zoom, lens);
}

export function lensCameraForBounds(bounds: GeoBounds, lens: PhotoLens = MAP_LENS): Camera {
  return lensCameraFor(cameraForBounds(bounds, VIEWPORT), lens);
}

export function printLook(overrides: Partial<FilmLook> = {}): FilmLook {
  return filmLook({ ...designKit(design).look, ...overrides });
}
