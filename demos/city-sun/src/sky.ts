/** @layout Sky, layered horizon, clouds, sun, haze, skyline and warm avenue light for city-sun */

import {
  clamp01,
  createOffscreenSurface,
  createPath2D,
  type Frame,
  lerp,
  type OffscreenSurface,
} from '@video/renderer';

import { hash01, mixHex, rgba } from './color.ts';
import type { CityModel, FarBox, Road } from './model.ts';

export interface SkyPalette {
  zenith: string;
  mid: string;
  mauve: string;
  rose: string;
  horizon: string;
  glow: string;
  gold: string;
  haze: string;
  ground: string;
  sun: string;
  sunCore: string;
  cloud: string;
  lightSun: string;
  lightSky: string;
  shadow: string;
}

export interface Look {
  sunHeading: number;
  sunElevation: number;
  palette: SkyPalette;
  warmth: number;
  step: number;
}

const GOLDEN: SkyPalette = {
  zenith: '#1b3154',
  mid: '#5478ab',
  mauve: '#8a7a9f',
  rose: '#d58f86',
  horizon: '#f2b678',
  glow: '#ffd9a0',
  gold: '#ffe3b4',
  haze: '#e7ac74',
  ground: '#3f4250',
  sun: '#ffd18c',
  sunCore: '#fff6e2',
  cloud: '#ffd9b2',
  lightSun: '#ffd9ae',
  lightSky: '#a9bbd9',
  shadow: '#1a2233',
};

const SUNSET: SkyPalette = {
  zenith: '#142543',
  mid: '#43598c',
  mauve: '#6c5e8a',
  rose: '#cd7668',
  horizon: '#f18b4e',
  glow: '#ffb067',
  gold: '#ffc680',
  haze: '#da8c59',
  ground: '#383844',
  sun: '#ff9f57',
  sunCore: '#fff0d0',
  cloud: '#f6a676',
  lightSun: '#ffab68',
  lightSky: '#8e9cc4',
  shadow: '#151a29',
};

interface SunKey {
  t: number;
  heading: number;
  elev: number;
}

const SUN_KEYS: SunKey[] = [
  { t: 0, heading: -94, elev: 10.4 },
  { t: 5.6, heading: -85.5, elev: 7.4 },
  { t: 12.6, heading: -63, elev: 3.1 },
  { t: 16.4, heading: -51, elev: 1.75 },
  { t: 17.4, heading: -50, elev: 1.35 },
];

interface CloudSpec {
  az: number;
  el: number;
  wide: number;
  tall: number;
  alpha: number;
  tone: number;
  tilt: number;
}

const CLOUDS: CloudSpec[] = Array.from({ length: 26 }, (_, i) => ({
  az: -122 + i * 4.6 + hash01(i * 2.1) * 4,
  el: 4.5 + hash01(i * 3.7 + 1) * 17,
  wide: 5 + hash01(i * 5.3 + 2) * 15,
  tall: 0.55 + hash01(i * 7.9 + 3) * 1.5,
  alpha: 0.16 + hash01(i * 11.3) * 0.26,
  tone: hash01(i * 13.7 + 5),
  tilt: (hash01(i * 17.1 + 7) - 0.5) * 0.12,
}));

type Rgba = [number, number, number, number];
type Stop = readonly [number, Rgba];

const BAND_WIDTH = 48;
const STRIP_PAD = 24;
const PALETTE_STEPS = 32;
const SPRITE_STEPS = 4;
const FMT_MAX = 40000;
const SKY_TOP_FRACTION = 0.58;
const SKY_MAP_FRACTION = 0.46;
const GLOW_TOP = -260;
const GLOW_SPAN = 400;
const HAZE_TOP = -280;
const HAZE_SPAN = 400;
const LAYER_TOP = -230;
const LAYER_BOTTOM = 90;
let fmtTable: string[] | undefined;

function fmt(v: number): string {
  const a = v < 0 ? -v : v;
  if (a < FMT_MAX) {
    let table = fmtTable;
    if (table === undefined) {
      table = new Array<string>(FMT_MAX + 1);
      for (let i = 0; i <= FMT_MAX; i++) {
        table[i] = i % 10 === 0 ? String(i / 10) : `${(i / 10) | 0}.${i % 10}`;
      }
      fmtTable = table;
    }
    const i = (a * 10 + 0.5) | 0;
    return v < 0 ? `-${table[i]}` : table[i]!;
  }
  return String(Math.round(v * 10) / 10);
}

