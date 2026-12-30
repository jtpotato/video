/** @layout Textured perspective Earth: day/night rasters on the real terminator with a sunlit atmosphere limb */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import type { LoadedRaster, RasterPixels } from '../core/raster.ts';
import type { LonLat } from '../map/projection.ts';
import { type GlobeViewOptions, viewVector } from './globe.ts';
import { parseRgb, type Rgb } from './raster.ts';
import { subsolarPoint, terminatorDate } from './terminator.ts';

const DEG = Math.PI / 180;
const BLOOM_STEP = 4;
const DEFAULT_SOFTNESS = 2.4;

const SUN: Rgb = [1.3, 1.27, 1.22];
const AIR: Rgb = [0.36, 0.56, 0.95];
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

export interface EarthViewOptions extends GlobeViewOptions {
  distance?: number;
}

export interface EarthView {
  position: [number, number];
  radius: number;
  distance: number;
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
  nightTint?: string;
  ambient?: number;
  atmosphere?: number;
  limb?: number;
  halo?: number;
  bloom?: number;
}

export interface EarthProjection {
  x: number;
  y: number;
  visible: boolean;
}

interface EarthScene {
  view: EarthView;
  sun: Vec3;
  soft: number;
  day?: RasterPixels;
  night?: RasterPixels;
  dayGain: number;
  nightGain: number;
  bias: Rgb;
  ambient: number;
  atmosphere: number;
  limb: number;
  bloom: number;
  halo: number;
  box: Box;
  out: Uint8ClampedArray;
  emitter?: BloomBuffers;
  normal: Float64Array;
  geodetic: Float64Array;
  sample: Float32Array;
  color: Float32Array;
  emitted: Float32Array;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BloomBuffers {
  width: number;
  height: number;
  data: Float32Array;
}

const surfaces = new Map<string, OffscreenSurface>();

function surfaceFor(width: number, height: number): OffscreenSurface | undefined {
  const key = `${width}x${height}`;
  const cached = surfaces.get(key);
  if (cached) {
    return cached;
  }
  const created = createOffscreenSurface(width, height);
  if (!created) {
    return undefined;
  }
  if (surfaces.size >= 4) {
    const oldest = surfaces.keys().next().value;
    if (oldest !== undefined) {
      surfaces.delete(oldest);
    }
  }
  surfaces.set(key, created);
  return created;
}

const VIEW_DEFAULTS = { rotation: 0, tilt: 0, distance: 6 };

export function resolveEarthView(frame: Frame, options: EarthViewOptions = {}): EarthView {
  const {
    center = [0, 0] as LonLat,
    rotation,
    tilt,
    distance,
  } = {
    ...VIEW_DEFAULTS,
    ...options,
  };
  const lat0 = center[1] * DEG;
  const units = Math.max(1.06, distance);
  const angle = tilt * DEG;
  return {
    position: [options.x ?? frame.width / 2, options.y ?? frame.height / 2],
    radius: options.radius ?? Math.min(frame.width, frame.height) * 0.4,
    distance: units,
    center: [center[0] + rotation, center[1]],
    cosTilt: Math.cos(angle),
    sinTilt: Math.sin(angle),
    cosLat0: Math.cos(lat0),
    sinLat0: Math.sin(lat0),
    silhouette: units / Math.sqrt(units * units - 1),
  };
}

export function projectEarth(lonLat: LonLat, view: EarthView): EarthProjection {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  const x = vector[0] * view.cosTilt - vector[1] * view.sinTilt;
  const y = vector[0] * view.sinTilt + vector[1] * view.cosTilt;
  const z = vector[2];
  const scale = (view.radius * view.distance) / (view.distance - z);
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
  const vector = viewVector(point[0], point[1], view.center);
  const x = vector[0] * view.cosTilt - vector[1] * view.sinTilt;
  const y = vector[0] * view.sinTilt + vector[1] * view.cosTilt;
  const z = vector[2];
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

export function resolveEarthSun(sun: EarthSunSource, frame: Frame, view: EarthView): Vec3 {
  return sunVector(resolveSun(sun, frame), frame, view);
}

export function sunFacing(lonLat: LonLat, view: EarthView, sun: Vec3): number {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  const x = vector[0] * view.cosTilt - vector[1] * view.sinTilt;
  const y = vector[0] * view.sinTilt + vector[1] * view.cosTilt;
  return x * sun[0] + y * sun[1] + vector[2] * sun[2];
}

function sunSoftness(sun: EarthSun): number {
  const degrees = Array.isArray(sun) ? DEFAULT_SOFTNESS : (sun.softness ?? DEFAULT_SOFTNESS);
  return Math.max(0.0005, Math.sin(degrees * DEG));
}

function smooth(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function wrap(value: number, max: number): number {
  return ((value % max) + max) % max;
}

function pixelsOf(source: EarthSource | undefined): RasterPixels | undefined {
  if (!source) {
    return undefined;
  }
  return 'data' in source ? source : source.pixels();
}

function sampleRaster(raster: RasterPixels, lon: number, lat: number, out: Float32Array): void {
  const fx = ((lon / DEG + 180) / 360) * raster.width;
  const fy = ((90 - lat / DEG) / 180) * raster.height;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const x0 = wrap(ix, raster.width) * 4;
  const x1 = wrap(ix + 1, raster.width) * 4;
  const stride = raster.width * 4;
  const row0 = Math.min(raster.height - 1, Math.max(0, iy)) * stride;
  const row1 = Math.min(raster.height - 1, Math.max(0, iy + 1)) * stride;
  const { data } = raster;
  for (let channel = 0; channel < 3; channel++) {
    const top = data[row0 + x0 + channel]! * (1 - tx) + data[row0 + x1 + channel]! * tx;
    const bottom = data[row1 + x0 + channel]! * (1 - tx) + data[row1 + x1 + channel]! * tx;
    out[channel] = top * (1 - ty) + bottom * ty;
  }
}

function geoPoint(scene: EarthScene, out: Float64Array): void {
  const { view, normal } = scene;
  const wX = view.cosTilt * normal[0]! + view.sinTilt * normal[1]!;
  const wY = -view.sinTilt * normal[0]! + view.cosTilt * normal[1]!;
  const wZ = normal[2]!;
  const sinPhi = view.cosLat0 * wY + view.sinLat0 * wZ;
  const cosDelta = -view.sinLat0 * wY + view.cosLat0 * wZ;
  out[0] = view.center[0] * DEG + Math.atan2(wX, cosDelta);
  out[1] = Math.asin(Math.max(-1, Math.min(1, sinPhi)));
}

function dayLight(scene: EarthScene, cosSun: number, dayMix: number): number {
  const direct = Math.pow(Math.max(0, cosSun), 0.78);
  const dark = 1 - scene.limb * (1 - scene.normal[2]!) ** 2;
  const light = scene.ambient + dayMix * (1 - scene.ambient) * direct;
  return light * dark * scene.dayGain;
}

function addDay(scene: EarthScene, cosSun: number, dayMix: number): void {
  if (!scene.day) {
    return;
  }
  geoPoint(scene, scene.geodetic);
  sampleRaster(scene.day, scene.geodetic[0]!, scene.geodetic[1]!, scene.sample);
  const light = dayLight(scene, cosSun, dayMix);
  for (let channel = 0; channel < 3; channel++) {
    scene.color[channel]! += scene.sample[channel]! * SUN[channel]! * light;
  }
}

function addNight(scene: EarthScene, px: number, py: number, nightMix: number): void {
  if (!scene.night || nightMix <= 0.002) {
    return;
  }
  geoPoint(scene, scene.geodetic);
  sampleRaster(scene.night, scene.geodetic[0]!, scene.geodetic[1]!, scene.sample);
  const peak = Math.max(scene.sample[0]!, scene.sample[1]!, scene.sample[2]!) / 255;
  const lift = Math.max(0, peak - 0.2) / 0.8;
  const glow = Math.pow(lift, 1.4) * nightMix * scene.nightGain;
  if (glow <= 0.002) {
    return;
  }
  for (let channel = 0; channel < 3; channel++) {
    const lit = scene.sample[channel]! * glow * scene.bias[channel]!;
    scene.color[channel]! += lit;
    scene.emitted[channel] = lit;
  }
  if (scene.emitter) {
    registerBloom(scene.emitter, px, py, scene.emitted);
  }
}

function addAir(scene: EarthScene, cosSun: number): void {
  const lit = smooth(-0.06, 0.3, cosSun);
  if (lit <= 0 || scene.atmosphere <= 0) {
    return;
  }
  const rim = Math.pow(1 - scene.normal[2]!, 4) * scene.atmosphere * 0.5 * lit;
  for (let channel = 0; channel < 3; channel++) {
    scene.color[channel]! += AIR[channel]! * rim * 255;
  }
}

function writePixel(scene: EarthScene, px: number, py: number, rho: number): void {
  const { normal, sun, view } = scene;
  const cosSun = normal[0]! * sun[0]! + normal[1]! * sun[1]! + normal[2]! * sun[2]!;
  const dayMix = smooth(-scene.soft, scene.soft * 1.8, cosSun);
  scene.color[0] = 0;
  scene.color[1] = 0;
  scene.color[2] = 0;
  addDay(scene, cosSun, dayMix);
  addNight(scene, px, py, 1 - dayMix);
  addAir(scene, cosSun);
  const offset = (py * scene.box.width + px) * 4;
  const coverage = Math.min(1, Math.max(0, (view.silhouette - rho) * view.radius + 0.5));
  scene.out[offset] = Math.min(255, scene.color[0]!);
  scene.out[offset + 1] = Math.min(255, scene.color[1]!);
  scene.out[offset + 2] = Math.min(255, scene.color[2]!);
  scene.out[offset + 3] = coverage * 255;
}

function screenDelta(scene: EarthScene, px: number, py: number): [number, number] {
  const { view, box } = scene;
  return [
    (box.x + px + 0.5 - view.position[0]) / view.radius,
    (view.position[1] - (box.y + py + 0.5)) / view.radius,
  ];
}

function hitSphere(scene: EarthScene, sx: number, sy: number): boolean {
  const d = scene.view.distance;
  const length = Math.sqrt(sx * sx + sy * sy + d * d);
  const dx = sx / length;
  const dy = sy / length;
  const dz = -d / length;
  const b = d * dz;
  const discriminant = b * b - (d * d - 1);
  if (discriminant <= 0) {
    return false;
  }
  const t = -b - Math.sqrt(discriminant);
  scene.normal[0] = t * dx;
  scene.normal[1] = t * dy;
  scene.normal[2] = d + t * dz;
  return true;
}

function writeHalo(scene: EarthScene, px: number, py: number): void {
  const { view, sun } = scene;
  if (scene.atmosphere <= 0) {
    return;
  }
  const [sx, sy] = screenDelta(scene, px, py);
  const rho = Math.hypot(sx, sy) || 1;
  const silhouette = view.silhouette * view.radius;
  const span = silhouette * scene.halo;
  const distance = rho * view.radius - silhouette;
  if (distance <= 0 || distance >= span) {
    return;
  }
  const facing = (sx * sun[0]! + sy * sun[1]!) / rho;
  const gate = smooth(-0.2, 0.35, facing);
  const falloff = 1 - distance / span;
  const alpha = falloff * falloff * 0.1 * gate * scene.atmosphere;
  if (alpha <= 0.002) {
    return;
  }
  const offset = (py * scene.box.width + px) * 4;
  scene.out[offset] = 110;
  scene.out[offset + 1] = 165;
  scene.out[offset + 2] = 235;
  scene.out[offset + 3] = alpha * 255;
}

function renderRow(scene: EarthScene, py: number): void {
  const { box } = scene;
  for (let px = 0; px < box.width; px++) {
    const [sx, sy] = screenDelta(scene, px, py);
    const rho = Math.hypot(sx, sy);
    if (hitSphere(scene, sx, sy)) {
      writePixel(scene, px, py, rho);
    } else {
      writeHalo(scene, px, py);
    }
  }
}

function bloomBox(width: number, height: number): BloomBuffers {
  const bloomWidth = Math.ceil(width / BLOOM_STEP);
  const bloomHeight = Math.ceil(height / BLOOM_STEP);
  return {
    width: bloomWidth,
    height: bloomHeight,
    data: new Float32Array(bloomWidth * bloomHeight * 3),
  };
}

function registerBloom(buffer: BloomBuffers, px: number, py: number, emitted: Float32Array): void {
  const bx = Math.min(buffer.width - 1, Math.floor(px / BLOOM_STEP));
  const by = Math.min(buffer.height - 1, Math.floor(py / BLOOM_STEP));
  const index = (by * buffer.width + bx) * 3;
  for (let channel = 0; channel < 3; channel++) {
    if (emitted[channel]! > buffer.data[index + channel]!) {
      buffer.data[index + channel] = emitted[channel]!;
    }
  }
}

interface BlurSpec {
  width: number;
  height: number;
  radius: number;
}

function blurPass(
  source: Float32Array,
  target: Float32Array,
  spec: BlurSpec,
  horizontal: boolean,
): void {
  const { width, height, radius } = spec;
  const span = radius * 2 + 1;
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  for (let line = 0; line < lines; line++) {
    const at = (index: number) => {
      const clamped = horizontal
        ? line * width + Math.min(width - 1, Math.max(0, index))
        : Math.min(height - 1, Math.max(0, index)) * width + line;
      return clamped * 3;
    };
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let step = -radius; step <= radius; step++) {
      const base = at(step);
      sumR += source[base]!;
      sumG += source[base + 1]!;
      sumB += source[base + 2]!;
    }
    for (let index = 0; index < length; index++) {
      const base = at(index);
      target[base] = sumR / span;
      target[base + 1] = sumG / span;
      target[base + 2] = sumB / span;
      const entering = at(index + radius + 1);
      const leaving = at(index - radius);
      sumR += source[entering]! - source[leaving]!;
      sumG += source[entering + 1]! - source[leaving + 1]!;
      sumB += source[entering + 2]! - source[leaving + 2]!;
    }
  }
}

function boxBloom(buffer: BloomBuffers, radius: number): Float32Array {
  const temp = new Float32Array(buffer.data.length);
  const result = new Float32Array(buffer.data.length);
  const spec: BlurSpec = { width: buffer.width, height: buffer.height, radius };
  blurPass(buffer.data, temp, spec, true);
  blurPass(temp, result, spec, false);
  return result;
}

function bloomSample(buffer: BloomBuffers, px: number, py: number, out: Float32Array): void {
  const fx = (px + 0.5) / BLOOM_STEP - 0.5;
  const fy = (py + 0.5) / BLOOM_STEP - 0.5;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const { width, height, data } = buffer;
  const x0 = Math.min(width - 1, Math.max(0, ix));
  const x1 = Math.min(width - 1, Math.max(0, ix + 1));
  const y0 = Math.min(height - 1, Math.max(0, iy));
  const y1 = Math.min(height - 1, Math.max(0, iy + 1));
  const weights = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  const bases = [
    (y0 * width + x0) * 3,
    (y0 * width + x1) * 3,
    (y1 * width + x0) * 3,
    (y1 * width + x1) * 3,
  ];
  for (let channel = 0; channel < 3; channel++) {
    let sum = 0;
    for (let corner = 0; corner < 4; corner++) {
      sum += data[bases[corner]! + channel]! * weights[corner]!;
    }
    out[channel] = sum;
  }
}

function addBloom(scene: EarthScene, blurred: Float32Array): void {
  const { box, out, emitter, bloom } = scene;
  if (!emitter) {
    return;
  }
  const buffer: BloomBuffers = { width: emitter.width, height: emitter.height, data: blurred };
  const sample = new Float32Array(3);
  for (let py = 0; py < box.height; py++) {
    for (let px = 0; px < box.width; px++) {
      const offset = (py * box.width + px) * 4;
      if (out[offset + 3] === 0) {
        continue;
      }
      bloomSample(buffer, px, py, sample);
      out[offset] = Math.min(255, out[offset]! + sample[0]! * bloom);
      out[offset + 1] = Math.min(255, out[offset + 1]! + sample[1]! * bloom);
      out[offset + 2] = Math.min(255, out[offset + 2]! + sample[2]! * bloom);
    }
  }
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

function tintBias(color: string | undefined): Rgb {
  const rgb = parseRgb(color ?? '') ?? DEFAULT_TINT;
  return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
}

function shadeStyle(
  options: EarthDrawOptions,
): Pick<
  EarthScene,
  'dayGain' | 'nightGain' | 'bias' | 'ambient' | 'atmosphere' | 'limb' | 'bloom'
> {
  return {
    dayGain: options.dayGain ?? 1,
    nightGain: options.nightGain ?? 1.2,
    bias: tintBias(options.nightTint),
    ambient: options.ambient ?? 0.022,
    atmosphere: options.atmosphere ?? 1,
    limb: options.limb ?? 0.3,
    bloom: options.bloom ?? 0.3,
  };
}

function createScene(
  frame: Frame,
  options: EarthDrawOptions,
  view: EarthView,
  target: EarthTarget,
): EarthScene {
  const sun = resolveSun(options.sun ?? DEFAULT_SUN, frame);
  return {
    ...shadeStyle(options),
    view,
    sun: sunVector(sun, frame, view),
    soft: sunSoftness(sun),
    day: pixelsOf(options.day),
    night: pixelsOf(options.night),
    halo: target.halo,
    box: target.box,
    out: target.image.data,
    emitter: target.emitter,
    normal: new Float64Array(3),
    geodetic: new Float64Array(2),
    sample: new Float32Array(3),
    color: new Float32Array(3),
    emitted: new Float32Array(3),
  };
}

interface EarthTarget {
  view: EarthView;
  halo: number;
  box: Box;
  surface: OffscreenSurface;
  image: ImageData;
  emitter?: BloomBuffers;
}

function prepareEarth(frame: Frame, options: EarthDrawOptions): EarthTarget | undefined {
  const view = resolveEarthView(frame, options);
  const halo = Math.max(0.001, options.halo ?? 0.04);
  const box = sceneBox(view, frame, halo);
  const surface = box ? surfaceFor(box.width, box.height) : undefined;
  if (!box || !surface) {
    return undefined;
  }
  const image = surface.ctx.createImageData(box.width, box.height);
  const emitter =
    options.night && (options.bloom ?? 0.3) > 0 ? bloomBox(box.width, box.height) : undefined;
  return { view, halo, box, surface, image, emitter };
}

export function drawEarth(frame: Frame, options: EarthDrawOptions): void {
  if (!options.day && !options.night) {
    return;
  }
  const target = prepareEarth(frame, options);
  if (!target) {
    return;
  }
  const { view, box, surface, image, emitter } = target;
  const scene = createScene(frame, options, view, target);
  for (let py = 0; py < box.height; py++) {
    renderRow(scene, py);
  }
  if (emitter) {
    addBloom(scene, boxBloom(emitter, 3));
  }
  surface.ctx.putImageData(image, 0, 0);
  frame.ctx.drawImage(surface.canvas, box.x, box.y);
}
