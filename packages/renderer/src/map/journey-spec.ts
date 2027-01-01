/** @layout Journey spec, timing, and state resolution (pure, no drawing) */

import { clamp01, type Easing, MOTION_EASE } from '../core/animation.ts';
import type { Camera } from '../core/camera.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../core/timeline.ts';
import { curveRoute, type RouteCurve } from './geodesic.ts';
import { cachedWorldGeometry } from './geometry-cache.ts';
import type { PinStyle } from './overlay.ts';
import { sampleAtLength } from './path.ts';
import { type LonLat, worldToLonLat } from './projection.ts';
import type { JourneyStop, JourneyVia } from './stop.ts';
import type { BusOptions, TrackOptions, TrainOptions } from './transit.ts';

const DEFAULT_DURATION = 2;

export type JourneyMode = 'rail' | 'walk' | 'flight' | 'bus';

export type JourneyPathStyle = Omit<TrackOptions, 'points' | 'camera' | 'progress'> & {
  underlay?: number;
};

export type JourneyMarkerStyle =
  | 'pin'
  | 'train'
  | 'bus'
  | false
  | {
      kind?: 'pin' | 'train' | 'bus';
      pin?: PinStyle;
      train?: Omit<TrainOptions, 'points' | 'camera' | 'progress'>;
      bus?: Omit<BusOptions, 'location' | 'camera' | 'pulse'>;
    };

export interface JourneyLeg {
  mode: JourneyMode;
  points: LonLat[];
  duration?: number;
  end?: TimeRef;
  start?: TimeRef;
  pause?: number;
  ease?: Easing;
  from?: number;
  path?: JourneyPathStyle | false;
  marker?: JourneyMarkerStyle;
  stop?: JourneyStop;
  via?: readonly JourneyVia[];
}

export interface JourneySpec {
  legs: readonly JourneyLeg[];
  start?: TimeRef;
  origin?: JourneyStop;
  progress?: number;
}

export interface JourneyOptions extends JourneySpec {
  camera?: Camera;
  alpha?: number;
}

export type JourneyLayerOptions = Omit<JourneyOptions, 'legs'>;

export type JourneyInput = JourneyOptions | JourneyLeg | readonly JourneyLeg[];

export interface ResolvedJourneyLeg {
  leg: JourneyLeg;
  index: number;
  start: number;
  end: number;
  duration: number;
  raw: number;
  progress: number;
  fraction: number;
  arrived: boolean;
}

export interface ResolvedJourney {
  legs: ResolvedJourneyLeg[];
  index: number;
  location: LonLat | undefined;
  progress: number;
  start: number;
  end: number;
  arrived: boolean;
}

export interface JourneyLegTiming {
  index: number;
  leg: JourneyLeg;
  start: number;
  end: number;
  duration: number;
}

export interface JourneyTiming {
  start: number;
  end: number;
  legs: JourneyLegTiming[];
}

function isLegArray(input: JourneyInput): input is readonly JourneyLeg[] {
  return Array.isArray(input);
}

function isJourneyOptions(input: JourneyInput): input is JourneyOptions {
  return !Array.isArray(input) && 'legs' in input;
}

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

function legCurve(leg: JourneyLeg): RouteCurve | undefined {
  return leg.path === false ? undefined : leg.path?.curve;
}

function pointAlong(points: readonly LonLat[], progress: number, curve?: RouteCurve): LonLat {
  const route = curveRoute(points, curve);
  if (route.length === 0) {
    return [0, 0];
  }
  if (route.length === 1 || progress <= 0) {
    return route[0]!;
  }
  if (progress >= 1) {
    return route[route.length - 1]!;
  }
  const geometry = cachedWorldGeometry(route);
  const sample = sampleAtLength(geometry.world, geometry.lengths, progress * geometry.total);
  return sample ? worldToLonLat(sample.at) : route[route.length - 1]!;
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
  return active
    ? pointAlong(active.leg.points, active.fraction, legCurve(active.leg))
    : spec.legs[0]?.points[0];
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
