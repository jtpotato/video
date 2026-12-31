/** @layout Film-stock pass: optics, depth of field, shutter, glow, weave, grade, grain */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import {
  circleOfConfusion,
  cocModel,
  type DepthField,
  type PhotoLens,
  type ShutterField,
  signedCoC,
} from '../core/photo.ts';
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
const MAX_TABLES = 4;
const MAX_BUFFERS = 4;
const GRAIN_GAIN = 2.6;
const BLOOM_GAIN = 9;
const HALATION_GAIN = 7;
const GLOW_DIVISOR = 8;
const GLOW_MIN = 8;
const GLOW_MID_MIN = 4;
const WEIGHT_UNIT = 256;
const WEIGHT_ROUND = 32768;

interface Size {
  width: number;
  height: number;
}

const surfaceCache = new Map<string, OffscreenSurface>();
const tablesCache = new Map<string, GradeTables>();
const buffersCache = new Map<string, SizeBuffers>();

function surface(slot: string, width: number, height: number): OffscreenSurface | undefined {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const key = `${platformEpoch()}:${slot}:${w}x${h}`;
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

function evict<K, V>(map: Map<K, V>, limit: number): void {
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    map.delete(oldest);
  }
}

function reset(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.setLineDash([]);
}

function snapshot(target: OffscreenSurface, ctx: CanvasRenderingContext2D, size: Size): void {
  reset(target.ctx);
  target.ctx.drawImage(ctx.canvas, 0, 0, size.width, size.height);
}

function noise(seed: number, salt: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967295;
}

function softOffset(look: FilmLook, scale: number): number {
  const requested = look.mtfSoftness * scale;
  return requested > 0.05 ? Math.max(1, Math.round(requested)) : 0;
}

interface DepthOptions {
  frame: Frame;
  request: FilmFrame;
  scale: number;
}

interface MaskOptions {
  mask: OffscreenSurface;
  field: Float32Array;
  cols: number;
  rows: number;
  maxBlur: number;
}

function buildDepthMask(options: MaskOptions): boolean {
  const { mask, field, cols, rows, maxBlur } = options;
  const ctx = mask.ctx;
  if (typeof ctx.createImageData !== 'function' || typeof ctx.putImageData !== 'function') {
    return false;
  }
  const image = ctx.createImageData(cols, rows);
  const data = image.data;
  let any = false;
  for (let i = 0; i < field.length; i++) {
    const alpha = Math.max(0, Math.min(1, field[i]! / maxBlur));
    if (alpha > 0.08) {
      any = true;
    }
    data[i * 4] = 255;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = Math.round(alpha * 255);
  }
  ctx.putImageData(image, 0, 0);
  return any;
}

interface DepthBlur {
  lens: PhotoLens;
  depth: DepthField;
  focus: number;
  maxBlur: number;
}

function depthBlurOf(request: FilmFrame, scale: number): DepthBlur | undefined {
  const lens = request.look.lens;
  const depth = request.depth;
  if (!lens || !depth || !(lens.stop > 0)) {
    return undefined;
  }
  const focus = lens.focus ?? request.targetDepth;
  const maxBlur = (lens.maxBlur ?? 10) * scale;
  return focus === undefined || !(maxBlur > 0.2) ? undefined : { lens, depth, focus, maxBlur };
}

function depthMask(depth: DepthField, lens: PhotoLens, focus: number, maxBlur: number): boolean {
  const mask = surface('dofmask', depth.cols, depth.rows);
  if (!mask) {
    return false;
  }
  const relative = depth.relative ? cocModel(lens, focus, maxBlur, { relative: true }) : undefined;
  const field = new Float32Array(depth.field.length);
  for (let i = 0; i < field.length; i++) {
    const depthValue = depth.field[i]!;
    field[i] = relative
      ? Math.abs(signedCoC(relative, depthValue))
      : circleOfConfusion(lens, depthValue, focus, maxBlur);
  }
  return buildDepthMask({ mask, field, cols: depth.cols, rows: depth.rows, maxBlur });
}

