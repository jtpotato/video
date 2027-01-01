/** @layout Quake glow cores, great-circle ripple fronts, and a quiet starfield */

import {
  createOffscreenSurface,
  type EarthView,
  type Frame,
  type LonLat,
  type OffscreenSurface,
  platformEpoch,
  projectEarth,
  type Vec2,
} from '@video/renderer';

import type { Beat, Rgb } from './quakes.ts';

const DEG = Math.PI / 180;
const RING_STEPS = 60;
const GLOW_SIZE = 64;
const STAR_COUNT = 260;
const STAR_BUCKETS = 41;
const STAR_STEP = 0.01;
const SETTLED_FADE = 1.6;
const DOT_TONE: Rgb = [255, 232, 196];

let glowSprite: OffscreenSurface | undefined;

interface Star {
  x: number;
  y: number;
  size: number;
  bright: number;
  phase: number;
  rate: number;
}

interface StarField {
  key: string;
  stars: Star[];
}

let starField: StarField | undefined;

function getGlowSprite(): OffscreenSurface | undefined {
  if (glowSprite) {
    return glowSprite;
  }
  const surface = createOffscreenSurface(GLOW_SIZE, GLOW_SIZE);
  if (!surface) {
    return undefined;
  }
  const half = GLOW_SIZE / 2;
  const gradient = surface.ctx.createRadialGradient(half, half, 0, half, half, half);
  gradient.addColorStop(0, 'rgba(255, 226, 176, 1)');
  gradient.addColorStop(0.22, 'rgba(255, 164, 78, 0.62)');
  gradient.addColorStop(0.55, 'rgba(255, 110, 46, 0.13)');
  gradient.addColorStop(1, 'rgba(255, 90, 40, 0)');
  surface.ctx.fillStyle = gradient;
  surface.ctx.fillRect(0, 0, GLOW_SIZE, GLOW_SIZE);
  glowSprite = surface;
  return glowSprite;
}

function rgba(tone: Rgb, alpha: number): string {
  return `rgba(${tone[0]}, ${tone[1]}, ${tone[2]}, ${alpha.toFixed(3)})`;
}

function ringPoint(lon: number, lat: number, theta: number, bearing: number): LonLat {
  const phi = lat * DEG;
  const thetaRad = theta * DEG;
  const beta = bearing * DEG;
  const sinLat =
    Math.sin(phi) * Math.cos(thetaRad) + Math.cos(phi) * Math.sin(thetaRad) * Math.cos(beta);
  const lonOut =
    lon * DEG +
    Math.atan2(
      Math.sin(beta) * Math.sin(thetaRad) * Math.cos(phi),
      Math.cos(thetaRad) - Math.sin(phi) * sinLat,
    );
  return [lonOut / DEG, Math.asin(sinLat) / DEG];
}

interface RingFront {
  at: LonLat;
  theta: number;
  tone: Rgb;
  alpha: number;
  width: number;
}

function strokeRing(ctx: CanvasRenderingContext2D, view: EarthView, ring: RingFront): void {
  ctx.beginPath();
  let pen = false;
  for (let step = 0; step < RING_STEPS; step++) {
    const point = ringPoint(ring.at[0], ring.at[1], ring.theta, (step / RING_STEPS) * 360);
    const projected = projectEarth(point, view);
    if (!projected.visible) {
      pen = false;
      continue;
    }
    if (pen) {
      ctx.lineTo(projected.x, projected.y);
    } else {
      ctx.moveTo(projected.x, projected.y);
      pen = true;
    }
  }
  ctx.strokeStyle = rgba(ring.tone, ring.alpha);
  ctx.lineWidth = ring.width;
  ctx.stroke();
}

function drawGlow(
  ctx: CanvasRenderingContext2D,
  [x, y]: Vec2,
  halo: { radius: number; alpha: number },
): void {
  const sprite = getGlowSprite();
  if (!sprite || halo.alpha <= 0) {
    return;
  }
  const span = halo.radius * 2;
  ctx.globalAlpha = halo.alpha;
  ctx.drawImage(sprite.canvas, x - halo.radius, y - halo.radius, span, span);
  ctx.globalAlpha = 1;
}

function ringAlpha(age: number, life: number): number {
  const k = age / life;
  return Math.max(0, (1 - k) * (1 - k) * 0.82 * Math.min(1, age / 0.07));
}

function drawBeatRings(
  ctx: CanvasRenderingContext2D,
  view: EarthView,
  beat: Beat,
  age: number,
): void {
  if (age > beat.life) {
    return;
  }
  const k = age / beat.life;
  const theta = beat.reach * (1 - (1 - k) ** 3);
  const width = 0.8 + 1.8 * (1 - k);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineJoin = 'round';
  strokeRing(ctx, view, {
    at: [beat.row.lon, beat.row.lat],
    theta,
    tone: beat.tone,
    alpha: ringAlpha(age, beat.life),
    width,
  });
  ctx.restore();
}

