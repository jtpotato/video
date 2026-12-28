/** @layout Easing functions, tweens, fades, staggers, and pulses */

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
 * @param ease Easing function (default `easeInOutCubic`).
 */
export function tween(
  time: number,
  start: number,
  duration: number,
  ease: Easing = easeInOutCubic,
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
  /** Easing function (default `easeInOutCubic`). */
  ease?: Easing;
}

/** Interpolate a number over a time window. */
export function animate(time: number, options: AnimateOptions): number {
  const ease = options.ease ?? easeInOutCubic;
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
      const k = tween(time, prev.at, next.at - prev.at, next.ease ?? easeInOutCubic);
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
  /** Easing function (default `easeOutCubic`). */
  ease?: Easing;
}

/** Opacity that fades in over `inDuration` and fades out starting at `outAt`. */
export function fadeWindow(time: number, options: FadeWindowOptions): number {
  const ease = options.ease ?? easeOutCubic;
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
  /** Easing function (default `easeOutCubic`). */
  ease?: Easing;
}

/** Eased 0..1 progress for the `index`-th item in a staggered list. */
export function stagger(time: number, options: StaggerOptions): number {
  const ease = options.ease ?? easeOutCubic;
  return tween(time, options.start + options.index * options.step, options.duration, ease);
}

/** Repeating 0..1 pulse at a fixed period (seconds). */
export function pulse(time: number, period: number): number {
  return (time % period) / period;
}
