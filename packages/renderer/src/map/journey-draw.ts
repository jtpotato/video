/** @layout Journey drawing: leg paths, travellers, stops, vias, and arrival legs */

import { clamp01, type Easing, FADE_EASE, fadeWindow, MOTION_EASE } from '../core/animation.ts';
import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TimeRef } from '../core/timeline.ts';
import { drawLabel } from '../draw/label.ts';
import {
  drawPlaceLabel,
  type PlaceLabel,
  type PlaceLabelOptions,
  type StopLabel,
} from '../draw/place-label.ts';
import {
  type JourneyLeg,
  type JourneyMarkerStyle,
  type JourneyMode,
  type JourneyOptions,
  type JourneyPathStyle,
  type ResolvedJourney,
  type ResolvedJourneyLeg,
  resolveJourney,
} from './journey-spec.ts';
import {
  drawPeakMarker,
  drawPin,
  type PinOptions,
  type PinStyle,
  pointAlongRoute,
} from './overlay.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';
import type { JourneyStop, JourneyStopSymbol, JourneyVia } from './stop.ts';
import {
  type BusOptions,
  drawBus,
  drawBusStop,
  drawStation,
  drawTrack,
  drawTrain,
  type StationOptions,
  type TrainOptions,
} from './transit.ts';

const DEFAULT_LABEL_REVEAL = -0.35;
const DEFAULT_LABEL_FADE = 0.6;
const DEFAULT_PULSE = 1.8;

/**
 * Options for `arrivalLeg()`.
 *
 * Stop decoration can be passed either as top-level `JourneyStop` fields (`label`,
 * `labelOffset`, `labelOptions`, `labelReveal`, `labelFade`, `pulse`,
 * `showBeforeArrival`, `peak`, `bus`, `alpha`) or through `stop`, which is merged last
 * and wins on conflicts. `station` styles the station badge (including its `label`
 * string); when the stop also sets `label`, the station label is ignored so only one
 * label draws.
 */
export interface ArrivalLegOptions extends Partial<
  Omit<JourneyStop, 'symbol' | 'station' | 'label' | 'labelOffset' | 'labelOptions'>
> {
  /** Ordered lon/lat waypoints ending at the arrival point. */
  points: LonLat[];
  /** Start time in seconds, a marker name, or a `[name, offset]` reference. */
  start: TimeRef;
  /** Travel duration in seconds. */
  duration?: number;
  /** End time, marker name, or `[name, offset]` reference as an alternative to `duration`. */
  end?: TimeRef;
  /** Intermediate stops faded in and out as the traveller passes them. */
  via?: readonly JourneyVia[];
  /** Fraction of the path (0..1) where travel begins (default 0). */
  from?: number;
  /** Station badge style for the arrival stop (location, camera, and pulse are managed by the stop). */
  station?: Omit<StationOptions, 'location' | 'camera' | 'pulse'>;
  /** Arrival stop place label. */
  label?: PlaceLabel;
  /** Offset for the label in map-scaled pixels (default `[0, -150]`; see `PlaceLabelOptions.offset`). */
  labelOffset?: Vec2;
  /** Plate options for the arrival label. */
  labelOptions?: Omit<PlaceLabelOptions, 'offset' | 'alpha'>;
  /** Pin style for the travelling marker. */
  pin?: PinStyle;
  /** Travel mode (default `'rail'`). */
  mode?: JourneyMode;
  /** Easing for travel progress (default `MOTION_EASE` = `easeInOutCubic`). */
  ease?: Easing;
  /** Leg path style, or `false` to hide the path (default `false`). */
  path?: JourneyPathStyle | false;
  /** Stop symbol drawn at the arrival point (default `'station'`). */
  symbol?: JourneyStopSymbol;
  /** Extra stop decoration options merged over the top-level fields and defaults. */
  stop?: Partial<JourneyStop>;
}

type ArrivalStopOptions = Pick<
  ArrivalLegOptions,
  'station' | 'label' | 'labelOffset' | 'labelOptions' | 'symbol' | 'stop'
> &
  Partial<Omit<JourneyStop, 'symbol' | 'station' | 'label' | 'labelOffset' | 'labelOptions'>>;

function arrivalStop(options: ArrivalStopOptions): JourneyStop {
  const { station, label, labelOffset, labelOptions, symbol, stop, ...rest } = options;
  return {
    symbol: symbol ?? 'station',
    ...rest,
    ...(labelOptions === undefined
      ? {}
      : { labelOptions: labelOptions as JourneyStop['labelOptions'] }),
    ...(station === undefined ? {} : { station }),
    ...(label === undefined ? {} : { label }),
    labelOffset: labelOffset ?? [0, -150],
    ...stop,
  } as JourneyStop;
}

