/** @layout Textured perspective Earth: view/sun helpers and the WebGL2 globe dispatch */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import type { LoadedRaster, RasterPixels } from '../core/raster.ts';
import type { LonLat } from '../map/projection.ts';
import {
  drawEarthWebgl,
  EARTH_DEFAULT_GLINT,
  EARTH_DEFAULT_SOFTNESS,
  type EarthGpuScene,
  type EarthGpuStyle,
  earthLonLatToNormal,
  viewVector,
} from './earth-webgl.ts';
import { parseRgb, type Rgb } from './raster.ts';
import { subsolarPoint, terminatorDate } from './terminator.ts';

const DEG = Math.PI / 180;
const DEFAULT_SOFTNESS = EARTH_DEFAULT_SOFTNESS;
const DEFAULT_AMBIENT = 0;
const DEFAULT_LIMB = 0.3;
const DEFAULT_BLOOM = 0.3;
const DEFAULT_HALO = 0.045;
const DEFAULT_TINT: Rgb = [255, 244, 230];
const DEFAULT_SUN: EarthSunClock = { at: '2026-06-21T12:00:00Z' };

export interface EarthSunClock {
  at: string;
  speed?: number;
  softness?: number;
}

export type EarthSun = EarthSunClock | LonLat;
export type EarthSunSource = EarthSun | ((frame: Frame) => EarthSun);
export type EarthSource = RasterPixels | LoadedRaster;

export interface EarthViewOptions {
  center?: LonLat;
  rotation?: number;
  tilt?: number;
  radius?: number;
  x?: number;
  y?: number;
  distance?: number;
  fov?: number;
  zoom?: number;
}

export interface EarthView {
  position: [number, number];
  radius: number;
  distance: number;
  focal: number;
  fov: number;
  center: LonLat;
  cosTilt: number;
  sinTilt: number;
  cosLat0: number;
  sinLat0: number;
  silhouette: number;
}

export interface EarthDrawOptions extends EarthViewOptions {
  day?: EarthSource;
  night?: EarthSource;
  sun?: EarthSunSource;
  dayGain?: number;
  nightGain?: number;
  nightTint?: Rgb | string;
  ambient?: number;
  atmosphere?: number;
  limb?: number;
  halo?: number;
  bloom?: number;
  bloomRadius?: number;
  glint?: number;
}

