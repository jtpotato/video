/** @layout Journey drawing: leg paths, travellers, stops, vias, and arrival legs */

import { clamp01, type Easing, FADE_EASE, fadeWindow, MOTION_EASE } from '../core/animation.ts';
import { type Camera, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TimeRef } from '../core/timeline.ts';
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
import { drawPin, type PinOptions, pointAlongRoute } from './overlay.ts';
import type { LonLat } from './projection.ts';
import {
  drawStopLabel,
  drawStopSymbol,
  type JourneyStop,
  type JourneyVia,
  type StopDrawContext,
} from './stop.ts';
import { type BusOptions, drawBus, drawTrack, drawTrain, type TrainOptions } from './transit.ts';

const DEFAULT_LABEL_REVEAL = -0.35;
const DEFAULT_LABEL_FADE = 0.6;

export interface ArrivalLegOptions extends Omit<
  JourneyLeg,
  'mode' | 'ease' | 'path' | 'marker' | 'stop'
> {
  start: TimeRef;
  mode?: JourneyMode;
  ease?: Easing;
  path?: JourneyPathStyle | false;
  marker?: JourneyMarkerStyle;
  stop?: JourneyStop;
}

export function arrivalLeg(options: ArrivalLegOptions): JourneyLeg {
  const { mode, ease, path, marker, stop, ...rest } = options;
  return {
    ...rest,
    mode: mode ?? 'rail',
    ease: ease ?? MOTION_EASE,
    path: path ?? false,
    marker: marker ?? 'pin',
    stop: stop ?? { station: {} },
  };
}

export interface JourneyResult {
  state: ResolvedJourney;
  at: Vec2 | undefined;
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

interface StopEntry {
  ctx: StopDrawContext;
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

function originEntry(
  draw: JourneyDraw,
  spec: JourneyOptions,
  state: ResolvedJourney,
): StopEntry | undefined {
  const first = spec.legs[0];
  const origin = spec.origin;
  if (!first || !origin) {
    return undefined;
  }
  return {
    ctx: {
      frame: draw.frame,
      camera: draw.camera,
      location: first.points[0] ?? state.location ?? [0, 0],
      stop: origin,
      alpha: draw.alpha,
      arrived: true,
      labelAlpha: 1,
      role: 'origin',
    },
    showBeforeArrival: origin.showBeforeArrival !== false,
  };
}

function legStopEntry(
  draw: JourneyDraw,
  entry: ResolvedJourneyLeg,
  explicit: boolean,
): StopEntry | undefined {
  const stop = entry.leg.stop;
  const last = entry.leg.points[entry.leg.points.length - 1];
  if (!stop || !last) {
    return undefined;
  }
  return {
    ctx: {
      frame: draw.frame,
      camera: draw.camera,
      location: last,
      stop,
      alpha: draw.alpha,
      arrived: entry.arrived,
      labelAlpha: stopLabelAlpha(entry, stop, draw.frame.time, explicit),
      role: 'stop',
    },
    showBeforeArrival: stop.showBeforeArrival !== false,
  };
}

function collectStopEntries(
  draw: JourneyDraw,
  spec: JourneyOptions,
  state: ResolvedJourney,
): StopEntry[] {
  const entries: StopEntry[] = [];
  const origin = originEntry(draw, spec, state);
  if (origin) {
    entries.push(origin);
  }
  const explicit = spec.progress !== undefined;
  for (const entry of state.legs) {
    const stop = legStopEntry(draw, entry, explicit);
    if (stop) {
      entries.push(stop);
    }
  }
  return entries;
}

function stopVisible(entry: StopEntry): boolean {
  return entry.ctx.arrived || entry.showBeforeArrival;
}

const STOP_EDGE_MARGIN = 150;

function stopEdgeAlpha(frame: Frame, camera: Camera, location: LonLat): number {
  const [x, y] = frame.screen(location, camera);
  const distance = Math.min(x, y, frame.width - x, frame.height - y);
  if (distance <= 0) {
    return 0;
  }
  const t = Math.min(1, distance / STOP_EDGE_MARGIN);
  return t * t * (3 - 2 * t);
}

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
  const entries = collectStopEntries(draw, spec, state);
  for (const entry of entries) {
    entry.ctx.alpha *= stopEdgeAlpha(frame, entry.ctx.camera, entry.ctx.location);
  }
  const anchors = entries.map(({ ctx }) => frame.screen(ctx.location, ctx.camera));
  const at = drawTraveller(draw, state);
  entries.forEach((entry) => {
    if (stopVisible(entry)) {
      drawStopSymbol(entry.ctx);
    }
  });
  entries.forEach((entry, index) => {
    if (stopVisible(entry)) {
      drawStopLabel(entry.ctx, anchors[index]!);
    }
  });
  for (const entry of state.legs) {
    drawLegVia(draw, entry);
  }
  return { state, at, stops: anchors };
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
  const pass = viaPassTime(entry, via.fraction);
  const alpha = viaAlpha(draw.frame, via, pass);
  if (alpha <= 0.02) {
    return;
  }
  const location = pointAlongRoute(entry.leg.points, via.fraction);
  const edge = stopEdgeAlpha(draw.frame, draw.camera, location);
  const ctx: StopDrawContext = {
    frame: draw.frame,
    camera: draw.camera,
    location,
    stop: via,
    alpha: draw.alpha * alpha * edge,
    arrived: draw.frame.time >= pass,
    labelAlpha: 1,
    role: 'via',
  };
  if (!ctx.arrived && via.showBeforeArrival === false) {
    return;
  }
  const anchor = drawStopSymbol(ctx);
  drawStopLabel(ctx, anchor);
}

function drawLegVia(draw: JourneyDraw, entry: ResolvedJourneyLeg): void {
  for (const via of entry.leg.via ?? []) {
    drawOneVia(draw, entry, via);
  }
}
