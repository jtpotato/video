/** @layout Library-owned KTX template: multi-scale basemap switching, follow camera, rail marker, via-stop labels */

import type { Camera, Size } from '../../core/camera.ts';
import type { Frame } from '../../core/frame.ts';
import type { Draw } from '../../core/scene.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../../core/timeline.ts';
import { video } from '../../core/video.ts';
import { designKit } from '../../design/define.ts';
import { resolveColour } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
import type { GeoJSONFeatureCollection } from '../../map/geojson.ts';
import {
  journeyCamera,
  type JourneyLayer,
  journeyLayer,
  type JourneySpec,
} from '../../map/journey.ts';
import { worldLayer, type WorldMapData } from '../../map/layers.ts';
import {
  type BasemapPlace,
  type MultiScaleBasemap,
  multiScaleBasemap,
  type OsmLayer,
} from '../../map/osm.ts';
import { pointAlongRoute } from '../../map/overlay.ts';
import { type BBox, type LonLat } from '../../map/projection.ts';
import { stationStop } from '../../map/stop.ts';
import type { CreditSlots } from '../slots.ts';
import {
  creditAttribution,
  drawFadedLabels,
  exitTime,
  type FadedLabel,
  fadeWindow,
  lensMapCamera,
  withoutLabel,
} from './fade.ts';

const CLOSE_SPAN = 0.075;
const WIDE_SPAN = 2.6;
const COAST_WIDTH = 1.6;
const BORDER_WIDTH = 1.4;
const BORDER_ALPHA = 0.7;
const REGION_SPAN = 0.2;
const REGION_OVERSAMPLE = 0.3;
const DETAIL_OVERSAMPLE = 1;
const BASEMAP_EDGE_FADE = 0.035;
const STOP_REVEAL = 0.35;
const STOP_FADE = 0.6;
const VIA_LEAD = 0.45;
const VIA_FADE = 0.4;
const VIA_HOLD = 1.3;
const SHUTTER_ANGLE = 0;
const DETAIL_LAYERS: readonly OsmLayer[] = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
];
const REGION_LAYERS: readonly OsmLayer[] = ['ocean', 'green', 'water', 'road_major'];

export interface KtxStopContent {
  readonly label: { readonly primary: string; readonly secondary?: string };
}

export interface KtxViaContent extends KtxStopContent {
  readonly fraction: number;
}

export interface KtxScaleContent {
  readonly bbox: BBox;
  readonly data: GeoJSONFeatureCollection;
}

export interface KtxPlaceContent<K extends string = string> {
  readonly key: K;
  readonly detail: KtxScaleContent;
  readonly region: KtxScaleContent;
}

export interface KtxContent<K extends string = string> {
  readonly world: WorldMapData;
  readonly places: readonly KtxPlaceContent<K>[];
  readonly switchAfter: number;
  readonly path: LonLat[];
  readonly start: TimeRef;
  readonly end: TimeRef;
  readonly origin: KtxStopContent;
  readonly destination: KtxStopContent;
  readonly via: readonly KtxViaContent[];
}

export interface KtxTemplate {
  readonly kind: 'ktx';
  readonly shutterAngle?: number;
}

export interface KtxCompileInput<K extends string = string> {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly duration: number;
  readonly beats: MarkerSource;
  readonly content: KtxContent<K>;
  readonly slots: CreditSlots;
  readonly template: KtxTemplate;
}

function cityPlace<K extends string>(place: KtxPlaceContent<K>): BasemapPlace<K> {
  return {
    key: place.key,
    scales: [
      {
        bbox: place.region.bbox,
        data: place.region.data,
        span: REGION_SPAN,
        layers: REGION_LAYERS,
        oversample: REGION_OVERSAMPLE,
        fade: { from: 0.34, to: 0.95 },
      },
      {
        bbox: place.detail.bbox,
        data: place.detail.data,
        span: CLOSE_SPAN,
        layers: DETAIL_LAYERS,
        oversample: DETAIL_OVERSAMPLE,
        fade: { from: CLOSE_SPAN, to: place.detail.bbox[2] - place.detail.bbox[0] },
      },
    ],
  };
}

function stopFor(design: DesignSystem, content: KtxStopContent) {
  return stationStop({ label: content.label, labelOptions: design.components.label });
}

function buildTrip(design: DesignSystem, content: KtxContent): JourneySpec {
  const amber = resolveColour(design, 'route');
  const ktx = design.components.ktx;
  const routeStyle = {
    color: amber,
    width: ktx.path.width,
    ...(ktx.path.casing === undefined ? {} : { casing: ktx.path.casing }),
    ...(ktx.path.underlay === undefined ? {} : { underlay: ktx.path.underlay }),
    glow: false,
  };
  return {
    legs: [
      {
        mode: 'rail',
        points: content.path,
        start: content.start,
        end: content.end,
        path: routeStyle,
        marker: {
          kind: 'train',
          train: { color: amber },
        },
        stop: withoutLabel(stopFor(design, content.destination)),
        via: content.via.map((entry) => ({
          fraction: entry.fraction,
          ...withoutLabel(stopFor(design, entry)),
        })),
      },
    ],
    origin: withoutLabel(stopFor(design, content.origin)),
  };
}

