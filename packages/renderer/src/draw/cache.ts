/** @layout Cached gradients, patterns, and Path2D geometry */

import type { Camera, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, createPath2D, type OffscreenSurface } from '../core/platform.ts';
import { type Rect, type RectLike, roundedRectPath, toRect } from './shapes.ts';

export interface GradientStop {
  offset: number;
  color: string;
}

export interface LinearGradientOptions {
  from: Vec2;
  to: Vec2;
  stops: readonly GradientStop[];
}

export interface RadialGradientOptions {
  from: Vec2;
  innerRadius: number;
  to: Vec2;
  outerRadius: number;
  stops: readonly GradientStop[];
}

let gradientCaches = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasGradient>>();
let patternCaches = new WeakMap<
  CanvasRenderingContext2D,
  WeakMap<object, Map<string, CanvasPattern>>
>();

function stopsKey(stops: readonly GradientStop[]): string {
  return stops.map((stop) => `${stop.offset}:${stop.color}`).join(';');
}

function addStops(gradient: CanvasGradient, stops: readonly GradientStop[]): CanvasGradient {
  for (const stop of stops) {
    gradient.addColorStop(stop.offset, stop.color);
  }
  return gradient;
}

function cachedGradient(
  ctx: CanvasRenderingContext2D,
  key: string,
  build: () => CanvasGradient,
): CanvasGradient {
  let cache = gradientCaches.get(ctx);
  if (!cache) {
    cache = new Map();
    gradientCaches.set(ctx, cache);
  }
  const hit = cache.get(key);
  if (hit) {
    return hit;
  }
  const gradient = build();
  cache.set(key, gradient);
  return gradient;
}

export function cachedLinearGradient(
  ctx: CanvasRenderingContext2D,
  options: LinearGradientOptions,
): CanvasGradient {
  const { from, to, stops } = options;
  const key = `L|${from[0]},${from[1]},${to[0]},${to[1]}|${stopsKey(stops)}`;
  return cachedGradient(ctx, key, () =>
    addStops(ctx.createLinearGradient(from[0], from[1], to[0], to[1]), stops),
  );
}

export function cachedRadialGradient(
  ctx: CanvasRenderingContext2D,
  options: RadialGradientOptions,
): CanvasGradient {
  const { from, innerRadius, to, outerRadius, stops } = options;
  const key = `R|${from[0]},${from[1]},${innerRadius},${to[0]},${to[1]},${outerRadius}|${stopsKey(stops)}`;
  return cachedGradient(ctx, key, () =>
    addStops(
      ctx.createRadialGradient(from[0], from[1], innerRadius, to[0], to[1], outerRadius),
      stops,
    ),
  );
}

export function cachedPattern(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  repetition: string = 'repeat',
): CanvasPattern | null {
  let bySource = patternCaches.get(ctx);
  if (!bySource) {
    bySource = new WeakMap();
    patternCaches.set(ctx, bySource);
  }
  let byKey = bySource.get(source as unknown as object);
  if (!byKey) {
    byKey = new Map();
    bySource.set(source as unknown as object, byKey);
  }
  const hit = byKey.get(repetition);
  if (hit) {
    return hit;
  }
  const pattern = ctx.createPattern(source, repetition);
  if (pattern) {
    byKey.set(repetition, pattern);
  }
  return pattern;
}

export function clearStyleCaches(): void {
  gradientCaches = new WeakMap();
  patternCaches = new WeakMap();
}

const dataIds = new WeakMap<object, number>();
let nextDataId = 1;

export function dataId(value: object): number {
  let id = dataIds.get(value);
  if (id === undefined) {
    id = nextDataId++;
    dataIds.set(value, id);
  }
  return id;
}

export function cameraKey(camera: Camera, width: number, height: number): string {
  return `${camera.x},${camera.y},${camera.zoom},${camera.rotation},${width},${height}`;
}

export class Path2DCache {
  private readonly entries = new Map<string, Path2D>();
  private readonly limit: number;

  constructor(limit = 16) {
    this.limit = Math.max(1, limit);
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string, build: () => Path2D | undefined): Path2D | undefined {
    const hit = this.entries.get(key);
    if (hit) {
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const path = build();
    if (!path) {
      return undefined;
    }
    this.entries.set(key, path);
    if (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) {
        this.entries.delete(oldest);
      }
    }
    return path;
  }

  clear(): void {
    this.entries.clear();
  }
}

export function polylinePath(points: readonly Vec2[]): Path2D | undefined {
  const path = createPath2D();
  if (!path || points.length === 0) {
    return path;
  }
  path.moveTo(points[0]![0], points[0]![1]);
  for (let i = 1; i < points.length; i++) {
    path.lineTo(points[i]![0], points[i]![1]);
  }
  return path;
}

