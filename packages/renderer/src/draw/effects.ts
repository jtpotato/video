/** @layout Frame effects: gradients, glow, vignette, grain, backdrop, masks */

import { clamp01 } from '../core/animation.ts';
import type { Size } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface, platformEpoch } from '../core/platform.ts';
import { blurCanvasRegion, type CanvasRegion } from './blur.ts';
import {
  cachedLinearGradient,
  cachedPattern,
  cachedRadialGradient,
  type GradientStop,
} from './cache.ts';
import { type Paint, type PaintStop, resolvePaint } from './paint.ts';
import { type Rect, type RectLike, roundedRectPath, toRect } from './shapes.ts';

export type GradientStopInput = GradientStop | PaintStop;

export interface GradientOptions {
  type?: 'linear' | 'radial';
  stops?: readonly GradientStopInput[];
  from?: [number, number];
  to?: [number, number];
  angle?: number;
  center?: [number, number];
  radius?: number;
  innerRadius?: number;
  rect?: RectLike;
  alpha?: number;
  blend?: GlobalCompositeOperation;
  paint?: Paint;
}

export interface VignetteOptions {
  color?: string;
  strength?: number;
  inner?: number;
  outer?: number;
  center?: [number, number];
  blend?: GlobalCompositeOperation;
}

export interface GrainOptions {
  amount?: number;
  size?: number;
  fps?: number;
  seed?: number;
  colored?: boolean;
  blend?: GlobalCompositeOperation;
  rect?: RectLike;
}

export interface BackdropOptions {
  paint?: Paint;
  grain?: boolean | GrainOptions;
  vignette?: boolean | VignetteOptions;
  rect?: RectLike;
  alpha?: number;
}

export interface GlowOptions {
  blur?: number;
  strength?: number;
  tint?: string;
  threshold?: number;
}

export interface MaskOptions {
  shape?: 'circle' | 'rect';
  center?: [number, number];
  radius?: number;
  rect?: RectLike;
  cornerRadius?: number;
  feather?: number;
  invert?: boolean;
}

const DEFAULT_STOPS: readonly GradientStop[] = [
  { offset: 0, color: '#58d5ff' },
  { offset: 1, color: 'rgba(88, 213, 255, 0)' },
];
const GRAIN_TILE = 128;
const MAX_GRAIN_TILES = 4;
const MAX_POOLED = 4;

const MAX_CACHED_SURFACES = 2;

const surfacePools = new Map<string, OffscreenSurface[]>();
const grainTiles = new Map<string, OffscreenSurface>();
const gradientSurfaces = new Map<string, OffscreenSurface>();
const vignetteSurfaces = new Map<string, OffscreenSurface>();
interface GrainSurface {
  surface: OffscreenSurface;
  frameIndex: number;
}

const grainSurfaces = new Map<string, GrainSurface>();
const scaledGrainTiles = new Map<string, OffscreenSurface>();

function poolKey(width: number, height: number): string {
  return `${platformEpoch()}:${width}x${height}`;
}

function acquireSurface(width: number, height: number): OffscreenSurface | undefined {
  const pool = surfacePools.get(poolKey(width, height));
  if (pool && pool.length > 0) {
    return pool.pop();
  }
  return createOffscreenSurface(width, height);
}

function releaseSurface(width: number, height: number, surface: OffscreenSurface): void {
  const key = poolKey(width, height);
  const pool = surfacePools.get(key) ?? [];
  if (pool.length < MAX_POOLED) {
    pool.push(surface);
    surfacePools.set(key, pool);
  }
}

function normalizeStops(stops: readonly GradientStopInput[]): GradientStop[] {
  return stops.map((stop) =>
    Array.isArray(stop) ? { offset: stop[0], color: stop[1] } : (stop as GradientStop),
  );
}