function drawDepthOfField(options: DepthOptions): void {
  const { frame, request, scale } = options;
  const blur = depthBlurOf(request, scale);
  if (!blur || !depthMask(blur.depth, blur.lens, blur.focus, blur.maxBlur)) {
    return;
  }
  const mask = surface('dofmask', blur.depth.cols, blur.depth.rows);
  const div = blur.maxBlur > 6 * scale ? 4 : 2;
  const sw = Math.max(4, Math.ceil(frame.width / div));
  const sh = Math.max(4, Math.ceil(frame.height / div));
  const small = surface('dofsmall', sw, sh);
  if (!mask || !small) {
    return;
  }
  reset(small.ctx);
  small.ctx.imageSmoothingEnabled = true;
  small.ctx.clearRect(0, 0, sw, sh);
  small.ctx.drawImage(frame.rawCtx.canvas, 0, 0, frame.width, frame.height, 0, 0, sw, sh);
  small.ctx.globalCompositeOperation = 'destination-in';
  small.ctx.drawImage(mask.canvas, 0, 0, blur.depth.cols, blur.depth.rows, 0, 0, sw, sh);
  reset(small.ctx);
  reset(frame.rawCtx);
  frame.rawCtx.imageSmoothingEnabled = false;
  frame.rawCtx.drawImage(small.canvas, 0, 0, sw, sh, 0, 0, frame.width, frame.height);
  frame.rawCtx.imageSmoothingEnabled = true;
}

function shutterReach(motion: Vec2 | undefined): number {
  return motion === undefined ? 0 : Math.round(Math.hypot(motion[0], motion[1]));
}

function drawShutter(frame: Frame, scratch: OffscreenSurface, motion: Vec2): void {
  const length = Math.hypot(motion[0], motion[1]);
  const reach = shutterReach(motion);
  if (reach < 1) {
    return;
  }
  snapshot(scratch, frame.rawCtx, frame.size);
  reset(frame.rawCtx);
  frame.rawCtx.clearRect(0, 0, frame.width, frame.height);
  const taps = Math.max(2, Math.min(6, reach + 1));
  const ux = motion[0] / length;
  const uy = motion[1] / length;
  frame.rawCtx.globalCompositeOperation = 'lighter';
  frame.rawCtx.globalAlpha = 1 / taps;
  for (let i = 0; i < taps; i++) {
    const t = i / (taps - 1) - 0.5;
    const ox = Math.round(t * reach * ux);
    const oy = Math.round(t * reach * uy);
    frame.rawCtx.drawImage(scratch.canvas, ox, oy);
  }
  reset(frame.rawCtx);
}

function canvasCovers(frame: Frame): boolean {
  const canvas = frame.rawCtx.canvas as { width?: number; height?: number };
  return (canvas.width ?? 0) >= frame.width && (canvas.height ?? 0) >= frame.height;
}

export function filmOpticsNeeded(request: FilmFrame, scale: number): boolean {
  return depthBlurOf(request, scale) !== undefined || shutterReach(request.motion) >= 1;
}

export function drawFilmOptics(frame: Frame, request: FilmFrame): void {
  if (!canvasCovers(frame)) {
    return;
  }
  const { width, height } = frame;
  const scale = height / 1080;
  reset(frame.rawCtx);
  drawDepthOfField({ frame, request, scale });
  if (shutterReach(request.motion) >= 1) {
    const scratch = surface('scratch', width, height);
    if (scratch && request.motion) {
      drawShutter(frame, scratch, request.motion);
    }
  }
}

function glowActive(look: FilmLook): boolean {
  return look.bloomIntensity > 0 || look.halationIntensity > 0 || look.diffusion > 0.0005;
}

function glowWeight(value: number, threshold: number): number {
  if (!(value > threshold)) {
    return 0;
  }
  const t = (value - threshold) / Math.max(1e-6, 1 - threshold);
  return t * t;
}

function paintGlow(source: Uint8ClampedArray, target: Uint8ClampedArray, look: FilmLook): void {
  const bloom = look.bloomIntensity * BLOOM_GAIN;
  const halo = look.halationIntensity * HALATION_GAIN;
  const diffuse = look.diffusion;
  for (let i = 0; i < source.length; i += 4) {
    const r = source[i]!;
    const g = source[i + 1]!;
    const b = source[i + 2]!;
    const peak = Math.max(r, g, b) / 255;
    const bloomW = glowWeight(peak, look.bloomThreshold) * bloom;
    const haloW = glowWeight(peak, look.halationThreshold) * halo;
    target[i] = Math.min(255, r * (bloomW + diffuse) + 255 * haloW);
    target[i + 1] = Math.min(255, g * (bloomW + diffuse) + 104 * haloW);
    target[i + 2] = Math.min(255, b * (bloomW + diffuse) + 52 * haloW);
    target[i + 3] = 255;
  }
}

interface AxisWeights {
  low: Int16Array;
  high: Int16Array;
  weight: Uint16Array;
}

