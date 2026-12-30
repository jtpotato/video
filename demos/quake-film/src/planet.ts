/** @layout Real Earth imagery graded to ink and amber, shaded onto an orthographic globe */

import {
  createOffscreenSurface,
  type Frame,
  loadProjectImage,
  type LonLat,
  type OffscreenSurface,
} from '@video/renderer';

const DEG = Math.PI / 180;
const TEX_W = 2048;
const TEX_H = 1024;
const SUN = [2.15, 1.66, 1.3] as const;
const AMBIENT = [0.06, 0.075, 0.1] as const;

export interface EarthTextures {
  width: number;
  height: number;
  albedo: Uint8Array;
  night: Uint8Array;
}

export interface PlanetShade {
  cx: number;
  cy: number;
  radius: number;
  center: LonLat;
  roll?: number;
  sun: LonLat;
}

interface Scratch {
  size: number;
  surface: OffscreenSurface;
  pixels: ImageData;
}

let scratch: Scratch | undefined;

function bufferFor(size: number): Scratch {
  if (scratch && scratch.size === size) {
    return scratch;
  }
  const surface = createOffscreenSurface(size, size);
  if (!surface) {
    throw new Error('Earth imagery needs an offscreen canvas');
  }
  scratch = { size, surface, pixels: surface.ctx.createImageData(size, size) };
  return scratch;
}

