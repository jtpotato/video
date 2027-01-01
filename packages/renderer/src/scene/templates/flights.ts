/** @layout Library-owned flights template: world map, flight tracks, follow camera, faded stop labels */

import type { Camera, Size } from '../../core/camera.ts';
import type { Frame } from '../../core/frame.ts';
import type { Draw } from '../../core/scene.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../../core/timeline.ts';
import { video } from '../../core/video.ts';
import { resolveColour } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
import type { PrintPinStyles } from '../../draw/theme.ts';
import {
  journeyCamera,
  journeyLayer,
  type JourneySpan,
  type JourneySpec,
} from '../../map/journey.ts';
import { worldLayer, type WorldMapData } from '../../map/layers.ts';
import { type LonLat } from '../../map/projection.ts';
import { stationStop } from '../../map/stop.ts';
import type { SlotName } from '../slots.ts';
import {
  creditOptionsFor,
  drawFadedLabels,
  exitTime,
  type FadedLabel,
  fadeWindow,
  lensMapCamera,
  withoutLabel,
} from './fade.ts';
import type { HudSlot } from './route.ts';

const PIN_REFERENCE_ZOOM = 4;
const DEFAULT_SPAN: readonly JourneySpan[] = [
  [36, 28],
  [22, 17],
];
const DEFAULT_LOOK_AHEAD = 0.08;
const DEFAULT_REVEAL_LEAD = 0;
const DEFAULT_STOP_FADE = 0.7;
const PATH_WIDTH = 6;
const CASING_WIDTH = 12;
const CASING_COLOUR = '#ffffff';
const SHUTTER_ANGLE = 90;

export interface FlightsStopContent {
  readonly label: { readonly primary: string; readonly secondary?: string };
  readonly labelOffset?: readonly [number, number];
  readonly revealAt?: TimeRef;
  readonly revealLead?: number;
  readonly fade?: number;
}

export interface FlightsLegContent {
  readonly points: readonly LonLat[];
  readonly start: TimeRef;
  readonly end: TimeRef;
  readonly stop: FlightsStopContent;
}

export interface FlightsContent {
  readonly world: WorldMapData;
  readonly pin: PrintPinStyles['flightPinStyle'];
  readonly legs: readonly FlightsLegContent[];
  readonly origin: FlightsStopContent;
}

export interface FlightsTemplate {
  readonly kind: 'flights';
  readonly span?: readonly JourneySpan[];
  readonly lookAhead?: number;
  readonly shutterAngle?: number;
}

export interface FlightsCompileInput {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly duration: number;
  readonly beats: MarkerSource;
  readonly content: FlightsContent;
  readonly slots: Partial<Record<SlotName, HudSlot>>;
  readonly template: FlightsTemplate;
}

function stopFor(design: DesignSystem, content: FlightsStopContent) {
  return stationStop({
    label: content.label,
    labelOptions: design.components.label,
    ...(content.labelOffset === undefined
      ? {}
      : { labelOffset: [content.labelOffset[0], content.labelOffset[1]] }),
  });
}

function buildTrip(design: DesignSystem, content: FlightsContent): JourneySpec {
  const pin = {
    ...content.pin,
    mode: 'world' as const,
    referenceZoom: PIN_REFERENCE_ZOOM,
  };
  const path = {
    color: resolveColour(design, 'route'),
    width: PATH_WIDTH,
    casing: { color: CASING_COLOUR, width: CASING_WIDTH },
    glow: false,
  };
  return {
    legs: content.legs.map((leg) => ({
      mode: 'flight' as const,
      points: [...leg.points],
      start: leg.start,
      end: leg.end,
      path,
      marker: { pin },
      stop: withoutLabel(stopFor(design, leg.stop)),
    })),
    origin: withoutLabel(stopFor(design, content.origin)),
  };
}

function routeEnd(route: readonly LonLat[]): LonLat {
  return route[route.length - 1]!;
}

interface StopLabelInput {
  design: DesignSystem;
  content: FlightsContent;
  beats: MarkerSource;
  cameraAtTime: (time: number) => Camera;
  duration: number;
  viewport: Size;
}

function stopLabels(input: StopLabelInput): Draw {
  const { design, content, beats, cameraAtTime, duration, viewport } = input;
  const fadeOut = design.motion.duration.fade;
  const originAt = content.legs[0]!.points[0]!;
  const labels: FadedLabel[] = [
    {
      stop: stopFor(design, content.origin),
      at: originAt,
      window: fadeWindow(-1, 0, exitTime(cameraAtTime, originAt, duration, viewport), fadeOut),
    },
    ...content.legs.map((leg) => {
      const at = routeEnd(leg.points);
      const reveal = leg.stop.revealAt;
      const exit = exitTime(cameraAtTime, at, duration, viewport);
      const window =
        reveal === undefined
          ? fadeWindow(-1, 0, exit, fadeOut)
          : fadeWindow(
              resolveMarkerTime(reveal, beats, 'flights') -
                (leg.stop.revealLead ?? DEFAULT_REVEAL_LEAD),
              leg.stop.fade ?? DEFAULT_STOP_FADE,
              exit,
              fadeOut,
            );
      return { stop: stopFor(design, leg.stop), at, window };
    }),
  ];
  return (frame: Frame) => drawFadedLabels(frame, labels);
}

export function compileFlights(input: FlightsCompileInput) {
  const { name, design, width, height, fps, duration, beats, content, template } = input;
  const viewport: Size = { width, height };
  const trip = buildTrip(design, content);
  const follow = journeyCamera(trip, {
    span: [...(template.span ?? DEFAULT_SPAN)],
    lookAhead: template.lookAhead ?? DEFAULT_LOOK_AHEAD,
    markers: beats,
  });
  const cameraAtTime = (time: number) =>
    lensMapCamera(follow.at(time, viewport, beats), design, viewport);
  const labels = stopLabels({ design, content, beats, cameraAtTime, duration, viewport });
  const creditOptions = creditOptionsFor(design);
  return video({
    name,
    width,
    height,
    ...(fps === undefined ? {} : { fps }),
    duration,
    markers: beats,
    design,
    look: { shutterAngle: template.shutterAngle ?? SHUTTER_ANGLE },
    attribution: [
      { text: 'Flight tracks: FlightAware ADS-B', url: 'https://www.flightaware.com' },
      creditOptions,
    ],
    camera: (frame: Frame) => lensMapCamera(follow(frame), design, viewport),
    render: [
      (frame) => frame.clear(frame.theme.water),
      worldLayer(content.world, { grid: { labels: false } }),
      journeyLayer(trip),
      labels,
    ],
  });
}
