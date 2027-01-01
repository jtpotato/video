/** @layout Frame: compact Canvas2D drawing surface bound to time */

import { type ComponentKit, componentsFor } from '../components/kit.ts';
import { printDesign } from '../design/print.ts';
import type { DesignSystem } from '../design/types.ts';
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
  type BackdropOptions,
  drawBackdrop,
  drawGlow,
  drawGradient,
  drawGrain,
  drawMasked,
  drawVignette,
  type GlowOptions,
  type GradientOptions,
  type GrainOptions,
  type MaskOptions,
  type VignetteOptions,
} from '../draw/effects.ts';
import { drawExtrude, drawPrism, type ExtrudeOptions, type PrismOptions } from '../draw/extrude.ts';
import {
  drawFitBox,
  type FitBoxContent,
  type FitBoxLayout,
  type FitBoxOptions,
  measureFitBox,
} from '../draw/fit-box.ts';
import {
  drawGroundLabels,
  type GroundLabel,
  type GroundLabelsOptions,
} from '../draw/ground-labels.ts';
import { drawPlaceLabel, type PlaceLabelOptions, type StopLabel } from '../draw/place-label.ts';
import { drawPlate, type PlateOptions } from '../draw/plate.ts';
import { drawRaster, type RasterDrawOptions } from '../draw/raster.ts';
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
import { createTextRouter } from '../draw/text-layer.ts';
import {
  drawText,
  measureText,
  measureTextInk,
  resolveTextStyle,
  type Text,
  type TextInkMetrics,
} from '../draw/text.ts';
import { createTheme, defaultTheme, type Theme, type ThemeOverrides } from '../draw/theme.ts';
import {
  drawGeoJSON,
  drawGraticule,
  type GeoJSON,
  type GeoJSONFeatureCollection,
  type GeoJSONStyle,
  type GraticuleOptions,
} from '../map/geojson.ts';
import { drawGeology, type GeologyOptions } from '../map/geology.ts';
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
import { isHudLayoutFootprint, type LayoutFootprint } from '../scene/ledger.ts';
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
  applyCameraOrigin,
  type Camera,
  cameraNeedsPrecision,
  cameraOrigin,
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
import {
  billboardOnMapCamera,
  DEFAULT_MAP_LENS,
  type MapBillboardPoint,
  type MapCameraMatrices,
  mapCameraMatrices,
  type MapCameraPoint,
  mapHeightForScreen as heightForScreen,
  mapLabelFactor,
  mapSizeForScreen as sizeForScreen,
  projectOnMapCamera,
} from './map-camera.ts';
import type { PhotoLens } from './photo.ts';
import type { OffscreenSurface } from './platform.ts';
import type { LoadedRaster } from './raster.ts';
import { revealAlpha, type RevealOptions } from './scene.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

const DEFAULT_SAFE_INSET = 40;

