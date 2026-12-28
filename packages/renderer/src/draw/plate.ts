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

interface PlateGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

interface BlurScratch {
  surface: OffscreenSurface;
  image: ImageData | undefined;
}

interface SmallImage {
  width: number;
  height: number;
  data: Float32Array;
}

const BLUR_DOWNSCALE = 4;
const SMALL_BLUR_DOWNSCALE = 2;
const MAX_BLUR_SCRATCHES = 16;

const blurScratches = new Map<string, BlurScratch>();
let blurTemp: Float32Array | undefined;

function scratchFor(width: number, height: number): BlurScratch | undefined {
  const key = `${width}x${height}`;
  const hit = blurScratches.get(key);
  if (hit) {
    return hit;
  }
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  const scratch: BlurScratch = { surface, image: undefined };
  blurScratches.set(key, scratch);
  if (blurScratches.size > MAX_BLUR_SCRATCHES) {
    const oldest = blurScratches.keys().next().value;
    if (oldest !== undefined) {
      blurScratches.delete(oldest);
    }
  }
  return scratch;
}

function tempFor(size: number): Float32Array {
  if (!blurTemp || blurTemp.length < size) {
    blurTemp = new Float32Array(size);
  }
  return blurTemp;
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

function blurHorizontal(
  src: Float32Array,
  dst: Float32Array,
  image: SmallImage,
  kernel: Float32Array,
): void {
  const { width, height } = image;
  const radius = (kernel.length - 1) / 2;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.max(0, Math.min(width - 1, x + k));
        const idx = (row + j) * 4;
        const w = kernel[k + radius]!;
        r += src[idx]! * w;
        g += src[idx + 1]! * w;
        b += src[idx + 2]! * w;
        a += src[idx + 3]! * w;
      }
      const out = (row + x) * 4;
      dst[out] = r;
      dst[out + 1] = g;
      dst[out + 2] = b;
      dst[out + 3] = a;
    }
  }
}

function blurVertical(
  src: Float32Array,
  dst: Float32Array,
  image: SmallImage,
  kernel: Float32Array,
): void {
  const { width, height } = image;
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

function blurSmall(image: SmallImage, sigma: number): void {
  const kernel = gaussianKernel(sigma);
  const temp = tempFor(image.data.length);
  blurHorizontal(image.data, temp, image, kernel);
  blurVertical(temp, image.data, image, kernel);
}

function downscaledSource(
  ctx: CanvasRenderingContext2D,
  region: BackdropRegion,
  width: number,
  height: number,
): ImageData | undefined {
  const scratch = scratchFor(width, height);
  if (!scratch) {
    return undefined;
  }
  const sctx = scratch.surface.ctx;
  sctx.clearRect(0, 0, width, height);
  sctx.drawImage(ctx.canvas, region.sx, region.sy, region.sw, region.sh, 0, 0, width, height);
  return sctx.getImageData(0, 0, width, height);
}

function toFloatImage(source: ImageData): SmallImage {
  const data = new Float32Array(source.data.length);
  for (let i = 0; i < data.length; i++) {
    data[i] = source.data[i]!;
  }
  return { width: source.width, height: source.height, data };
}

function putSmall(scratch: BlurScratch, small: SmallImage): boolean {
  const { ctx } = scratch.surface;
  if (typeof ctx.createImageData !== 'function') {
    return false;
  }
  if (
    !scratch.image ||
    scratch.image.width !== small.width ||
    scratch.image.height !== small.height
  ) {
    scratch.image = ctx.createImageData(small.width, small.height);
  }
  const data = scratch.image.data;
  for (let i = 0; i < data.length; i++) {
    data[i] = small.data[i]!;
  }
  ctx.putImageData(scratch.image, 0, 0);
  return true;
}

interface BackdropRegion {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

function backdropRegion(frame: Frame, geometry: PlateGeometry, blur: number): BackdropRegion {
  const { x, y, width, height } = geometry;
  const pad = Math.ceil(blur * 2);
  const sx = Math.max(0, Math.floor(x - pad));
  const sy = Math.max(0, Math.floor(y - pad));
  const ex = Math.min(frame.width, Math.ceil(x + width + pad));
  const ey = Math.min(frame.height, Math.ceil(y + height + pad));
  return { sx, sy, sw: ex - sx, sh: ey - sy };
}

function hasCanvasSource(ctx: CanvasRenderingContext2D): boolean {
  const source = ctx.canvas as unknown;
  return typeof source === 'object' && source !== null;
}

function canBlur(ctx: CanvasRenderingContext2D, blur: number): boolean {
  return blur > 0 && hasCanvasSource(ctx) && typeof ctx.getImageData === 'function';
}

function blitSmall(
  ctx: CanvasRenderingContext2D,
  scratch: BlurScratch,
  small: SmallImage,
  region: BackdropRegion,
): void {
  ctx.drawImage(
    scratch.surface.canvas,
    0,
    0,
    small.width,
    small.height,
    region.sx,
    region.sy,
    region.sw,
    region.sh,
  );
}

function applyBackdropBlur(
  ctx: CanvasRenderingContext2D,
  region: BackdropRegion,
  blur: number,
): boolean {
  const factor = blur >= 8 ? BLUR_DOWNSCALE : SMALL_BLUR_DOWNSCALE;
  const width = Math.max(1, Math.ceil(region.sw / factor));
  const height = Math.max(1, Math.ceil(region.sh / factor));
  const source = downscaledSource(ctx, region, width, height);
  if (!source?.data) {
    return false;
  }
  const small = toFloatImage(source);
  blurSmall(small, blur / factor);
  const scratch = scratchFor(width, height);
  if (!scratch || !putSmall(scratch, small)) {
    return false;
  }
  blitSmall(ctx, scratch, small, region);
  return true;
}

function blurBackdrop(frame: Frame, geometry: PlateGeometry, blur: number): boolean {
  const { ctx } = frame;
  if (!canBlur(ctx, blur)) {
    return false;
  }
  const region = backdropRegion(frame, geometry, blur);
  if (region.sw <= 0 || region.sh <= 0) {
    return false;
  }
  return applyBackdropBlur(ctx, region, blur);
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
