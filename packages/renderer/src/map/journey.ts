/** @layout Journey facade: spec, follow-camera, drawing, and timed draw layer */

import type { Auditable, AuditContext } from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import { LAYER_TIMING, type MarkerSource, type TimedLayer } from '../core/timeline.ts';
import { attachSources, type AttributedSource, type SourcedDraw } from '../draw/attribution.ts';
import { auditJourney } from './journey-audit.ts';
import { drawJourney, type JourneyResult } from './journey-draw.ts';
import {
  type JourneyInput,
  type JourneyLayerOptions,
  type JourneySpec,
  type JourneyTiming,
  journeyTiming,
  normalizeJourneySpec,
  type ResolvedJourney,
  resolveJourney,
} from './journey-spec.ts';

export * from './journey-spec.ts';
export * from './journey-camera.ts';
export * from './journey-draw.ts';

/**
 * Journey draw layer returned by `journeyLayer()`: call it with a frame to draw and
 * receive the `JourneyResult` (assignable to `Draw` / `SceneLayer`), or query its
 * timing and state without drawing.
 */
export interface JourneyLayer extends TimedLayer, Auditable {
  /** Attributed data sources drawn by this layer (populated by D3's attachSources after merge). */
  readonly sources?: readonly AttributedSource[];
  /** Draw the journey at `frame.time` and return its resolved result. */
  (frame: Frame): JourneyResult;
  /** Normalized journey spec (legs copied). */
  readonly spec: JourneySpec;
  /** Resolve state from a frame's time and markers without drawing. */
  state(frame: Frame): ResolvedJourney;
  /** Resolve state at a time without a frame (markers default none). */
  stateAt(time: number, markers?: MarkerSource): ResolvedJourney;
  /** Static timing windows resolved against markers. */
  timing(markers?: MarkerSource): JourneyTiming;
  /** Journey end time in seconds. */
  end(markers?: MarkerSource): number;
}

/**
 * Render layer that draws a journey spec, leg, or leg list (same input as `f.journey()`).
 *
 * The returned layer is callable: `layer(frame)` draws and returns the `JourneyResult`
 * (resolved state, marker position, stop anchors). It also exposes the normalized
 * `spec`, `state(frame)`, `stateAt(time, markers?)`, `timing(markers?)`, and
 * `end(markers?)` so scenes can derive overlays or validate timing without drawing.
 *
 * @param input Journey spec/options, one leg, or a leg list.
 * @param options Journey-level options merged over the input (options win on conflicts).
 *
 * @example
 * ```ts
 * const trip: JourneySpec = { legs, origin };
 * const journey = journeyLayer(trip);
 * const pastDaejeon = journey.stateAt(f.time, f.markers).legs[0]!.fraction > 0.5;
 * ```
 */
export function journeyLayer(
  input: JourneyInput,
  options: JourneyLayerOptions = {},
): JourneyLayer & SourcedDraw {
  const spec = normalizeJourneySpec(input, options);
  const draw = (frame: Frame): JourneyResult => drawJourney(frame, spec);
  const layer = Object.assign(draw, {
    spec,
    state: (frame: Frame): ResolvedJourney => resolveJourney(spec, frame.time, frame.markers),
    stateAt: (time: number, markers?: MarkerSource): ResolvedJourney =>
      resolveJourney(spec, time, markers),
    timing: (markers?: MarkerSource): JourneyTiming => journeyTiming(spec, markers),
    end: (markers?: MarkerSource): number => journeyTiming(spec, markers).end,
    audit: (context: AuditContext) => auditJourney(spec, context),
  }) as JourneyLayer;
  Object.defineProperty(layer, LAYER_TIMING, {
    value: {
      name: 'journey',
      end: (markers: MarkerSource) => journeyTiming(spec, markers).end,
    },
    enumerable: false,
  });
  return attachSources(layer, [spec.legs.map((leg) => leg.points), spec.origin]);
}
