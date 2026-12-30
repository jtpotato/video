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

/**
 * Screen-space position of a lon/lat location under `camera`.
 *
 * @param location Location `[lon, lat]` in degrees.
 * @param frame Current frame.
 * @param camera Camera to project with (default `frame.camera`).
 */
export function locationToScreen(
  location: LonLat,
  frame: Frame,
  camera: Camera = frame.camera,
): Vec2 {
  return frame.worldToScreen(lonLatToWorld(location), camera);
}

/** Options for `drawMarker()` / `f.marker()`. */
export interface MarkerOptions {
  /** Marker location in lon/lat degrees. */
  location: LonLat;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Optional label: string draws inline stroked text; `PlaceLabel` draws a frosted plate. */
  label?: StopLabel;
  /** Marker color (canonical; wins over `fill`). */
  color?: string;
  /** Alias for `color`; canonical `color` wins. */
  fill?: string;
  /** Marker radius in screen pixels (default 10). */
  radius?: number;
  /** Shorter alias for `radius`. */
  size?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** 0..1 expanding ring progress, e.g. `pulse(time, 2)`. */
  pulse?: number;
  /** Soft shadow glow around the marker (default true). */
  glow?: boolean;
  /** Explicit label offset from the marker center, screen pixels by default (auto above the marker when omitted). */
  labelOffset?: Vec2;
  /** Coordinate space of `labelOffset` (default `'screen'`; `'map'` multiplies by map scale). */
  labelSpace?: LabelSpace;
  /** Inline text style overrides for string labels. */
  labelStyle?: TextStyle;
  /** Plate options for `PlaceLabel` labels. */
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

/**
 * Draw a crisp marker (with optional pulse ring and label); radius, label, and
 * offsets scale with the camera zoom. The label uses the unified `drawLabel()`
 * placement: omitted `labelOffset` places it above the marker, and explicit
 * offsets are screen pixels by default.
 *
 * @param frame Current frame.
 * @param options Marker location, style, pulse, and label options.
 */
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

/** Options for `drawPeakMarker()` and `Frame.peakMarker()`. */
export interface PeakMarkerOptions {
  /** Marker radius in screen pixels (default 12). */
  radius?: number;
  /** Alias for `radius`; canonical `radius` wins. */
  size?: number;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
  /** Circle fill color (default `#ffffff`). */
  fill?: string;
  /** Circle stroke and triangle fill color (default `theme.foreground`). */
  color?: string;
  /** Circle stroke width in screen pixels (default 3.5). */
  lineWidth?: number;
  /** Alias for `lineWidth`; canonical `lineWidth` wins. */
  width?: number;
}

/** Draw a summit marker: a white circle with an ink triangle at a screen-space point. */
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

/** Options for the neutral drop shadow on a pin. */
export interface PinShadow {
  /** Shadow color (default `rgba(20, 28, 38, 0.22)`). */
  color?: string;
  /** Shadow blur radius in screen pixels (default pin height * 0.16). */
  blur?: number;
  /** Vertical shadow offset in screen pixels (default pin height * 0.05). */
  offsetY?: number;
}

/** Options for `drawPin()` / `f.pin()`. */
export interface PinOptions {
  /** Pin tip location in lon/lat degrees. */
  location: LonLat;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Pin height in screen pixels (default 64). */
  size?: number;
  /** Pin height in ground metres; overrides `size` and scales with camera zoom. */
  metres?: number;
  /** Pin body color (default `theme.accent`). */
  color?: string;
  /** Outline and avatar ring color (default `theme.foreground`). */
  ring?: string;
  /** Outline width in screen pixels (default pin height * 0.045, min 2). */
  ringWidth?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** 0..1 expanding ring progress at the pin tip. */
  pulse?: number;
  /** Soft shadow glow around the pin (default true; ignored when `shadow` is set). */
  glow?: boolean;
  /** Soft neutral drop shadow instead of a colored glow (default off). */
  shadow?: boolean | PinShadow;
  /** Avatar image center-cropped into the pin head; replaces the hole when it loads. */
  image?: CanvasImageSource;
  /** Optional label: string draws inline stroked text; `PlaceLabel` draws a frosted plate. */
  label?: StopLabel;
  /** Explicit label offset from the pin tip, screen pixels by default (auto above the pin head when omitted). */
  labelOffset?: Vec2;
  /** Coordinate space of `labelOffset` (default `'screen'`; `'map'` multiplies by map scale). */
  labelSpace?: LabelSpace;
  /** Screen-pixel offset applied to the pin anchor (used to stand a pin beside a stop symbol). */
  screenOffset?: Vec2;
  /** Inline text style overrides for string labels. */
  labelStyle?: TextStyle;
  /** Plate options for `PlaceLabel` labels. */
  labelOptions?: PlateLabelOptions;
}

/** Reusable pin style without the per-call location, label, camera, and pulse. */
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

/**
 * Draw a location pin anchored at its tip at a lon/lat location.
 *
 * @param frame Current frame.
 * @param options Pin location, size, color, shadow, avatar, pulse, and label options.
 */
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

/** Corner where a HUD chip is anchored. */
type ChipPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** Options for `drawChip()` / `Frame.chip()`. */
export interface ChipOptions {
  /** Screen corner to anchor the chip in (default `'top-left'`). */
  position?: ChipPosition;
  /** Gap from the canvas edges in pixels (default 40). */
  margin?: number;
  /** Leading dot color (default `theme.accent`). */
  color?: string;
  /** Text size in pixels (default 26). */
  fontSize?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Draw the leading accent dot (default true). */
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

/**
 * Draw a frosted HUD chip (accent dot + caption) pinned to a screen corner.
 *
 * @param frame Current frame.
 * @param text Chip caption.
 * @param options Corner, margin, dot color, size, and opacity options.
 */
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

/** Options for `drawRoute()` / `f.route()`. */
export interface RouteOptions {
  /** Ordered lon/lat waypoints. */
  points: LonLat[];
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Fraction of the route to reveal, 0..1 (default 1). */
  progress?: number;
  /** Route color (default `theme.accent`). */
  color?: string;
  /** Stroke width in screen pixels (default 6). */
  width?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Dash pattern in screen pixels. */
  lineDash?: number[];
  /** Draw a glowing dot at the leading edge. */
  head?: boolean;
}

/**
 * Interpolate a lon/lat position along a route by projected distance fraction (0..1).
 *
 * @param points Ordered lon/lat waypoints.
 * @param progress Distance fraction along the route, 0..1.
 */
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

function drawRouteStroke(stroke: RouteStroke): void {
  const { frame, visible, path, color, width, lineDash, head, scale } = stroke;
  strokePolyline(
    frame.ctx,
    visible,
    {
      stroke: color,
      lineWidth: width + 8 * scale,
      alpha: 0.18,
      shadowColor: color,
      shadowBlur: 20 * scale,
    },
    path,
  );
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

/**
 * Draw an animated route between lon/lat waypoints; width and dash scale with zoom.
 *
 * @param frame Current frame.
 * @param options Route waypoints, progress, style, and camera options.
 */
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

/** Options for `drawCallout()` / `f.callout()`. */
export interface CalloutOptions {
  /** Anchor point in screen pixels. */
  at: Vec2;
  /** Callout text. */
  text: string;
  /** Screen-pixel offset of the callout box from the anchor (default [0, -110]). */
  offset?: Vec2;
  /** Leader and border color (default `theme.accent`). */
  color?: string;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Text size in pixels (default `theme.fontSize.label`). */
  fontSize?: number;
  /** Shorter alias for `fontSize`. */
  size?: number;
}

/**
 * Draw a screen-space label box connected to an anchor with a leader line.
 *
 * @param frame Current frame.
 * @param options Anchor, text, offset, color, and size options.
 */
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