export interface EarthProjection {
  x: number;
  y: number;
  visible: boolean;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function viewOrigin(
  frame: Frame,
  options: EarthViewOptions,
): { position: [number, number]; radius: number; distance: number } {
  return {
    position: [options.x ?? frame.width / 2, options.y ?? frame.height / 2],
    radius: options.radius ?? Math.min(frame.width, frame.height) * 0.4,
    distance: Math.max(1.06, options.distance ?? 6),
  };
}

function earthFocal(
  frame: Frame,
  options: EarthViewOptions,
  origin: { radius: number; distance: number },
): number {
  const zoom = options.zoom ?? 1;
  if (options.fov !== undefined) {
    const fov = Math.min(175, Math.max(1, options.fov)) * DEG;
    return (frame.height / 2 / Math.tan(fov / 2)) * zoom;
  }
  return origin.radius * origin.distance * zoom;
}

export function resolveEarthView(frame: Frame, options: EarthViewOptions = {}): EarthView {
  const base = options.center ?? ([0, 0] as LonLat);
  const tilt = (options.tilt ?? 0) * DEG;
  const lat0 = base[1] * DEG;
  const origin = viewOrigin(frame, options);
  const focal = earthFocal(frame, options, origin);
  return {
    position: origin.position,
    radius: focal / origin.distance,
    distance: origin.distance,
    focal,
    fov: (2 * Math.atan(frame.height / 2 / focal)) / DEG,
    center: [base[0] + (options.rotation ?? 0), base[1]],
    cosTilt: Math.cos(tilt),
    sinTilt: Math.sin(tilt),
    cosLat0: Math.cos(lat0),
    sinLat0: Math.sin(lat0),
    silhouette: origin.distance / Math.sqrt(origin.distance * origin.distance - 1),
  };
}

export function projectEarth(lonLat: LonLat, view: EarthView): EarthProjection {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  const x = vector[0] * view.cosTilt - vector[1] * view.sinTilt;
  const y = vector[0] * view.sinTilt + vector[1] * view.cosTilt;
  const z = vector[2];
  const focal = view.focal ?? view.radius * view.distance;
  const scale = focal / (view.distance - z);
  return {
    x: view.position[0] + x * scale,
    y: view.position[1] - y * scale,
    visible: z > 1 / view.distance,
  };
}

function resolveSun(source: EarthSunSource, frame: Frame): EarthSun {
  return typeof source === 'function' ? source(frame) : source;
}

function sunVector(sun: EarthSun, frame: Frame, view: EarthView): Vec3 {
  const point: LonLat = Array.isArray(sun)
    ? sun
    : subsolarPoint(terminatorDate(sun.at, frame.time, sun.speed ?? 3600));
  const vector = earthLonLatToNormal(view, point);
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

export function resolveEarthSun(sun: EarthSunSource, frame: Frame, view: EarthView): Vec3 {
  return sunVector(resolveSun(sun, frame), frame, view);
}

export function sunFacing(lonLat: LonLat, view: EarthView, sun: Vec3): number {
  const normal = earthLonLatToNormal(view, lonLat);
  return normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2];
}

function sunSoftness(sun: EarthSun): number {
  const degrees = Array.isArray(sun) ? DEFAULT_SOFTNESS : (sun.softness ?? DEFAULT_SOFTNESS);
  return Math.max(0.0005, Math.sin(degrees * DEG));
}

function sceneBox(view: EarthView, frame: Frame, halo: number): Box | undefined {
  const silhouette = view.silhouette * view.radius;
  const margin = silhouette * (1 + halo) + 2;
  const x0 = Math.max(0, Math.floor(view.position[0] - margin));
  const y0 = Math.max(0, Math.floor(view.position[1] - margin));
  const x1 = Math.min(frame.width, Math.ceil(view.position[0] + margin));
  const y1 = Math.min(frame.height, Math.ceil(view.position[1] + margin));
  if (x1 <= x0 || y1 <= y0) {
    return undefined;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const biasCache: Rgb = [1, 1, 1];
let biasSource: Rgb | string | undefined;
let biasCached = false;

function tintBias(value: Rgb | string | undefined): Rgb {
  if (biasCached && biasSource === value) {
    return biasCache;
  }
  const raw = Array.isArray(value) ? value : parseRgb(value ?? '');
  const rgb = raw ?? DEFAULT_TINT;
  biasCache[0] = rgb[0] / 255;
  biasCache[1] = rgb[1] / 255;
  biasCache[2] = rgb[2] / 255;
  biasSource = value;
  biasCached = true;
  return biasCache;
}

function gpuLight(
  options: EarthDrawOptions,
): Pick<EarthGpuStyle, 'ambient' | 'atmosphere' | 'limb'> {
  return {
    ambient: options.ambient ?? DEFAULT_AMBIENT,
    atmosphere: options.atmosphere ?? 1,
    limb: options.limb ?? DEFAULT_LIMB,
  };
}

function gpuGain(
  options: EarthDrawOptions,
  soft: number,
): Pick<
  EarthGpuStyle,
  'dayGain' | 'nightGain' | 'nightTint' | 'halo' | 'bloom' | 'glint' | 'soft'
> {
  const bias = tintBias(options.nightTint);
  return {
    dayGain: options.dayGain ?? 1,
    nightGain: options.nightGain ?? 1,
    nightTint: [bias[0], bias[1], bias[2]],
    halo: Math.max(0.001, options.halo ?? DEFAULT_HALO),
    bloom: options.bloom ?? DEFAULT_BLOOM,
    glint: options.glint ?? EARTH_DEFAULT_GLINT,
    soft,
  };
}

function gpuStyle(options: EarthDrawOptions, soft: number): EarthGpuStyle {
  return { ...gpuLight(options), ...gpuGain(options, soft) };
}

function drawEarthGpu(frame: Frame, options: EarthDrawOptions, view: EarthView, box: Box): boolean {
  const sun = resolveSun(options.sun ?? DEFAULT_SUN, frame);
  const scene: EarthGpuScene = {
    width: frame.width,
    height: frame.height,
    view,
    box,
    sun: sunVector(sun, frame, view),
    day: options.day,
    night: options.night,
    style: gpuStyle(options, sunSoftness(sun)),
  };
  return drawEarthWebgl(frame, scene);
}

export function drawEarth(frame: Frame, options: EarthDrawOptions): void {
  if (!options.day && !options.night) {
    return;
  }
  const view = resolveEarthView(frame, options);
  const halo = Math.max(0.001, options.halo ?? DEFAULT_HALO);
  const box = sceneBox(view, frame, halo);
  if (!box) {
    return;
  }
  if (!drawEarthGpu(frame, options, view, box)) {
    throw new Error('earth() needs a GPU-backed WebGL2 context; no CPU globe fallback exists');
  }
}
