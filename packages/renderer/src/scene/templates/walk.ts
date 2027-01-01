/** @layout Library-owned local-map template: lens camera, cached basemap plate, Line 4 track, survey grid, tick, journey */

import { componentsFor } from '../../components/kit.ts';
import type { Easing } from '../../core/animation.ts';
import { type Camera, type Size } from '../../core/camera.ts';
import type { Frame } from '../../core/frame.ts';
import { photograph, photoMapCamera } from '../../core/photo.ts';
import type { Draw } from '../../core/scene.ts';
import { type MarkerSource, type TimeRef } from '../../core/timeline.ts';
import { video } from '../../core/video.ts';
import { designKit } from '../../design/define.ts';
import { resolveColour } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
import type { AttributionItem, AttributionOptions } from '../../draw/attribution.ts';
import { isAttributed } from '../../draw/attribution.ts';
import type { FilmLook } from '../../draw/film.ts';
import type { GeoJSONFeatureCollection } from '../../map/geojson.ts';
import {
  journeyLayer,
  type JourneyLeg,
  type JourneyMarkerStyle,
  type JourneyPathStyle,
} from '../../map/journey.ts';
import { basemapLayer } from '../../map/layers.ts';
import { type BakedOsmBasemap, bakeOsmBasemap } from '../../map/osm.ts';
import {
  type BBox,
  cameraForBounds,
  type LonLat,
  type LonLatBounds,
  lonLatToWorld,
  worldToLonLat,
} from '../../map/projection.ts';
import type { JourneyStop } from '../../map/stop.ts';
import { transitLine } from '../../map/transit.ts';
import type { SlotName } from '../slots.ts';
import {
  drawFadedStations,
  exitTime,
  type FadedStation,
  fadeWindow,
  keyedCameraAt,
} from './fade.ts';
import type { HudSlot } from './route.ts';

const VIEWPORT: Size = { width: 1920, height: 1080 };
const DEFAULT_FOCAL = 50;
const DEFAULT_SENSOR = 24;
const PLATE_MARGIN = 1.06;

export interface WalkCameraKey {
  readonly at: TimeRef;
  readonly bounds: LonLatBounds | BBox;
  readonly ease?: string;
}

export interface WalkStationContent {
  readonly at: LonLat;
  readonly stop: JourneyStop;
}

export interface WalkLineContent {
  readonly colour: string;
  readonly points: readonly LonLat[];
  readonly stations?: readonly WalkStationContent[];
}

export interface WalkJourneyContent {
  readonly mode: 'rail' | 'walk';
  readonly points: readonly LonLat[];
  readonly start: TimeRef;
  readonly end: TimeRef;
  readonly from?: number;
  readonly path?: JourneyPathStyle;
  readonly marker: JourneyMarkerStyle;
  readonly stop: JourneyStop;
  readonly origin?: JourneyStop;
}

export interface WalkContent {
  readonly basemap: GeoJSONFeatureCollection;
  readonly line: WalkLineContent;
  readonly journey: WalkJourneyContent;
  readonly tick: string;
}

export interface WalkTemplate {
  readonly kind: 'walk';
  readonly surveyGrid?: boolean;
  readonly look?: FilmLook;
}

export interface WalkCompileInput {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly duration: number;
  readonly beats: MarkerSource;
  readonly camera: readonly WalkCameraKey[];
  readonly content: WalkContent;
  readonly slots: Partial<Record<SlotName, HudSlot>>;
  readonly template: WalkTemplate;
}

function lensCamera(bounds: LonLatBounds | BBox, design: DesignSystem): Camera {
  const lens = design.motion.camera.lens;
  const base = cameraForBounds(bounds, VIEWPORT);
  const focal = lens.focal ?? DEFAULT_FOCAL;
  const sensor = lens.sensorHeight ?? DEFAULT_SENSOR;
  const focus = (VIEWPORT.height / base.zoom) * (focal / sensor);
  const photo = photograph({
    eye: [base.x, base.y - focus * design.motion.camera.tilt, focus],
    target: [base.x, base.y, 0],
    focal,
    sensorHeight: sensor,
    stop: lens.stop,
    focus,
  });
  return photoMapCamera(photo, VIEWPORT);
}

