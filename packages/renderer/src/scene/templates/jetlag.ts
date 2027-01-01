/** @layout Library-owned Jet Lag template: basemap, team regions, dotted routes, avatar pins, overlays */

import type { ShopColumn } from '../../components/jetlag.ts';
import { componentsFor } from '../../components/kit.ts';
import { stampShake } from '../../components/stamp.ts';
import { clamp01, easeOutCubic, type Easing } from '../../core/animation.ts';
import {
  type Camera,
  type CameraKey,
  type CameraValue,
  screenToWorld,
  type Size,
} from '../../core/camera.ts';
import type { Frame } from '../../core/frame.ts';
import type { Draw } from '../../core/scene.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from '../../core/timeline.ts';
import { designKit } from '../../design/define.ts';
import { type ColourToken, resolveColour, resolveSpace } from '../../design/tokens.ts';
import type { DesignSystem } from '../../design/types.ts';
import { drawRegionFill } from '../../layers/region-fill.ts';
import { drawGeoJSON, type GeoJSONFeatureCollection } from '../../map/geojson.ts';
import {
  cameraForBounds,
  type GeoBounds,
  type LonLat,
  type LonLatBounds,
  worldToLonLat,
} from '../../map/projection.ts';
import { focusOn, type FocusOnOptions } from '../camera-focus.ts';
import type { JetlagSlots, SlotName } from '../slots.ts';
import { creditAttribution, creditMargin, resolveEase } from './common.ts';

const PLATE_MARGIN = 0.03;
const CORNERS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

export interface JetlagCameraKey {
  readonly at: TimeRef;
  readonly bounds: LonLatBounds;
  readonly padding?: number;
  readonly ease?: string;
}

export interface JetlagRouteContent {
  readonly id: string;
  readonly colour: ColourToken;
  readonly points: readonly LonLat[];
  readonly dashed?: boolean;
  readonly start: TimeRef;
  readonly end: TimeRef;
}

export interface JetlagPinContent {
  readonly at: LonLat;
  readonly colour: ColourToken;
  readonly initials: string;
  readonly ribbon: string;
  readonly appearAt?: TimeRef;
}

export interface JetlagDestinationContent {
  readonly at: LonLat;
  readonly colour: ColourToken;
  readonly label?: string;
  readonly appearAt?: TimeRef;
}

export interface JetlagRegionContent {
  readonly data: GeoJSONFeatureCollection;
  readonly teams: Readonly<Record<string, ColourToken>>;
  readonly start: TimeRef;
  readonly end: TimeRef;
}

export interface JetlagPlaceContent {
  readonly at: LonLat;
  readonly label: string;
  readonly appearAt?: TimeRef;
}

export interface JetlagPulseContent {
  readonly at: LonLat;
  readonly colour: ColourToken;
  readonly from?: TimeRef;
  readonly to?: TimeRef;
}

export interface JetlagSectorContent {
  readonly colour: ColourToken;
  readonly from: number;
  readonly to: number;
}

export interface JetlagRadiusContent {
  readonly at: LonLat;
  readonly colour: ColourToken;
  readonly sectors: readonly JetlagSectorContent[];
  readonly icons?: readonly string[];
  readonly from: TimeRef;
  readonly to: TimeRef;
}

export interface JetlagStampContent {
  readonly text: string;
  readonly sublabel?: string;
  readonly colour: ColourToken;
  readonly at: TimeRef;
  readonly duration: number;
}

export interface JetlagCardContent {
  readonly title: string;
  readonly subtitle?: string;
  readonly body?: string;
  readonly colour: ColourToken;
  readonly at: TimeRef;
  readonly duration: number;
}

export interface JetlagShopContent {
  readonly title: string;
  readonly columns: readonly ShopColumn[];
  readonly from: TimeRef;
  readonly to: TimeRef;
}

export interface JetlagScoreboardRow {
  readonly name: string;
  readonly colour: ColourToken;
  readonly value: number;
  readonly progress?: number;
}

export interface JetlagScoreboardContent {
  readonly title?: string;
  readonly rows?: readonly JetlagScoreboardRow[];
  readonly at?: SlotName;
  readonly from?: TimeRef;
  readonly valueAt?: TimeRef;
}

