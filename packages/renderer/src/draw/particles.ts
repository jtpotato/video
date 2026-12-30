/** @layout Seeded particle fields and expanding map ripple rings */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { mulberry32 } from './dots.ts';

const TAU = Math.PI * 2;
const ALPHA_BUCKETS = 12;

export type ParticleShape = 'circle' | 'square';

export interface ParticleField {
  count: number;
  seed: number;
  drift: boolean;
  origin: Vec2;
  bounds: { x: number; y: number; width: number; height: number };
  speed: readonly [number, number];
  gravity: Vec2;
  drag: number;
  life: readonly [number, number];
  size: readonly [number, number];
  colors: readonly string[];
  shape: ParticleShape;
  glow: number;
}

export interface RippleRing {
  at: Vec2;
  radius: number;
  alpha: number;
  color: string;
  width: number;
  glow: number;
}

interface Particle {
  x: number;
  y: number;
  size: number;
  color: string;
  alpha: number;
}

interface ParticleBucket {
  color: string;
  alpha: number;
  particles: Particle[];
}

function randRange(rand: () => number, range: readonly [number, number]): number {
  return range[0] + (range[1] - range[0]) * rand();
}

function wrap(value: number, start: number, span: number): number {
  if (span <= 0) {
    return start;
  }
  return start + ((((value - start) % span) + span) % span);
}

function pickColor(rand: () => number, colors: readonly string[]): string {
  return colors[Math.floor(rand() * colors.length)] ?? '#ffffff';
}

function burstParticle(field: ParticleField, rand: () => number, t: number): Particle | undefined {
  const angle = rand() * TAU;
  const speed = randRange(rand, field.speed);
  const size = randRange(rand, field.size);
  const life = randRange(rand, field.life);
  const color = pickColor(rand, field.colors);
  if (t < 0 || life <= 0 || t > life) {
    return undefined;
  }
  const travel = field.drag > 0 ? (1 - Math.exp(-field.drag * t)) / field.drag : t;
  return {
    x: field.origin[0] + Math.cos(angle) * speed * travel + 0.5 * field.gravity[0] * t * t,
    y: field.origin[1] + Math.sin(angle) * speed * travel + 0.5 * field.gravity[1] * t * t,
    size,
    color,
    alpha: 1 - t / life,
  };
}

function driftParticle(field: ParticleField, rand: () => number, t: number): Particle {
  const { x, y, width, height } = field.bounds;
  const x0 = x + rand() * width;
  const y0 = y + rand() * height;
  const angle = rand() * TAU;
  const speed = randRange(rand, field.speed);
  const size = randRange(rand, field.size);
  const color = pickColor(rand, field.colors);
  const alpha = 0.25 + rand() * 0.5;
  const dx = Math.cos(angle) * speed * t;
  const dy = Math.sin(angle) * speed * t + 0.5 * field.gravity[1] * t * t;
  return {
    x: wrap(x0 + dx, x, width),
    y: wrap(y0 + dy, y, height),
    size,
    color,
    alpha,
  };
}

function collectParticles(frame: Frame, field: ParticleField, start: number): Particle[] {
  const rand = mulberry32(field.seed);
  const t = frame.time - start;
  const particles: Particle[] = [];
  for (let index = 0; index < field.count; index += 1) {
    const particle = field.drift
      ? driftParticle(field, rand, Math.max(0, t))
      : burstParticle(field, rand, t);
    if (particle !== undefined) {
      particles.push(particle);
    }
  }
  return particles;
}

function addShape(ctx: CanvasRenderingContext2D, particle: Particle, shape: ParticleShape): void {
  if (shape === 'square') {
    ctx.rect(
      particle.x - particle.size,
      particle.y - particle.size,
      particle.size * 2,
      particle.size * 2,
    );
    return;
  }
  ctx.moveTo(particle.x + particle.size, particle.y);
  ctx.arc(particle.x, particle.y, particle.size, 0, TAU);
}

function bucketParticles(particles: readonly Particle[]): ParticleBucket[] {
  const buckets = new Map<string, ParticleBucket>();
  for (const particle of particles) {
    const alpha = Math.round(particle.alpha * ALPHA_BUCKETS) / ALPHA_BUCKETS;
    if (alpha <= 0) {
      continue;
    }
    const key = `${particle.color}|${alpha}`;
    const bucket = buckets.get(key) ?? { color: particle.color, alpha, particles: [] };
    bucket.particles.push(particle);
    buckets.set(key, bucket);
  }
  return [...buckets.values()];
}

function fillBuckets(
  ctx: CanvasRenderingContext2D,
  buckets: readonly ParticleBucket[],
  field: ParticleField,
): void {
  const baseAlpha = ctx.globalAlpha;
  for (const bucket of buckets) {
    ctx.globalAlpha = baseAlpha * bucket.alpha;
    ctx.fillStyle = bucket.color;
    if (field.glow > 0) {
      ctx.shadowColor = bucket.color;
      ctx.shadowBlur = field.glow;
    }
    ctx.beginPath();
    for (const particle of bucket.particles) {
      addShape(ctx, particle, field.shape);
    }
    ctx.fill();
  }
  ctx.globalAlpha = baseAlpha;
}

export function drawParticleField(frame: Frame, field: ParticleField, start: number): void {
  const particles = collectParticles(frame, field, start);
  const buckets = bucketParticles(particles);
  if (buckets.length === 0) {
    return;
  }
  const { ctx } = frame;
  ctx.save();
  fillBuckets(ctx, buckets, field);
  ctx.restore();
}

export function drawRippleRing(frame: Frame, ring: RippleRing): void {
  if (ring.radius <= 0 || ring.alpha <= 0.002) {
    return;
  }
  frame.circle(ring.at, ring.radius, {
    stroke: ring.color,
    lineWidth: ring.width,
    alpha: Math.min(1, ring.alpha),
    ...(ring.glow > 0 ? { shadowColor: ring.color, shadowBlur: ring.glow } : {}),
  });
}