/**
 * Build a single-leg arrival: a pinned traveller moves along `points` and arrives at
 * a station badge and place label, with the approach path hidden.
 *
 * Top-level stop fields (`label`, `labelOffset`, `labelOptions`, `pulse`,
 * `showBeforeArrival`, …) configure the arrival stop; `stop` overrides them.
 *
 * @param options Arrival path, timing, and stop styling.
 */
export function arrivalLeg(options: ArrivalLegOptions): JourneyLeg {
  const { points, start, duration, end, from, pin, mode, ease, path, via, ...stopOptions } =
    options;
  return {
    mode: mode ?? 'rail',
    points,
    start,
    duration,
    end,
    from,
    ...(via === undefined ? {} : { via }),
    ease: ease ?? MOTION_EASE,
    path: path ?? false,
    marker: pin ? { pin } : 'pin',
    stop: arrivalStop(stopOptions),
  };
}

/** Result of drawing a journey, for derived overlays anchored to it. */
export interface JourneyResult {
  /** Resolved timing and marker location at the current frame time. */
  state: ResolvedJourney;
  /** Screen position of the travelling marker anchor (pin tip or train center), when drawn. */
  at: Vec2 | undefined;
  /** Screen positions of drawn stops: origin first, then each leg's stop. */
  stops: Vec2[];
}

const MODE_PATH: Record<JourneyMode, JourneyPathStyle> = {
  rail: { width: 12, casing: true },
  walk: { width: 7, casing: true },
  flight: { width: 5 },
  bus: { width: 9, casing: true, lineDash: [18, 12] },
};

function legPathStyle(frame: Frame, leg: JourneyLeg): JourneyPathStyle {
  const color = leg.mode === 'rail' ? frame.theme.border : frame.theme.accent;
  return {
    ...MODE_PATH[leg.mode],
    color,
    ...(leg.path === false ? {} : leg.path),
  };
}

interface JourneyDraw {
  frame: Frame;
  camera: Camera;
  alpha: number;
}

function drawLegPath(draw: JourneyDraw, entry: ResolvedJourneyLeg): void {
  if (entry.leg.path === false) {
    return;
  }
  const style = legPathStyle(draw.frame, entry.leg);
  const { underlay, ...track } = style;
  if (underlay !== undefined && underlay > 0) {
    drawTrack(draw.frame, {
      ...track,
      points: entry.leg.points,
      camera: draw.camera,
      progress: 1,
      alpha: (track.alpha ?? 1) * underlay * draw.alpha,
    });
  }
  drawTrack(draw.frame, {
    ...track,
    points: entry.leg.points,
    camera: draw.camera,
    progress: entry.fraction,
    alpha: (track.alpha ?? 1) * draw.alpha,
  });
}

interface MarkerConfig {
  kind: 'pin' | 'train' | 'bus' | false;
  pin?: Omit<PinOptions, 'location' | 'camera' | 'pulse' | 'label'>;
  train?: Omit<TrainOptions, 'points' | 'camera' | 'progress'>;
  bus?: Omit<BusOptions, 'location' | 'camera' | 'pulse'>;
}

function markerKind(marker: JourneyMarkerStyle | undefined): MarkerConfig['kind'] {
  if (marker === false) {
    return false;
  }
  if (marker === 'bus') {
    return 'bus';
  }
  if (marker === 'train') {
    return 'train';
  }
  return 'pin';
}

function markerConfig(leg: JourneyLeg): MarkerConfig {
  const marker = leg.marker;
  if (!marker || typeof marker === 'string') {
    return { kind: markerKind(marker) };
  }
  return {
    kind: marker.kind ?? (marker.bus ? 'bus' : marker.train ? 'train' : 'pin'),
    pin: marker.pin,
    train: marker.train,
    bus: marker.bus,
  };
}

function drawTravellerTrain(
  draw: JourneyDraw,
  entry: ResolvedJourneyLeg,
  config: MarkerConfig,
): Vec2 | undefined {
  return drawTrain(draw.frame, {
    ...config.train,
    points: entry.leg.points,
    camera: draw.camera,
    progress: entry.fraction,
    alpha: (config.train?.alpha ?? 1) * draw.alpha,
  });
}

