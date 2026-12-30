/** @layout World-space raster imagery: Mercator warp, colour grading, and blend */

import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import type { LoadedRaster } from '../core/raster.ts';
import { lonLatToWorld } from '../map/projection.ts';

export interface RasterStyle {
  alpha?: number;
  blend?: GlobalCompositeOperation;
  tint?: string;
  tintStrength?: number;
  brightness?: number;
  contrast?: number;
  saturate?: number;
}

export type RasterDrawOptions = RasterStyle;

export type Rgb = [number, number, number];

const MAX_MERCATOR_LAT = 85.05112878;
const warped = new WeakMap<LoadedRaster, OffscreenSurface>();
const graded = new WeakMap<LoadedRaster, Map<string, OffscreenSurface>>();

export function parseRgb(color: string): Rgb | undefined {
  const text = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const raw = hex[1]!;
    const full = raw.length === 3 ? [...raw].map((char) => char + char).join('') : raw;
    return [
      Number.parseInt(full.slice(0, 2), 16),
      Number.parseInt(full.slice(2, 4), 16),
      Number.parseInt(full.slice(4, 6), 16),
    ];
  }
  const rgb = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i.exec(text);
  if (rgb) {
    return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  }
  return undefined;
}

function mercatorY(lat: number): number {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function inverseMercatorLat(y: number): number {
  const n = Math.PI * (1 - 2 * y);
  return (Math.atan(Math.sinh(n)) * 180) / Math.PI;
}

interface Warp {
  src: Uint8ClampedArray;
  dst: Uint8ClampedArray;
  width: number;
  height: number;
  north: number;
  south: number;
  top: number;
  span: number;
}

function warpRow(warp: Warp, row: number): void {
  const { src, dst, width, height, north, south, top, span } = warp;
  const mercY = top + ((row + 0.5) / height) * span;
  const lat = inverseMercatorLat(mercY);
  const yf = Math.max(0, Math.min(height - 1, ((north - lat) / (north - south)) * height - 0.5));
  const y0 = Math.floor(yf);
  const y1 = Math.min(height - 1, y0 + 1);
  const fy = yf - y0;
  const row0 = y0 * width * 4;
  const row1 = y1 * width * 4;
  const out = row * width * 4;
  for (let x = 0; x < width; x++) {
    const i0 = row0 + x * 4;
    const i1 = row1 + x * 4;
    const o = out + x * 4;
    dst[o] = src[i0]! * (1 - fy) + src[i1]! * fy;
    dst[o + 1] = src[i0 + 1]! * (1 - fy) + src[i1 + 1]! * fy;
    dst[o + 2] = src[i0 + 2]! * (1 - fy) + src[i1 + 2]! * fy;
    dst[o + 3] = 255;
  }
}

function warpToMercator(raster: LoadedRaster): OffscreenSurface | undefined {
  const cached = warped.get(raster);
  if (cached) {
    return cached;
  }
  const surface = createOffscreenSurface(raster.width, raster.height);
  if (!surface) {
    return undefined;
  }
  const src = raster.pixels();
  const image = surface.ctx.createImageData(raster.width, raster.height);
  const [, south, , north] = raster.bounds;
  const top = mercatorY(north);
  const warp: Warp = {
    src: src.data,
    dst: image.data,
    width: raster.width,
    height: raster.height,
    north,
    south,
    top,
    span: mercatorY(south) - top || 1,
  };
  for (let row = 0; row < raster.height; row++) {
    warpRow(warp, row);
  }
  surface.ctx.putImageData(image, 0, 0);
  warped.set(raster, surface);
  return surface;
}

interface Grade {
  tint?: Rgb;
  tintStrength: number;
  brightness: number;
  contrast: number;
  saturate: number;
  key: string;
}

function gradeOf(style: RasterStyle): Grade {
  const tint = style.tint === undefined ? undefined : parseRgb(style.tint);
  const tintStrength = tint === undefined ? 0 : (style.tintStrength ?? 1);
  const brightness = style.brightness ?? 1;
  const contrast = style.contrast ?? 1;
  const saturate = style.saturate ?? 1;
  return {
    tint,
    tintStrength,
    brightness,
    contrast,
    saturate,
    key: `${style.tint ?? ''}|${tintStrength}|${brightness}|${contrast}|${saturate}`,
  };
}

function clampChannel(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

function gradePixel(data: Uint8ClampedArray, index: number, grade: Grade): void {
  let r = data[index]!;
  let g = data[index + 1]!;
  let b = data[index + 2]!;
  if (grade.saturate !== 1) {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = lum + (r - lum) * grade.saturate;
    g = lum + (g - lum) * grade.saturate;
    b = lum + (b - lum) * grade.saturate;
  }
  if (grade.brightness !== 1) {
    r *= grade.brightness;
    g *= grade.brightness;
    b *= grade.brightness;
  }
  if (grade.contrast !== 1) {
    r = (r - 128) * grade.contrast + 128;
    g = (g - 128) * grade.contrast + 128;
    b = (b - 128) * grade.contrast + 128;
  }
  if (grade.tint !== undefined && grade.tintStrength > 0) {
    const k = grade.tintStrength;
    r = r + (r * (grade.tint[0] / 255) - r) * k;
    g = g + (g * (grade.tint[1] / 255) - g) * k;
    b = b + (b * (grade.tint[2] / 255) - b) * k;
  }
  data[index] = clampChannel(r);
  data[index + 1] = clampChannel(g);
  data[index + 2] = clampChannel(b);
}

function needsGrade(grade: Grade): boolean {
  return (
    grade.tint !== undefined ||
    grade.brightness !== 1 ||
    grade.contrast !== 1 ||
    grade.saturate !== 1
  );
}

function gradeSurface(
  raster: LoadedRaster,
  base: OffscreenSurface,
  grade: Grade,
): OffscreenSurface {
  if (!needsGrade(grade)) {
    return base;
  }
  const cache = graded.get(raster) ?? new Map<string, OffscreenSurface>();
  graded.set(raster, cache);
  const hit = cache.get(grade.key);
  if (hit) {
    return hit;
  }
  const surface = createOffscreenSurface(raster.width, raster.height);
  if (!surface) {
    return base;
  }
  surface.ctx.drawImage(base.canvas, 0, 0);
  const image = surface.ctx.getImageData(0, 0, raster.width, raster.height);
  const data = image.data;
  for (let index = 0; index < data.length; index += 4) {
    gradePixel(data, index, grade);
  }
  surface.ctx.putImageData(image, 0, 0);
  cache.set(grade.key, surface);
  return surface;
}

export function drawRaster(
  frame: Frame,
  raster: LoadedRaster,
  options: RasterDrawOptions = {},
): void {
  const [west, south, east, north] = raster.bounds;
  const topLeft = lonLatToWorld([west, north]);
  const bottomRight = lonLatToWorld([east, south]);
  const base = warpToMercator(raster);
  const grade = gradeOf(options);
  const surface = base ? gradeSurface(raster, base, grade) : undefined;
  const { ctx } = frame;
  const alpha = options.alpha ?? 1;
  if (alpha <= 0) {
    return;
  }
  frame.withCamera(frame.camera, () => {
    ctx.save();
    ctx.globalAlpha *= alpha;
    if (options.blend !== undefined) {
      ctx.globalCompositeOperation = options.blend;
    }
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.imageSmoothingEnabled = true;
    const width = bottomRight[0] - topLeft[0];
    const height = bottomRight[1] - topLeft[1];
    ctx.drawImage(surface ? surface.canvas : raster.image, topLeft[0], topLeft[1], width, height);
    ctx.restore();
  });
}
