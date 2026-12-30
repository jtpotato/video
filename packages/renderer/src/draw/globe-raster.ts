/** @layout Photoreal orthographic globe: day/night rasters shaded by the live sun */

import { clamp01 } from '../core/animation.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import type { LoadedRaster } from '../core/raster.ts';
import { type GlobeView, type GlobeViewOptions, resolveGlobeView, viewVector } from './globe.ts';
import { parseRgb, type Rgb } from './raster.ts';
import { subsolarPoint, terminatorDate } from './terminator.ts';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

export interface GlobeSun {
  at: string;
  speed?: number;
  softness?: number;
  dayGain?: number;
  ambient?: number;
}

export interface GlobeRasterDrawOptions extends GlobeViewOptions {
  night?: LoadedRaster;
  sun?: GlobeSun;
  nightTint?: string;
  nightGain?: number;
  atmosphere?: string | false;
  atmosphereStrength?: number;
  limb?: number;
  alpha?: number;
  blend?: GlobalCompositeOperation;
}

interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface NightSource {
  lum: Uint8Array;
  width: number;
  height: number;
}

interface Geometry {
  x0: number;
  y0: number;
  width: number;
  height: number;
  dU: Float32Array;
  v: Float32Array;
  nx: Float32Array;
  ny: Float32Array;
  nz: Float32Array;
  alpha: Float32Array;
  light: Float32Array;
  daylight: Float32Array;
  surface: OffscreenSurface;
  image: ImageData;
  buffer: Uint8Array;
  basis: TiltBasis;
}

interface SunDir {
  x: number;
  y: number;
  z: number;
  soft: number;
}

interface Shade {
  geom: Geometry;
  day: Pixels;
  night?: NightSource;
  sun?: SunDir;
  nightTint: Rgb;
  nightGain: number;
  dayGain: number;
  ambient: number;
  atmosphere?: Rgb;
  atmosphereStrength: number;
  limb: number;
  lonU: number;
  dst: Uint8Array;
}

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface TiltBasis {
  radius: number;
  cx: number;
  cy: number;
  cosTilt: number;
  sinTilt: number;
  cosLat0: number;
  sinLat0: number;
}

const geometryCache = new Map<string, Geometry>();
const MAX_GEOMETRY = 4;

function cachedGeometry(key: string, build: () => Geometry | undefined): Geometry | undefined {
  const hit = geometryCache.get(key);
  if (hit) {
    geometryCache.delete(key);
    geometryCache.set(key, hit);
    return hit;
  }
  const built = build();
  if (!built) {
    return undefined;
  }
  geometryCache.set(key, built);
  if (geometryCache.size > MAX_GEOMETRY) {
    const oldest = geometryCache.keys().next().value;
    if (oldest !== undefined) {
      geometryCache.delete(oldest);
    }
  }
  return built;
}

function scratchBounds(frame: Frame, view: GlobeView): Bounds {
  const [cx, cy] = view.position;
  const reach = view.radius + 1;
  return {
    x0: Math.max(0, Math.floor(cx - reach)),
    y0: Math.max(0, Math.floor(cy - reach)),
    x1: Math.min(frame.width, Math.ceil(cx + reach)),
    y1: Math.min(frame.height, Math.ceil(cy + reach)),
  };
}

function geometryKey(view: GlobeView, box: Bounds): string {
  const [cx, cy] = view.position;
  return [
    box.x0,
    box.y0,
    box.x1 - box.x0,
    box.y1 - box.y0,
    view.radius.toFixed(2),
    view.cosTilt.toFixed(6),
    view.sinTilt.toFixed(6),
    view.center[1].toFixed(6),
    cx.toFixed(2),
    cy.toFixed(2),
  ].join('|');
}

function tiltBasis(view: GlobeView): TiltBasis {
  const lat0 = view.center[1] * DEG;
  return {
    radius: view.radius,
    cx: view.position[0],
    cy: view.position[1],
    cosTilt: view.cosTilt,
    sinTilt: view.sinTilt,
    cosLat0: Math.cos(lat0),
    sinLat0: Math.sin(lat0),
  };
}

