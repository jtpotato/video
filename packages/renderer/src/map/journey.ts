/** @layout Multi-leg journeys: timed travel across modes with path reveal, stops, and labels */

import {
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  type Easing,
  fadeWindow,
  tween,
} from '../core/animation.ts';
import {
  type Camera,
  identityCamera,
  lerpCamera,
  mapScale,
  type Size,
  type Vec2,
} from '../core/camera.ts';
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
import { cameraForSpan, type LonLat, lonLatToWorld } from './projection.ts';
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
export type JourneyPathStyle = Omit<TrackOptions, 'points' | 'camera' | 'progress'> & {
  /** Opacity of a full-path underlay drawn beneath the progressive reveal (omit for none). */
  underlay?: number;
};

/** Symbol drawn at a journey stop. */
export type JourneyStopSymbol = 'station' | 'peak' | 'bus' | 'none';

/** Decoration at a journey stop: an optional symbol plus a frosted place-label plate. */
export interface JourneyStop {
  /**
   * Stacked place-label lockup drawn at the stop. When set, any `station.label` string
   * is ignored so the stop never draws two labels.
   */
  label?: PlaceLabel;
  /**
   * Offset from the stop anchor in map-scaled pixels (multiplied by the frame map scale
   * along with the label text and plate; see `PlaceLabelOptions.offset`). Pass
   * `labelOptions: { offsetSpace: 'screen' }` for unscaled screen pixels.
   */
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
  /**
   * Draw the stop symbol and label before the leg arrives (default `true`, keeping
   * stop symbols visible while the arrival pulse and label wait for arrival). Set
   * `false` to reveal the whole stop only once the leg has arrived.
   */
  showBeforeArrival?: boolean;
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

/** An intermediate stop the traveller passes partway through a leg (e.g. a mid-route station). */
export interface JourneyVia extends JourneyStop {
  /** Fraction along the leg path (0..1) where the traveller passes. */
  fraction: number;
  /** Seconds before the pass when the stop starts fading in (default 0.45). */
  lead?: number;
  /** Seconds after the pass when the stop starts fading out (default 0.9). */
  fadeAfter?: number;
  /** Fade-in and fade-out duration in seconds (default 0.4). */
  fade?: number;
}

/** One leg of a journey: a mode, a lon/lat path, timing, and an optional arrival stop. */
export interface JourneyLeg {
  /** Travel mode; picks the default path style and stop symbol. */
  mode: JourneyMode;
  /** Ordered lon/lat waypoints for this leg. */
  points: LonLat[];
  /** Travel duration in seconds (default 2). */
  duration?: number;
  /** End time or marker name as an alternative to `duration` (`duration` = `end` − start). */
  end?: TimeRef;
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
  /** Intermediate stops faded in and out as the traveller passes them. */
  via?: readonly JourneyVia[];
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

/**
 * Options for `arrivalLeg()`.
 *
 * Stop decoration can be passed either as top-level `JourneyStop` fields (`label`,
 * `labelOffset`, `labelOptions`, `labelReveal`, `labelFade`, `pulse`,
 * `showBeforeArrival`, `peak`, `bus`, `alpha`) or through `stop`, which is merged last
 * and wins on conflicts. `station` styles the station badge (including its `label`
 * string); when the stop also sets `label`, the station label is ignored so only one
 * label draws.
 *
 * @example
 * ```ts
 * const arrival = arrivalLeg({
 *   points: approach,
 *   start: 'trainApproach',
 *   end: 'trainArrives',
 *   from: 0.58,
 *   pin: pinStyle,
 *   station: { ...stationStyle, code: '408' },
 *   label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
 *   labelOffset: [0, -170],
 *   labelReveal: -0.5,
 *   pulse: false,
 * });
 * ```
 */
export interface ArrivalLegOptions extends Partial<
  Omit<JourneyStop, 'symbol' | 'station' | 'label' | 'labelOffset'>
> {
  /** Ordered lon/lat waypoints ending at the arrival point. */
  points: LonLat[];
  /** Start time in seconds or a timeline marker name. */
  start: TimeRef;
  /** Travel duration in seconds. */
  duration?: number;
  /** End time or marker name as an alternative to `duration`. */
  end?: TimeRef;
  /** Fraction of the path (0..1) where travel begins (default 0). */
  from?: number;
  /** Station badge style for the arrival stop (location, camera, and pulse are managed by the stop). */
  station?: Omit<StationOptions, 'location' | 'camera' | 'pulse'>;
  /** Arrival stop place label. */
  label?: PlaceLabel;
  /** Offset for the label in map-scaled pixels (default `[0, -150]`; see `PlaceLabelOptions.offset`). */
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
  /** Extra stop decoration options merged over the top-level fields and defaults. */
  stop?: Partial<JourneyStop>;
}

type ArrivalStopOptions = Pick<
  ArrivalLegOptions,
  'station' | 'label' | 'labelOffset' | 'symbol' | 'stop'
> &
  Partial<Omit<JourneyStop, 'symbol' | 'station' | 'label' | 'labelOffset'>>;

function arrivalStop(options: ArrivalStopOptions): JourneyStop {
  const { station, label, labelOffset, symbol, stop, ...rest } = options;
  return {
    symbol: symbol ?? 'station',
    ...rest,
    ...(station === undefined ? {} : { station }),
    ...(label === undefined ? {} : { label }),
    labelOffset: labelOffset ?? [0, -150],
    ...stop,
  };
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
  const { points, start, duration, end, from, pin, mode, ease, path, ...stopOptions } = options;
  return {
    mode: mode ?? 'rail',
    points,
    start,
    duration,
    end,
    from,
    ease: ease ?? easeOutCubic,
    path: path ?? false,
    marker: pin ? { pin } : 'pin',
    stop: arrivalStop(stopOptions),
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
  const duration =
    leg.end !== undefined
      ? Math.max(0, timeOf(leg.end, start, context.markers) - start)
      : Math.max(0, leg.duration ?? DEFAULT_DURATION);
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

function drawStationStop(draw: StopDraw, symbol: JourneyStopSymbol, stopAlpha: number): void {
  const { frame, stop } = draw;
  const { label: stationLabel, ...station } = stop.station ?? {};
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
    scale: stop.labelOptions?.scale ?? mapScale(draw.camera),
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
 *
 * @example
 * ```ts
 * f.journey(
 *   [
 *     { mode: 'rail', points: approach, start: 'trainApproach', duration: 2.4, from: 0.58,
 *       marker: { pin: pinStyle }, path: false,
 *       stop: { station: { ...stationStyle, code: '408' },
 *         label: { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' } } },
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
  return entry.start + inverseEase(entry.leg.ease ?? easeInOutCubic, target) * duration;
}

function viaAlpha(frame: Frame, via: JourneyVia, pass: number): number {
  const fade = via.fade ?? 0.4;
  return fadeWindow(frame.time, {
    inAt: pass - (via.lead ?? 0.45),
    inDuration: fade,
    outAt: pass + (via.fadeAfter ?? 0.9),
    outDuration: fade,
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

/** Visible span for a journey follow-camera: longitude degrees, or a `[lon, lat]` degree span. */
export type JourneySpan = number | readonly [number, number];

/** Options for `journeyCamera()` and `journeyCameraAt()`. */
export interface JourneyCameraOptions {
  /**
   * Visible span: one for all legs, one per leg (as nested tuples), or a function of
   * `(progress, legIndex)` where `progress` is the leg's eased 0..1 travel progress —
   * the same value that drives the marker and path reveal.
   */
  span:
    JourneySpan | readonly JourneySpan[] | ((progress: number, legIndex: number) => JourneySpan);
  /** Path fraction ahead of the traveller sampled for framing (default 0). */
  lookAhead?: number;
  /** Weight of the look-ahead point 0..1 (default 0.6 when `lookAhead` is set). */
  lead?: number;
  /**
   * Named timeline markers for marker-name journey starts and ends (default none).
   * `journeyCamera()` also reads `frame.markers` per frame and merges them over these.
   */
  markers?: Record<string, number>;
}

/** Options for `journeyCameraAt()`. */
export interface JourneyCameraAtOptions extends JourneyCameraOptions {
  /** Viewport size in pixels (default 1920×1080). */
  viewport?: Size;
}

/** Follow-camera returned by `journeyCamera()`: callable per frame, with `.at()` for direct evaluation. */
export interface JourneyCamera {
  /** Camera at the frame's time, viewport, and timeline markers. */
  (frame: Frame): Camera;
  /**
   * Evaluate the follow-camera at a moment without a frame.
   *
   * @param time Time in seconds.
   * @param viewport Viewport size in pixels (default 1920×1080).
   * @param markers Named timeline markers (default `options.markers`).
   */
  at(time: number, viewport?: Size, markers?: Record<string, number>): Camera;
}

function asJourneySpec(spec: JourneyOptions | readonly JourneyLeg[]): JourneyOptions {
  return Array.isArray(spec) ? { legs: [...spec] } : (spec as JourneyOptions);
}

function spanAt(options: JourneyCameraOptions, progress: number, legIndex: number): JourneySpan {
  const { span } = options;
  if (typeof span === 'function') {
    return span(progress, legIndex);
  }
  if (Array.isArray(span) && span.length > 0 && Array.isArray(span[0])) {
    const list = span as readonly JourneySpan[];
    return list[Math.min(legIndex, list.length - 1)]!;
  }
  return span as JourneySpan;
}

function followCenter(points: LonLat[], progress: number, lookAhead: number, lead: number): LonLat {
  const at = pointAlongRoute(points, progress) ?? points[0] ?? [0, 0];
  if (lookAhead <= 0) {
    return at;
  }
  const ahead = pointAlongRoute(points, Math.min(1, progress + lookAhead));
  if (!ahead) {
    return at;
  }
  return [at[0] + (ahead[0] - at[0]) * lead, at[1] + (ahead[1] - at[1]) * lead];
}

function legFollowCamera(
  entry: ResolvedJourneyLeg,
  progress: number,
  options: JourneyCameraOptions,
  viewport: Size,
): Camera {
  const lookAhead = options.lookAhead ?? 0;
  const lead = options.lead ?? (lookAhead > 0 ? 0.6 : 0);
  const from = clamp01(entry.leg.from ?? 0);
  const fraction = from + progress * (1 - from);
  const center = followCenter(entry.leg.points, fraction, lookAhead, lead);
  return cameraForSpan(center, spanAt(options, progress, entry.index), viewport);
}

/**
 * Follow-camera for a journey at a moment: frames the travelling marker (with optional
 * look-ahead) at the span declared per leg, blending across pauses between legs.
 * The camera center follows the marker's path fraction and span callbacks receive the
 * same eased 0..1 travel progress that drives the marker.
 *
 * @param spec Journey legs or options (same spec as `f.journey()`).
 * @param time Time in seconds.
 * @param options Span, look-ahead, viewport, and markers.
 */
export function journeyCameraAt(
  spec: JourneyOptions | readonly JourneyLeg[],
  time: number,
  options: JourneyCameraAtOptions,
): Camera {
  const journey = asJourneySpec(spec);
  const viewport = options.viewport ?? { width: 1920, height: 1080 };
  const state = resolveJourney(journey, time, options.markers ?? {});
  const active = state.legs[state.index];
  if (!active) {
    return { ...identityCamera };
  }
  const current = legFollowCamera(active, active.progress, options, viewport);
  const next = state.legs[active.index + 1];
  if (!active.arrived || !next || time >= next.start) {
    return current;
  }
  const target = legFollowCamera(next, 0, options, viewport);
  const blend = tween(time, active.end, next.start - active.end);
  return lerpCamera(current, target, blend);
}

/**
 * Declarative follow-camera: `camera: journeyCamera(trip, { span, markers })` keeps the
 * travelling marker framed as it moves along the same journey spec drawn by
 * `f.journey()` / `journeyLayer()`. The returned camera is callable per frame and
 * carries `.at(time, viewport)` for direct evaluation in tests and scene helpers.
 *
 * @param spec Journey legs or options (same spec as `f.journey()`).
 * @param options Span, look-ahead, lead weight, and timeline markers.
 *
 * @example
 * ```ts
 * const camera = journeyCamera(legs, { span: [20, 12], markers: cues });
 * export default video({ camera, render: [journeyLayer(legs)] });
 * const mid = camera.at(3, { width: 1920, height: 1080 });
 * ```
 */
export function journeyCamera(
  spec: JourneyOptions | readonly JourneyLeg[],
  options: JourneyCameraOptions,
): JourneyCamera {
  const at = (
    time: number,
    viewport: Size = { width: 1920, height: 1080 },
    markers?: Record<string, number>,
  ): Camera =>
    journeyCameraAt(spec, time, {
      ...options,
      viewport,
      markers: markers ?? options.markers,
    });
  const camera = ((frame: Frame): Camera =>
    journeyCameraAt(spec, frame.time, {
      ...options,
      viewport: frame.size,
      markers: { ...options.markers, ...frame.markers },
    })) as JourneyCamera;
  camera.at = at;
  return camera;
}

/**
 * Journey draw layer returned by `journeyLayer()`: call it with a frame to draw and
 * receive the `JourneyResult` (assignable to `Draw` / `SceneLayer`), or call
 * `state(frame)` to resolve timing and progress without drawing.
 */
export interface JourneyLayer {
  /** Draw the journey at `frame.time` and return its resolved result. */
  (frame: Frame): JourneyResult;
  /**
   * Resolve journey timing, progress, and marker location at `frame.time` without drawing.
   *
   * @param frame Frame providing the time and timeline markers.
   */
  state(frame: Frame): ResolvedJourney;
}

/**
 * Render layer that draws a journey leg or legs (same spec as `f.journey()`).
 *
 * The returned layer is callable: `layer(frame)` draws and returns the `JourneyResult`
 * (resolved state, marker position, stop anchors), and `layer.state(frame)` resolves the
 * same state without drawing so scenes can derive overlays or pick layers from the
 * journey's own timing and easing.
 *
 * @param leg One leg or an array of legs.
 * @param options Journey-level start, origin stop, opacity, and camera.
 *
 * @example
 * ```ts
 * const journey = journeyLayer(leg, { origin });
 * const pastDaejeon = journey.state(f).legs[0]!.fraction > ktxStops.daejeon.fraction;
 * ```
 */
export function journeyLayer(
  leg: JourneyLeg | readonly JourneyLeg[],
  options: Omit<JourneyOptions, 'legs'> = {},
): JourneyLayer {
  const legs = Array.isArray(leg) ? [...leg] : [leg as JourneyLeg];
  const spec: JourneyOptions = { ...options, legs };
  const draw = (frame: Frame): JourneyResult => drawJourney(frame, spec);
  return Object.assign(draw, {
    state: (frame: Frame): ResolvedJourney => resolveJourney(spec, frame.time, frame.markers),
  });
}
