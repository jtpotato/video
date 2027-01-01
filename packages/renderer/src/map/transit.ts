/** @layout Rail tracks, stations, and animated trains along lon/lat paths */

import type { Easing } from '../core/animation.ts';
import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { Draw, TimeRef } from '../core/scene.ts';
import { attachSources, isAttributed, type SourcedDraw } from '../draw/attribution.ts';
import { drawFitBox, type FitBoxLine, type FitBoxOptions, measureFitBox } from '../draw/fit-box.ts';
import {
  drawLabel,
  type LabelAnchor,
  type LabelConfig,
  type PlateLabelOptions,
} from '../draw/label.ts';
import {
  isWorldLabel,
  type LabelSpace,
  type LabelWorldOptions,
  type StopLabel,
  worldLabelHeight,
} from '../draw/place-label.ts';
import { applyShapeStyle, strokePolyline } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import { printStationStyle } from '../draw/theme.ts';
import { type LayoutFootprint, mapLabelFootprint } from '../scene/ledger.ts';
import { curveRoute, type RouteCurve } from './geodesic.ts';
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

export interface TrackCasing {
  color?: string;
  width?: number;
}

function mapDrawScale(frame: Frame, options: LabelWorldOptions, camera: Camera): number {
  return isWorldLabel(options)
    ? frame.mapLabelScale(worldLabelHeight(options), options.referenceZoom, camera)
    : mapScale(camera);
}

