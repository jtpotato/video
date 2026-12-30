/** @layout Frame effects: gradients, glow, vignette, grain, backdrop blur, masks */

import { clamp01 } from '../core/animation.ts';
import type { Size, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface, platformEpoch } from '../core/platform.ts';
import { blurCanvasRegion, type CanvasRegion } from './blur.ts';
import {
  cachedLinearGradient,
  cachedPattern,
  cachedRadialGradient,
  type GradientStop,
} from './cache.ts';
import { type Rect, type RectLike, roundedRectPath, toRect } from './shapes.ts';

export type GradientStopInput = GradientStop | readonly [offset: number, color: string];

export interface GradientOptions {
  type?: 'linear' | 'radial';
  stops?: readonly GradientStopInput[];
  from?: Vec2;
  to?: Vec2;
  angle?: number;
  center?: Vec2;
  radius?: number;
  innerRadius?: number;
  rect?: RectLike;
  alpha?: number;
  blend?: GlobalCompositeOperation;
}

export interface VignetteOptions {
  color?: string;
  alpha?: number;
  inner?: number;
  outer?: number;
  center?: Vec2;
  blend?: GlobalCompositeOperation;
}

export interface GrainOptions {
  intensity?: number;
  size?: number;
  fps?: number;
  seed?: number;
  colored?: boolean;
  blend?: GlobalCompositeOperation;
  rect?: RectLike;
}

export interface BackdropOptions {
  blur?: number;
  tint?: string;
  tintAlpha?: number;
  blend?: GlobalCompositeOperation;
  alpha?: number;
  rect?: RectLike;
  radius?: number;
}

export interface GlowOptions {
  color?: string;
  blur?: number;
  strength?: number;
  alpha?: number;
}

export type MaskShape = 'radial' | 'circle' | 'ellipse' | 'rect' | 'linear';

export interface MaskOptions {
  shape?: MaskShape;
  center?: Vec2;
  radius?: number;
  inner?: number;
  angle?: number;
  feather?: number;
  rect?: RectLike;
  cornerRadius?: number;
  invert?: boolean;
}

const DEFAULT_STOPS: readonly GradientStop[] = [
  { offset: 0, color: '#58d5ff' },
  { offset: 1, color: 'rgba(88, 213, 255, 0)' },
];
const GRAN_TILE = 128;
const MAX_GRAIN_TILES = 4;
const MAX_POOLED = 4;

const surfacePools = new Map<string, OffscreenSurface[]>();
const grainTiles = new Map<string, OffscreenSurface>();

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
  from: Vec2;
  to: Vec2;
}

function linearAxis(rect: RectLike, options: GradientOptions): LinearAxis {
  const { x, y, width, height } = toRect(rect);
  if (options.from !== undefined && options.to !== undefined) {
    return { from: options.from, to: options.to };
  }
  const angle = ((options.angle ?? 90) * Math.PI) / 180;
  const dir: Vec2 = [Math.cos(angle), Math.sin(angle)];
  const cx = x + width / 2;
  const cy = y + height / 2;
  const half = (Math.abs(width * dir[0]) + Math.abs(height * dir[1])) / 2;
  const from = options.from ?? [cx - dir[0] * half, cy - dir[1] * half];
  const to = options.to ?? [cx + dir[0] * half, cy + dir[1] * half];
  return { from, to };
}

