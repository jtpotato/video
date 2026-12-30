/** @layout Frame: compact Canvas2D drawing surface bound to time */

import {
  type AttributedSource,
  type Attribution,
  type AttributionItem,
  type AttributionOptions,
  collectAttribution,
  drawAttribution,
  isAttributed,
} from '../draw/attribution.ts';
import { type BokehOptions, drawBokeh } from '../draw/bokeh.ts';
import { type DotCloudOptions, drawDotCloud } from '../draw/dots.ts';
import {
  drawGroundLabels,
  type GroundLabel,
  type GroundLabelsOptions,
} from '../draw/ground-labels.ts';
import { drawPlaceLabel, type PlaceLabelOptions, type StopLabel } from '../draw/place-label.ts';
import { drawPlate, type PlateOptions } from '../draw/plate.ts';
import {
  applyShapeStyle,
  drawArrow,
  type RectLike,
  roundedRectPath,
  type Shape,
  type ShapeStyle,
  toRect,
  toShapeStyle,
  tracePolygon,
  tracePolyline,
} from '../draw/shapes.ts';
import { drawText, measureText, resolveTextStyle, type Text } from '../draw/text.ts';
import { createTheme, defaultTheme, type Theme, type ThemeOverrides } from '../draw/theme.ts';
import {
  drawGeoJSON,
  drawGraticule,
  type GeoJSON,
  type GeoJSONFeatureCollection,
  type GeoJSONStyle,
  type GraticuleOptions,
} from '../map/geojson.ts';
import {
  drawGeology,
  drawGeologyLegend,
  type GeologyCategory,
  type GeologyLegendOptions,
  type GeologyOptions,
} from '../map/geology.ts';
import {
  drawJourney,
  type JourneyInput,
  type JourneyLayerOptions,
  type JourneyLeg,
  type JourneyOptions,
  type JourneyResult,
  normalizeJourneySpec,
} from '../map/journey.ts';
import { drawOsm, drawPoints, type OsmOptions, type PointsOptions } from '../map/osm.ts';
import {
  type CalloutOptions,
  type ChipOptions,
  drawCallout,
  drawChip,
  drawMarker,
  drawPeakMarker,
  drawPin,
  drawRoute,
  locationToScreen,
  type MarkerOptions,
  type PeakMarkerOptions,
  type PinOptions,
  type RouteOptions,
} from '../map/overlay.ts';
import { type GeoBounds, type LonLat, toLonLatBounds } from '../map/projection.ts';
import {
  type ArrivalOptions,
  type BusOptions,
  drawArrival,
  drawBus,
  drawBusStop,
  drawStation,
  drawTrack,
  drawTrain,
  type StationOptions,
  type TrackOptions,
  type TrainOptions,
} from '../map/transit.ts';
import {
  clamp01,
  type Easing,
  type EnterOptions,
  type EnterState,
  FADE_EASE,
  fadeWindow,
  MOTION_EASE,
  stagger,
  type StaggerOptions,
  tween,
} from './animation.ts';
import {
  applyCamera,
  type Camera,
  identityCamera,
  mapScale,
  type Size,
  type Vec2,
  worldToScreen,
} from './camera.ts';
import {
  type Camera3D,
  camera3DKeyframes,
  type Camera3DTimedKey,
  identityCamera3D,
  locationScale3D,
  locationToWorld3D,
  project3D,
  type Projection3D,
  projectScale3D,
  resolveCamera3DTimedKeys,
} from './camera3d.ts';
import type { LabelRecord, TimeRefUse } from './diagnostics.ts';
import { revealAlpha, type RevealOptions } from './scene.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

/** Inset in screen pixels kept clear of map furniture (labels, graticule text, chips). */
const DEFAULT_SAFE_INSET = 40;

/** Screen-pixel insets from each canvas edge where labels and chips should not draw. */
export interface SafeInsets {
  /** Inset in pixels from the left canvas edge. */
  left: number;
  /** Inset in pixels from the top canvas edge. */
  top: number;
  /** Inset in pixels from the right canvas edge. */
  right: number;
  /** Inset in pixels from the bottom canvas edge (the attribution strip). */
  bottom: number;
}

function resolveSafeInsets(safe: Partial<SafeInsets> | undefined): SafeInsets {
  const fallback = safe === undefined ? {} : safe;
  return {
    left: fallback.left ?? DEFAULT_SAFE_INSET,
    top: fallback.top ?? DEFAULT_SAFE_INSET,
    right: fallback.right ?? DEFAULT_SAFE_INSET,
    bottom: fallback.bottom ?? DEFAULT_SAFE_INSET,
  };
}

/** Asymmetric fade durations and easing for positional `Frame.fade()`. */
export interface FadeOptions {
  /** Fade-in duration in seconds (default 0.5). */
  fadeIn?: number;
  /** Fade-out duration in seconds (default 0.5). */
  fadeOut?: number;
  /** Easing function (default `FADE_EASE` = `easeOutCubic`). */
  ease?: Easing;
}

/** 2D transform applied around a draw callback by `Frame.withTransform()`. */
export interface Transform {
  /** Pixel translation `[dx, dy]` applied after scaling and rotation. */
  translate?: Vec2;
  /** Uniform scale factor or `[scaleX, scaleY]` pair (default 1). */
  scale?: number | Vec2;
  /** Clockwise rotation in radians (default 0). */
  rotate?: number;
  /** Pivot point for scale/rotation in pixels (default `[0, 0]`). */
  origin?: Vec2;
  /** Extra opacity multiplier 0..1 applied during the transform. */
  alpha?: number;
}

/** Clip shape accepted by `Frame.withClip()`: a (rounded) rectangle or a circle. */
export type ClipShape =
  | {
      /** Clip rectangle as `{ x, y, width, height }` or `[x, y, width, height]`. */
      rect: RectLike;
      /** Corner radius in pixels (default 0). */
      radius?: number;
    }
  | {
      /** Clip circle center and radius in pixels. */
      circle: {
        /** Center point `[x, y]` in pixels. */
        center: Vec2;
        /** Radius in pixels. */
        radius: number;
      };
    };