function drawTravellerPin(
  draw: JourneyDraw,
  config: MarkerConfig,
  location: LonLat,
): Vec2 | undefined {
  return drawPin(draw.frame, {
    ...config.pin,
    location,
    camera: draw.camera,
    alpha: (config.pin?.alpha ?? 1) * draw.alpha,
  });
}

function drawTravellerBus(
  draw: JourneyDraw,
  config: MarkerConfig,
  location: LonLat,
): Vec2 | undefined {
  return drawBus(draw.frame, {
    ...config.bus,
    location,
    camera: draw.camera,
    alpha: (config.bus?.alpha ?? 1) * draw.alpha,
  });
}

function drawTraveller(draw: JourneyDraw, state: ResolvedJourney): Vec2 | undefined {
  const active = state.legs[state.index];
  if (!active || !state.location) {
    return undefined;
  }
  const config = markerConfig(active.leg);
  if (config.kind === 'train') {
    return drawTravellerTrain(draw, active, config);
  }
  if (config.kind === 'bus') {
    return drawTravellerBus(draw, config, state.location);
  }
  if (config.kind !== 'pin') {
    return undefined;
  }
  return drawTravellerPin(draw, config, state.location);
}

interface StopDraw {
  frame: Frame;
  camera: Camera;
  location: LonLat;
  stop: JourneyStop;
  mode: JourneyMode;
  alpha: number;
  arrived: boolean;
  labelAlpha: number;
  marker: MarkerConfig['kind'];
  showBeforeArrival: boolean;
}

function stopLabelAlpha(
  entry: ResolvedJourneyLeg,
  stop: JourneyStop,
  time: number,
  explicit: boolean,
): number {
  if (explicit) {
    return entry.arrived ? 1 : 0;
  }
  return fadeWindow(time, {
    inAt: entry.end + (stop.labelReveal ?? DEFAULT_LABEL_REVEAL),
    inDuration: Math.max(0, stop.labelFade ?? DEFAULT_LABEL_FADE),
    outAt: Infinity,
    outDuration: 0,
    ease: FADE_EASE,
  });
}

function stopPulse(
  frame: Frame,
  stop: JourneyStop,
  symbol: JourneyStopSymbol,
  arrived: boolean,
): number | undefined {
  if (!arrived || stop.pulse === false) {
    return undefined;
  }
  const period = stop.pulse ?? (symbol === 'station' || symbol === 'bus' ? DEFAULT_PULSE : 0);
  return period > 0 ? frame.pulse(period) : undefined;
}

function defaultStopSymbol(mode: JourneyMode): JourneyStopSymbol {
  if (mode === 'rail') {
    return 'station';
  }
  if (mode === 'bus') {
    return 'bus';
  }
  return 'none';
}

function stopSymbol(stop: JourneyStop, mode: JourneyMode): JourneyStopSymbol {
  return stop.symbol ?? defaultStopSymbol(mode);
}

function drawPeakStop(draw: StopDraw, stopAlpha: number, anchor: Vec2): void {
  const scale = mapScale(draw.camera);
  const peak = draw.stop.peak;
  drawPeakMarker(draw.frame, anchor, {
    ...peak,
    radius: (peak?.radius ?? 12) * scale,
    lineWidth: (peak?.lineWidth ?? 3.5) * scale,
    alpha: (peak?.alpha ?? 1) * stopAlpha,
  });
}

function drawBusStopSymbol(draw: StopDraw, symbol: JourneyStopSymbol, stopAlpha: number): void {
  const { frame, stop } = draw;
  drawBusStop(frame, {
    ...stop.bus,
    location: draw.location,
    camera: draw.camera,
    pulse: stopPulse(frame, stop, symbol, draw.arrived),
    alpha: (stop.bus?.alpha ?? 1) * stopAlpha,
  });
}

function drawPointStopSymbol(
  draw: StopDraw,
  symbol: JourneyStopSymbol,
  stopAlpha: number,
  anchor: Vec2,
): void {
  if (symbol === 'peak') {
    drawPeakStop(draw, stopAlpha, anchor);
    return;
  }
  if (symbol === 'bus') {
    drawBusStopSymbol(draw, symbol, stopAlpha);
  }
}

function stopAnchor(draw: StopDraw): Vec2 {
  return draw.frame.toScreen(lonLatToWorld(draw.location), draw.camera);
}

function stopSymbolAlpha(draw: StopDraw, symbol: JourneyStopSymbol): number {
  const base = (draw.stop.alpha ?? 1) * draw.alpha;
  return symbol === 'peak' ? base * draw.labelAlpha : base;
}

type LegacyStationBadge = NonNullable<JourneyStop['station']> & { label?: StopLabel };

