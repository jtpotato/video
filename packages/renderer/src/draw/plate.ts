/** @layout Frosted-glass plate backdrop for labels and callouts */

import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import { type RectLike, roundedRectPath, toRect } from './shapes.ts';

/** Options for `drawPlate()` / `frame.plate()`. */
export interface PlateOptions {
  /** Corner radius in pixels (default 14). */
  radius?: number;
  /** Backdrop blur radius in pixels (default 16); 0 disables the blur. */
  blur?: number;
  /** Neutral tint color (default `theme.plate`). */
  tint?: string;
  /** Tint opacity over the blurred backdrop (default 0.55). */
  tintAlpha?: number;
  /** Hairline border color (default `theme.plateBorder`); `transparent` hides it. */
  border?: string;
  /** Hairline border width in pixels (default 1). */
  borderWidth?: number;
  /** Shadow color (default `rgba(0, 0, 0, 0.35)`). */
  shadowColor?: string;
  /** Shadow blur radius in pixels (default 18); 0 disables the shadow. */
  shadowBlur?: number;
  /** Shadow vertical offset in pixels (default 6). */
  shadowOffsetY?: number;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
}

type FilterContext = CanvasRenderingContext2D & { filter?: string };

interface PlateGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

interface ScratchCanvas {
  canvas: CanvasImageSource;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

interface BlurPass {
  src: Uint8ClampedArray | Float32Array;
  dst: Float32Array;
  width: number;
  height: number;
  kernel: Float32Array;
  horizontal: boolean;
}

const BLUR_SCALE = 0.25;
const SMALL_BLUR_SCALE = 0.5;

let scratch: ScratchCanvas | undefined;
let filterSupport: boolean | undefined;

function getScratch(width: number, height: number): ScratchCanvas | undefined {
  if (scratch && scratch.width === width && scratch.height === height) {
    return scratch;
  }
  const created = createOffscreenSurface(width, height);
  if (!created) {
    return undefined;
  }
  scratch = { ...created, width, height };
  return scratch;
}

function detectFilterSupport(): boolean {
  if (filterSupport !== undefined) {
    return filterSupport;
  }
  const probe = createOffscreenSurface(16, 16);
  if (!probe) {
    filterSupport = false;
    return false;
  }
  const { ctx: pctx } = probe;
  pctx.fillStyle = '#000000';
  pctx.fillRect(0, 0, 16, 16);
  (pctx as FilterContext).filter = 'blur(4px)';
  pctx.fillStyle = '#ffffff';
  pctx.fillRect(6, 6, 4, 4);
  (pctx as FilterContext).filter = 'none';
  const data = pctx.getImageData(0, 0, 16, 16).data;
  filterSupport = data[(8 * 16 + 2) * 4]! > 0;
  return filterSupport;
}

function gaussianKernel(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 2.5));
  const size = radius * 2 + 1;
  const kernel = new Float32Array(size);
  let sum = 0;
  for (let i = 0; i < size; i++) {
    const x = i - radius;
    const value = Math.exp(-(x * x) / (2 * sigma * sigma));
    kernel[i] = value;
    sum += value;
  }
  for (let i = 0; i < size; i++) {
    kernel[i]! /= sum;
  }
  return kernel;
}

function blurPass(pass: BlurPass): void {
  const { src, dst, width, height, kernel, horizontal } = pass;
  const radius = (kernel.length - 1) / 2;
  const len = horizontal ? width : height;
  const outer = horizontal ? height : width;
  for (let o = 0; o < outer; o++) {
    for (let i = 0; i < len; i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.max(0, Math.min(len - 1, i + k));
        const idx = horizontal ? (o * width + j) * 4 : (j * width + o) * 4;
        const w = kernel[k + radius]!;
        r += src[idx]! * w;
        g += src[idx + 1]! * w;
        b += src[idx + 2]! * w;
        a += src[idx + 3]! * w;
      }
      const out = horizontal ? (o * width + i) * 4 : (i * width + o) * 4;
      dst[out] = r;
      dst[out + 1] = g;
      dst[out + 2] = b;
      dst[out + 3] = a;
    }
  }
}

function blurImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sigma: number,
): void {
  const kernel = gaussianKernel(sigma);
  const size = width * height * 4;
  const temp = new Float32Array(size);
  const out = new Float32Array(size);
  blurPass({ src: data, dst: temp, width, height, kernel, horizontal: true });
  blurPass({ src: temp, dst: out, width, height, kernel, horizontal: false });
  for (let i = 0; i < size; i++) {
    data[i] = out[i]!;
  }
}

