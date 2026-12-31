/** @layout Film-stock pass: optics, depth of field, shutter, bloom, halation, grade, grain */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { circleOfConfusion, type DepthField, type PhotoLens } from '../core/photo.ts';
import { createOffscreenSurface, type OffscreenSurface, platformEpoch } from '../core/platform.ts';

export interface FilmLook {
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
  targetDepth?: number;
}

const KODAK_5219_2383: FilmLook = {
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
  return { ...KODAK_5219_2383, ...overrides };
}

const MAX_SURFACES = 12;
const MAX_TABLES = 4;
const GRAIN_GAIN = 2.6;
const BLOOM_GAIN = 9;
const HALATION_GAIN = 7;
const GLOW_DIVISOR = 8;

interface Size {
  width: number;
  height: number;
}

const CLAMP_TABLE = Uint8Array.from({ length: 1536 }, (_, i) =>
  Math.max(0, Math.min(255, i - 512)),
);

const surfaceCache = new Map<string, OffscreenSurface>();
const tablesCache = new Map<string, GradeTables>();
const gradeOverlays = new Map<string, OffscreenSurface>();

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
  if (surfaceCache.size > MAX_SURFACES) {
    const oldest = surfaceCache.keys().next().value;
    if (oldest !== undefined) {
      surfaceCache.delete(oldest);
    }
  }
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
  scratch: OffscreenSurface;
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
  const field = new Float32Array(depth.field.length);
  for (let i = 0; i < field.length; i++) {
    field[i] = circleOfConfusion(lens, depth.field[i]!, focus, maxBlur);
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
  small.ctx.drawImage(frame.ctx.canvas, 0, 0, frame.width, frame.height, 0, 0, sw, sh);
  small.ctx.globalCompositeOperation = 'destination-in';
  small.ctx.drawImage(mask.canvas, 0, 0, blur.depth.cols, blur.depth.rows, 0, 0, sw, sh);
  reset(small.ctx);
  reset(frame.ctx);
  frame.ctx.imageSmoothingEnabled = false;
  frame.ctx.drawImage(small.canvas, 0, 0, sw, sh, 0, 0, frame.width, frame.height);
  frame.ctx.imageSmoothingEnabled = true;
}

function drawShutter(frame: Frame, scratch: OffscreenSurface, motion: Vec2): void {
  const length = Math.hypot(motion[0], motion[1]);
  const reach = Math.round(length);
  if (reach < 1) {
    return;
  }
  snapshot(scratch, frame.ctx, frame.size);
  reset(frame.ctx);
  frame.ctx.clearRect(0, 0, frame.width, frame.height);
  const taps = Math.max(2, Math.min(6, reach + 1));
  const ux = motion[0] / length;
  const uy = motion[1] / length;
  frame.ctx.globalCompositeOperation = 'lighter';
  frame.ctx.globalAlpha = 1 / taps;
  for (let i = 0; i < taps; i++) {
    const t = i / (taps - 1) - 0.5;
    const ox = Math.round(t * reach * ux);
    const oy = Math.round(t * reach * uy);
    frame.ctx.drawImage(scratch.canvas, ox, oy);
  }
  reset(frame.ctx);
}

function glowWeight(value: number, threshold: number): number {
  if (!(value > threshold)) {
    return 0;
  }
  const t = (value - threshold) / Math.max(1e-6, 1 - threshold);
  return t * t;
}

function paintGlow(source: ImageData, target: ImageData, look: FilmLook): void {
  const data = source.data;
  const out = target.data;
  const bloom = look.bloomIntensity * BLOOM_GAIN;
  const halo = look.halationIntensity * HALATION_GAIN;
  const diffuse = look.diffusion;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const peak = Math.max(r, g, b) / 255;
    const bloomW = glowWeight(peak, look.bloomThreshold) * bloom;
    const haloW = glowWeight(peak, look.halationThreshold) * halo;
    out[i] = Math.min(255, r * (bloomW + diffuse) + 255 * haloW);
    out[i + 1] = Math.min(255, g * (bloomW + diffuse) + 104 * haloW);
    out[i + 2] = Math.min(255, b * (bloomW + diffuse) + 52 * haloW);
    out[i + 3] = 255;
  }
}