function withAlpha(color: string, alpha: number): string {
  const text = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const raw = hex[1]!;
    const full =
      raw.length === 3
        ? raw
            .split('')
            .map((char) => char + char)
            .join('')
        : raw;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(text);
  if (rgb) {
    const [r, g, b] = rgb[1]!.split(',').map((part) => part.trim());
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return alpha <= 0 ? 'transparent' : color;
}

interface LinearAxis {
  from: [number, number];
  to: [number, number];
}

function linearAxis(rect: Rect, options: GradientOptions): LinearAxis {
  if (options.from !== undefined && options.to !== undefined) {
    return { from: options.from, to: options.to };
  }
  const angle = ((options.angle ?? 90) * Math.PI) / 180;
  const dir: [number, number] = [Math.cos(angle), Math.sin(angle)];
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const half = (Math.abs(rect.width * dir[0]) + Math.abs(rect.height * dir[1])) / 2;
  return {
    from: options.from ?? [cx - dir[0] * half, cy - dir[1] * half],
    to: options.to ?? [cx + dir[0] * half, cy + dir[1] * half],
  };
}

function gradientFill(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  options: GradientOptions,
  stops: GradientStop[],
): CanvasGradient {
  if (options.type === 'radial') {
    const center = options.center ?? [rect.x + rect.width / 2, rect.y + rect.height / 2];
    const radius = options.radius ?? Math.hypot(rect.width, rect.height) / 2;
    return cachedRadialGradient(ctx, {
      from: center,
      innerRadius: options.innerRadius ?? 0,
      to: center,
      outerRadius: radius,
      stops,
    });
  }
  const axis = linearAxis(rect, options);
  return cachedLinearGradient(ctx, { from: axis.from, to: axis.to, stops });
}

function gradientStyle(
  frame: Frame,
  rect: Rect,
  options: GradientOptions,
): string | CanvasGradient {
  if (options.paint !== undefined) {
    return resolvePaint(frame.ctx, options.paint);
  }
  const stops = normalizeStops(options.stops ?? DEFAULT_STOPS);
  return gradientFill(frame.ctx, rect, options, stops);
}

function cachedSurface(
  cache: Map<string, OffscreenSurface>,
  key: string,
  build: () => OffscreenSurface | undefined,
): OffscreenSurface | undefined {
  const hit = cache.get(key);
  if (hit) {
    return hit;
  }
  const surface = build();
  if (!surface) {
    return undefined;
  }
  cache.set(key, surface);
  if (cache.size > MAX_CACHED_SURFACES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  return surface;
}

function isIdentityTransform(ctx: CanvasRenderingContext2D): boolean {
  if (typeof ctx.getTransform !== 'function') {
    return false;
  }
  const matrix = ctx.getTransform();
  return matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1;
}

function stopSignature(stop: GradientStopInput): string {
  if (Array.isArray(stop)) {
    const tuple = stop as readonly [number, string];
    return `${tuple[0]}:${tuple[1]}`;
  }
  const entry = stop as GradientStop;
  return `${entry.offset}:${entry.color}`;
}

function stopsSignature(stops: readonly GradientStopInput[]): string {
  let out = '';
  for (let i = 0; i < stops.length; i++) {
    out += `${stopSignature(stops[i]!)};`;
  }
  return out;
}

function pointText(point: readonly number[] | undefined): string {
  return point ? point.join(',') : '';
}

function gradientKey(
  rect: Rect,
  options: GradientOptions,
  stops: readonly GradientStopInput[],
): string {
  return [
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    options.type ?? 'linear',
    options.angle ?? 90,
    pointText(options.from),
    pointText(options.to),
    pointText(options.center),
    options.radius ?? '',
    options.innerRadius ?? '',
    stopsSignature(stops),
  ].join('|');
}

function localGradientOptions(rect: Rect, options: GradientOptions): GradientOptions {
  const local: GradientOptions = { ...options };
  if (options.from !== undefined) {
    local.from = [options.from[0] - rect.x, options.from[1] - rect.y];
  }
  if (options.to !== undefined) {
    local.to = [options.to[0] - rect.x, options.to[1] - rect.y];
  }
  if (options.center !== undefined) {
    local.center = [options.center[0] - rect.x, options.center[1] - rect.y];
  }
  return local;
}

function integerRect(rect: Rect): boolean {
  return (
    Number.isInteger(rect.x) &&
    Number.isInteger(rect.y) &&
    Number.isInteger(rect.width) &&
    Number.isInteger(rect.height)
  );
}

function buildGradientSurface(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  options: GradientOptions,
  stops: readonly GradientStopInput[],
): OffscreenSurface | undefined {
  const surface = createOffscreenSurface(rect.width, rect.height);
  if (!surface) {
    return undefined;
  }
  const sctx = surface.ctx;
  const localRect: Rect = { x: 0, y: 0, width: rect.width, height: rect.height };
  const localOptions = localGradientOptions(rect, options);
  const normalized = normalizeStops(stops);
  sctx.fillStyle = gradientFill(sctx, localRect, localOptions, normalized);
  sctx.fillRect(0, 0, rect.width, rect.height);
  return surface;
}

function drawCachedGradient(
  frame: Frame,
  rect: Rect,
  options: GradientOptions,
  stops: readonly GradientStopInput[],
): boolean {
  if (options.paint !== undefined || !integerRect(rect) || !isIdentityTransform(frame.ctx)) {
    return false;
  }
  const key = gradientKey(rect, options, stops);
  const surface = cachedSurface(gradientSurfaces, key, () =>
    buildGradientSurface(frame.ctx, rect, options, stops),
  );
  if (!surface) {
    return false;
  }
  const { ctx } = frame;
  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= clamp01(options.alpha);
  }
  if (options.blend !== undefined) {
    ctx.globalCompositeOperation = options.blend;
  }
  ctx.drawImage(surface.canvas, rect.x, rect.y);
  ctx.restore();
  return true;
}

function fillGradientDirect(frame: Frame, rect: Rect, options: GradientOptions): void {
  const { ctx } = frame;
  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= clamp01(options.alpha);
  }
  if (options.blend !== undefined) {
    ctx.globalCompositeOperation = options.blend;
  }
  ctx.fillStyle = gradientStyle(frame, rect, options);
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

export function drawGradient(frame: Frame, options: GradientOptions = {}): void {
  const rect = toRect(options.rect ?? [0, 0, frame.width, frame.height]);
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }
  const stops = options.stops ?? DEFAULT_STOPS;
  if (options.paint === undefined && drawCachedGradient(frame, rect, options, stops)) {
    return;
  }
  fillGradientDirect(frame, rect, options);
}

