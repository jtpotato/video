/** @layout Downscaled gaussian blur of canvas regions shared by plates and effects */

import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';

export interface CanvasRegion {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export type BlurMode = 'pixels' | 'filter';

interface BlurScratch {
  surface: OffscreenSurface;
  filterTarget: OffscreenSurface | undefined;
  image: ImageData | undefined;
  data: Float32Array | undefined;
  temp: Float32Array | undefined;
}

const BLUR_DOWNSCALE = 8;
const MEDIUM_BLUR_DOWNSCALE = 4;
const SMALL_BLUR_DOWNSCALE = 2;
const MAX_BLUR_SCRATCHES = 16;
const KERNEL_CACHE_LIMIT = 64;

const blurScratches = new Map<string, BlurScratch>();
const kernels = new Map<number, Float32Array>();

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
  const scratch: BlurScratch = {
    surface,
    filterTarget: undefined,
    image: undefined,
    data: undefined,
    temp: undefined,
  };
  blurScratches.set(key, scratch);
  if (blurScratches.size > MAX_BLUR_SCRATCHES) {
    const oldest = blurScratches.keys().next().value;
    if (oldest !== undefined) {
      blurScratches.delete(oldest);
    }
  }
  return scratch;
}

function buffersFor(scratch: BlurScratch, size: number): void {
  if (!scratch.data || scratch.data.length < size) {
    scratch.data = new Float32Array(size);
    scratch.temp = new Float32Array(size);
  }
}

function gaussianKernel(sigma: number): Float32Array {
  const hit = kernels.get(sigma);
  if (hit) {
    return hit;
  }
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
  if (kernels.size >= KERNEL_CACHE_LIMIT) {
    const oldest = kernels.keys().next().value;
    if (oldest !== undefined) {
      kernels.delete(oldest);
    }
  }
  kernels.set(sigma, kernel);
  return kernel;
}

interface SmallSize {
  width: number;
  height: number;
}

function blurHorizontal(
  src: Float32Array,
  dst: Float32Array,
  size: SmallSize,
  kernel: Float32Array,
): void {
  const { width, height } = size;
  const radius = (kernel.length - 1) / 2;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        let j = x + k;
        if (j < 0) {
          j = 0;
        } else if (j >= width) {
          j = width - 1;
        }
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
  size: SmallSize,
  kernel: Float32Array,
): void {
  const { width, height } = size;
  const radius = (kernel.length - 1) / 2;
  const stride = width * 4;
  for (let x = 0; x < width; x++) {
    const column = x * 4;
    for (let y = 0; y < height; y++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = -radius; k <= radius; k++) {
        let j = y + k;
        if (j < 0) {
          j = 0;
        } else if (j >= height) {
          j = height - 1;
        }
        const idx = j * stride + column;
        const w = kernel[k + radius]!;
        r += src[idx]! * w;
        g += src[idx + 1]! * w;
        b += src[idx + 2]! * w;
        a += src[idx + 3]! * w;
      }
      const out = y * stride + column;
      dst[out] = r;
      dst[out + 1] = g;
      dst[out + 2] = b;
      dst[out + 3] = a;
    }
  }
}

function downscaleSource(
  scratch: BlurScratch,
  ctx: CanvasRenderingContext2D,
  region: CanvasRegion,
  size: SmallSize,
): ImageData | undefined {
  const sctx = scratch.surface.ctx;
  sctx.clearRect(0, 0, size.width, size.height);
  sctx.drawImage(
    ctx.canvas,
    region.sx,
    region.sy,
    region.sw,
    region.sh,
    0,
    0,
    size.width,
    size.height,
  );
  return sctx.getImageData(0, 0, size.width, size.height);
}

function toFloat(source: ImageData, data: Float32Array): void {
  const pixels = source.data;
  for (let i = 0; i < pixels.length; i++) {
    data[i] = pixels[i]!;
  }
}

function putSmall(
  scratch: BlurScratch,
  width: number,
  height: number,
  small: Float32Array,
): boolean {
  const { ctx } = scratch.surface;
  if (typeof ctx.createImageData !== 'function') {
    return false;
  }
  if (!scratch.image || scratch.image.width !== width || scratch.image.height !== height) {
    scratch.image = ctx.createImageData(width, height);
  }
  const data = scratch.image.data;
  for (let i = 0; i < data.length; i++) {
    data[i] = small[i]!;
  }
  ctx.putImageData(scratch.image, 0, 0);
  return true;
}

