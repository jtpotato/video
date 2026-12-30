/** @layout Easing functions, tweens, fades, staggers, pulses, and vector helpers */

import type { Size, Vec2 } from './camera.ts';
import type { TimeRef } from './timeline.ts';

/** Easing functions map a linear 0..1 progress to an eased 0..1 progress. */
export type Easing = (t: number) => number;

/** Linear easing (identity). */
export const linear: Easing = (t) => t;
/** Quadratic ease-in. */
export const easeInQuad: Easing = (t) => t * t;
/** Quadratic ease-out. */
export const easeOutQuad: Easing = (t) => 1 - (1 - t) * (1 - t);
/** Quadratic ease-in-out. */
export const easeInOutQuad: Easing = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/** Cubic ease-in. */
export const easeInCubic: Easing = (t) => t ** 3;
/** Cubic ease-out. */
export const easeOutCubic: Easing = (t) => 1 - (1 - t) ** 3;
/** Cubic ease-in-out (default for tweens and camera moves). */
export const easeInOutCubic: Easing = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
/** Quartic ease-out. */
export const easeOutQuart: Easing = (t) => 1 - (1 - t) ** 4;
/** Quintic ease-in-out. */
export const easeInOutQuint: Easing = (t) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2);
/** Back ease-out with slight overshoot. */
export const easeOutBack: Easing = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};
/** Smoothstep (cubic Hermite) easing. */
export const smoothstep: Easing = (t) => t * t * (3 - 2 * t);

/** Default easing for movement/travel/interpolation (`easeInOutCubic`). */
export const MOTION_EASE: Easing = easeInOutCubic;
/** Default easing for opacity/appearance fades and staggers (`easeOutCubic`). */
export const FADE_EASE: Easing = easeOutCubic;

/** Clamp a number to the 0..1 range. */
export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Linearly interpolate from `a` to `b` by `t`. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Eased 0..1 progress of an animation starting at `start` and lasting `duration`.
 * Pure function of `time` so any frame can be rendered in isolation.
 *
 * @param time Current time in seconds.
 * @param start Start time in seconds.
 * @param duration Duration in seconds.
 * @param ease Easing function (default `MOTION_EASE` = `easeInOutCubic`).
 */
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

/** Options for `animate()`. */
export interface AnimateOptions {
  /** Start value. */
  from: number;
  /** End value. */
  to: number;
  /** Start time in seconds. */
  start: number;
  /** Duration in seconds. */
  duration: number;
  /** Easing function (default `MOTION_EASE` = `easeInOutCubic`). */
  ease?: Easing;
}

/** Interpolate a number over a time window. */
export function animate(time: number, options: AnimateOptions): number {
  const ease = options.ease ?? MOTION_EASE;
  return lerp(options.from, options.to, tween(time, options.start, options.duration, ease));
}

/** A value reached at a global time, with optional easing from the previous keyframe. */
export interface Keyframe<T> {
  /** Global time in seconds at which this keyframe is reached. */
  at: number;
  /** Value at this keyframe. */
  value: T;
  /** Easing used to travel from the previous keyframe into this one. */
  ease?: Easing;
}

/** Interpolate through numeric keyframes. */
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

/** Options for `fadeWindow()`. */
export interface FadeWindowOptions {
  /** Time when the fade-in starts (seconds). */
  inAt: number;
  /** Fade-in duration in seconds. */
  inDuration: number;
  /** Time when the fade-out starts (seconds). */
  outAt: number;
  /** Fade-out duration in seconds. */
  outDuration: number;
  /** Easing function (default `FADE_EASE` = `easeOutCubic`). */
  ease?: Easing;
}

/** Opacity that fades in over `inDuration` and fades out starting at `outAt`. */
export function fadeWindow(time: number, options: FadeWindowOptions): number {
  const ease = options.ease ?? FADE_EASE;
  const fadeIn = tween(time, options.inAt, options.inDuration, ease);
  const fadeOut = 1 - tween(time, options.outAt, options.outDuration, ease);
  return clamp01(Math.min(fadeIn, fadeOut));
}

/** Options for `stagger()`. */
export interface StaggerOptions {
  /** Zero-based item index. */
  index: number;
  /** Start time of the first item in seconds. */
  start: number;
  /** Delay between consecutive items in seconds. */
  step: number;
  /** Duration of each item's animation in seconds. */
  duration: number;
  /** Easing function (default `FADE_EASE` = `easeOutCubic`). */
  ease?: Easing;
}

/** Eased 0..1 progress for the `index`-th item in a staggered list. */
export function stagger(time: number, options: StaggerOptions): number {
  const ease = options.ease ?? FADE_EASE;
  return tween(time, options.start + options.index * options.step, options.duration, ease);
}

/** Repeating 0..1 pulse at a fixed period (seconds). */
export function pulse(time: number, period: number): number {
  return (time % period) / period;
}

/**
 * Screen-space point offset from the viewport center (Motion Canvas-style coordinates).
 *
 * @param dx Horizontal offset from center in pixels.
 * @param dy Vertical offset from center in pixels.
 * @param size Viewport size in pixels (default 1920×1080).
 */
export function fromCenter(
  dx: number,
  dy: number,
  size: Size = { width: 1920, height: 1080 },
): Vec2 {
  return [size.width / 2 + dx, size.height / 2 + dy];
}

/**
 * Linear interpolation between two points.
 *
 * @param a Start point `[x, y]`.
 * @param b End point `[x, y]`.
 * @param t Interpolation factor 0..1.
 */
export function mixPoint(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function parseHexColor(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * Interpolate between two `#rrggbb` colors in sRGB.
 *
 * @param from Start color as `#rrggbb`.
 * @param to End color as `#rrggbb`.
 * @param t Interpolation factor 0..1.
 */
export function mixColor(from: string, to: string, t: number): string {
  const a = parseHexColor(from);
  const b = parseHexColor(to);
  const k = clamp01(t);
  const channel = (index: number): number => Math.round(a[index]! + (b[index]! - a[index]!) * k);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

/** One eased move to a target point in `keyframesPoint()`. */
export interface PositionMove {
  /** Global time in seconds at which the move starts. */
  at: number;
  /** Target point `[x, y]`. */
  to: Vec2;
  /** Move duration in seconds (default 1). */
  duration?: number;
  /** Easing function (default `MOTION_EASE` = `easeInOutCubic`). */
  ease?: Easing;
}

/**
 * Follow a chain of eased moves from an initial point, holding the last reached point
 * between moves.
 *
 * @param time Current time in seconds.
 * @param initial Starting point `[x, y]`.
 * @param moves Moves in time order.
 */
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

/** Options for `Frame.enter()`. */
export interface EnterOptions {
  /** Entrance duration in seconds (default 0.4). */
  duration?: number;
  /** Fade-out start time: seconds, marker name, or `[name, offset]`; omit to stay visible. */
  out?: TimeRef;
  /** Fade-out duration in seconds (default 0.4). */
  outDuration?: number;
  /** Rise distance in pixels during the entrance (default 60). */
  rise?: number;
}

/** State returned by `Frame.enter()`: opacity plus the pixel offset to add to the anchor. */
export interface EnterState {
  /** Opacity in 0..1. */
  alpha: number;
  /** Downward pixel offset (0 once the entrance finishes). */
  dy: number;
}