export interface JetlagContent {
  readonly basemap: { readonly data: GeoJSONFeatureCollection };
  readonly regions?: JetlagRegionContent;
  readonly routes: readonly JetlagRouteContent[];
  readonly pins?: readonly JetlagPinContent[];
  readonly destinations?: readonly JetlagDestinationContent[];
  readonly pulses?: readonly JetlagPulseContent[];
  readonly places?: readonly JetlagPlaceContent[];
  readonly radius?: JetlagRadiusContent;
  readonly stamp?: JetlagStampContent;
  readonly card?: JetlagCardContent;
  readonly shop?: JetlagShopContent;
  readonly scoreboard?: JetlagScoreboardContent;
}

export interface JetlagTemplate {
  readonly kind: 'jetlag';
}

export interface JetlagCompileInput {
  readonly name: string;
  readonly design: DesignSystem;
  readonly width: number;
  readonly height: number;
  readonly fps?: number;
  readonly duration: number;
  readonly beats: MarkerSource;
  readonly camera?: readonly JetlagCameraKey[];
  readonly focus?: FocusOnOptions;
  readonly content: JetlagContent;
  readonly slots: JetlagSlots;
  readonly template: JetlagTemplate;
}

interface CameraTrack {
  readonly keys: [TimeRef, Camera, Easing?][];
  readonly cameras: readonly Camera[];
}

function timeAt(ref: TimeRef, beats: MarkerSource): number {
  return resolveMarkerTime(ref, beats, 'jetlag');
}

function windowProgress(time: number, start: number, end: number): number {
  return clamp01((time - start) / Math.max(1e-6, end - start));
}

function cameraFor(key: JetlagCameraKey, viewport: Size): Camera {
  return cameraForBounds(key.bounds, viewport, key.padding ?? 0.05);
}

function partialCamera(value: Partial<Camera>): Camera {
  return {
    x: value.x ?? 0,
    y: value.y ?? 0,
    zoom: value.zoom ?? 480,
    rotation: value.rotation ?? 0,
  };
}

function cameraFromValue(value: CameraValue, viewport: Size): Camera {
  if (Array.isArray(value)) {
    return cameraForBounds(value as unknown as GeoBounds, viewport, 0.05);
  }
  if ('west' in value) {
    return cameraForBounds(value, viewport, value.padding ?? 0.05);
  }
  return partialCamera(value as Partial<Camera>);
}

function keyParts(key: CameraKey): [number, CameraValue, Easing?] {
  if (Array.isArray(key)) {
    return [key[0], key[1], key[2]];
  }
  return [key.at, key.value, key.ease];
}

function boundTrack(
  design: DesignSystem,
  camera: readonly JetlagCameraKey[],
  viewport: Size,
): CameraTrack {
  const cameras = camera.map((key) => cameraFor(key, viewport));
  const keys = camera.map(
    (key, index) =>
      [key.at, cameras[index]!, resolveEase(design, key.ease)] as [TimeRef, Camera, Easing?],
  );
  return { keys, cameras };
}

