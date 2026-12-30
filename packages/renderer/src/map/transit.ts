/** @layout Rail tracks, stations, and animated trains along lon/lat paths */

import type { Easing } from '../core/animation.ts';
import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { Draw, TimeRef } from '../core/scene.ts';
import type { LabelConfig } from '../draw/label.ts';
import { drawPlaceLabel, type PlaceLabel, type PlaceLabelOptions } from '../draw/place-label.ts';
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
  return frame.toScreen(lonLatToWorld(location), camera);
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

/**
 * Draw a screen-space-width rail line along a lon/lat path; returns visible screen points.
 *
 * @param frame Current frame.
 * @param options Track waypoints, width, casing, ties, progress, and glow options.
 */
export function drawTrack(frame: Frame, options: TrackOptions): Vec2[] {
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
    strokePolyline(
      frame.ctx,
      visible,
      {
        stroke: color,
        lineWidth: width,
        lineCap: 'round',
        lineJoin: 'round',
        ...(options.lineDash ? { lineDash: options.lineDash.map((dash) => dash * scale) } : {}),
      },
      path,
    );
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

/** Label drawn beside a station badge: plain text or a `PlaceLabel` frosted plate. */
export type StationLabel = string | PlaceLabel;

const DEFAULT_TEXT_LABEL_OFFSET: Vec2 = [0, -46];
const DEFAULT_PLATE_LABEL_OFFSET: Vec2 = [0, -120];

function isPlaceLabel(label: StationLabel | undefined): label is PlaceLabel {
  return typeof label === 'object' && label !== null;
}

interface StationLabelDraw {
  frame: Frame;
  at: Vec2;
  options: StationOptions;
  scale: number;
}

function drawPlaceLabelAt(draw: StationLabelDraw, label: PlaceLabel): void {
  const { frame, at, options, scale } = draw;
  drawPlaceLabel(frame, at, label, {
    ...options.labelOptions,
    offset: options.labelOffset ?? DEFAULT_PLATE_LABEL_OFFSET,
    scale: options.labelOptions?.scale ?? scale,
  });
}

function drawStationText(draw: StationLabelDraw, label: string): void {
  const { frame, at, options, scale } = draw;
  const [x, y] = at;
  const [ox, oy] = options.labelOffset ?? DEFAULT_TEXT_LABEL_OFFSET;
  const style = options.labelStyle ?? {};
  frame.text(label, x + ox * scale, y + oy * scale, {
    ...style,
    fontSize: (style.fontSize ?? frame.theme.fontSize.label) * scale,
    color: style.color ?? frame.theme.foreground,
    strokeColor: style.strokeColor ?? frame.theme.background,
    strokeWidth: (style.strokeWidth ?? 6) * scale,
  });
}

function drawStationLabel(draw: StationLabelDraw): void {
  const label = draw.options.label;
  if (!label) {
    return;
  }
  if (isPlaceLabel(label)) {
    drawPlaceLabelAt(draw, label);
    return;
  }
  drawStationText(draw, label);
}

/** Options for `drawStation()` / `f.station()`. */
export interface StationOptions {
  /** Station location in lon/lat degrees. */
  location: LonLat;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /**
   * Optional station label: plain text, or a `PlaceLabel` two-line frosted plate.
   * String labels are styled with `labelStyle`; plate labels use `labelOptions`.
   */
  label?: StationLabel;
  /** Small line/station code badge, e.g. "408". */
  code?: string;
  /** Ring and accent color (default `theme.accent`). */
  color?: string;
  /** Core fill (default `theme.background`). */
  fill?: string;
  /** Center dot color (default `theme.foreground`). */
  dotColor?: string;
  /** Ring stroke width in screen pixels (default 4). */
  ringWidth?: number;
  /** Core radius in screen pixels (default 13). */
  radius?: number;
  /** Shorter alias for `radius`. */
  size?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** 0..1 expanding ring progress, e.g. `f.pulse(1.8)`. */
  pulse?: number;
  /** Soft shadow glow around the core (default false). */
  glow?: boolean;
  /** Translucent halo behind the core (default false). */
  halo?: boolean;
  /** Code pill styling overrides. */
  codeStyle?: StationCodeStyle;
  /**
   * Map-scaled label offset in pixels (multiplied by `mapScale(camera)`).
   * Defaults to `[0, -46]` for text labels and `[0, -120]` for `PlaceLabel` plates.
   */
  labelOffset?: Vec2;
  /** Text style overrides for a string label. */
  labelStyle?: TextStyle;
  /**
   * Plate, padding, and text options for a `PlaceLabel` label. The offset comes from
   * `labelOffset` and opacity from the station's `alpha`.
   */
  labelOptions?: Omit<PlaceLabelOptions, 'offset' | 'alpha'>;
}

/** Reusable station style without the per-call location, label, code, camera, and pulse. */
export type StationStyle = Omit<StationOptions, 'location' | 'camera' | 'label' | 'code' | 'pulse'>;

/** Reusable station badge visuals only (no location, code, pulse, or label). */
export type StationBadge = Pick<
  StationStyle,
  'radius' | 'color' | 'fill' | 'dotColor' | 'ringWidth' | 'alpha' | 'glow' | 'halo' | 'codeStyle'
> & { code?: string };

/** Complete station specification: badge style + code + label config. */
export interface StationSpec extends StationBadge, LabelConfig {}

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

/**
 * Draw a transit station badge with optional pulse ring, code badge, and label.
 * `label` may be plain text (stroked text scaled with the camera) or a `PlaceLabel`
 * frosted plate (drawn via `drawPlaceLabel`). Badge size, code pill, label, and offsets
 * scale with the camera zoom.
 *
 * @param frame Current frame.
 * @param options Station location, badge, pulse, code, and label options.
 */
export function drawStation(frame: Frame, options: StationOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  const color = options.color ?? frame.theme.accent;
  const scale = mapScale(camera);
  const radius = (options.radius ?? options.size ?? 13) * scale;
  const draw: StationDraw = { at, radius, color, options, scale };
  frame.withAlpha(options.alpha ?? 1, () => {
    if (options.pulse !== undefined) {
      drawStationPulse(frame, draw, options.pulse);
    }
    drawStationCore(frame, draw);
    if (options.code) {
      drawCodeBadge(frame, draw);
    }
    if (options.label) {
      drawStationLabel({ frame, at, options, scale });
    }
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
  const at = frame.toScreen(sample.at, camera);
  const ahead = frame.toScreen(
    [sample.at[0] + sample.tangent[0], sample.at[1] + sample.tangent[1]],
    camera,
  );
  return { at, angle: Math.atan2(ahead[1] - at[1], ahead[0] - at[0]) };
}

/**
 * Draw a top-down train oriented along a lon/lat path; returns its screen position.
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
  /** Station label: plain text or a `PlaceLabel` frosted plate. */
  label?: StationLabel;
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
  /** Station style overrides. */
  station?: Omit<StationOptions, 'location' | 'camera' | 'label' | 'code' | 'pulse'>;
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
export interface TransitLineStation {
  /** Station location `[lon, lat]` in degrees. */
  at: LonLat;
  /**
   * Station name used as the label: plain text or a `PlaceLabel` frosted plate.
   * Omit for a badge with no label.
   */
  name?: StationLabel;
  /** Label when it differs from `name`: plain text or a `PlaceLabel` frosted plate (default `name`). */
  label?: StationLabel;
  /** Code pill text, e.g. `'NS25'` or `'409'`. */
  code?: string;
  /** Badge accent color (default `style.color`, then the line color). */
  color?: string;
  /**
   * Map-scaled label offset in pixels (multiplied by `mapScale(camera)`). Defaults to
   * `[0, 40]` for text labels and `[0, 110]` for `PlaceLabel` plates.
   */
  labelOffset?: Vec2;
  /** Opacity multiplier for the badge and label (default 0.95). */
  alpha?: number;
  /** Arrival pulse period in seconds, or `false` to disable (default false). */
  pulse?: number | false;
  /** Station style overrides merged over the line station style. */
  style?: Partial<StationStyle>;
  /** Text style overrides for a string label, merged over the line label style. */
  labelStyle?: TextStyle;
  /** Plate options for a `PlaceLabel` label, merged over the line label options. */
  labelOptions?: Omit<PlaceLabelOptions, 'offset' | 'alpha'>;
}

/** Declaration for `transitLine()`: a styled line with optional station badges. */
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
   * (white fill, ink dot, print code pill) at a compact line-map size: radius 9 and
   * ringWidth 3.5. Pass `{ radius: 14, ringWidth: 4 }` or `printStationStyle` to match
   * arrival station badges.
   */
  stationStyle?: Partial<StationStyle>;
  /** Base text style merged under each string station label (default 20px muted with a 4px background stroke). */
  labelStyle?: TextStyle;
  /** Base plate options merged under each `PlaceLabel` station label. */
  labelOptions?: Omit<PlaceLabelOptions, 'offset' | 'alpha'>;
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

function lineStationLabelStyle(
  frame: Frame,
  line: TransitLineOptions,
  station: TransitLineStation,
): TextStyle {
  return {
    fontSize: 20,
    color: frame.theme.muted,
    strokeColor: frame.theme.background,
    strokeWidth: 4,
    ...line.labelStyle,
    ...station.style?.labelStyle,
    ...station.labelStyle,
  };
}

const LINE_STATION_STYLE: StationStyle = {
  ...printStationStyle,
  radius: 9,
  ringWidth: 3.5,
};

const LINE_TEXT_LABEL_OFFSET: Vec2 = [0, 40];
const LINE_PLATE_LABEL_OFFSET: Vec2 = [0, 110];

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

function lineStationBaseStyle(line: TransitLineOptions, station: TransitLineStation): StationStyle {
  return {
    ...LINE_STATION_STYLE,
    ...line.stationStyle,
    ...station.style,
    codeStyle: mergeCodeStyle(
      LINE_STATION_STYLE.codeStyle,
      line.stationStyle?.codeStyle,
      station.style?.codeStyle,
    ),
  };
}

function lineStationColor(
  line: TransitLineOptions,
  station: TransitLineStation,
  fallback: string,
): string {
  return station.color ?? station.style?.color ?? line.stationStyle?.color ?? fallback;
}

function lineStationAlpha(line: TransitLineOptions, station: TransitLineStation): number {
  const base = station.alpha ?? station.style?.alpha ?? line.stationStyle?.alpha ?? 0.95;
  return base * (line.alpha ?? 1);
}

function lineStationOffset(
  line: TransitLineOptions,
  station: TransitLineStation,
  label: StationLabel | undefined,
): Vec2 {
  return (
    station.labelOffset ??
    station.style?.labelOffset ??
    line.stationStyle?.labelOffset ??
    (isPlaceLabel(label) ? LINE_PLATE_LABEL_OFFSET : LINE_TEXT_LABEL_OFFSET)
  );
}

function lineStationLabelOptions(
  line: TransitLineOptions,
  station: TransitLineStation,
): Omit<PlaceLabelOptions, 'offset' | 'alpha'> {
  return {
    ...line.labelOptions,
    ...station.style?.labelOptions,
    ...station.labelOptions,
  };
}

function drawLineStation(ctx: LineStationContext, station: TransitLineStation): void {
  const { frame, line, color } = ctx;
  const label = station.label ?? station.name;
  drawStation(frame, {
    ...lineStationBaseStyle(line, station),
    location: station.at,
    label,
    code: station.code,
    color: lineStationColor(line, station, color),
    alpha: lineStationAlpha(line, station),
    pulse: station.pulse === false ? undefined : station.pulse,
    labelOffset: lineStationOffset(line, station, label),
    labelStyle: lineStationLabelStyle(frame, line, station),
    labelOptions: lineStationLabelOptions(line, station),
  });
}

/**
 * Declarative transit line layer: draws a track (with optional casing and reveal
 * progress) and its station badges/labels in one call, using the print transit look
 * by default.
 *
 * Station labels may be plain strings (drawn below each badge by default) or
 * `PlaceLabel` plates (`{ primary, secondary }`, drawn with `drawPlaceLabel`). Badges
 * default to `printStationStyle` at a compact line-map size (radius 9, ring 3.5);
 * override them with `stationStyle` and each station's `style`.
 *
 * @param options Line geometry, color, track style, and stations.
 *
 * @example
 * ```ts
 * const tel = transitLine({
 *   points: telPath,
 *   color: '#734538',
 *   stations: [
 *     { at: shentonWay, name: 'Shenton Way', code: 'TE19' },
 *     { at: marinaBay, name: 'Marina Bay', code: 'TE20', labelOffset: [-115, 44] },
 *     {
 *       at: cityHall,
 *       label: { primary: 'City Hall', secondary: 'NS25 · EW13' },
 *       code: 'NS25',
 *       labelOffset: [0, 110],
 *     },
 *   ],
 * });
 * ```
 */
export function transitLine(options: TransitLineOptions): Draw {
  return (frame) => {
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
}