function drawEcho(ctx: CanvasRenderingContext2D, view: EarthView, beat: Beat, age: number): void {
  if (beat.row.mag < 5.1 || age < 0.24) {
    return;
  }
  const life = beat.life * 1.4;
  const k = (age - 0.24) / life;
  if (k >= 1) {
    return;
  }
  const theta = beat.reach * 1.4 * (1 - (1 - k) ** 3);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  strokeRing(ctx, view, {
    at: [beat.row.lon, beat.row.lat],
    theta,
    tone: beat.tone,
    alpha: ringAlpha(k * life, life) * 0.6,
    width: 1,
  });
  ctx.restore();
}

interface BeatSpot {
  age: number;
  x: number;
  y: number;
}

function drawFresh(f: Frame, view: EarthView, beat: Beat, spot: BeatSpot): void {
  const { age, x, y } = spot;
  const { ctx } = f;
  const settle = Math.min(1, age / 0.18);
  const alive = 1 - Math.min(1, Math.max(0, (age - beat.life) / SETTLED_FADE));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(ctx, [x, y], { radius: beat.size * 4.2 + 3, alpha: settle * alive });
  ctx.restore();
  ctx.fillStyle = rgba(DOT_TONE, 0.55 + 0.45 * settle);
  ctx.beginPath();
  ctx.arc(x, y, beat.size * settle, 0, Math.PI * 2);
  ctx.fill();
  drawBeatRings(ctx, view, beat, age);
  drawEcho(ctx, view, beat, age);
}

function drawHalos(ctx: CanvasRenderingContext2D, halos: readonly number[]): void {
  if (halos.length === 0) {
    return;
  }
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = 'rgba(255, 150, 70, 0.075)';
  ctx.beginPath();
  for (let i = 0; i < halos.length; i += 3) {
    const radius = halos[i + 2]! * 2.6;
    ctx.moveTo(halos[i]! + radius, halos[i + 1]!);
    ctx.arc(halos[i]!, halos[i + 1]!, radius, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.restore();
}

function drawSettled(ctx: CanvasRenderingContext2D, dots: readonly number[]): void {
  if (dots.length === 0) {
    return;
  }
  ctx.fillStyle = rgba(DOT_TONE, 1);
  ctx.beginPath();
  for (let i = 0; i < dots.length; i += 3) {
    const radius = dots[i + 2]!;
    ctx.moveTo(dots[i]! + radius, dots[i + 1]!);
    ctx.arc(dots[i]!, dots[i + 1]!, radius, 0, Math.PI * 2);
  }
  ctx.fill();
}

export function drawBeats(f: Frame, view: EarthView, beats: readonly Beat[]): void {
  const now = f.time;
  const halos: number[] = [];
  const settled: number[] = [];
  for (const beat of beats) {
    const age = now - beat.born;
    if (age < 0) {
      continue;
    }
    const { x, y, visible } = projectEarth([beat.row.lon, beat.row.lat], view);
    if (!visible) {
      continue;
    }
    halos.push(x, y, beat.size);
    if (age > beat.life + SETTLED_FADE) {
      settled.push(x, y, beat.size);
      continue;
    }
    drawFresh(f, view, beat, { age, x, y });
  }
  drawHalos(f.ctx, halos);
  drawSettled(f.ctx, settled);
}

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function starsFor(width: number, height: number): Star[] {
  const key = `${platformEpoch()}|${width}x${height}`;
  if (starField && starField.key === key) {
    return starField.stars;
  }
  const next = seeded(20261230);
  const stars: Star[] = [];
  for (let i = 0; i < STAR_COUNT; i++) {
    stars.push({
      x: next() * width,
      y: next() * height,
      size: 0.45 + next() ** 3 * 1.5,
      bright: 0.06 + next() ** 2.2 * 0.34,
      phase: next() * 6.28,
      rate: 0.6 + next() * 1.2,
    });
  }
  starField = { key, stars };
  return stars;
}

export function drawStars(f: Frame, alpha: number): void {
  const { ctx } = f;
  const buckets: Star[][] = Array.from({ length: STAR_BUCKETS }, () => []);
  for (const star of starsFor(f.width, f.height)) {
    const twinkle = 0.75 + 0.25 * Math.sin(f.time * star.rate + star.phase);
    const level = Math.min(
      STAR_BUCKETS - 1,
      Math.max(0, Math.floor((alpha * star.bright * twinkle) / STAR_STEP)),
    );
    buckets[level]!.push(star);
  }
  ctx.save();
  for (let i = 0; i < STAR_BUCKETS; i++) {
    const bucket = buckets[i]!;
    if (bucket.length === 0) {
      continue;
    }
    ctx.fillStyle = `rgba(236, 226, 208, ${((i + 0.5) * STAR_STEP).toFixed(3)})`;
    ctx.beginPath();
    for (const star of bucket) {
      ctx.moveTo(star.x + star.size, star.y);
      ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  ctx.restore();
}
