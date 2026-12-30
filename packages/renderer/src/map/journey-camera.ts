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

/** Visible span for a journey follow-camera: longitude degrees, or a `[lon, lat]` degree span. */
export type JourneySpan = number | readonly [number, number];

/** Context passed to a `JourneySpanCallback` for the active leg. */
export interface JourneySpanContext {
  /** Eased 0..1 travel progress of the active leg — same value driving marker/path. */
  progress: number;
  /** Un-eased 0..1 time progress. */
  raw: number;
  /** Marker path fraction including `from`, 0..1. */
  fraction: number;
  /** Active leg index in `spec.legs`. */
  legIndex: number;
  /** Active leg specification. */
  leg: JourneyLeg;
  /** Resolved leg state. */
  entry: ResolvedJourneyLeg;
  /** Full resolved journey state at this time. */
  state: ResolvedJourney;
  /** Whether the traveller has arrived at this leg's end. */
  arrived: boolean;
}

/** Callback returning the visible span for the active leg. */
export type JourneySpanCallback = (context: JourneySpanContext) => JourneySpan;

/** Options for `journeyCamera()` and `journeyCameraAt()`. */
export interface JourneyCameraOptions {
  /**
   * Visible span: one for all legs, one per leg (nested tuples), or a callback
   * receiving the eased progress and full leg/state context. Default: fit the active
   * leg's path bounds with `fitPadding`.
   */
  span?: JourneySpan | readonly JourneySpan[] | JourneySpanCallback;
  /** Padding fraction added around the active leg path for the default span (default 0.15). */
  fitPadding?: number;
  /** Path fraction ahead of the traveller sampled for framing (default 0). */
  lookAhead?: number;
  /** Weight of the look-ahead point 0..1 (default 0.6 when `lookAhead` is set). */
  lead?: number;
  /** Markers for marker-name/relative journey starts and ends (default none). */
  markers?: MarkerSource;
}

/** Options for `journeyCameraAt()`. */
export interface JourneyCameraAtOptions extends JourneyCameraOptions {
  /** Viewport size in pixels (default 1920×1080). */
  viewport?: Size;
}

/** Follow-camera returned by `journeyCamera()`: callable per frame, with static queries. */
export interface JourneyCamera extends TimedLayer, Auditable {
  /** Camera at the frame's time, viewport, and timeline markers. */
  (frame: Frame): Camera;
  /**
   * Evaluate the follow-camera at a moment without a frame.
   *
   * @param time Time in seconds.
   * @param viewport Viewport size in pixels (default 1920×1080).
   * @param markers Marker source (default `options.markers`).
   */
  at(time: number, viewport?: Size, markers?: MarkerSource): Camera;
  /** Resolved journey state at a moment (same spec the camera follows). */
  stateAt(time: number, markers?: MarkerSource): ResolvedJourney;
  /** Static journey timing windows resolved against markers. */
  timing(markers?: MarkerSource): JourneyTiming;
  /** Journey end time in seconds (last leg arrival). */
  end(markers?: MarkerSource): number;
  /** Normalized journey spec (legs copied). */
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

function followCenter(points: LonLat[], fraction: number, lookAhead: number, lead: number): LonLat {
  const at = pointAlongRoute(points, fraction) ?? points[0] ?? [0, 0];
  if (lookAhead <= 0) {
    return at;
  }
  const ahead = pointAlongRoute(points, Math.min(1, fraction + lookAhead));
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
  const center = followCenter(entry.leg.points, entry.fraction, lookAhead, lead);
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

/**
 * Follow-camera for a journey at a moment: frames the travelling marker (with optional
 * look-ahead) at the span declared per leg, blending across pauses between legs.
 * Omitting `span` fits the active leg's path bounds with `fitPadding` and a 0.05°
 * minimum span per axis so short or single-point legs stay sane.
 *
 * @param input Journey spec/options, one leg, or a leg list.
 * @param time Time in seconds.
 * @param options Span, look-ahead, viewport, and markers.
 */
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

/**
 * Declarative follow-camera: `camera: journeyCamera(trip, { span, markers })` keeps the
 * travelling marker framed as it moves along the same journey spec drawn by
 * `f.journey()` / `journeyLayer()`. The returned camera is callable per frame and
 * carries `.at()`, `.stateAt()`, `.timing()`, `.end()`, and `.spec` for direct queries.
 *
 * @param input Journey spec/options, one leg, or a leg list.
 * @param options Span, look-ahead, fit padding, and timeline markers.
 *
 * @example
 * ```ts
 * const camera = journeyCamera(legs, { span: [20, 12], markers: cues });
 * export default video({ camera, render: [journeyLayer(legs)] });
 * const mid = camera.at(3, { width: 1920, height: 1080 });
 * ```
 */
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