function drawStationStop(draw: StopDraw, symbol: JourneyStopSymbol, stopAlpha: number): void {
  const { frame, stop } = draw;
  const { label: stationLabel, ...station } = (stop.station ?? {}) as LegacyStationBadge;
  const label =
    stop.label === undefined && stationLabel !== undefined ? { label: stationLabel } : {};
  drawStation(frame, {
    ...station,
    ...label,
    location: draw.location,
    camera: draw.camera,
    pulse: stopPulse(frame, stop, symbol, draw.arrived),
    alpha: (stop.station?.alpha ?? 1) * stopAlpha,
  });
}

function drawStopSymbolAt(
  draw: StopDraw,
  symbol: JourneyStopSymbol,
  anchor: Vec2,
  stopAlpha: number,
): void {
  if (symbol === 'station') {
    drawStationStop(draw, symbol, stopAlpha);
    return;
  }
  drawPointStopSymbol(draw, symbol, stopAlpha, anchor);
}

function defaultLabelOffset(marker: MarkerConfig['kind']): Vec2 {
  if (marker === 'pin') {
    return [0, -150];
  }
  return marker === 'train' ? [0, -170] : [0, -92];
}

type LabelOffsetSpace = NonNullable<PlaceLabelOptions['offsetSpace']>;

function stopLabelSpace(
  stop: JourneyStop,
  legacy: PlaceLabelOptions | undefined,
): LabelOffsetSpace {
  return stop.labelSpace ?? legacy?.offsetSpace ?? 'map';
}

function drawTextStopLabel(draw: StopDraw, anchor: Vec2, stopAlpha: number): void {
  const { stop } = draw;
  const offset = stop.labelOffset ?? defaultLabelOffset(draw.marker);
  const legacy = stop.labelOptions as PlaceLabelOptions | undefined;
  drawLabel(draw.frame, { at: anchor, top: 0 }, stop.label as StopLabel, {
    ...stop.labelOptions,
    labelOffset: offset,
    labelSpace: stopLabelSpace(stop, legacy),
    alpha: stopAlpha * draw.labelAlpha,
    scale: mapScale(draw.camera),
  });
}

function drawStopLabel(draw: StopDraw, anchor: Vec2, stopAlpha: number): void {
  const { stop } = draw;
  if (stop.label === undefined) {
    return;
  }
  if (typeof stop.label === 'string') {
    drawTextStopLabel(draw, anchor, stopAlpha);
    return;
  }
  const legacy = stop.labelOptions as PlaceLabelOptions | undefined;
  const offset = stop.labelOffset ?? defaultLabelOffset(draw.marker);
  drawPlaceLabel(draw.frame, anchor, stop.label, {
    ...legacy,
    offset,
    offsetSpace: stopLabelSpace(stop, legacy),
    alpha: stopAlpha * draw.labelAlpha,
    scale: legacy?.scale ?? mapScale(draw.camera),
  });
}

function originStopDraw(
  draw: JourneyDraw,
  spec: JourneyOptions,
  state: ResolvedJourney,
): StopDraw | undefined {
  const first = spec.legs[0];
  const origin = spec.origin;
  if (!first || !origin) {
    return undefined;
  }
  return {
    frame: draw.frame,
    camera: draw.camera,
    location: first.points[0] ?? state.location ?? [0, 0],
    stop: origin,
    mode: first.mode,
    alpha: draw.alpha,
    arrived: true,
    labelAlpha: 1,
    marker: markerConfig(first).kind,
    showBeforeArrival: origin.showBeforeArrival !== false,
  };
}

function collectStopDraws(
  draw: JourneyDraw,
  spec: JourneyOptions,
  state: ResolvedJourney,
): StopDraw[] {
  const list: StopDraw[] = [];
  const origin = originStopDraw(draw, spec, state);
  if (origin) {
    list.push(origin);
  }
  const explicit = spec.progress !== undefined;
  for (const entry of state.legs) {
    const stop = entry.leg.stop;
    const last = entry.leg.points[entry.leg.points.length - 1];
    if (!stop || !last) {
      continue;
    }
    list.push({
      frame: draw.frame,
      camera: draw.camera,
      location: last,
      stop,
      mode: entry.leg.mode,
      alpha: draw.alpha,
      arrived: entry.arrived,
      labelAlpha: stopLabelAlpha(entry, stop, draw.frame.time, explicit),
      marker: markerConfig(entry.leg).kind,
      showBeforeArrival: stop.showBeforeArrival !== false,
    });
  }
  return list;
}

