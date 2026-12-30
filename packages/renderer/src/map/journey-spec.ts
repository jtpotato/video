/** @layout Journey spec, timing, and state resolution (pure, no drawing) */

import { clamp01, type Easing, MOTION_EASE } from '../core/animation.ts';
import type { Camera } from '../core/camera.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../core/timeline.ts';
import { cachedWorldGeometry } from './geometry-cache.ts';
import type { PinStyle } from './overlay.ts';
import { sampleAtLength } from './path.ts';
import { type LonLat, worldToLonLat } from './projection.ts';
import type { JourneyStop, JourneyVia } from './stop.ts';
import type { BusOptions, TrackOptions, TrainOptions } from './transit.ts';

const DEFAULT_DURATION = 2;

/** Travel mode for a journey leg; picks the default path style and stop symbol. */
export type JourneyMode = 'rail' | 'walk' | 'flight' | 'bus';

/** Path styling for a journey leg (everything except points, camera, and progress). */
export type JourneyPathStyle = Omit<TrackOptions, 'points' | 'camera' | 'progress'> & {
  /** Opacity of a full-path underlay drawn beneath the progressive reveal (omit for none). */
  underlay?: number;
};

/** Travelling marker configuration for a journey leg. */
export type JourneyMarkerStyle =
  | 'pin'
  | 'train'
  | 'bus'
  | false
  | {
      /** Marker kind (default `'pin'`, or `'train'`/`'bus'` when those options are given). */
      kind?: 'pin' | 'train' | 'bus';
      /** Pin style used when kind is `'pin'`. */
      pin?: PinStyle;
      /** Train style used when kind is `'train'`. */
      train?: Omit<TrainOptions, 'points' | 'camera' | 'progress'>;
      /** Bus marker style used when kind is `'bus'`. */
      bus?: Omit<BusOptions, 'location' | 'camera' | 'pulse'>;
    };

/** One leg of a journey: a mode, a lon/lat path, timing, and an optional arrival stop. */
export interface JourneyLeg {
  /** Travel mode; picks the default path style and stop symbol. */
  mode: JourneyMode;
  /** Ordered lon/lat waypoints for this leg. */
  points: LonLat[];
  /** Travel duration in seconds (default 2). */
  duration?: number;
  /** End time: seconds, marker name, or `[name, offset]`; `duration = end - start`. */
  end?: TimeRef;
  /** Absolute start: seconds, marker name, or `[name, offset]`; defaults to previous end + pause. */
  start?: TimeRef;
  /** Delay after the previous leg arrives (default 0). */
  pause?: number;
  /** Travel easing (default `MOTION_EASE` = `easeInOutCubic`). */
  ease?: Easing;
  /** Fraction of the path (0..1) where travel begins (default 0). */
  from?: number;
  /** Path style, or `false` to skip drawing this leg's path. */
  path?: JourneyPathStyle | false;
  /** Travelling marker for this leg (default `'pin'`). */
  marker?: JourneyMarkerStyle;
  /** Stop decoration drawn at this leg's final point. */
  stop?: JourneyStop;
  /** Intermediate stops faded in and out as the traveller passes them. */
  via?: readonly JourneyVia[];
}

/** The single journey definition shared by layer, camera, state, and duration. */
export interface JourneySpec {
  /** Ordered legs; the marker hands over at shared stops. */
  legs: readonly JourneyLeg[];
  /** Journey start time (seconds, marker name, or relative ref; default 0). */
  start?: TimeRef;
  /** Stop decoration at the journey's first point (e.g. an origin station). */
  origin?: JourneyStop;
  /** Explicit overall progress 0..1 (scrub/test override for timed progress). */
  progress?: number;
}

/** Journey definition plus draw-time options (`camera`/`alpha` are ignored by state/camera/timing). */
export interface JourneyOptions extends JourneySpec {
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Opacity multiplier for every drawn element (default 1). */
  alpha?: number;
}

/** Journey-level options accepted alongside legs by `journeyLayer()`, `f.journey()`, and `journeyCamera()`. */
export type JourneyLayerOptions = Omit<JourneyOptions, 'legs'>;

/** Accepted anywhere a journey is used: full spec/options, one leg, or a leg list. */
export type JourneyInput = JourneyOptions | JourneyLeg | readonly JourneyLeg[];

/** One leg resolved to timing and travel progress for a specific moment. */
export interface ResolvedJourneyLeg {
  /** Leg specification. */
  leg: JourneyLeg;
  /** Leg index in `legs`. */
  index: number;
  /** Leg start time in seconds (0 when progress-driven). */
  start: number;
  /** Leg arrival time in seconds (0 when progress-driven). */
  end: number;
  /** `end - start` in seconds. */
  duration: number;
  /** Un-eased 0..1 travel progress for this leg. */
  raw: number;
  /** Eased 0..1 travel progress for this leg. */
  progress: number;
  /** Marker distance fraction along the leg path, 0..1 (includes `from`). */
  fraction: number;
  /** Whether the marker has reached this leg's end. */
  arrived: boolean;
}

