/** @layout Sky, sun, haze, and far-skyline atmosphere for city-sun */

import { clamp01, type Frame, lerp } from '@video/renderer';

import { hash01, mixHex, rgba } from './color.ts';
import type { FarBox } from './model.ts';

export interface SkyPalette {
  zenith: string;
  mid: string;
  horizon: string;
  glow: string;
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
  lit: number;
  warmth: number;
}

const GOLDEN: SkyPalette = {
  zenith: '#1c3458',
  mid: '#5b81b4',
  horizon: '#f2b678',
  glow: '#ffd9a0',
  haze: '#e7ac74',
  ground: '#43444f',
  sun: '#ffd18c',
  sunCore: '#fff6e2',
  cloud: '#ffd9b2',
  lightSun: '#ffd9ae',
  lightSky: '#a9bbd9',
  shadow: '#1a2233',
};

const SUNSET: SkyPalette = {
  zenith: '#152747',
  mid: '#465e93',
  horizon: '#f18b4e',
  glow: '#ffb067',
  haze: '#da8c59',
  ground: '#3b3a45',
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

export function lookAt(time: number): Look {
  const sun = sunAt(time);
  const warmth = clamp01((10.4 - sun.elev) / 8.9);
  const lit = Math.pow(clamp01((time - 7.2) / 9.6), 2.0) * 0.13;
  return {
    sunHeading: sun.heading,
    sunElevation: sun.elev,
    palette: mixPalette(GOLDEN, SUNSET, warmth),
    lit,
    warmth,
  };
}

export function focalOf(f: Frame): number {
  return f.height / 2 / Math.tan((f.camera3d.fov * Math.PI) / 360);
}

export function horizonAt(f: Frame): number {
  const depression = ((90 - f.camera3d.pitch) * Math.PI) / 180;
  return f.height / 2 - focalOf(f) * Math.tan(depression);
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
  const x = f.width / 2 + focal * Math.tan(rel);
  const y = horizon - focal * Math.tan((elevation * Math.PI) / 180);
  return [x, y];
}

function sunPoint(f: Frame, look: Look, horizon: number): [number, number] | undefined {
  return skyPoint(f, horizon, look.sunHeading, look.sunElevation);
}

function drawSkyGlow(f: Frame, look: Look, horizon: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const point = sunPoint(f, look, horizon);
  const x = point ? point[0] : f.width / 2;
  const reach = f.width * 0.9;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const glow = ctx.createRadialGradient(x, horizon, 0, x, horizon, reach);
  glow.addColorStop(0, rgba(pal.glow, 0.7));
  glow.addColorStop(0.18, rgba(pal.glow, 0.42));
  glow.addColorStop(0.5, rgba(pal.mid, 0.2));
  glow.addColorStop(1, rgba(pal.mid, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(-80, -80, f.width + 160, Math.max(0, horizon) + 202);
  const band = ctx.createLinearGradient(0, horizon - 260, 0, horizon + 130);
  band.addColorStop(0, rgba(pal.horizon, 0));
  band.addColorStop(0.6, rgba(pal.horizon, 0.32));
  band.addColorStop(0.79, rgba(pal.glow, 0.6));
  band.addColorStop(1, rgba(pal.glow, 0));
  ctx.fillStyle = band;
  ctx.fillRect(-80, horizon - 260, f.width + 160, 392);
  ctx.restore();
}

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

function drawCloud(f: Frame, cloud: CloudSpec, horizon: number, pal: SkyPalette): void {
  const { ctx } = f;
  const point = skyPoint(f, horizon, cloud.az, cloud.el);
  if (point === undefined) {
    return;
  }
  const focal = focalOf(f);
  const rx = focal * Math.tan((cloud.wide * Math.PI) / 360) * 1.1;
  const ry = Math.max(4, focal * Math.tan((cloud.tall * Math.PI) / 360));
  const colour = mixHex(mixHex(pal.cloud, pal.horizon, 0.35), pal.mid, cloud.tone * 0.4);
  ctx.save();
  ctx.translate(point[0], point[1]);
  ctx.rotate(cloud.tilt);
  ctx.scale(1, ry / rx);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
  grad.addColorStop(0, rgba(colour, cloud.alpha));
  grad.addColorStop(0.55, rgba(colour, cloud.alpha * 0.6));
  grad.addColorStop(1, rgba(colour, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSunDisc(f: Frame, look: Look, horizon: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const point = sunPoint(f, look, horizon);
  if (point === undefined || look.sunElevation < -0.8) {
    return;
  }
  const [x, y] = point;
  const radius = 17 + (10 - Math.min(10, look.sunElevation)) * 1.7;
  ctx.save();
  ctx.beginPath();
  ctx.rect(-80, -80, f.width + 160, horizon + 82);
  ctx.clip();
  ctx.globalCompositeOperation = 'screen';
  const bloom = ctx.createRadialGradient(x, y, 0, x, y, radius * 17);
  bloom.addColorStop(0, rgba(pal.sunCore, 0.98));
  bloom.addColorStop(0.06, rgba(pal.sun, 0.9));
  bloom.addColorStop(0.22, rgba(pal.sun, 0.42));
  bloom.addColorStop(0.55, rgba(pal.glow, 0.1));
  bloom.addColorStop(1, rgba(pal.glow, 0));
  ctx.fillStyle = bloom;
  ctx.fillRect(x - radius * 17, y - radius * 17, radius * 34, radius * 34);
  const core = ctx.createRadialGradient(x, y, 0, x, y, radius);
  core.addColorStop(0, pal.sunCore);
  core.addColorStop(0.55, pal.sunCore);
  core.addColorStop(0.85, pal.sun);
  core.addColorStop(1, rgba(pal.sun, 0));
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(x, y, radius * 1.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawSky(f: Frame, look: Look, horizon: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const bottom = Math.max(horizon, 0) + 3;
  const grad = ctx.createLinearGradient(0, -80, 0, bottom);
  grad.addColorStop(0, pal.zenith);
  grad.addColorStop(0.4, mixHex(pal.zenith, pal.mid, 0.82));
  grad.addColorStop(0.72, pal.mid);
  grad.addColorStop(1, pal.horizon);
  ctx.fillStyle = grad;
  ctx.fillRect(-80, -80, f.width + 160, bottom + 80);
  drawSkyGlow(f, look, horizon);
  for (const cloud of CLOUDS) {
    drawCloud(f, cloud, horizon, pal);
  }
  drawSunDisc(f, look, horizon);
}

export function drawHorizonBand(f: Frame, look: Look, horizon: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const top = horizon - 190;
  const bottom = horizon + 110;
  const grad = ctx.createLinearGradient(0, top, 0, bottom);
  grad.addColorStop(0, rgba(pal.horizon, 0));
  grad.addColorStop(0.55, rgba(pal.horizon, 0.3));
  grad.addColorStop(0.66, rgba(mixHex(pal.horizon, pal.glow, 0.45), 0.68));
  grad.addColorStop(0.82, rgba(pal.haze, 0.36));
  grad.addColorStop(1, rgba(pal.haze, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(-80, Math.max(0, top), f.width + 160, bottom - Math.max(0, top) + 1);
}

function farBoxVisible(
  f: Frame,
  width: number,
  base: { x: number; y: number; depth: number },
): boolean {
  if (width > 70 || base.depth < 0.045 || base.x < -width || base.x > f.width + width) {
    return false;
  }
  return base.y > -40 && base.y < f.height + 40;
}

export function drawSkyline(f: Frame, far: FarBox[], look: Look): void {
  const { ctx } = f;
  const pal = look.palette;
  for (const box of far) {
    const base = f.toScreen3d([box.x, box.y, 0]);
    const top = f.toScreen3d([box.x, box.y, box.height]);
    if (!base.visible || !top.visible) {
      continue;
    }
    const width = Math.max(1.5, box.halfWidth * 2 * f.toScale3d([box.x, box.y, 0]));
    if (!farBoxVisible(f, width, base)) {
      continue;
    }
    const body = mixHex(mixHex(pal.haze, '#2c3a56', 0.58), pal.zenith, box.haze * 0.35);
    ctx.fillStyle = rgba(body, 0.94 - box.haze * 0.22);
    ctx.fillRect(base.x - width / 2, top.y, width, Math.max(1, base.y - top.y + 2));
  }
}

export function drawGround(f: Frame, look: Look, horizon: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const top = Math.max(0, horizon) - 2;
  const grad = ctx.createLinearGradient(0, horizon, 0, f.height + 80);
  grad.addColorStop(0, mixHex(pal.horizon, pal.glow, 0.18));
  grad.addColorStop(0.03, mixHex(pal.haze, pal.horizon, 0.45));
  grad.addColorStop(0.09, mixHex(pal.ground, pal.haze, 0.5));
  grad.addColorStop(0.2, pal.ground);
  grad.addColorStop(1, mixHex(pal.ground, '#0a0e18', 0.32));
  ctx.fillStyle = grad;
  ctx.fillRect(-80, top, f.width + 160, f.height - top + 160);
}

export function drawHaze(f: Frame, look: Look, horizon: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const top = horizon - 280;
  const bottom = horizon + 100;
  const grad = ctx.createLinearGradient(0, top, 0, bottom);
  grad.addColorStop(0, rgba(pal.haze, 0));
  grad.addColorStop(0.62, rgba(pal.haze, 0.12));
  grad.addColorStop(0.88, rgba(pal.haze, 0.26));
  grad.addColorStop(1, rgba(pal.haze, 0.2));
  ctx.fillStyle = grad;
  ctx.fillRect(-80, Math.max(0, top), f.width + 160, bottom - Math.max(0, top) + 1);
}

export function drawBloom(f: Frame, look: Look, horizon: number): void {
  const { ctx } = f;
  const pal = look.palette;
  const point = sunPoint(f, look, horizon);
  if (point === undefined || look.sunElevation < -0.6) {
    return;
  }
  const [x, y] = point;
  const reach = 420;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const grad = ctx.createRadialGradient(x, y, 0, x, y, reach);
  grad.addColorStop(0, rgba(pal.sunCore, 0.5));
  grad.addColorStop(0.22, rgba(pal.glow, 0.26));
  grad.addColorStop(0.55, rgba(pal.sun, 0.1));
  grad.addColorStop(1, rgba(pal.sun, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
  ctx.restore();
}