function drawGlow(frame: Frame, look: FilmLook): void {
  if (!(look.bloomIntensity > 0) && !(look.halationIntensity > 0) && !(look.diffusion > 0.0005)) {
    return;
  }
  const sw = Math.max(8, Math.ceil(frame.width / GLOW_DIVISOR));
  const sh = Math.max(8, Math.ceil(frame.height / GLOW_DIVISOR));
  const small = surface('glow', sw, sh);
  if (!small || typeof small.ctx.getImageData !== 'function') {
    return;
  }
  reset(small.ctx);
  small.ctx.clearRect(0, 0, sw, sh);
  small.ctx.drawImage(frame.ctx.canvas, 0, 0, frame.width, frame.height, 0, 0, sw, sh);
  const source = small.ctx.getImageData(0, 0, sw, sh);
  const target = small.ctx.createImageData(sw, sh);
  paintGlow(source, target, look);
  small.ctx.putImageData(target, 0, 0);
  compositeGlow(frame, small, sw, sh);
}

function compositeGlow(frame: Frame, small: OffscreenSurface, sw: number, sh: number): void {
  const mw = Math.max(4, Math.ceil(frame.width / 2));
  const mh = Math.max(4, Math.ceil(frame.height / 2));
  const mid = surface('glowmid', mw, mh);
  if (!mid) {
    return;
  }
  reset(mid.ctx);
  mid.ctx.imageSmoothingEnabled = true;
  mid.ctx.clearRect(0, 0, mw, mh);
  mid.ctx.drawImage(small.canvas, 0, 0, sw, sh, 0, 0, mw, mh);
  reset(frame.ctx);
  frame.ctx.imageSmoothingEnabled = false;
  frame.ctx.globalCompositeOperation = 'lighter';
  frame.ctx.drawImage(mid.canvas, 0, 0, mw, mh, 0, 0, frame.width, frame.height);
  reset(frame.ctx);
  frame.ctx.imageSmoothingEnabled = true;
}

function drawContrast(frame: Frame, look: FilmLook): void {
  const amount = look.logContrast - 1;
  if (!(amount > 0.004)) {
    return;
  }
  reset(frame.ctx);
  frame.ctx.globalCompositeOperation = 'overlay';
  frame.ctx.globalAlpha = Math.min(1, amount);
  frame.ctx.drawImage(frame.ctx.canvas, 0, 0);
  reset(frame.ctx);
}

function paintGradeOverlay(image: ImageData, size: Size, look: FilmLook): void {
  const data = image.data;
  const halfW = size.width / 2;
  const halfH = size.height / 2;
  const diagonal = halfW * halfW + halfH * halfH;
  const lift = Math.max(0, look.toeLift);
  const wr = 1;
  const wg = Math.max(0, 1 - 0.28 * look.toeWarmth - 0.25 * look.printWarmth);
  const wb = Math.max(0, 1 - 0.55 * look.toeWarmth - 0.7 * look.printWarmth);
  for (let y = 0; y < size.height; y++) {
    const dy = (y - halfH) * (y - halfH);
    for (let x = 0; x < size.width; x++) {
      const dx = (x - halfW) * (x - halfW);
      const falloff = Math.min(1, (dx + dy) / diagonal);
      const vignette = Math.max(0, Math.min(1, look.vignette * falloff * falloff));
      const alpha = Math.min(1, vignette + lift);
      const ratio = alpha > 1e-5 ? Math.min(1, lift / alpha) : 0;
      const index = (y * size.width + x) * 4;
      data[index] = Math.round(255 * wr * ratio);
      data[index + 1] = Math.round(255 * wg * ratio);
      data[index + 2] = Math.round(255 * wb * ratio);
      data[index + 3] = Math.round(alpha * 255);
    }
  }
}

function gradeOverlay(size: Size, look: FilmLook): OffscreenSurface | undefined {
  const key = [
    platformEpoch(),
    size.width,
    size.height,
    look.vignette,
    look.toeLift,
    look.toeWarmth,
    look.printWarmth,
  ].join('|');
  const hit = gradeOverlays.get(key);
  if (hit) {
    return hit;
  }
  const created = createOffscreenSurface(size.width, size.height);
  if (!created || typeof created.ctx.createImageData !== 'function') {
    return undefined;
  }
  const image = created.ctx.createImageData(size.width, size.height);
  paintGradeOverlay(image, size, look);
  created.ctx.putImageData(image, 0, 0);
  gradeOverlays.set(key, created);
  evict(gradeOverlays, 4);
  return created;
}