function fillGeometryPixel(geometry: Geometry, index: number, col: number, row: number): void {
  const { basis } = geometry;
  const px = geometry.x0 + col;
  const py = geometry.y0 + row;
  const dx = (px + 0.5 - basis.cx) / basis.radius;
  const dy = (basis.cy - (py + 0.5)) / basis.radius;
  const r2 = dx * dx + dy * dy;
  if (r2 >= 1) {
    return;
  }
  const z = Math.sqrt(1 - r2);
  const x = dx * basis.cosTilt + dy * basis.sinTilt;
  const y = -dx * basis.sinTilt + dy * basis.cosTilt;
  const ey = basis.cosLat0 * y + basis.sinLat0 * z;
  const ez = -basis.sinLat0 * y + basis.cosLat0 * z;
  const lat = Math.asin(Math.max(-1, Math.min(1, ey)));
  geometry.dU[index] = Math.atan2(x, ez) / TAU;
  geometry.v[index] = 0.5 - lat / Math.PI;
  geometry.nx[index] = x;
  geometry.ny[index] = y;
  geometry.nz[index] = z;
  geometry.alpha[index] = Math.min(1, (1 - Math.sqrt(r2)) * basis.radius);
}

function fillGeometry(surface: OffscreenSurface, box: Bounds, view: GlobeView): Geometry {
  const width = box.x1 - box.x0;
  const height = box.y1 - box.y0;
  const count = width * height;
  const geometry: Geometry = {
    x0: box.x0,
    y0: box.y0,
    width,
    height,
    dU: new Float32Array(count),
    v: new Float32Array(count),
    nx: new Float32Array(count),
    ny: new Float32Array(count),
    nz: new Float32Array(count),
    alpha: new Float32Array(count),
    light: new Float32Array(count),
    daylight: new Float32Array(count),
    surface,
    image: surface.ctx.createImageData(width, height),
    buffer: new Uint8Array(width * height * 4),
    basis: tiltBasis(view),
  };
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      fillGeometryPixel(geometry, row * width + col, col, row);
    }
  }
  return geometry;
}

function resolveGeometry(frame: Frame, view: GlobeView): Geometry | undefined {
  const box = scratchBounds(frame, view);
  if (box.x1 <= box.x0 || box.y1 <= box.y0) {
    return undefined;
  }
  return cachedGeometry(geometryKey(view, box), () => {
    const surface = createOffscreenSurface(box.x1 - box.x0, box.y1 - box.y0);
    return surface ? fillGeometry(surface, box, view) : undefined;
  });
}

function sunDirection(sun: GlobeSun, view: GlobeView, time: number): SunDir {
  const date = terminatorDate(sun.at, time, sun.speed ?? 3600);
  const point = subsolarPoint(date);
  const vector = viewVector(point[0], point[1], view.center);
  return {
    x: vector[0],
    y: vector[1],
    z: vector[2],
    soft: Math.max(0.001, Math.sin((sun.softness ?? 7) * DEG)),
  };
}

function atmosphereOptions(options: GlobeRasterDrawOptions): {
  atmosphere?: Rgb;
  strength: number;
} {
  const strength = options.atmosphere === false ? 0 : (options.atmosphereStrength ?? 0.5);
  if (strength <= 0 || options.atmosphere === false) {
    return { strength: 0 };
  }
  const atmosphere = parseRgb(options.atmosphere ?? '#5b9cff');
  return atmosphere ? { atmosphere, strength } : { strength: 0 };
}

function pixelSource(raster: LoadedRaster | undefined): Pixels | undefined {
  if (!raster) {
    return undefined;
  }
  const image = raster.pixels();
  return { data: image.data, width: image.width, height: image.height };
}

interface ShadeStyle {
  nightTint: Rgb;
  nightGain: number;
  dayGain: number;
  ambient: number;
  atmosphere?: Rgb;
  atmosphereStrength: number;
  limb: number;
}

function nightTintOf(color: string | undefined): Rgb {
  return parseRgb(color ?? '#ffb45e') ?? [255, 180, 94];
}

function sunGains(sun: GlobeSun | undefined): { dayGain: number; ambient: number } {
  return { dayGain: sun?.dayGain ?? 1, ambient: sun?.ambient ?? 0.03 };
}