function axisWeights(dstSize: number, srcSize: number): AxisWeights {
  const low = new Int16Array(dstSize);
  const high = new Int16Array(dstSize);
  const weight = new Uint16Array(dstSize);
  for (let d = 0; d < dstSize; d++) {
    const f = ((d + 0.5) * srcSize) / dstSize - 0.5;
    let a = Math.floor(f);
    let frac = f - a;
    if (a < 0) {
      a = 0;
      frac = 0;
    } else if (a >= srcSize - 1) {
      a = srcSize - 1;
      frac = 0;
    }
    low[d] = a;
    high[d] = a + 1 < srcSize ? a + 1 : a;
    weight[d] = Math.round(frac * WEIGHT_UNIT);
  }
  return { low, high, weight };
}

interface GlowGeometry {
  sw: number;
  sh: number;
  mw: number;
  mh: number;
  downX: AxisWeights;
  downY: AxisWeights;
  upX: AxisWeights;
  upY: AxisWeights;
}

interface SizeBuffers {
  tmp: Uint32Array;
  tmp2: Uint32Array;
  mid: Uint32Array;
  zeroMid: Uint32Array;
  glowSource: Uint8ClampedArray;
  glowPainted: Uint8ClampedArray;
  geometry: GlowGeometry;
}

function glowGeometry(width: number, height: number): GlowGeometry {
  const sw = Math.max(GLOW_MIN, Math.ceil(width / GLOW_DIVISOR));
  const sh = Math.max(GLOW_MIN, Math.ceil(height / GLOW_DIVISOR));
  const mw = Math.max(GLOW_MID_MIN, Math.ceil(width / 2));
  const mh = Math.max(GLOW_MID_MIN, Math.ceil(height / 2));
  return {
    sw,
    sh,
    mw,
    mh,
    downX: axisWeights(sw, width),
    downY: axisWeights(sh, height),
    upX: axisWeights(mw, sw),
    upY: axisWeights(mh, sh),
  };
}

function buffersFor(width: number, height: number): SizeBuffers {
  const key = `${platformEpoch()}:${width}x${height}`;
  const hit = buffersCache.get(key);
  if (hit) {
    return hit;
  }
  const geometry = glowGeometry(width, height);
  const midSize = geometry.mw * geometry.mh;
  const smallSize = geometry.sw * geometry.sh * 4;
  const created: SizeBuffers = {
    tmp: new Uint32Array(width * height),
    tmp2: new Uint32Array(width * height),
    mid: new Uint32Array(midSize),
    zeroMid: new Uint32Array(midSize),
    glowSource: new Uint8ClampedArray(smallSize),
    glowPainted: new Uint8ClampedArray(smallSize),
    geometry,
  };
  buffersCache.set(key, created);
  evict(buffersCache, MAX_BUFFERS);
  return created;
}

interface GlowDownOptions {
  source: Uint32Array;
  target: Uint8ClampedArray;
  width: number;
  geometry: GlowGeometry;
}

function downscaleGlow(options: GlowDownOptions): void {
  const { source, target, width, geometry } = options;
  const { sw, sh, downX, downY } = geometry;
  for (let y = 0; y < sh; y++) {
    const row0 = downY.low[y]! * width;
    const row1 = downY.high[y]! * width;
    const wy = downY.weight[y]!;
    const wy0 = WEIGHT_UNIT - wy;
    for (let x = 0; x < sw; x++) {
      const x0 = downX.low[x]!;
      const x1 = downX.high[x]!;
      const wx = downX.weight[x]!;
      const wx0 = WEIGHT_UNIT - wx;
      const w00 = wx0 * wy0;
      const w10 = wx * wy0;
      const w01 = wx0 * wy;
      const w11 = wx * wy;
      const p00 = source[row0 + x0]!;
      const p10 = source[row0 + x1]!;
      const p01 = source[row1 + x0]!;
      const p11 = source[row1 + x1]!;
      const o = (y * sw + x) * 4;
      for (let c = 0; c < 3; c++) {
        const shift = c * 8;
        const sum =
          ((p00 >> shift) & 255) * w00 +
          ((p10 >> shift) & 255) * w10 +
          ((p01 >> shift) & 255) * w01 +
          ((p11 >> shift) & 255) * w11;
        target[o + c] = sum >> 16;
      }
      target[o + 3] = 255;
    }
  }
}

interface GlowUpOptions {
  source: Uint8ClampedArray;
  target: Uint32Array;
  geometry: GlowGeometry;
}