function drawSpatialGrade(frame: Frame, look: FilmLook): void {
  const active =
    look.vignette > 0 ||
    look.toeLift > 0 ||
    Math.abs(look.printWarmth) > 0.0001 ||
    Math.abs(look.toeWarmth) > 0.0001;
  if (!active) {
    return;
  }
  const overlay = gradeOverlay(frame.size, look);
  if (!overlay) {
    return;
  }
  reset(frame.ctx);
  frame.ctx.drawImage(overlay.canvas, 0, 0, frame.width, frame.height);
}

export function drawFilmOptics(frame: Frame, request: FilmFrame): void {
  const { width, height } = frame;
  const scale = height / 1080;
  const look = request.look;
  const plate = surface('plate', width, height);
  const scratch = surface('scratch', width, height);
  if (!plate || !scratch) {
    return;
  }
  reset(frame.ctx);
  snapshot(plate, frame.ctx, frame.size);
  const weave: Vec2 = [
    (noise(request.seed, 1) * 2 - 1) * look.gateWeave * scale,
    (noise(request.seed, 2) * 2 - 1) * look.gateWeave * scale,
  ];
  if (Math.abs(weave[0]) > 0.01 || Math.abs(weave[1]) > 0.01) {
    reset(frame.ctx);
    frame.ctx.drawImage(plate.canvas, weave[0], weave[1], width, height);
  }
  drawDepthOfField({ frame, scratch, request, scale });
  if (request.motion) {
    drawShutter(frame, scratch, request.motion);
  }
  drawGlow(frame, look);
  drawContrast(frame, look);
  drawSpatialGrade(frame, look);
}

interface GradeTables {
  width: number;
  height: number;
  map?: Int32Array;
  copy?: Uint32Array;
  blend?: Uint8Array;
  shiftR?: Int16Array;
  shiftB?: Int16Array;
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

function buildMap(size: Size, k1: number): Int32Array {
  const map = new Int32Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      map[y * size.width + x] = barrelIndex(x, y, size, k1);
    }
  }
  return map;
}

interface Geometry {
  map?: Int32Array;
  blend?: Uint8Array;
  shiftR?: Int16Array;
  shiftB?: Int16Array;
}

function cornerWeight(r2: number): number {
  return r2 > 0.3 ? Math.round(Math.min(1, (r2 - 0.3) * 2.4) * 255) : 0;
}

function buildBlend(size: Size, look: FilmLook, scale: number): Uint8Array | undefined {
  const soft = softOffset(look, scale) > 0 ? 128 : 0;
  const corner = look.cornerSoftness * scale > 0.01;
  if (!corner && soft === 0) {
    return undefined;
  }
  const halfDiag = Math.hypot(size.width / 2, size.height / 2);
  const blend = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y++) {
    const dy = (y - size.height / 2) / halfDiag;
    for (let x = 0; x < size.width; x++) {
      const dx = (x - size.width / 2) / halfDiag;
      const edge = corner ? cornerWeight(dx * dx + dy * dy) : 0;
      blend[y * size.width + x] = edge > soft ? edge : soft;
    }
  }
  return blend;
}

function buildChromatic(size: Size, look: FilmLook, scale: number): Geometry {
  if (!(look.chromaticAberration * scale > 0.01)) {
    return {};
  }
  const halfDiag = Math.hypot(size.width / 2, size.height / 2);
  const shiftR = new Int16Array(size.width);
  const shiftB = new Int16Array(size.width);
  for (let x = 0; x < size.width; x++) {
    const u = (x - size.width / 2) / halfDiag;
    const shift = Math.round(look.chromaticAberration * scale * u * 256);
    shiftR[x] = shift;
    shiftB[x] = -shift;
  }
  return { shiftR, shiftB };
}

function buildGeometry(size: Size, look: FilmLook, scale: number): Geometry {
  const map = Math.abs(look.distortion) > 1e-6 ? buildMap(size, look.distortion) : undefined;
  return { map, blend: buildBlend(size, look, scale), ...buildChromatic(size, look, scale) };
}

function tableKey(size: Size, look: FilmLook, scale: number): string {
  return (
    [
      platformEpoch(),
      size.width,
      size.height,
      look.distortion,
      look.chromaticAberration,
      look.cornerSoftness,
      look.mtfSoftness,
    ].join('|') + `|${scale}`
  );
}

