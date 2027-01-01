/** @layout Library-owned route template: basemap, line layers, journey marker, callout, credit */

import { componentsFor } from '../../components/kit.ts';
import type { Easing } from '../../core/animation.ts';
import { type Camera, screenToWorld, type Size } from '../../core/camera.ts';
import type { Draw } from '../../core/scene.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../../core/timeline.ts';
import { designKit } from '../../design/define.ts';
import { resolveColour, resolveSpace, resolveText } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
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
import type { CreditSlots } from '../slots.ts';
import { creditAttribution, creditMargin, resolveEase } from './common.ts';

const PLATE_MARGIN = 0.03;
const REVEAL_BEFORE = 0.1;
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
  readonly labelOptions?: JourneyStop['labelOptions'];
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
}

export interface FilmCameraKey {
  readonly at: TimeRef;
  readonly bounds: LonLatBounds;
  readonly padding?: number;
  readonly ease?: string;
}

export interface RouteCompileInput {
  readonly design: DesignSystem;
  readonly viewport: Size;
  readonly beats: MarkerSource;
  readonly camera: readonly FilmCameraKey[];
  readonly content: RouteContent;
  readonly slots: CreditSlots;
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

function lineLayers(design: DesignSystem, content: RouteContent, referenceZoom: number): Draw[] {
  const kit = designKit(design);
  const station = kit.stationStyle;
  const stationOverride = {
    radius: station.radius,
    fill: station.fill,
    dotColor: station.dotColor,
    ringWidth: station.ringWidth,
    codeStyle: kit.codeStyle,
    mode: 'world' as const,
    referenceZoom,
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
      stations: (line.stations ?? []).map((entry) => ({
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

function busPath(design: DesignSystem, journey: RouteJourneyContent, referenceZoom: number) {
  const route = design.components.route;
  return {
    color: journey.colour,
    casing: route?.casing ?? design.components.track.casing,
    mode: 'world' as const,
    referenceZoom,
    ...(route === undefined
      ? {}
      : {
          width: route.width,
          ...(route.underlay === undefined ? {} : { underlay: route.underlay }),
        }),
  };
}

function worldStop<T extends object>(stop: T, referenceZoom: number): T {
  return { ...stop, mode: 'world', referenceZoom };
}

function busLeg(
  design: DesignSystem,
  journey: RouteJourneyContent,
  referenceZoom: number,
): JourneyLeg {
  return {
    mode: 'bus',
    points: [...journey.points],
    start: journey.start,
    end: journey.end,
    path: busPath(design, journey, referenceZoom),
    marker: { kind: 'bus', bus: { color: journey.colour, mode: 'world', referenceZoom } },
    stop: journey.stop ?? { symbol: 'bus', mode: 'world', referenceZoom },
  };
}

function pinLeg(
  design: DesignSystem,
  journey: RouteJourneyContent,
  referenceZoom: number,
): JourneyLeg {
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
        mode: 'world',
        referenceZoom,
      },
    },
    stop: journey.stop ?? stationStop({ color: journey.colour, mode: 'world', referenceZoom }),
  });
}

function journeyLegFor(
  design: DesignSystem,
  journey: RouteJourneyContent,
  referenceZoom: number,
): JourneyLeg {
  return journey.marker === 'bus'
    ? busLeg(design, journey, referenceZoom)
    : pinLeg(design, journey, referenceZoom);
}

function arrivalLayer(
  design: DesignSystem,
  journey: RouteJourneyContent,
  referenceZoom: number,
): Draw {
  const worldJourney =
    journey.stop === undefined
      ? journey
      : { ...journey, stop: worldStop(journey.stop, referenceZoom) };
  const leg = journeyLegFor(design, worldJourney, referenceZoom);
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
  const { design, viewport, beats, camera, content, slots } = input;
  const cameras = camera.map((key) => cameraFor(key, viewport));
  const plate = plateFor(cameras, viewport, PLATE_MARGIN);
  const referenceZoom = cameras[0]!.zoom;
  const journey = content.journey;
  const render: Draw[] = [
    basemapLayer(design, content.basemap.data, plate),
    ...lineLayers(design, content, referenceZoom),
    arrivalLayer(design, journey, referenceZoom),
    calloutLayer(design, journey, beats, referenceZoom),
  ];
  return {
    render,
    attribution: creditAttribution(design, slots, {
      alpha: 0.9,
      margin: creditMargin(design),
    }),
    camera: cameraKeysFor(design, camera, cameras),
  };
}
