/** @layout Multi-leg journeys: timed travel across modes with path reveal, stops, and labels */

import {
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  type Easing,
  fadeWindow,
} from '../core/animation.ts';
import type { Camera, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TimeRef } from '../core/scene.ts';
import { resolveMarkerTime } from '../core/timeline.ts';
import { drawPlaceLabel, type PlaceLabel, type PlaceLabelOptions } from '../draw/place-label.ts';
import { cachedWorldGeometry } from './geometry-cache.ts';
import {
  drawPeakMarker,
  drawPin,
  type PeakMarkerOptions,
  type PinOptions,
  type PinStyle,
  pointAlongRoute,
} from './overlay.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';
import {
  type BusOptions,
  drawBus,
  drawBusStop,
  drawStation,
  drawTrack,
  drawTrain,
  type StationOptions,
  type TrackOptions,
  type TrainOptions,
} from './transit.ts';

const DEFAULT_DURATION = 2;
const DEFAULT_LABEL_REVEAL = -0.35;
const DEFAULT_LABEL_FADE = 0.6;
const DEFAULT_PULSE = 1.8;

/** Travel mode for a journey leg; picks the default path style and stop symbol. */
export type JourneyMode = 'rail' | 'walk' | 'flight' | 'bus';

/** Path styling for a journey leg (everything except points, camera, and progress). */
export type JourneyPathStyle = Omit<TrackOptions, 'points' | 'camera' | 'progress'>;

/** Symbol drawn at a journey stop. */
export type JourneyStopSymbol = 'station' | 'peak' | 'bus' | 'none';

/** Decoration at a journey stop: an optional symbol plus a frosted place-label plate. */
export interface JourneyStop {
  /** Stacked place-label lockup drawn at the stop. */
  label?: PlaceLabel;
  /** Screen-pixel offset for the place label. */
  labelOffset?: Vec2;
  /** Seconds relative to arrival when the label starts fading in (default -0.35). */
  labelReveal?: number;
  /** Label fade-in duration in seconds (default 0.6). */
  labelFade?: number;
  /** Place-label style, padding, and plate options (offset and alpha are managed by the stop). */
  labelOptions?: Omit<PlaceLabelOptions, 'offset' | 'alpha'>;
  /** Symbol drawn at the stop (default `'station'` on rail legs, `'bus'` on bus legs, `'none'` otherwise). */
  symbol?: JourneyStopSymbol;
  /** Station badge options (including `code`, `label`); used when `symbol` is `'station'`. */
  station?: Omit<StationOptions, 'location' | 'camera' | 'pulse'>;
  /** Peak marker options; used when `symbol` is `'peak'`. */
  peak?: PeakMarkerOptions;
  /** Bus-stop badge options; used when `symbol` is `'bus'`. */
  bus?: Omit<BusOptions, 'location' | 'camera' | 'pulse'>;
  /** Opacity multiplier for the stop (default 1). */
  alpha?: number;
  /** Arrival pulse period in seconds, or `false` to disable (default 1.8 for station symbols). */
  pulse?: number | false;
}

/** Travelling marker configuration for a journey leg. */
export type JourneyMarkerStyle =
  | 'pin'
  | 'train'
  | 'bus'
  | false
  | {
      /** Marker kind (default `'pin'`, or `'train'`/`'bus'` when those options are given). */
      kind?: 'pin' | 'train' | 'bus';
      /** Pin style used when kind is `'pin'`. */
      pin?: PinStyle;
      /** Train style used when kind is `'train'`. */
      train?: Omit<TrainOptions, 'points' | 'camera' | 'progress'>;
      /** Bus marker style used when kind is `'bus'`. */
      bus?: Omit<BusOptions, 'location' | 'camera' | 'pulse'>;
    };

