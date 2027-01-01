/** @layout Routes, markers, and callouts in lon/lat or screen space */

import { type Camera, mapScale, type Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { isAttributed } from '../draw/attribution.ts';
import { drawLabel, type PlateLabelOptions } from '../draw/label.ts';
import {
  isWorldLabel,
  type LabelSpace,
  type LabelWorldOptions,
  type StopLabel,
  worldLabelHeight,
  worldLabelLift,
} from '../draw/place-label.ts';
import { strokePolyline } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import { curveRoute, type RouteCurve } from './geodesic.ts';
import {
  cachedPolylinePath,
  cachedWorldGeometry,
  trimmedScreenPolyline,
} from './geometry-cache.ts';
import { sampleAtLength } from './path.ts';
import {
  type LonLat,
  lonLatToWorld,
  pixelsPerMetre,
  worldToLonLat,
  worldUnitsPerMetre,
} from './projection.ts';

export function locationToScreen(
  location: LonLat,
  frame: Frame,
  camera: Camera = frame.camera,
): Vec2 {
  return frame.worldToScreen(lonLatToWorld(location), camera);
}

export interface MarkerOptions extends LabelWorldOptions {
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
  const world = isWorldLabel(options);
  const radius = (options.radius ?? options.size ?? 10) * scale;
  drawLabel(frame, { at, top: radius }, options.label, {
    labelOffset: options.labelOffset,
    labelSpace: options.labelSpace,
    labelStyle: options.labelStyle,
    labelOptions: options.labelOptions,
    scale: world ? undefined : scale,
    mode: options.mode,
    height: options.height,
    referenceZoom: options.referenceZoom,
    labelKind: 'marker',
  });
}

export function drawMarker(frame: Frame, options: MarkerOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const at = locationToScreen(options.location, frame, camera);
  const color = options.color ?? options.fill ?? frame.theme.accent;
  const world = isWorldLabel(options);
  const scale = world ? frame.mapLabelScale(0, options.referenceZoom, camera) : mapScale(camera);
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
  frame.recordFootprint({
    x: at[0] - radius,
    y: at[1] - radius,
    width: radius * 2,
    height: radius * 2,
    role: 'marker',
    anchor: at,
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

export interface PinOptions extends LabelWorldOptions {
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

function pinWorldHeight(frame: Frame, options: PinOptions): number {
  if (options.height !== undefined) {
    return options.height;
  }
  if (options.metres !== undefined) {
    return options.metres * worldUnitsPerMetre(options.location[1]);
  }
  const pixels = options.size ?? 64;
  const reference = options.referenceZoom;
  if (reference === undefined) {
    return pixels;
  }
  return options.mode === 'world'
    ? frame.mapHeightForScreen(pixels, reference)
    : pixels / reference;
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
  const world = isWorldLabel(options);
  const lifted = world && options.mode === 'world';
  const worldHeight = lifted ? pinWorldHeight(frame, options) : undefined;
  drawLabel(frame, { at, top: lifted ? 0 : height }, options.label, {
    labelOffset: options.labelOffset,
    labelSpace: options.labelSpace,
    labelStyle: options.labelStyle,
    labelOptions: options.labelOptions,
    mode: options.mode,
    height: worldHeight,
    referenceZoom: options.referenceZoom,
    scale: world ? undefined : 1,
    labelKind: 'marker',
  });
}

function recordPinFootprint(frame: Frame, at: Vec2, height: number): void {
  if (!(height > 0)) {
    return;
  }
  frame.recordFootprint({
    x: at[0] - height / 2,
    y: at[1] - height,
    width: height,
    height,
    role: 'pin',
    anchor: at,
  });
}

export function drawPin(frame: Frame, options: PinOptions): Vec2 {
  const camera = options.camera ?? frame.camera;
  const origin = locationToScreen(options.location, frame, camera);
  const world = isWorldLabel(options);
  const offsetScale = world ? frame.mapLabelScale(0, options.referenceZoom, camera) : 1;
  const [ox, oy] = options.screenOffset ?? [0, 0];
  const at: Vec2 = [origin[0] + ox * offsetScale, origin[1] + oy * offsetScale];
  const worldHeight = world ? pinWorldHeight(frame, options) : 0;
  const height = world
    ? worldHeight * frame.mapScaleAt(options.mode === 'world' ? worldHeight : 0, camera)
    : pinHeight(options, camera);
  frame.withAlpha(options.alpha ?? 1, () => {
    drawPinPulse(frame, at, height, options);
    drawPinBody(frame, at, height, options);
    drawPinLabel(frame, at, height, options);
  });
  recordPinFootprint(frame, at, height);
  return at;
}

type ChipPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface ChipOptions extends LabelWorldOptions {
  position?: ChipPosition;
  margin?: number;
  color?: string;
  fontSize?: number;
  alpha?: number;
  dot?: boolean;
  anchor?: Vec2;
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

function chipBox(frame: Frame, options: ChipOptions, layout: ChipLayout): { x: number; y: number } {
  if (!isWorldLabel(options) || options.anchor === undefined) {
    return { x: layout.x, y: layout.y };
  }
  const billboard = frame.mapBillboard(options.anchor, worldLabelHeight(options));
  return { x: billboard.x - layout.width / 2, y: billboard.y - layout.height };
}

export function drawChip(frame: Frame, text: string, options: ChipOptions = {}): void {
  const world = isWorldLabel(options);
  const scale = world ? frame.mapLabelScale(worldLabelHeight(options), options.referenceZoom) : 1;
  const layout = chipLayout(frame, text, options, scale);
  const box = chipBox(frame, options, layout);
  const placed: ChipLayout = { ...layout, x: box.x, y: box.y };
  const alpha = options.alpha ?? 1;
  frame.withAlpha(alpha, () => {
    frame.plate(
      [placed.x, placed.y, placed.width, placed.height],
      {
        radius: placed.height / 2,
        tintAlpha: 0.8,
        shadowBlur: 12 * scale,
        shadowOffsetY: 3 * scale,
      },
      () => drawChipContent(frame, text, placed, options),
    );
  });
  noteCallout(frame, text, placed, alpha);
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

function chipLayout(frame: Frame, text: string, options: ChipOptions, scale: number): ChipLayout {
  const fontSize = (options.fontSize ?? 26) * scale;
  const margin = (options.margin ?? 40) * scale;
  const position = options.position ?? 'top-left';
  const dot = options.dot !== false;
  const dotRadius = 7 * scale;
  const gap = 14 * scale;
  const padX = 22 * scale;
  const height = fontSize + 24 * scale;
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
  curve?: RouteCurve;
}

export function pointAlongRoute(points: LonLat[], progress: number, curve?: RouteCurve): LonLat {
  const route = curveRoute(points, curve);
  if (route.length === 0) {
    return [0, 0];
  }
  if (route.length === 1 || progress <= 0) {
    return route[0]!;
  }
  if (progress >= 1) {
    return route[route.length - 1]!;
  }
  const geometry = cachedWorldGeometry(route);
  const sample = sampleAtLength(geometry.world, geometry.lengths, progress * geometry.total);
  return sample ? worldToLonLat(sample.at) : route[route.length - 1]!;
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
  const route = curveRoute(options.points, options.curve);
  const visible = trimmedScreenPolyline(route, frame, camera, progress);
  if (visible.length < 2) {
    return;
  }
  const scale = mapScale(camera);
  const path = cachedPolylinePath({ points: route, frame, camera, progress, visible });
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

export interface CalloutOptions extends LabelWorldOptions {
  at: Vec2;
  text: string;
  offset?: Vec2;
  color?: string;
  alpha?: number;
  fontSize?: number;
  size?: number;
}

interface CalloutLayout {
  scale: number;
  ax: number;
  ay: number;
  oy: number;
  fontSize: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  x: number;
  y: number;
}

function calloutLayout(frame: Frame, options: CalloutOptions): CalloutLayout {
  const world = isWorldLabel(options);
  const scale = world ? frame.mapLabelScale(worldLabelHeight(options), options.referenceZoom) : 1;
  const [ax, ay] = options.at;
  const baseY = ay - (world ? worldLabelLift(frame, options) : 0);
  const [rawOx, rawOy] = options.offset ?? [0, -110];
  const oy = rawOy * scale;
  const size = options.fontSize ?? options.size ?? frame.theme.fontSize.label;
  const fontSize = size * scale;
  const width = frame.measureText(options.text, { fontSize }) + 36 * scale;
  const height = fontSize + 24 * scale;
  const cx = ax + rawOx * scale;
  const cy = baseY + oy;
  return {
    scale,
    ax,
    ay,
    oy,
    fontSize,
    width,
    height,
    cx,
    cy,
    x: cx - width / 2,
    y: cy - height / 2,
  };
}

export function drawCallout(frame: Frame, options: CalloutOptions): void {
  const layout = calloutLayout(frame, options);
  const { scale, ax, ay, oy, cx, cy, x, y, width, height, fontSize } = layout;
  const color = options.color ?? frame.theme.accent;
  const alpha = options.alpha ?? 1;
  frame.withAlpha(alpha, () => {
    frame.line([ax, ay], [cx, oy < 0 ? y + height : y], {
      stroke: color,
      lineWidth: 2 * scale,
      alpha: 0.8,
    });
    frame.circle([ax, ay], 4 * scale, { fill: color });
    frame.roundedRect({ x, y, width, height }, 10 * scale, {
      fill: frame.theme.background,
      stroke: color,
      lineWidth: 2 * scale,
      alpha: 0.94,
    });
    frame.text(options.text, cx, cy, {
      fontSize,
      color: frame.theme.foreground,
    });
  });
  noteCallout(frame, options.text, { x, y, width, height }, alpha);
}