function blitSmall(
  ctx: CanvasRenderingContext2D,
  surface: OffscreenSurface,
  size: SmallSize,
  region: CanvasRegion,
): void {
  ctx.drawImage(
    surface.canvas,
    0,
    0,
    size.width,
    size.height,
    region.sx,
    region.sy,
    region.sw,
    region.sh,
  );
}

function hasCanvasSource(ctx: CanvasRenderingContext2D): boolean {
  const source = ctx.canvas as unknown;
  return typeof source === 'object' && source !== null;
}

export function canBlurCanvas(ctx: CanvasRenderingContext2D, blur: number): boolean {
  return blur > 0 && hasCanvasSource(ctx) && typeof ctx.getImageData === 'function';
}

function blurScale(blur: number): number {
  if (blur >= 12) {
    return BLUR_DOWNSCALE;
  }
  return blur >= 8 ? MEDIUM_BLUR_DOWNSCALE : SMALL_BLUR_DOWNSCALE;
}

function validRegion(region: CanvasRegion): boolean {
  return region.sw > 0 && region.sh > 0;
}

function smallSize(region: CanvasRegion, factor: number): SmallSize {
  return {
    width: Math.max(1, Math.ceil(region.sw / factor)),
    height: Math.max(1, Math.ceil(region.sh / factor)),
  };
}

function filterTargetFor(
  scratch: BlurScratch,
  width: number,
  height: number,
): OffscreenSurface | undefined {
  if (scratch.filterTarget) {
    return scratch.filterTarget;
  }
  const target = createOffscreenSurface(width, height);
  if (!target) {
    return undefined;
  }
  scratch.filterTarget = target;
  return target;
}

function downscaleInto(
  surface: OffscreenSurface,
  ctx: CanvasRenderingContext2D,
  region: CanvasRegion,
  size: SmallSize,
): void {
  const sctx = surface.ctx;
  sctx.clearRect(0, 0, size.width, size.height);
  sctx.drawImage(
    ctx.canvas,
    region.sx,
    region.sy,
    region.sw,
    region.sh,
    0,
    0,
    size.width,
    size.height,
  );
}

function filterBlurInto(
  target: OffscreenSurface,
  source: OffscreenSurface,
  sigma: number,
  size: SmallSize,
): boolean {
  const tctx = target.ctx;
  tctx.save();
  tctx.clearRect(0, 0, size.width, size.height);
  tctx.filter = `blur(${sigma}px)`;
  if (tctx.filter === 'none' || tctx.filter === '') {
    tctx.restore();
    return false;
  }
  tctx.drawImage(source.canvas, 0, 0);
  tctx.restore();
  return true;
}

function blurRegionFilter(
  ctx: CanvasRenderingContext2D,
  region: CanvasRegion,
  blur: number,
): boolean {
  if (!(blur > 0) || !hasCanvasSource(ctx) || !validRegion(region)) {
    return false;
  }
  const factor = blurScale(blur);
  const size = smallSize(region, factor);
  const scratch = scratchFor(size.width, size.height);
  if (!scratch) {
    return false;
  }
  const target = filterTargetFor(scratch, size.width, size.height);
  if (!target) {
    return false;
  }
  downscaleInto(scratch.surface, ctx, region, size);
  if (!filterBlurInto(target, scratch.surface, blur / factor, size)) {
    return false;
  }
  blitSmall(ctx, target, size, region);
  return true;
}

function blurRegionPixels(
  ctx: CanvasRenderingContext2D,
  region: CanvasRegion,
  blur: number,
): boolean {
  if (!canBlurCanvas(ctx, blur) || !validRegion(region)) {
    return false;
  }
  const factor = blurScale(blur);
  const size = smallSize(region, factor);
  const scratch = scratchFor(size.width, size.height);
  if (!scratch) {
    return false;
  }
  const source = downscaleSource(scratch, ctx, region, size);
  if (!source?.data) {
    return false;
  }
  buffersFor(scratch, size.width * size.height * 4);
  const data = scratch.data!;
  const temp = scratch.temp!;
  toFloat(source, data);
  const kernel = gaussianKernel(blur / factor);
  blurHorizontal(data, temp, size, kernel);
  blurVertical(temp, data, size, kernel);
  if (!putSmall(scratch, size.width, size.height, data)) {
    return false;
  }
  blitSmall(ctx, scratch.surface, size, region);
  return true;
}

export function blurCanvasRegion(
  ctx: CanvasRenderingContext2D,
  region: CanvasRegion,
  blur: number,
  mode: BlurMode = 'pixels',
): boolean {
  if (mode === 'filter' && blurRegionFilter(ctx, region, blur)) {
    return true;
  }
  return blurRegionPixels(ctx, region, blur);
}
