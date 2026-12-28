/** @layout Deterministic point-cloud element recreating the legacy PointCloud */

import { clamp01 } from '@video/renderer';
import type { Frame } from '@video/renderer';

import { at } from './helpers';

export interface CloudOptions {
  label: string;
  color: string;
  x: number;
  y: number;
  show: number;
  seed: number;
  radius?: number;
}

interface CloudDot {
  dx: number;
  dy: number;
  size: number;
  shade: number;
}

const DOT_COUNT = 96;
const dotsBySeed = new Map<string, CloudDot[]>();

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeDots(seed: number, radius: number): CloudDot[] {
  const rand = mulberry32(seed);
  const dots: CloudDot[] = [];
  for (let index = 0; index < DOT_COUNT; index += 1) {
    const angle = rand() * Math.PI * 2;
    const spread = radius * Math.sqrt(0.06 + 0.94 * rand());
    dots.push({
      dx: Math.cos(angle) * spread,
      dy: Math.sin(angle) * spread,
      size: 2.5 + rand() * 3.5,
      shade: 0.45 + rand() * 0.55,
    });
  }
  return dots;
}

function dotsFor(seed: number, radius: number): CloudDot[] {
  const key = `${seed}:${radius}`;
  const cached = dotsBySeed.get(key);
  if (cached) {
    return cached;
  }
  const dots = makeDots(seed, radius);
  dotsBySeed.set(key, dots);
  return dots;
}

/** Draw a coloured cloud of dots with its label underneath. */
export function drawCloud(f: Frame, options: CloudOptions): void {
  const visible = clamp01(options.show);
  if (visible <= 0) {
    return;
  }
  const radius = options.radius ?? 200;
  const [cx, cy] = at(options.x, options.y);
  for (const dot of dotsFor(options.seed, radius)) {
    f.circle([cx + dot.dx, cy + dot.dy], dot.size * (0.5 + 0.5 * visible), {
      fill: options.color,
      alpha: dot.shade * visible,
    });
  }
  f.text(options.label, cx, cy + radius + 52, {
    size: 56,
    color: options.color,
    alpha: visible,
  });
}
