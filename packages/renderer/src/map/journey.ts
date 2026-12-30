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

export interface JourneyLayer extends TimedLayer, Auditable {
  readonly sources?: readonly AttributedSource[];
  (frame: Frame): JourneyResult;
  readonly spec: JourneySpec;
  state(frame: Frame): ResolvedJourney;
  stateAt(time: number, markers?: MarkerSource): ResolvedJourney;
  timing(markers?: MarkerSource): JourneyTiming;
  end(markers?: MarkerSource): number;
}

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