export function polygonPath(rings: readonly (readonly Vec2[])[]): Path2D | undefined {
  const path = createPath2D();
  if (!path) {
    return undefined;
  }
  for (const ring of rings) {
    if (ring.length === 0) {
      continue;
    }
    path.moveTo(ring[0]![0], ring[0]![1]);
    for (let i = 1; i < ring.length; i++) {
      path.lineTo(ring[i]![0], ring[i]![1]);
    }
    path.closePath();
  }
  return path;
}

export interface FrostedPlateOptions {
  radius?: number;
  blur?: number;
  tint?: string;
  tintAlpha?: number;
  border?: string;
  borderWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetY?: number;
  alpha?: number;
  sharedBackdrop?: boolean;
}

interface FrostedSurface {
  canvas: CanvasImageSource;
  ox: number;
  oy: number;
}

interface BlurPair {
  source: OffscreenSurface;
  target: OffscreenSurface;
}

interface FrostRegion {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

const FROST_SCALE = 8;
const FROST_SIGMA = 2;
const MAX_BLUR_PAIRS = 4;
const MAX_FROSTED_CARDS = 32;
const blurPairs = new Map<string, BlurPair | null>();
const frostedBackdrops = new WeakMap<Frame, FrostedSurface | null>();
const frostedCards = new Map<string, { surface: OffscreenSurface; margin: number }>();
let frostKernelCache: Float32Array | undefined;

function trimMap<K, V>(map: Map<K, V>, limit: number, keep?: K): void {
  if (map.size <= limit) {
    return;
  }
  const oldest = map.keys().next().value;
  if (oldest !== undefined && oldest !== keep) {
    map.delete(oldest);
  }
}

function frostKernel(): Float32Array {
  const radius = Math.ceil(FROST_SIGMA * 2.5);
  const kernel = new Float32Array(radius * 2 + 1);
  let total = 0;
  for (let i = 0; i < kernel.length; i++) {
    const x = i - radius;
    kernel[i] = Math.exp(-(x * x) / (2 * FROST_SIGMA * FROST_SIGMA));
    total += kernel[i]!;
  }
  for (let i = 0; i < kernel.length; i++) {
    kernel[i]! /= total;
  }
  return kernel;
}

function blurRows(
  src: Uint8ClampedArray,
  dst: Float32Array,
  size: { width: number; height: number },
  kernel: Float32Array,
): void {
  const { width, height } = size;
  const radius = (kernel.length - 1) / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.max(0, Math.min(width - 1, x + k));
        const idx = (y * width + j) * 4;
        const w = kernel[k + radius]!;
        r += src[idx]! * w;
        g += src[idx + 1]! * w;
        b += src[idx + 2]! * w;
        a += src[idx + 3]! * w;
      }
      const out = (y * width + x) * 4;
      dst[out] = r;
      dst[out + 1] = g;
      dst[out + 2] = b;
      dst[out + 3] = a;
    }
  }
}

function blurColumns(
  src: Float32Array,
  dst: Uint8ClampedArray,
  size: { width: number; height: number },
  kernel: Float32Array,
): void {
  const { width, height } = size;
  const radius = (kernel.length - 1) / 2;
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.max(0, Math.min(height - 1, y + k));
        const idx = (j * width + x) * 4;
        const w = kernel[k + radius]!;
        r += src[idx]! * w;
        g += src[idx + 1]! * w;
        b += src[idx + 2]! * w;
        a += src[idx + 3]! * w;
      }
      const out = (y * width + x) * 4;
      dst[out] = r;
      dst[out + 1] = g;
      dst[out + 2] = b;
      dst[out + 3] = a;
    }
  }
}

function blurFrostImage(image: ImageData): void {
  const kernel = (frostKernelCache ??= frostKernel());
  const temp = new Float32Array(image.data.length);
  blurRows(image.data, temp, image, kernel);
  blurColumns(temp, image.data, image, kernel);
}

function blurPairFor(width: number, height: number): BlurPair | undefined {
  const key = `${width}x${height}`;
  const existing = blurPairs.get(key);
  if (existing !== undefined) {
    return existing ?? undefined;
  }
  const source = createOffscreenSurface(width, height);
  const target = createOffscreenSurface(width, height);
  const pair = source && target ? { source, target } : null;
  blurPairs.set(key, pair);
  trimMap(blurPairs, MAX_BLUR_PAIRS, key);
  return pair ?? undefined;
}

function blurPairFallback(
  sourceCtx: CanvasRenderingContext2D,
  targetCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  if (typeof sourceCtx.getImageData === 'function') {
    const image = sourceCtx.getImageData(0, 0, width, height);
    if (image?.data) {
      blurFrostImage(image);
      sourceCtx.putImageData(image, 0, 0);
    }
  }
  targetCtx.drawImage(sourceCtx.canvas as CanvasImageSource, 0, 0);
}