async function readPixels(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<Uint8ClampedArray | undefined> {
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  surface.ctx.drawImage(source, 0, 0, width, height);
  return surface.ctx.getImageData(0, 0, width, height).data;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function softStep(edge0: number, edge1: number, value: number): number {
  const k = clamp01((value - edge0) / (edge1 - edge0));
  return k * k * (3 - 2 * k);
}

function gradeDay(pixels: Uint8ClampedArray, albedo: Uint8Array): void {
  const n = TEX_W * TEX_H;
  for (let i = 0; i < n; i++) {
    const src = i * 4;
    const r = pixels[src]! / 255;
    const g = pixels[src + 1]! / 255;
    const b = pixels[src + 2]! / 255;
    const sea = softStep(0.05, 0.15, b - r);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const desat = 0.34;
    const landR = (luma + desat * (r - luma)) * 1.16;
    const landG = (luma + desat * (g - luma)) * 1.08;
    const landB = (luma + desat * (b - luma)) * 0.94;
    const tone = 0.2 + (b - 0.2) * 0.45;
    const seaR = 0.022 + 0.26 * tone;
    const seaG = 0.032 + 0.33 * tone;
    const seaB = 0.05 + 0.5 * tone;
    const out = i * 3;
    albedo[out] = Math.min(255, Math.round((landR * (1 - sea) + seaR * sea) * 255));
    albedo[out + 1] = Math.min(255, Math.round((landG * (1 - sea) + seaG * sea) * 255));
    albedo[out + 2] = Math.min(255, Math.round((landB * (1 - sea) + seaB * sea) * 255));
  }
}

function gradeNight(pixels: Uint8ClampedArray, night: Uint8Array): void {
  const n = TEX_W * TEX_H;
  for (let i = 0; i < n; i++) {
    const src = i * 4;
    night[i] = Math.round(Math.max(pixels[src]!, pixels[src + 1]!, pixels[src + 2]!));
  }
}

export async function loadEarth(metaUrl: string | URL): Promise<EarthTextures | undefined> {
  const [day, nightImage] = await Promise.all([
    loadProjectImage('earth/day.jpg', metaUrl, { label: 'Earth day imagery' }),
    loadProjectImage('earth/night.jpg', metaUrl, { label: 'Earth night imagery' }),
  ]);
  const dayPixels = day ? await readPixels(day, TEX_W, TEX_H) : undefined;
  if (!dayPixels) {
    console.warn('Earth imagery unavailable; drawing the plain sphere instead');
    return undefined;
  }
  const albedo = new Uint8Array(TEX_W * TEX_H * 3);
  const night = new Uint8Array(TEX_W * TEX_H);
  gradeDay(dayPixels, albedo);
  const nightPixels = nightImage ? await readPixels(nightImage, TEX_W, TEX_H) : undefined;
  if (nightPixels) {
    gradeNight(nightPixels, night);
  }
  return { width: TEX_W, height: TEX_H, albedo, night };
}

function drawHalo(frame: Frame, shade: PlanetShade): void {
  const { ctx } = frame;
  const { cx, cy, radius } = shade;
  const outer = radius * 1.12;
  const gradient = ctx.createRadialGradient(cx, cy, radius * 0.972, cx, cy, outer);
  gradient.addColorStop(0, 'rgba(255, 168, 96, 0.26)');
  gradient.addColorStop(0.16, 'rgba(255, 150, 86, 0.1)');
  gradient.addColorStop(0.5, 'rgba(190, 120, 90, 0.03)');
  gradient.addColorStop(1, 'rgba(120, 90, 90, 0)');
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, outer, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function toByte(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255);
}

interface Lens {
  cx: number;
  cy: number;
  radius: number;
  size: number;
  x0: number;
  y0: number;
  cosLat0: number;
  sinLat0: number;
  cr: number;
  sr: number;
  lx: number;
  ly: number;
  lz: number;
  u0: number;
  uSpan: number;
}

const ROW = TEX_W * 3;
const ACC = new Float64Array(8);

function lensFor(shade: PlanetShade): Lens {
  const roll = (shade.roll ?? 0) * DEG;
  const lat0 = shade.center[1] * DEG;
  const cosLat0 = Math.cos(lat0);
  const sinLat0 = Math.sin(lat0);
  const sunLat = shade.sun[1] * DEG;
  const dLon = (shade.sun[0] - shade.center[0]) * DEG;
  const sLat = Math.sin(sunLat);
  const cLat = Math.cos(sunLat);
  const e0x = cLat * Math.sin(dLon);
  const e0y = cosLat0 * sLat - sinLat0 * cLat * Math.cos(dLon);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const size = Math.ceil(shade.radius * 2) + 4;
  return {
    cx: shade.cx,
    cy: shade.cy,
    radius: shade.radius,
    size,
    x0: Math.round(shade.cx - size / 2),
    y0: Math.round(shade.cy - size / 2),
    cosLat0,
    sinLat0,
    cr,
    sr,
    lx: e0x * cr - e0y * sr,
    ly: e0x * sr + e0y * cr,
    lz: sinLat0 * sLat + cosLat0 * cLat * Math.cos(dLon),
    u0: ((shade.center[0] + 180) / 360) * TEX_W,
    uSpan: TEX_W / (Math.PI * 2),
  };
}

function sample(earth: EarthTextures, u: number, v: number): void {
  const ix0 = Math.floor(u);
  const ix1 = ix0 + 1 === TEX_W ? 0 : ix0 + 1;
  const iy0 = Math.min(TEX_H - 1, Math.floor(v));
  const fx = u - ix0;
  const fy = v - Math.floor(v);
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const a00 = iy0 * ROW + ix0 * 3;
  const a10 = iy0 * ROW + ix1 * 3;
  const n00 = iy0 * TEX_W + ix0;
  const n10 = iy0 * TEX_W + ix1;
  const { albedo, night } = earth;
  for (let c = 0; c < 3; c++) {
    ACC[c] =
      (albedo[a00 + c]! * w00 +
        albedo[a10 + c]! * w10 +
        albedo[a00 + ROW + c]! * w01 +
        albedo[a10 + ROW + c]! * w11) /
      255;
  }
  ACC[3] =
    (night[n00]! * w00 +
      night[n10]! * w10 +
      night[n00 + TEX_W]! * w01 +
      night[n10 + TEX_W]! * w11) /
    255;
}

function lightPixel(ndl: number, nz: number): void {
  const ar = ACC[0]!;
  const ag = ACC[1]!;
  const ab = ACC[2]!;
  const glow = clamp01((ACC[3]! - 0.02) * 2.2);
  const lights = glow * glow * (1 - softStep(-0.1, 0.16, ndl)) * 1.05;
  const day = softStep(-0.1, 0.16, ndl);
  const light = day * (0.1 + 0.9 * Math.pow(ndl > 0 ? ndl : 0, 0.8));
  const luma = 0.2126 * ar + 0.7152 * ag + 0.0722 * ab;
  const ember = Math.exp(-(((ndl - 0.03) / 0.085) ** 2)) * 0.3 * (0.35 + 0.65 * luma);
  const rim = 1 - nz;
  const air = rim * rim * rim * 1.1;
  ACC[5] = ar * (AMBIENT[0] + SUN[0] * light) + ember + air * (0.16 + 0.84 * day) + lights;
  ACC[6] =
    ag * (AMBIENT[1] + SUN[1] * light) + ember * 0.36 + air * (0.2 + 0.34 * day) + lights * 0.68;
  ACC[7] =
    ab * (AMBIENT[2] + SUN[2] * light) + ember * 0.1 + air * (0.32 - 0.06 * day) + lights * 0.32;
}

function renderRow(data: Uint8ClampedArray, lens: Lens, earth: EarthTextures, iy: number): void {
  const { cx, cy, radius, size, x0, y0, cr, sr } = lens;
  const dy = -((y0 + iy + 0.5 - cy) / radius);
  for (let ix = 0; ix < size; ix++) {
    const p = (iy * size + ix) * 4;
    const dx = (x0 + ix + 0.5 - cx) / radius;
    const r2 = dx * dx + dy * dy;
    if (r2 >= 1) {
      data[p + 3] = 0;
      continue;
    }
    const nz = Math.sqrt(1 - r2);
    const vx = dx * cr + dy * sr;
    const vy = dy * cr - dx * sr;
    const phi = Math.asin(vy * lens.cosLat0 + nz * lens.sinLat0);
    const delta = Math.atan2(vx, nz * lens.cosLat0 - vy * lens.sinLat0);
    const u = lens.u0 + delta * lens.uSpan;
    sample(earth, u - Math.floor(u / TEX_W) * TEX_W, (0.5 - phi / Math.PI) * TEX_H);
    lightPixel(dx * lens.lx + dy * lens.ly + nz * lens.lz, nz);
    data[p] = toByte(ACC[5]!);
    data[p + 1] = toByte(ACC[6]!);
    data[p + 2] = toByte(ACC[7]!);
    data[p + 3] = Math.round(clamp01(((1 - r2) * radius) / 2 + 0.5) * 255);
  }
}

function emptyEarth(): EarthTextures {
  return {
    width: TEX_W,
    height: TEX_H,
    albedo: new Uint8Array(TEX_W * TEX_H * 3).fill(92),
    night: new Uint8Array(TEX_W * TEX_H),
  };
}

export function drawPlanet(
  frame: Frame,
  earth: EarthTextures | undefined,
  shade: PlanetShade,
): void {
  const lens = lensFor(shade);
  const { surface, pixels } = bufferFor(lens.size);
  const source = earth ?? emptyEarth();
  for (let iy = 0; iy < lens.size; iy++) {
    renderRow(pixels.data, lens, source, iy);
  }
  surface.ctx.putImageData(pixels, 0, 0);
  drawHalo(frame, shade);
  frame.image(surface.canvas, [lens.x0, lens.y0]);
}