interface ViaPassInput {
  journey: JourneyLayer;
  beats: MarkerSource;
  start: number;
  end: number;
}

function viaPassTime(input: ViaPassInput, fraction: number): number {
  let lo = input.start;
  let hi = input.end;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    const value = input.journey.stateAt(mid, input.beats).legs[0]?.fraction ?? 0;
    if (value < fraction) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

interface KtxLabelInput {
  content: KtxContent;
  design: DesignSystem;
  journey: JourneyLayer;
  beats: MarkerSource;
  cameraAtTime: (time: number) => Camera;
  duration: number;
  viewport: Size;
}

interface ViaLabelInput {
  content: KtxContent;
  design: DesignSystem;
  route: LonLat[];
  exitAt: (at: LonLat) => number;
  pass: ViaPassInput;
  fadeOut: number;
}

function buildViaLabels(input: ViaLabelInput): FadedLabel[] {
  const { content, design, route, exitAt, pass, fadeOut } = input;
  return content.via.map((entry) => {
    const at = pointAlongRoute(route, entry.fraction) ?? route[0]!;
    const time = viaPassTime(pass, entry.fraction);
    const exit = exitAt(at);
    return {
      stop: stopFor(design, entry),
      at,
      window: fadeWindow(time - VIA_LEAD, VIA_FADE, Math.min(time + VIA_HOLD, exit), fadeOut),
    };
  });
}

function createLabels(input: KtxLabelInput): Draw {
  const { content, design, beats, cameraAtTime, duration, viewport } = input;
  const fadeOut = design.motion.duration.fade;
  const route = content.path;
  const originAt = route[0]!;
  const destinationAt = route[route.length - 1]!;
  const startTime = resolveMarkerTime(content.start, beats);
  const endTime = resolveMarkerTime(content.end, beats);
  const exitAt = (at: LonLat) => exitTime(cameraAtTime, at, duration, viewport);
  const pass = { journey: input.journey, beats, start: startTime, end: endTime };
  const viaLabels = buildViaLabels({ content, design, route, exitAt, pass, fadeOut });
  const labels: FadedLabel[] = [
    {
      stop: stopFor(design, content.origin),
      at: originAt,
      window: fadeWindow(-1, 0, exitAt(originAt), fadeOut),
    },
    ...viaLabels,
    {
      stop: stopFor(design, content.destination),
      at: destinationAt,
      window: fadeWindow(endTime - STOP_REVEAL, STOP_FADE, exitAt(destinationAt), fadeOut),
    },
  ];
  return (frame) => drawFadedLabels(frame, labels);
}

function basemapFor<K extends string>(
  design: DesignSystem,
  content: KtxContent<K>,
  journey: JourneyLayer,
  viewport: Size,
): MultiScaleBasemap<K> {
  return multiScaleBasemap<K>({
    places: content.places.map((place) => cityPlace(place)),
    viewport,
    basemap: { ...designKit(design).basemapOptions, edgeFade: BASEMAP_EDGE_FADE },
    select: (frame: Frame) => {
      const fraction = journey.stateAt(frame.time, frame.markers).legs[0]?.fraction ?? 0;
      return fraction > content.switchAfter ? content.places[1]!.key : content.places[0]!.key;
    },
  });
}

function followCamera(trip: JourneySpec) {
  return journeyCamera(trip, {
    span: ({ progress }) =>
      CLOSE_SPAN + (WIDE_SPAN - CLOSE_SPAN) * Math.sin(Math.PI * progress) ** 2,
  });
}

function worldBase(design: DesignSystem, content: KtxContent) {
  return worldLayer(content.world, {
    grid: { step: 1, alpha: 0.45, labels: false },
    land: {
      fill: resolveColour(design, 'land'),
      stroke: resolveColour(design, 'border'),
      width: COAST_WIDTH,
    },
    borders: {
      stroke: resolveColour(design, 'border'),
      width: BORDER_WIDTH,
      alpha: BORDER_ALPHA,
    },
  });
}

export function compileKtx<K extends string>(input: KtxCompileInput<K>) {
  const { name, design, width, height, fps, duration, beats, content, slots, template } = input;
  const viewport: Size = { width, height };
  const trip = buildTrip(design, content);
  const journey = journeyLayer(trip);
  const follow = followCamera(trip);
  const cameraAtTime = (time: number) =>
    lensMapCamera(follow.at(time, viewport, beats), design, viewport);
  const labels = createLabels({
    content,
    design,
    journey,
    beats,
    cameraAtTime,
    duration,
    viewport,
  });
  const basemap = basemapFor(design, content, journey, viewport);
  return video({
    name,
    width,
    height,
    ...(fps === undefined ? {} : { fps }),
    duration,
    markers: beats,
    design,
    look: { shutterAngle: template.shutterAngle ?? SHUTTER_ANGLE },
    attribution: creditAttribution(design, slots),
    camera: (frame: Frame) => lensMapCamera(follow(frame), design, viewport),
    render: [
      (frame) => frame.clear(frame.theme.water),
      worldBase(design, content),
      basemap,
      journey,
      labels,
    ],
  });
}
