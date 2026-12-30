/** @layout Rail tracks, stations, and animated trains along lon/lat paths */

import type { Easing } from '../core/animation.ts';
import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { Draw, TimeRef } from '../core/scene.ts';
import { attachSources, isAttributed, type SourcedDraw } from '../draw/attribution.ts';
import {
  drawLabel,
  type LabelAnchor,
  type LabelConfig,
  type PlateLabelOptions,
} from '../draw/label.ts';
import type { LabelSpace, StopLabel } from '../draw/place-label.ts';
import { applyShapeStyle, strokePolyline } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import { printStationStyle } from '../draw/theme.ts';
import {
  cachedPolylinePath,
  cachedTieSegments,
  cachedWorldGeometry,
  trimmedScreenPolyline,
} from './geometry-cache.ts';
import { drawPin, type PinOptions, pointAlongRoute } from './overlay.ts';
import { sampleAtLength } from './path.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';

function locationToScreen(location: LonLat, frame: Frame, camera: Camera): Vec2 {
  return frame.worldToScreen(lonLatToWorld(location), camera);
}

interface TieStyle {
  camera: Camera;
  color: string;
  options: TrackOptions;
  maxDistance: number;
  scale: number;
}

/** Draw cross-ties anchored in world space so they stay fixed on the ground as the camera zooms. */
function drawTies(frame: Frame, style: TieStyle): void {
  const { camera, color, options, maxDistance, scale } = style;
  const spacing = Math.max(1, options.tieSpacing ?? 20);
  const width = (options.width ?? 12) * scale;
  const segments = cachedTieSegments({
    points: options.points,
    camera,
    viewport: frame.size,
    spacing,
    width,
  });
  const { ctx } = frame;
  ctx.save();
  applyShapeStyle(ctx, { stroke: color, lineWidth: 3 * scale, alpha: 0.55 });
  for (const segment of segments) {
    if (segment.distance >= maxDistance) {
      break;
    }
    ctx.beginPath();
    ctx.moveTo(segment.from[0], segment.from[1]);
    ctx.lineTo(segment.to[0], segment.to[1]);
    ctx.stroke();
  }
  ctx.restore();
}

/** Options for the casing stroke under a rail track. */
export interface TrackCasing {
  /** Casing stroke color (default `theme.background`). */
  color?: string;
  /** Casing stroke width in screen pixels (default rail width + 6). */
  width?: number;
}

/** Options for `drawTrack()` / `f.track()`. */
export interface TrackOptions {
  /** Ordered lon/lat waypoints along the rail line. */
  points: LonLat[];
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Rail line color (default `theme.border`). */
  color?: string;
  /** Rail line width in screen pixels (default 12). */
  width?: number;
  /** Draw a casing stroke underneath the rail line, like a printed transit map (default false). */
  casing?: boolean | TrackCasing;
  /** Draw cross-ties anchored in world space (default false). */
  ties?: boolean;
  /** Spacing between ties in metres along the ground (default 20). */
  tieSpacing?: number;
  /** Fraction of the track to reveal, 0..1 (default 1). */
  progress?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Dash pattern in screen pixels for the main stroke (default solid). */
  lineDash?: number[];
  /** Soft glow behind the rail line (default false). */
  glow?: boolean;
}

function resolveCasing(
  frame: Frame,
  options: TrackOptions,
  width: number,
  scale: number,
): { color: string; width: number } | undefined {
  if (!options.casing) {
    return undefined;
  }
  const casing = typeof options.casing === 'object' ? options.casing : {};
  return {
    color: casing.color ?? frame.theme.background,
    width: casing.width === undefined ? width + 6 * scale : casing.width * scale,
  };
}

interface TrackUnderStroke {
  visible: Vec2[];
  path?: Path2D;
  color: string;
  width: number;
  casing?: { color: string; width: number };
  glow: boolean;
}

function strokeTrackUnder(frame: Frame, stroke: TrackUnderStroke): void {
  const { visible, path, color, width, casing, glow } = stroke;
  if (glow) {
    strokePolyline(
      frame.ctx,
      visible,
      { stroke: color, lineWidth: width + 10, alpha: 0.14, shadowColor: color, shadowBlur: 14 },
      path,
    );
  }
  if (casing) {
    strokePolyline(
      frame.ctx,
      visible,
      { stroke: casing.color, lineWidth: casing.width, lineCap: 'round', lineJoin: 'round' },
      path,
    );
  }
}