function upsampleGlow(options: GlowUpOptions): void {
  const { source, target, geometry } = options;
  const { sw, mw, mh, upX, upY } = geometry;
  for (let y = 0; y < mh; y++) {
    const row0 = upY.low[y]! * sw;
    const row1 = upY.high[y]! * sw;
    const wy = upY.weight[y]!;
    const wy0 = WEIGHT_UNIT - wy;
    for (let x = 0; x < mw; x++) {
      const x0 = upX.low[x]!;
      const x1 = upX.high[x]!;
      const wx = upX.weight[x]!;
      const wx0 = WEIGHT_UNIT - wx;
      const w00 = wx0 * wy0;
      const w10 = wx * wy0;
      const w01 = wx0 * wy;
      const w11 = wx * wy;
      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;
      const r =
        (source[i00]! * w00 + source[i10]! * w10 + source[i01]! * w01 + source[i11]! * w11) >> 16;
      const g =
        (source[i00 + 1]! * w00 +
          source[i10 + 1]! * w10 +
          source[i01 + 1]! * w01 +
          source[i11 + 1]! * w11) >>
        16;
      const b =
        (source[i00 + 2]! * w00 +
          source[i10 + 2]! * w10 +
          source[i01 + 2]! * w01 +
          source[i11 + 2]! * w11) >>
        16;
      target[y * mw + x] = 0xff000000 | (b << 16) | (g << 8) | r;
    }
  }
}

function renderGlow(
  source: Uint32Array,
  width: number,
  look: FilmLook,
  buffers: SizeBuffers,
): void {
  const geometry = buffers.geometry;
  downscaleGlow({ source, target: buffers.glowSource, width, geometry });
  paintGlow(buffers.glowSource, buffers.glowPainted, look);
  upsampleGlow({ source: buffers.glowPainted, target: buffers.mid, geometry });
}

function clampInt(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

interface MapOptions {
  size: Size;
  distortion: number;
  safe: boolean;
}

function barrelIndex(x: number, y: number, size: Size, k1: number): number {
  const u = (x / size.width) * 2 - 1;
  const v = (y / size.height) * 2 - 1;
  const factor = 1 + k1 * (u * u + v * v);
  const sx = Math.max(0, Math.min(size.width - 1, Math.floor(((u * factor + 1) / 2) * size.width)));
  const sy = Math.max(
    0,
    Math.min(size.height - 1, Math.floor(((v * factor + 1) / 2) * size.height)),
  );
  return sy * size.width + sx;
}

function buildMap(options: MapOptions): Int32Array {
  const { size, distortion, safe } = options;
  const map = new Int32Array(size.width * size.height);
  const maxX = safe ? Math.max(0, size.width - 3) : size.width - 1;
  const minX = safe ? Math.min(1, maxX) : 0;
  const maxY = safe ? Math.max(0, size.height - 2) : size.height - 1;
  const minY = safe ? Math.min(1, maxY) : 0;
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const source = distortion === 0 ? y * size.width + x : barrelIndex(x, y, size, distortion);
      const sy = clampInt(Math.floor(source / size.width), minY, maxY);
      const sx = clampInt(source - Math.floor(source / size.width) * size.width, minX, maxX);
      map[y * size.width + x] = sy * size.width + sx;
    }
  }
  return map;
}

function cornerWeight(r2: number): number {
  return r2 > 0.3 ? Math.round(Math.min(1, (r2 - 0.3) * 2.4) * 255) : 0;
}

function effectiveWeight(blend: number, shift: number): number {
  return clampInt(blend + (((256 - blend) * shift) >> 8), 0, 255);
}

interface WeightsOptions {
  size: Size;
  look: FilmLook;
  scale: number;
}

interface Weights {
  wR: Uint8Array;
  wG: Uint8Array;
  wB: Uint8Array;
}

function chromaticShifts(size: Size, look: FilmLook, scale: number): Int16Array | undefined {
  if (!(look.chromaticAberration * scale > 0.01)) {
    return undefined;
  }
  const halfDiag = Math.hypot(size.width / 2, size.height / 2);
  const shifts = new Int16Array(size.width);
  for (let x = 0; x < size.width; x++) {
    const u = (x - size.width / 2) / halfDiag;
    shifts[x] = Math.round(look.chromaticAberration * scale * u * 256);
  }
  return shifts;
}

interface FillWeightsOptions {
  size: Size;
  weights: Weights;
  soft: number;
  corner: boolean;
  shifts?: Int16Array;
}