interface EllipticalRadial {
  center: [number, number];
  inner: number;
  outer: number;
  stops: readonly GradientStop[];
}

function drawEllipticalRadial(
  ctx: CanvasRenderingContext2D,
  size: Size,
  fill: EllipticalRadial,
): void {
  const rx = (size.width / 2) * fill.outer;
  const ry = (size.height / 2) * fill.outer;
  if (rx <= 0 || ry <= 0) {
    return;
  }
  const horizontal = rx / ry;
  ctx.save();
  ctx.translate(fill.center[0], fill.center[1]);
  ctx.scale(horizontal, 1);
  const gradient = ctx.createRadialGradient(0, 0, ry * fill.inner, 0, 0, ry);
  for (const stop of fill.stops) {
    gradient.addColorStop(stop.offset, stop.color);
  }
  ctx.fillStyle = gradient;
  const left = -fill.center[0] / horizontal;
  const right = (size.width - fill.center[0]) / horizontal;
  ctx.fillRect(left, -fill.center[1], right - left, size.height);
  ctx.restore();
}

function vignetteFill(frame: Frame, options: VignetteOptions): EllipticalRadial {
  const color = options.color ?? '#000000';
  const strength = clamp01(options.strength ?? 0.55);
  const inner = Math.max(0, options.inner ?? 0.45);
  const outer = Math.max(inner + 0.05, options.outer ?? 1.35);
  const start = Math.min(0.999, inner / outer);
  const center = options.center ?? [frame.width / 2, frame.height / 2];
  return {
    center,
    inner,
    outer,
    stops: [
      { offset: 0, color: withAlpha(color, 0) },
      { offset: start, color: withAlpha(color, 0) },
      { offset: 1, color: withAlpha(color, strength) },
    ],
  };
}

function vignetteSurface(frame: Frame, options: VignetteOptions): OffscreenSurface | undefined {
  const fill = vignetteFill(frame, options);
  const key = [
    frame.width,
    frame.height,
    fill.center[0],
    fill.center[1],
    fill.inner,
    fill.outer,
    fill.stops.map((stop) => stop.color).join(';'),
  ].join('|');
  return cachedSurface(vignetteSurfaces, key, () => {
    const surface = createOffscreenSurface(frame.width, frame.height);
    if (!surface) {
      return undefined;
    }
    drawEllipticalRadial(surface.ctx, frame.size, fill);
    return surface;
  });
}

