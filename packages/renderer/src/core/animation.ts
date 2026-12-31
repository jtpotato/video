/** @layout Easing functions, tweens, fades, staggers, pulses, and vector helpers */

import type { Size, Vec2 } from './camera.ts';
import { NAMED_COLORS } from './color-names.ts';
import type { TimeRef } from './timeline.ts';

export type Easing = (t: number) => number;

export const linear: Easing = (t) => t;
export const easeInQuad: Easing = (t) => t * t;
export const easeOutQuad: Easing = (t) => 1 - (1 - t) * (1 - t);
export const easeInOutQuad: Easing = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
export const easeInCubic: Easing = (t) => t ** 3;
export const easeOutCubic: Easing = (t) => 1 - (1 - t) ** 3;
export const easeInOutCubic: Easing = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
export const easeOutQuart: Easing = (t) => 1 - (1 - t) ** 4;
export const easeInOutQuint: Easing = (t) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2);
export const easeOutBack: Easing = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};
export const smoothstep: Easing = (t) => t * t * (3 - 2 * t);

export const MOTION_EASE: Easing = easeInOutCubic;
export const FADE_EASE: Easing = easeOutCubic;

export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number): number => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number): number => ((ay * t + by) * t + cy) * t;
  return (x) => {
    let low = 0;
    let high = 1;
    let t = x;
    for (let i = 0; i < 14; i += 1) {
      if (Math.abs(sampleX(t) - x) < 1e-4) {
        break;
      }
      if (sampleX(t) < x) {
        low = t;
      } else {
        high = t;
      }
      t = (low + high) / 2;
    }
    return sampleY(t);
  };
}

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function tween(
  time: number,
  start: number,
  duration: number,
  ease: Easing = MOTION_EASE,
): number {
  if (duration <= 0) {
    return time >= start ? 1 : 0;
  }
  return ease(clamp01((time - start) / duration));
}

export interface AnimateOptions {
  from: number;
  to: number;
  start: number;
  duration: number;
  ease?: Easing;
}

export function animate(time: number, options: AnimateOptions): number {
  const ease = options.ease ?? MOTION_EASE;
  return lerp(options.from, options.to, tween(time, options.start, options.duration, ease));
}

export interface Keyframe<T> {
  at: number;
  value: T;
  ease?: Easing;
}

export function keyframes(time: number, frames: Keyframe<number>[]): number {
  if (frames.length === 0) {
    return 0;
  }
  const sorted = [...frames].sort((a, b) => a.at - b.at);
  if (time <= sorted[0]!.at) {
    return sorted[0]!.value;
  }
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const next = sorted[i]!;
    if (time <= next.at) {
      const k = tween(time, prev.at, next.at - prev.at, next.ease ?? MOTION_EASE);
      return lerp(prev.value, next.value, k);
    }
  }
  return sorted[sorted.length - 1]!.value;
}

export interface FadeWindowOptions {
  inAt: number;
  inDuration: number;
  outAt: number;
  outDuration: number;
  ease?: Easing;
}

export function fadeWindow(time: number, options: FadeWindowOptions): number {
  const ease = options.ease ?? FADE_EASE;
  const fadeIn = tween(time, options.inAt, options.inDuration, ease);
  const fadeOut = 1 - tween(time, options.outAt, options.outDuration, ease);
  return clamp01(Math.min(fadeIn, fadeOut));
}

export interface StaggerOptions {
  index: number;
  start: number;
  step: number;
  duration: number;
  ease?: Easing;
}

export function stagger(time: number, options: StaggerOptions): number {
  const ease = options.ease ?? FADE_EASE;
  return tween(time, options.start + options.index * options.step, options.duration, ease);
}

export function pulse(time: number, period: number): number {
  return (time % period) / period;
}

export function fromCenter(
  dx: number,
  dy: number,
  size: Size = { width: 1920, height: 1080 },
): Vec2 {
  return [size.width / 2 + dx, size.height / 2 + dy];
}

export function mixPoint(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

type Rgba = [number, number, number, number];

const HEX_COLOR = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION_COLOR = /^(rgba?|hsla?)\((.+)\)$/i;

function parseHexDigits(digits: string): Rgba {
  const expand = (index: number): number => Number.parseInt(digits[index]! + digits[index]!, 16);
  if (digits.length === 3 || digits.length === 4) {
    return [expand(0), expand(1), expand(2), digits.length === 4 ? expand(3) / 255 : 1];
  }
  const channel = (index: number): number =>
    Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16);
  return [channel(0), channel(1), channel(2), digits.length === 8 ? channel(3) / 255 : 1];
}