function blurPairInto(
  pair: BlurPair,
  canvas: CanvasImageSource,
  region: FrostRegion,
  size: { width: number; height: number },
): void {
  const { width, height } = size;
  const sourceCtx = pair.source.ctx;
  sourceCtx.clearRect(0, 0, width, height);
  sourceCtx.imageSmoothingEnabled = true;
  sourceCtx.drawImage(canvas, region.sx, region.sy, region.sw, region.sh, 0, 0, width, height);
  const targetCtx = pair.target.ctx;
  targetCtx.clearRect(0, 0, width, height);
  targetCtx.filter = `blur(${FROST_SIGMA}px)`;
  if (targetCtx.filter !== 'none') {
    targetCtx.drawImage(pair.source.canvas as CanvasImageSource, 0, 0);
    targetCtx.filter = 'none';
    return;
  }
  blurPairFallback(sourceCtx, targetCtx, width, height);
}

function backdropFor(frame: Frame): FrostedSurface | undefined {
  const cached = frostedBackdrops.get(frame);
  if (cached !== undefined) {
    return cached ?? undefined;
  }
  const width = Math.ceil(frame.width / FROST_SCALE);
  const height = Math.ceil(frame.height / FROST_SCALE);
  const pair = blurPairFor(width, height);
  if (!pair) {
    frostedBackdrops.set(frame, null);
    return undefined;
  }
  const region: FrostRegion = { sx: 0, sy: 0, sw: frame.width, sh: frame.height };
  blurPairInto(pair, frame.ctx.canvas as CanvasImageSource, region, { width, height });
  const surface: FrostedSurface = { canvas: pair.target.canvas, ox: 0, oy: 0 };
  frostedBackdrops.set(frame, surface);
  return surface;
}

function clippedRegion(frame: Frame, box: FrostRegion, blur: number): FrostRegion | undefined {
  const pad = Math.ceil(blur * 2);
  const sx = Math.max(0, Math.floor(box.sx - pad));
  const sy = Math.max(0, Math.floor(box.sy - pad));
  const ex = Math.min(frame.width, Math.ceil(box.sx + box.sw + pad));
  const ey = Math.min(frame.height, Math.ceil(box.sy + box.sh + pad));
  const sw = ex - sx;
  const sh = ey - sy;
  return sw > 0 && sh > 0 ? { sx, sy, sw, sh } : undefined;
}

function regionBackdrop(frame: Frame, box: FrostRegion, blur: number): FrostedSurface | undefined {
  const region = clippedRegion(frame, box, blur);
  if (!region) {
    return undefined;
  }
  const width = Math.max(1, Math.ceil(region.sw / FROST_SCALE));
  const height = Math.max(1, Math.ceil(region.sh / FROST_SCALE));
  const pair = blurPairFor(width, height);
  if (!pair) {
    return undefined;
  }
  blurPairInto(pair, frame.ctx.canvas as CanvasImageSource, region, { width, height });
  return { canvas: pair.target.canvas, ox: region.sx, oy: region.sy };
}

interface FrostCardStyle {
  width: number;
  height: number;
  radius: number;
  tint: string;
  tintAlpha: number;
  border: string;
  borderWidth: number;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
}

function cardKey(style: FrostCardStyle): string {
  return JSON.stringify([
    style.width,
    style.height,
    style.radius,
    style.tint,
    style.tintAlpha,
    style.border,
    style.borderWidth,
    style.shadowColor,
    style.shadowBlur,
    style.shadowOffsetY,
  ]);
}

function cardMargin(style: FrostCardStyle): number {
  if (style.shadowBlur <= 0) {
    return 0;
  }
  return Math.ceil(style.shadowBlur * 2 + Math.abs(style.shadowOffsetY)) + 2;
}