function shadeStyle(options: GlobeRasterDrawOptions): ShadeStyle {
  const air = atmosphereOptions(options);
  const gains = sunGains(options.sun);
  const style: ShadeStyle = {
    nightTint: nightTintOf(options.nightTint),
    nightGain: options.nightGain ?? 1.7,
    dayGain: gains.dayGain,
    ambient: gains.ambient,
    atmosphereStrength: air.strength,
    limb: options.limb ?? 0.35,
  };
  if (air.atmosphere !== undefined) {
    style.atmosphere = air.atmosphere;
  }
  return style;
}

function buildShade(
  frame: Frame,
  view: GlobeView,
  day: LoadedRaster,
  options: GlobeRasterDrawOptions,
): Shade | undefined {
  const geom = resolveGeometry(frame, view);
  if (!geom) {
    return undefined;
  }
  const shade: Shade = {
    geom,
    day: pixelSource(day)!,
    night: nightSource(options.night),
    ...shadeStyle(options),
    lonU: (view.center[0] + 180) / 360,
    dst: geom.buffer,
  };
  if (options.sun) {
    shade.sun = sunDirection(options.sun, view, frame.time);
  }
  return shade;
}

const GLOW_LUT = new Float32Array(256);
for (let index = 0; index < 256; index++) {
  GLOW_LUT[index] = (index / 255) ** 1.15;
}

const nightLumCache = new WeakMap<ImageData, Uint8Array>();

function nightLuminance(pixels: ImageData): Uint8Array {
  const cached = nightLumCache.get(pixels);
  if (cached) {
    return cached;
  }
  const lum = new Uint8Array(pixels.width * pixels.height);
  const data = pixels.data;
  for (let index = 0; index < lum.length; index++) {
    const o = index * 4;
    lum[index] = Math.max(data[o]!, data[o + 1]!, data[o + 2]!);
  }
  nightLumCache.set(pixels, lum);
  return lum;
}

function nightSource(raster: LoadedRaster | undefined): NightSource | undefined {
  if (!raster) {
    return undefined;
  }
  const pixels = raster.pixels();
  return { lum: nightLuminance(pixels), width: pixels.width, height: pixels.height };
}

function fillLight(shade: Shade): void {
  const { geom } = shade;
  const { nx, ny, nz, light, daylight: daylightArr } = geom;
  const { sun, ambient, dayGain, limb } = shade;
  const soft = sun ? sun.soft : 1;
  const count = geom.width * geom.height;
  for (let i = 0; i < count; i++) {
    const z = nz[i]!;
    let daylight = 1;
    if (sun) {
      const t = clamp01((nx[i]! * sun.x + ny[i]! * sun.y + z * sun.z + soft) / (2 * soft));
      daylight = t * t * (3 - 2 * t);
    }
    daylightArr[i] = daylight;
    light[i] = (ambient + (dayGain - ambient) * daylight) * (1 - limb * (1 - z) * (1 - z));
  }
}

function shadeDayLight(shade: Shade): void {
  const { geom, day, dst } = shade;
  const { data, width, height } = day;
  const { dU, v: vs, alpha, light } = geom;
  const { lonU } = shade;
  for (let i = 0; i < geom.width * geom.height; i++) {
    if (alpha[i]! <= 0) {
      dst[i * 4 + 3] = 0;
      continue;
    }
    const u = dU[i]! + lonU;
    const xf = (u - Math.floor(u)) * width - 0.5;
    const rawX = Math.floor(xf);
    const fx = xf - rawX;
    const yf = Math.min(height - 1, Math.max(0, vs[i]! * height - 0.5));
    const y0 = Math.floor(yf);
    const fy = yf - y0;
    const ax = ((rawX % width) + width) % width;
    const bx = (ax + 1) % width;
    const by = Math.min(height - 1, y0 + 1);
    const i00 = (y0 * width + ax) * 4;
    const dx = (bx - ax) * 4;
    const dy = (by - y0) * width * 4;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    for (let c = 0; c < 3; c++) {
      const tap =
        data[i00 + c]! * w00 +
        data[i00 + dx + c]! * w10 +
        data[i00 + dy + c]! * w01 +
        data[i00 + dy + dx + c]! * w11;
      dst[i * 4 + c] = tap * light[i]!;
    }
    dst[i * 4 + 3] = alpha[i]! * 255;
  }
}

