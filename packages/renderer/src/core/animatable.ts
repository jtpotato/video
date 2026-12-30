/** @layout Declarative animatable values: progress, keys, spring, and mix tracks */

import { type Easing, MOTION_EASE, tween } from './animation.ts';
import type { Frame } from './frame.ts';
import { mixValue } from './interpolate.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

const TRACK_REFS = Symbol.for('video.track.refs');

/** Unique marker key branding `ValueTrack` objects. */
export const VALUE_TRACK: unique symbol = Symbol('video.valueTrack');

/** A value that may be literal, computed per frame, or driven by a `ValueTrack`. */
export type Animatable<T, K extends string = string> = T | ((frame: Frame) => T) | ValueTrack<T, K>;

/** A pure, frame-resolved animation track created by `progress()`, `keys()`, `spring()`, or `mix()`. */
export interface ValueTrack<T, K extends string = string> {
  /** Brand identifying value tracks. */
  readonly [VALUE_TRACK]: true;
  /**
   * Resolve the track value at the frame's time; records a time use when `frame.record` is on.
   *
   * @param frame Current frame.
   * @param markers Marker source used to resolve `TimeRef` keys.
   */
  resolve(frame: Frame, markers: MarkerSource): T;
}

/** One keyframe input for `keys()`: compact `[at, value, ease?]` or object form. */
export type KeyframeInput<T, K extends string = string> =
  readonly [at: TimeRef<K>, value: T, ease?: Easing] | { at: TimeRef<K>; value: T; ease?: Easing };

/** Options for `spring()`. */
export interface SpringOptions {
  /** Spring stiffness (default 170). */
  stiffness?: number;
  /** Damping coefficient (default 20). */
  damping?: number;
  /** Oscillator mass (default 1). */
  mass?: number;
  /** Value at the start time (default 0). */
  from?: number;
  /** Resting value after settling (default 1). */
  to?: number;
}

function isValueTrack(value: unknown): value is ValueTrack<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Partial<ValueTrack<unknown>>)[VALUE_TRACK] === true
  );
}

function resolveWithMarkers<T, K extends string>(
  value: Animatable<T, K>,
  frame: Frame,
  markers: MarkerSource,
): T {
  if (isValueTrack(value)) {
    return value.resolve(frame, markers) as T;
  }
  if (typeof value === 'function') {
    return (value as (frame: Frame) => T)(frame);
  }
  return value;
}

/**
 * Resolve an `Animatable` value: tracks resolve at the frame's time, functions are
 * called with the frame, and literals pass through.
 *
 * @param value Animatable value, track, function, or literal.
 * @param frame Current frame.
 */
export function resolveAnimatable<T, K extends string = string>(
  value: Animatable<T, K>,
  frame: Frame,
): T {
  return resolveWithMarkers(value, frame, frame.markers);
}

function makeTrack<T, K extends string>(
  resolve: ValueTrack<T, K>['resolve'],
  refs: readonly TimeRef[] = [],
): ValueTrack<T, K> {
  const track: ValueTrack<T, K> = { [VALUE_TRACK]: true, resolve };
  Object.defineProperty(track, TRACK_REFS, { value: refs, enumerable: false });
  return track;
}

function refsOf(value: unknown): readonly TimeRef[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const refs = (value as Record<symbol, unknown>)[TRACK_REFS];
  return Array.isArray(refs) ? (refs as TimeRef[]) : [];
}

/**
 * Eased 0..1 progress starting at `start` and lasting `duration` seconds.
 * Records a `'tween'` time use when the frame is recording, matching `f.tween()`.
 *
 * @param start Start time: seconds, marker name, or `[name, offset]`.
 * @param duration Duration in seconds.
 * @param ease Easing function (default `MOTION_EASE` = `easeInOutCubic`).
 */
export function progress<K extends string = string>(
  start: TimeRef<K>,
  duration: number,
  ease?: Easing,
): ValueTrack<number, K> {
  return makeTrack(
    (frame, markers) => {
      const at = resolveMarkerTime(start, markers);
      frame.recordTimeUse({ kind: 'tween', ref: start, start: at, end: at + duration });
      return tween(frame.time, at, duration, ease ?? MOTION_EASE);
    },
    [start],
  );
}

interface ResolvedKey<T> {
  at: number;
  ref: TimeRef;
  value: T;
  ease?: Easing;
}

function normalizeKey<T, K extends string>(
  input: KeyframeInput<T, K>,
): { at: TimeRef<K>; value: T; ease?: Easing } {
  if (Array.isArray(input)) {
    return { at: input[0], value: input[1], ease: input[2] };
  }
  return input as { at: TimeRef<K>; value: T; ease?: Easing };
}

function resolveKey<T, K extends string>(
  input: KeyframeInput<T, K>,
  frame: Frame,
  markers: MarkerSource,
): ResolvedKey<T> {
  const key = normalizeKey(input);
  const at = resolveMarkerTime(key.at, markers);
  return { at, ref: key.at, value: key.value, ease: key.ease };
}

function recordKeyUses<T>(keys: readonly ResolvedKey<T>[], frame: Frame): void {
  keys.forEach((key, index) => {
    const next = keys[index + 1];
    frame.recordTimeUse({
      kind: 'tween',
      ref: key.ref,
      start: key.at,
      ...(next === undefined ? {} : { end: next.at }),
    });
  });
}

