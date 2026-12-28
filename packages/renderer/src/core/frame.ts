/** @layout Frame: compact Canvas2D drawing surface bound to time */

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
  type GeoJSONStyle,
  type GraticuleOptions,
} from '../map/geojson.ts';
import { drawOsm, drawPoints, type OsmOptions, type PointsOptions } from '../map/osm.ts';
import {
  type CalloutOptions,
  drawCallout,
  drawMarker,
  drawPin,
  drawRoute,
  locationToScreen,
  type MarkerOptions,
  type PinOptions,
  type RouteOptions,
} from '../map/overlay.ts';
import { type PathResult, walkPath, type WalkPathOptions } from '../map/pathfind.ts';
import type { LonLat } from '../map/projection.ts';
import {
  type ArrivalOptions,
  drawArrival,
  drawStation,
  drawTrack,
  drawTrain,
  type StationOptions,
  type TrackOptions,
  type TrainOptions,
} from '../map/transit.ts';
import { type Easing, fadeWindow, stagger, tween } from './animation.ts';
import {
  applyCamera,
  type Camera,
  identityCamera,
  type Size,
  type Vec2,
  worldToScreen,
} from './camera.ts';
import type { TimeRef } from './scene.ts';

export interface FrameOptions {
  width: number;
  height: number;
  time: number;
  theme?: ThemeOverrides;
  camera?: Camera;
  markers?: Record<string, number>;
}

/**
 * The single drawing surface passed to a video's `render(frame)` function.
 *
 * All methods delegate to Canvas2D, so the same video code runs in the browser
 * preview and in headless Skia rendering. Nothing in `Frame` stores animation
 * state: every frame is a pure function of `frame.time`.
 */
export class Frame {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly time: number;
  readonly theme: Theme;
  readonly markers: Record<string, number>;
  camera: Camera;

  constructor(ctx: CanvasRenderingContext2D, options: FrameOptions) {
    this.ctx = ctx;
    this.width = options.width;
    this.height = options.height;
    this.time = options.time;
    this.theme = options.theme ? createTheme(options.theme) : defaultTheme;
    this.markers = options.markers ?? {};
    this.camera = options.camera ?? { ...identityCamera };
  }

  get size(): Size {
    return { width: this.width, height: this.height };
  }

  /** Look up a named timeline marker (throws a clear error if missing). */
  at(name: string): number {
    const value = this.markers[name];
    if (value === undefined) {
      throw new Error(`Timeline marker "${name}" is not defined`);
    }
    return value;
  }

  /** Reset the transform and paint the full canvas. */
  clear(color?: string): void {
    const { ctx } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.setLineDash([]);
    ctx.fillStyle = color ?? this.theme.background;
    ctx.fillRect(0, 0, this.width, this.height);
  }

  /** Draw inside a temporary alpha multiplier (composes with existing alpha). */
  withAlpha(alpha: number, draw: () => void): void {
    this.ctx.save();
    this.ctx.globalAlpha *= Math.max(0, Math.min(1, alpha));
    try {
      draw();
    } finally {
      this.ctx.restore();
    }
  }

  /** Draw in world coordinates using a camera transform. */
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

  /** Project a world-space point to screen pixels using `camera` (default current). */
  toScreen(point: Vec2, camera: Camera = this.camera): Vec2 {
    return worldToScreen(point, camera, this.size);
  }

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

  roundedRect(rect: RectLike, radius: number, style: Shape = {}): void {
    const s = toShapeStyle(style);
    const { ctx } = this;
    ctx.save();
    applyShapeStyle(ctx, s);
    roundedRectPath(ctx, toRect(rect), radius);
    this.fillAndStroke(s);
    ctx.restore();
  }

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

  /** Draw one or more polygon rings (first = outer, rest = holes). */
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

  arrow(from: Vec2, to: Vec2, style: Shape = {}, headSize = 16): void {
    const s = toShapeStyle(style, 'stroke');
    this.ctx.save();
    applyShapeStyle(this.ctx, s);
    drawArrow(this.ctx, from, to, { style: s, headSize });
    this.ctx.restore();
  }

  text(text: string, x: number, y: number, style: Text = {}): void {
    drawText(this.ctx, text, [x, y], {
      fontFamily: this.theme.fontSans,
      color: this.theme.foreground,
      ...resolveTextStyle(style, this.theme.background),
    });
  }

  measureText(text: string, style: Text = {}): number {
    return measureText(this.ctx, text, {
      fontFamily: this.theme.fontSans,
      ...resolveTextStyle(style),
    });
  }

