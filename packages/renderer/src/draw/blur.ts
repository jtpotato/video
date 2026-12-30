/** @layout Downscaled gaussian blur of canvas regions shared by plates and effects */

import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';

export interface CanvasRegion {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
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
  region: CanvasRegion,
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

function blitSmall(
  ctx: CanvasRenderingContext2D,
  scratch: BlurScratch,
  small: SmallImage,
  region: CanvasRegion,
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

function hasCanvasSource(ctx: CanvasRenderingContext2D): boolean {
  const source = ctx.canvas as unknown;
  return typeof source === 'object' && source !== null;
}

export function canBlurCanvas(ctx: CanvasRenderingContext2D, blur: number): boolean {
  return blur > 0 && hasCanvasSource(ctx) && typeof ctx.getImageData === 'function';
}

function blurScale(blur: number): number {
  return blur >= 8 ? BLUR_DOWNSCALE : SMALL_BLUR_DOWNSCALE;
}

function validRegion(region: CanvasRegion): boolean {
  return region.sw > 0 && region.sh > 0;
}

export function blurCanvasRegion(
  ctx: CanvasRenderingContext2D,
  region: CanvasRegion,
  blur: number,
): boolean {
  if (!canBlurCanvas(ctx, blur) || !validRegion(region)) {
    return false;
  }
  const factor = blurScale(blur);
  const width = Math.max(1, Math.ceil(region.sw / factor));
  const height = Math.max(1, Math.ceil(region.sh / factor));
  const source = downscaledSource(ctx, region, width, height);
  if (!source?.data) {
    return false;
  }
  const small = toFloatImage(source);
  blurSmall(small, blur / factor);
  const scratch = scratchFor(width, height);
  if (!scratch) {
    return false;
  }
  if (!putSmall(scratch, small)) {
    return false;
  }
  blitSmall(ctx, scratch, small, region);
  return true;
}
