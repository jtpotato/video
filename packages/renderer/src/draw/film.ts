/** @layout Film-stock pass: optics, depth of field, shutter, bloom, halation, grade, grain */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { circleOfConfusion, type DepthField, type PhotoLens } from '../core/photo.ts';
import { createOffscreenSurface, type OffscreenSurface, platformEpoch } from '../core/platform.ts';
import { blurCanvasRegion } from './blur.ts';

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
  chromaticAberration: 0,
  vignette: 0.12,
  grain: 0.02,
  grainSize: 1.8,
  grainChroma: 0.28,
  mtfSoftness: 0.45,
  cornerSoftness: 0,
  distortion: 0,
  toeLift: 0.018,
  toeWarmth: 0.16,
  subtractiveSat: 0,
  printWarmth: 0.1,
  gateWeave: 0,
  exposureFlicker: 0.004,
  logContrast: 1.07,
  shutterAngle: 180,
  lens: { focal: 90, sensorHeight: 24, stop: 4 },
};

export function filmLook(overrides: Partial<FilmLook> = {}): FilmLook {
  return { ...KODAK_5219_2383, ...overrides };
}

const MAX_SURFACES = 12;
const GRAIN_TILE = 512;
const GRAIN_SLOTS = 16;
const GRAIN_GAIN = 2.6;
const BLOOM_GAIN = 9;
const HALATION_GAIN = 7;
const BARREL_COLUMNS = 8;
const BARREL_ROWS = 5;
const GLOW_DIVISOR = 8;

interface Size {
  width: number;
  height: number;
}

const surfaceCache = new Map<string, OffscreenSurface>();
const grainTiles = new Map<string, OffscreenSurface>();
const gradeOverlays = new Map<string, OffscreenSurface>();
const radialMasks = new Map<string, OffscreenSurface>();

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

function barrelSample(u: number, v: number, k1: number): Vec2 {
  const factor = 1 + k1 * (u * u + v * v);
  return [u * factor, v * factor];
}

interface WarpOptions {
  frame: Frame;
  plate: OffscreenSurface;
  k1: number;
  offset: Vec2;
}

function drawWarpTile(options: WarpOptions, i: number, j: number): void {
  const { frame, plate, k1, offset } = options;
  const { width, height } = frame;
  const nx0 = (i / BARREL_COLUMNS) * 2 - 1;
  const nx1 = ((i + 1) / BARREL_COLUMNS) * 2 - 1;
  const ny0 = (j / BARREL_ROWS) * 2 - 1;
  const ny1 = ((j + 1) / BARREL_ROWS) * 2 - 1;
  const [sx0, sy0] = barrelSample(nx0, ny0, k1);
  const [sx1, sy1] = barrelSample(nx1, ny1, k1);
  frame.ctx.drawImage(
    plate.canvas,
    ((sx0 + 1) / 2) * width,
    ((sy0 + 1) / 2) * height,
    ((sx1 - sx0) / 2) * width,
    ((sy1 - sy0) / 2) * height,
    ((nx0 + 1) / 2) * width + offset[0],
    ((ny0 + 1) / 2) * height + offset[1],
    ((nx1 - nx0) / 2) * width,
    ((ny1 - ny0) / 2) * height,
  );
}

function drawWarp(options: WarpOptions): void {
  reset(options.frame.ctx);
  options.frame.ctx.fillStyle = '#000000';
  options.frame.ctx.fillRect(0, 0, options.frame.width, options.frame.height);
  for (let j = 0; j < BARREL_ROWS; j++) {
    for (let i = 0; i < BARREL_COLUMNS; i++) {
      drawWarpTile(options, i, j);
    }
  }
}

interface ColorChannel {
  tint: string;
  offset: number;
}

const CHANNELS: readonly ColorChannel[] = [
  { tint: '#ff0000', offset: 1 },
  { tint: '#00ff00', offset: 0.5 },
  { tint: '#0000ff', offset: 0 },
];

function drawChromatic(
  frame: Frame,
  plate: OffscreenSurface,
  scratch: OffscreenSurface,
  px: number,
): void {
  if (!(px > 0.01)) {
    return;
  }
  const { width, height } = frame;
  snapshot(plate, frame.ctx, frame.size);
  reset(frame.ctx);
  frame.ctx.clearRect(0, 0, width, height);
  const shift = px / (Math.hypot(width, height) / 2);
  frame.ctx.globalCompositeOperation = 'lighter';
  for (const channel of CHANNELS) {
    const factor = 1 + shift * channel.offset;
    const w = width * factor;
    const h = height * factor;
    reset(scratch.ctx);
    scratch.ctx.clearRect(0, 0, width, height);
    scratch.ctx.drawImage(plate.canvas, (width - w) / 2, (height - h) / 2, w, h);
    scratch.ctx.globalCompositeOperation = 'multiply';
    scratch.ctx.fillStyle = channel.tint;
    scratch.ctx.fillRect(0, 0, width, height);
    frame.ctx.drawImage(scratch.canvas, 0, 0, width, height);
  }
  reset(frame.ctx);
}

