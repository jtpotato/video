/** @layout Value interpolation for numbers, colors, vectors, rects, cameras, and plain objects */

import { type Camera, lerpCamera } from './camera.ts';

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB_COLOR =
  /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/i;

type Rgba = [number, number, number, number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCamera(value: unknown): value is Camera {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.x === 'number' &&
    typeof value.y === 'number' &&
    typeof value.zoom === 'number' &&
    typeof value.rotation === 'number'
  );
}

function parseHex(value: string): Rgba {
  const digits = value.length === 4 ? value.slice(1).replace(/./g, '$&$&') : value.slice(1);
  const number = Number.parseInt(digits, 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255, 1];
}

function parseColor(value: string): Rgba | undefined {
  if (HEX_COLOR.test(value)) {
    return parseHex(value);
  }
  const match = RGB_COLOR.exec(value);
  if (!match) {
    return undefined;
  }
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  return [Number(match[1]), Number(match[2]), Number(match[3]), alpha];
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function formatColor([r, g, b, a]: Rgba): string {
  const alpha = Math.max(0, Math.min(1, a));
  const channels = `${clampChannel(r)}, ${clampChannel(g)}, ${clampChannel(b)}`;
  if (alpha >= 1) {
    return `rgb(${channels})`;
  }
  return `rgba(${channels}, ${Number(alpha.toFixed(4))})`;
}

function mixStrings(a: string, b: string, t: number): string {
  const from = parseColor(a);
  const to = parseColor(b);
  if (from && to) {
    return formatColor([
      from[0] + (to[0] - from[0]) * t,
      from[1] + (to[1] - from[1]) * t,
      from[2] + (to[2] - from[2]) * t,
      from[3] + (to[3] - from[3]) * t,
    ]);
  }
  return t < 1 ? a : b;
}

function mixArrays(a: unknown[], b: unknown[], t: number): unknown {
  if (a.length !== b.length) {
    return t < 1 ? a : b;
  }
  return a.map((item, index) => mixPair(item, b[index], t));
}

function mixObject(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  t: number,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(key in a)) {
      result[key] = b[key];
    } else if (!(key in b)) {
      result[key] = a[key];
    } else {
      result[key] = mixPair(a[key], b[key], t);
    }
  }
  return result;
}

function mixPair(a: unknown, b: unknown, t: number): unknown {
  const kind = pairKind(a, b);
  if (kind === 'number') {
    return (a as number) + ((b as number) - (a as number)) * t;
  }
  if (kind === 'string') {
    return mixStrings(a as string, b as string, t);
  }
  if (kind === 'array') {
    return mixArrays(a as unknown[], b as unknown[], t);
  }
  if (kind === 'camera') {
    return lerpCamera(a as Camera, b as Camera, t);
  }
  if (kind === 'object') {
    return mixObject(a as Record<string, unknown>, b as Record<string, unknown>, t);
  }
  return t < 1 ? a : b;
}

function valueKind(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'string') {
    return typeof value;
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  if (isCamera(value)) {
    return 'camera';
  }
  if (isRecord(value)) {
    return 'object';
  }
  return 'other';
}

function pairKind(a: unknown, b: unknown): string {
  const kind = valueKind(a);
  return kind === valueKind(b) ? kind : 'other';
}

/**
 * Interpolate two values by `t` (0..1): numbers, `#hex`/`rgb()`/`rgba()` colors,
 * `Vec2`/`Vec3`, rect tuples, arrays of points, `Camera` (geometric zoom), and plain
 * objects (recursive). Anything else steps from `a` to `b` at `t >= 1`.
 *
 * @param a Start value.
 * @param b End value.
 * @param t Interpolation factor (may overshoot for spring easing).
 */
export function mixValue<T>(a: T, b: T, t: number): T {
  return mixPair(a, b, t) as T;
}