function blurScratch(
  scratchCtx: CanvasRenderingContext2D,
  width: number,
  height: number,
  sigma: number,
): void {
  const image = scratchCtx.getImageData(0, 0, width, height);
  blurImageData(image.data, width, height, sigma);
  scratchCtx.putImageData(image, 0, 0);
}

function backdropRegion(frame: Frame, geometry: PlateGeometry, blur: number) {
  const { x, y, width, height } = geometry;
  const pad = Math.ceil(blur * 2);
  const sx = Math.max(0, x - pad);
  const sy = Math.max(0, y - pad);
  const sw = Math.min(frame.width, x + width + pad) - sx;
  const sh = Math.min(frame.height, y + height + pad) - sy;
  return { sx, sy, sw, sh };
}

function blurBackdropDirect(frame: Frame, geometry: PlateGeometry, blur: number): boolean {
  const { ctx } = frame;
  if (!('filter' in ctx)) {
    return false;
  }
  const { sx, sy, sw, sh } = backdropRegion(frame, geometry, blur);
  if (sw <= 0 || sh <= 0) {
    return false;
  }
  const filterCtx = ctx as FilterContext;
  filterCtx.filter = `blur(${blur}px)`;
  ctx.drawImage(ctx.canvas, sx, sy, sw, sh, sx, sy, sw, sh);
  filterCtx.filter = 'none';
  return true;
}

function hasCanvasSource(ctx: CanvasRenderingContext2D): boolean {
  const source = ctx.canvas as unknown;
  return typeof source === 'object' && source !== null;
}

function blurIntoScratch(
  sctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  region: { sx: number; sy: number; sw: number; sh: number },
  target: { dw: number; dh: number; sigma: number },
): void {
  const { dw, dh, sigma } = target;
  sctx.clearRect(0, 0, dw, dh);
  if (detectFilterSupport()) {
    (sctx as FilterContext).filter = `blur(${sigma}px)`;
    sctx.drawImage(source, region.sx, region.sy, region.sw, region.sh, 0, 0, dw, dh);
    (sctx as FilterContext).filter = 'none';
    return;
  }
  sctx.drawImage(source, region.sx, region.sy, region.sw, region.sh, 0, 0, dw, dh);
  blurScratch(sctx, dw, dh, sigma);
}

function blurBackdrop(frame: Frame, geometry: PlateGeometry, blur: number): boolean {
  const { ctx } = frame;
  if (blur <= 0) {
    return false;
  }
  if (!hasCanvasSource(ctx)) {
    return blurBackdropDirect(frame, geometry, blur);
  }
  const region = backdropRegion(frame, geometry, blur);
  if (region.sw <= 0 || region.sh <= 0) {
    return false;
  }
  const scale = blur >= 8 ? BLUR_SCALE : SMALL_BLUR_SCALE;
  const dw = Math.max(1, Math.round(region.sw * scale));
  const dh = Math.max(1, Math.round(region.sh * scale));
  const target = getScratch(dw, dh);
  if (!target) {
    return blurBackdropDirect(frame, geometry, blur);
  }
  blurIntoScratch(target.ctx, ctx.canvas, region, { dw, dh, sigma: blur * scale });
  ctx.drawImage(target.canvas, 0, 0, dw, dh, region.sx, region.sy, region.sw, region.sh);
  return true;
}

function drawPlateBackdrop(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const { ctx } = frame;
  const { x, y, width, height, radius } = geometry;
  const tint = options.tint ?? frame.theme.plate;
  const tintAlpha = options.tintAlpha ?? 0.55;
  ctx.save();
  roundedRectPath(ctx, { x, y, width, height }, radius);
  ctx.clip();
  const blurred = blurBackdrop(frame, geometry, options.blur ?? 16);
  ctx.globalAlpha *= blurred ? tintAlpha : Math.min(1, tintAlpha + 0.22);
  ctx.fillStyle = tint;
  ctx.fillRect(x, y, width, height);
  ctx.restore();
}

function drawPlateBorder(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const { ctx } = frame;
  const borderWidth = options.borderWidth ?? 1;
  const border = options.border ?? frame.theme.plateBorder;
  if (borderWidth <= 0 || border === 'transparent') {
    return;
  }
  const { x, y, width, height, radius } = geometry;
  ctx.save();
  roundedRectPath(
    ctx,
    {
      x: x + borderWidth / 2,
      y: y + borderWidth / 2,
      width: width - borderWidth,
      height: height - borderWidth,
    },
    Math.max(0, radius - borderWidth / 2),
  );
  ctx.strokeStyle = border;
  ctx.lineWidth = borderWidth;
  ctx.stroke();
  ctx.restore();
}

