/** @layout Frosted-glass plate backdrop for labels and callouts */

import type { Frame } from '../core/frame.ts';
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

function createConstructorScratch(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D } | undefined {
  const source = ctx.canvas as unknown;
  if (typeof source !== 'object' || source === null) {
    return undefined;
  }
  const Ctor = (source as { constructor?: new (w: number, h: number) => unknown }).constructor;
  if (typeof Ctor !== 'function') {
    return undefined;
  }
  try {
    const canvas = new Ctor(width, height) as {
      getContext?: (id: string) => CanvasRenderingContext2D | null;
    };
    const scratchCtx = canvas.getContext?.('2d');
    if (scratchCtx) {
      return { canvas: canvas as unknown as CanvasImageSource, ctx: scratchCtx };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function createScratchContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): { canvas: CanvasImageSource; ctx: CanvasRenderingContext2D } | undefined {
  const global = globalThis as { OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas };
  if (typeof global.OffscreenCanvas === 'function') {
    const canvas = new global.OffscreenCanvas(width, height);
    const scratchCtx = canvas.getContext('2d');
    if (scratchCtx) {
      return { canvas, ctx: scratchCtx as unknown as CanvasRenderingContext2D };
    }
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const scratchCtx = canvas.getContext('2d');
    if (scratchCtx) {
      return { canvas, ctx: scratchCtx };
    }
  }
  return createConstructorScratch(ctx, width, height);
}

function getScratch(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): ScratchCanvas | undefined {
  if (scratch && scratch.width === width && scratch.height === height) {
    return scratch;
  }
  const created = createScratchContext(ctx, width, height);
  if (!created) {
    return undefined;
  }
  scratch = { ...created, width, height };
  return scratch;
}

function detectFilterSupport(ctx: CanvasRenderingContext2D): boolean {
  if (filterSupport !== undefined) {
    return filterSupport;
  }
  const probe = createScratchContext(ctx, 16, 16);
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

function blurBackdrop(frame: Frame, geometry: PlateGeometry, blur: number): boolean {
  const { ctx } = frame;
  if (blur <= 0) {
    return false;
  }
  const { sx, sy, sw, sh } = backdropRegion(frame, geometry, blur);
  if (sw <= 0 || sh <= 0) {
    return false;
  }
  const scale = blur >= 8 ? BLUR_SCALE : SMALL_BLUR_SCALE;
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));
  const target = getScratch(ctx, dw, dh);
  if (!target) {
    return blurBackdropDirect(frame, geometry, blur);
  }
  const { ctx: sctx } = target;
  if (detectFilterSupport(ctx)) {
    (sctx as FilterContext).filter = `blur(${blur * scale}px)`;
    sctx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, dw, dh);
    (sctx as FilterContext).filter = 'none';
  } else {
    sctx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, dw, dh);
    blurScratch(sctx, dw, dh, blur * scale);
  }
  ctx.drawImage(target.canvas, 0, 0, dw, dh, sx, sy, sw, sh);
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

function drawPlateShadow(frame: Frame, geometry: PlateGeometry, options: PlateOptions): void {
  const shadowBlur = options.shadowBlur ?? 18;
  if (shadowBlur <= 0) {
    return;
  }
  const { ctx } = frame;
  const { x, y, width, height, radius } = geometry;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowColor = options.shadowColor ?? 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = shadowBlur;
  ctx.shadowOffsetY = options.shadowOffsetY ?? 6;
  ctx.fillStyle = options.tint ?? frame.theme.plate;
  roundedRectPath(ctx, { x, y, width, height }, radius);
  ctx.fill();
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
