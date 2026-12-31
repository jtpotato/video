/** @layout Film-look parameters and the cached clean-type overlay surface */

import type { Vec2 } from '../core/camera.ts';
import type { DepthField, PhotoLens, ShutterField } from '../core/photo.ts';
import { createOffscreenSurface, type OffscreenSurface, platformEpoch } from '../core/platform.ts';

export type FilmTextMode = 'graded' | 'clean';

export interface FilmLook {
  text: FilmTextMode;
  bloomThreshold: number;
  bloomRadius: number;
  bloomIntensity: number;
  halationThreshold: number;
  halationIntensity: number;
  halationSpread: number;
  diffusion: number;
  chromaticAberration: number;
  vignette: number;
  grain: number;
  grainSize: number;
  grainChroma: number;
  mtfSoftness: number;
  cornerSoftness: number;
  distortion: number;
  toeLift: number;
  toeWarmth: number;
  subtractiveSat: number;
  printWarmth: number;
  gateWeave: number;
  exposureFlicker: number;
  logContrast: number;
  shutterAngle: number;
  lens?: PhotoLens;
}

export interface FilmFrame {
  look: FilmLook;
  seed: number;
  fps: number;
  depth?: DepthField;
  motion?: Vec2;
  shutter?: ShutterField;
  targetDepth?: number;
}

const KODAK_5219_2383: FilmLook = {
  text: 'clean',
  bloomThreshold: 0.82,
  bloomRadius: 14,
  bloomIntensity: 0.018,
  halationThreshold: 0.78,
  halationIntensity: 0.032,
  halationSpread: 0.28,
  diffusion: 0.04,
  chromaticAberration: 0.2,
  vignette: 0.12,
  grain: 0.02,
  grainSize: 1.8,
  grainChroma: 0.28,
  mtfSoftness: 0.45,
  cornerSoftness: 0.35,
  distortion: -0.005,
  toeLift: 0.018,
  toeWarmth: 0.16,
  subtractiveSat: 0.2,
  printWarmth: 0.1,
  gateWeave: 0.2,
  exposureFlicker: 0.004,
  logContrast: 1.07,
  shutterAngle: 180,
  lens: { focal: 90, sensorHeight: 24, stop: 4 },
};

export function filmLook(overrides: Partial<FilmLook> = {}): FilmLook {
  if (overrides.text !== undefined && overrides.text !== 'graded' && overrides.text !== 'clean') {
    throw new Error(`filmLook() text must be "graded" or "clean", got "${String(overrides.text)}"`);
  }
  return { ...KODAK_5219_2383, ...overrides };
}

const MAX_SURFACES = 8;
const surfaceCache = new Map<string, OffscreenSurface>();

function evict<K, V>(map: Map<K, V>, limit: number): void {
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    map.delete(oldest);
  }
}

export function textOverlaySurface(width: number, height: number): OffscreenSurface | undefined {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const key = `${platformEpoch()}:${w}x${h}`;
  const hit = surfaceCache.get(key);
  if (hit) {
    return hit;
  }
  const created = createOffscreenSurface(w, h);
  if (!created) {
    return undefined;
  }
  surfaceCache.set(key, created);
  evict(surfaceCache, MAX_SURFACES);
  return created;
}