export interface TrackOptions extends LabelWorldOptions {
  points: LonLat[];
  camera?: Camera;
  color?: string;
  width?: number;
  casing?: boolean | TrackCasing;
  ties?: boolean;
  tieSpacing?: number;
  progress?: number;
  alpha?: number;
  lineDash?: number[];
  glow?: boolean;
  curve?: RouteCurve;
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

export function drawTrack(frame: Frame, options: TrackOptions): Vec2[] {
  if (isAttributed(options.points)) {
    frame.credit(options.points);
  }
  const camera = options.camera ?? frame.camera;
  const progress = options.progress ?? 1;
  const route = curveRoute(options.points, options.curve);
  const visible = trimmedScreenPolyline(route, frame, camera, progress);
  if (visible.length < 2) {
    return [];
  }
  const geometry = cachedWorldGeometry(route);
  const color = options.color ?? frame.theme.border;
  const scale = mapDrawScale(frame, options, camera);
  const width = (options.width ?? 12) * scale;
  const casing = resolveCasing(frame, options, width, scale);
  const path = cachedPolylinePath({ points: route, frame, camera, progress, visible });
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

export interface StationCodeStyle {
  fill?: string;
  stroke?: string;
  lineWidth?: number;
  color?: string;
  fontSize?: number;
  fontWeight?: number | string;
  fontFamily?: string;
  paddingX?: number;
  paddingY?: number;
  minWidth?: number;
  heightRatio?: number;
  radius?: number;
}

interface CodeChipStyle {
  fontSize: number;
  fontWeight: number | string;
  fontFamily: string;
  paddingX: number;
  paddingY: number;
  minWidth: number;
  minHeight: number;
  radius: number;
  fill: string;
  stroke?: string;
  lineWidth: number;
  color: string;
}

function codeChipHeight(style: StationCodeStyle | undefined, scale: number): number {
  const fontSize = (style?.fontSize ?? 20) * scale;
  const ratio = Math.round(fontSize * (style?.heightRatio ?? 1.7));
  const padded = fontSize * 1.2 + (style?.paddingY ?? 0) * scale * 2;
  return Math.max(ratio, padded);
}

function codeScaled(value: number | undefined, fallback: number, scale: number): number {
  return (value ?? fallback) * scale;
}

function codeChipColors(
  frame: Frame,
  style: StationCodeStyle,
  color: string,
  scale: number,
): Pick<CodeChipStyle, 'fill' | 'stroke' | 'lineWidth' | 'color'> {
  return {
    fill: style.fill ?? color,
    ...(style.stroke === undefined ? {} : { stroke: style.stroke }),
    lineWidth: codeScaled(style.lineWidth, 1.5, scale),
    color: style.color ?? frame.theme.background,
  };
}

function codeChipStyle(
  frame: Frame,
  options: StationOptions,
  color: string,
  scale: number,
): CodeChipStyle {
  const style = options.codeStyle ?? {};
  return {
    fontSize: codeScaled(style.fontSize, 20, scale),
    fontWeight: style.fontWeight ?? 700,
    fontFamily: style.fontFamily ?? frame.theme.fontMono,
    paddingX: codeScaled(style.paddingX, 13, scale),
    paddingY: codeScaled(style.paddingY, 0, scale),
    minWidth: codeScaled(style.minWidth, 56, scale),
    minHeight: codeChipHeight(style, scale),
    radius: codeScaled(style.radius, 9, scale),
    ...codeChipColors(frame, style, color, scale),
  };
}

function codeChipOptions(style: CodeChipStyle): FitBoxOptions {
  return {
    paddingX: style.paddingX,
    paddingY: style.paddingY,
    minWidth: style.minWidth,
    minHeight: style.minHeight,
    radius: style.radius,
    fill: style.fill,
    ...(style.stroke === undefined ? {} : { stroke: style.stroke, lineWidth: style.lineWidth }),
  };
}

function drawCodeBadge(frame: Frame, draw: StationDraw): LayoutFootprint {
  const { at, radius, color, options, scale } = draw;
  const style = codeChipStyle(frame, options, color, scale);
  const content: FitBoxLine = {
    text: options.code!,
    style: {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      fontFamily: style.fontFamily,
      color: style.color,
    },
  };
  const fitOptions = codeChipOptions(style);
  const layout = measureFitBox(frame, content, fitOptions);
  const x = at[0] + radius * 0.7;
  const y = at[1] - radius * 0.7 - layout.height;
  drawFitBox(frame, [x, y], content, fitOptions);
  return { x, y, width: layout.width, height: layout.height, role: 'chip' };
}

export type StationLabel = StopLabel;

export interface StationStyle extends LabelWorldOptions {
  radius?: number;
  color?: string;
  fill?: string;
  dotColor?: string;
  ringWidth?: number;
  alpha?: number;
  glow?: boolean;
  halo?: boolean;
  codeStyle?: StationCodeStyle;
}

export type StationBadge = StationStyle & { code?: string };

export interface StationSpec extends StationBadge, LabelConfig {}

export interface StationOptions extends StationSpec {
  location: LonLat;
  camera?: Camera;
  pulse?: number;
}

export interface StationLabelAnchorOptions extends StationBadge, LabelWorldOptions {
  camera?: Camera;
}

function stationAnchor(options: StationBadge, at: Vec2, scale: number): LabelAnchor {
  const radius = (options.radius ?? 13) * scale;
  const top = options.code
    ? Math.max(radius, radius * 0.7 + codeChipHeight(options.codeStyle, scale))
    : radius;
  return { at, top };
}

export function stationLabelAnchor(
  frame: Frame,
  at: Vec2,
  options: StationLabelAnchorOptions = {},
): LabelAnchor {
  const camera = options.camera ?? frame.camera;
  return stationAnchor(options, at, mapDrawScale(frame, options, camera));
}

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
  const world = isWorldLabel(options);
  const anchor = stationAnchor(options, at, scale);
  const result = drawLabel(frame, anchor, options.label, {
    labelOffset: options.labelOffset,
    labelSpace: options.labelSpace,
    labelStyle: options.labelStyle,
    labelOptions: options.labelOptions,
    mode: options.mode,
    height: options.height,
    referenceZoom: options.referenceZoom,
    scale: world ? undefined : scale,
    labelKind: 'station',
  });
  if (result !== undefined) {
    const footprint = mapLabelFootprint(frame.size, result.rect, result.anchor);
    if (footprint !== undefined) {
      frame.recordFootprint(footprint);
    }
  }
}

function resolveStationOptions(frame: Frame, options: StationOptions): StationOptions {
  const design = frame.design;
  const base = design?.components.station ?? printStationStyle;
  const codeBase = design?.components.code ?? printStationStyle.codeStyle;
  return {
    ...base,
    ...options,
    codeStyle: { ...codeBase, ...base.codeStyle, ...options.codeStyle },
  };
}

export function drawStation(frame: Frame, options: StationOptions): Vec2 {
  const resolved = resolveStationOptions(frame, options);
  const camera = resolved.camera ?? frame.camera;
  const at = locationToScreen(resolved.location, frame, camera);
  const color = resolved.color ?? frame.theme.accent;
  const scale = mapDrawScale(frame, resolved, camera);
  const radius = (resolved.radius ?? 13) * scale;
  const draw: StationDraw = { at, radius, color, options: resolved, scale };
  let codeRect: LayoutFootprint | undefined;
  frame.withAlpha(resolved.alpha ?? 1, () => {
    if (resolved.pulse !== undefined) {
      drawStationPulse(frame, draw, resolved.pulse);
    }
    drawStationCore(frame, draw);
    if (resolved.code) {
      codeRect = drawCodeBadge(frame, draw);
    }
    drawStationLabel(frame, resolved, at, scale);
  });
  frame.recordFootprint({
    x: at[0] - radius,
    y: at[1] - radius,
    width: radius * 2,
    height: radius * 2,
    role: 'marker',
    anchor: at,
  });
  if (codeRect !== undefined) {
    frame.recordFootprint(codeRect);
  }
  return at;
}

export interface TrainOptions {
  points: LonLat[];
  camera?: Camera;
  progress: number;
  color?: string;
  alpha?: number;
  glow?: number;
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

function drawTrainGlyph(frame: Frame, at: Vec2, s: number, colors: BusGlyphColors): void {
  const [x, y] = at;
  const { body, windows } = colors;
  frame.roundedRect([x - s * 0.54, y - s * 0.68, s * 1.08, s * 1.2], s * 0.24, { fill: body });
  frame.roundedRect([x - s * 0.4, y - s * 0.52, s * 0.8, s * 0.4], s * 0.08, {
    fill: windows,
  });
  frame.circle([x - s * 0.3, y + s * 0.36], s * 0.1, { fill: windows });
  frame.circle([x + s * 0.3, y + s * 0.36], s * 0.1, { fill: windows });
  frame.line([x - s * 0.42, y + s * 0.6], [x + s * 0.42, y + s * 0.6], {
    stroke: windows,
    lineWidth: s * 0.12,
  });
}

export function drawTrain(frame: Frame, options: TrainOptions): Vec2 | undefined {
  const camera = options.camera ?? frame.camera;
  const sample = sampleScreenPath(options.points, options.progress, frame, camera);
  if (!sample) {
    return undefined;
  }
  const color = options.color ?? frame.theme.accent;
  const half = 23 * mapScale(camera);
  frame.withAlpha(options.alpha ?? 1, () => {
    frame.circle(sample.at, half, {
      fill: frame.theme.background,
      stroke: color,
      lineWidth: Math.max(3, half * 0.18),
    });
    drawTrainGlyph(frame, sample.at, half * 0.6, {
      body: color,
      windows: frame.theme.background,
    });
  });
  frame.recordFootprint({
    x: sample.at[0] - half,
    y: sample.at[1] - half,
    width: half * 2,
    height: half * 2,
    role: 'pin',
    anchor: sample.at,
  });
  return sample.at;
}

export interface BusOptions extends LabelWorldOptions {
  location: LonLat;
  camera?: Camera;
  size?: number;
  color?: string;
  alpha?: number;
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

export function drawBus(frame: Frame, options: BusOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  drawBusMarker(frame, at, options, mapDrawScale(frame, options, camera));
  return at;
}

function drawBusStopBadge(frame: Frame, at: Vec2, options: BusOptions, scale: number): void {
  const color = options.color ?? frame.theme.accent;
  const half = ((options.size ?? 28) / 2) * scale;
  const [x, y] = at;
  const pad = 3 * scale;
  const side = half + pad;
  frame.recordFootprint({
    x: x - side,
    y: y - side,
    width: side * 2,
    height: side * 2,
    role: 'marker',
    anchor: at,
  });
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

export function drawBusStop(frame: Frame, options: BusOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  drawBusStopBadge(frame, at, options, mapDrawScale(frame, options, camera));
  return at;
}

export interface ArrivalOptions {
  points: LonLat[];
  start: TimeRef;
  duration: number;
  ease?: Easing;
  camera?: Camera;
  label?: StopLabel;
  code?: string;
  arrivalPulse?: number;
  stopBefore?: number;
  from?: number;
  alpha?: number;
  track?: Omit<TrackOptions, 'points' | 'camera' | 'progress'> | false;
  pin?: Omit<PinOptions, 'location' | 'camera' | 'pulse'>;
  train?: Omit<TrainOptions, 'points' | 'camera' | 'progress'>;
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

export interface TransitLineStation extends StationSpec {
  at: LonLat;
  pulse?: number | false;
}

export interface TransitLineOptions {
  points: LonLat[];
  color?: string;
  width?: number;
  casing?: boolean | TrackCasing;
  progress?: number;
  alpha?: number;
  stations?: readonly TransitLineStation[];
  stationStyle?: StationStyle;
  labelOffset?: Vec2;
  labelSpace?: LabelSpace;
  labelStyle?: TextStyle;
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
  'mode',
  'height',
  'referenceZoom',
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
  frame: Frame,
  line: TransitLineOptions,
  station: TransitLineStation,
): StationBadge {
  const base = line.stationStyle ?? {};
  const stationBadge = stationBadgeFields(station);
  const design = frame.design;
  const stationBase = design?.components.station ?? printStationStyle;
  const codeBase = design?.components.code ?? printStationStyle.codeStyle;
  return {
    ...stationBase,
    ...base,
    ...stationBadge,
    codeStyle: mergeCodeStyle(codeBase, base.codeStyle, stationBadge.codeStyle),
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
  const badge = resolveLineStationBadge(ctx.frame, ctx.line, station);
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
