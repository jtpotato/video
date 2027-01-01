/** @layout Library-owned route template: basemap, line layers, journey marker, pill strip, callout, credit */

import { componentsFor } from '../../components/kit.ts';
import type { Easing } from '../../core/animation.ts';
import { type Camera, screenToWorld, type Size } from '../../core/camera.ts';
import type { Draw } from '../../core/scene.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../../core/timeline.ts';
import { designKit } from '../../design/define.ts';
import { resolveColour, resolveSpace, resolveText } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
import type { AttributionItem, AttributionOptions } from '../../draw/attribution.ts';
import type { GeoJSONFeatureCollection } from '../../map/geojson.ts';
import { arrivalLeg, journeyLayer, type JourneyLeg } from '../../map/journey.ts';
import { createBakedBasemap } from '../../map/osm.ts';
import {
  cameraForBounds,
  type LonLat,
  type LonLatBounds,
  worldToLonLat,
} from '../../map/projection.ts';
import { type JourneyStop, type JourneyStopSymbol, stationStop } from '../../map/stop.ts';
import { transitLine } from '../../map/transit.ts';
import type { SlotName } from '../slots.ts';

const PLATE_MARGIN = 0.03;
const REVEAL_BEFORE = 0.1;
const MAX_LINE_LABELS = 2;
const CORNERS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

export interface RouteBasemapContent {
  readonly data: GeoJSONFeatureCollection;
}

export interface RouteStationContent {
  readonly at: LonLat;
  readonly label: string;
  readonly code?: string;
}

export interface RouteLineContent {
  readonly id: string;
  readonly colour: string;
  readonly points: readonly LonLat[];
  readonly stations?: readonly RouteStationContent[];
}

export interface RouteStopContent {
  readonly symbol?: JourneyStopSymbol;
  readonly label?: JourneyStop['label'];
}

export interface RouteJourneyContent {
  readonly points: readonly LonLat[];
  readonly start: TimeRef;
  readonly end: TimeRef;
  readonly colour: string;
  readonly name: string;
  readonly code: string;
  readonly at?: LonLat;
  readonly revealAt?: TimeRef;
  readonly revealOffset?: number;
  readonly marker?: 'pin' | 'bus';
  readonly calloutColour?: string;
  readonly stop?: RouteStopContent;
  readonly origin?: { readonly colour: string };
}

export interface RouteContent {
  readonly basemap: RouteBasemapContent;
  readonly lines: readonly RouteLineContent[];
  readonly journey: RouteJourneyContent;
}

export interface RouteTemplate {
  readonly kind: 'route';
  readonly maxLineLabels?: number;
  readonly plateMargin?: number;
}

export interface FilmCameraKey {
  readonly at: TimeRef;
  readonly bounds: LonLatBounds;
  readonly padding?: number;
  readonly ease?: string;
}

export type HudSlot =
  | { readonly kind: 'pills'; readonly lines: readonly string[] }
  | { readonly kind: 'title'; readonly eyebrow: string; readonly title: string }
  | { readonly kind: 'credit'; readonly text?: string; readonly licence?: string };

export interface RouteCompileInput {
  readonly design: DesignSystem;
  readonly viewport: Size;
  readonly beats: MarkerSource;
  readonly camera: readonly FilmCameraKey[];
  readonly content: RouteContent;
  readonly slots: Partial<Record<SlotName, HudSlot>>;
  readonly template: RouteTemplate;
}

function cameraFor(key: FilmCameraKey, viewport: Size): Camera {
  return cameraForBounds(key.bounds, viewport, key.padding ?? 0.05);
}

function plateFor(cameras: readonly Camera[], viewport: Size, margin: number) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  let zoom = 0;
  for (const camera of cameras) {
    zoom = Math.max(zoom, camera.zoom);
    for (const corner of CORNERS) {
      const point: [number, number] = [corner[0] * viewport.width, corner[1] * viewport.height];
      const [lon, lat] = worldToLonLat(screenToWorld(point, camera, viewport));
      west = Math.min(west, lon);
      south = Math.min(south, lat);
      east = Math.max(east, lon);
      north = Math.max(north, lat);
    }
  }
  const padX = (east - west) * margin;
  const padY = (north - south) * margin;
  return {
    bounds: { west: west - padX, south: south - padY, east: east + padX, north: north + padY },
    zoom,
  };
}

function resolveEase(design: DesignSystem, token: string | undefined) {
  if (token === undefined) {
    return undefined;
  }
  const key = token.replace(/^ease\./, '') as keyof DesignSystem['motion']['ease'];
  const ease = design.motion.ease[key];
  if (ease === undefined) {
    throw new Error(`Unknown ease token "${token}"`);
  }
  return ease;
}

function creditAttribution(
  design: DesignSystem,
  slots: Partial<Record<SlotName, HudSlot>>,
): AttributionItem | readonly AttributionItem[] {
  const options: AttributionOptions = {
    position: 'bottom-right',
    margin: resolveSpace(design, 'space.6'),
    fontSize: design.type.role.credit.fontSize ?? 24,
    color: resolveColour(design, 'credit'),
    alpha: 0.9,
  };
  const credit = slots.credit;
  if (credit?.kind === 'credit' && credit.text !== undefined) {
    const entry =
      credit.licence === undefined
        ? { text: credit.text }
        : { text: credit.text, licence: credit.licence };
    return [entry, options];
  }
  return options;
}