interface TrackLineStroke {
  frame: Frame;
  visible: Vec2[];
  path?: Path2D;
  color: string;
  width: number;
  scale: number;
  lineDash?: number[];
}

function strokeTrackLine(stroke: TrackLineStroke): void {
  const { frame, visible, path, color, width, scale, lineDash } = stroke;
  strokePolyline(
    frame.ctx,
    visible,
    {
      stroke: color,
      lineWidth: width,
      lineCap: 'round',
      lineJoin: 'round',
      ...(lineDash ? { lineDash: lineDash.map((dash) => dash * scale) } : {}),
    },
    path,
  );
}

/**
 * Draw a screen-space-width rail line along a lon/lat path; returns visible screen points.
 * **Imperative primitive.** Prefer `transitLine()` or `journeyLayer()` for scenes; use
 * this for custom per-frame drawing.
 *
 * @param frame Current frame.
 * @param options Track waypoints, width, casing, ties, progress, and glow options.
 */
export function drawTrack(frame: Frame, options: TrackOptions): Vec2[] {
  if (isAttributed(options.points)) {
    frame.credit(options.points);
  }
  const camera = options.camera ?? frame.camera;
  const progress = options.progress ?? 1;
  const visible = trimmedScreenPolyline(options.points, frame, camera, progress);
  if (visible.length < 2) {
    return [];
  }
  const geometry = cachedWorldGeometry(options.points);
  const color = options.color ?? frame.theme.border;
  const scale = mapScale(camera);
  const width = (options.width ?? 12) * scale;
  const casing = resolveCasing(frame, options, width, scale);
  const path = cachedPolylinePath({ points: options.points, frame, camera, progress, visible });
  frame.withAlpha(options.alpha ?? 1, () => {
    strokeTrackUnder(frame, { visible, path, color, width, casing, glow: options.glow ?? false });
    if (options.ties) {
      drawTies(frame, {
        camera,
        color,
        options,
        maxDistance: Math.min(1, progress) * geometry.total,
        scale,
      });
    }
    strokeTrackLine({ frame, visible, path, color, width, scale, lineDash: options.lineDash });
  });
  return visible.slice();
}

/** Style overrides for the station code pill. */
export interface StationCodeStyle {
  /** Pill fill (default station color). */
  fill?: string;
  /** Pill border color (default none). */
  stroke?: string;
  /** Pill border width in screen pixels (default 1.5 when `stroke` is set). */
  lineWidth?: number;
  /** Text color (default `theme.background`). */
  color?: string;
  /** Code text size in pixels (default 20). */
  fontSize?: number;
  /** Code text weight (default 700). */
  fontWeight?: number | string;
  /** Code text font family (default `theme.fontMono`). */
  fontFamily?: string;
}

interface ResolvedCodeBadge {
  fontSize: number;
  fontWeight: number | string;
  fontFamily: string;
  width: number;
  height: number;
  fill: string;
  stroke?: string;
  lineWidth: number;
  color: string;
}

function resolveCodeBadge(
  frame: Frame,
  options: StationOptions,
  color: string,
  scale: number,
): ResolvedCodeBadge {
  const style = options.codeStyle ?? {};
  const fontSize = (style.fontSize ?? 20) * scale;
  const fontWeight = style.fontWeight ?? 700;
  const fontFamily = style.fontFamily ?? frame.theme.fontMono;
  return {
    fontSize,
    fontWeight,
    fontFamily,
    width: Math.max(
      56 * scale,
      frame.measureText(options.code!, { fontSize, fontWeight, fontFamily }) + 26 * scale,
    ),
    height: Math.round(fontSize * 1.7),
    fill: style.fill ?? color,
    stroke: style.stroke,
    lineWidth: (style.lineWidth ?? 1.5) * scale,
    color: style.color ?? frame.theme.background,
  };
}

function drawCodeBadge(frame: Frame, draw: StationDraw): void {
  const { at, radius, color, options, scale } = draw;
  const [x, y] = at;
  const badge = resolveCodeBadge(frame, options, color, scale);
  const cx = x + radius * 0.7 + badge.width / 2;
  const cy = y - radius * 0.7 - badge.height / 2;
  frame.roundedRect(
    [cx - badge.width / 2, cy - badge.height / 2, badge.width, badge.height],
    9 * scale,
    {
      fill: badge.fill,
      ...(badge.stroke ? { stroke: badge.stroke, lineWidth: badge.lineWidth } : {}),
    },
  );
  frame.text(options.code!, cx, cy, {
    fontSize: badge.fontSize,
    weight: badge.fontWeight,
    fontFamily: badge.fontFamily,
    color: badge.color,
  });
}