function applyScale(ctx: CanvasRenderingContext2D, scale: number | Vec2): void {
  if (typeof scale === 'number') {
    ctx.scale(scale, scale);
  } else {
    ctx.scale(scale[0], scale[1]);
  }
}

function applyTransformToContext(ctx: CanvasRenderingContext2D, transform: Transform): void {
  if (transform.alpha !== undefined) {
    ctx.globalAlpha *= clamp01(transform.alpha);
  }
  const origin = transform.origin ?? [0, 0];
  if (transform.rotate !== undefined || transform.scale !== undefined) {
    ctx.translate(origin[0], origin[1]);
    if (transform.rotate !== undefined) {
      ctx.rotate(transform.rotate);
    }
    if (transform.scale !== undefined) {
      applyScale(ctx, transform.scale);
    }
    ctx.translate(-origin[0], -origin[1]);
  }
  if (transform.translate !== undefined) {
    ctx.translate(transform.translate[0], transform.translate[1]);
  }
}

/** Marker-aware options for the object form of `Frame.stagger()`. */
export type FrameStaggerOptions = Omit<StaggerOptions, 'start'> & {
  /** Start time of the first item in seconds or a timeline marker name. */
  start: TimeRef;
};

/** Options for constructing a `Frame` directly (normally `renderFrame` does this). */
export interface FrameOptions {
  /** Canvas width in pixels. */
  width: number;
  /** Canvas height in pixels. */
  height: number;
  /** Current time in seconds. */
  time: number;
  /** Partial theme overrides (default `defaultTheme`). */
  theme?: ThemeOverrides;
  /** Initial camera (default `identityCamera`). */
  camera?: Camera;
  /** Initial perspective 3D camera (default `identityCamera3D`). */
  camera3d?: Camera3D;
  /** Marker source (`timeline()` result or plain map) in seconds. */
  markers?: MarkerSource;
  /** Partial safe-area inset overrides (default 40 px on every edge). */
  safe?: Partial<SafeInsets>;
  /**
   * Collect attribution credits from `credit()` and drawn data (default true).
   * `renderFrame()` passes `video.attribution !== false`; when false, `credit()` is a
   * no-op and `credits` stays empty (immediate `attribution()` still draws).
   */
  collectCredits?: boolean;
  /** Record time-ref uses and map labels for diagnostics (default false); credits are always collected. */
  record?: boolean;
}

interface CreditSink {
  entries: Attribution[];
  drawn: Attribution[];
  enabled: boolean;
}

function sameCredit(a: Attribution, b: Attribution): boolean {
  return a.text === b.text && a.url === b.url && a.licence === b.licence;
}

function pushUnique(list: Attribution[], entry: Attribution): void {
  if (!list.some((seen) => sameCredit(seen, entry))) {
    list.push(entry);
  }
}