function resolveEase(design: DesignSystem, token: string | undefined): Easing | undefined {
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

function viewUnion(cameras: readonly Camera[], margin: number): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const camera of cameras) {
    const halfW = VIEWPORT.width / 2 / camera.zoom;
    const halfH = VIEWPORT.height / 2 / camera.zoom;
    minX = Math.min(minX, camera.x - halfW);
    maxX = Math.max(maxX, camera.x + halfW);
    minY = Math.min(minY, camera.y - halfH);
    maxY = Math.max(maxY, camera.y + halfH);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const halfW = ((maxX - minX) / 2) * margin;
  const halfH = ((maxY - minY) / 2) * margin;
  const [west, north] = worldToLonLat([cx - halfW, cy - halfH]);
  const [east, south] = worldToLonLat([cx + halfW, cy + halfH]);
  return [west, south, east, north];
}

function plateLayer(
  design: DesignSystem,
  data: GeoJSONFeatureCollection,
  cameras: readonly Camera[],
): Draw {
  const region = viewUnion(cameras, PLATE_MARGIN);
  const [minX] = lonLatToWorld([region[0], region[1]]);
  const [maxX] = lonLatToWorld([region[2], region[3]]);
  const zoom = cameras.reduce((peak, camera) => Math.max(peak, camera.zoom), 0);
  const width = Math.max(1, Math.round((maxX - minX) * zoom));
  const options = designKit(design).basemapOptions;
  let plate: BakedOsmBasemap | null | undefined;
  let fallback: Draw | undefined;
  return (frame: Frame): void => {
    if (isAttributed(data)) {
      frame.credit(data);
    }
    if (plate === undefined) {
      plate = bakeOsmBasemap(region, data, { ...options, width, viewport: VIEWPORT }) ?? null;
      fallback = plate === null ? basemapLayer(data, options) : undefined;
    }
    if (plate) {
      const camera = frame.camera;
      const [x, y] = frame.worldToScreen(plate.at, camera);
      frame.image(plate.image, [x, y], {
        width: plate.size.width * camera.zoom,
        height: plate.size.height * camera.zoom,
      });
      return;
    }
    fallback?.(frame);
  };
}

function lineLayer(design: DesignSystem, line: WalkLineContent): Draw {
  return transitLine({
    points: [...line.points],
    color: line.colour,
    width: design.components.track.width,
    casing: design.components.track.casing,
  });
}

function stationsLayer(
  line: WalkLineContent,
  cameraAtTime: (time: number) => Camera,
  duration: number,
  fadeOut: number,
): Draw {
  const stations: FadedStation[] = (line.stations ?? []).map((station) => ({
    stop: station.stop,
    at: station.at,
    window: fadeWindow(-1, 0, exitTime(cameraAtTime, station.at, duration, VIEWPORT), fadeOut),
  }));
  return (frame) => drawFadedStations(frame, stations);
}

function journeyLayerFor(content: WalkJourneyContent): Draw {
  const leg: JourneyLeg = {
    mode: content.mode,
    points: [...content.points],
    start: content.start,
    end: content.end,
    marker: content.marker,
    stop: content.stop,
    path: content.path ?? false,
    ...(content.from === undefined ? {} : { from: content.from }),
  };
  const spec =
    content.origin === undefined ? { legs: [leg] } : { legs: [leg], origin: content.origin };
  return journeyLayer(spec);
}

function creditAttribution(
  design: DesignSystem,
  slots: Partial<Record<SlotName, HudSlot>>,
): AttributionItem | readonly AttributionItem[] {
  const options: AttributionOptions = {
    position: 'bottom-right',
    fontSize: design.type.role.credit.fontSize ?? 24,
    color: resolveColour(design, 'credit'),
    alpha: 1,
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

export function compileWalk(input: WalkCompileInput) {
  const { name, design, width, height, fps, duration, beats, camera, content, slots, template } =
    input;
  const cameras = camera.map((key) => lensCamera(key.bounds, design));
  const keys: [TimeRef, Camera, Easing?][] = camera.map((key, index) => [
    key.at,
    cameras[index]!,
    resolveEase(design, key.ease),
  ]);
  const cameraAtTime = keyedCameraAt(keys, beats, duration, { width, height });
  const fadeOut = design.motion.duration.fade;
  const ui = componentsFor(design);
  const render: Draw[] = [
    plateLayer(design, content.basemap, cameras),
    ...(template.surveyGrid === false ? [] : [ui.surveyGrid({})]),
    lineLayer(design, content.line),
    stationsLayer(content.line, cameraAtTime, duration, fadeOut),
    ui.tick({ label: content.tick }),
    journeyLayerFor(content.journey),
  ];
  return video({
    name,
    width,
    height,
    ...(fps === undefined ? {} : { fps }),
    duration,
    markers: beats,
    design,
    ...(template.look === undefined ? {} : { look: template.look }),
    attribution: creditAttribution(design, slots),
    camera: keys,
    render,
  });
}