function paintCardShadow(
  ctx: CanvasRenderingContext2D,
  style: FrostCardStyle,
  margin: number,
): void {
  if (style.shadowBlur <= 0) {
    return;
  }
  const rect = { x: margin, y: margin, width: style.width, height: style.height };
  ctx.shadowColor = style.shadowColor;
  ctx.shadowBlur = style.shadowBlur;
  ctx.shadowOffsetY = style.shadowOffsetY;
  ctx.fillStyle = '#000000';
  roundedRectPath(ctx, rect, style.radius);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.globalCompositeOperation = 'destination-out';
  roundedRectPath(ctx, rect, style.radius);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

function paintCardBody(ctx: CanvasRenderingContext2D, style: FrostCardStyle, margin: number): void {
  const rect = { x: margin, y: margin, width: style.width, height: style.height };
  ctx.globalAlpha = style.tintAlpha;
  ctx.fillStyle = style.tint;
  roundedRectPath(ctx, rect, style.radius);
  ctx.fill();
  ctx.globalAlpha = 1;
  if (style.borderWidth <= 0 || style.border === 'transparent') {
    return;
  }
  const inset = style.borderWidth / 2;
  ctx.strokeStyle = style.border;
  ctx.lineWidth = style.borderWidth === 1 ? 0.999 : style.borderWidth;
  roundedRectPath(
    ctx,
    {
      x: margin + inset,
      y: margin + inset,
      width: style.width - style.borderWidth,
      height: style.height - style.borderWidth,
    },
    Math.max(0, style.radius - inset),
  );
  ctx.stroke();
}

function frostedCard(
  style: FrostCardStyle,
): { surface: OffscreenSurface; margin: number } | undefined {
  const key = cardKey(style);
  const hit = frostedCards.get(key);
  if (hit) {
    return hit;
  }
  const margin = cardMargin(style);
  const surface = createOffscreenSurface(
    Math.ceil(style.width) + margin * 2,
    Math.ceil(style.height) + margin * 2,
  );
  if (!surface) {
    return undefined;
  }
  paintCardShadow(surface.ctx, style, margin);
  paintCardBody(surface.ctx, style, margin);
  const sprite = { surface, margin };
  frostedCards.set(key, sprite);
  trimMap(frostedCards, MAX_FROSTED_CARDS, key);
  return sprite;
}

interface PlateLook {
  radius: number;
  blur: number;
  tint: string;
  tintAlpha: number;
  border: string;
  borderWidth: number;
}

interface PlateShadow {
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
}

function plateLook(frame: Frame, options: FrostedPlateOptions): PlateLook {
  return {
    radius: options.radius ?? 14,
    blur: options.blur ?? 16,
    tint: options.tint ?? frame.theme.plate,
    tintAlpha: options.tintAlpha ?? 0.55,
    border: options.border ?? frame.theme.plateBorder,
    borderWidth: options.borderWidth ?? 1,
  };
}

function plateShadow(options: FrostedPlateOptions): PlateShadow {
  return {
    shadowColor: options.shadowColor ?? 'rgba(0, 0, 0, 0.35)',
    shadowBlur: options.shadowBlur ?? 18,
    shadowOffsetY: options.shadowOffsetY ?? 6,
  };
}

function plateBackdrop(
  frame: Frame,
  box: { x: number; y: number; width: number; height: number },
  blur: number,
  shared: boolean | undefined,
): FrostedSurface | undefined {
  if (blur <= 0) {
    return undefined;
  }
  if (shared === false) {
    return regionBackdrop(frame, { sx: box.x, sy: box.y, sw: box.width, sh: box.height }, blur);
  }
  return backdropFor(frame);
}

function blitBackdrop(frame: Frame, box: Rect, radius: number, backdrop: FrostedSurface): void {
  const { ctx } = frame;
  ctx.save();
  roundedRectPath(ctx, box, radius);
  ctx.clip();
  ctx.drawImage(
    backdrop.canvas,
    (box.x - backdrop.ox) / FROST_SCALE,
    (box.y - backdrop.oy) / FROST_SCALE,
    box.width / FROST_SCALE,
    box.height / FROST_SCALE,
    box.x,
    box.y,
    box.width,
    box.height,
  );
  ctx.restore();
}

function paintFrostedPlate(
  frame: Frame,
  box: Rect,
  options: FrostedPlateOptions,
  look: PlateLook,
): void {
  const backdrop = plateBackdrop(frame, box, look.blur, options.sharedBackdrop);
  const { ctx } = frame;
  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }
  if (backdrop) {
    blitBackdrop(frame, box, look.radius, backdrop);
  }
  const card = frostedCard({
    ...box,
    radius: look.radius,
    tint: look.tint,
    tintAlpha: backdrop ? look.tintAlpha : Math.min(1, look.tintAlpha + 0.22),
    border: look.border,
    borderWidth: look.borderWidth,
    ...plateShadow(options),
  });
  if (card) {
    ctx.drawImage(
      card.surface.canvas as CanvasImageSource,
      box.x - card.margin,
      box.y - card.margin,
    );
  }
  ctx.restore();
}

export function drawFrostedPlate(
  frame: Frame,
  rect: RectLike,
  options: FrostedPlateOptions = {},
  draw?: () => void,
): void {
  const box = toRect(rect);
  if (box.width <= 0 || box.height <= 0) {
    return;
  }
  paintFrostedPlate(frame, box, options, plateLook(frame, options));
  draw?.();
}