function glowAt(night: NightSource, xf: number, yf: number): number {
  const { lum, width, height } = night;
  const rawX = Math.floor(xf);
  const fx = xf - rawX;
  const rawY = Math.min(height - 1, Math.max(0, yf));
  const y0 = Math.floor(rawY);
  const fy = rawY - y0;
  const ax = ((rawX % width) + width) % width;
  const bx = (ax + 1) % width;
  const by = Math.min(height - 1, y0 + 1);
  const top = lum[y0 * width + ax]! * (1 - fx) + lum[y0 * width + bx]! * fx;
  const bottom = lum[by * width + ax]! * (1 - fx) + lum[by * width + bx]! * fx;
  return GLOW_LUT[Math.round(top * (1 - fy) + bottom * fy)] ?? 0;
}

function shadeNight(shade: Shade): void {
  const night = shade.night;
  if (!night || shade.nightGain <= 0) {
    return;
  }
  const { geom, dst } = shade;
  const { dU, v: vs, alpha, daylight } = geom;
  const { lonU, nightTint: tint, nightGain } = shade;
  const count = geom.width * geom.height;
  for (let i = 0; i < count; i++) {
    const lightSide = daylight[i]!;
    if (alpha[i]! <= 0 || lightSide >= 0.999) {
      continue;
    }
    const o = i * 4;
    let u = dU[i]! + lonU;
    u -= Math.floor(u);
    const glow = glowAt(night, u * night.width - 0.5, vs[i]! * night.height - 0.5);
    const gain = glow * nightGain * (1 - lightSide);
    dst[o] = dst[o]! + tint[0] * gain;
    dst[o + 1] = dst[o + 1]! + tint[1] * gain;
    dst[o + 2] = dst[o + 2]! + tint[2] * gain;
  }
}

function shadeAtmosphere(shade: Shade): void {
  const atmo = shade.atmosphere;
  const strength = shade.atmosphereStrength;
  if (!atmo || strength <= 0) {
    return;
  }
  const { geom, dst } = shade;
  const { nz, alpha, daylight } = geom;
  const count = geom.width * geom.height;
  for (let i = 0; i < count; i++) {
    if (alpha[i]! <= 0) {
      continue;
    }
    const o = i * 4;
    const rim = (1 - nz[i]!) ** 3 * strength * (0.3 + 0.7 * daylight[i]!);
    dst[o] = dst[o]! + atmo[0] * rim;
    dst[o + 1] = dst[o + 1]! + atmo[1] * rim;
    dst[o + 2] = dst[o + 2]! + atmo[2] * rim;
  }
}

function renderShade(shade: Shade): void {
  fillLight(shade);
  shadeDayLight(shade);
  shadeNight(shade);
  shadeAtmosphere(shade);
  const { geom } = shade;
  geom.image.data.set(geom.buffer);
  geom.surface.ctx.putImageData(geom.image, 0, 0);
}

function drawHalo(
  ctx: CanvasRenderingContext2D,
  view: GlobeView,
  color: string,
  strength: number,
): void {
  const [cx, cy] = view.position;
  const rgb = parseRgb(color) ?? [91, 156, 255];
  const gradient = ctx.createRadialGradient(cx, cy, view.radius * 0.98, cx, cy, view.radius * 1.18);
  gradient.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.5 * strength})`);
  gradient.addColorStop(0.35, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.16 * strength})`);
  gradient.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, view.radius * 1.18, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function blitSphere(
  ctx: CanvasRenderingContext2D,
  shade: Shade,
  options: GlobeRasterDrawOptions,
  alpha: number,
): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  if (options.blend !== undefined) {
    ctx.globalCompositeOperation = options.blend;
  }
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.drawImage(shade.geom.surface.canvas, shade.geom.x0, shade.geom.y0);
  ctx.restore();
}

export function drawGlobeRaster(
  frame: Frame,
  day: LoadedRaster,
  options: GlobeRasterDrawOptions = {},
): void {
  const view = resolveGlobeView(frame, options);
  const alpha = options.alpha ?? 1;
  if (alpha <= 0) {
    return;
  }
  const shade = buildShade(frame, view, day, options);
  if (!shade) {
    return;
  }
  renderShade(shade);
  if (shade.atmosphere && shade.atmosphereStrength > 0) {
    const halo = typeof options.atmosphere === 'string' ? options.atmosphere : '#5b9cff';
    drawHalo(frame.ctx, view, halo, shade.atmosphereStrength);
  }
  blitSphere(frame.ctx, shade, options, alpha);
}