function smooth(t: number): number {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

function sunAt(time: number): { heading: number; elev: number } {
  const first = SUN_KEYS[0]!;
  if (time <= first.t) {
    return { heading: first.heading, elev: first.elev };
  }
  for (let i = 1; i < SUN_KEYS.length; i++) {
    const prev = SUN_KEYS[i - 1]!;
    const next = SUN_KEYS[i]!;
    if (time <= next.t) {
      const k = smooth((time - prev.t) / (next.t - prev.t));
      return { heading: lerp(prev.heading, next.heading, k), elev: lerp(prev.elev, next.elev, k) };
    }
  }
  const last = SUN_KEYS[SUN_KEYS.length - 1]!;
  return { heading: last.heading, elev: last.elev };
}

function mixPalette(a: SkyPalette, b: SkyPalette, t: number): SkyPalette {
  const keys = Object.keys(a) as (keyof SkyPalette)[];
  const out = {} as SkyPalette;
  for (const key of keys) {
    out[key] = mixHex(a[key], b[key], t);
  }
  return out;
}

function paletteStep(warmth: number): number {
  return Math.round(clamp01(warmth) * (PALETTE_STEPS - 1));
}

function stepPalette(step: number): SkyPalette {
  return mixPalette(GOLDEN, SUNSET, step / (PALETTE_STEPS - 1));
}

export function lookAt(time: number): Look {
  const sun = sunAt(time);
  const warmth = clamp01((10.4 - sun.elev) / 8.65);
  const step = paletteStep(warmth);
  return {
    sunHeading: sun.heading,
    sunElevation: sun.elev,
    palette: stepPalette(step),
    warmth,
    step,
  };
}

export function focalOf(f: Frame): number {
  return f.height / 2 / Math.tan((f.camera3d.fov * Math.PI) / 360);
}

export function horizonAt(f: Frame): number {
  const depression = ((90 - f.camera3d.pitch) * Math.PI) / 180;
  return f.height / 2 - focalOf(f) * Math.tan(depression);
}

interface Roll {
  cos: number;
  sin: number;
  cx: number;
  cy: number;
}

function rollOf(f: Frame, roll: number): Roll {
  return { cos: Math.cos(roll), sin: Math.sin(roll), cx: f.width / 2, cy: f.height / 2 };
}

function rotateX(r: Roll, x: number, y: number): number {
  return r.cx + (x - r.cx) * r.cos - (y - r.cy) * r.sin;
}

function rotateY(r: Roll, x: number, y: number): number {
  return r.cy + (x - r.cx) * r.sin + (y - r.cy) * r.cos;
}

function skyPoint(
  f: Frame,
  horizon: number,
  azimuth: number,
  elevation: number,
): [number, number] | undefined {
  const rel = ((azimuth - f.camera3d.heading) * Math.PI) / 180;
  if (Math.cos(rel) < 0.16) {
    return undefined;
  }
  const focal = focalOf(f);
  return [
    f.width / 2 + focal * Math.tan(rel),
    horizon - focal * Math.tan((elevation * Math.PI) / 180),
  ];
}

function sunPoint(f: Frame, look: Look, horizon: number): [number, number] | undefined {
  return skyPoint(f, horizon, look.sunHeading, look.sunElevation);
}

function parseRgba(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex !== undefined) {
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
      255,
    ];
  }
  const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s]+([\d.]+))?\s*\)/.exec(color);
  if (m !== null) {
    return [
      Number(m[1]),
      Number(m[2]),
      Number(m[3]),
      m[4] === undefined ? 255 : Number(m[4]) * 255,
    ];
  }
  return [0, 0, 0, 255];
}

function sampleStops(stops: readonly Stop[], t: number): Rgba {
  if (t <= stops[0]![0]) {
    return stops[0]![1];
  }
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1]!;
    const b = stops[i]!;
    if (t <= b[0]) {
      const k = (t - a[0]) / (b[0] - a[0]);
      return [
        a[1][0] + (b[1][0] - a[1][0]) * k,
        a[1][1] + (b[1][1] - a[1][1]) * k,
        a[1][2] + (b[1][2] - a[1][2]) * k,
        a[1][3] + (b[1][3] - a[1][3]) * k,
      ];
    }
  }
  return stops[stops.length - 1]![1];
}

function overPixel(dst: Rgba, src: Rgba): Rgba {
  const a = src[3] / 255;
  return [
    src[0] * a + dst[0] * (1 - a),
    src[1] * a + dst[1] * (1 - a),
    src[2] * a + dst[2] * (1 - a),
    255,
  ];
}

function packPixel(rgba: Rgba): number {
  return (
    0xff000000 |
    (Math.max(0, Math.min(255, Math.round(rgba[2]))) << 16) |
    (Math.max(0, Math.min(255, Math.round(rgba[1]))) << 8) |
    Math.max(0, Math.min(255, Math.round(rgba[0])))
  );
}

