/** @layout Routes, markers, and callouts in lon/lat or screen space */

import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { isAttributed } from '../draw/attribution.ts';
import { drawLabel, type PlateLabelOptions } from '../draw/label.ts';
import type { LabelSpace, StopLabel } from '../draw/place-label.ts';
import { strokePolyline } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import {
  cachedPolylinePath,
  cachedWorldGeometry,
  trimmedScreenPolyline,
} from './geometry-cache.ts';
import { sampleAtLength } from './path.ts';
import { type LonLat, lonLatToWorld, pixelsPerMetre, worldToLonLat } from './projection.ts';

export function locationToScreen(
  location: LonLat,
  frame: Frame,
  camera: Camera = frame.camera,
): Vec2 {
  return frame.worldToScreen(lonLatToWorld(location), camera);
}

export interface MarkerOptions {
  location: LonLat;
  camera?: Camera;
  label?: StopLabel;
  color?: string;
  fill?: string;
  radius?: number;
  size?: number;
  alpha?: number;
  pulse?: number;
  glow?: boolean;
  labelOffset?: Vec2;
  labelSpace?: LabelSpace;
  labelStyle?: TextStyle;
  labelOptions?: PlateLabelOptions;
}

function drawMarkerLabel(frame: Frame, at: Vec2, options: MarkerOptions, scale: number): void {
  const radius = (options.radius ?? options.size ?? 10) * scale;
  drawLabel(frame, { at, top: radius }, options.label, {
    labelOffset: options.labelOffset,
    labelSpace: options.labelSpace,
    labelStyle: options.labelStyle,
    labelOptions: options.labelOptions,
    scale,
    labelKind: 'marker',
  });
}

export function drawMarker(frame: Frame, options: MarkerOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  const color = options.color ?? options.fill ?? frame.theme.accent;
  const scale = mapScale(camera);
  const radius = (options.radius ?? options.size ?? 10) * scale;
  const alpha = options.alpha ?? 1;

  frame.withAlpha(alpha, () => {
    if (options.pulse !== undefined) {
      const p = Math.max(0, Math.min(1, options.pulse));
      frame.circle(at, radius + p * 48 * scale, {
        stroke: color,
        lineWidth: (3 * (1 - p) + 1) * scale,
        alpha: (1 - p) * 0.7,
      });
    }
    frame.circle(at, radius * 1.9, { fill: color, alpha: 0.22 });
    frame.circle(at, radius, {
      fill: color,
      stroke: frame.theme.foreground,
      lineWidth: 3 * scale,
      ...(options.glow !== false ? { shadowColor: color, shadowBlur: 18 * scale } : {}),
    });
    drawMarkerLabel(frame, at, options, scale);
  });
  return at;
}

export interface PeakMarkerOptions {
  radius?: number;
  size?: number;
  alpha?: number;
  fill?: string;
  color?: string;
  lineWidth?: number;
  width?: number;
}

export function drawPeakMarker(frame: Frame, at: Vec2, options: PeakMarkerOptions = {}): void {
  const radius = options.radius ?? options.size ?? 12;
  const color = options.color ?? frame.theme.foreground;
  frame.withAlpha(options.alpha ?? 1, () => {
    frame.circle(at, radius, {
      fill: options.fill ?? '#ffffff',
      stroke: color,
      lineWidth: options.lineWidth ?? options.width ?? 3.5,
    });
    frame.polygon(
      [
        [
          [at[0], at[1] - radius / 2],
          [at[0] + radius / 2, at[1] + radius / 3],
          [at[0] - radius / 2, at[1] + radius / 3],
        ],
      ],
      { fill: color },
    );
  });
}

export interface PinShadow {
  color?: string;
  blur?: number;
  offsetY?: number;
}

export interface PinOptions {
  location: LonLat;
  camera?: Camera;
  size?: number;
  metres?: number;
  color?: string;
  ring?: string;
  ringWidth?: number;
  alpha?: number;
  pulse?: number;
  glow?: boolean;
  shadow?: boolean | PinShadow;
  image?: CanvasImageSource;
  label?: StopLabel;
  labelOffset?: Vec2;
  labelSpace?: LabelSpace;
  screenOffset?: Vec2;
  labelStyle?: TextStyle;
  labelOptions?: PlateLabelOptions;
}