/** A journey resolved at one moment: per-leg progress plus the travelling marker location. */
export interface ResolvedJourney {
  /** Per-leg resolved progress, in spec order. */
  legs: ResolvedJourneyLeg[];
  /** Index of the active leg (or the leg whose stop the marker rests at during a pause); -1 when empty. */
  index: number;
  /** Marker lon/lat location at that moment. */
  location: LonLat | undefined;
  /** Overall journey progress 0..1 weighted by path length. */
  progress: number;
  /** Journey start time in seconds (0 when progress-driven). */
  start: number;
  /** Journey end time in seconds (last leg arrival; 0 when progress-driven). */
  end: number;
  /** Whether the journey has finished (`time >= end`, or last leg arrived in progress mode). */
  arrived: boolean;
}

/** Static timing window for one leg. */
export interface JourneyLegTiming {
  /** Leg index in the spec. */
  index: number;
  /** The leg specification at this index. */
  leg: JourneyLeg;
  /** Leg start time in seconds. */
  start: number;
  /** Leg arrival time in seconds. */
  end: number;
  /** `end - start` in seconds. */
  duration: number;
}

/** Static timing windows for a whole journey, resolved against markers. */
export interface JourneyTiming {
  /** First leg start in seconds. */
  start: number;
  /** Last leg arrival in seconds (equals `start` when there are no legs). */
  end: number;
  /** Per-leg timing windows in spec order. */
  legs: JourneyLegTiming[];
}

function isLegArray(input: JourneyInput): input is readonly JourneyLeg[] {
  return Array.isArray(input);
}

function isJourneyOptions(input: JourneyInput): input is JourneyOptions {
  return !Array.isArray(input) && 'legs' in input;
}

/**
 * Normalize any journey input (plus layer options) into a fresh `JourneyOptions` spec.
 * Legs are copied into a new array (leg objects and point arrays keep their identity).
 *
 * @param input Full spec/options, one leg, or a leg list.
 * @param options Journey-level options merged over the input (options win on conflicts).
 */
export function normalizeJourneySpec(
  input: JourneyInput,
  options: JourneyLayerOptions = {},
): JourneyOptions {
  if (isLegArray(input)) {
    return { ...options, legs: [...input] };
  }
  if (isJourneyOptions(input)) {
    return { ...input, ...options, legs: [...input.legs] };
  }
  return { ...options, legs: [input] };
}

function timeOf(ref: TimeRef | undefined, fallback: number, markers?: MarkerSource): number {
  if (ref === undefined) {
    return fallback;
  }
  return resolveMarkerTime(ref, markers);
}

function legWindow(
  leg: JourneyLeg,
  previousEnd: number,
  markers?: MarkerSource,
): { start: number; end: number } {
  const start =
    leg.start === undefined
      ? previousEnd + (leg.pause ?? 0)
      : resolveMarkerTime(leg.start, markers);
  const duration =
    leg.end !== undefined
      ? Math.max(0, resolveMarkerTime(leg.end, markers) - start)
      : Math.max(0, leg.duration ?? DEFAULT_DURATION);
  return { start, end: start + duration };
}

/**
 * Static timing windows resolved against markers (ignores draw options and explicit progress).
 *
 * @param input Full spec/options, one leg, or a leg list.
 * @param markers Marker source for marker-name and relative starts/ends.
 */
export function journeyTiming(input: JourneyInput, markers?: MarkerSource): JourneyTiming {
  const spec = normalizeJourneySpec(input);
  const startTime = timeOf(spec.start, 0, markers);
  let previousEnd = startTime;
  const legs: JourneyLegTiming[] = [];
  for (const leg of spec.legs) {
    const window = legWindow(leg, previousEnd, markers);
    legs.push({
      index: legs.length,
      leg,
      start: window.start,
      end: window.end,
      duration: window.end - window.start,
    });
    previousEnd = window.end;
  }
  if (legs.length === 0) {
    return { start: startTime, end: startTime, legs };
  }
  return { start: legs[0]!.start, end: legs[legs.length - 1]!.end, legs };
}

interface TimingWindow {
  start: number;
  end: number;
  raw: number;
}

function pointAlong(points: readonly LonLat[], progress: number): LonLat {
  if (points.length === 0) {
    return [0, 0];
  }
  if (points.length === 1 || progress <= 0) {
    return points[0]!;
  }
  if (progress >= 1) {
    return points[points.length - 1]!;
  }
  const geometry = cachedWorldGeometry(points);
  const sample = sampleAtLength(geometry.world, geometry.lengths, progress * geometry.total);
  return sample ? worldToLonLat(sample.at) : points[points.length - 1]!;
}