function fillWeights(options: FillWeightsOptions): void {
  const { size, weights, soft, corner, shifts } = options;
  const { wR, wG, wB } = weights;
  const halfDiag = Math.hypot(size.width / 2, size.height / 2);
  for (let y = 0; y < size.height; y++) {
    const dy = (y - size.height / 2) / halfDiag;
    for (let x = 0; x < size.width; x++) {
      const dx = (x - size.width / 2) / halfDiag;
      const edge = corner ? cornerWeight(dx * dx + dy * dy) : 0;
      const blend = edge > soft ? edge : soft;
      const shift = shifts ? shifts[x]! : 0;
      const index = y * size.width + x;
      wG[index] = blend;
      wR[index] = effectiveWeight(blend, shift);
      wB[index] = effectiveWeight(blend, -shift);
    }
  }
}

function buildWeights(options: WeightsOptions): Weights | undefined {
  const { size, look, scale } = options;
  const soft = softOffset(look, scale) > 0 ? 128 : 0;
  const corner = look.cornerSoftness * scale > 0.01;
  const shifts = chromaticShifts(size, look, scale);
  if (!corner && soft === 0 && shifts === undefined) {
    return undefined;
  }
  const length = size.width * size.height;
  const weights = {
    wR: new Uint8Array(length),
    wG: new Uint8Array(length),
    wB: new Uint8Array(length),
  };
  fillWeights({ size, weights, soft, corner, shifts });
  return weights;
}

interface SpatialTables {
  keep257: Uint16Array;
  add: Uint32Array;
}

function buildSpatial(size: Size, look: FilmLook): SpatialTables {
  const length = size.width * size.height;
  const keep257 = new Uint16Array(length);
  const add = new Uint32Array(length);
  const lift = Math.max(0, look.toeLift);
  if (!(look.vignette > 0) && !(lift > 0)) {
    keep257.fill(65535);
    return { keep257, add };
  }
  const wr = 1;
  const wg = Math.max(0, 1 - 0.28 * look.toeWarmth - 0.25 * look.printWarmth);
  const wb = Math.max(0, 1 - 0.55 * look.toeWarmth - 0.7 * look.printWarmth);
  const halfW = size.width / 2;
  const halfH = size.height / 2;
  const diagonal = halfW * halfW + halfH * halfH;
  for (let y = 0; y < size.height; y++) {
    const dy = (y - halfH) * (y - halfH);
    for (let x = 0; x < size.width; x++) {
      const dx = (x - halfW) * (x - halfW);
      const falloff = Math.min(1, (dx + dy) / diagonal);
      const vignette = Math.max(0, Math.min(1, look.vignette * falloff * falloff));
      const alpha = Math.min(1, vignette + lift);
      const ratio = alpha > 1e-5 ? Math.min(1, lift / alpha) : 0;
      const a8 = Math.round(alpha * 255);
      const addR = Math.round((Math.round(255 * wr * ratio) * a8) / 255);
      const addG = Math.round((Math.round(255 * wg * ratio) * a8) / 255);
      const addB = Math.round((Math.round(255 * wb * ratio) * a8) / 255);
      const index = y * size.width + x;
      keep257[index] = (255 - a8) * 257;
      add[index] = (addB << 16) | (addG << 8) | addR;
    }
  }
  return { keep257, add };
}

function analyticContrast(amount: number): Uint8Array {
  const lut = new Uint8Array(512);
  const alpha = Math.min(1, amount);
  const a8 = Math.round(alpha * 255);
  for (let d = 0; d < 256; d++) {
    const dn = d / 255;
    const ov = dn < 0.5 ? 2 * dn * dn : 1 - 2 * (1 - dn) * (1 - dn);
    lut[d] = Math.round((d * (255 - a8) + Math.round(ov * 255) * a8) / 255);
  }
  return lut;
}

function identityContrast(): Uint8Array {
  const lut = new Uint8Array(512);
  for (let i = 0; i < 256; i++) {
    lut[i] = i;
  }
  return lut;
}