interface ShadowSprite {
  surface: OffscreenSurface;
  margin: number;
}

const shadowSprites = new Map<string, ShadowSprite>();
const MAX_SHADOW_SPRITES = 16;

function buildShadowSprite(
  geometry: PlateGeometry,
  blur: number,
  offsetY: number,
  color: string,
): ShadowSprite | undefined {
  const margin = Math.ceil(blur * 2 + Math.abs(offsetY)) + 2;
  const width = Math.ceil(geometry.width) + margin * 2;
  const height = Math.ceil(geometry.height) + margin * 2;
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  const rect = {
    x: margin,
    y: margin,
    width: geometry.width,
    height: geometry.height,
  };
  const sctx = surface.ctx;
  sctx.shadowColor = color;
  sctx.shadowBlur = blur;
  sctx.shadowOffsetY = offsetY;
  sctx.fillStyle = '#000000';
  roundedRectPath(sctx, rect, geometry.radius);
  sctx.fill();
  sctx.shadowColor = 'transparent';
  sctx.shadowBlur = 0;
  sctx.shadowOffsetY = 0;
  sctx.globalCompositeOperation = 'destination-out';
  roundedRectPath(sctx, rect, geometry.radius);
  sctx.fill();
  return { surface, margin };
}

function cachedShadowSprite(
  geometry: PlateGeometry,
  blur: number,
  offsetY: number,
  color: string,
): ShadowSprite | undefined {
  const key = `${geometry.width}|${geometry.height}|${geometry.radius}|${blur}|${offsetY}|${color}`;
  const hit = shadowSprites.get(key);
  if (hit) {
    return hit;
  }
  const sprite = buildShadowSprite(geometry, blur, offsetY, color);
  if (!sprite) {
    return undefined;
  }
  shadowSprites.set(key, sprite);
  if (shadowSprites.size > MAX_SHADOW_SPRITES) {
    const oldest = shadowSprites.keys().next().value;
    if (oldest !== undefined) {
      shadowSprites.delete(oldest);
    }
  }
  return sprite;
}

interface ShadowStyle {
  blur: number;
  offsetY: number;
  color: string;
}

function drawDirectShadow(
  frame: Frame,
  geometry: PlateGeometry,
  options: PlateOptions,
  shadow: ShadowStyle,
): void {
  const { ctx } = frame;
  const { x, y, width, height, radius } = geometry;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetY = shadow.offsetY;
  ctx.fillStyle = options.tint ?? frame.theme.plate;
  roundedRectPath(ctx, { x, y, width, height }, radius);
  ctx.fill();
  ctx.restore();
}

function drawPlateShadow(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const shadowBlur = options.shadowBlur ?? 18;
  if (shadowBlur <= 0) {
    return;
  }
  const shadow = {
    blur: shadowBlur,
    offsetY: options.shadowOffsetY ?? 6,
    color: options.shadowColor ?? 'rgba(0, 0, 0, 0.35)',
  };
  if (!hasCanvasSource(frame.ctx)) {
    drawDirectShadow(frame, geometry, options, shadow);
    return;
  }
  const sprite = cachedShadowSprite(geometry, shadow.blur, shadow.offsetY, shadow.color);
  if (!sprite) {
    drawDirectShadow(frame, geometry, options, shadow);
    return;
  }
  const { ctx } = frame;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(sprite.surface.canvas, geometry.x - sprite.margin, geometry.y - sprite.margin);
  ctx.restore();
}

/**
 * Draw a frosted-glass plate over the current canvas, then optional content on top.
 *
 * @param frame Current frame.
 * @param rect Plate rectangle as `{ x, y, width, height }` or `[x, y, width, height]`.
 * @param options Plate styling options.
 * @param draw Optional callback that draws content on top of the plate.
 */
export function drawPlate(
  frame: Frame,
  rect: RectLike,
  options: PlateOptions = {},
  draw?: () => void,
): void {
  const { ctx } = frame;
  const { x, y, width, height } = toRect(rect);
  if (width <= 0 || height <= 0) {
    return;
  }
  const geometry: PlateGeometry = { x, y, width, height, radius: options.radius ?? 14 };
  ctx.save();
  if (options.alpha !== undefined) {
    ctx.globalAlpha *= options.alpha;
  }
  drawPlateShadow(frame, geometry, options);
  drawPlateBackdrop(frame, geometry, options);
  drawPlateBorder(frame, geometry, options);
  ctx.restore();
  draw?.();
}