function opaque(color: string): Rgba {
  const [r, g, b] = parseRgba(color);
  return [r, g, b, 255];
}

function tinted(color: string, alpha: number): Rgba {
  const [r, g, b] = parseRgba(color);
  return [r, g, b, alpha * 255];
}

function skyStops(pal: SkyPalette): Stop[] {
  return [
    [0, opaque(pal.zenith)],
    [0.34, opaque(mixHex(pal.zenith, pal.mid, 0.6))],
    [0.52, opaque(pal.mid)],
    [0.66, opaque(mixHex(pal.mid, pal.mauve, 0.62))],
    [0.76, opaque(pal.mauve)],
    [0.85, opaque(mixHex(pal.mauve, pal.rose, 0.8))],
    [0.915, opaque(pal.rose)],
    [0.96, opaque(mixHex(pal.rose, pal.horizon, 0.72))],
    [0.987, opaque(pal.horizon)],
    [1, opaque(mixHex(pal.horizon, pal.glow, 0.55))],
  ];
}

function layerStops(pal: SkyPalette): Stop[] {
  return [
    [0, tinted(pal.mauve, 0)],
    [0.14, tinted(pal.mauve, 0.12)],
    [0.27, tinted(pal.rose, 0.17)],
    [0.38, tinted(pal.rose, 0.07)],
    [0.47, tinted(pal.rose, 0.15)],
    [0.6, tinted(pal.horizon, 0.26)],
    [0.72, tinted(pal.glow, 0.34)],
    [0.83, tinted(pal.gold, 0.48)],
    [0.92, tinted(pal.horizon, 0.3)],
    [1, tinted(pal.haze, 0)],
  ];
}

function groundStops(pal: SkyPalette): Stop[] {
  return [
    [0, opaque(mixHex(pal.horizon, pal.glow, 0.35))],
    [0.025, opaque(mixHex(pal.haze, pal.horizon, 0.42))],
    [0.09, opaque(mixHex(pal.ground, pal.haze, 0.46))],
    [0.24, opaque(pal.ground)],
    [0.7, opaque(mixHex(pal.ground, '#070b14', 0.5))],
    [1, opaque(mixHex(pal.ground, '#05080f', 0.68))],
  ];
}

function glowBandStops(pal: SkyPalette): Stop[] {
  return [
    [0, tinted(pal.horizon, 0)],
    [0.58, tinted(pal.horizon, 0.26)],
    [0.77, tinted(pal.glow, 0.56)],
    [0.9, tinted(pal.gold, 0.4)],
    [1, tinted(pal.glow, 0)],
  ];
}

function hazeStops(pal: SkyPalette): Stop[] {
  return [
    [0, tinted(pal.haze, 0)],
    [0.62, tinted(pal.haze, 0.1)],
    [0.88, tinted(pal.haze, 0.24)],
    [1, tinted(pal.haze, 0.16)],
  ];
}

interface StripEntry {
  surface: OffscreenSurface;
  span: number;
}

const stripEntries = new Map<string, StripEntry | undefined>();
const filledStrips = new Set<string>();

function stripSurface(key: string, span: number): OffscreenSurface | undefined {
  const hit = stripEntries.get(key);
  if (hit !== undefined) {
    return hit.surface;
  }
  const surface = createOffscreenSurface(BAND_WIDTH, span + STRIP_PAD * 2);
  if (surface === undefined) {
    stripEntries.set(key, undefined);
    return undefined;
  }
  stripEntries.set(key, { surface, span });
  return surface;
}

interface StripInput {
  surface: OffscreenSurface;
  dyStart: number;
  span: number;
  sample: (dy: number) => number;
}