/** Label drawn beside a station badge. @deprecated Use `StopLabel`. */
export type StationLabel = StopLabel;

/** Reusable station badge visuals only (no location, code, pulse, or label). */
export interface StationStyle {
  /** Core radius in screen pixels (default 13). */
  radius?: number;
  /** Ring and accent color (default `theme.accent`). */
  color?: string;
  /** Core fill (default `theme.background`). */
  fill?: string;
  /** Center dot color (default `theme.foreground`). */
  dotColor?: string;
  /** Ring stroke width in screen pixels (default 4). */
  ringWidth?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Soft shadow glow around the core (default false). */
  glow?: boolean;
  /** Translucent halo behind the core (default false). */
  halo?: boolean;
  /** Code pill styling overrides. */
  codeStyle?: StationCodeStyle;
}

/** Station badge style plus its code pill text (a stop's label lives on the stop). */
export type StationBadge = StationStyle & { code?: string };

/** Complete station specification: badge style + code + label config. Spreadable into `f.station` and `transitLine` stations. */
export interface StationSpec extends StationBadge, LabelConfig {}

/** Options for `drawStation()` / `f.station()`. */
export interface StationOptions extends StationSpec {
  /** Station location in lon/lat degrees. */
  location: LonLat;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** 0..1 expanding ring progress, e.g. `f.pulse(1.8)` (draw-primitive progress, not a period). */
  pulse?: number;
}

/** Options for `stationLabelAnchor()`. */
export interface StationLabelAnchorOptions extends StationBadge {
  /** Camera used for map scale (default `frame.camera`). */
  camera?: Camera;
}

/**
 * Screen anchor for a station label: the badge center plus the symbol's top
 * clearance (badge radius, or above the code pill when `code` is set).
 */
export function stationLabelAnchor(
  frame: Frame,
  at: Vec2,
  options: StationLabelAnchorOptions = {},
): LabelAnchor {
  const scale = mapScale(options.camera ?? frame.camera);
  const radius = (options.radius ?? 13) * scale;
  const codeHeight = options.code
    ? Math.round((options.codeStyle?.fontSize ?? 20) * scale * 1.7)
    : 0;
  const top = options.code ? Math.max(radius, radius * 0.7 + codeHeight) : radius;
  return { at, top };
}

/** Screen anchor for a bus-stop label: the badge center plus its top clearance. */
export function busStopLabelAnchor(
  at: Vec2,
  options: Pick<BusOptions, 'size'> = {},
  scale = 1,
): LabelAnchor {
  return { at, top: ((options.size ?? 28) / 2 + 3) * scale };
}

interface StationDraw {
  at: Vec2;
  radius: number;
  color: string;
  options: StationOptions;
  scale: number;
}

function drawStationPulse(frame: Frame, draw: StationDraw, pulse: number): void {
  const { at, radius, color, scale } = draw;
  const p = Math.max(0, Math.min(1, pulse));
  frame.circle(at, radius + p * 54 * scale, {
    stroke: color,
    lineWidth: (4 * (1 - p) + 1.5) * scale,
    alpha: (1 - p) * 0.9,
  });
}

function drawStationCore(frame: Frame, draw: StationDraw): void {
  const { at, radius, color, options, scale } = draw;
  if (options.halo) {
    frame.circle(at, radius * 1.9, { fill: color, alpha: 0.2 });
  }
  frame.circle(at, radius, {
    fill: options.fill ?? frame.theme.background,
    stroke: color,
    lineWidth: (options.ringWidth ?? 4) * scale,
    ...(options.glow ? { shadowColor: color, shadowBlur: 16 * scale } : {}),
  });
  frame.circle(at, radius * 0.34, { fill: options.dotColor ?? frame.theme.foreground });
}

function drawStationLabel(frame: Frame, options: StationOptions, at: Vec2, scale: number): void {
  if (options.label === undefined) {
    return;
  }
  const anchor = stationLabelAnchor(frame, at, options);
  drawLabel(frame, anchor, options.label, {
    labelOffset: options.labelOffset,
    labelSpace: options.labelSpace,
    labelStyle: options.labelStyle,
    labelOptions: options.labelOptions,
    scale,
    labelKind: 'station',
  });
}