function gradeTables(size: Size, look: FilmLook, scale: number): GradeTables | undefined {
  const key = tableKey(size, look, scale);
  const hit = tablesCache.get(key);
  if (hit) {
    return hit;
  }
  const geometry = buildGeometry(size, look, scale);
  const tables: GradeTables = {
    width: size.width,
    height: size.height,
    map: geometry.map,
    blend: geometry.blend,
    shiftR: geometry.shiftR,
    shiftB: geometry.shiftB,
  };
  if (tables.map) {
    tables.copy = new Uint32Array(size.width * size.height);
  }
  tablesCache.set(key, tables);
  evict(tablesCache, MAX_TABLES);
  return tables;
}

interface LoopConfig {
  src: Uint32Array;
  dst: Uint32Array;
  map?: Int32Array;
  blend?: Uint8Array;
  shiftR?: Int16Array;
  shiftB?: Int16Array;
  sat: number;
  grain: number;
  chroma: number;
  flicker: number;
  width: number;
  height: number;
}

function flickerDelta(look: FilmLook, seed: number): number {
  if (!(look.exposureFlicker > 0.0001)) {
    return 0;
  }
  return look.exposureFlicker * (noise(seed, 3) * 2 - 1);
}

function gradeLoop(config: LoopConfig, state: { rand: number }): void {
  const { src, dst, width, height, blend, shiftR, shiftB, map, sat, grain, chroma, flicker } =
    config;
  const last = src.length - 1;
  let rand = state.rand;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const index = row + x;
      const source = map ? map[index]! : index;
      const p = src[source]!;
      const q = src[source < last ? source + 1 : last]!;
      let r = p & 255;
      let g = (p >> 8) & 255;
      let b = (p >> 16) & 255;
      const w = blend ? blend[index]! : 0;
      r += (((q & 255) - r) * w) >> 8;
      g += ((((q >> 8) & 255) - g) * w) >> 8;
      b += ((((q >> 16) & 255) - b) * w) >> 8;
      const sr = shiftR ? shiftR[x]! : 0,
        sb = shiftB ? shiftB[x]! : 0;
      r += (((q & 255) - r) * sr) >> 8;
      b += ((((q >> 16) & 255) - b) * sb) >> 8;
      const luma = (r * 54 + g * 183 + b * 19) >> 8;
      r += ((luma - r) * sat) >> 8;
      g += ((luma - g) * sat) >> 8;
      b += ((luma - b) * sat) >> 8;
      rand = (Math.imul(rand, 1664525) + 1013904223) | 0;
      const n = (((rand >>> 24) - 128) * grain) >> 15;
      const c = ((((rand >>> 16) & 255) - 128) * chroma) >> 15;
      r += n + c + flicker;
      g += n - (c >> 1) + flicker;
      b += n - c + flicker;
      const high = (CLAMP_TABLE[b + 512]! << 16) | (CLAMP_TABLE[g + 512]! << 8);
      dst[index] = 0xff000000 | high | CLAMP_TABLE[r + 512]!;
    }
  }
  state.rand = rand;
}

export function gradeFilmPixels(
  request: FilmFrame,
  data: Uint8ClampedArray,
  width: number,
  height: number,
): void {
  const look = request.look;
  const tables = gradeTables({ width, height }, look, height / 1080);
  if (!tables || data.byteOffset % 4 !== 0 || data.length < width * height * 4) {
    return;
  }
  const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const source = tables.copy;
  if (source) {
    source.set(pixels);
  }
  const levels = look.grain * GRAIN_GAIN * 128;
  gradeLoop(
    {
      src: source ?? pixels,
      dst: pixels,
      map: tables.map,
      blend: tables.blend,
      shiftR: tables.shiftR,
      shiftB: tables.shiftB,
      sat: look.subtractiveSat > 0.004 ? Math.round(look.subtractiveSat * 256) : 0,
      grain: Math.round(levels * 256),
      chroma: Math.round(levels * Math.max(0, look.grainChroma) * 256),
      flicker: Math.round(flickerDelta(look, request.seed) * 255),
      width,
      height,
    },
    { rand: (request.seed * 2654435761 + 12345) | 0 },
  );
}

export function drawFilmLook(frame: Frame, request: FilmFrame): void {
  drawFilmOptics(frame, request);
  const ctx = frame.ctx;
  if (typeof ctx.getImageData !== 'function' || typeof ctx.putImageData !== 'function') {
    return;
  }
  const image = ctx.getImageData(0, 0, frame.width, frame.height);
  if (!image || !image.data) {
    return;
  }
  gradeFilmPixels(request, image.data, frame.width, frame.height);
  ctx.putImageData(image, 0, 0);
}