function focusTrack(
  design: DesignSystem,
  focus: FocusOnOptions,
  beats: MarkerSource,
  viewport: Size,
): CameraTrack {
  const result = focusOn({ ...focus, markers: beats, design, viewport });
  const cameras = result.keys.map((key: CameraKey) => cameraFromValue(keyParts(key)[1], viewport));
  const keys = result.keys.map((key: CameraKey, index: number) => {
    const [at, , ease] = keyParts(key);
    return [at, cameras[index]!, ease] as [TimeRef, Camera, Easing?];
  });
  return { keys, cameras };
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

function basemapLayer(
  design: DesignSystem,
  data: GeoJSONFeatureCollection,
  _plate: { bounds: LonLatBounds; zoom: number },
): Draw | undefined {
  if (data.features.length === 0) {
    return undefined;
  }
  const styles = design.map.styles;
  return (frame: Frame) => {
    drawGeoJSON(frame, data, {
      featureStyle: (feature) => {
        const layer = feature.properties?.layer;
        if (typeof layer !== 'string') {
          return undefined;
        }
        return styles[layer as keyof typeof styles];
      },
    });
  };
}

function regionLayer(design: DesignSystem, region: JetlagRegionContent, beats: MarkerSource): Draw {
  const start = timeAt(region.start, beats);
  const end = timeAt(region.end, beats);
  const colours = Object.fromEntries(
    Object.entries(region.teams).map(([key, token]) => [key, resolveColour(design, token)]),
  );
  const tokens = design.components.regionFill ?? {
    fillAlpha: 0.28,
    borderWidth: resolveSpace(design, 'space.1'),
  };
  return (frame: Frame) => {
    drawRegionFill(frame, region.data, {
      progress: windowProgress(frame.time, start, end),
      colours,
      fillAlpha: tokens.fillAlpha,
      borderWidth: tokens.borderWidth,
    });
  };
}

function routeLayer(design: DesignSystem, route: JetlagRouteContent, beats: MarkerSource): Draw {
  const start = timeAt(route.start, beats);
  const end = timeAt(route.end, beats);
  const colour = resolveColour(design, route.colour);
  const dash = route.dashed ? design.components.track.dash : undefined;
  const casing = design.components.track.casing;
  return (frame: Frame) => {
    frame.track([...route.points], {
      color: colour,
      width: design.components.track.width,
      ...(casing === undefined ? {} : { casing }),
      progress: windowProgress(frame.time, start, end),
      ...(dash === undefined ? {} : { lineDash: [...dash] }),
    });
  };
}

function pulseLayer(design: DesignSystem, pulse: JetlagPulseContent, beats: MarkerSource): Draw {
  const from = timeAt(pulse.from ?? 0, beats);
  const to = timeAt(pulse.to ?? 0, beats);
  return (frame: Frame) => {
    if (frame.time < from || (to > from && frame.time > to)) {
      return;
    }
    componentsFor(design).pulseRing({
      at: pulse.at,
      colour: pulse.colour,
      anchor: 'map',
      progress: frame.time - from,
    })(frame);
  };
}

function pinLayer(design: DesignSystem, pin: JetlagPinContent, beats: MarkerSource): Draw {
  const appear = timeAt(pin.appearAt ?? 0, beats);
  const reveal = design.motion.duration.reveal;
  return (frame: Frame) => {
    componentsFor(design).avatarPin({
      at: pin.at,
      colour: pin.colour,
      initials: pin.initials,
      ribbon: pin.ribbon,
      progress: windowProgress(frame.time, appear, appear + reveal),
    })(frame);
  };
}

function placeTokens(design: DesignSystem) {
  const style = design.type.role.caption;
  return {
    fontFamily: style.fontFamily,
    fontSize: style.fontSize ?? 22,
    weight: style.weight ?? 800,
    paddingX: resolveSpace(design, 'space.3'),
    gap: resolveSpace(design, 'space.2'),
    height: resolveSpace(design, 'space.8'),
    radius: resolveSpace(design, 'space.1'),
  };
}

interface PlaceChipCtx {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly progress: number;
}

function placeChipStyle(design: DesignSystem) {
  const tokens = placeTokens(design);
  return {
    tokens,
    style: {
      fontSize: tokens.fontSize,
      weight: tokens.weight,
      fontFamily: tokens.fontFamily,
      color: resolveColour(design, 'onLine'),
    },
  };
}

function placeChipBox(frame: Frame, design: DesignSystem, ctx: PlaceChipCtx) {
  const { tokens, style } = placeChipStyle(design);
  const width = frame.measureText(ctx.label, style) + tokens.paddingX * 2;
  const left = ctx.x - width / 2;
  const top = ctx.y - tokens.gap - tokens.height;
  const margin = design.space.margin;
  const inside =
    left >= margin &&
    top >= margin &&
    left + width <= frame.width - margin &&
    top + tokens.height <= frame.height - margin;
  return { tokens, style, width, left, top, inside };
}

function drawPlaceChip(frame: Frame, design: DesignSystem, ctx: PlaceChipCtx): void {
  const { tokens, style, width, left, top, inside } = placeChipBox(frame, design, ctx);
  if (!inside) {
    return;
  }
  frame.withAlpha(clamp01(ctx.progress * 2), () => {
    frame.roundedRect([left, top, width, tokens.height], tokens.radius, {
      fill: resolveColour(design, 'ink'),
      alpha: 0.92,
    });
    frame.text(ctx.label, ctx.x, top + tokens.height / 2, {
      ...style,
      align: 'center',
      baseline: 'middle',
    });
  });
  frame.recordFootprint({
    x: left,
    y: top,
    width,
    height: tokens.height,
    role: 'map',
    anchor: [ctx.x, ctx.y],
  });
}

function placeDraws(
  design: DesignSystem,
  places: readonly JetlagPlaceContent[] | undefined,
  beats: MarkerSource,
): Draw[] {
  return (places ?? []).map((place) => placeLayer(design, place, beats));
}

function placeLayer(design: DesignSystem, place: JetlagPlaceContent, beats: MarkerSource): Draw {
  const appear = timeAt(place.appearAt ?? 0, beats);
  const reveal = design.motion.duration.reveal;
  return (frame: Frame) => {
    const progress = windowProgress(frame.time, appear, appear + reveal);
    if (progress <= 0) {
      return;
    }
    const [x, y] = frame.screen(place.at);
    frame.screenSpace(() => drawPlaceChip(frame, design, { label: place.label, x, y, progress }));
  };
}

function destinationLayer(
  design: DesignSystem,
  destination: JetlagDestinationContent,
  beats: MarkerSource,
): Draw {
  const appear = timeAt(destination.appearAt ?? 0, beats);
  const reveal = design.motion.duration.reveal;
  return (frame: Frame) => {
    componentsFor(design).hexBadge({
      at: destination.at,
      colour: destination.colour,
      progress: windowProgress(frame.time, appear, appear + reveal),
      ...(destination.label === undefined ? {} : { label: destination.label }),
    })(frame);
  };
}

function radiusLayer(design: DesignSystem, radius: JetlagRadiusContent, beats: MarkerSource): Draw {
  const from = timeAt(radius.from, beats);
  const to = timeAt(radius.to, beats);
  return (frame: Frame) => {
    const progress = windowProgress(frame.time, from, to);
    if (progress <= 0 || progress >= 1) {
      return;
    }
    componentsFor(design).radiusRing({
      at: radius.at,
      colour: radius.colour,
      sectors: radius.sectors,
      progress: easeOutCubic(progress),
      ...(radius.icons === undefined ? {} : { icons: radius.icons }),
    })(frame);
  };
}

function stampLayer(design: DesignSystem, stamp: JetlagStampContent, beats: MarkerSource): Draw {
  const start = timeAt(stamp.at, beats);
  return (frame: Frame) => {
    const progress = windowProgress(frame.time, start, start + stamp.duration);
    if (progress <= 0 || progress >= 1) {
      return;
    }
    componentsFor(design).stamp({
      text: stamp.text,
      colour: stamp.colour,
      at: 'center',
      progress,
      variant: 'outline',
      ...(stamp.sublabel === undefined ? {} : { sublabel: stamp.sublabel }),
    })(frame);
  };
}

function cardLayer(design: DesignSystem, card: JetlagCardContent, beats: MarkerSource): Draw {
  const start = timeAt(card.at, beats);
  return (frame: Frame) => {
    const progress = windowProgress(frame.time, start, start + card.duration);
    if (progress <= 0 || progress >= 1) {
      return;
    }
    componentsFor(design).cardReveal({
      title: card.title,
      body: card.body,
      colour: card.colour,
      at: 'center',
      progress,
      variant: 'paper',
      ...(card.subtitle === undefined ? {} : { subtitle: card.subtitle }),
    })(frame);
  };
}

function shopLayer(design: DesignSystem, shop: JetlagShopContent, beats: MarkerSource): Draw {
  const from = timeAt(shop.from, beats);
  const to = timeAt(shop.to, beats);
  return (frame: Frame) => {
    const progress = windowProgress(frame.time, from, to);
    if (progress <= 0 || progress >= 1) {
      return;
    }
    componentsFor(design).shopStrip({ title: shop.title, columns: shop.columns, progress })(frame);
  };
}

function scoreboardSlot(input: JetlagCompileInput) {
  const right = input.slots['top-right'];
  if (right?.kind === 'scoreboard') {
    return right;
  }
  const left = input.slots['top-left'];
  return left?.kind === 'scoreboard' ? left : undefined;
}

function scoreboardRows(input: JetlagCompileInput): JetlagScoreboardRow[] {
  const content = input.content.scoreboard;
  if (content?.rows !== undefined && content.rows.length > 0) {
    return [...content.rows];
  }
  const slot = scoreboardSlot(input);
  return slot === undefined ? [] : [...slot.rows];
}

function scoreboardFrom(
  content: JetlagScoreboardContent | undefined,
  input: JetlagCompileInput,
): number {
  if (content === undefined || content.from === undefined) {
    return 0;
  }
  return timeAt(content.from, input.beats);
}

function scoreboardValueAt(
  content: JetlagScoreboardContent | undefined,
  input: JetlagCompileInput,
  from: number,
): number {
  const ref = content?.valueAt ?? content?.from;
  return ref === undefined ? from : timeAt(ref, input.beats);
}

function scoreboardPresentation(
  content: JetlagScoreboardContent | undefined,
  slot: ReturnType<typeof scoreboardSlot>,
) {
  return {
    title: content?.title ?? slot?.title,
    at: content?.at ?? slot?.at ?? 'top-right',
  };
}

function scoreboardConfig(input: JetlagCompileInput) {
  const content = input.content.scoreboard;
  const rows = scoreboardRows(input);
  if (rows.length === 0) {
    return undefined;
  }
  const from = scoreboardFrom(content, input);
  const presentation = scoreboardPresentation(content, scoreboardSlot(input));
  return {
    rows,
    from,
    valueAt: scoreboardValueAt(content, input, from),
    title: presentation.title,
    at: presentation.at,
  };
}

function scoreboardLayer(design: DesignSystem, input: JetlagCompileInput): Draw | undefined {
  const config = scoreboardConfig(input);
  if (config === undefined) {
    return undefined;
  }
  const slide = design.motion.duration.reveal;
  return (frame: Frame) => {
    componentsFor(design).scoreboard({
      ...(config.title === undefined ? {} : { title: config.title }),
      rows: config.rows,
      at: config.at,
      reveal: windowProgress(frame.time, config.from, config.from + slide),
      valueProgress: windowProgress(frame.time, config.valueAt, config.valueAt + slide * 1.4),
    })(frame);
  };
}

function mapShake(design: DesignSystem, content: JetlagContent, time: number, beats: MarkerSource) {
  const stamp = content.stamp;
  if (stamp === undefined) {
    return [0, 0] as const;
  }
  const start = timeAt(stamp.at, beats);
  const progress = windowProgress(time, start, start + stamp.duration);
  if (progress <= 0 || progress >= 1) {
    return [0, 0] as const;
  }
  return stampShake(design, progress);
}

interface JetlagPrepared extends JetlagCompileInput {
  readonly cameras: readonly Camera[];
}

function mapDraws(design: DesignSystem, input: JetlagPrepared): Draw[] {
  const { content, beats } = input;
  const plate = plateFor(input.cameras, { width: input.width, height: input.height }, PLATE_MARGIN);
  const optional: (Draw | undefined)[] = [
    basemapLayer(design, content.basemap.data, plate),
    content.regions === undefined ? undefined : regionLayer(design, content.regions, beats),
    ...content.routes.map((route) => routeLayer(design, route, beats)),
    ...(content.pulses ?? []).map((pulse) => pulseLayer(design, pulse, beats)),
    content.radius === undefined ? undefined : radiusLayer(design, content.radius, beats),
    ...placeDraws(design, content.places, beats),
    ...(content.destinations ?? []).map((entry) => destinationLayer(design, entry, beats)),
    ...(content.pins ?? []).map((pin) => pinLayer(design, pin, beats)),
  ];
  const draws: Draw[] = [(frame) => frame.clear(resolveColour(design, 'land'))];
  for (const draw of optional) {
    if (draw !== undefined) {
      draws.push(draw);
    }
  }
  return draws;
}

function overlayDraws(design: DesignSystem, input: JetlagCompileInput): Draw[] {
  const draws: Draw[] = [];
  const stamp =
    input.content.stamp === undefined
      ? undefined
      : stampLayer(design, input.content.stamp, input.beats);
  const scoreboard = scoreboardLayer(design, input);
  const card =
    input.content.card === undefined
      ? undefined
      : cardLayer(design, input.content.card, input.beats);
  const shop =
    input.content.shop === undefined
      ? undefined
      : shopLayer(design, input.content.shop, input.beats);
  for (const draw of [scoreboard, stamp, card, shop]) {
    if (draw !== undefined) {
      draws.push(draw);
    }
  }
  return draws;
}

function compileInputTrack(input: JetlagCompileInput): CameraTrack {
  const viewport = { width: input.width, height: input.height };
  const bound = boundTrack(input.design, input.camera ?? [], viewport);
  if (input.focus === undefined) {
    return bound;
  }
  const focused = focusTrack(input.design, input.focus, input.beats, viewport);
  return {
    keys: [...bound.keys, ...focused.keys],
    cameras: [...bound.cameras, ...focused.cameras],
  };
}

export function compileJetlag(input: JetlagCompileInput) {
  const { design, content, beats } = input;
  const track = compileInputTrack(input);
  const prepared: JetlagPrepared = { ...input, cameras: track.cameras };
  const map = mapDraws(design, prepared);
  const overlays = overlayDraws(design, input);
  const shaken: Draw = (frame) => {
    const shake = mapShake(design, content, frame.time, beats);
    frame.withTransform({ translate: [shake[0], shake[1]] }, () => {
      map.forEach((draw) => draw(frame));
    });
  };
  return {
    render: [shaken, ...overlays],
    attribution: creditAttribution(design, input.slots, {
      alpha: 0.9,
      margin: creditMargin(design),
    }),
    camera: track.keys,
  };
}