function drawSoftness(frame: Frame, plate: OffscreenSurface, offsetPx: number): void {
  if (!(offsetPx > 0)) {
    return;
  }
  reset(frame.ctx);
  frame.ctx.globalAlpha = 0.5;
  frame.ctx.drawImage(plate.canvas, offsetPx, offsetPx);
  reset(frame.ctx);
}

function radialMask(size: Size, inner: number): OffscreenSurface | undefined {
  const key = `${platformEpoch()}:${size.width}x${size.height}:${inner}`;
  const hit = radialMasks.get(key);
  if (hit) {
    return hit;
  }
  const created = createOffscreenSurface(size.width, size.height);
  if (!created) {
    return undefined;
  }
  const ctx = created.ctx;
  const cx = size.width / 2;
  const cy = size.height / 2;
  const radius = Math.hypot(cx, cy);
  const gradient = ctx.createRadialGradient(cx, cy, radius * inner, cx, cy, radius);
  gradient.addColorStop(0, 'rgba(255,255,255,0)');
  gradient.addColorStop(1, 'rgba(255,255,255,1)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size.width, size.height);
  radialMasks.set(key, created);
  evict(radialMasks, 4);
  return created;
}

function drawCornerSoftness(frame: Frame, scratch: OffscreenSurface, px: number): void {
  const mask = radialMask(frame.size, 0.55);
  if (!mask) {
    return;
  }
  snapshot(scratch, frame.ctx, frame.size);
  if (!blurCanvasRegion(scratch.ctx, { sx: 0, sy: 0, sw: frame.width, sh: frame.height }, px)) {
    return;
  }
  scratch.ctx.globalCompositeOperation = 'destination-in';
  scratch.ctx.drawImage(mask.canvas, 0, 0, frame.width, frame.height);
  reset(scratch.ctx);
  reset(frame.ctx);
  frame.ctx.drawImage(scratch.canvas, 0, 0, frame.width, frame.height);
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

function fastNoise(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1664525) + 1013904223) | 0;
  return state.value >>> 8;
}

interface GrainStyle {
  seed: number;
  cell: number;
  chroma: number;
  bias: number;
}

function paintGrain(image: ImageData, style: GrainStyle): void {
  const { seed, cell, chroma, bias } = style;
  const data = image.data;
  const state = { value: ((seed % GRAIN_SLOTS) + 1) * 2654435761 + 17 };
  const columns = Math.ceil(GRAIN_TILE / cell);
  const rows = Math.ceil(GRAIN_TILE / cell);
  const rgb = new Uint8Array(columns * rows * 3);
  for (let i = 0; i < columns * rows; i++) {
    const base = fastNoise(state) & 255;
    const delta = ((fastNoise(state) & 255) - 128) * chroma * 2;
    rgb[i * 3] = Math.max(0, Math.min(255, base + delta + bias));
    rgb[i * 3 + 1] = Math.max(0, Math.min(255, base - delta * 0.5 + bias));
    rgb[i * 3 + 2] = Math.max(0, Math.min(255, base + bias));
  }
  for (let y = 0; y < GRAIN_TILE; y++) {
    const row = Math.floor(y / cell) * columns;
    for (let x = 0; x < GRAIN_TILE; x++) {
      const cellIndex = (row + Math.floor(x / cell)) * 3;
      const index = (y * GRAIN_TILE + x) * 4;
      data[index] = rgb[cellIndex]!;
      data[index + 1] = rgb[cellIndex + 1]!;
      data[index + 2] = rgb[cellIndex + 2]!;
      data[index + 3] = 255;
    }
  }
}

function grainTile(style: GrainStyle): OffscreenSurface | undefined {
  const key = `${style.seed % GRAIN_SLOTS}|${style.cell}|${style.chroma}|${Math.round(style.bias)}`;
  const hit = grainTiles.get(key);
  if (hit) {
    return hit;
  }
  const created = createOffscreenSurface(GRAIN_TILE, GRAIN_TILE);
  if (!created || typeof created.ctx.createImageData !== 'function') {
    return undefined;
  }
  const image = created.ctx.createImageData(GRAIN_TILE, GRAIN_TILE);
  paintGrain(image, style);
  created.ctx.putImageData(image, 0, 0);
  grainTiles.set(key, created);
  evict(grainTiles, 24);
  return created;
}

function flickerDelta(look: FilmLook, seed: number): number {
  if (!(look.exposureFlicker > 0.0001)) {
    return 0;
  }
  return look.exposureFlicker * (noise(seed % GRAIN_SLOTS, 3) * 2 - 1);
}

function drawFlickerFill(frame: Frame, delta: number): void {
  reset(frame.ctx);
  frame.ctx.globalCompositeOperation = delta > 0 ? 'lighter' : 'source-over';
  frame.ctx.globalAlpha = Math.min(1, Math.abs(delta));
  frame.ctx.fillStyle = delta > 0 ? '#ffffff' : '#000000';
  frame.ctx.fillRect(0, 0, frame.width, frame.height);
  reset(frame.ctx);
}