/** One leg of a journey: a mode, a lon/lat path, timing, and an optional arrival stop. */
export interface JourneyLeg {
  /** Travel mode; picks the default path style and stop symbol. */
  mode: JourneyMode;
  /** Ordered lon/lat waypoints for this leg. */
  points: LonLat[];
  /** Travel duration in seconds (default 2). */
  duration?: number;
  /** Absolute start time or marker name; defaults to the previous leg's arrival plus `pause`. */
  start?: TimeRef;
  /** Delay in seconds after the previous leg arrives before this leg moves (default 0). */
  pause?: number;
  /** Easing for travel progress (default `easeInOutCubic`). */
  ease?: Easing;
  /** Fraction of the path (0..1) where travel begins (default 0). */
  from?: number;
  /** Path style, or `false` to skip drawing this leg's path. */
  path?: JourneyPathStyle | false;
  /** Travelling marker for this leg (default `'pin'`). */
  marker?: JourneyMarkerStyle;
  /** Stop decoration drawn at this leg's final point. */
  stop?: JourneyStop;
}

/** Options for `drawJourney()` / `f.journey()`. */
export interface JourneyOptions {
  /** Ordered journey legs; the marker hands over at each shared stop. */
  legs: JourneyLeg[];
  /** Journey start time in seconds or a marker name (default 0). */
  start?: TimeRef;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Explicit overall progress 0..1, split across legs by path length; overrides timed progress. */
  progress?: number;
  /** Opacity multiplier for every element (default 1). */
  alpha?: number;
  /** Stop decoration drawn at the journey's first point (e.g. an origin station). */
  origin?: JourneyStop;
}

/** Options for `arrivalLeg()`. */
export interface ArrivalLegOptions {
  /** Ordered lon/lat waypoints ending at the arrival point. */
  points: LonLat[];
  /** Start time in seconds or a timeline marker name. */
  start: TimeRef;
  /** Travel duration in seconds. */
  duration: number;
  /** Fraction of the path (0..1) where travel begins (default 0). */
  from?: number;
  /** Station badge style for the arrival stop. */
  station?: Omit<StationOptions, 'location' | 'camera' | 'pulse' | 'label'>;
  /** Arrival stop place label. */
  label?: PlaceLabel;
  /** Screen-pixel offset for the label (default `[0, -150]`). */
  labelOffset?: Vec2;
  /** Pin style for the travelling marker. */
  pin?: PinStyle;
  /** Travel mode (default `'rail'`). */
  mode?: JourneyMode;
  /** Easing for travel progress (default `easeOutCubic`). */
  ease?: Easing;
  /** Leg path style, or `false` to hide the path (default `false`). */
  path?: JourneyPathStyle | false;
  /** Stop symbol drawn at the arrival point (default `'station'`). */
  symbol?: JourneyStopSymbol;
  /** Extra stop decoration options merged over the defaults. */
  stop?: Partial<JourneyStop>;
}

/**
 * Build a single-leg arrival: a pinned traveller moves along `points` and arrives at
 * a station badge and place label, with the approach path hidden.
 *
 * @param options Arrival path, timing, and stop styling.
 */
export function arrivalLeg(options: ArrivalLegOptions): JourneyLeg {
  const { points, start, duration, from, station, label, pin, stop } = options;
  return {
    mode: options.mode ?? 'rail',
    points,
    start,
    duration,
    from,
    ease: options.ease ?? easeOutCubic,
    path: options.path ?? false,
    marker: pin ? { pin } : 'pin',
    stop: {
      symbol: options.symbol ?? 'station',
      station,
      label,
      labelOffset: options.labelOffset ?? [0, -150],
      ...stop,
    },
  };
}

/** One leg resolved to timing and travel progress for a specific moment. */
export interface ResolvedJourneyLeg {
  /** Leg specification. */
  leg: JourneyLeg;
  /** Leg index in `legs`. */
  index: number;
  /** Leg start time in seconds (0 when progress-driven). */
  start: number;
  /** Leg arrival time in seconds (0 when progress-driven). */
  end: number;
  /** Un-eased 0..1 travel progress for this leg. */
  raw: number;
  /** Eased 0..1 travel progress for this leg. */
  progress: number;
  /** Marker distance fraction along the leg path, 0..1 (includes `from`). */
  fraction: number;
  /** Whether the marker has reached this leg's end. */
  arrived: boolean;
}

