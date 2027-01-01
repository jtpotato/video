/** @layout focusOn camera push helper with staggered label reveal windows */

import { clamp01, easeOutCubic, type Easing, MOTION_EASE, tween } from '../core/animation.ts';
import {
  type Camera,
  type CameraKey,
  cameraKeyframes,
  type CameraValue,
  type Size,
} from '../core/camera.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../core/timeline.ts';
import type { DesignSystem } from '../design/types.ts';
import { type LonLat, lonLatToWorld } from '../map/projection.ts';

const DEFAULT_ZOOM = 480;
const DEFAULT_DURATION = 0.9;
const DEFAULT_OVERVIEW_DIVISOR = 10;
const DEFAULT_LABEL_STAGGER = 0.04;
const DEFAULT_LABEL_DURATION = 0.12;
const DEFAULT_LABEL_LEAD = 0.7;
const DEFAULT_VIEWPORT: Size = { width: 1920, height: 1080 };

export type FocusLabelInput =
  | LonLat
  | {
      readonly at: LonLat;
      readonly delay?: number;
    };

export interface FocusOnOptions {
  readonly at: TimeRef;
  readonly target: LonLat;
  readonly zoom?: number;
  readonly duration?: number;
  readonly overview?: CameraValue;
  readonly padding?: number;
  readonly rotation?: number;
  readonly ease?: Easing | string;
  readonly design?: DesignSystem;
  readonly markers?: MarkerSource;
  readonly viewport?: Size;
  readonly labels?: readonly FocusLabelInput[];
  readonly labelStagger?: number;
  readonly labelDuration?: number;
  readonly labelLead?: number;
  readonly labelDelay?: number;
}

export interface FocusLabelReveal {
  readonly at: LonLat;
  readonly index: number;
  readonly start: number;
  readonly end: number;
  progress(time: number): number;
  alpha(time: number): number;
}

export interface FocusOnResult {
  readonly keys: CameraKey[];
  readonly labels: readonly FocusLabelReveal[];
  readonly start: number;
  readonly end: number;
  cameraAt(time: number): Camera;
}

function easeOf(options: FocusOnOptions): Easing {
  const ease = options.ease;
  if (typeof ease === 'function') {
    return ease;
  }
  const design = options.design;
  if (typeof ease === 'string' && design !== undefined) {
    const key = ease.replace(/^ease\./, '') as keyof DesignSystem['motion']['ease'];
    const resolved = design.motion.ease[key];
    if (resolved !== undefined) {
      return resolved;
    }
  }
  return design?.motion.ease.camera ?? MOTION_EASE;
}

function overviewValue(options: FocusOnOptions, x: number, y: number): CameraValue {
  const overview = options.overview;
  if (overview === undefined) {
    const zoom = (options.zoom ?? DEFAULT_ZOOM) / DEFAULT_OVERVIEW_DIVISOR;
    return { x, y, zoom, rotation: options.rotation ?? 0 };
  }
  if (Array.isArray(overview)) {
    return options.padding === undefined
      ? overview
      : [overview[0], overview[1], overview[2], overview[3], options.padding];
  }
  if ('west' in overview) {
    return options.padding === undefined ? overview : { ...overview, padding: options.padding };
  }
  return overview;
}

function closeValue(options: FocusOnOptions, x: number, y: number): CameraValue {
  return {
    x,
    y,
    zoom: options.zoom ?? DEFAULT_ZOOM,
    rotation: options.rotation ?? 0,
  };
}

function labelPosition(input: FocusLabelInput): LonLat {
  return Array.isArray(input) ? input : input.at;
}

function labelDelayOf(input: FocusLabelInput): number {
  return Array.isArray(input) ? 0 : (input.delay ?? 0);
}

interface LabelTiming {
  readonly base: number;
  readonly stagger: number;
  readonly duration: number;
  readonly ease: Easing;
}

function revealLabel(input: FocusLabelInput, index: number, timing: LabelTiming): FocusLabelReveal {
  const start = timing.base + index * timing.stagger + labelDelayOf(input);
  const end = start + timing.duration;
  return {
    at: labelPosition(input),
    index,
    start,
    end,
    progress: (time: number) => tween(time, start, timing.duration, timing.ease),
    alpha: (time: number) => clamp01(tween(time, start, timing.duration, timing.ease)),
  };
}

function labelTiming(options: FocusOnOptions, start: number, duration: number): LabelTiming {
  const lead = options.labelLead ?? DEFAULT_LABEL_LEAD;
  return {
    base: start + duration * lead + (options.labelDelay ?? 0),
    stagger: options.labelStagger ?? DEFAULT_LABEL_STAGGER,
    duration: options.labelDuration ?? DEFAULT_LABEL_DURATION,
    ease: options.design?.motion.ease.reveal ?? easeOutCubic,
  };
}

function buildLabels(options: FocusOnOptions, start: number, duration: number): FocusLabelReveal[] {
  const timing = labelTiming(options, start, duration);
  return (options.labels ?? []).map((input, index) => revealLabel(input, index, timing));
}

export function focusOn(options: FocusOnOptions): FocusOnResult {
  const ease = easeOf(options);
  const start = resolveMarkerTime(options.at, options.markers);
  const duration = options.duration ?? DEFAULT_DURATION;
  const end = start + duration;
  const [x, y] = lonLatToWorld(options.target);
  const keys: CameraKey[] = [
    [start, overviewValue(options, x, y), ease],
    [end, closeValue(options, x, y), ease],
  ];
  const labels = buildLabels(options, start, duration);
  const viewport = options.viewport ?? DEFAULT_VIEWPORT;
  return {
    keys,
    labels,
    start,
    end,
    cameraAt: (time: number) => cameraKeyframes(time, keys, ease, viewport),
  };
}