function parseAlphaPart(part: string): number {
  const value = Number.parseFloat(part);
  return part.endsWith('%') ? value / 100 : value;
}

function splitChannels(body: string): string[] | undefined {
  const parts = body.split(/[,/\s]+/).filter(Boolean);
  return parts.length === 3 || parts.length === 4 ? parts : undefined;
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, value));
}

function parseRgbBody(parts: string[]): Rgba {
  const channel = (part: string): number =>
    part.endsWith('%') ? (Number.parseFloat(part) / 100) * 255 : Number.parseFloat(part);
  const alpha = parts[3] === undefined ? 1 : parseAlphaPart(parts[3]);
  return [
    clampByte(channel(parts[0]!)),
    clampByte(channel(parts[1]!)),
    clampByte(channel(parts[2]!)),
    clamp01(alpha),
  ];
}

function hueChannel(p: number, q: number, t: number): number {
  let x = t;
  if (x < 0) {
    x += 1;
  }
  if (x > 1) {
    x -= 1;
  }
  if (x < 1 / 6) {
    return p + (q - p) * 6 * x;
  }
  if (x < 1 / 2) {
    return q;
  }
  if (x < 2 / 3) {
    return p + (q - p) * (2 / 3 - x) * 6;
  }
  return p;
}

function parseHslBody(parts: string[]): Rgba {
  const hue = (((Number.parseFloat(parts[0]!) % 360) + 360) % 360) / 360;
  const saturation = clamp01(Number.parseFloat(parts[1]!) / 100);
  const lightness = clamp01(Number.parseFloat(parts[2]!) / 100);
  const alpha = clamp01(parts[3] === undefined ? 1 : parseAlphaPart(parts[3]));
  if (saturation <= 0) {
    const grey = lightness * 255;
    return [grey, grey, grey, alpha];
  }
  const q =
    lightness < 0.5
      ? lightness * (1 + saturation)
      : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  return [
    hueChannel(p, q, hue + 1 / 3) * 255,
    hueChannel(p, q, hue) * 255,
    hueChannel(p, q, hue - 1 / 3) * 255,
    alpha,
  ];
}

function parseFunctionColor(fn: RegExpExecArray): Rgba | undefined {
  const parts = splitChannels(fn[2]!);
  if (parts === undefined) {
    return undefined;
  }
  const parsed = fn[1]!.startsWith('rgb') ? parseRgbBody(parts) : parseHslBody(parts);
  return parsed.every(Number.isFinite) ? parsed : undefined;
}

function parseColorRgba(color: string): Rgba | undefined {
  const value = color.trim().toLowerCase();
  if (value === 'transparent') {
    return [0, 0, 0, 0];
  }
  if (HEX_COLOR.test(value)) {
    return parseHexDigits(value.slice(1));
  }
  const named = NAMED_COLORS.get(value);
  if (named !== undefined) {
    return parseHexDigits(named);
  }
  const fn = FUNCTION_COLOR.exec(value);
  return fn === null ? undefined : parseFunctionColor(fn);
}

export function mixColor(from: string, to: string, t: number): string {
  const a = parseColorRgba(from);
  const b = parseColorRgba(to);
  if (a === undefined || b === undefined) {
    throw new Error(`mixColor() cannot parse colour "${a === undefined ? from : to}"`);
  }
  const k = clamp01(t);
  const channel = (index: number): number => Math.round(a[index]! + (b[index]! - a[index]!) * k);
  if (a[3] >= 1 && b[3] >= 1) {
    return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
  }
  const alpha = Math.round((a[3] + (b[3] - a[3]) * k) * 1000) / 1000;
  return `rgba(${channel(0)}, ${channel(1)}, ${channel(2)}, ${alpha})`;
}

export interface PositionMove {
  at: number;
  to: Vec2;
  duration?: number;
  ease?: Easing;
}

export function keyframesPoint(time: number, initial: Vec2, moves: readonly PositionMove[]): Vec2 {
  let current = initial;
  for (const move of moves) {
    if (time <= move.at) {
      return current;
    }
    const progress = tween(time, move.at, move.duration ?? 1, move.ease ?? MOTION_EASE);
    current = mixPoint(current, move.to, progress);
  }
  return current;
}

export interface EnterOptions {
  duration?: number;
  out?: TimeRef;
  outDuration?: number;
  rise?: number;
}

export interface EnterState {
  alpha: number;
  dy: number;
}