export type PinStyle = Omit<PinOptions, 'location' | 'camera' | 'label' | 'pulse'>;

function pinHeight(options: PinOptions, camera: Camera): number {
  if (options.metres !== undefined) {
    return options.metres * pixelsPerMetre(camera, options.location[1]);
  }
  return options.size ?? 64;
}

function tracePin(ctx: CanvasRenderingContext2D, [x, y]: Vec2, height: number): void {
  const radius = height * 0.34;
  const centerY = y - height + radius;
  const spread = radius * 0.6;
  const drop = (height - radius) * 0.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(x - radius * 0.25, y - drop, x - radius, centerY + spread, x - radius, centerY);
  ctx.arc(x, centerY, radius, Math.PI, 0, false);
  ctx.bezierCurveTo(x + radius, centerY + spread, x + radius * 0.25, y - drop, x, y);
  ctx.closePath();
}

interface ImageLike {
  naturalWidth?: number;
  naturalHeight?: number;
  videoWidth?: number;
  videoHeight?: number;
  width?: number | { baseVal?: { value?: number } };
  height?: number | { baseVal?: { value?: number } };
}

function imageLength(value: ImageLike['width']): number {
  if (typeof value === 'number') {
    return value;
  }
  return value?.baseVal?.value ?? 0;
}

function imageDimensions(image: CanvasImageSource): { width: number; height: number } {
  const source = image as unknown as ImageLike;
  return {
    width: source.naturalWidth || source.videoWidth || imageLength(source.width),
    height: source.naturalHeight || source.videoHeight || imageLength(source.height),
  };
}

