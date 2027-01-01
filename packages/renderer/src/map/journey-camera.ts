/** @layout Journey follow-camera: span callbacks, default path fit, and static state */

import { tween } from '../core/animation.ts';
import { type Camera, identityCamera, lerpCamera, type Size } from '../core/camera.ts';
import type { Auditable, AuditContext } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import {
  LAYER_TIMING,
  type MarkerSource,
  mergeMarkers,
  type TimedLayer,
} from '../core/timeline.ts';
import type { RouteCurve } from './geodesic.ts';
import { auditJourney } from './journey-audit.ts';
import {
  type JourneyInput,
  type JourneyLeg,
  type JourneySpec,
  type JourneyTiming,
  journeyTiming,
  normalizeJourneySpec,
  type ResolvedJourney,
  type ResolvedJourneyLeg,
  resolveJourney,
} from './journey-spec.ts';
import { pointAlongRoute } from './overlay.ts';
import { cameraForSpan, type LonLat, lonLatBounds } from './projection.ts';

export type JourneySpan = number | readonly [number, number];

export interface JourneySpanContext {
  progress: number;
  raw: number;
  fraction: number;
  legIndex: number;
  leg: JourneyLeg;
  entry: ResolvedJourneyLeg;
  state: ResolvedJourney;
  arrived: boolean;
}

export type JourneySpanCallback = (context: JourneySpanContext) => JourneySpan;

export interface JourneyCameraOptions {
  span?: JourneySpan | readonly JourneySpan[] | JourneySpanCallback;
  fitPadding?: number;
  lookAhead?: number;
  lead?: number;
  markers?: MarkerSource;
}

export interface JourneyCameraAtOptions extends JourneyCameraOptions {
  viewport?: Size;
}

export interface JourneyCamera extends TimedLayer, Auditable {
  (frame: Frame): Camera;
  at(time: number, viewport?: Size, markers?: MarkerSource): Camera;
  stateAt(time: number, markers?: MarkerSource): ResolvedJourney;
  timing(markers?: MarkerSource): JourneyTiming;
  end(markers?: MarkerSource): number;
  readonly spec: JourneySpec;
}

const DEFAULT_FIT_PADDING = 0.15;
const MIN_SPAN_DEGREES = 0.05;
const DEFAULT_VIEWPORT: Size = { width: 1920, height: 1080 };

function defaultSpan(leg: JourneyLeg, padding: number): JourneySpan {
  if (leg.points.length === 0) {
    return [MIN_SPAN_DEGREES, MIN_SPAN_DEGREES];
  }
  const box = lonLatBounds(leg.points);
  const pad = 1 + 2 * padding;
  return [
    Math.max(MIN_SPAN_DEGREES, (box.east - box.west) * pad),
    Math.max(MIN_SPAN_DEGREES, (box.north - box.south) * pad),
  ];
}

function spanAt(options: JourneyCameraOptions, context: JourneySpanContext): JourneySpan {
  const { span } = options;
  if (typeof span === 'function') {
    return span(context);
  }
  if (span === undefined) {
    return defaultSpan(context.leg, options.fitPadding ?? DEFAULT_FIT_PADDING);
  }
  if (Array.isArray(span) && span.length > 0 && Array.isArray(span[0])) {
    const list = span as readonly JourneySpan[];
    return list[Math.min(context.legIndex, list.length - 1)]!;
  }
  return span as JourneySpan;
}

function followCenter(leg: JourneyLeg, fraction: number, lookAhead: number, lead: number): LonLat {
  const points = leg.points;
  const curve: RouteCurve | undefined = leg.path === false ? undefined : leg.path?.curve;
  const at = pointAlongRoute(points, fraction, curve) ?? points[0] ?? [0, 0];
  if (lookAhead <= 0) {
    return at;
  }
  const ahead = pointAlongRoute(points, Math.min(1, fraction + lookAhead), curve);
  if (!ahead) {
    return at;
  }
  return [at[0] + (ahead[0] - at[0]) * lead, at[1] + (ahead[1] - at[1]) * lead];
}

function legFollowCamera(
  entry: ResolvedJourneyLeg,
  state: ResolvedJourney,
  options: JourneyCameraOptions,
  viewport: Size,
): Camera {
  const lookAhead = options.lookAhead ?? 0;
  const lead = options.lead ?? (lookAhead > 0 ? 0.6 : 0);
  const center = followCenter(entry.leg, entry.fraction, lookAhead, lead);
  const context: JourneySpanContext = {
    progress: entry.progress,
    raw: entry.raw,
    fraction: entry.fraction,
    legIndex: entry.index,
    leg: entry.leg,
    entry,
    state,
    arrived: entry.arrived,
  };
  return cameraForSpan(center, spanAt(options, context), viewport);
}

interface CameraEvaluation {
  options: JourneyCameraOptions;
  viewport: Size;
  markers?: MarkerSource;
}

function cameraAtSpec(spec: JourneySpec, time: number, evaluation: CameraEvaluation): Camera {
  const { options, viewport, markers } = evaluation;
  const state = resolveJourney(spec, time, markers);
  const active = state.legs[state.index];
  if (!active) {
    return { ...identityCamera };
  }
  const current = legFollowCamera(active, state, options, viewport);
  const next = state.legs[active.index + 1];
  if (!active.arrived || !next || time >= next.start) {
    return current;
  }
  const target = legFollowCamera(next, state, options, viewport);
  const blend = tween(time, active.end, next.start - active.end);
  return lerpCamera(current, target, blend);
}

export function journeyCameraAt(
  input: JourneyInput,
  time: number,
  options: JourneyCameraAtOptions = {},
): Camera {
  const spec = normalizeJourneySpec(input);
  return cameraAtSpec(spec, time, {
    options,
    viewport: options.viewport ?? DEFAULT_VIEWPORT,
    markers: options.markers,
  });
}

export function journeyCamera(
  input: JourneyInput,
  options: JourneyCameraOptions = {},
): JourneyCamera {
  const spec = normalizeJourneySpec(input);
  const at = (time: number, viewport: Size = DEFAULT_VIEWPORT, markers?: MarkerSource): Camera =>
    cameraAtSpec(spec, time, {
      options,
      viewport,
      markers: markers ?? options.markers,
    });
  const stateAt = (time: number, markers?: MarkerSource): ResolvedJourney =>
    resolveJourney(spec, time, markers ?? options.markers);
  const timing = (markers?: MarkerSource): JourneyTiming =>
    journeyTiming(spec, markers ?? options.markers);
  const end = (markers?: MarkerSource): number => timing(markers).end;
  const camera = ((frame: Frame): Camera =>
    cameraAtSpec(spec, frame.time, {
      options,
      viewport: frame.size,
      markers: mergeMarkers(options.markers, frame.markers),
    })) as JourneyCamera;
  Object.assign(camera, {
    at,
    stateAt,
    timing,
    end,
    spec,
    audit: (context: AuditContext) => auditJourney(spec, context),
  });
  Object.defineProperty(camera, LAYER_TIMING, {
    value: {
      name: 'journey',
      end: (markers: MarkerSource) => journeyTiming(spec, markers).end,
    },
    enumerable: false,
  });
  return camera;
}