  /** Draw a frosted-glass plate over the canvas, then optional content on top. */
  plate(rect: RectLike, options: PlateOptions = {}, draw?: () => void): void {
    drawPlate(this, rect, options, draw);
  }

  image(image: CanvasImageSource, [x, y]: Vec2, size?: Size): void {
    if (size) {
      this.ctx.drawImage(image, x, y, size.width, size.height);
    } else {
      this.ctx.drawImage(image, x, y);
    }
  }

  /** Eased 0..1 progress starting at `start` (seconds or a marker name). */
  tween(start: TimeRef, duration: number, ease?: Easing): number {
    return tween(this.time, this.timeOf(start), duration, ease);
  }

  /** Eased 0..1 progress for the `index`-th item in a staggered list. */
  stagger(index: number, start: TimeRef, step: number, duration: number): number {
    return stagger(this.time, { index, start: this.timeOf(start), step, duration });
  }

  /** Repeating 0..1 pulse with an optional phase offset (seconds). */
  pulse(period: number, offset = 0): number {
    return ((((this.time + offset) % period) + period) % period) / period;
  }

  /** Fade opacity inside a window (seconds or marker names). */
  fade(inAt: TimeRef, outAt?: TimeRef, duration = 0.5): number {
    return fadeWindow(this.time, {
      inAt: this.timeOf(inAt),
      inDuration: duration,
      outAt: outAt === undefined ? Infinity : this.timeOf(outAt),
      outDuration: duration,
    });
  }

  private timeOf(ref: TimeRef): number {
    return typeof ref === 'string' ? this.at(ref) : ref;
  }

  /** Draw GeoJSON in world coordinates using the current camera. */
  geo(data: GeoJSON, style: GeoJSONStyle = {}): void {
    drawGeoJSON(this, data, style);
  }

  /** Draw a layer-tagged OSM basemap (FeatureCollection JSON) with built-in styles. */
  osm(data: unknown, options: OsmOptions = {}): void {
    drawOsm(this, data, options);
  }

  /** Solve a walking route between two lon/lat points on GeoJSON line features. */
  walkPath(data: unknown, from: LonLat, to: LonLat, options: WalkPathOptions = {}): PathResult {
    return walkPath(data, from, to, options);
  }

  /** Draw lon/lat points as screen-constant circles with optional labels. */
  points(locations: readonly LonLat[], options: PointsOptions = {}): Vec2[] {
    return drawPoints(this, locations, options);
  }

  /** Draw a latitude/longitude graticule. */
  grid(options: GraticuleOptions = {}): void {
    drawGraticule(this, options);
  }

  /** Screen-space position of a `[lon, lat]` location. */
  screen(location: LonLat): Vec2 {
    return locationToScreen(location, this);
  }

  /** Draw a lon/lat route; the second argument can be a progress value or options. */
  route(
    points: LonLat[],
    progress: number | RouteOptions = 1,
    options: Omit<RouteOptions, 'points' | 'progress'> = {},
  ): void {
    const full = typeof progress === 'number' ? { ...options, progress } : progress;
    drawRoute(this, { ...full, points });
  }

  /** Draw a lon/lat marker; the second argument can be a label or options. */
  marker(
    location: LonLat,
    label?: string | MarkerOptions,
    options: Omit<MarkerOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawMarker(this, { ...full, location });
  }

  /** Draw a screen-space callout anchored at `at`. */
  callout(at: Vec2, text: string, options: Omit<CalloutOptions, 'at' | 'text'> = {}): void {
    drawCallout(this, { ...options, at, text });
  }

  /** Draw a location pin anchored at its tip; the second argument can be a label or options. */
  pin(
    location: LonLat,
    label?: string | PinOptions,
    options: Omit<PinOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawPin(this, { ...full, location });
  }

  /** Draw a rail track along lon/lat waypoints. */
  track(points: LonLat[], options: Omit<TrackOptions, 'points'> = {}): Vec2[] {
    return drawTrack(this, { ...options, points });
  }

  /** Draw a station badge at a lon/lat location. */
  station(
    location: LonLat,
    label?: string | StationOptions,
    options: Omit<StationOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawStation(this, { ...full, location });
  }

  /** Draw a top-down train at `progress` (0..1) along a lon/lat path. */
  train(
    points: LonLat[],
    progress: number,
    options: Omit<TrainOptions, 'points' | 'progress'> = {},
  ): Vec2 | undefined {
    return drawTrain(this, { ...options, points, progress });
  }

  /** One-call arrival: rail track, station badge, and a train pulling in from `start`. */
  arrival(points: LonLat[], options: Omit<ArrivalOptions, 'points'>): Vec2 {
    return drawArrival(this, { ...options, points });
  }
}