function gradientFill(
  ctx: CanvasRenderingContext2D,
  rect: RectLike,
  options: GradientOptions,
  stops: GradientStop[],
): CanvasGradient {
  if (options.type === 'radial') {
    const box = toRect(rect);
    const center = options.center ?? [box.x + box.width / 2, box.y + box.height / 2];
    const radius = options.radius ?? Math.hypot(box.width, box.height) / 2;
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

export function drawGradient(frame: Frame, options: GradientOptions = {}): void {
  const rect = toRect(options.rect ?? [0, 0, frame.width, frame.height]);
  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }
  const stops = normalizeStops(options.stops ?? DEFAULT_STOPS);
  const { ctx } = frame;
  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= clamp01(options.alpha);
  }
  if (options.blend !== undefined) {
    ctx.globalCompositeOperation = options.blend;
  }
  ctx.fillStyle = gradientFill(ctx, rect, options, stops);
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

interface EllipticalRadial {
  center: Vec2;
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

export function drawVignette(frame: Frame, options: VignetteOptions = {}): void {
  const { ctx } = frame;
  const color = options.color ?? '#000000';
  const alpha = clamp01(options.alpha ?? 0.55);
  const inner = Math.max(0, options.inner ?? 0.45);
  const outer = Math.max(inner + 0.05, options.outer ?? 1.35);
  const start = Math.min(0.999, inner / outer);
  const center = options.center ?? [frame.width / 2, frame.height / 2];
  ctx.save();
  if (options.blend !== undefined) {
    ctx.globalCompositeOperation = options.blend;
  }
  drawEllipticalRadial(ctx, frame.size, {
    center,
    inner,
    outer,
    stops: [
      { offset: 0, color: withAlpha(color, 0) },
      { offset: start, color: withAlpha(color, 0) },
      { offset: 1, color: withAlpha(color, alpha) },
    ],
  });
  ctx.restore();
}

function hashNoise(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function buildGrainTile(seed: number, colored: boolean): OffscreenSurface | undefined {
  const surface = createOffscreenSurface(GRAN_TILE, GRAN_TILE);
  if (!surface || typeof surface.ctx.createImageData !== 'function') {
    return undefined;
  }
  const image = surface.ctx.createImageData(GRAN_TILE, GRAN_TILE);
  const data = image.data;
  for (let y = 0; y < GRAN_TILE; y++) {
    for (let x = 0; x < GRAN_TILE; x++) {
      const index = (y * GRAN_TILE + x) * 4;
      const base = hashNoise(x, y, seed);
      if (colored) {
        data[index] = Math.round(hashNoise(x + 17, y, seed) * 255);
        data[index + 1] = Math.round(hashNoise(x, y + 31, seed + 1) * 255);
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
  intensity: number;
  blend: GlobalCompositeOperation;
  rect: Rect;
}

function grainParams(frame: Frame, options: GrainOptions): GrainParams {
  return {
    seed: Math.floor(options.seed ?? 7),
    fps: options.fps ?? 12,
    colored: options.colored ?? false,
    cell: Math.max(0.5, options.size ?? 1.5),
    intensity: clamp01(options.intensity ?? 0.14),
    blend: options.blend ?? 'overlay',
    rect: toRect(options.rect ?? [0, 0, frame.width, frame.height]),
  };
}

export function drawGrain(frame: Frame, options: GrainOptions = {}): void {
  const params = grainParams(frame, options);
  const frameIndex = params.fps > 0 ? Math.floor(frame.time * params.fps + 1e-6) : 0;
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
  ctx.globalAlpha *= params.intensity;
  ctx.globalCompositeOperation = params.blend;
  ctx.translate(rect.x, rect.y);
  ctx.scale(cell, cell);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, rect.width / cell, rect.height / cell);
  ctx.restore();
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

function blitSurface(frame: Frame, surface: OffscreenSurface): void {
  const { ctx } = frame;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(surface.canvas, 0, 0);
  ctx.restore();
}

export function drawGlow(frame: Frame, options: GlowOptions, draw: (frame: Frame) => void): void {
  const surface = renderToSurface(frame, draw);
  if (!surface) {
    draw(frame);
    return;
  }
  const { ctx } = frame;
  const baseAlpha = ctx.globalAlpha * clamp01(options.alpha ?? 1);
  const strength = clamp01(options.strength ?? 0.9);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.shadowColor = options.color ?? frame.theme.accent;
  ctx.shadowBlur = options.blur ?? 24;
  ctx.globalAlpha = baseAlpha * strength;
  ctx.drawImage(surface.canvas, 0, 0);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.globalAlpha = baseAlpha;
  ctx.drawImage(surface.canvas, 0, 0);
  ctx.restore();
  releaseSurface(frame.width, frame.height, surface);
}

function fullRegion(size: Size): CanvasRegion {
  return { sx: 0, sy: 0, sw: size.width, sh: size.height };
}

function paddedRegion(rect: RectLike, size: Size, pad: number): CanvasRegion {
  const box = toRect(rect);
  const sx = Math.max(0, Math.floor(box.x - pad));
  const sy = Math.max(0, Math.floor(box.y - pad));
  const ex = Math.min(size.width, Math.ceil(box.x + box.width + pad));
  const ey = Math.min(size.height, Math.ceil(box.y + box.height + pad));
  return { sx, sy, sw: ex - sx, sh: ey - sy };
}

interface BackdropParams {
  blur: number;
  tint: string;
  tintAlpha: number;
  blend?: GlobalCompositeOperation;
  alpha: number;
  rect: Rect;
  radius: number;
}

function backdropParams(frame: Frame, options: BackdropOptions): BackdropParams {
  return {
    blur: options.blur ?? 18,
    tint: options.tint ?? frame.theme.background,
    tintAlpha: clamp01(options.tintAlpha ?? (options.tint === undefined ? 0.25 : 0.4)),
    blend: options.blend,
    alpha: clamp01(options.alpha ?? 1),
    rect: toRect(options.rect ?? [0, 0, frame.width, frame.height]),
    radius: options.radius ?? 0,
  };
}

function blurredBackdrop(frame: Frame, params: BackdropParams): boolean {
  if (params.blur <= 0) {
    return false;
  }
  const region = paddedRegion(params.rect, frame.size, params.blur * 2);
  return blurCanvasRegion(frame.ctx, region, params.blur);
}

export function drawBackdrop(frame: Frame, options: BackdropOptions = {}): void {
  const params = backdropParams(frame, options);
  const { ctx } = frame;
  ctx.save();
  ctx.globalAlpha *= params.alpha;
  roundedRectPath(ctx, params.rect, params.radius);
  ctx.clip();
  const blurred = blurredBackdrop(frame, params);
  ctx.globalAlpha *= blurred ? params.tintAlpha : Math.min(1, params.tintAlpha + 0.2);
  if (params.blend !== undefined) {
    ctx.globalCompositeOperation = params.blend;
  }
  ctx.fillStyle = params.tint;
  const { rect } = params;
  ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  ctx.restore();
}

function linearMask(ctx: CanvasRenderingContext2D, frame: Frame, options: MaskOptions): void {
  const angle = ((options.angle ?? 0) * Math.PI) / 180;
  const dir: Vec2 = [Math.cos(angle), Math.sin(angle)];
  const halfExtent = (Math.abs(frame.width * dir[0]) + Math.abs(frame.height * dir[1])) / 2;
  const center: Vec2 = [frame.width / 2, frame.height / 2];
  const from: Vec2 = [center[0] - dir[0] * halfExtent, center[1] - dir[1] * halfExtent];
  const to: Vec2 = [center[0] + dir[0] * halfExtent, center[1] + dir[1] * halfExtent];
  const feather = clamp01(options.feather ?? 0.3);
  const gradient = ctx.createLinearGradient(from[0], from[1], to[0], to[1]);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(Math.max(0, 1 - feather), 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, frame.width, frame.height);
}

function radialMask(ctx: CanvasRenderingContext2D, frame: Frame, options: MaskOptions): void {
  const center = options.center ?? [frame.width / 2, frame.height / 2];
  const outer = (options.radius ?? 0.75) * (Math.max(frame.width, frame.height) / 2);
  const inner = Math.max(0, Math.min(0.999, options.inner ?? 0.55));
  if (outer <= 0) {
    return;
  }
  const gradient = ctx.createRadialGradient(
    center[0],
    center[1],
    outer * inner,
    center[0],
    center[1],
    outer,
  );
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, frame.width, frame.height);
}

function paintMask(frame: Frame, ctx: CanvasRenderingContext2D, options: MaskOptions): void {
  const shape = options.shape ?? 'radial';
  ctx.save();
  ctx.globalCompositeOperation = options.invert ? 'destination-out' : 'destination-in';
  if (shape === 'rect') {
    const rect = toRect(options.rect ?? [0, 0, frame.width, frame.height]);
    roundedRectPath(ctx, rect, options.cornerRadius ?? 0);
    ctx.fillStyle = 'rgba(255, 255, 255, 1)';
    ctx.fill();
  } else if (shape === 'linear') {
    linearMask(ctx, frame, options);
  } else {
    radialMask(ctx, frame, options);
  }
  ctx.restore();
}

export function drawMasked(frame: Frame, options: MaskOptions, draw: (frame: Frame) => void): void {
  const surface = renderToSurface(frame, draw);
  if (!surface) {
    draw(frame);
    return;
  }
  paintMask(frame, surface.ctx, options);
  blitSurface(frame, surface);
  releaseSurface(frame.width, frame.height, surface);
}

export function drawBlurred(frame: Frame, blur: number, draw: (frame: Frame) => void): void {
  const surface = renderToSurface(frame, draw);
  if (!surface) {
    draw(frame);
    return;
  }
  blurCanvasRegion(surface.ctx, fullRegion(frame.size), blur);
  blitSurface(frame, surface);
  releaseSurface(frame.width, frame.height, surface);
}