function resolvedLeg(
  leg: JourneyLeg,
  index: number,
  timing: TimingWindow,
  eased: number,
): ResolvedJourneyLeg {
  const from = clamp01(leg.from ?? 0);
  return {
    leg,
    index,
    start: timing.start,
    end: timing.end,
    duration: timing.end - timing.start,
    raw: timing.raw,
    progress: eased,
    fraction: from + eased * (1 - from),
    arrived: timing.raw >= 1,
  };
}

interface ResolveContext {
  time: number;
  markers?: MarkerSource;
}

function resolveTimedLeg(
  leg: JourneyLeg,
  index: number,
  previousEnd: number,
  context: ResolveContext,
): ResolvedJourneyLeg {
  const window = legWindow(leg, previousEnd, context.markers);
  const duration = window.end - window.start;
  const raw =
    duration > 0
      ? clamp01((context.time - window.start) / duration)
      : context.time >= window.start
        ? 1
        : 0;
  const eased = (leg.ease ?? MOTION_EASE)(raw);
  return resolvedLeg(leg, index, { start: window.start, end: window.end, raw }, eased);
}

function resolveTimed(
  spec: JourneySpec,
  time: number,
  markers?: MarkerSource,
): ResolvedJourneyLeg[] {
  const legs: ResolvedJourneyLeg[] = [];
  const context: ResolveContext = { time, markers };
  let previousEnd = timeOf(spec.start, 0, markers);
  for (const leg of spec.legs) {
    const resolved = resolveTimedLeg(leg, legs.length, previousEnd, context);
    legs.push(resolved);
    previousEnd = resolved.end;
  }
  return legs;
}

function localProgress(progress: number, total: number, consumed: number, length: number): number {
  if (total <= 0) {
    return progress;
  }
  if (length <= 0) {
    return progress * total > consumed ? 1 : 0;
  }
  return clamp01((progress * total - consumed) / length);
}

function resolveByProgress(legs: readonly JourneyLeg[], progress: number): ResolvedJourneyLeg[] {
  const lengths = legs.map((leg) => cachedWorldGeometry(leg.points).total);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let consumed = 0;
  return legs.map((leg, index) => {
    const length = lengths[index]!;
    const local = localProgress(progress, total, consumed, length);
    consumed += total > 0 ? length : 1;
    return resolvedLeg(leg, index, { start: 0, end: 0, raw: local }, local);
  });
}

function pickLeg(legs: ResolvedJourneyLeg[], time: number, explicit: boolean): number {
  if (legs.length === 0) {
    return -1;
  }
  if (explicit) {
    const found = legs.findIndex((entry) => !entry.arrived);
    return found === -1 ? legs.length - 1 : found;
  }
  let index = 0;
  for (const entry of legs) {
    if (entry.start <= time) {
      index = entry.index;
    }
  }
  return index;
}

function overallProgress(legs: ResolvedJourneyLeg[]): number {
  let weighted = 0;
  let total = 0;
  for (const entry of legs) {
    const length = cachedWorldGeometry(entry.leg.points).total;
    weighted += length * entry.progress;
    total += length;
  }
  if (total > 0) {
    return clamp01(weighted / total);
  }
  return legs.length > 0 ? clamp01(legs[legs.length - 1]!.progress) : 0;
}

function journeyLocation(
  legs: ResolvedJourneyLeg[],
  index: number,
  spec: JourneySpec,
): LonLat | undefined {
  const active = legs[index];
  return active ? pointAlong(active.leg.points, active.fraction) : spec.legs[0]?.points[0];
}

function resolveProgressJourney(spec: JourneySpec, time: number): ResolvedJourney {
  const legs = resolveByProgress(spec.legs, clamp01(spec.progress ?? 0));
  const index = pickLeg(legs, time, true);
  return {
    legs,
    index,
    location: journeyLocation(legs, index, spec),
    progress: overallProgress(legs),
    start: 0,
    end: 0,
    arrived: legs.length > 0 && legs.every((entry) => entry.arrived),
  };
}

function resolveTimedJourney(
  spec: JourneySpec,
  time: number,
  markers?: MarkerSource,
): ResolvedJourney {
  const startTime = timeOf(spec.start, 0, markers);
  const legs = resolveTimed(spec, time, markers);
  const index = pickLeg(legs, time, false);
  const start = legs.length > 0 ? legs[0]!.start : startTime;
  const end = legs.length > 0 ? legs[legs.length - 1]!.end : startTime;
  return {
    legs,
    index,
    location: journeyLocation(legs, index, spec),
    progress: overallProgress(legs),
    start,
    end,
    arrived: time >= end,
  };
}

/**
 * Resolve journey timing, marker location, and progress at a moment, without drawing.
 *
 * @param input Full spec/options, one leg, or a leg list.
 * @param time Time in seconds.
 * @param markers Marker source for marker-name and relative starts/ends.
 */
export function resolveJourney(
  input: JourneyInput,
  time: number,
  markers?: MarkerSource,
): ResolvedJourney {
  const spec = normalizeJourneySpec(input);
  return spec.progress !== undefined
    ? resolveProgressJourney(spec, time)
    : resolveTimedJourney(spec, time, markers);
}