function probeContrast(amount: number, lut: Uint8Array): boolean {
  const surf = createOffscreenSurface(256, 1);
  if (
    !surf ||
    typeof surf.ctx.createImageData !== 'function' ||
    typeof surf.ctx.getImageData !== 'function'
  ) {
    return false;
  }
  const ctx = surf.ctx;
  reset(ctx);
  const image = ctx.createImageData(256, 1);
  for (let x = 0; x < 256; x++) {
    image.data[x * 4] = x;
    image.data[x * 4 + 1] = x;
    image.data[x * 4 + 2] = x;
    image.data[x * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(1, amount);
  ctx.drawImage(surf.canvas, 0, 0);
  reset(ctx);
  const out = ctx.getImageData(0, 0, 256, 1);
  if (!out || !out.data) {
    return false;
  }
  for (let x = 0; x < 256; x++) {
    lut[x] = out.data[x * 4]!;
  }
  return true;
}

function buildContrast(amount: number): Uint8Array {
  const active = amount > 0.004;
  const lut = active ? analyticContrast(amount) : identityContrast();
  if (active) {
    probeContrast(amount, lut);
  }
  for (let i = 256; i < 512; i++) {
    lut[i] = lut[255]!;
  }
  return lut;
}

function zeroWeights(size: Size): Weights {
  const length = size.width * size.height;
  return { wR: new Uint8Array(length), wG: new Uint8Array(length), wB: new Uint8Array(length) };
}

type ResampleMode = 'identity' | 'nearest' | 'bilinear';

interface GradeTables {
  width: number;
  height: number;
  mode: ResampleMode;
  map?: Int32Array;
  weights?: Weights;
  spatial: SpatialTables;
  contrast: Uint8Array;
  glow: boolean;
}

function tableKey(size: Size, look: FilmLook, scale: number): string {
  return [
    platformEpoch(),
    size.width,
    size.height,
    scale,
    look.distortion,
    look.chromaticAberration,
    look.cornerSoftness,
    look.mtfSoftness,
    look.gateWeave,
    look.vignette,
    look.toeLift,
    look.toeWarmth,
    look.printWarmth,
    look.logContrast,
    look.bloomIntensity,
    look.halationIntensity,
    look.diffusion,
  ].join('|');
}

interface ResamplePlan {
  mode: ResampleMode;
  map?: Int32Array;
  weights?: Weights;
}

function resamplePlan(size: Size, look: FilmLook, scale: number): ResamplePlan {
  const weave = look.gateWeave * scale > 0.0001;
  const weights = buildWeights({ size, look, scale });
  const distortion = Math.abs(look.distortion) > 1e-6;
  const bilinear = weave || weights !== undefined;
  if (bilinear) {
    const map = buildMap({ size, distortion: distortion ? look.distortion : 0, safe: true });
    return { mode: 'bilinear', map, weights: weights ?? zeroWeights(size) };
  }
  if (distortion) {
    return { mode: 'nearest', map: buildMap({ size, distortion: look.distortion, safe: false }) };
  }
  return { mode: 'identity' };
}

function gradeTables(size: Size, look: FilmLook, scale: number): GradeTables {
  const key = tableKey(size, look, scale);
  const hit = tablesCache.get(key);
  if (hit) {
    return hit;
  }
  const plan = resamplePlan(size, look, scale);
  const tables: GradeTables = {
    width: size.width,
    height: size.height,
    mode: plan.mode,
    map: plan.map,
    weights: plan.weights,
    spatial: buildSpatial(size, look),
    contrast: buildContrast(look.logContrast - 1),
    glow: glowActive(look),
  };
  tablesCache.set(key, tables);
  evict(tablesCache, MAX_TABLES);
  return tables;
}

interface ResampleOptions {
  source: Uint32Array;
  target: Uint32Array;
  tables: GradeTables;
  width: number;
  height: number;
  weaveX: number;
}

function resampleNearest(source: Uint32Array, target: Uint32Array, map: Int32Array): void {
  for (let i = 0; i < map.length; i++) {
    target[i] = source[map[i]!]!;
  }
}

interface VerticalWeaveOptions {
  source: Uint32Array;
  target: Uint32Array;
  width: number;
  height: number;
  weaveY: number;
}

function verticalWeave(options: VerticalWeaveOptions): void {
  const { source, target, width, height, weaveY } = options;
  const v = -weaveY;
  const vwrap = v >> 8;
  const vw = v & 255;
  for (let y = 0; y < height; y++) {
    let row0 = y + vwrap;
    let row1 = row0 + 1;
    if (row0 < 0) {
      row0 = 0;
      row1 = 0;
    } else if (row1 >= height) {
      row0 = height - 1;
      row1 = height - 1;
    }
    const base0 = row0 * width;
    const base1 = row1 * width;
    const out = y * width;
    for (let x = 0; x < width; x++) {
      const p0 = source[base0 + x]!;
      const p1 = source[base1 + x]!;
      const r = mix(p0 & 255, p1 & 255, vw);
      const g = mix((p0 >> 8) & 255, (p1 >> 8) & 255, vw);
      const b = mix((p0 >> 16) & 255, (p1 >> 16) & 255, vw);
      target[out + x] = 0xff000000 | (b << 16) | (g << 8) | r;
    }
  }
}

function mix(a: number, b: number, weight: number): number {
  return a + (((b - a) * weight) >> 8);
}

function resampleBilinear(options: ResampleOptions): void {
  const { source, target, tables, width, height, weaveX } = options;
  const map = tables.map!;
  const { wR, wG, wB } = tables.weights!;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const index = row + x;
      const base = map[index]!;
      const hG = wG[index]! - weaveX;
      const hR = wR[index]! - weaveX;
      const hB = wB[index]! - weaveX;
      const iG = base + (hG >> 8);
      const iR = base + (hR >> 8);
      const iB = base + (hB >> 8);
      const pG0 = source[iG]!;
      const pG1 = source[iG + 1]!;
      const pR0 = source[iR]!;
      const pR1 = source[iR + 1]!;
      const pB0 = source[iB]!;
      const pB1 = source[iB + 1]!;
      const r = mix(pR0 & 255, pR1 & 255, hR & 255);
      const g = mix((pG0 >> 8) & 255, (pG1 >> 8) & 255, hG & 255);
      const b = mix((pB0 >> 16) & 255, (pB1 >> 16) & 255, hB & 255);
      target[index] = 0xff000000 | (b << 16) | (g << 8) | r;
    }
  }
}