export function drawVignette(frame: Frame, options: VignetteOptions = {}): void {
  const { ctx } = frame;
  const surface = vignetteSurface(frame, options);
  ctx.save();
  if (options.blend !== undefined) {
    ctx.globalCompositeOperation = options.blend;
  }
  if (surface) {
    ctx.drawImage(surface.canvas, 0, 0);
  } else {
    drawEllipticalRadial(ctx, frame.size, vignetteFill(frame, options));
  }
  ctx.restore();
}

function noiseHash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function buildGrainTile(seed: number, colored: boolean): OffscreenSurface | undefined {
  const surface = createOffscreenSurface(GRAIN_TILE, GRAIN_TILE);
  if (!surface || typeof surface.ctx.createImageData !== 'function') {
    return undefined;
  }
  const image = surface.ctx.createImageData(GRAIN_TILE, GRAIN_TILE);
  const data = image.data;
  for (let y = 0; y < GRAIN_TILE; y++) {
    for (let x = 0; x < GRAIN_TILE; x++) {
      const index = (y * GRAIN_TILE + x) * 4;
      const base = noiseHash(x, y, seed);
      if (colored) {
        data[index] = Math.round(noiseHash(x + 17, y, seed) * 255);
        data[index + 1] = Math.round(noiseHash(x, y + 31, seed + 1) * 255);
        data[index + 2] = Math.round(base * 255);
      } else {
        const value = Math.round(base * 255);
        data[index] = value;
        data[index + 1] = value;
        data[index + 2] = value;
      }
      data[index + 3] = 255;
    }
  }
  surface.ctx.putImageData(image, 0, 0);
  return surface;
}

function grainTile(key: string, seed: number, colored: boolean): OffscreenSurface | undefined {
  const hit = grainTiles.get(key);
  if (hit) {
    return hit;
  }
  const surface = buildGrainTile(seed, colored);
  if (!surface) {
    return undefined;
  }
  grainTiles.set(key, surface);
  if (grainTiles.size > MAX_GRAIN_TILES) {
    const oldest = grainTiles.keys().next().value;
    if (oldest !== undefined) {
      grainTiles.delete(oldest);
    }
  }
  return surface;
}

interface GrainParams {
  seed: number;
  fps: number;
  colored: boolean;
  cell: number;
  amount: number;
  blend: GlobalCompositeOperation;
  rect: Rect;
}

function grainParams(frame: Frame, options: GrainOptions): GrainParams {
  return {
    seed: Math.floor(options.seed ?? 7),
    fps: options.fps ?? 24,
    colored: options.colored ?? false,
    cell: Math.max(0.5, options.size ?? 1.5),
    amount: clamp01(options.amount ?? 0.14),
    blend: options.blend ?? 'overlay',
    rect: toRect(options.rect ?? [0, 0, frame.width, frame.height]),
  };
}

function scaledGrainTile(
  seed: number,
  frameIndex: number,
  colored: boolean,
  cell: number,
): OffscreenSurface | undefined {
  const key = `${seed}|${frameIndex}|${colored}|${cell}`;
  return cachedSurface(scaledGrainTiles, key, () => {
    const raw = grainTile(`${seed}|${frameIndex}|${colored}`, seed + frameIndex * 7919, colored);
    if (!raw) {
      return undefined;
    }
    const period = Math.round(GRAIN_TILE * cell);
    const surface = createOffscreenSurface(period, period);
    if (!surface) {
      return undefined;
    }
    const sctx = surface.ctx;
    const pattern = cachedPattern(sctx, raw.canvas, 'repeat');
    if (!pattern) {
      return undefined;
    }
    sctx.save();
    sctx.scale(cell, cell);
    sctx.fillStyle = pattern;
    sctx.fillRect(0, 0, GRAIN_TILE, GRAIN_TILE);
    sctx.restore();
    return surface;
  });
}