function isRevealOptions(value: TimeRef | RevealOptions): value is RevealOptions {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fadeInDuration(options: FadeOptions | undefined, fallback: number): number {
  return options?.fadeIn ?? options?.fadeOut ?? fallback;
}

function fadeOutDuration(options: FadeOptions | undefined, fallback: number): number {
  return options?.fadeOut ?? options?.fadeIn ?? fallback;
}

function resolveFadeTiming(duration: number | FadeOptions | undefined): {
  fadeIn: number;
  fadeOut: number;
  ease: Easing;
} {
  const options = typeof duration === 'object' ? duration : undefined;
  const fallback = typeof duration === 'number' ? duration : 0.5;
  return {
    fadeIn: fadeInDuration(options, fallback),
    fadeOut: fadeOutDuration(options, fallback),
    ease: options?.ease ?? FADE_EASE,
  };
}

function shareRecording(child: Frame, parent: Frame): void {
  const target = child as unknown as { timeUses: TimeRefUse[]; labels: LabelRecord[] };
  target.timeUses = parent.timeUses;
  target.labels = parent.labels;
}

/**
 * The single drawing surface passed to a video's `render(frame)` function.
 *
 * All methods delegate to Canvas2D, so the same video code runs in the browser
 * preview and in headless Skia rendering. Nothing in `Frame` stores animation
 * state: every frame is a pure function of `frame.time`.
 *
 * @example
 * ```ts
 * export default video({
 *   duration: 6,
 *   render: (f) => {
 *     f.clear();
 *     f.circle([f.width / 2, f.height / 2], 80, f.theme.accent);
 *   },
 * });
 * ```
 */
export class Frame {
  /** Underlying Canvas2D context (browser or Skia). */
  readonly ctx: CanvasRenderingContext2D;
  /** Canvas width in pixels. */
  readonly width: number;
  /** Canvas height in pixels. */
  readonly height: number;
  /** Current time in seconds. */
  readonly time: number;
  /** Resolved theme for this frame. */
  readonly theme: Theme;
  /** Marker source (`timeline()` result or plain map) in seconds. */
  readonly markers: MarkerSource;
  /**
   * Current camera. Treat as read-only: use `withCamera()` to draw under another
   * camera. Mutating it directly is unsupported by convention; host/runtime camera
   * assignment stays internal.
   */
  camera: Camera;
  /** Current perspective 3D camera; updated inside `withCamera3d()`. */
  camera3d: Camera3D;
  /** Screen-pixel insets kept clear of labels and chips (attribution reserves the bottom strip). */
  readonly safe: SafeInsets;
  /** True when this frame records time-ref uses and map labels for diagnostics. */
  readonly record: boolean;
  /** Recorded time-ref uses (empty unless `record`). */
  readonly timeUses: TimeRefUse[];
  /** Recorded map labels (empty unless `record`). */
  readonly labels: LabelRecord[];
  private alphaDepth = 0;
  private creditSink: CreditSink;

  constructor(ctx: CanvasRenderingContext2D, options: FrameOptions) {
    this.ctx = ctx;
    this.width = options.width;
    this.height = options.height;
    this.time = options.time;
    this.theme = options.theme ? createTheme(options.theme) : defaultTheme;
    this.markers = options.markers ?? {};
    this.camera = options.camera ?? { ...identityCamera };
    this.camera3d = options.camera3d ?? { ...identityCamera3D };
    this.safe = resolveSafeInsets(options.safe);
    this.record = options.record ?? false;
    this.timeUses = [];
    this.labels = [];
    this.creditSink = {
      entries: [],
      drawn: [],
      enabled: options.collectCredits ?? true,
    };
  }

  /** Current viewport size `{ width, height }`. */
  get size(): Size {
    return { width: this.width, height: this.height };
  }

  /** Zoom-derived scale factor for world-anchored map sprites and labels. */
  get mapScale(): number {
    return mapScale(this.camera);
  }

  /**
   * Create a Frame bound to another 2D context with the same time, theme, markers, and
   * camera (used for offscreen layer rendering). The size defaults to this frame's size;
   * pass `size` for an overscanned offscreen surface.
   *
   * @param ctx Target 2D context.
   * @param camera Camera for the new frame (default current camera).
   * @param size Viewport size for the child (default this frame's size).
   */
  child(ctx: CanvasRenderingContext2D, camera: Camera = this.camera, size?: Size): Frame {
    const child = new Frame(ctx, {
      width: size?.width ?? this.width,
      height: size?.height ?? this.height,
      time: this.time,
      theme: this.theme,
      camera,
      camera3d: this.camera3d,
      markers: this.markers,
      safe: this.safe,
      record: this.record,
    });
    child.creditSink = this.creditSink;
    shareRecording(child, this);
    return child;
  }

  /**
   * Resolve a time reference: seconds, a marker name, or `[name, offset]`.
   *
   * Records one `'at'` time-ref use when `record` is enabled.
   *
   * @param ref Time in seconds, a timeline marker name, or a relative `[name, offset]` reference.
   */
  at(ref: TimeRef): number {
    const start = resolveMarkerTime(ref, this.markers);
    this.recordTimeUse({ kind: 'at', ref, start });
    return start;
  }

  /**
   * Record a time-ref use; no-op when not recording.
   *
   * @param use Resolved time-ref use to record.
   */
  recordTimeUse(use: TimeRefUse): void {
    if (this.record) {
      this.timeUses.push(use);
    }
  }

  /**
   * Record a drawn map label; no-op when not recording. Stamps the current frame time.
   *
   * @param record Label text, kind, and final screen-pixel rect.
   */
  noteLabel(record: Omit<LabelRecord, 'time'>): void {
    if (this.record) {
      this.labels.push({ ...record, time: this.time });
    }
  }

  /**
   * Clear the full canvas at the current alpha; resets transform, line dash, and shadow.
   * At top level (`alphaDepth === 0`) resets `globalAlpha = 1`; inside `withAlpha()` it
   * fills at the current multiplied alpha so fades/scene windows compose. Clear is
   * full-canvas: do not call inside `withCamera()` if you expect the camera transform
   * to persist for subsequent draws.
   *
   * @param color Fill color (default `theme.background`).
   */
  clear(color?: string): void {
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.alphaDepth === 0) {
      ctx.globalAlpha = 1;
    }
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.setLineDash([]);
    ctx.fillStyle = color ?? this.theme.background;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  /**
   * Draw inside a temporary alpha multiplier (composes with existing alpha).
   *
   * @param alpha Multiplier in 0..1.
   * @param draw Callback that draws with the temporary alpha applied.
   */
  withAlpha(alpha: number, draw: () => void): void {
    this.ctx.save();
    this.ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));
    this.alphaDepth++;
    try {
      draw();
    } finally {
      this.alphaDepth--;
      this.ctx.restore();
    }
  }

  /**
   * Draw inside a temporary screen-space transform (translation, scale, rotation,
   * and optional opacity) around an origin point.
   *
   * @param transform Translation, scale, rotation, origin, and optional alpha.
   * @param draw Callback that draws with the transform applied.
   */
  withTransform(transform: Transform, draw: () => void): void {
    this.ctx.save();
    applyTransformToContext(this.ctx, transform);
    try {
      draw();
    } finally {
      this.ctx.restore();
    }
  }

  /**
   * Draw inside a temporary rectangular or circular clip path.
   *
   * @param shape Clip rectangle (with optional corner radius) or circle.
   * @param draw Callback that draws inside the clip.
   */
  withClip(shape: ClipShape, draw: () => void): void {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    if ('rect' in shape) {
      const rect = toRect(shape.rect);
      if (shape.radius !== undefined && shape.radius > 0) {
        roundedRectPath(ctx, rect, shape.radius);
      } else {
        ctx.rect(rect.x, rect.y, rect.width, rect.height);
      }
    } else {
      ctx.arc(shape.circle.center[0], shape.circle.center[1], shape.circle.radius, 0, Math.PI * 2);
    }
    ctx.clip();
    try {
      draw();
    } finally {
      ctx.restore();
    }
  }

  /**
   * Draw with a temporary Canvas2D composite blend mode (for example `'screen'`).
   *
   * @param mode Composite operation applied while `draw` runs.
   * @param draw Callback that draws with the blend mode applied.
   */
  withBlend(mode: GlobalCompositeOperation, draw: () => void): void {
    this.ctx.save();
    this.ctx.globalCompositeOperation = mode;
    try {
      draw();
    } finally {
      this.ctx.restore();
    }
  }

  /**
   * Draw in world coordinates using a camera transform.
   *
   * @param camera Camera to apply for the duration of `draw`.
   * @param draw Callback that draws in world coordinates.
   */
  withCamera(camera: Camera, draw: () => void): void {
    const previous = this.camera;
    this.ctx.save();
    this.camera = camera;
    applyCamera(this.ctx, camera, this.size);
    try {
      draw();
    } finally {
      this.camera = previous;
      this.ctx.restore();
    }
  }

  /**
   * Project a world-space point to screen pixels using `camera` (default current).
   *
   * The point is already in Web Mercator world pixels (for example from
   * `lonLatToWorld()`). To project a geographic `[lon, lat]` location directly, use
   * `screen(location, camera)` instead.
   *
   * @param point World-space point `[x, y]` in Web Mercator pixels.
   * @param camera Camera to project with (default `frame.camera`).
   */
  worldToScreen(point: Vec2, camera: Camera = this.camera): Vec2 {
    return worldToScreen(point, camera, this.size);
  }

  /**
   * Draw geographic bounds (`BBox` tuple or `{west,south,east,north}` object, with
   * optional padding ignored) as a screen-space polygon of the projected NW/NE/SE/SW
   * corners through `camera`; stroke widths are screen pixels and rotation is handled.
   *
   * @param bounds Geographic bounds in degrees.
   * @param style Shape style or bare color string.
   */
  worldRect(bounds: GeoBounds, style: Shape = {}): void {
    const box = toLonLatBounds(bounds);
    const corners: Vec2[] = [
      this.screen([box.west, box.north]),
      this.screen([box.east, box.north]),
      this.screen([box.east, box.south]),
      this.screen([box.west, box.south]),
    ];
    this.polygon([corners], style);
  }

  /**
   * Draw with a temporary 3D camera as `frame.camera3d` (restored afterwards).
   *
   * @param camera Perspective 3D camera to use for the duration of `draw`.
   * @param draw Callback that draws using the 3D camera.
   */
  withCamera3d(camera: Camera3D, draw: () => void): void {
    const previous = this.camera3d;
    this.camera3d = camera;
    try {
      draw();
    } finally {
      this.camera3d = previous;
    }
  }

  /**
   * Project a 3D world point `[x, y, z]` to screen pixels using the 3D camera.
   *
   * @param point World point in Web Mercator pixels with `z` up.
   * @param camera Perspective 3D camera (default `frame.camera3d`).
   */
  toScreen3d(point: [number, number, number], camera: Camera3D = this.camera3d): Projection3D {
    return project3D(point, camera, this.size);
  }

  /**
   * Project a lon/lat location at an elevation onto the screen with the 3D camera.
   *
   * @param location Location `[lon, lat]` in degrees.
   * @param elevation Elevation above ground in metres (default 0).
   * @param camera Perspective 3D camera (default `frame.camera3d`).
   */
  screen3d(location: LonLat, elevation = 0, camera: Camera3D = this.camera3d): Projection3D {
    return project3D(locationToWorld3D(location, elevation), camera, this.size);
  }

  /**
   * Screen-size factor at a lon/lat anchor relative to the 3D camera target plane.
   *
   * Multiply pixel sizes, offsets, and padding of a map-anchored component by this so
   * it keeps its world size as the perspective camera moves (1 at the target plane,
   * > 1 nearer, < 1 farther, 0 behind the camera).
   *
   * @param location Location `[lon, lat]` in degrees.
   * @param elevation Elevation above ground in metres (default 0).
   * @param camera Perspective 3D camera (default `frame.camera3d`).
   */
  scale3d(location: LonLat, elevation = 0, camera: Camera3D = this.camera3d): number {
    return locationScale3D(location, elevation, camera, this.size);
  }

  /**
   * Projected screen pixels per world unit at a 3D world point (0 behind the camera).
   *
   * @param point World point `[x, y, z]` in Web Mercator pixels with `z` up.
   * @param camera Perspective 3D camera (default `frame.camera3d`).
   */
  toScale3d(point: [number, number, number], camera: Camera3D = this.camera3d): number {
    return projectScale3D(point, camera, this.size);
  }

  /**
   * Evaluate an inline 3D camera track at `frame.time`; `at` accepts marker names.
   *
   * @param keys 3D camera keyframes with seconds or marker names.
   * @param ease Default easing for keys without their own.
   */
  camera3dAt(keys: Camera3DTimedKey[], ease?: Easing): Camera3D {
    return camera3DKeyframes(
      this.time,
      resolveCamera3DTimedKeys(keys, this.markers),
      ease,
      this.size,
    );
  }

  /**
   * Draw a rectangle (filled and/or stroked).
   *
   * @param rect Rectangle as `{ x, y, width, height }` or `[x, y, width, height]`.
   * @param style Shape style or bare color string.
   */
  rect(rect: RectLike, style: Shape = {}): void {
    const { x, y, width, height } = toRect(rect);
    const s = toShapeStyle(style);
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    if (s.fill && s.fill !== 'transparent') {
      ctx.fillRect(x, y, width, height);
    }
    if (s.stroke && s.stroke !== 'transparent') {
      ctx.strokeRect(x, y, width, height);
    }
    ctx.restore();
  }

  /**
   * Draw a rounded rectangle with corner radius in pixels.
   *
   * @param rect Rectangle as `{ x, y, width, height }` or `[x, y, width, height]`.
   * @param radius Corner radius in pixels.
   * @param style Shape style or bare color string.
   */
  roundedRect(rect: RectLike, radius: number, style: Shape = {}): void {
    const s = toShapeStyle(style);
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    roundedRectPath(ctx, toRect(rect), radius);
    this.fillAndStroke(s);
    ctx.restore();
  }

  /**
   * Draw a circle centered at `[x, y]`.
   *
   * @param center Center point `[x, y]` in pixels.
   * @param radius Radius in pixels.
   * @param style Shape style or bare color string.
   */
  circle([x, y]: Vec2, radius: number, style: Shape = {}): void {
    const s = toShapeStyle(style);
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    this.fillAndStroke(s);
    ctx.restore();
  }

  /**
   * Draw an ellipse centered at `[x, y]` with radii `[radiusX, radiusY]`.
   *
   * @param center Center point `[x, y]` in pixels.
   * @param radii Horizontal and vertical radii in pixels.
   * @param style Shape style or bare color string.
   */
  ellipse([x, y]: Vec2, [radiusX, radiusY]: Vec2, style: Shape = {}): void {
    const s = toShapeStyle(style);
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    ctx.beginPath();
    ctx.ellipse(x, y, radiusX, radiusY, 0, 0, Math.PI * 2);
    this.fillAndStroke(s);
    ctx.restore();
  }

  private fillAndStroke(style: ShapeStyle): void {
    if (style.fill && style.fill !== 'transparent') {
      this.ctx.fill();
    }
    if (style.stroke && style.stroke !== 'transparent') {
      this.ctx.stroke();
    }
  }

  /**
   * Draw a straight line between two points.
   *
   * @param from Start point `[x, y]` in pixels.
   * @param to End point `[x, y]` in pixels.
   * @param style Shape style or bare color string (stroke).
   */
  line(from: Vec2, to: Vec2, style: Shape = {}): void {
    const s = toShapeStyle(style, 'stroke');
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    tracePolyline(ctx, [from, to]);
    if (s.stroke && s.stroke !== 'transparent') {
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Draw an open polyline through points.
   *
   * @param points Ordered points in pixels.
   * @param style Shape style or bare color string (stroke).
   */
  polyline(points: Vec2[], style: Shape = {}): void {
    const s = toShapeStyle(style, 'stroke');
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    tracePolyline(ctx, points);
    if (s.stroke && s.stroke !== 'transparent') {
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Draw a deterministic cloud of dots scattered inside a circle.
   *
   * @param options Cloud center, radius, count, seed, color, size, and opacity.
   */
  dots(options: DotCloudOptions): void {
    drawDotCloud(this.ctx, options, this.theme.foreground);
  }

  /**
   * Draw one or more polygon rings (first = outer, rest = holes).
   *
   * @param rings Polygon rings in pixels; the first is the outer ring and the rest are holes.
   * @param style Shape style or bare color string.
   */
  polygon(rings: Vec2[][], style: Shape = {}): void {
    const s = toShapeStyle(style);
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    tracePolygon(ctx, rings);
    if (s.fill && s.fill !== 'transparent') {
      ctx.fill('evenodd');
    }
    if (s.stroke && s.stroke !== 'transparent') {
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Draw an arrow from `from` to `to` with a triangular head.
   *
   * @param from Tail point `[x, y]` in pixels.
   * @param to Tip point `[x, y]` in pixels.
   * @param style Shape style or bare color string (stroke).
   * @param headSize Arrowhead length in pixels (default 16).
   */
  arrow(from: Vec2, to: Vec2, style: Shape = {}, headSize = 16): void {
    const s = toShapeStyle(style, 'stroke');
    this.ctx.save();
    applyShapeStyle(this.ctx, s);
    drawArrow(this.ctx, from, to, { style: s, headSize });
    this.ctx.restore();
  }

  /**
   * Draw text at `(x, y)` using the theme font and optional wrapping/outline.
   *
   * @param text Text to draw; `\n` creates explicit line breaks.
   * @param x Horizontal anchor in pixels.
   * @param y Vertical anchor in pixels.
   * @param style Text style, bare font size in pixels, or color string.
   */
  text(text: string, x: number, y: number, style: Text = {}): void {
    drawText(this.ctx, text, [x, y], {
      fontFamily: this.theme.fontSans,
      color: this.theme.foreground,
      ...resolveTextStyle(style, this.theme.background),
    });
  }

  /**
   * Measure single-line text width in pixels using the same style resolution as `text()`.
   *
   * @param text Text to measure.
   * @param style Text style, bare font size in pixels, or color string.
   */
  measureText(text: string, style: Text = {}): number {
    return measureText(this.ctx, text, {
      fontFamily: this.theme.fontSans,
      ...resolveTextStyle(style),
    });
  }

  /**
   * Draw a frosted-glass plate over the canvas, then optional content on top.
   *
   * @param rect Plate rectangle as `{ x, y, width, height }` or `[x, y, width, height]`.
   * @param options Plate styling options.
   * @param draw Optional callback that draws content on top of the plate.
   */
  plate(rect: RectLike, options: PlateOptions = {}, draw?: () => void): void {
    drawPlate(this, rect, options, draw);
  }

  /**
   * Draw a stop label (string inline text or `PlaceLabel` frosted plate) anchored at
   * a screen-space point.
   *
   * @param at Anchor point `[x, y]` in screen pixels.
   * @param label Label content: string for inline text or `PlaceLabel` for a plate.
   * @param options Offset, opacity, padding, and plate options.
   */
  placeLabel(at: Vec2, label: StopLabel, options: PlaceLabelOptions = {}): void {
    drawPlaceLabel(this, at, label, options);
  }

  /**
   * Register attribution entries (entries, lists, or loaded data objects carrying
   * `attribution`) to be drawn once after all render layers. Accepts `AttributionItem |
   * AttributedSource`; no-ops when `collectCredits` is false. `renderFrame()` draws them
   * automatically; direct `Frame` hosts call `drawCredits()`.
   *
   * @param items Attribution entries, lists, or attributed data sources.
   */
  credit(...items: (AttributionItem | AttributedSource)[]): void {
    if (!this.creditSink.enabled) {
      return;
    }
    for (const entry of collectAttribution(items)) {
      pushUnique(this.creditSink.entries, entry);
    }
  }

  /**
   * Deduplicated attribution entries collected so far, excluding entries already drawn
   * immediately by `attribution()` or `drawCredits()`.
   */
  get credits(): readonly Attribution[] {
    return this.creditSink.entries.filter(
      (entry) => !this.creditSink.drawn.some((drawn) => sameCredit(drawn, entry)),
    );
  }

  /**
   * Draw collected credits now (deduplicated), with optional placement options.
   *
   * @param options Attribution placement and styling options.
   */
  drawCredits(options?: AttributionOptions): void {
    const entries = [...this.credits];
    if (entries.length === 0) {
      return;
    }
    drawAttribution(this, options === undefined ? entries : [...entries, options]);
    for (const entry of entries) {
      pushUnique(this.creditSink.drawn, entry);
    }
  }

  /**
   * Draw a small source-credit line in a canvas corner immediately.
   *
   * Pass attribution entries directly (e.g. `...loadResult.attribution`), lists of
   * entries, and an optional trailing `AttributionOptions` object. Entries are marked
   * drawn so automatic credits do not repeat them.
   *
   * @param items Attribution entries and an optional trailing options object.
   */
  attribution(...items: AttributionItem[]): void {
    drawAttribution(this, items);
    for (const entry of collectAttribution(items)) {
      pushUnique(this.creditSink.drawn, entry);
    }
  }

  /**
   * Draw a loaded image in screen pixels at `[x, y]`, optionally scaled to `size`.
   *
   * For a world-space raster that should pan and zoom with the map (such as the
   * output of `bakeOsmBasemap()`), use `worldImage()` instead.
   *
   * @param image Loaded image (see `loadImage()`).
   * @param at Top-left position `[x, y]` in screen pixels.
   * @param size Optional target size in screen pixels; omit to draw at natural size.
   */
  image(image: CanvasImageSource, [x, y]: Vec2, size?: Size): void {
    if (size) {
      this.ctx.drawImage(image, x, y, size.width, size.height);
    } else {
      this.ctx.drawImage(image, x, y);
    }
  }

  /**
   * Draw a loaded image in world coordinates under a camera transform.
   *
   * Use for world-space rasters such as `bakeOsmBasemap()` output: `at` and `size` are
   * world pixels, so the image pans and zooms with the map. For screen-space images use
   * `image()`.
   *
   * @param image Loaded image or baked raster.
   * @param at World-space top-left position `[x, y]`.
   * @param size Optional world-space size; omit to draw at the image's natural size in world units.
   * @param camera Camera to draw with (default `frame.camera`).
   *
   * @example
   * ```ts
   * const baked = bakeOsmBasemap(bbox, data, { span: 0.32 });
   * if (baked) {
   *   f.worldImage(baked.image, baked.at, baked.size);
   * }
   * ```
   */
  worldImage(image: CanvasImageSource, at: Vec2, size?: Size, camera: Camera = this.camera): void {
    this.withCamera(camera, () => this.image(image, at, size));
  }

  /**
   * Eased 0..1 progress starting at `start` (seconds, marker name, or `[name, offset]`).
   *
   * @param start Start time in seconds, a marker name, or a `[name, offset]` reference.
   * @param duration Duration in seconds.
   * @param ease Easing function (default `MOTION_EASE` = `easeInOutCubic`).
   */
  tween(start: TimeRef, duration: number, ease?: Easing): number {
    const at = this.timeOf(start);
    this.recordTimeUse({ kind: 'tween', ref: start, start: at, end: at + duration });
    return tween(this.time, at, duration, ease ?? MOTION_EASE);
  }

  /**
   * Eased 0..1 progress for the `index`-th item in a staggered list.
   *
   * @param index Zero-based item index.
   * @param start Start time of the first item in seconds, a marker name, or a `[name, offset]` reference.
   * @param step Delay between consecutive items in seconds.
   * @param duration Duration of each item's animation in seconds.
   * @param ease Easing function (default `FADE_EASE` = `easeOutCubic`).
   */
  stagger(index: number, start: TimeRef, step: number, duration: number, ease?: Easing): number;
  /** Object form mirroring standalone `stagger()`, with marker-name `start`. */
  stagger(options: FrameStaggerOptions): number;
  stagger(...args: [number, TimeRef, number, number, Easing?] | [FrameStaggerOptions]): number {
    if (typeof args[0] === 'object') {
      const options = args[0] as FrameStaggerOptions;
      const at = this.timeOf(options.start);
      this.recordTimeUse({
        kind: 'stagger',
        ref: options.start,
        start: at,
        end: at + options.index * options.step + options.duration,
      });
      return stagger(this.time, { ...options, start: at });
    }
    const [index, start, step, duration, ease] = args as [number, TimeRef, number, number, Easing?];
    const at = this.timeOf(start);
    this.recordTimeUse({
      kind: 'stagger',
      ref: start,
      start: at,
      end: at + index * step + duration,
    });
    return stagger(this.time, {
      index,
      start: at,
      step,
      duration,
      ease: ease ?? FADE_EASE,
    });
  }

  /**
   * Repeating 0..1 pulse with an optional phase offset (seconds).
   *
   * @param period Pulse period in seconds.
   * @param offset Phase offset in seconds (default 0).
   */
  pulse(period: number, offset = 0): number {
    return ((((this.time + offset) % period) + period) % period) / period;
  }

  /** Fade opacity inside a reveal window (options form mirrors `scene()`/`reveal()`). */
  fade(options: RevealOptions): number;
  /**
   * Fade opacity inside a window (times are seconds, marker names, or `[name, offset]`).
   * Third argument is a symmetric duration in seconds or asymmetric `{ fadeIn, fadeOut, ease }`.
   *
   * @param inAt Time when the fade-in starts.
   * @param outAt Time when the fade-out starts; omit to stay visible to the end.
   * @param duration Fade duration in seconds or `{ fadeIn, fadeOut, ease }` (default 0.5).
   */
  fade(inAt: TimeRef, outAt?: TimeRef, duration?: number | FadeOptions): number;
  fade(first: TimeRef | RevealOptions, outAt?: TimeRef, duration?: number | FadeOptions): number {
    if (isRevealOptions(first)) {
      return this.fadeOptions(first);
    }
    const timing = resolveFadeTiming(duration);
    const at = this.timeOf(first);
    const out = outAt === undefined ? undefined : this.timeOf(outAt);
    const end = this.fadeEnd(at, out, {
      out: timing.fadeOut,
      hasDuration: duration !== undefined,
    });
    this.recordTimeUse({
      kind: 'fade',
      ref: first,
      start: at,
      ...(end === undefined ? {} : { end }),
    });
    return fadeWindow(this.time, {
      inAt: at,
      inDuration: timing.fadeIn,
      outAt: out ?? Infinity,
      outDuration: timing.fadeOut,
      ease: timing.ease,
    });
  }

  private fadeOptions(options: RevealOptions): number {
    const ref = options.in ?? 0;
    const at = this.timeOf(ref);
    const out = options.out === undefined ? undefined : this.timeOf(options.out);
    const end = this.fadeEnd(at, out, {
      out: options.fadeOut ?? 0.5,
      hasDuration: options.fadeIn !== undefined,
      in: options.fadeIn,
    });
    this.recordTimeUse({
      kind: 'fade',
      ref,
      start: at,
      ...(end === undefined ? {} : { end }),
    });
    return revealAlpha(this, options);
  }

  private fadeEnd(
    start: number,
    out: number | undefined,
    fade: { out: number; in?: number; hasDuration: boolean },
  ): number | undefined {
    if (out !== undefined) {
      return out + fade.out;
    }
    if (!fade.hasDuration) {
      return undefined;
    }
    return start + (fade.in ?? fade.out);
  }

  /**
   * Fade-and-rise entrance: opacity that eases in (and optionally out) while the
   * element rises `rise` pixels to its resting position.
   *
   * @param at Start time in seconds, a marker name, or a `[name, offset]` reference.
   * @param options Entrance duration, fade-out timing, and rise distance.
   */
  enter(at: TimeRef, options: EnterOptions = {}): EnterState {
    const start = this.timeOf(at);
    const duration = options.duration ?? 0.4;
    this.recordTimeUse({ kind: 'enter', ref: at, start, end: start + duration });
    const progress = tween(this.time, start, duration, MOTION_EASE);
    const out =
      options.out === undefined
        ? 0
        : tween(this.time, this.timeOf(options.out), options.outDuration ?? 0.4, MOTION_EASE);
    return { alpha: progress * (1 - out), dy: (1 - progress) * (options.rise ?? 60) };
  }

  private timeOf(ref: TimeRef): number {
    return resolveMarkerTime(ref, this.markers);
  }

  private creditIfAttributed(value: unknown): void {
    if (isAttributed(value)) {
      this.credit(value);
    }
  }

  /**
   * Draw GeoJSON in world coordinates using the current camera.
   *
   * @param data GeoJSON FeatureCollection, Feature, or geometry.
   * @param style Style options; stroke widths are screen pixels.
   */
  geo(data: GeoJSON, style: GeoJSONStyle = {}): void {
    this.creditIfAttributed(data);
    drawGeoJSON(this, data, style);
  }

  /**
   * Draw a layer-tagged OSM basemap (FeatureCollection JSON) with built-in styles.
   *
   * @param data OSM FeatureCollection JSON (e.g. from `fetchOsm()`).
   * @param options Palette, layer filter, and per-layer style overrides.
   */
  osm(data: GeoJSONFeatureCollection, options: OsmOptions = {}): void {
    this.creditIfAttributed(data);
    drawOsm(this, data, options);
  }

  /**
   * Draw lon/lat points as screen-constant circles with optional labels.
   *
   * @param locations Locations `[lon, lat]` in degrees.
   * @param options Circle, label, and camera options.
   */
  points(locations: readonly LonLat[], options: PointsOptions = {}): Vec2[] {
    this.creditIfAttributed(locations);
    return drawPoints(this, locations, options);
  }

  /**
   * Draw a latitude/longitude graticule.
   *
   * @param options Step, stroke, label, and camera options.
   */
  grid(options: GraticuleOptions = {}): void {
    drawGraticule(this, options);
  }

  /**
   * Screen-space position of a geographic `[lon, lat]` location.
   *
   * Converts lon/lat degrees to Web Mercator world pixels and projects them through
   * `camera`. For an already-projected world point use `worldToScreen(point, camera)`.
   *
   * @param location Location `[lon, lat]` in degrees.
   * @param camera Camera to project with (default `frame.camera`).
   */
  screen(location: LonLat, camera: Camera = this.camera): Vec2 {
    return locationToScreen(location, this, camera);
  }

  /**
   * Draw a lon/lat route.
   *
   * @param points Ordered lon/lat waypoints.
   * @param options Progress, style, and camera options.
   */
  route(points: LonLat[], options: Omit<RouteOptions, 'points'> = {}): void {
    this.creditIfAttributed(points);
    drawRoute(this, { ...options, points });
  }

  /**
   * Draw a lon/lat marker; the second argument can be a label or options.
   *
   * @param location Marker location `[lon, lat]` in degrees.
   * @param label Label text, or a full `MarkerOptions` object.
   * @param options Marker options when `label` is a string.
   */
  marker(
    location: LonLat,
    label?: string | MarkerOptions,
    options: Omit<MarkerOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawMarker(this, { ...full, location });
  }

  /**
   * Draw a screen-space callout anchored at `at`.
   *
   * @param at Anchor point `[x, y]` in screen pixels.
   * @param text Callout text.
   * @param options Offset, color, size, and opacity options.
   */
  callout(at: Vec2, text: string, options: Omit<CalloutOptions, 'at' | 'text'> = {}): void {
    drawCallout(this, { ...options, at, text });
  }

  /**
   * Draw a frosted HUD chip (accent dot + caption) pinned to a screen corner.
   *
   * @param text Chip caption.
   * @param options Corner, margin, dot color, size, and opacity options.
   */
  chip(text: string, options: ChipOptions = {}): void {
    drawChip(this, text, options);
  }

  /**
   * Draw a summit marker (white circle + ink triangle) at a lon/lat location.
   *
   * @param location Location `[lon, lat]` in degrees.
   * @param options Marker radius, colors, and opacity options.
   */
  peakMarker(location: LonLat, options: PeakMarkerOptions = {}): Vec2 {
    const at = locationToScreen(location, this);
    const scale = this.mapScale;
    drawPeakMarker(this, at, {
      ...options,
      radius: (options.radius ?? options.size ?? 12) * scale,
      lineWidth: (options.lineWidth ?? options.width ?? 3.5) * scale,
    });
    return at;
  }

  /**
   * Draw ground-anchored labels (towns, peaks) projected through the 3D camera.
   *
   * @param labels Labels with lon/lat anchors, names, and optional details.
   * @param options Active highlight group, dim, color, and font options.
   */
  groundLabels(labels: readonly GroundLabel[], options: GroundLabelsOptions = {}): void {
    drawGroundLabels(this, labels, options);
  }

  /**
   * Draw a location pin anchored at its tip; the second argument can be a label or options.
   *
   * @param location Pin tip location `[lon, lat]` in degrees.
   * @param label Label text, or a full `PinOptions` object.
   * @param options Pin options when `label` is a string.
   */
  pin(
    location: LonLat,
    label?: string | PinOptions,
    options: Omit<PinOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawPin(this, { ...full, location });
  }

  /**
   * Draw a rail track along lon/lat waypoints.
   *
   * @param points Ordered lon/lat waypoints along the rail line.
   * @param options Width, casing, ties, progress, and glow options.
   */
  track(points: LonLat[], options: Omit<TrackOptions, 'points'> = {}): Vec2[] {
    this.creditIfAttributed(points);
    return drawTrack(this, { ...options, points });
  }

  /**
   * Draw a station badge at a lon/lat location.
   *
   * @param location Station location `[lon, lat]` in degrees.
   * @param label Label text, or a full `StationOptions` object.
   * @param options Station options when `label` is a string.
   */
  station(
    location: LonLat,
    label?: string | StationOptions,
    options: Omit<StationOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawStation(this, { ...full, location });
  }

  /**
   * Draw a top-down train at `progress` (0..1) along a lon/lat path.
   *
   * @param points Ordered lon/lat waypoints the train travels along.
   * @param progress Distance fraction along the path, 0..1.
   * @param options Train size, car count, color, and glow options.
   */
  train(
    points: LonLat[],
    progress: number,
    options: Omit<TrainOptions, 'points' | 'progress'> = {},
  ): Vec2 | undefined {
    return drawTrain(this, { ...options, points, progress });
  }

  /**
   * One-call arrival: rail track, station badge, and a train pulling in from `start`.
   *
   * @param points Ordered lon/lat waypoints from the approach to the station (last point).
   * @param options Timing, track, station, train, and pin options.
   */
  arrival(points: LonLat[], options: Omit<ArrivalOptions, 'points'>): Vec2 {
    return drawArrival(this, { ...options, points });
  }

  /**
   * Draw a circular bus marker glyph at a lon/lat location.
   *
   * @param location Bus location `[lon, lat]` in degrees.
   * @param options Size, color, alpha, and pulse options.
   */
  bus(location: LonLat, options: Omit<BusOptions, 'location'> = {}): Vec2 {
    return drawBus(this, { ...options, location });
  }

  /**
   * Draw a rounded square bus-stop badge at a lon/lat location.
   *
   * @param location Stop location `[lon, lat]` in degrees.
   * @param options Size, color, alpha, and pulse options.
   */
  busStop(location: LonLat, options: Omit<BusOptions, 'location'> = {}): Vec2 {
    return drawBusStop(this, { ...options, location });
  }

  /**
   * Draw a single-leg journey: progressive leg path, a travelling marker, and stop labels.
   *
   * @param leg The journey leg.
   * @param options Journey start, camera, progress, opacity, and origin stop.
   */
  journey(leg: JourneyLeg, options?: JourneyLayerOptions): JourneyResult;
  /**
   * Draw a multi-leg journey from a legs array and journey options.
   *
   * @param legs Ordered journey legs.
   * @param options Journey start, camera, progress, opacity, and origin stop.
   */
  journey(legs: readonly JourneyLeg[], options?: JourneyLayerOptions): JourneyResult;
  /**
   * Draw a multi-leg journey: progressive leg paths, a travelling marker, and stop labels.
   *
   * @param options Full journey specification.
   */
  journey(options: JourneyOptions): JourneyResult;
  journey(legOrLegsOrOptions: JourneyInput, options: JourneyLayerOptions = {}): JourneyResult {
    return drawJourney(this, normalizeJourneySpec(legOrLegsOrOptions, options));
  }

  /**
   * Draw categorized geology polygons with the perspective 3D camera.
   *
   * @param data GeoJSON polygons classified by rock unit.
   * @param options Categories, highlight, height, and camera options.
   */
  geology(data: GeoJSON, options: GeologyOptions): void {
    this.creditIfAttributed(data);
    drawGeology(this, data, options);
  }

  /**
   * Draw a geology legend (swatches and labels) in a viewport corner.
   *
   * @param categories Category definitions keyed by unit name.
   * @param options Entries, position, highlight, and sizing options.
   */
  geologyLegend(
    categories: Record<string, GeologyCategory>,
    options: GeologyLegendOptions = {},
  ): void {
    drawGeologyLegend(this, categories, options);
  }

  /**
   * Draw a scene with depth-of-field bokeh: content at the focus depth stays sharp,
   * nearer and farther content is blurred with fast downscaled pyramid levels.
   *
   * @param options Focus (depth in metres or a lon/lat location), range, and blur options.
   * @param draw Draws the scene to be depth-of-field composited.
   */
  bokeh(options: BokehOptions, draw: (scene: Frame) => void): void {
    drawBokeh(this, options, draw);
  }
}