/** A journey resolved at one moment: per-leg progress plus the travelling marker location. */
export interface ResolvedJourney {
  /** Per-leg resolved progress, in spec order. */
  legs: ResolvedJourneyLeg[];
  /** Index of the active leg (or the leg whose stop the marker rests at during a pause); -1 when empty. */
  index: number;
  /** Marker lon/lat location at that moment. */
  location: LonLat | undefined;
  /** Overall journey progress 0..1 weighted by path length. */
  progress: number;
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

interface TimingContext {
  time: number;
  markers: Record<string, number>;
}

interface TimingWindow {
  start: number;
  end: number;
  raw: number;
}

function timeOf(
  ref: TimeRef | undefined,
  fallback: number,
  markers: Record<string, number>,
): number {
  if (ref === undefined) {
    return fallback;
  }
  return resolveMarkerTime(ref, markers);
}

function legTiming(leg: JourneyLeg, previousEnd: number, context: TimingContext): TimingWindow {
  const start =
    leg.start === undefined
      ? previousEnd + (leg.pause ?? 0)
      : timeOf(leg.start, 0, context.markers);
  const duration = Math.max(0, leg.duration ?? DEFAULT_DURATION);
  const raw =
    duration > 0 ? clamp01((context.time - start) / duration) : context.time >= start ? 1 : 0;
  return { start, end: start + duration, raw };
}

function resolvedLeg(
  leg: JourneyLeg,
  index: number,
  timing: TimingWindow,
  eased: number,
): ResolvedJourneyLeg {
  const from = clamp01(leg.from ?? 0);
  return {
    leg,
    index,
    start: timing.start,
    end: timing.end,
    raw: timing.raw,
    progress: eased,
    fraction: from + eased * (1 - from),
    arrived: timing.raw >= 1,
  };
}

function resolveTimedLeg(
  leg: JourneyLeg,
  index: number,
  previousEnd: number,
  context: TimingContext,
): ResolvedJourneyLeg {
  const timing = legTiming(leg, previousEnd, context);
  return resolvedLeg(leg, index, timing, (leg.ease ?? easeInOutCubic)(timing.raw));
}

function resolveTimed(
  spec: JourneyOptions,
  time: number,
  markers: Record<string, number>,
): ResolvedJourneyLeg[] {
  const context: TimingContext = { time, markers };
  const legs: ResolvedJourneyLeg[] = [];
  let previousEnd = timeOf(spec.start, 0, markers);
  for (const leg of spec.legs) {
    const resolved = resolveTimedLeg(leg, legs.length, previousEnd, context);
    legs.push(resolved);
    previousEnd = resolved.end;
  }
  return legs;
}

function localProgress(progress: number, total: number, consumed: number, length: number): number {
  if (total <= 0) {
    return progress;
  }
  if (length <= 0) {
    return progress * total > consumed ? 1 : 0;
  }
  return clamp01((progress * total - consumed) / length);
}

function resolveByProgress(legs: JourneyLeg[], progress: number): ResolvedJourneyLeg[] {
  const lengths = legs.map((leg) => cachedWorldGeometry(leg.points).total);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let consumed = 0;
  return legs.map((leg, index) => {
    const length = lengths[index]!;
    const local = localProgress(progress, total, consumed, length);
    consumed += total > 0 ? length : 1;
    return resolvedLeg(leg, index, { start: 0, end: 0, raw: local }, local);
  });
}

function pickLeg(legs: ResolvedJourneyLeg[], time: number, explicit: boolean): number {
  if (legs.length === 0) {
    return -1;
  }
  if (explicit) {
    const found = legs.findIndex((entry) => !entry.arrived);
    return found === -1 ? legs.length - 1 : found;
  }
  let index = 0;
  for (const entry of legs) {
    if (entry.start <= time) {
      index = entry.index;
    }
  }
  return index;
}

function overallProgress(legs: ResolvedJourneyLeg[]): number {
  let weighted = 0;
  let total = 0;
  for (const entry of legs) {
    const length = cachedWorldGeometry(entry.leg.points).total;
    weighted += length * entry.progress;
    total += length;
  }
  if (total > 0) {
    return clamp01(weighted / total);
  }
  return legs.length > 0 ? clamp01(legs[legs.length - 1]!.progress) : 0;
}

/**
 * Resolve journey timing and marker location at a moment, without drawing.
 *
 * @param spec Journey legs, start, and optional explicit progress.
 * @param time Time in seconds.
 * @param markers Named timeline markers (for marker-name starts and per-leg starts).
 */
export function resolveJourney(
  spec: JourneyOptions,
  time: number,
  markers: Record<string, number> = {},
): ResolvedJourney {
  const explicit = spec.progress !== undefined;
  const legs = explicit
    ? resolveByProgress(spec.legs, clamp01(spec.progress ?? 0))
    : resolveTimed(spec, time, markers);
  const index = pickLeg(legs, time, explicit);
  const active = legs[index];
  const location = active
    ? pointAlongRoute(active.leg.points, active.fraction)
    : spec.legs[0]?.points[0];
  return { legs, index, location, progress: overallProgress(legs) };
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
  drawTrack(draw.frame, {
    ...style,
    points: entry.leg.points,
    camera: draw.camera,
    progress: entry.fraction,
    alpha: (style.alpha ?? 1) * draw.alpha,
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
  fraction: number,
): Vec2 | undefined {
  return drawTrain(draw.frame, {
    ...config.train,
    points: entry.leg.points,
    camera: draw.camera,
    progress: fraction,
    alpha: (config.train?.alpha ?? 1) * draw.alpha,
  });
}

interface PinLanding {
  screenOffset?: Vec2;
}

function drawTravellerPin(
  draw: JourneyDraw,
  config: MarkerConfig,
  location: LonLat,
  landing: PinLanding,
): Vec2 | undefined {
  return drawPin(draw.frame, {
    ...config.pin,
    location,
    camera: draw.camera,
    screenOffset: landing.screenOffset,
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

interface StopAnchor {
  at: Vec2;
  symbol: JourneyStopSymbol;
  radius: number;
}

function stopRadius(stop: JourneyStop, symbol: JourneyStopSymbol): number {
  const radii: Record<JourneyStopSymbol, number> = {
    station: stop.station?.radius ?? stop.station?.size ?? 13,
    peak: stop.peak?.radius ?? 12,
    bus: 0,
    none: 0,
  };
  return radii[symbol];
}

function nearestAnchor(
  at: Vec2 | undefined,
  anchors: readonly StopAnchor[],
): StopAnchor | undefined {
  if (!at) {
    return undefined;
  }
  let best: StopAnchor | undefined;
  let bestDistance = Infinity;
  for (const anchor of anchors) {
    const distance = Math.hypot(anchor.at[0] - at[0], anchor.at[1] - at[1]);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = anchor;
    }
  }
  return bestDistance <= 30 ? best : undefined;
}

function pinLanding(
  frame: Frame,
  camera: Camera,
  location: LonLat,
  anchors: readonly StopAnchor[],
): PinLanding {
  const anchor = nearestAnchor(frame.toScreen(lonLatToWorld(location), camera), anchors);
  if (!anchor || anchor.symbol === 'none') {
    return {};
  }
  return { screenOffset: [0, -(anchor.radius + 8)] };
}

interface BackOff {
  frame: Frame;
  camera: Camera;
  points: LonLat[];
  fraction: number;
  endAnchor: Vec2;
  clearance: number;
}

function backedFraction(backOff: BackOff): number {
  const { frame, camera, points, fraction, endAnchor, clearance } = backOff;
  const distance = (value: number) => {
    const at = frame.toScreen(lonLatToWorld(pointAlongRoute(points, value)), camera);
    return Math.hypot(at[0] - endAnchor[0], at[1] - endAnchor[1]);
  };
  if (distance(fraction) >= clearance) {
    return fraction;
  }
  let low = 0;
  let high = fraction;
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2;
    if (distance(mid) >= clearance) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return low;
}

interface TravellerDraw {
  draw: JourneyDraw;
  active: ResolvedJourneyLeg;
  config: MarkerConfig;
  endpoint: StopAnchor | undefined;
}

function trainFraction({ draw, active, config, endpoint }: TravellerDraw): number {
  if (!active.arrived || !endpoint) {
    return active.fraction;
  }
  const clearance = (config.train?.length ?? 96) / 2 + endpoint.radius + 8;
  return backedFraction({
    frame: draw.frame,
    camera: draw.camera,
    points: active.leg.points,
    fraction: active.fraction,
    endAnchor: endpoint.at,
    clearance,
  });
}

function drawTraveller(
  draw: JourneyDraw,
  state: ResolvedJourney,
  anchors: readonly StopAnchor[],
): Vec2 | undefined {
  const active = state.legs[state.index];
  if (!active || !state.location) {
    return undefined;
  }
  const config = markerConfig(active.leg);
  const endpoint = anchors[anchors.length - 1];
  if (config.kind === 'train') {
    const fraction = trainFraction({ draw, active, config, endpoint });
    return drawTravellerTrain(draw, active, config, fraction);
  }
  if (config.kind === 'bus') {
    return drawTravellerBus(draw, config, state.location);
  }
  if (config.kind !== 'pin') {
    return undefined;
  }
  const landing = pinLanding(draw.frame, draw.camera, state.location, anchors);
  return drawTravellerPin(draw, config, state.location, landing);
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

function drawPointStopSymbol(
  draw: StopDraw,
  symbol: JourneyStopSymbol,
  stopAlpha: number,
  anchor: Vec2,
): void {
  const { frame, stop } = draw;
  if (symbol === 'peak') {
    drawPeakMarker(frame, anchor, {
      ...stop.peak,
      alpha: (stop.peak?.alpha ?? 1) * stopAlpha,
    });
  }
  if (symbol === 'bus') {
    drawBusStop(frame, {
      ...stop.bus,
      location: draw.location,
      camera: draw.camera,
      pulse: stopPulse(frame, stop, symbol, draw.arrived),
      alpha: (stop.bus?.alpha ?? 1) * stopAlpha,
    });
  }
}

function stopAnchor(draw: StopDraw): Vec2 {
  return draw.frame.toScreen(lonLatToWorld(draw.location), draw.camera);
}

function stopSymbolAlpha(draw: StopDraw, symbol: JourneyStopSymbol): number {
  const base = (draw.stop.alpha ?? 1) * draw.alpha;
  return symbol === 'peak' ? base * draw.labelAlpha : base;
}

function drawStopSymbolAt(
  draw: StopDraw,
  symbol: JourneyStopSymbol,
  anchor: Vec2,
  stopAlpha: number,
): void {
  const { frame, stop } = draw;
  if (symbol === 'station') {
    drawStation(frame, {
      ...stop.station,
      location: draw.location,
      camera: draw.camera,
      pulse: stopPulse(frame, stop, symbol, draw.arrived),
      alpha: (stop.station?.alpha ?? 1) * stopAlpha,
    });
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

function drawStopLabel(draw: StopDraw, anchor: Vec2, stopAlpha: number): void {
  const { stop } = draw;
  if (!stop.label) {
    return;
  }
  const offset = stop.labelOffset ?? defaultLabelOffset(draw.marker);
  drawPlaceLabel(draw.frame, anchor, stop.label, {
    ...stop.labelOptions,
    offset,
    alpha: stopAlpha * draw.labelAlpha,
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
    });
  }
  return list;
}

/**
 * Draw a multi-leg journey: each leg's path reveals as travel progresses, a pin (or train)
 * hands over at stops, and stops draw their symbol, arrival pulse, and place label.
 *
 * Pauses are just a leg's `pause`; stops default to `station` on rail legs and none elsewhere.
 * The returned result exposes the marker's screen position and stop anchors for derived overlays.
 *
 * @param frame Current frame.
 * @param spec Journey legs and options.
 *
 * @example
 * ```ts
 * f.journey(
 *   [
 *     { mode: 'rail', points: approach, start: 'trainApproach', duration: 2.4, from: 0.58,
 *       marker: { pin: pinStyle }, path: false,
 *       stop: { code: '408', station: stationStyle, label: { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' } } },
 *     { mode: 'walk', points: footpath, duration: 5, path: { color: '#e09b2d', width: 7 } },
 *   ],
 * );
 * ```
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
  const landing: StopAnchor[] = draws.map((entry, index) => ({
    at: anchors[index]!,
    symbol: symbols[index]!,
    radius: stopRadius(entry.stop, symbols[index]!),
  }));
  const at = drawTraveller(draw, state, landing);
  const stops = draws.map((entry, index) => {
    const symbolAlpha = stopSymbolAlpha(entry, symbols[index]!);
    drawStopSymbolAt(entry, symbols[index]!, anchors[index]!, symbolAlpha);
    return anchors[index]!;
  });
  draws.forEach((entry, index) =>
    drawStopLabel(entry, stops[index]!, (entry.stop.alpha ?? 1) * entry.alpha),
  );
  return { state, at, stops };
}