function grainKey(params: GrainParams): string {
  return [
    params.seed,
    params.colored,
    params.cell,
    params.rect.x,
    params.rect.y,
    params.rect.width,
    params.rect.height,
  ].join('|');
}

function fillGrainSurface(
  surface: OffscreenSurface,
  params: GrainParams,
  frameIndex: number,
): boolean {
  const tile = scaledGrainTile(params.seed, frameIndex, params.colored, params.cell);
  if (!tile) {
    return false;
  }
  const sctx = surface.ctx;
  const pattern = cachedPattern(sctx, tile.canvas, 'repeat');
  if (!pattern) {
    return false;
  }
  sctx.fillStyle = pattern;
  sctx.fillRect(0, 0, params.rect.width, params.rect.height);
  return true;
}

function createGrainEntry(params: GrainParams, key: string): GrainSurface | undefined {
  const surface = createOffscreenSurface(params.rect.width, params.rect.height);
  if (!surface) {
    return undefined;
  }
  const entry: GrainSurface = { surface, frameIndex: -1 };
  grainSurfaces.set(key, entry);
  if (grainSurfaces.size > MAX_CACHED_SURFACES) {
    const oldest = grainSurfaces.keys().next().value;
    if (oldest !== undefined) {
      grainSurfaces.delete(oldest);
    }
  }
  return entry;
}

function ensureGrainSurface(params: GrainParams, frameIndex: number): OffscreenSurface | undefined {
  if (!Number.isInteger(params.cell * GRAIN_TILE) || !integerRect(params.rect)) {
    return undefined;
  }
  const key = grainKey(params);
  const existing = grainSurfaces.get(key);
  if (existing?.frameIndex === frameIndex) {
    return existing.surface;
  }
  const entry = existing ?? createGrainEntry(params, key);
  if (!entry || !fillGrainSurface(entry.surface, params, frameIndex)) {
    return undefined;
  }
  entry.frameIndex = frameIndex;
  return entry.surface;
}

function blitGrain(frame: Frame, surface: OffscreenSurface, params: GrainParams): void {
  const { ctx } = frame;
  ctx.save();
  ctx.globalAlpha *= params.amount;
  ctx.globalCompositeOperation = params.blend;
  ctx.drawImage(surface.canvas, params.rect.x, params.rect.y);
  ctx.restore();
}

function drawGrainDirect(frame: Frame, params: GrainParams, frameIndex: number): void {
  const tile = grainTile(
    `${params.seed}|${frameIndex}|${params.colored}`,
    params.seed + frameIndex * 7919,
    params.colored,
  );
  if (!tile) {
    return;
  }
  const pattern = cachedPattern(frame.ctx, tile.canvas, 'repeat');
  if (!pattern) {
    return;
  }
  const { rect, cell } = params;
  const { ctx } = frame;
  ctx.save();
  ctx.globalAlpha *= params.amount;
  ctx.globalCompositeOperation = params.blend;
  ctx.translate(rect.x, rect.y);
  ctx.scale(cell, cell);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, rect.width / cell, rect.height / cell);
  ctx.restore();
}

export function drawGrain(frame: Frame, options: GrainOptions = {}): void {
  const params = grainParams(frame, options);
  const frameIndex = params.fps > 0 ? Math.floor(frame.time * params.fps + 1e-6) : 0;
  const surface = ensureGrainSurface(params, frameIndex);
  if (surface) {
    blitGrain(frame, surface, params);
    return;
  }
  drawGrainDirect(frame, params, frameIndex);
}

function backdropDetails(frame: Frame, options: BackdropOptions): void {
  if (options.grain) {
    drawGrain(frame, options.grain === true ? {} : options.grain);
  }
  if (options.vignette) {
    drawVignette(frame, options.vignette === true ? {} : options.vignette);
  }
}

export function drawBackdrop(frame: Frame, options: BackdropOptions = {}): void {
  const { ctx } = frame;
  const rect = toRect(options.rect ?? [0, 0, frame.width, frame.height]);
  ctx.save();
  ctx.globalAlpha *= clamp01(options.alpha ?? 1);
  ctx.fillStyle = resolvePaint(ctx, options.paint ?? frame.theme.background);
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
  backdropDetails(frame, options);
}