function blitGrain(frame: Frame, tile: OffscreenSurface, alpha: number): void {
  reset(frame.ctx);
  frame.ctx.globalCompositeOperation = 'overlay';
  frame.ctx.globalAlpha = alpha;
  for (let y = 0; y < frame.height; y += GRAIN_TILE) {
    for (let x = 0; x < frame.width; x += GRAIN_TILE) {
      frame.ctx.drawImage(tile.canvas, x, y);
    }
  }
  reset(frame.ctx);
}

function drawNativeGrain(frame: Frame, look: FilmLook, seed: number, scale: number): void {
  const delta = flickerDelta(look, seed);
  if (!(look.grain > 0.0005)) {
    if (delta !== 0) {
      drawFlickerFill(frame, delta);
    }
    return;
  }
  const cell = Math.max(1, Math.round(look.grainSize * scale));
  const alpha = Math.min(1, look.grain * GRAIN_GAIN);
  const bias = delta === 0 ? 0 : Math.max(-60, Math.min(60, (delta / alpha) * 128));
  const tile = grainTile({ seed, cell, chroma: Math.max(0, Math.min(1, look.grainChroma)), bias });
  if (tile) {
    blitGrain(frame, tile, alpha);
  }
}

interface PixelGrade {
  sat: number;
  grain: number;
  flicker: number;
  state: { value: number };
}

function gradePixel(p: number, grade: PixelGrade): number {
  const { sat, grain, flicker, state } = grade;
  let r = p & 255;
  let g = (p >> 8) & 255;
  let b = (p >> 16) & 255;
  const luma = (r * 54 + g * 183 + b * 19) >> 8;
  r += ((luma - r) * sat) >> 8;
  g += ((luma - g) * sat) >> 8;
  b += ((luma - b) * sat) >> 8;
  r += flicker;
  g += flicker;
  b += flicker;
  if (grain > 0) {
    state.value = (Math.imul(state.value, 1664525) + 1013904223) | 0;
    const n = (((state.value >>> 24) - 128) * grain) / 128;
    r += n;
    g += n;
    b += n;
  }
  return 0xff000000 | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
}

function drawPixelGrade(frame: Frame, look: FilmLook, seed: number): boolean {
  if (!(look.subtractiveSat > 0.004)) {
    return false;
  }
  if (
    typeof frame.ctx.getImageData !== 'function' ||
    typeof frame.ctx.putImageData !== 'function'
  ) {
    return false;
  }
  const image = frame.ctx.getImageData(0, 0, frame.width, frame.height);
  const pixels = new Uint32Array(image.data.buffer);
  const sat = Math.round(look.subtractiveSat * 256);
  const grain = look.grain * GRAIN_GAIN * 4;
  const flicker = flickerDelta(look, seed) * 255;
  const grade: PixelGrade = {
    sat,
    grain,
    flicker,
    state: { value: (seed * 2654435761 + 12345) | 0 },
  };
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = gradePixel(pixels[i]!, grade);
  }
  frame.ctx.putImageData(image, 0, 0);
  return true;
}

function softOffset(look: FilmLook, scale: number): number {
  const requested = look.mtfSoftness * scale;
  return requested > 0.05 ? Math.max(1, Math.round(requested)) : 0;
}

function drawLensGroup(options: {
  frame: Frame;
  plate: OffscreenSurface;
  scratch: OffscreenSurface;
  look: FilmLook;
  weave: Vec2;
  scale: number;
}): void {
  const { frame, plate, scratch, look, weave, scale } = options;
  const aberration = look.chromaticAberration * scale;
  if (Math.abs(look.distortion) > 1e-6) {
    drawWarp({ frame, plate, k1: look.distortion, offset: weave });
  } else if (Math.abs(weave[0]) > 0.01 || Math.abs(weave[1]) > 0.01) {
    reset(frame.ctx);
    frame.ctx.drawImage(plate.canvas, weave[0], weave[1], frame.width, frame.height);
  }
  if (aberration > 0.01) {
    drawChromatic(frame, plate, scratch, aberration);
  }
  drawSoftness(frame, plate, softOffset(look, scale));
}

export function drawFilmLook(frame: Frame, request: FilmFrame): void {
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
  drawLensGroup({ frame, plate, scratch, look, weave, scale });
  if (look.cornerSoftness * scale > 0.01) {
    drawCornerSoftness(frame, scratch, look.cornerSoftness * scale * 2);
  }
  drawDepthOfField({ frame, scratch, request, scale });
  if (request.motion) {
    drawShutter(frame, scratch, request.motion);
  }
  drawGlow(frame, look);
  drawContrast(frame, look);
  drawSpatialGrade(frame, look);
  if (!drawPixelGrade(frame, look, request.seed)) {
    drawNativeGrain(frame, look, request.seed, scale);
  }
}