interface PostConfig {
  source: Uint32Array;
  target: Uint8ClampedArray;
  width: number;
  height: number;
  mid: Uint32Array;
  midWidth: number;
  contrast: Uint8Array;
  keep257: Uint16Array;
  add: Uint32Array;
  sat: number;
  grain: number;
  chroma: number;
  flicker: number;
}

function flickerDelta(look: FilmLook, seed: number): number {
  if (!(look.exposureFlicker > 0.0001)) {
    return 0;
  }
  return look.exposureFlicker * (noise(seed, 3) * 2 - 1);
}

function postLoop(config: PostConfig, state: { rand: number }): void {
  const { source, target, width, height, mid, midWidth, contrast, keep257, add, sat } = config;
  const { grain, chroma, flicker } = config;
  let rand = state.rand;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const glowRow = (y >> 1) * midWidth;
    for (let x = 0; x < width; x++) {
      const index = row + x;
      const p = source[index]!;
      let r = p & 255,
        g = (p >> 8) & 255,
        b = (p >> 16) & 255;
      const luma = (r * 54 + g * 183 + b * 19) >> 8;
      r += ((luma - r) * sat) >> 8;
      g += ((luma - g) * sat) >> 8;
      b += ((luma - b) * sat) >> 8;
      const glow = mid[glowRow + (x >> 1)]!;
      r = contrast[r + (glow & 255)]!;
      g = contrast[g + ((glow >> 8) & 255)]!;
      b = contrast[b + ((glow >> 16) & 255)]!;
      const keep = keep257[index]!;
      const sp = add[index]!;
      r = ((r * keep + WEIGHT_ROUND) >> 16) + (sp & 255);
      g = ((g * keep + WEIGHT_ROUND) >> 16) + ((sp >> 8) & 255);
      b = ((b * keep + WEIGHT_ROUND) >> 16) + ((sp >> 16) & 255);
      rand = (Math.imul(rand, 1664525) + 1013904223) | 0;
      const n = (((rand >>> 24) - 128) * grain) >> 15;
      const c = ((((rand >>> 16) & 255) - 128) * chroma) >> 15;
      const o = index * 4;
      const gain = 1 + flicker;
      target[o] = r * gain + n + c;
      target[o + 1] = g * gain + n - (c >> 1);
      target[o + 2] = b * gain + n - c;
      target[o + 3] = 255;
    }
  }
  state.rand = rand;
}

function lookActive(look: FilmLook): boolean {
  const active =
    look.bloomIntensity +
    look.halationIntensity +
    look.diffusion +
    Math.abs(look.chromaticAberration) +
    look.vignette +
    look.grain +
    look.mtfSoftness +
    look.cornerSoftness +
    Math.abs(look.distortion) * 100 +
    Math.max(0, look.toeLift) +
    Math.max(0, look.subtractiveSat) +
    Math.abs(look.printWarmth) +
    Math.abs(look.toeWarmth) +
    Math.max(0, look.gateWeave) +
    Math.abs(look.exposureFlicker) +
    Math.max(0, look.logContrast - 1);
  return active > 1e-6;
}

type PixelBytes = Uint8Array | Uint8ClampedArray;

function aligned(data: PixelBytes, width: number, height: number): boolean {
  return data.byteOffset % 4 === 0 && data.length >= width * height * 4;
}