function renderToSurface(frame: Frame, draw: (frame: Frame) => void): OffscreenSurface | undefined {
  const surface = acquireSurface(frame.width, frame.height);
  if (!surface) {
    return undefined;
  }
  const sctx = surface.ctx;
  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, frame.width, frame.height);
  copyOuterTransform(frame.ctx, sctx);
  draw(frame.child(sctx, frame.camera, frame.size));
  sctx.restore();
  return surface;
}

function copyOuterTransform(from: CanvasRenderingContext2D, into: CanvasRenderingContext2D): void {
  if (typeof from.getTransform !== 'function') {
    return;
  }
  const matrix = from.getTransform();
  into.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
}

function blitSurface(
  frame: Frame,
  surface: OffscreenSurface,
  blend: GlobalCompositeOperation,
  alpha: number,
): void {
  const { ctx } = frame;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = blend;
  ctx.globalAlpha = alpha;
  ctx.drawImage(surface.canvas, 0, 0);
  ctx.restore();
}

function fullRegion(size: Size): CanvasRegion {
  return { sx: 0, sy: 0, sw: size.width, sh: size.height };
}

function tintHalo(surface: OffscreenSurface, size: Size, tint: string): void {
  if (tint === 'transparent') {
    return;
  }
  const { ctx } = surface;
  ctx.save();
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.restore();
}

const BLOOM_GAIN = 3.6;

function bloomPixel(data: Uint8ClampedArray, index: number, threshold: number): void {
  const alpha = data[index + 3]! / 255;
  const peak = Math.max(data[index]!, data[index + 1]!, data[index + 2]!) / 255;
  const luma = peak * alpha;
  if (threshold > 0 && luma < threshold) {
    data[index + 3] = 0;
    return;
  }
  const gate = threshold > 0 ? clamp01((luma - threshold) / (1 - threshold)) : 1;
  const gain = BLOOM_GAIN * gate;
  data[index] = data[index]! * gain;
  data[index + 1] = data[index + 1]! * gain;
  data[index + 2] = data[index + 2]! * gain;
  data[index + 3] = data[index + 3]! * gain;
}

function boostBloom(surface: OffscreenSurface, size: Size, threshold: number): void {
  const { ctx } = surface;
  if (typeof ctx.getImageData !== 'function' || typeof ctx.putImageData !== 'function') {
    return;
  }
  const image = ctx.getImageData(0, 0, size.width, size.height);
  const data = image.data;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3]! > 0) {
      bloomPixel(data, index, threshold);
    }
  }
  ctx.putImageData(image, 0, 0);
}

function directGlow(frame: Frame, options: GlowOptions, draw: (frame: Frame) => void): void {
  const { ctx } = frame;
  ctx.save();
  ctx.shadowColor = options.tint ?? frame.theme.accent;
  ctx.shadowBlur = options.blur ?? 24;
  ctx.globalAlpha *= clamp01(options.strength ?? 0.85);
  ctx.globalCompositeOperation = 'lighter';
  draw(frame);
  ctx.restore();
}

function bloomHalo(
  crisp: OffscreenSurface,
  frame: Frame,
  options: GlowOptions,
): OffscreenSurface | undefined {
  const halo = renderToSurface(frame, (inner) => {
    inner.ctx.drawImage(crisp.canvas, 0, 0);
  });
  if (!halo) {
    return undefined;
  }
  boostBloom(halo, frame.size, clamp01(options.threshold ?? 0));
  blurCanvasRegion(halo.ctx, fullRegion(frame.size), options.blur ?? 24);
  if (options.tint !== undefined) {
    tintHalo(halo, frame.size, options.tint);
  }
  return halo;
}

export function drawGlow(frame: Frame, options: GlowOptions, draw: (frame: Frame) => void): void {
  const crisp = renderToSurface(frame, draw);
  if (!crisp) {
    directGlow(frame, options, draw);
    return;
  }
  const baseAlpha = frame.ctx.globalAlpha;
  const halo = bloomHalo(crisp, frame, options);
  blitSurface(frame, crisp, 'source-over', baseAlpha);
  if (halo) {
    blitSurface(frame, halo, 'lighter', baseAlpha * clamp01(options.strength ?? 0.85));
    releaseSurface(frame.width, frame.height, halo);
  }
  releaseSurface(frame.width, frame.height, crisp);
}