/**
 * Draw a transit station badge with optional pulse ring, code badge, and label.
 * `label` may be a string (inline stroked text) or a `PlaceLabel` frosted plate,
 * drawn through the unified `drawLabel()` path; omitted `labelOffset` places the
 * label above the badge (clearing the code pill when `code` is set). Badge size,
 * code pill, label, and offsets scale with the camera zoom.
 *
 * **Imperative primitive.** Prefer `transitLine()` / `journeyLayer()` / `stationStop()`
 * for scenes; use this for custom per-frame drawing.
 *
 * @param frame Current frame.
 * @param options Station location, badge, pulse, code, and label options.
 */
export function drawStation(frame: Frame, options: StationOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  const color = options.color ?? frame.theme.accent;
  const scale = mapScale(camera);
  const radius = (options.radius ?? 13) * scale;
  const draw: StationDraw = { at, radius, color, options, scale };
  frame.withAlpha(options.alpha ?? 1, () => {
    if (options.pulse !== undefined) {
      drawStationPulse(frame, draw, options.pulse);
    }
    drawStationCore(frame, draw);
    if (options.code) {
      drawCodeBadge(frame, draw);
    }
    drawStationLabel(frame, options, at, scale);
  });
  return at;
}

interface TrainBody {
  length: number;
  width: number;
  cars: number;
  color: string;
  glow: number;
}

function drawTrainBody(frame: Frame, body: TrainBody): void {
  const { length, width, cars, color, glow } = body;
  const halfL = length / 2;
  const halfW = width / 2;
  const ink = 'rgba(92, 78, 64, 0.9)';
  frame.roundedRect([-halfL, -halfW, length, width], width * 0.3, {
    fill: '#fffcf6',
    stroke: ink,
    lineWidth: 2,
    ...(glow > 0 ? { shadowColor: color, shadowBlur: glow } : {}),
  });
  frame.roundedRect([-halfL + 12, -width * 0.17, length - 26, width * 0.34], width * 0.12, {
    fill: color,
    alpha: 0.95,
  });
  for (let i = 1; i < cars; i++) {
    const x = -halfL + (length * i) / cars;
    frame.line([x, -halfW + 3], [x, halfW - 3], { stroke: ink, lineWidth: 1.25, alpha: 0.55 });
  }
  frame.roundedRect([halfL - 19, -halfW + 5, 9, width - 10], 3, {
    fill: ink,
    alpha: 0.85,
  });
  frame.circle([halfL - 5, -halfW + 6], 2.5, { fill: '#ffe7a8' });
  frame.circle([halfL - 5, halfW - 6], 2.5, { fill: '#ffe7a8' });
}

/** Options for `drawTrain()` / `f.train()`. */
export interface TrainOptions {
  /** Ordered lon/lat waypoints the train travels along. */
  points: LonLat[];
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Distance fraction along the path, 0..1. */
  progress: number;
  /** Train body color (default `theme.accent`). */
  color?: string;
  /** Train length in screen pixels (default 96). */
  length?: number;
  /** Train width in screen pixels (default 32). */
  width?: number;
  /** Number of cars (default 2). */
  cars?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Body glow radius in screen pixels (default 0, no glow). */
  glow?: number;
}

function resolveTrainBody(frame: Frame, options: TrainOptions): TrainBody {
  return {
    length: options.length ?? 96,
    width: options.width ?? 32,
    cars: Math.max(1, options.cars ?? 2),
    color: options.color ?? frame.theme.accent,
    glow: options.glow ?? 0,
  };
}

function sampleScreenPath(
  points: LonLat[],
  progress: number,
  frame: Frame,
  camera: Camera,
): { at: Vec2; angle: number } | undefined {
  const geometry = cachedWorldGeometry(points);
  const sample = sampleAtLength(
    geometry.world,
    geometry.lengths,
    Math.max(0, Math.min(1, progress)) * geometry.total,
  );
  if (!sample) {
    return undefined;
  }
  const at = frame.worldToScreen(sample.at, camera);
  const ahead = frame.worldToScreen(
    [sample.at[0] + sample.tangent[0], sample.at[1] + sample.tangent[1]],
    camera,
  );
  return { at, angle: Math.atan2(ahead[1] - at[1], ahead[0] - at[0]) };
}

/**
 * Draw a top-down train oriented along a lon/lat path; returns its screen position.
 * **Imperative primitive.** Prefer `journeyLayer()` with a train marker for scenes;
 * use this for custom per-frame drawing.
 *
 * @param frame Current frame.
 * @param options Train path, progress, size, car count, color, and glow options.
 */