export interface SafeInsets {
  left: number;
  top: number;
  right: number;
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

export interface FadeOptions {
  fadeIn?: number;
  fadeOut?: number;
  ease?: Easing;
}

export interface Transform {
  translate?: Vec2;
  scale?: number | Vec2;
  rotate?: number;
  origin?: Vec2;
  alpha?: number;
}

export type ClipShape =
  | {
      rect: RectLike;
      radius?: number;
    }
  | {
      circle: {
        center: Vec2;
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

export type FrameStaggerOptions = Omit<StaggerOptions, 'start'> & {
  start: TimeRef;
};

export interface FrameOptions {
  width: number;
  height: number;
  time: number;
  theme?: ThemeOverrides;
  design?: DesignSystem;
  camera?: Camera;
  camera3d?: Camera3D;
  lens?: PhotoLens;
  markers?: MarkerSource;
  safe?: Partial<SafeInsets>;
  collectCredits?: boolean;
  record?: boolean;
  textOverlay?: OffscreenSurface;
  wrapCtx?: (ctx: CanvasRenderingContext2D) => CanvasRenderingContext2D;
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

function routeContext(
  ctx: CanvasRenderingContext2D,
  options: FrameOptions,
  onText: () => void,
): CanvasRenderingContext2D {
  const routed = options.textOverlay ? createTextRouter(ctx, options.textOverlay.ctx, onText) : ctx;
  return options.wrapCtx ? options.wrapCtx(routed) : routed;
}

function shareRecording(child: Frame, parent: Frame): void {
  const target = child as unknown as {
    timeUses: TimeRefUse[];
    labels: LabelRecord[];
    layout: LayoutFootprint[];
  };
  target.timeUses = parent.timeUses;
  target.labels = parent.labels;
  target.layout = parent.layout;
}

export class Frame {
  readonly rawCtx: CanvasRenderingContext2D;
  readonly typeOverlay?: OffscreenSurface;
  readonly width: number;
  readonly height: number;
  readonly time: number;
  readonly theme: Theme;
  readonly design?: DesignSystem;
  readonly markers: MarkerSource;
  camera: Camera;
  camera3d: Camera3D;
  readonly lens: PhotoLens;
  readonly safe: SafeInsets;
  readonly record: boolean;
  readonly timeUses: TimeRefUse[];
  readonly labels: LabelRecord[];
  readonly layout: LayoutFootprint[];
  hasOverlay = false;
  private readonly gradedCtx: CanvasRenderingContext2D;
  private cleanDepth = 0;
  private alphaDepth = 0;
  private spaceDepth = 0;
  private componentKit?: ComponentKit;
  private creditSink: CreditSink;
  private mapCache?: { camera: Camera; lens: PhotoLens; matrices: MapCameraMatrices };

  constructor(ctx: CanvasRenderingContext2D, options: FrameOptions) {
    this.rawCtx = ctx;
    this.typeOverlay = options.textOverlay;
    this.gradedCtx = routeContext(ctx, options, () => {
      this.hasOverlay = true;
    });
    this.width = options.width;
    this.height = options.height;
    this.time = options.time;
    this.theme = options.theme ? createTheme(options.theme) : defaultTheme;
    this.design = options.design;
    this.markers = options.markers ?? {};
    this.camera = options.camera ?? { ...identityCamera };
    this.camera3d = options.camera3d ?? { ...identityCamera3D };
    this.lens = options.lens ?? DEFAULT_MAP_LENS;
    this.safe = resolveSafeInsets(options.safe);
    this.record = options.record ?? false;
    this.timeUses = [];
    this.labels = [];
    this.layout = [];
    this.creditSink = {
      entries: [],
      drawn: [],
      enabled: options.collectCredits ?? true,
    };
  }

  get ctx(): CanvasRenderingContext2D {
    if (this.cleanDepth > 0 && this.typeOverlay !== undefined) {
      return this.typeOverlay.ctx;
    }
    return this.gradedCtx;
  }

  withCleanLayer(draw: () => void): void {
    const overlay = this.typeOverlay;
    if (overlay === undefined) {
      draw();
      return;
    }
    this.hasOverlay = true;
    const previous = this.cleanDepth;
    this.cleanDepth = previous + 1;
    const ctx = overlay.ctx;
    ctx.save();
    try {
      draw();
    } finally {
      ctx.restore();
      this.cleanDepth = previous;
    }
  }

  get size(): Size {
    return { width: this.width, height: this.height };
  }

  get mapScale(): number {
    return mapScale(this.camera);
  }

  get components(): ComponentKit {
    this.componentKit ??= componentsFor(this.design ?? printDesign);
    return this.componentKit;
  }

  child(ctx: CanvasRenderingContext2D, camera: Camera = this.camera, size?: Size): Frame {
    const child = new Frame(ctx, {
      width: size?.width ?? this.width,
      height: size?.height ?? this.height,
      time: this.time,
      theme: this.theme,
      design: this.design,
      camera,
      camera3d: this.camera3d,
      lens: this.lens,
      markers: this.markers,
      safe: this.safe,
      record: this.record,
    });
    child.creditSink = this.creditSink;
    shareRecording(child, this);
    return child;
  }

  mapMatrices(camera: Camera = this.camera): MapCameraMatrices {
    const cached = this.mapCache;
    if (
      cached &&
      cached.lens === this.lens &&
      cached.camera.x === camera.x &&
      cached.camera.y === camera.y &&
      cached.camera.zoom === camera.zoom &&
      cached.camera.rotation === camera.rotation
    ) {
      return cached.matrices;
    }
    const matrices = mapCameraMatrices(camera, this.size, { lens: this.lens });
    this.mapCache = { camera: { ...camera }, lens: this.lens, matrices };
    return matrices;
  }

  mapPoint(point: Vec2, height = 0, camera: Camera = this.camera): MapCameraPoint {
    return projectOnMapCamera(this.mapMatrices(camera), this.size, point, height);
  }

  mapBillboard(point: Vec2, height = 0, camera: Camera = this.camera): MapBillboardPoint {
    return billboardOnMapCamera(this.mapMatrices(camera), this.size, point, height);
  }

  mapScaleAt(height = 0, camera: Camera = this.camera): number {
    const matrices = this.mapMatrices(camera);
    const depth = matrices.height - height;
    return depth > 1e-4 ? matrices.focal / depth : 0;
  }

  mapLabelScale(height: number, referenceZoom?: number, camera: Camera = this.camera): number {
    return mapLabelFactor(this.mapMatrices(camera), height, referenceZoom);
  }

  mapHeightForScreen(pixels: number, referenceZoom: number): number {
    return heightForScreen(this.mapMatrices(), pixels, referenceZoom);
  }

  mapSizeForScreen(pixels: number, height: number, referenceZoom: number): number {
    return sizeForScreen(this.mapMatrices(), pixels, height, referenceZoom);
  }

  at(ref: TimeRef): number {
    const start = resolveMarkerTime(ref, this.markers);
    this.recordTimeUse({ kind: 'at', ref, start });
    return start;
  }

  recordTimeUse(use: TimeRefUse): void {
    if (this.record) {
      this.timeUses.push(use);
    }
  }

  noteLabel(record: Omit<LabelRecord, 'time'>): void {
    if (this.record) {
      this.labels.push({ ...record, time: this.time });
    }
  }

  recordFootprint(footprint: LayoutFootprint): LayoutFootprint {
    this.layout.push(footprint);
    return footprint;
  }

  get hudLayout(): readonly LayoutFootprint[] {
    return this.layout.filter(isHudLayoutFootprint);
  }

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

  withTransform(transform: Transform, draw: () => void): void {
    this.ctx.save();
    applyTransformToContext(this.ctx, transform);
    this.spaceDepth++;
    try {
      draw();
    } finally {
      this.spaceDepth--;
      this.ctx.restore();
    }
  }

  screenSpace(draw: () => void): void {
    this.ctx.save();
    if (this.spaceDepth > 0) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    try {
      draw();
    } finally {
      this.ctx.restore();
    }
  }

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

  withBlend(mode: GlobalCompositeOperation, draw: () => void): void {
    this.ctx.save();
    this.ctx.globalCompositeOperation = mode;
    try {
      draw();
    } finally {
      this.ctx.restore();
    }
  }

  gradient(options: GradientOptions = {}): void {
    drawGradient(this, options);
  }

  vignette(options: VignetteOptions = {}): void {
    drawVignette(this, options);
  }

  grain(options: GrainOptions = {}): void {
    drawGrain(this, options);
  }

  backdrop(options: BackdropOptions = {}): void {
    drawBackdrop(this, options);
  }

  glow(options: GlowOptions, draw: (frame: Frame) => void): void {
    drawGlow(this, options, draw);
  }

  mask(options: MaskOptions, draw: (frame: Frame) => void): void {
    drawMasked(this, options, draw);
  }

  withCamera(camera: Camera, draw: () => void): void {
    const previous = this.camera;
    this.ctx.save();
    this.camera = camera;
    applyCamera(this.ctx, camera, this.size);
    this.spaceDepth++;
    try {
      draw();
    } finally {
      this.spaceDepth--;
      this.camera = previous;
      this.ctx.restore();
    }
  }

  worldToScreen(point: Vec2, camera: Camera = this.camera): Vec2 {
    return worldToScreen(point, camera, this.size);
  }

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

  withCamera3d(camera: Camera3D, draw: () => void): void {
    const previous = this.camera3d;
    this.camera3d = camera;
    try {
      draw();
    } finally {
      this.camera3d = previous;
    }
  }

  toScreen3d(point: [number, number, number], camera: Camera3D = this.camera3d): Projection3D {
    return project3D(point, camera, this.size);
  }

  screen3d(location: LonLat, elevation = 0, camera: Camera3D = this.camera3d): Projection3D {
    return project3D(locationToWorld3D(location, elevation), camera, this.size);
  }

  scale3d(location: LonLat, elevation = 0, camera: Camera3D = this.camera3d): number {
    return locationScale3D(location, elevation, camera, this.size);
  }

  toScale3d(point: [number, number, number], camera: Camera3D = this.camera3d): number {
    return projectScale3D(point, camera, this.size);
  }

  camera3dAt(keys: Camera3DTimedKey[], ease?: Easing): Camera3D {
    return camera3DKeyframes(
      this.time,
      resolveCamera3DTimedKeys(keys, this.markers),
      ease,
      this.size,
    );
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

  dots(options: DotCloudOptions): void {
    drawDotCloud(this.ctx, options, this.theme.foreground);
  }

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

  measureTextInk(text: string, style: Text = {}): TextInkMetrics {
    return measureTextInk(this.ctx, text, {
      fontFamily: this.theme.fontSans,
      ...resolveTextStyle(style),
    });
  }

  measureFitBox(content: FitBoxContent, options: FitBoxOptions = {}): FitBoxLayout {
    return measureFitBox(this, content, options);
  }

  fitBox(at: Vec2, content: FitBoxContent, options: FitBoxOptions = {}): FitBoxLayout {
    return drawFitBox(this, at, content, options);
  }

  plate(rect: RectLike, options: PlateOptions = {}, draw?: () => void): void {
    drawPlate(this, rect, options, draw);
  }

  placeLabel(
    at: Vec2,
    label: StopLabel,
    options: PlaceLabelOptions = {},
  ): LabelRecord['rect'] | undefined {
    return drawPlaceLabel(this, at, label, options);
  }

  credit(...items: (AttributionItem | AttributedSource)[]): void {
    if (!this.creditSink.enabled) {
      return;
    }
    for (const entry of collectAttribution(items)) {
      pushUnique(this.creditSink.entries, entry);
    }
  }

  get credits(): readonly Attribution[] {
    return this.creditSink.entries.filter(
      (entry) => !this.creditSink.drawn.some((drawn) => sameCredit(drawn, entry)),
    );
  }

  drawCredits(options?: AttributionOptions): LayoutFootprint | undefined {
    const entries = [...this.credits];
    if (entries.length === 0) {
      return undefined;
    }
    const rect = drawAttribution(this, options === undefined ? entries : [...entries, options]);
    for (const entry of entries) {
      pushUnique(this.creditSink.drawn, entry);
    }
    return rect === undefined ? undefined : { ...rect, role: 'credit' };
  }

  attribution(...items: AttributionItem[]): void {
    const rect = drawAttribution(this, items);
    if (rect !== undefined) {
      this.recordFootprint({ ...rect, role: 'credit' });
    }
    for (const entry of collectAttribution(items)) {
      pushUnique(this.creditSink.drawn, entry);
    }
  }

  image(image: CanvasImageSource, [x, y]: Vec2, size?: Size): void {
    if (size) {
      this.ctx.drawImage(image, x, y, size.width, size.height);
    } else {
      this.ctx.drawImage(image, x, y);
    }
  }

  worldImage(image: CanvasImageSource, at: Vec2, size?: Size, camera: Camera = this.camera): void {
    const previous = this.camera;
    this.ctx.save();
    this.camera = camera;
    this.spaceDepth++;
    try {
      if (cameraNeedsPrecision(camera)) {
        const origin = cameraOrigin(camera);
        applyCameraOrigin(this.ctx, camera, this.size, origin);
        this.image(image, [at[0] - origin[0], at[1] - origin[1]], size);
      } else {
        applyCamera(this.ctx, camera, this.size);
        this.image(image, at, size);
      }
    } finally {
      this.spaceDepth--;
      this.camera = previous;
      this.ctx.restore();
    }
  }

  raster(image: LoadedRaster, options: RasterDrawOptions = {}): void {
    drawRaster(this, image, options);
  }

  tween(start: TimeRef, duration: number, ease?: Easing): number {
    const at = this.timeOf(start);
    this.recordTimeUse({ kind: 'tween', ref: start, start: at, end: at + duration });
    return tween(this.time, at, duration, ease ?? MOTION_EASE);
  }

  stagger(index: number, start: TimeRef, step: number, duration: number, ease?: Easing): number;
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

  pulse(period: number, offset = 0): number {
    return ((((this.time + offset) % period) + period) % period) / period;
  }

  fade(options: RevealOptions): number;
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

  geo(data: GeoJSON, style: GeoJSONStyle = {}): void {
    this.creditIfAttributed(data);
    drawGeoJSON(this, data, style);
  }

  osm(data: GeoJSONFeatureCollection, options: OsmOptions = {}): void {
    this.creditIfAttributed(data);
    drawOsm(this, data, options);
  }

  points(locations: readonly LonLat[], options: PointsOptions = {}): Vec2[] {
    this.creditIfAttributed(locations);
    return drawPoints(this, locations, options);
  }

  grid(options: GraticuleOptions = {}): void {
    drawGraticule(this, options);
  }

  screen(location: LonLat, camera: Camera = this.camera): Vec2 {
    return locationToScreen(location, this, camera);
  }

  route(points: LonLat[], options: Omit<RouteOptions, 'points'> = {}): void {
    this.creditIfAttributed(points);
    drawRoute(this, { ...options, points });
  }

  marker(
    location: LonLat,
    label?: string | MarkerOptions,
    options: Omit<MarkerOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawMarker(this, { ...full, location });
  }

  callout(at: Vec2, text: string, options: Omit<CalloutOptions, 'at' | 'text'> = {}): void {
    drawCallout(this, { ...options, at, text });
  }

  chip(text: string, options: ChipOptions = {}): void {
    drawChip(this, text, options);
  }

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

  groundLabels(labels: readonly GroundLabel[], options: GroundLabelsOptions = {}): void {
    drawGroundLabels(this, labels, options);
  }

  pin(
    location: LonLat,
    label?: string | PinOptions,
    options: Omit<PinOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawPin(this, { ...full, location });
  }

  track(points: LonLat[], options: Omit<TrackOptions, 'points'> = {}): Vec2[] {
    this.creditIfAttributed(points);
    return drawTrack(this, { ...options, points });
  }

  station(
    location: LonLat,
    label?: string | StationOptions,
    options: Omit<StationOptions, 'location' | 'label'> = {},
  ): Vec2 {
    const full = typeof label === 'string' ? { ...options, label } : (label ?? options);
    return drawStation(this, { ...full, location });
  }

  train(
    points: LonLat[],
    progress: number,
    options: Omit<TrainOptions, 'points' | 'progress'> = {},
  ): Vec2 | undefined {
    return drawTrain(this, { ...options, points, progress });
  }

  arrival(points: LonLat[], options: Omit<ArrivalOptions, 'points'>): Vec2 {
    return drawArrival(this, { ...options, points });
  }

  bus(location: LonLat, options: Omit<BusOptions, 'location'> = {}): Vec2 {
    return drawBus(this, { ...options, location });
  }

  busStop(location: LonLat, options: Omit<BusOptions, 'location'> = {}): Vec2 {
    return drawBusStop(this, { ...options, location });
  }

  journey(leg: JourneyLeg, options?: JourneyLayerOptions): JourneyResult;
  journey(legs: readonly JourneyLeg[], options?: JourneyLayerOptions): JourneyResult;
  journey(options: JourneyOptions): JourneyResult;
  journey(legOrLegsOrOptions: JourneyInput, options: JourneyLayerOptions = {}): JourneyResult {
    return drawJourney(this, normalizeJourneySpec(legOrLegsOrOptions, options));
  }

  prism(options: PrismOptions): void {
    drawPrism(this, options);
  }

  extrude(data: GeoJSON, options: ExtrudeOptions = {}): void {
    drawExtrude(this, data, options);
  }

  geology(data: GeoJSON, options: GeologyOptions): void {
    this.creditIfAttributed(data);
    drawGeology(this, data, options);
  }

  bokeh(options: BokehOptions, draw: (scene: Frame) => void): void {
    drawBokeh(this, options, draw);
  }
}