function pillsLayerFor(
  design: DesignSystem,
  slots: Partial<Record<SlotName, HudSlot>>,
): Draw | undefined {
  const entries = Object.entries(slots) as [SlotName, HudSlot | undefined][];
  const found = entries.find(([, slot]) => slot?.kind === 'pills');
  if (found === undefined || found[1]?.kind !== 'pills') {
    return undefined;
  }
  const slot = found[0];
  const pills = found[1];
  return componentsFor(design).pillStrip({ lines: pills.lines, at: slot });
}

function lineLayers(design: DesignSystem, content: RouteContent, maxLabels: number): Draw[] {
  const kit = designKit(design);
  const station = kit.stationStyle;
  const stationOverride = {
    radius: station.radius,
    fill: station.fill,
    dotColor: station.dotColor,
    ringWidth: station.ringWidth,
    codeStyle: kit.codeStyle,
  };
  const labelStyle = {
    fontSize: resolveText(design, 'text-caption').fontSize ?? 24,
    color: resolveColour(design, 'ink'),
    strokeWidth: resolveSpace(design, 'space.1'),
  };
  return content.lines.map((line) =>
    transitLine({
      points: [...line.points],
      color: line.colour,
      width: design.components.track.width,
      casing: design.components.track.casing,
      stationStyle: stationOverride,
      labelStyle,
      stations: (line.stations ?? []).slice(0, maxLabels).map((entry) => ({
        at: entry.at,
        label: entry.label,
        ...(entry.code === undefined ? {} : { code: entry.code }),
      })),
    }),
  );
}

function basemapLayer(
  design: DesignSystem,
  data: GeoJSONFeatureCollection,
  plate: { bounds: LonLatBounds; zoom: number },
): Draw {
  return createBakedBasemap(plate.bounds, data, {
    ...designKit(design).basemapOptions,
    targetZoom: plate.zoom,
    oversample: 1.5,
    missingPlatform: 'silent',
  });
}

function journeyLegFor(
  design: DesignSystem,
  journey: RouteJourneyContent,
  referenceZoom: number,
): JourneyLeg {
  if (journey.marker === 'bus') {
    return {
      mode: 'bus',
      points: [...journey.points],
      start: journey.start,
      end: journey.end,
      path: { color: journey.colour, casing: design.components.track.casing },
      marker: { kind: 'bus', bus: { color: journey.colour } },
      stop: journey.stop ?? { symbol: 'bus' },
    };
  }
  const kit = designKit(design);
  return arrivalLeg({
    points: [...journey.points],
    start: journey.start,
    end: journey.end,
    marker: {
      pin: {
        ...kit.pinStyle,
        color: journey.colour,
        metres: undefined,
        size: resolveSpace(design, 'space.6'),
      },
    },
    stop: journey.stop ?? stationStop({ color: journey.colour, mode: 'world', referenceZoom }),
  });
}

function arrivalLayer(
  design: DesignSystem,
  journey: RouteJourneyContent,
  referenceZoom: number,
): Draw {
  const leg = journeyLegFor(design, journey, referenceZoom);
  const origin =
    journey.origin === undefined
      ? undefined
      : stationStop({ color: journey.origin.colour, mode: 'world', referenceZoom });
  return journeyLayer(origin === undefined ? leg : { legs: [leg], origin });
}

function calloutLayer(
  design: DesignSystem,
  journey: RouteJourneyContent,
  beats: MarkerSource,
  referenceZoom: number,
): Draw {
  return componentsFor(design).featuredCallout({
    at: journey.at ?? journey.points[journey.points.length - 1]!,
    name: journey.name,
    code: journey.code,
    colour: journey.calloutColour ?? journey.colour,
    referenceZoom,
    revealAt:
      resolveMarkerTime(journey.revealAt ?? journey.end, beats, 'route') -
      (journey.revealOffset ?? REVEAL_BEFORE),
  });
}

function cameraKeysFor(
  design: DesignSystem,
  camera: readonly FilmCameraKey[],
  cameras: readonly Camera[],
): [TimeRef, Camera, Easing?][] {
  return camera.map((key, index) => [key.at, cameras[index]!, resolveEase(design, key.ease)]);
}

export function compileRoute(input: RouteCompileInput) {
  const { design, viewport, beats, camera, content, slots, template } = input;
  const cameras = camera.map((key) => cameraFor(key, viewport));
  const plate = plateFor(cameras, viewport, template.plateMargin ?? PLATE_MARGIN);
  const referenceZoom = cameras[0]!.zoom;
  const journey = content.journey;
  const pills = pillsLayerFor(design, slots);
  const render: Draw[] = [
    basemapLayer(design, content.basemap.data, plate),
    ...lineLayers(design, content, template.maxLineLabels ?? MAX_LINE_LABELS),
    ...(pills === undefined ? [] : [pills]),
    arrivalLayer(design, journey, referenceZoom),
    calloutLayer(design, journey, beats, referenceZoom),
  ];
  return {
    render,
    attribution: creditAttribution(design, slots),
    camera: cameraKeysFor(design, camera, cameras),
  };
}