export function drawTrain(frame: Frame, options: TrainOptions): Vec2 | undefined {
  const camera = options.camera ?? frame.camera;
  const sample = sampleScreenPath(options.points, options.progress, frame, camera);
  if (!sample) {
    return undefined;
  }
  const scale = mapScale(camera);
  const body = resolveTrainBody(frame, options);
  frame.withAlpha(options.alpha ?? 1, () => {
    const { ctx } = frame;
    ctx.save();
    ctx.translate(sample.at[0], sample.at[1]);
    ctx.rotate(sample.angle);
    ctx.scale(scale, scale);
    drawTrainBody(frame, body);
    ctx.restore();
  });
  return sample.at;
}

/** Options for `drawBus()` and `drawBusStop()`. */
export interface BusOptions {
  /** Bus or stop location in lon/lat degrees. */
  location: LonLat;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Badge size in screen pixels (default 46 for the marker, 28 for a stop). */
  size?: number;
  /** Badge color (default `theme.accent`). */
  color?: string;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** 0..1 expanding ring progress, e.g. `f.pulse(1.8)`. */
  pulse?: number;
}

interface BusBurst {
  at: Vec2;
  radius: number;
  color: string;
  pulse: number;
  scale: number;
}

function drawBusBurst(frame: Frame, burst: BusBurst): void {
  const { at, radius, color, pulse, scale } = burst;
  const p = Math.max(0, Math.min(1, pulse));
  frame.circle(at, radius + p * 54 * scale, {
    stroke: color,
    lineWidth: (3 * (1 - p) + 1) * scale,
    alpha: (1 - p) * 0.75,
  });
}

interface BusGlyphColors {
  body: string;
  windows: string;
}

function drawBusGlyph(frame: Frame, at: Vec2, s: number, colors: BusGlyphColors): void {
  const [x, y] = at;
  const { body, windows } = colors;
  frame.roundedRect([x - s * 0.62, y - s * 0.54, s * 1.24, s * 0.98], s * 0.22, { fill: body });
  frame.roundedRect([x - s * 0.46, y - s * 0.38, s * 0.92, s * 0.36], s * 0.08, {
    fill: windows,
  });
  frame.roundedRect([x - s * 0.5, y + s * 0.28, s * 0.18, s * 0.28], s * 0.07, { fill: body });
  frame.roundedRect([x + s * 0.32, y + s * 0.28, s * 0.18, s * 0.28], s * 0.07, { fill: body });
  frame.circle([x - s * 0.38, y + s * 0.2], s * 0.1, { fill: windows });
  frame.circle([x + s * 0.38, y + s * 0.2], s * 0.1, { fill: windows });
}

function drawBusMarker(frame: Frame, at: Vec2, options: BusOptions, scale: number): void {
  const color = options.color ?? frame.theme.accent;
  const half = ((options.size ?? 46) / 2) * scale;
  frame.withAlpha(options.alpha ?? 1, () => {
    if (options.pulse !== undefined) {
      drawBusBurst(frame, { at, radius: half, color, pulse: options.pulse, scale });
    }
    frame.circle(at, half, {
      fill: frame.theme.background,
      stroke: color,
      lineWidth: Math.max(3, half * 0.18),
    });
    drawBusGlyph(frame, at, half * 0.6, { body: color, windows: frame.theme.background });
  });
}

/**
 * Draw a circular bus marker glyph at a lon/lat location; returns its screen position.
 * Badge size scales with the camera zoom.
 *
 * @param frame Current frame.
 * @param options Bus location, size, color, alpha, and pulse options.
 */
export function drawBus(frame: Frame, options: BusOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  drawBusMarker(frame, at, options, mapScale(camera));
  return at;
}

function drawBusStopBadge(frame: Frame, at: Vec2, options: BusOptions, scale: number): void {
  const color = options.color ?? frame.theme.accent;
  const half = ((options.size ?? 28) / 2) * scale;
  const [x, y] = at;
  const pad = 3 * scale;
  frame.withAlpha(options.alpha ?? 1, () => {
    if (options.pulse !== undefined) {
      drawBusBurst(frame, { at, radius: half * 1.5, color, pulse: options.pulse, scale });
    }
    frame.roundedRect(
      [x - half - pad, y - half - pad, (half + pad) * 2, (half + pad) * 2],
      half * 0.62,
      { fill: frame.theme.background },
    );
    frame.roundedRect([x - half, y - half, half * 2, half * 2], half * 0.5, { fill: color });
    drawBusGlyph(frame, at, half * 0.62, { body: frame.theme.background, windows: color });
  });
}

