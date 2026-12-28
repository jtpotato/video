/** @layout Shared coords, colors, easing, and drawing helpers for the genshin-visions port */

import { clamp01, easeInOutCubic, tween } from '@video/renderer';
import type { Frame, Vec2 } from '@video/renderer';

export const WIDTH = 1920;
export const HEIGHT = 1080;

export const THEME = { background: '#000000', foreground: '#ffffff' } as const;

export const genshinColors = {
  pyro: '#ff0000',
  hydro: '#0000ff',
  anemo: '#00ddaa',
  electro: '#aa00ff',
  dendro: '#00aa00',
  cryo: '#00aaff',
  geo: '#ffaa00',
} as const;

/** Convert Motion Canvas center-origin coordinates into frame pixels. */
export function at(x: number, y: number): Vec2 {
  return [WIDTH / 2 + x, HEIGHT / 2 + y];
}

export function mixPoint(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function parseHex(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function mixColor(from: string, to: string, t: number): string {
  const a = parseHex(from);
  const b = parseHex(to);
  const k = clamp01(t);
  const channel = (index: number): number => Math.round(a[index]! + (b[index]! - a[index]!) * k);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

export interface PositionMove {
  at: number;
  to: Vec2;
  duration?: number;
}

/** Follow a chain of eased position moves, holding the last reached position between them. */
export function steppedPosition(time: number, initial: Vec2, moves: readonly PositionMove[]): Vec2 {
  let current = initial;
  for (const move of moves) {
    if (time <= move.at) {
      return current;
    }
    const progress = tween(time, move.at, move.duration ?? 1, easeInOutCubic);
    current = mixPoint(current, move.to, progress);
  }
  return current;
}

export interface EnterState {
  alpha: number;
  dy: number;
}

/** Fade-and-rise entrance, matching fadeInFrom('bottom'). */
export function enter(f: Frame, start: number, duration = 0.4, distance = 60): EnterState {
  const progress = f.tween(start, duration);
  return { alpha: progress, dy: (1 - progress) * distance };
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function segmentEnd(points: readonly Vec2[], target: number): Vec2 | undefined {
  let remaining = target;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const length = distance(a, b);
    if (remaining < length) {
      return mixPoint(a, b, length === 0 ? 0 : remaining / length);
    }
    remaining -= length;
  }
  return undefined;
}

function totalLength(points: readonly Vec2[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += distance(points[index - 1]!, points[index]!);
  }
  return total;
}

function prefixPoints(points: readonly Vec2[], target: number): Vec2[] {
  const out: Vec2[] = [];
  let walked = 0;
  for (const point of points) {
    if (out.length > 0) {
      walked += distance(out[out.length - 1]!, point);
    }
    if (walked > target) {
      break;
    }
    out.push(point);
  }
  const tip = segmentEnd(points, target);
  if (tip && out.length > 0) {
    out.push(tip);
  }
  return out;
}

/** Clip an open polyline to the first `progress` fraction of its arc length. */
export function slicePolyline(points: readonly Vec2[], progress: number): Vec2[] {
  const p = clamp01(progress);
  if (p <= 0 || points.length === 0) {
    return [];
  }
  if (p >= 1) {
    return [...points];
  }
  return prefixPoints(points, totalLength(points) * p);
}