function fillStrip(input: StripInput): void {
  const { surface, dyStart, span, sample } = input;
  const ctx = surface.ctx;
  const height = span + STRIP_PAD * 2;
  const image = ctx.createImageData(BAND_WIDTH, height);
  const data = new Uint32Array(image.data.buffer);
  for (let row = 0; row < height; row++) {
    const dy = dyStart + row - STRIP_PAD + 0.5;
    const color = sample(dy);
    const base = row * BAND_WIDTH;
    for (let col = 0; col < BAND_WIDTH; col++) {
      data[base + col] = color;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function relativeStrip(
  key: string,
  dyStart: number,
  span: number,
  sample: (dy: number) => number,
): OffscreenSurface | undefined {
  const surface = stripSurface(key, span);
  if (surface === undefined) {
    return undefined;
  }
  if (!filledStrips.has(key)) {
    fillStrip({ surface, dyStart, span, sample });
    filledStrips.add(key);
  }
  return surface;
}

interface StripBlit {
  f: Frame;
  surface: OffscreenSurface;
  horizon: number;
  dyStart: number;
  roll: Roll;
  blend?: GlobalCompositeOperation;
}

function blitStrip(blit: StripBlit): void {
  const { f, surface, horizon, dyStart, roll, blend } = blit;
  const yBase = Math.floor(horizon) + dyStart;
  const y0 = Math.max(0, yBase);
  const surfaceHeight = (surface.canvas as unknown as { height: number }).height;
  const y1 = Math.min(f.height, yBase + surfaceHeight - STRIP_PAD * 2);
  if (y1 <= y0) {
    return;
  }
  const height = y1 - y0;
  const ctx = f.ctx;
  ctx.save();
  if (blend !== undefined) {
    ctx.globalCompositeOperation = blend;
  }
  const shiftScale = roll.sin;
  for (let x = 0; x < f.width; x += BAND_WIDTH) {
    const bw = Math.min(BAND_WIDTH, f.width - x);
    const shift = Math.round(-(x + bw / 2 - roll.cx) * shiftScale);
    const srcY = STRIP_PAD + (y0 - yBase) + shift;
    ctx.drawImage(surface.canvas, 0, srcY, bw, height, x, y0, bw, height);
  }
  ctx.restore();
}

export function drawSkyGradient(f: Frame, look: Look, horizon: number, roll: number): void {
  const pal = look.palette;
  const span = Math.ceil(f.height * SKY_TOP_FRACTION);
  const sky = skyStops(pal);
  const layers = layerStops(pal);
  const mapSpan = f.height * SKY_MAP_FRACTION;
  const surface = relativeStrip(`sky|${look.step}|${f.height}`, -span, span, (dy) => {
    let px = sampleStops(sky, clamp01((dy + mapSpan) / (mapSpan + 2)));
    if (dy >= LAYER_TOP && dy <= LAYER_BOTTOM) {
      px = overPixel(px, sampleStops(layers, (dy - LAYER_TOP) / (LAYER_BOTTOM - LAYER_TOP)));
    }
    return packPixel(px);
  });
  if (surface !== undefined) {
    blitStrip({ f, surface, horizon, dyStart: -span, roll: rollOf(f, roll) });
  }
}

export function drawGroundGradient(f: Frame, look: Look, horizon: number, roll: number): void {
  const pal = look.palette;
  const span = f.height + 60;
  const stops = groundStops(pal);
  const denominator = f.height * 0.66;
  const surface = relativeStrip(`ground|${look.step}|${f.height}`, -4, span, (dy) =>
    packPixel(sampleStops(stops, clamp01(dy / denominator))),
  );
  if (surface !== undefined) {
    blitStrip({ f, surface, horizon, dyStart: -4, roll: rollOf(f, roll) });
  }
}

export function drawHaze(f: Frame, look: Look, horizon: number, roll: number): void {
  const stops = hazeStops(look.palette);
  const surface = relativeStrip(`haze|${look.step}|${f.height}`, HAZE_TOP, HAZE_SPAN, (dy) =>
    packAlpha(sampleStops(stops, (dy - HAZE_TOP) / HAZE_SPAN)),
  );
  if (surface !== undefined) {
    blitStrip({ f, surface, horizon, dyStart: HAZE_TOP, roll: rollOf(f, roll) });
  }
}

function packAlpha(px: Rgba): number {
  const a = Math.max(0, Math.min(255, Math.round(px[3])));
  return (a << 24) | (Math.round(px[2]) << 16) | (Math.round(px[1]) << 8) | Math.round(px[0]);
}

interface RadialSprite {
  surface: OffscreenSurface;
  size: number;
}

const radialSprites = new Map<string, RadialSprite | undefined>();
const RADIAL_LIMIT = 48;

function spriteStep(warmth: number): number {
  return Math.round(clamp01(warmth) * (SPRITE_STEPS - 1));
}

function radialSprite(
  key: string,
  size: number,
  stops: readonly (readonly [number, string])[],
): RadialSprite | undefined {
  if (radialSprites.has(key)) {
    return radialSprites.get(key);
  }
  const surface = createOffscreenSurface(size, size);
  if (surface === undefined) {
    return undefined;
  }
  const ctx = surface.ctx;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  for (const [offset, color] of stops) {
    grad.addColorStop(offset, color);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const sprite: RadialSprite = { surface, size };
  radialSprites.set(key, sprite);
  if (radialSprites.size > RADIAL_LIMIT) {
    const oldest = radialSprites.keys().next().value;
    if (oldest !== undefined) {
      radialSprites.delete(oldest);
    }
  }
  return sprite;
}

export function drawSkyGlow(f: Frame, look: Look, horizon: number, roll: number): void {
  const stops = glowBandStops(look.palette);
  const surface = relativeStrip(`glow|${look.step}|${f.height}`, GLOW_TOP, GLOW_SPAN, (dy) =>
    packAlpha(sampleStops(stops, (dy - GLOW_TOP) / GLOW_SPAN)),
  );
  if (surface !== undefined) {
    blitStrip({ f, surface, horizon, dyStart: GLOW_TOP, roll: rollOf(f, roll), blend: 'screen' });
  }
}

interface CloudMask {
  surface: OffscreenSurface;
  width: number;
  height: number;
}

const cloudMasks: (CloudMask | undefined)[] = [];
const cloudTones = new Map<string, OffscreenSurface | undefined>();

function cloudMask(index: number, rx: number, ry: number): CloudMask | undefined {
  const hit = cloudMasks[index];
  if (hit !== undefined) {
    return hit;
  }
  const cloud = CLOUDS[index]!;
  const width = Math.max(2, Math.ceil(rx * 2) + 2);
  const height = Math.max(2, Math.ceil(ry * 2) + 2);
  const surface = createOffscreenSurface(width, height);
  if (surface === undefined) {
    return undefined;
  }
  const ctx = surface.ctx;
  ctx.translate(width / 2, height / 2);
  ctx.rotate(cloud.tilt);
  ctx.scale(1, ry / rx);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.6)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  const mask: CloudMask = { surface, width, height };
  cloudMasks[index] = mask;
  return mask;
}

function cloudToneColour(index: number, bucket: number): string {
  const pal = stepPalette(Math.round((bucket / (SPRITE_STEPS - 1)) * (PALETTE_STEPS - 1)));
  const cloud = CLOUDS[index]!;
  return mixHex(mixHex(pal.cloud, pal.horizon, 0.35), pal.mid, cloud.tone * 0.4);
}

function cloudTint(index: number, mask: CloudMask, bucket: number): OffscreenSurface | undefined {
  const key = `${index}|${bucket}`;
  if (cloudTones.has(key)) {
    return cloudTones.get(key);
  }
  const surface = createOffscreenSurface(mask.width, mask.height);
  if (surface === undefined) {
    return undefined;
  }
  const ctx = surface.ctx;
  ctx.drawImage(mask.surface.canvas, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = cloudToneColour(index, bucket);
  ctx.fillRect(0, 0, mask.width, mask.height);
  cloudTones.set(key, surface);
  return surface;
}

export function drawClouds(f: Frame, look: Look, horizon: number, roll: number): void {
  const focal = focalOf(f);
  const r = rollOf(f, roll);
  const ctx = f.ctx;
  const bucket = spriteStep(look.warmth);
  for (let i = 0; i < CLOUDS.length; i++) {
    const cloud = CLOUDS[i]!;
    const point = skyPoint(f, horizon, cloud.az, cloud.el);
    if (point === undefined) {
      continue;
    }
    const rx = focal * Math.tan((cloud.wide * Math.PI) / 360) * 1.1;
    const ry = Math.max(4, focal * Math.tan((cloud.tall * Math.PI) / 360));
    const mask = cloudMask(i, rx, ry);
    if (mask === undefined) {
      continue;
    }
    const tint = cloudTint(i, mask, bucket);
    if (tint === undefined) {
      continue;
    }
    const cx = rotateX(r, point[0], point[1]);
    const cy = rotateY(r, point[0], point[1]);
    ctx.globalAlpha = cloud.alpha;
    ctx.drawImage(tint.canvas, cx - mask.width / 2, cy - mask.height / 2);
  }
  ctx.globalAlpha = 1;
}

function sunRadius(look: Look): number {
  return 17 + (10 - Math.min(10, look.sunElevation)) * 1.7;
}

function bloomSprite(look: Look, size: number): RadialSprite | undefined {
  const bucket = spriteStep(look.warmth);
  const pal = stepPalette(Math.round((bucket / (SPRITE_STEPS - 1)) * (PALETTE_STEPS - 1)));
  return radialSprite(`sunbloom|${bucket}|${size}`, size, [
    [0, rgba(pal.sunCore, 0.98)],
    [0.06, rgba(pal.sun, 0.9)],
    [0.22, rgba(pal.sun, 0.42)],
    [0.55, rgba(pal.glow, 0.1)],
    [1, rgba(pal.glow, 0)],
  ]);
}

function coreSprite(look: Look, size: number): RadialSprite | undefined {
  const bucket = spriteStep(look.warmth);
  const pal = stepPalette(Math.round((bucket / (SPRITE_STEPS - 1)) * (PALETTE_STEPS - 1)));
  return radialSprite(`suncore|${bucket}|${size}`, size, [
    [0, pal.sunCore],
    [0.55, pal.sunCore],
    [0.85, pal.sun],
    [1, rgba(pal.sun, 0)],
  ]);
}

export function drawSunDisc(f: Frame, look: Look, horizon: number, roll: number): void {
  const point = sunPoint(f, look, horizon);
  if (point === undefined || look.sunElevation < -0.8) {
    return;
  }
  const r = rollOf(f, roll);
  const sx = rotateX(r, point[0], point[1]);
  const sy = rotateY(r, point[0], point[1]);
  const radius = Math.max(1, Math.round(sunRadius(look)));
  const ctx = f.ctx;
  const bloomReach = radius * 10;
  const bloom = bloomSprite(look, bloomReach * 2);
  const core = coreSprite(look, radius * 2);
  const cx = Math.round(sx);
  const cy = Math.round(sy);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  if (bloom !== undefined) {
    ctx.drawImage(bloom.surface.canvas, cx - bloomReach, cy - bloomReach);
  }
  if (core !== undefined) {
    ctx.drawImage(core.surface.canvas, cx - radius, cy - radius);
  }
  ctx.restore();
}

function bloomOverlaySprite(look: Look, reach: number): RadialSprite | undefined {
  const bucket = spriteStep(look.warmth);
  const pal = stepPalette(Math.round((bucket / (SPRITE_STEPS - 1)) * (PALETTE_STEPS - 1)));
  return radialSprite(`bloom|${bucket}`, reach * 2, [
    [0, rgba(pal.sunCore, 0.5)],
    [0.22, rgba(pal.glow, 0.26)],
    [0.55, rgba(pal.sun, 0.1)],
    [1, rgba(pal.sun, 0)],
  ]);
}

export function drawBloom(f: Frame, look: Look, horizon: number, roll: number): void {
  const point = sunPoint(f, look, horizon);
  if (point === undefined || look.sunElevation < -0.6) {
    return;
  }
  const r = rollOf(f, roll);
  const sx = rotateX(r, point[0], point[1]);
  const sy = rotateY(r, point[0], point[1]);
  const reach = 360;
  const sprite = bloomOverlaySprite(look, reach);
  if (sprite === undefined) {
    return;
  }
  const ctx = f.ctx;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(sprite.surface.canvas, Math.round(sx) - reach, Math.round(sy) - reach);
  ctx.restore();
}

interface SkyBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fill: string;
}

function addBoxQuad(groups: Map<string, string>, roll: Roll, box: SkyBox): void {
  const { x0, y0, x1, y1, fill } = box;
  const ax = rotateX(roll, x0, y0);
  const ay = rotateY(roll, x0, y0);
  const bx = rotateX(roll, x1, y0);
  const by = rotateY(roll, x1, y0);
  const cx = rotateX(roll, x1, y1);
  const cy = rotateY(roll, x1, y1);
  const dx = rotateX(roll, x0, y1);
  const dy = rotateY(roll, x0, y1);
  const prev = groups.get(fill) ?? '';
  groups.set(
    fill,
    `${prev}M${fmt(ax)} ${fmt(ay)}L${fmt(bx)} ${fmt(by)}L${fmt(cx)} ${fmt(cy)}L${fmt(dx)} ${fmt(dy)}z`,
  );
}

function farBoxVisible(
  f: Frame,
  width: number,
  base: { x: number; y: number; depth: number },
): boolean {
  if (width > 56 || base.depth < 0.045 || base.x < -width || base.x > f.width + width) {
    return false;
  }
  return base.y > -40 && base.y < f.height + 40;
}

function skylineBox(f: Frame, box: FarBox, pal: SkyPalette): SkyBox | undefined {
  const base = f.toScreen3d([box.x, box.y, 0]);
  const top = f.toScreen3d([box.x, box.y, box.height]);
  if (!base.visible || !top.visible) {
    return undefined;
  }
  const width = Math.max(1.5, box.halfWidth * 2 * f.toScale3d([box.x, box.y, 0]));
  if (!farBoxVisible(f, width, base)) {
    return undefined;
  }
  const x0 = base.x - width / 2;
  const x1 = base.x + width / 2;
  const y0 = top.y;
  const y1 = base.y + 2;
  if (x1 < -20 || x0 > f.width + 20 || y1 < -20 || y0 > f.height + 20) {
    return undefined;
  }
  const hazeBucket = Math.round(box.haze * 5) / 5;
  const body = mixHex(mixHex(pal.haze, '#2c3a56', 0.58), pal.zenith, hazeBucket * 0.35);
  const alpha = Math.round((0.94 - hazeBucket * 0.22) * 4) / 4;
  return { x0, y0, x1, y1, fill: rgba(body, alpha) };
}

export function drawSkyline(f: Frame, far: FarBox[], look: Look, roll: number): void {
  const pal = look.palette;
  const r = rollOf(f, roll);
  const groups = new Map<string, string>();
  for (const box of far) {
    const quad = skylineBox(f, box, pal);
    if (quad !== undefined) {
      addBoxQuad(groups, r, quad);
    }
  }
  const ctx = f.ctx;
  for (const [fill, svg] of groups) {
    const Ctor = pathCtor();
    if (Ctor === undefined) {
      break;
    }
    ctx.fillStyle = fill;
    ctx.fill(new Ctor(svg));
  }
}

let cachedCtor: (new (svg: string) => Path2D) | undefined;
let ctorResolved = false;

function pathCtor(): (new (svg: string) => Path2D) | undefined {
  if (ctorResolved) {
    return cachedCtor;
  }
  ctorResolved = true;
  const probe = createPath2D();
  cachedCtor = probe === undefined ? undefined : (probe.constructor as new (svg: string) => Path2D);
  return cachedCtor;
}

function ringSvg(f: Frame, ring: [number, number][], roll: Roll): string {
  let open = false;
  let d = '';
  for (const point of ring) {
    const p = f.screen3d(point);
    if (!p.visible) {
      open = false;
      continue;
    }
    const x = rotateX(roll, p.x, p.y);
    const y = rotateY(roll, p.x, p.y);
    d += `${open ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`;
    open = true;
  }
  return d.length > 0 ? `${d}z` : '';
}

export function drawGreens(f: Frame, greens: [number, number][][], look: Look, roll: number): void {
  if (greens.length === 0) {
    return;
  }
  const pal = look.palette;
  const r = rollOf(f, roll);
  const green = mixHex(mixHex(pal.ground, '#3f7a4a', 0.9), pal.haze, 0.12);
  const parts: string[] = [];
  for (const ring of greens) {
    const d = ringSvg(f, ring, r);
    if (d.length > 0) {
      parts.push(d);
    }
  }
  const Ctor = pathCtor();
  if (Ctor === undefined || parts.length === 0) {
    return;
  }
  const ctx = f.ctx;
  ctx.fillStyle = rgba(green, 0.9);
  ctx.fill(new Ctor(parts.join('')));
}

function moveMetres(from: [number, number], heading: number, metres: number): [number, number] {
  const rad = (heading * Math.PI) / 180;
  const dx = Math.sin(rad) * metres;
  const dy = -Math.cos(rad) * metres;
  const mLon = 111320 * Math.cos((from[1] * Math.PI) / 180);
  return [from[0] + dx / mLon, from[1] - dy / 110574];
}

export function roadWidth(f: Frame, road: Road): number {
  const mid = road.points[Math.floor(road.points.length / 2)]!;
  const a = f.screen3d(mid);
  const b = f.screen3d(moveMetres(mid, 90, 20));
  if (!a.visible || !b.visible) {
    return 0;
  }
  const pxPerMetre = Math.hypot(b.x - a.x, b.y - a.y) / 20;
  return Math.min(80, (road.major ? 21 : 11) * pxPerMetre);
}

function polylineSvg(f: Frame, lines: [number, number][][], r: Roll): string {
  let d = '';
  for (const line of lines) {
    let open = false;
    for (const point of line) {
      const p = f.screen3d(point);
      if (!p.visible) {
        open = false;
        continue;
      }
      const x = rotateX(r, p.x, p.y);
      const y = rotateY(r, p.x, p.y);
      d += `${open ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`;
      open = true;
    }
  }
  return d;
}

function roadSvg(f: Frame, roads: Road[], r: Roll): string {
  let d = '';
  for (const road of roads) {
    let open = false;
    for (const point of road.points) {
      const p = f.screen3d(point);
      if (!p.visible) {
        open = false;
        continue;
      }
      const x = rotateX(r, p.x, p.y);
      const y = rotateY(r, p.x, p.y);
      d += `${open ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`;
      open = true;
    }
  }
  return d;
}

interface RoadStroke {
  ctx: CanvasRenderingContext2D;
  Ctor: new (svg: string) => Path2D;
  svg: string;
  colour: string;
  width: number;
  alpha: number;
}

function strokeRoad(stroke: RoadStroke): void {
  const { ctx, Ctor, svg, colour, width, alpha } = stroke;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  ctx.strokeStyle = colour;
  ctx.globalAlpha = alpha;
  ctx.stroke(new Ctor(svg));
  ctx.globalAlpha = 1;
}

interface RoadBuckets {
  minor: Map<number, Road[]>;
  major: Map<number, Road[]>;
}

function bucketRoads(f: Frame, roads: Road[]): RoadBuckets {
  const minor = new Map<number, Road[]>();
  const major = new Map<number, Road[]>();
  for (const road of roads) {
    const width = roadWidth(f, road);
    if (width < 1.2) {
      continue;
    }
    const bucket = Math.max(1, Math.round(width));
    const map = road.major ? major : minor;
    const list = map.get(bucket);
    if (list === undefined) {
      map.set(bucket, [road]);
    } else {
      list.push(road);
    }
  }
  return { minor, major };
}

function avenueWidth(f: Frame, avenues: [number, number][][]): number {
  let best = 0;
  let mid: [number, number] | undefined;
  for (const line of avenues) {
    if (line.length > best) {
      best = line.length;
      mid = line[Math.floor(line.length / 2)]!;
    }
  }
  if (mid === undefined) {
    return 20;
  }
  const a = f.screen3d(mid);
  const b = f.screen3d(moveMetres(mid, 90, 20));
  if (!a.visible || !b.visible) {
    return 20;
  }
  const pxPerMetre = Math.hypot(b.x - a.x, b.y - a.y) / 20;
  return Math.max(8, Math.min(90, 21 * pxPerMetre));
}

interface AvenueInput {
  f: Frame;
  avenues: [number, number][][];
  look: Look;
  roll: Roll;
}

function drawAvenueLight(input: AvenueInput): void {
  const { f, avenues, look, roll } = input;
  const Ctor = pathCtor();
  if (Ctor === undefined || avenues.length === 0) {
    return;
  }
  const svg = polylineSvg(f, avenues, roll);
  if (svg.length === 0) {
    return;
  }
  const ctx = f.ctx;
  const path = new Ctor(svg);
  const width = avenueWidth(f, avenues);
  const pal = look.palette;
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = rgba(mixHex(pal.haze, '#e08a3e', 0.55), 0.34);
  ctx.lineWidth = Math.min(58, width * 0.84);
  ctx.stroke(path);
  ctx.globalCompositeOperation = 'screen';
  ctx.strokeStyle = rgba(mixHex(pal.glow, '#ff9f4a', 0.45), 0.12);
  ctx.lineWidth = Math.min(80, width * 1.9);
  ctx.stroke(path);
  ctx.strokeStyle = rgba(mixHex(pal.glow, '#ffa95c', 0.4), 0.24);
  ctx.lineWidth = Math.min(30, width * 0.66);
  ctx.stroke(path);
  ctx.strokeStyle = rgba(mixHex(pal.gold, '#ffc47c', 0.5), 0.55);
  ctx.lineWidth = Math.max(1.2, Math.min(2.6, width * 0.07));
  ctx.stroke(path);
  ctx.setLineDash([Math.max(3, width * 0.08), Math.max(8, width * 0.46)]);
  ctx.strokeStyle = rgba('#ffe6b0', 0.9);
  ctx.lineWidth = Math.max(1.2, Math.min(2.2, width * 0.06));
  ctx.stroke(path);
  ctx.restore();
}

export function drawRoads(f: Frame, model: CityModel, look: Look, roll: number): void {
  const pal = look.palette;
  const r = rollOf(f, roll);
  const ctx = f.ctx;
  const Ctor = pathCtor();
  if (Ctor === undefined) {
    return;
  }
  const colour = mixHex(mixHex(pal.ground, '#141a26', 0.32), pal.haze, 0.28);
  const buckets = bucketRoads(f, model.roads);
  for (const [width, list] of buckets.minor) {
    const svg = roadSvg(f, list, r);
    if (svg.length > 0) {
      strokeRoad({ ctx, Ctor, svg, colour, width, alpha: 0.86 });
    }
  }
  for (const [width, list] of buckets.major) {
    const svg = roadSvg(f, list, r);
    if (svg.length === 0) {
      continue;
    }
    strokeRoad({ ctx, Ctor, svg, colour, width, alpha: 0.94 });
    if (width > 7) {
      ctx.setLineDash([width * 1.3, width * 2.6]);
      strokeRoad({
        ctx,
        Ctor,
        svg,
        colour: rgba(mixHex(pal.haze, '#fff1c8', 0.55), 0.42),
        width: Math.max(1, width * 0.06),
        alpha: 1,
      });
      ctx.setLineDash([]);
    }
  }
  drawAvenueLight({ f, avenues: model.avenues, look, roll: r });
}