function evaluateKeys<T>(time: number, keys: readonly ResolvedKey<T>[], ease: Easing): T {
  if (time <= keys[0]!.at) {
    return keys[0]!.value;
  }
  for (let index = 1; index < keys.length; index++) {
    const prev = keys[index - 1]!;
    const next = keys[index]!;
    if (time <= next.at) {
      const k = tween(time, prev.at, next.at - prev.at, next.ease ?? ease);
      return mixValue(prev.value, next.value, k);
    }
  }
  return keys[keys.length - 1]!.value;
}

/**
 * Keyframed value track: frames sort by resolved time, clamp before the first and
 * after the last key, and each key's `ease` eases into that key from the previous one.
 *
 * @param frames Keyframes as `[at, value, ease?]` tuples or `{ at, value, ease? }` objects.
 * @param options Default easing for keys that omit `ease` (default `MOTION_EASE`).
 */
export function keys<T, K extends string = string>(
  frames: readonly KeyframeInput<T, K>[],
  options: { ease?: Easing } = {},
): ValueTrack<T, K> {
  if (frames.length === 0) {
    throw new Error('keys() needs at least one keyframe');
  }
  const defaultEase = options.ease ?? MOTION_EASE;
  const refs = frames.map((input) => normalizeKey(input).at);
  return makeTrack((frame, markers) => {
    const resolved = frames
      .map((input) => resolveKey(input, frame, markers))
      .sort((a, b) => a.at - b.at);
    recordKeyUses(resolved, frame);
    return evaluateKeys(frame.time, resolved, defaultEase);
  }, refs);
}

function dampedUnder(t: number, omega: number, zeta: number): number {
  const decay = Math.exp(-zeta * omega * t);
  const damped = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - decay * (Math.cos(damped * t) + ((zeta * omega) / damped) * Math.sin(damped * t));
}

function dampedCritical(t: number, omega: number): number {
  return 1 - Math.exp(-omega * t) * (1 + omega * t);
}

function dampedOver(t: number, omega: number, zeta: number): number {
  const root = omega * Math.sqrt(zeta * zeta - 1);
  const r1 = -omega * zeta + root;
  const r2 = -omega * zeta - root;
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
}

function springValue(t: number, omega: number, zeta: number): number {
  if (t <= 0) {
    return 0;
  }
  if (zeta === 0) {
    return 1 - Math.cos(omega * t);
  }
  if (Math.abs(zeta - 1) < 1e-6) {
    return dampedCritical(t, omega);
  }
  if (zeta < 1) {
    return dampedUnder(t, omega, zeta);
  }
  return dampedOver(t, omega, zeta);
}

function springSettleTime(omega: number, zeta: number): number {
  if (zeta <= 0) {
    return Infinity;
  }
  const rate = zeta < 1 ? zeta * omega : omega * (zeta - Math.sqrt(zeta * zeta - 1));
  return Math.log(1e4) / Math.max(1e-9, rate);
}

function springState(options: SpringOptions): {
  omega: number;
  zeta: number;
  from: number;
  to: number;
  settle: number;
} {
  const stiffness = options.stiffness ?? 170;
  const damping = options.damping ?? 20;
  const mass = options.mass ?? 1;
  const omega = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  return {
    omega,
    zeta,
    from: options.from ?? 0,
    to: options.to ?? 1,
    settle: springSettleTime(omega, zeta),
  };
}

/**
 * Closed-form damped spring from `from` (default 0) to `to` (default 1) starting at
 * `start`. Underdamped springs overshoot; after settling the value clamps to `to`.
 * Pure function of frame time (no integration state).
 *
 * @param start Start time: seconds, marker name, or `[name, offset]`.
 * @param options Stiffness, damping, mass, and start/end values.
 */
export function spring<K extends string = string>(
  start: TimeRef<K>,
  options: SpringOptions = {},
): ValueTrack<number, K> {
  const state = springState(options);
  return makeTrack(
    (frame, markers) => {
      const at = resolveMarkerTime(start, markers);
      frame.recordTimeUse({
        kind: 'tween',
        ref: start,
        start: at,
        ...(Number.isFinite(state.settle) ? { end: at + state.settle } : {}),
      });
      const elapsed = frame.time - at;
      if (elapsed <= 0) {
        return state.from;
      }
      if (elapsed >= state.settle) {
        return state.to;
      }
      const value = springValue(elapsed, state.omega, state.zeta);
      return state.from + (state.to - state.from) * value;
    },
    [start],
  );
}

/**
 * Interpolate between two values driven by an animatable progress (number, function,
 * or track). Values interpolate through `mixValue()`.
 *
 * @param a Start value.
 * @param b End value.
 * @param t Progress 0..1 (literal, function, or value track).
 */
export function mix<T, K extends string = string>(
  a: T,
  b: T,
  t: Animatable<number, K>,
): ValueTrack<T, K> {
  return makeTrack((frame, markers) => {
    const amount = resolveWithMarkers(t, frame, markers);
    return mixValue(a, b, amount);
  }, refsOf(t));
}