/**
 * Draw a rounded square bus-stop badge at a lon/lat location; returns its screen position.
 * Badge size scales with the camera zoom.
 *
 * @param frame Current frame.
 * @param options Stop location, size, color, alpha, and pulse options.
 */
export function drawBusStop(frame: Frame, options: BusOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  drawBusStopBadge(frame, at, options, mapScale(camera));
  return at;
}

/** Options for `drawArrival()` / `f.arrival()`. */
export interface ArrivalOptions {
  /** Ordered lon/lat waypoints from the approach to the station (last point). */
  points: LonLat[];
  /** Time when the train starts moving (seconds or a marker name). */
  start: TimeRef;
  /** Travel duration in seconds. */
  duration: number;
  /** Easing function for travel (default `easeInOutCubic`). */
  ease?: Easing;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Station label: a string draws inline stroked text; a `PlaceLabel` draws a frosted plate. */
  label?: StopLabel;
  /** Station code badge text. */
  code?: string;
  /** Pulse period in seconds after arrival; 0 disables (default 1.8). */
  arrivalPulse?: number;
  /** Screen pixels to stop a train short of the station marker (default 0). Ignored when `pin` is set so the pin tip lands on the station. */
  stopBefore?: number;
  /** Fraction of the path (0..1) where the train begins (default 0). */
  from?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Track style, or `false` to skip drawing the track (e.g. when the full line is drawn separately). */
  track?: Omit<TrackOptions, 'points' | 'camera' | 'progress'> | false;
  /** Draw a moving location pin instead of a train; drawn beneath the station badge with its tip landing on the station. */
  pin?: Omit<PinOptions, 'location' | 'camera' | 'pulse'>;
  /** Train style overrides. */
  train?: Omit<TrainOptions, 'points' | 'camera' | 'progress'>;
  /** Station badge visuals (label lives on the arrival options). */
  station?: StationStyle;
}

function alphaScale(base: number | undefined, parent = 1): number {
  return (base ?? 1) * parent;
}

function arrivalPulse(frame: Frame, period: number, progress: number): number | undefined {
  return progress >= 1 && period > 0 ? frame.pulse(period) : undefined;
}

function travelProgress(frame: Frame, options: ArrivalOptions, progress: number): number {
  const from = Math.max(0, Math.min(1, options.from ?? 0));
  const stopBefore = options.pin ? 0 : (options.stopBefore ?? 0);
  let end = 1;
  if (stopBefore > 0) {
    const camera = options.camera ?? frame.camera;
    const total = cachedWorldGeometry(options.points).total;
    if (total > 0) {
      end = Math.max(0, (total - stopBefore / camera.zoom) / total);
    }
  }
  return from + progress * (Math.max(from, end) - from);
}

function drawArrivalTrack(frame: Frame, options: ArrivalOptions, alpha: number): void {
  if (options.track === false) {
    return;
  }
  const track = options.track ?? {};
  drawTrack(frame, {
    ...track,
    points: options.points,
    camera: options.camera,
    alpha: alphaScale(track.alpha, alpha),
  });
}

function drawArrivalPin(
  frame: Frame,
  options: ArrivalOptions,
  progress: number,
  alpha: number,
): void {
  if (!options.pin) {
    return;
  }
  drawPin(frame, {
    ...options.pin,
    location: pointAlongRoute(options.points, travelProgress(frame, options, progress)),
    camera: options.camera,
    alpha: alphaScale(options.pin.alpha, alpha),
  });
}

function drawArrivalTrain(
  frame: Frame,
  options: ArrivalOptions,
  progress: number,
  alpha: number,
): void {
  const train = options.train ?? {};
  drawTrain(frame, {
    ...train,
    points: options.points,
    camera: options.camera,
    progress: travelProgress(frame, options, progress),
    alpha: alphaScale(train.alpha, alpha),
  });
}

/**
 * One-call transit arrival: track + station + train (or pin) pulling in from `from` along the path.
 * Pass `track: false` to draw only the station and marker. Pins are drawn beneath the station
 * badge and ignore `stopBefore`, so the pin tip lands on the station center. `label` accepts
 * plain text or a `PlaceLabel` frosted plate.
 *
 * **Imperative primitive.** Prefer `arrivalLeg()` + `journeyLayer()` for scenes; use this
 * for custom per-frame drawing.
 *
 * @param frame Current frame.
 * @param options Arrival path, timing, track, station, train, and pin options.
 *
 * @example
 * ```ts
 * f.arrival(line, {
 *   start: 'arrive',
 *   duration: 2.4,
 *   label: 'ByeollaeByeolgaram',
 *   code: '408',
 *   track: { color: '#2f6fb0', width: 12, casing: true },
 * });
 * ```
 */
