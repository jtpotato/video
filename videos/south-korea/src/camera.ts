/** @layout Photographic lens camera and film look for the south-korea print scenes */

import {
  type Camera,
  cameraForBounds,
  type FilmLook,
  filmLook,
  type GeoBounds,
  photograph,
  type PhotoLens,
  photoMapCamera,
} from '@video/renderer';

export const VIEWPORT = { width: 1920, height: 1080 } as const;

export const MAP_LENS: PhotoLens = { focal: 90, sensorHeight: 24, stop: 4 };

const DEFAULT_FOCAL = 50;
const DEFAULT_SENSOR = 24;
const TILT = 0.4;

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
    eye: [x, y - focus * TILT, focus],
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
  return filmLook({
    bloomThreshold: 1.15,
    bloomIntensity: 0.016,
    halationThreshold: 1.05,
    halationIntensity: 0.024,
    halationSpread: 0.28,
    diffusion: 0.02,
    vignette: 0.13,
    grain: 0.02,
    toeLift: 0.012,
    printWarmth: 0.09,
    toeWarmth: 0.14,
    logContrast: 1.04,
    shutterAngle: 180,
    lens: MAP_LENS,
    ...overrides,
  });
}