interface ResampleFrameOptions {
  src: Uint32Array;
  tables: GradeTables;
  buffers: SizeBuffers;
  width: number;
  height: number;
  weaveX: number;
  weaveY: number;
}

function resampleFrame(options: ResampleFrameOptions): Uint32Array {
  const { src, tables, buffers, width, height, weaveX, weaveY } = options;
  if (tables.mode === 'bilinear') {
    let source = src;
    if (weaveY !== 0) {
      verticalWeave({ source: src, target: buffers.tmp2, width, height, weaveY });
      source = buffers.tmp2;
    }
    resampleBilinear({ source, target: buffers.tmp, tables, width, height, weaveX });
    return buffers.tmp;
  }
  if (tables.mode === 'nearest') {
    resampleNearest(src, buffers.tmp, tables.map!);
    return buffers.tmp;
  }
  return src;
}

interface PostOptions {
  request: FilmFrame;
  look: FilmLook;
  tables: GradeTables;
  buffers: SizeBuffers;
  pixels: Uint32Array;
  target: Uint8ClampedArray;
  width: number;
  height: number;
}

function postConfig(options: PostOptions): PostConfig {
  const { request, look, tables, buffers, pixels, target, width, height } = options;
  const levels = look.grain * GRAIN_GAIN * 128;
  const sat =
    look.subtractiveSat > 0.004 ? Math.min(256, Math.round(look.subtractiveSat * 256)) : 0;
  return {
    source: pixels,
    target,
    width,
    height,
    mid: tables.glow ? buffers.mid : buffers.zeroMid,
    midWidth: buffers.geometry.mw,
    contrast: tables.contrast,
    keep257: tables.spatial.keep257,
    add: tables.spatial.add,
    sat,
    grain: Math.round(levels * 256),
    chroma: Math.round(levels * Math.max(0, look.grainChroma) * 256),
    flicker: flickerDelta(look, request.seed),
  };
}

export interface GradePixelsOptions {
  request: FilmFrame;
  source: PixelBytes;
  target: PixelBytes;
  width: number;
  height: number;
}

export function gradeFilmPixelsTo(options: GradePixelsOptions): void {
  const { request, source, target, width, height } = options;
  const look = request.look;
  if (!lookActive(look) || !aligned(source, width, height) || !aligned(target, width, height)) {
    return;
  }
  const scale = height / 1080;
  const tables = gradeTables({ width, height }, look, scale);
  const buffers = buffersFor(width, height);
  const src = new Uint32Array(source.buffer, source.byteOffset, width * height);
  const dst = new Uint8ClampedArray(target.buffer, target.byteOffset, width * height * 4);
  const weaveX = Math.round((noise(request.seed, 1) * 2 - 1) * look.gateWeave * scale * 256);
  const weaveY = Math.round((noise(request.seed, 2) * 2 - 1) * look.gateWeave * scale * 256);
  if (tables.glow) {
    renderGlow(src, width, look, buffers);
  }
  const pixels = resampleFrame({ src, tables, buffers, width, height, weaveX, weaveY });
  const config = postConfig({ request, look, tables, buffers, pixels, target: dst, width, height });
  postLoop(config, { rand: (request.seed * 2654435761 + 12345) | 0 });
}

export function gradeFilmPixels(
  request: FilmFrame,
  data: Uint8ClampedArray,
  width: number,
  height: number,
): void {
  gradeFilmPixelsTo({ request, source: data, target: data, width, height });
}

export function textOverlaySurface(width: number, height: number): OffscreenSurface | undefined {
  return surface('text', width, height);
}

export function compositeTextOverlay(frame: Frame): void {
  const overlay = frame.typeOverlay;
  if (!overlay || !frame.hasType) {
    return;
  }
  const ctx = frame.rawCtx;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.drawImage(overlay.canvas, 0, 0, frame.width, frame.height);
  ctx.restore();
}

export function drawFilmLook(frame: Frame, request: FilmFrame): void {
  drawFilmOptics(frame, request);
  const ctx = frame.rawCtx;
  if (typeof ctx.getImageData !== 'function' || typeof ctx.putImageData !== 'function') {
    compositeTextOverlay(frame);
    return;
  }
  const image = ctx.getImageData(0, 0, frame.width, frame.height);
  if (!image || !image.data) {
    compositeTextOverlay(frame);
    return;
  }
  gradeFilmPixels(request, image.data, frame.width, frame.height);
  ctx.putImageData(image, 0, 0);
  compositeTextOverlay(frame);
}