export function drawArrival(frame: Frame, options: ArrivalOptions): Vec2 {
  const station = options.points[options.points.length - 1];
  if (!station) {
    throw new Error('Arrival requires at least one track point');
  }
  const progress = frame.tween(options.start, options.duration, options.ease);
  const alpha = alphaScale(options.alpha);
  const stop = options.station ?? {};
  drawArrivalTrack(frame, options, alpha);
  drawArrivalPin(frame, options, progress, alpha);
  const at = drawStation(frame, {
    ...stop,
    location: station,
    camera: options.camera,
    label: options.label,
    code: options.code,
    pulse: arrivalPulse(frame, options.arrivalPulse ?? 1.8, progress),
    alpha: alphaScale(stop.alpha, alpha),
  });
  if (!options.pin) {
    drawArrivalTrain(frame, options, progress, alpha);
  }
  return at;
}

/** One station badge declared on a `transitLine()`. */
export interface TransitLineStation extends StationSpec {
  /** Station location `[lon, lat]` in degrees. */
  at: LonLat;
  /** Arrival pulse period in seconds, or `false` to disable (default `false`). */
  pulse?: number | false;
}

/**
 * Declaration for `transitLine()`: a styled line with optional station badges.
 *
 * Station precedence (single-sourced): badge style `printStationStyle` <
 * `stationStyle` < station fields (nested `codeStyle` merged key-by-key); color
 * `station.color ?? stationStyle.color ?? line.color ?? theme.accent`; alpha
 * `(station.alpha ?? stationStyle.alpha ?? 0.95) * (line.alpha ?? 1)`; label
 * config `line.*` < station fields. Omitted label offsets place the label above
 * the badge (clearing the code pill); `pulse` is a period in seconds via
 * `frame.pulse(period)` (`false`/`0`/non-finite/negative disables; default off).
 */
export interface TransitLineOptions {
  /** Ordered lon/lat waypoints along the line. */
  points: LonLat[];
  /** Line color (default `theme.accent`). */
  color?: string;
  /** Line width in screen pixels (default 12). */
  width?: number;
  /** Casing stroke, or `false` to skip it (default white, `width + 6`). */
  casing?: boolean | TrackCasing;
  /** Reveal progress 0..1 (default 1). */
  progress?: number;
  /** Opacity multiplier for the track and its stations (default 1). */
  alpha?: number;
  /** Stations drawn on the line. */
  stations?: readonly TransitLineStation[];
  /**
   * Base station style merged under each station. Defaults to `printStationStyle`
   * (white fill, ink dot, radius 14, ring 4, print code pill), matching `f.station`
   * and `printMapKit().stationStyle`.
   */
  stationStyle?: StationStyle;
  /** Base label offset for line stations, screen pixels by default (station overrides). */
  labelOffset?: Vec2;
  /** Base label space for line stations (default `'screen'`; station overrides). */
  labelSpace?: LabelSpace;
  /** Base inline text style for string station labels (station overrides). */
  labelStyle?: TextStyle;
  /** Base plate options for `PlaceLabel` station labels (station overrides, shallow merge). */
  labelOptions?: PlateLabelOptions;
}

function lineCasing(casing: TransitLineOptions['casing'], width: number): TrackCasing | undefined {
  if (casing === false) {
    return undefined;
  }
  if (casing === undefined || casing === true) {
    return { color: '#ffffff', width: width + 6 };
  }
  return casing;
}

interface LineStationContext {
  frame: Frame;
  line: TransitLineOptions;
  color: string;
}

function mergeCodeStyle(
  base: StationCodeStyle | undefined,
  line: StationCodeStyle | undefined,
  station: StationCodeStyle | undefined,
): StationCodeStyle | undefined {
  if (!base && !line && !station) {
    return undefined;
  }
  return { ...base, ...line, ...station };
}

const STATION_BADGE_KEYS = [
  'radius',
  'color',
  'fill',
  'dotColor',
  'ringWidth',
  'alpha',
  'glow',
  'halo',
  'codeStyle',
  'code',
] as const;