function maskRect(frame: Frame, options: MaskOptions): Rect {
  return toRect(options.rect ?? [0, 0, frame.width, frame.height]);
}

function hardMask(frame: Frame, options: MaskOptions, draw: (frame: Frame) => void): boolean {
  const shape = options.shape ?? 'circle';
  if (options.invert) {
    return false;
  }
  if (shape === 'rect') {
    frame.withClip({ rect: maskRect(frame, options), radius: options.cornerRadius }, () =>
      draw(frame),
    );
    return true;
  }
  const center = options.center ?? [frame.width / 2, frame.height / 2];
  const radius = options.radius ?? Math.min(frame.width, frame.height) * 0.35;
  frame.withClip({ circle: { center, radius } }, () => draw(frame));
  return true;
}

function paintMaskShape(ctx: CanvasRenderingContext2D, frame: Frame, options: MaskOptions): void {
  ctx.clearRect(0, 0, frame.width, frame.height);
  ctx.fillStyle = 'rgba(255, 255, 255, 1)';
  const shape = options.shape ?? 'circle';
  if (shape === 'rect') {
    roundedRectPath(ctx, maskRect(frame, options), options.cornerRadius ?? 0);
    ctx.fill();
    return;
  }
  const center = options.center ?? [frame.width / 2, frame.height / 2];
  const radius = options.radius ?? Math.min(frame.width, frame.height) * 0.35;
  const feather = Math.max(0, options.feather ?? 0);
  if (feather <= 0) {
    ctx.beginPath();
    ctx.arc(center[0], center[1], radius, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const gradient = ctx.createRadialGradient(
    center[0],
    center[1],
    Math.max(0, radius - feather),
    center[0],
    center[1],
    radius,
  );
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, frame.width, frame.height);
}

function maskFallback(
  frame: Frame,
  options: MaskOptions,
  draw: (frame: Frame) => void,
  created: (OffscreenSurface | undefined)[],
): void {
  for (const surface of created) {
    if (surface) {
      releaseSurface(frame.width, frame.height, surface);
    }
  }
  if (!hardMask(frame, options, draw)) {
    draw(frame);
  }
}

function featherRectMask(mask: OffscreenSurface, frame: Frame, options: MaskOptions): void {
  const feather = options.feather ?? 0;
  const shape = options.shape ?? 'circle';
  if (feather > 0 && shape === 'rect') {
    blurCanvasRegion(mask.ctx, fullRegion(frame.size), feather);
  }
}

function featheredMask(frame: Frame, options: MaskOptions, draw: (frame: Frame) => void): void {
  const surface = renderToSurface(frame, draw);
  const mask = acquireSurface(frame.width, frame.height);
  if (!surface || !mask) {
    maskFallback(frame, options, draw, [surface, mask]);
    return;
  }
  paintMaskShape(mask.ctx, frame, options);
  featherRectMask(mask, frame, options);
  const sctx = surface.ctx;
  sctx.save();
  sctx.globalCompositeOperation = options.invert ? 'destination-out' : 'destination-in';
  sctx.drawImage(mask.canvas, 0, 0);
  sctx.restore();
  blitSurface(frame, surface, 'source-over', frame.ctx.globalAlpha);
  releaseSurface(frame.width, frame.height, mask);
  releaseSurface(frame.width, frame.height, surface);
}

export function drawMasked(frame: Frame, options: MaskOptions, draw: (frame: Frame) => void): void {
  const feathered = (options.feather ?? 0) > 0;
  if (!feathered && hardMask(frame, options, draw)) {
    return;
  }
  featheredMask(frame, options, draw);
}

export function drawBlurred(frame: Frame, blur: number, draw: (frame: Frame) => void): void {
  const surface = renderToSurface(frame, draw);
  if (!surface) {
    draw(frame);
    return;
  }
  blurCanvasRegion(surface.ctx, fullRegion(frame.size), blur);
  blitSurface(frame, surface, 'source-over', frame.ctx.globalAlpha);
  releaseSurface(frame.width, frame.height, surface);
}