function stopVisible(entry: StopDraw): boolean {
  return entry.arrived || entry.showBeforeArrival;
}

/**
 * Draw a multi-leg journey: each leg's path reveals as travel progresses, a pin (or train)
 * hands over at stops, and stops draw their symbol, arrival pulse, and place label.
 *
 * Pauses are just a leg's `pause`; stops default to `station` on rail legs and none elsewhere.
 * Stop symbols draw before arrival by default; set `showBeforeArrival: false` on a stop to
 * reveal it only on arrival. The returned result exposes the marker's screen position and
 * stop anchors for derived overlays.
 *
 * @param frame Current frame.
 * @param spec Journey legs and options.
 */
export function drawJourney(frame: Frame, spec: JourneyOptions): JourneyResult {
  const state = resolveJourney(spec, frame.time, frame.markers);
  const draw: JourneyDraw = {
    frame,
    camera: spec.camera ?? frame.camera,
    alpha: spec.alpha ?? 1,
  };
  for (const entry of state.legs) {
    drawLegPath(draw, entry);
  }
  const draws = collectStopDraws(draw, spec, state);
  const symbols = draws.map((entry) => stopSymbol(entry.stop, entry.mode));
  const anchors = draws.map((entry) => stopAnchor(entry));
  const at = drawTraveller(draw, state);
  const stops = draws.map((entry, index) => {
    if (stopVisible(entry)) {
      const symbolAlpha = stopSymbolAlpha(entry, symbols[index]!);
      drawStopSymbolAt(entry, symbols[index]!, anchors[index]!, symbolAlpha);
    }
    return anchors[index]!;
  });
  draws.forEach((entry, index) => {
    if (stopVisible(entry)) {
      drawStopLabel(entry, stops[index]!, (entry.stop.alpha ?? 1) * entry.alpha);
    }
  });
  for (const entry of state.legs) {
    drawLegVia(draw, entry);
  }
  return { state, at, stops };
}

function viaTarget(from: number, fraction: number): number {
  const start = clamp01(from);
  const span = 1 - start;
  return span > 0 ? clamp01((fraction - start) / span) : 1;
}

function inverseEase(ease: Easing, target: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (ease(mid) < target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

function viaPassTime(entry: ResolvedJourneyLeg, fraction: number): number {
  const duration = entry.end - entry.start;
  if (duration <= 0) {
    return entry.start;
  }
  const target = viaTarget(entry.leg.from ?? 0, fraction);
  if (target <= 0) {
    return entry.start;
  }
  if (target >= 1) {
    return entry.end;
  }
  return entry.start + inverseEase(entry.leg.ease ?? MOTION_EASE, target) * duration;
}

function viaAlpha(frame: Frame, via: JourneyVia, pass: number): number {
  const fade = via.fade ?? 0.4;
  return fadeWindow(frame.time, {
    inAt: pass - (via.lead ?? 0.45),
    inDuration: fade,
    outAt: pass + (via.fadeAfter ?? 0.9),
    outDuration: fade,
    ease: FADE_EASE,
  });
}

function drawOneVia(draw: JourneyDraw, entry: ResolvedJourneyLeg, via: JourneyVia): void {
  const { frame } = draw;
  const pass = viaPassTime(entry, via.fraction);
  const alpha = viaAlpha(frame, via, pass);
  const location = pointAlongRoute(entry.leg.points, via.fraction);
  if (alpha <= 0.02 || !location) {
    return;
  }
  const stop: JourneyStop = { labelOffset: [0, -92], ...via };
  const stopDraw: StopDraw = {
    frame,
    camera: draw.camera,
    location,
    stop,
    mode: entry.leg.mode,
    alpha: draw.alpha * alpha,
    arrived: frame.time >= pass,
    labelAlpha: 1,
    marker: markerConfig(entry.leg).kind,
    showBeforeArrival: stop.showBeforeArrival !== false,
  };
  if (!stopVisible(stopDraw)) {
    return;
  }
  const symbol = stopSymbol(stop, entry.leg.mode);
  const anchor = stopAnchor(stopDraw);
  const stopAlpha = (stop.alpha ?? 1) * stopDraw.alpha;
  drawStopSymbolAt(stopDraw, symbol, anchor, stopAlpha);
  drawStopLabel(stopDraw, anchor, stopAlpha);
}

function drawLegVia(draw: JourneyDraw, entry: ResolvedJourneyLeg): void {
  for (const via of entry.leg.via ?? []) {
    drawOneVia(draw, entry, via);
  }
}
