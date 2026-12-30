/** @layout Camera track and framing helpers: cameraTrack, fit, focus, follow */

import type { Easing } from '../core/animation.ts';
import { clamp01 } from '../core/animation.ts';
import type { Camera, CameraTimedKey, CameraValue, Size } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TimeRef } from '../core/timeline.ts';
import { pointAlongRoute } from '../map/overlay.ts';
import {
  type BBox,
  cameraForSpan,
  type GeoBounds,
  type LonLat,
  validateGeoBounds,
} from '../map/projection.ts';

export type CameraTrackKey<K extends string = string> =
  | {
      at: TimeRef<K>;
      view: CameraValue | Camera | ((frame: Frame) => Camera);
      ease?: Easing;
    }
  | readonly [
      at: TimeRef<K>,
      view: CameraValue | Camera | ((frame: Frame) => Camera),
      ease?: Easing,
    ];

const DEFAULT_VIEWPORT: Size = { width: 1920, height: 1080 };
const DEFAULT_PADDING = 0.1;
const DEFAULT_FOCUS_SPAN = 0.08;
const MIN_SPAN = 1e-4;
const MAX_PADDING = 0.49;

function assertFinite(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`camera ${label} must be a finite number, got ${String(value)}`);
  }
  return value;
}

function assertPositive(value: number, label: string): number {
  assertFinite(value, label);
  if (value <= 0) {
    throw new Error(`camera ${label} must be greater than 0, got ${String(value)}`);
  }
  return Math.max(MIN_SPAN, value);
}

function normalizePadding(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_PADDING;
  }
  assertFinite(value, 'padding');
  if (value > MAX_PADDING) {
    throw new Error(
      `camera padding must leave room for content (0 to ${MAX_PADDING}), got ${String(value)}`,
    );
  }
  return clamp01(value);
}

function normalizeSpan(span: number | readonly [number, number]): number | [number, number] {
  if (typeof span === 'number') {
    return assertPositive(span, 'span');
  }
  return [assertPositive(span[0], 'span longitude'), assertPositive(span[1], 'span latitude')];
}

function assertCenter(center: LonLat, label: string): LonLat {
  return [
    assertFinite(center[0], `${label} longitude`),
    assertFinite(center[1], `${label} latitude`),
  ];
}

interface FramingOptions {
  span?: number | readonly [number, number];
  padding?: number;
  rotation?: number;
  viewport?: Size;
}

function frameCamera(center: LonLat, options: FramingOptions): Camera {
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  const span = normalizeSpan(options.span ?? DEFAULT_FOCUS_SPAN);
  const camera = cameraForSpan(center, span, viewport);
  const factor = Math.max(1e-6, 1 - normalizePadding(options.padding) * 2);
  return {
    ...camera,
    zoom: camera.zoom * factor,
    rotation:
      options.rotation === undefined ? camera.rotation : assertFinite(options.rotation, 'rotation'),
  };
}

type TrackView = CameraValue | Camera | ((frame: Frame) => Camera);

function isTrackTuple<K extends string>(
  key: CameraTrackKey<K>,
): key is readonly [TimeRef<K>, TrackView, Easing?] {
  return Array.isArray(key);
}

function trackKey<K extends string>(key: CameraTrackKey<K>): CameraTimedKey<K> {
  const [at, view, ease] = isTrackTuple(key)
    ? [key[0], key[1], key[2]]
    : [key.at, key.view, key.ease];
  if (typeof view === 'function') {
    throw new Error(
      'cameraTrack() key views must be a camera, partial camera, or bounds; pass follow() or a (frame) => Camera directly as video({ camera })',
    );
  }
  return (
    ease === undefined ? [at, view as CameraValue] : [at, view as CameraValue, ease]
  ) as CameraTimedKey<K>;
}

export function cameraTrack<const K extends string = string>(
  keys: readonly CameraTrackKey<K>[],
): CameraTimedKey<K>[] {
  return keys.map(trackKey);
}

function isTupleBounds(bounds: GeoBounds): bounds is BBox {
  return Array.isArray(bounds);
}

export function fit(
  bounds: GeoBounds,
  padding?: number,
): { west: number; south: number; east: number; north: number; padding: number } {
  const box = validateGeoBounds(bounds, 'fit()');
  const declared = isTupleBounds(bounds) ? bounds[4] : bounds.padding;
  return { ...box, padding: normalizePadding(padding ?? declared) };
}

export interface FocusOptions {
  padding?: number;
  rotation?: number;
  viewport?: Size;
}

export function focus(
  center: LonLat,
  span: number | readonly [number, number],
  options: FocusOptions = {},
): Camera {
  return frameCamera(assertCenter(center, 'focus() center'), { ...options, span });
}

export interface FollowPoint {
  at: (frame: Frame) => LonLat;
  span?: number | readonly [number, number];
}

export type FollowTarget = LonLat | readonly LonLat[] | FollowPoint | ((frame: Frame) => LonLat);

export interface FollowOptions extends FramingOptions {
  progress?: number | ((frame: Frame) => number);
  lookAhead?: number;
  lead?: number;
}

function isLonLat(value: unknown): value is LonLat {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number'
  );
}

function resolveProgress(progress: FollowOptions['progress'], frame: Frame): number {
  const raw = typeof progress === 'function' ? progress(frame) : (progress ?? 1);
  return clamp01(assertFinite(raw, 'follow() progress'));
}

function pathCenter(points: readonly LonLat[], frame: Frame, options: FollowOptions): LonLat {
  if (points.length === 0) {
    throw new Error('follow() needs at least one path point');
  }
  const progress = resolveProgress(options.progress, frame);
  const at = pointAlongRoute(points.slice(), progress);
  const lookAhead = options.lookAhead ?? 0;
  if (lookAhead <= 0) {
    return at;
  }
  const ahead = pointAlongRoute(points.slice(), Math.min(1, progress + lookAhead));
  const lead = options.lead ?? 0.6;
  return [at[0] + (ahead[0] - at[0]) * lead, at[1] + (ahead[1] - at[1]) * lead];
}

function isFollowPoint(target: FollowTarget): target is FollowPoint {
  return typeof target === 'object' && !Array.isArray(target) && 'at' in target;
}

function targetCenter(target: FollowTarget, frame: Frame, options: FollowOptions): LonLat {
  if (typeof target === 'function') {
    return assertCenter(target(frame), 'follow() target');
  }
  if (isLonLat(target)) {
    return assertCenter(target, 'follow() target');
  }
  if (isFollowPoint(target)) {
    return assertCenter(target.at(frame), 'follow() target');
  }
  return assertCenter(pathCenter(target, frame, options), 'follow() target');
}

function targetSpan(target: FollowTarget, options: FollowOptions) {
  return isFollowPoint(target) ? (options.span ?? target.span) : options.span;
}

export function follow(
  target: FollowTarget,
  options: FollowOptions = {},
): (frame: Frame) => Camera {
  const span = targetSpan(target, options);
  return (frame: Frame): Camera =>
    frameCamera(targetCenter(target, frame, options), {
      ...options,
      span,
      viewport: options.viewport ?? frame.size ?? DEFAULT_VIEWPORT,
    });
}