function drawPinAvatar(frame: Frame, at: Vec2, height: number, options: PinOptions): boolean {
  const image = options.image;
  if (!image) {
    return false;
  }
  const { width, height: imageHeight } = imageDimensions(image);
  const side = Math.min(width, imageHeight);
  if (!(side > 0)) {
    return false;
  }
  const radius = height * 0.34;
  const centerY = at[1] - height + radius;
  const avatarRadius = radius * 0.78;
  const { ctx } = frame;
  ctx.save();
  ctx.beginPath();
  ctx.arc(at[0], centerY, avatarRadius, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(
    image,
    (width - side) / 2,
    (imageHeight - side) / 2,
    side,
    side,
    at[0] - avatarRadius,
    centerY - avatarRadius,
    avatarRadius * 2,
    avatarRadius * 2,
  );
  ctx.restore();
  frame.circle([at[0], centerY], avatarRadius, {
    stroke: options.ring ?? options.color ?? frame.theme.accent,
    lineWidth: options.ringWidth ?? Math.max(2, height * 0.045),
  });
  return true;
}

function applyPinShadow(frame: Frame, height: number, options: PinOptions): void {
  const { ctx } = frame;
  if (options.shadow) {
    const shadow = typeof options.shadow === 'object' ? options.shadow : {};
    ctx.shadowColor = shadow.color ?? 'rgba(20, 28, 38, 0.22)';
    ctx.shadowBlur = shadow.blur ?? height * 0.16;
    ctx.shadowOffsetY = shadow.offsetY ?? height * 0.05;
    return;
  }
  if (options.glow !== false) {
    ctx.shadowColor = options.color ?? frame.theme.accent;
    ctx.shadowBlur = height * 0.22;
    return;
  }
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

function drawPinBody(frame: Frame, at: Vec2, height: number, options: PinOptions): void {
  const { ctx } = frame;
  const color = options.color ?? frame.theme.accent;
  const radius = height * 0.34;
  const centerY = at[1] - height + radius;
  const ringColor = options.ring ?? frame.theme.foreground;
  const ringWidth = options.ringWidth ?? Math.max(2, height * 0.045);
  ctx.save();
  tracePin(ctx, at, height);
  ctx.fillStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([]);
  applyPinShadow(frame, height, options);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = ringWidth;
  ctx.stroke();
  ctx.restore();
  if (!drawPinAvatar(frame, at, height, options)) {
    frame.circle([at[0], centerY], radius * 0.42, { fill: frame.theme.background });
  }
}

function drawPinPulse(frame: Frame, at: Vec2, height: number, options: PinOptions): void {
  if (options.pulse === undefined) {
    return;
  }
  const p = Math.max(0, Math.min(1, options.pulse));
  const radius = height * 0.34;
  frame.circle(at, radius * (0.5 + p * 2.2), {
    stroke: options.color ?? frame.theme.accent,
    lineWidth: Math.max(1, height * 0.03) * (1 - p) + 1,
    alpha: (1 - p) * 0.7,
  });
}

function drawPinLabel(frame: Frame, at: Vec2, height: number, options: PinOptions): void {
  drawLabel(frame, { at, top: height }, options.label, {
    labelOffset: options.labelOffset,
    labelSpace: options.labelSpace,
    labelStyle: options.labelStyle,
    labelOptions: options.labelOptions,
    scale: 1,
    labelKind: 'marker',
  });
}

export function drawPin(frame: Frame, options: PinOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const origin = locationToScreen(options.location, frame, camera);
  const [ox, oy] = options.screenOffset ?? [0, 0];
  const at: Vec2 = [origin[0] + ox, origin[1] + oy];
  const height = pinHeight(options, camera);
  frame.withAlpha(options.alpha ?? 1, () => {
    drawPinPulse(frame, at, height, options);
    drawPinBody(frame, at, height, options);
    drawPinLabel(frame, at, height, options);
  });
  return at;
}

type ChipPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface ChipOptions {
  position?: ChipPosition;
  margin?: number;
  color?: string;
  fontSize?: number;
  alpha?: number;
  dot?: boolean;
}

interface CalloutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function noteCallout(frame: Frame, text: string, rect: CalloutRect, alpha: number): void {
  if (alpha > 0) {
    frame.noteLabel({ text, kind: 'callout', rect });
  }
}

export function drawChip(frame: Frame, text: string, options: ChipOptions = {}): void {
  const layout = chipLayout(frame, text, options);
  const alpha = options.alpha ?? 1;
  frame.withAlpha(alpha, () => {
    frame.plate(
      [layout.x, layout.y, layout.width, layout.height],
      { radius: layout.height / 2, tintAlpha: 0.8, shadowBlur: 12, shadowOffsetY: 3 },
      () => drawChipContent(frame, text, layout, options),
    );
  });
  noteCallout(frame, text, layout, alpha);
}

interface ChipLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  padX: number;
  dotRadius: number;
  gap: number;
  dot: boolean;
  fontSize: number;
}

function chipLayout(frame: Frame, text: string, options: ChipOptions): ChipLayout {
  const fontSize = options.fontSize ?? 26;
  const margin = options.margin ?? 40;
  const position = options.position ?? 'top-left';
  const dot = options.dot !== false;
  const dotRadius = 7;
  const gap = 14;
  const padX = 22;
  const height = fontSize + 24;
  const textWidth = frame.measureText(text, { fontSize, weight: 600 });
  const width = padX * 2 + (dot ? dotRadius * 2 + gap : 0) + textWidth;
  return {
    x: position.endsWith('left') ? margin : frame.width - margin - width,
    y: position.startsWith('top') ? margin : frame.height - margin - height,
    width,
    height,
    padX,
    dotRadius,
    gap,
    dot,
    fontSize,
  };
}

function drawChipContent(
  frame: Frame,
  text: string,
  layout: ChipLayout,
  options: ChipOptions,
): void {
  const left = layout.x + layout.padX;
  if (layout.dot) {
    frame.circle([left + layout.dotRadius, layout.y + layout.height / 2], layout.dotRadius, {
      fill: options.color ?? frame.theme.accent,
    });
  }
  frame.text(
    text,
    left + (layout.dot ? layout.dotRadius * 2 + layout.gap : 0),
    layout.y + layout.height / 2,
    {
      fontSize: layout.fontSize,
      weight: 600,
      color: frame.theme.foreground,
      align: 'left',
      baseline: 'middle',
    },
  );
}

export interface RouteOptions {
  points: LonLat[];
  camera?: Camera;
  progress?: number;
  color?: string;
  width?: number;
  alpha?: number;
  lineDash?: number[];
  head?: boolean;
}

export function pointAlongRoute(points: LonLat[], progress: number): LonLat {
  if (points.length === 0) {
    return [0, 0];
  }
  if (points.length === 1 || progress <= 0) {
    return points[0]!;
  }
  if (progress >= 1) {
    return points[points.length - 1]!;
  }
  const geometry = cachedWorldGeometry(points);
  const sample = sampleAtLength(geometry.world, geometry.lengths, progress * geometry.total);
  return sample ? worldToLonLat(sample.at) : points[points.length - 1]!;
}

interface RouteStroke {
  frame: Frame;
  visible: Vec2[];
  path?: Path2D;
  color: string;
  width: number;
  lineDash?: number[];
  head: boolean;
  scale: number;
}

const ROUTE_GLOW_STEPS: readonly (readonly [number, number])[] = [
  [30, 0.01],
  [20, 0.022],
  [10, 0.045],
  [0, 0.18],
];

function drawRouteGlow(stroke: RouteStroke): void {
  const { frame, visible, path, color, width, scale } = stroke;
  for (const [spread, alpha] of ROUTE_GLOW_STEPS) {
    strokePolyline(
      frame.ctx,
      visible,
      {
        stroke: color,
        lineWidth: width + (8 + spread * 2) * scale,
        alpha,
      },
      path,
    );
  }
}

function drawRouteStroke(stroke: RouteStroke): void {
  const { frame, visible, path, color, width, lineDash, head, scale } = stroke;
  drawRouteGlow(stroke);
  strokePolyline(
    frame.ctx,
    visible,
    {
      stroke: color,
      lineWidth: width,
      lineDash: lineDash?.map((dash) => dash * scale),
    },
    path,
  );
  if (!head) {
    return;
  }
  frame.circle(visible[visible.length - 1]!, width * 1.5, {
    fill: frame.theme.foreground,
    stroke: color,
    lineWidth: 4 * scale,
    shadowColor: color,
    shadowBlur: 24 * scale,
  });
}

export function drawRoute(frame: Frame, options: RouteOptions): void {
  if (isAttributed(options.points)) {
    frame.credit(options.points);
  }
  const camera = options.camera ?? frame.camera;
  const progress = options.progress ?? 1;
  const visible = trimmedScreenPolyline(options.points, frame, camera, progress);
  if (visible.length < 2) {
    return;
  }
  const scale = mapScale(camera);
  const path = cachedPolylinePath({ points: options.points, frame, camera, progress, visible });
  frame.withAlpha(options.alpha ?? 1, () => {
    drawRouteStroke({
      frame,
      visible,
      path,
      color: options.color ?? frame.theme.accent,
      width: (options.width ?? 6) * scale,
      lineDash: options.lineDash,
      head: options.head === true,
      scale,
    });
  });
}

export interface CalloutOptions {
  at: Vec2;
  text: string;
  offset?: Vec2;
  color?: string;
  alpha?: number;
  fontSize?: number;
  size?: number;
}

export function drawCallout(frame: Frame, options: CalloutOptions): void {
  const [ax, ay] = options.at;
  const [ox, oy] = options.offset ?? [0, -110];
  const fontSize = options.fontSize ?? options.size ?? frame.theme.fontSize.label;
  const color = options.color ?? frame.theme.accent;
  const paddingX = 18;
  const paddingY = 12;
  const width = frame.measureText(options.text, { fontSize }) + paddingX * 2;
  const height = fontSize + paddingY * 2;
  const cx = ax + ox;
  const cy = ay + oy;
  const x = cx - width / 2;
  const y = cy - height / 2;
  const alpha = options.alpha ?? 1;

  frame.withAlpha(alpha, () => {
    frame.line([ax, ay], [cx, oy < 0 ? y + height : y], {
      stroke: color,
      lineWidth: 2,
      alpha: 0.8,
    });
    frame.circle([ax, ay], 4, { fill: color });
    frame.roundedRect({ x, y, width, height }, 10, {
      fill: frame.theme.background,
      stroke: color,
      lineWidth: 2,
      alpha: 0.94,
    });
    frame.text(options.text, cx, cy, {
      fontSize,
      color: frame.theme.foreground,
    });
  });
  noteCallout(frame, options.text, { x, y, width, height }, alpha);
}