function stationBadgeFields(station: TransitLineStation): StationBadge {
  const badge: Record<string, unknown> = {};
  for (const key of STATION_BADGE_KEYS) {
    if (station[key] !== undefined) {
      badge[key] = station[key];
    }
  }
  return badge as StationBadge;
}

function resolveLineStationBadge(
  line: TransitLineOptions,
  station: TransitLineStation,
): StationBadge {
  const base = line.stationStyle ?? {};
  const stationBadge = stationBadgeFields(station);
  return {
    ...printStationStyle,
    ...base,
    ...stationBadge,
    codeStyle: mergeCodeStyle(printStationStyle.codeStyle, base.codeStyle, stationBadge.codeStyle),
  };
}

function mergeLabelStyle(
  line: TextStyle | undefined,
  station: TextStyle | undefined,
): TextStyle | undefined {
  if (line === undefined && station === undefined) {
    return undefined;
  }
  return { ...line, ...station };
}

function mergeLabelOptions(
  line: PlateLabelOptions | undefined,
  station: PlateLabelOptions | undefined,
): PlateLabelOptions | undefined {
  if (line === undefined && station === undefined) {
    return undefined;
  }
  return { ...line, ...station };
}

function compactLabelConfig(fields: LabelConfig): LabelConfig {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as LabelConfig;
}

function resolveLineStationLabel(
  line: TransitLineOptions,
  station: TransitLineStation,
): LabelConfig {
  return compactLabelConfig({
    label: station.label,
    labelOffset: station.labelOffset ?? line.labelOffset,
    labelSpace: station.labelSpace ?? line.labelSpace,
    labelStyle: mergeLabelStyle(line.labelStyle, station.labelStyle),
    labelOptions: mergeLabelOptions(line.labelOptions, station.labelOptions),
  });
}

function lineStationPulse(frame: Frame, pulse: TransitLineStation['pulse']): number | undefined {
  if (typeof pulse !== 'number' || !Number.isFinite(pulse) || pulse <= 0) {
    return undefined;
  }
  return frame.pulse(pulse);
}

function drawLineStation(ctx: LineStationContext, station: TransitLineStation): void {
  const badge = resolveLineStationBadge(ctx.line, station);
  const label = resolveLineStationLabel(ctx.line, station);
  const color = station.color ?? ctx.line.stationStyle?.color ?? ctx.color;
  const alpha = (station.alpha ?? ctx.line.stationStyle?.alpha ?? 0.95) * (ctx.line.alpha ?? 1);
  drawStation(ctx.frame, {
    ...badge,
    ...label,
    location: station.at,
    color,
    alpha,
    pulse: lineStationPulse(ctx.frame, station.pulse),
  });
}

/**
 * Declarative transit line layer: draws a track (with optional casing and reveal
 * progress) and its station badges/labels in one call, using the print transit look
 * by default.
 *
 * Stations are flattened `StationSpec & { at, pulse? }` entries: `label` accepts a
 * string (inline stroked text) or a `PlaceLabel` frosted plate, both drawn through
 * `drawStation()`/`drawLabel()`; omitted `labelOffset` places the label above the
 * badge (clearing the code pill). Badges default to `printStationStyle` (radius 14,
 * ring 4); override the base with `stationStyle` and individual stations with
 * flattened fields.
 *
 * @param options Line geometry, color, track style, and stations.
 *
 * @example
 * ```ts
 * const tel = transitLine({
 *   points: telPath,
 *   color: '#734538',
 *   stations: [
 *     { at: shentonWay, label: 'Shenton Way', code: 'TE19' },
 *     { at: marinaBay, label: 'Marina Bay', code: 'TE20' },
 *     {
 *       at: cityHall,
 *       label: { primary: 'City Hall', secondary: 'NS25 · EW13' },
 *       code: 'NS25',
 *     },
 *   ],
 * });
 * ```
 */
export function transitLine(options: TransitLineOptions): Draw & SourcedDraw {
  const layer: Draw = (frame) => {
    const width = options.width ?? 12;
    const color = options.color ?? frame.theme.accent;
    const casing = lineCasing(options.casing, width);
    drawTrack(frame, {
      points: options.points,
      color,
      width,
      ...(casing ? { casing } : {}),
      progress: options.progress ?? 1,
      alpha: options.alpha ?? 1,
    });
    for (const station of options.stations ?? []) {
      drawLineStation({ frame, line: options, color }, station);
    }
  };
  return attachSources(layer, [options.points]);
}
