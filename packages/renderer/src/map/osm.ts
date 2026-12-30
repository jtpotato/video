/** @layout OSM layer styles, basemap drawing, and screen-space point lists */

import { clamp01 } from '../core/animation.ts';
import type { Bounds, Camera, Size, Vec2 } from '../core/camera.ts';
import { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import {
  attachSources,
  type AttributedSource,
  type AttributionItem,
  isAttributed,
  type SourcedDraw,
} from '../draw/attribution.ts';
import { dataId } from '../draw/cache.ts';
import { drawCachedLayer } from '../draw/layer-cache.ts';
import type { ShapeStyle } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import {
  drawGeoJSON,
  type GeoJSON,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  type GeoJSONGeometry,
  type GeoJSONLod,
} from './geojson.ts';
import { locationToScreen } from './overlay.ts';
import {
  bboxViewportCoverage,
  type GeoBounds,
  type LonLat,
  lonLatToBounds,
  lonLatToWorld,
  visibleLonSpan,
  WORLD_SIZE,
  worldToLonLat,
} from './projection.ts';

/** Fixed OSM basemap layer taxonomy shared by the fetcher and `f.osm`. */
export const OSM_LAYERS = [
  'ocean',
  'green',
  'water',
  'building',
  'road_major',
  'road_minor',
  'road_path',
  'rail',
] as const;

/** One of the fixed OSM basemap layer names. */
export type OsmLayer = (typeof OSM_LAYERS)[number];
/** Built-in basemap palette variant: `'dark'` or `'light'`. */
export type OsmVariant = 'dark' | 'light';

/** Built-in zoom-aware level-of-detail defaults for `f.osm()`. */
export const OSM_LOD: GeoJSONLod = {
  layerMinSize: {
    building: 1.2,
    road_minor: 2.5,
    road_path: 2.5,
    rail: 2.5,
  },
};

/** Built-in basemap palettes: dark for night maps, light for a warm paper print look. */
export const OSM_STYLES: Record<OsmVariant, Record<OsmLayer, ShapeStyle>> = {
  dark: {
    ocean: { fill: '#10263a' },
    green: { fill: '#13352d' },
    water: { stroke: '#2276a6', lineWidth: 2.5, alpha: 0.9 },
    building: { fill: '#1a3048', alpha: 0.8 },
    road_major: { stroke: '#5c7ea3', lineWidth: 4.5, alpha: 0.9 },
    road_minor: { stroke: '#355170', lineWidth: 2.2, alpha: 0.8 },
    road_path: { stroke: '#2a425c', lineWidth: 1.2, alpha: 0.6 },
    rail: { stroke: '#3f5f82', lineWidth: 1.6, alpha: 0.7 },
  },
  light: {
    ocean: { fill: '#d8e4ec' },
    green: { fill: '#dbe7d5' },
    water: { fill: '#d8e4ec', stroke: '#a9c6d8', lineWidth: 2.2, alpha: 1 },
    building: { fill: '#e6e3dc', alpha: 1 },
    road_major: { stroke: '#ffffff', lineWidth: 5, alpha: 1 },
    road_minor: { stroke: '#ffffff', lineWidth: 2.2, alpha: 0.9 },
    road_path: { stroke: '#d8d3c8', lineWidth: 1.2, alpha: 0.9 },
    rail: { stroke: '#b0aa9f', lineWidth: 1.6, alpha: 0.9 },
  },
};

const GEOMETRY_TYPES = new Set([
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isGeometry(value: unknown): value is GeoJSONGeometry {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false;
  }
  if (value.type === 'GeometryCollection') {
    if (!Array.isArray(value.geometries)) {
      return false;
    }
    for (const child of value.geometries) {
      if (!isGeometry(child)) {
        return false;
      }
    }
    return true;
  }
  return GEOMETRY_TYPES.has(value.type) && Array.isArray(value.coordinates);
}

function isFeature(value: unknown): value is GeoJSONFeature {
  return (
    isRecord(value) &&
    value.type === 'Feature' &&
    (value.geometry === null || isGeometry(value.geometry))
  );
}

function isFeatureArray(value: unknown): value is GeoJSONFeature[] {
  if (!Array.isArray(value)) {
    return false;
  }
  for (const entry of value) {
    if (!isFeature(entry)) {
      return false;
    }
  }
  return true;
}

/**
 * Validate imported JSON as GeoJSON, throwing a clear error instead of casting.
 *
 * @param data Imported JSON value to validate.
 */
export function asGeoJSON(data: unknown): GeoJSON {
  if (!isRecord(data) || typeof data.type !== 'string') {
    throw new Error('Expected GeoJSON: an object with a "type" field');
  }
  if (data.type === 'FeatureCollection') {
    if (!isFeatureArray(data.features)) {
      throw new Error('Invalid GeoJSON FeatureCollection: "features" must be an array of Features');
    }
    return data as GeoJSON;
  }
  if (data.type === 'Feature') {
    if (!isFeature(data)) {
      throw new Error('Invalid GeoJSON Feature: expected a valid "geometry"');
    }
    return data;
  }
  if (isGeometry(data)) {
    return data;
  }
  throw new Error(`Unsupported GeoJSON type "${data.type}"`);
}

/** Options for `drawOsm()` / `f.osm()`. */
export interface OsmOptions {
  /**
   * Built-in palette. When omitted, uses `frame.theme.mapVariant` and merges
   * `frame.theme.mapStyles` under `styles`. Passing an explicit `variant` opts out of
   * theme map styles: palette = `OSM_STYLES[variant]` + `options.styles` only.
   */
  variant?: OsmVariant;
  /** Only draw these layers (default: all known layers). */
  layers?: readonly OsmLayer[];
  /** Per-layer style overrides merged over theme map styles (when variant omitted), then the palette. */
  styles?: Partial<Record<OsmLayer, ShapeStyle>>;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Skip features outside the visible viewport plus margin (default true). */
  cull?: boolean;
  /** Extra screen-pixel culling margin beyond stroke and shadow extents (default 2). */
  cullMargin?: number;
  /** Zoom-aware LOD overrides merged over `OSM_LOD`; `false` disables LOD. */
  lod?: GeoJSONLod | false;
  /** Opacity multiplier 0..1 applied around drawing (default 1). */
  alpha?: number;
}

function isOsmLayer(layer: unknown): layer is OsmLayer {
  return typeof layer === 'string' && (OSM_LAYERS as readonly string[]).includes(layer);
}

function osmFeatureStyle(
  feature: GeoJSONFeature,
  palette: Record<OsmLayer, ShapeStyle>,
  options: OsmOptions,
): ShapeStyle | undefined {
  const layer = feature.properties?.layer;
  if (!isOsmLayer(layer)) {
    return undefined;
  }
  if (options.layers && !options.layers.includes(layer)) {
    return undefined;
  }
  const base = palette[layer];
  const override = options.styles?.[layer];
  return override ? { ...base, ...override } : base;
}

type FeatureStyleFn = (feature: GeoJSONFeature) => ShapeStyle | undefined;

const validatedOsm = new WeakMap<object, GeoJSON>();
const osmFeatureStyles = new WeakMap<object, Map<string, FeatureStyleFn>>();

function osmGeoJSON(data: unknown): GeoJSON {
  if (typeof data !== 'object' || data === null) {
    return asGeoJSON(data);
  }
  const cached = validatedOsm.get(data);
  if (cached) {
    return cached;
  }
  const geo = asGeoJSON(data);
  validatedOsm.set(data, geo);
  return geo;
}

function mergeLod(base: GeoJSONLod, override: GeoJSONLod): GeoJSONLod {
  return {
    minFeatureSize: override.minFeatureSize ?? base.minFeatureSize,
    layerMinSize: { ...base.layerMinSize, ...override.layerMinSize },
    layerZooms: { ...base.layerZooms, ...override.layerZooms },
  };
}

function osmLod(options: OsmOptions): GeoJSONLod | undefined {
  if (options.lod === false) {
    return undefined;
  }
  return mergeLod(OSM_LOD, options.lod ?? {});
}

const stylesKeys = new WeakMap<object, string>();

function stylesKey(styles: OsmOptions['styles']): string | null {
  if (!styles) {
    return null;
  }
  const cached = stylesKeys.get(styles);
  if (cached !== undefined) {
    return cached;
  }
  const key = JSON.stringify(styles);
  stylesKeys.set(styles, key);
  return key;
}

function osmOptionsKey(options: OsmOptions): string {
  return JSON.stringify([
    options.variant ?? 'dark',
    options.layers ?? null,
    stylesKey(options.styles),
    options.cull ?? true,
    options.cullMargin ?? null,
    osmLod(options) ?? null,
  ]);
}

function copyOsmOptions(options: OsmOptions): OsmOptions {
  const styles = options.styles
    ? Object.fromEntries(
        Object.entries(options.styles).map(([layer, style]) => [layer, { ...style }]),
      )
    : undefined;
  return {
    variant: options.variant,
    layers: options.layers ? [...options.layers] : undefined,
    styles: styles as OsmOptions['styles'],
  };
}

function cachedOsmFeatureStyle(
  data: object,
  palette: Record<OsmLayer, ShapeStyle>,
  options: OsmOptions,
  key: string,
): FeatureStyleFn {
  let byKey = osmFeatureStyles.get(data);
  if (!byKey) {
    byKey = new Map();
    osmFeatureStyles.set(data, byKey);
  }
  const existing = byKey.get(key);
  if (existing) {
    return existing;
  }
  const normalized = copyOsmOptions(options);
  const style = (feature: GeoJSONFeature) => osmFeatureStyle(feature, palette, normalized);
  byKey.set(key, style);
  return style;
}

function mergeOsmStyles(
  themeStyles: OsmOptions['styles'],
  optionsStyles: OsmOptions['styles'],
): OsmOptions['styles'] {
  if (!themeStyles) {
    return optionsStyles;
  }
  if (!optionsStyles) {
    return themeStyles;
  }
  const merged: Partial<Record<OsmLayer, ShapeStyle>> = {};
  for (const layer of OSM_LAYERS) {
    const base = themeStyles[layer];
    const override = optionsStyles[layer];
    if (base || override) {
      merged[layer] = { ...base, ...override };
    }
  }
  return merged;
}

function resolveOsmOptions(frame: Frame, options: OsmOptions): OsmOptions {
  const variant = options.variant ?? frame.theme.mapVariant;
  const themeStyles = options.variant === undefined ? frame.theme.mapStyles : undefined;
  return {
    ...options,
    variant,
    styles: mergeOsmStyles(themeStyles, options.styles),
  };
}

function drawOsmLayer(frame: Frame, geo: GeoJSON, options: OsmOptions): void {
  const resolved = resolveOsmOptions(frame, options);
  const variant = resolved.variant ?? 'dark';
  const palette = OSM_STYLES[variant];
  const optionsKey = osmOptionsKey(resolved);
  const featureStyle = cachedOsmFeatureStyle(geo, palette, resolved, optionsKey);
  const camera = resolved.camera ?? frame.camera;
  const lod = osmLod(resolved);
  const key = `osm|${dataId(geo)}|${optionsKey}`;
  const draw = (layer: Frame) =>
    drawGeoJSON(layer, geo, {
      camera,
      featureStyle,
      cull: resolved.cull,
      cullMargin: resolved.cullMargin,
      lod,
    });
  if (drawCachedLayer(frame, key, { camera, track: true }, draw)) {
    return;
  }
  draw(frame);
}

/**
 * Draw a layer-tagged OSM FeatureCollection with theme defaults and built-in styles.
 *
 * When `options.variant` is omitted, uses `frame.theme.mapVariant` and merges
 * `frame.theme.mapStyles` under `options.styles`; an explicit variant opts out of theme
 * map styles. Attributed data is credited automatically.
 *
 * @param frame Current frame.
 * @param data OSM FeatureCollection JSON (validated with `asGeoJSON()`).
 * @param options Palette, layer filter, per-layer style overrides, and opacity.
 */
export function drawOsm(
  frame: Frame,
  data: GeoJSONFeatureCollection,
  options: OsmOptions = {},
): void {
  const alpha = options.alpha ?? 1;
  if (alpha <= 0) {
    return;
  }
  const geo = osmGeoJSON(data);
  if (isAttributed(data)) {
    frame.credit(data);
  }
  if (alpha >= 1) {
    drawOsmLayer(frame, geo, options);
    return;
  }
  frame.withAlpha(alpha, () => drawOsmLayer(frame, geo, options));
}

/** A static raster of an OSM basemap, positioned in world space. */
export interface BakedOsmBasemap {
  /** Rasterized basemap canvas. */
  image: CanvasImageSource;
  /** World-space top-left corner where the raster starts. */
  at: Vec2;
  /** World-space size the raster covers. */
  size: Size;
  /** Raster pixel dimensions (before world-space scaling). */
  pixelSize: Size;
  /** Display zoom the raster is sized for; strokes and LOD match live drawing at this zoom. */
  targetZoom: number;
  /** Raster pixels per screen pixel at `targetZoom` (actual oversampling factor). */
  oversample: number;
}

/** Options for `bakeOsmBasemap()` and `createBakedBasemap()`. */
export interface BakeOsmOptions extends OsmOptions {
  /** Viewport the raster is sized for (default 1920×1080). */
  viewport?: Size;
  /**
   * Visible geographic span the raster is sized for, in degrees: a longitude span
   * (like `visibleLonSpan()`/`cameraForSpan()`), or `[lonSpan, latSpan]` fitted inside
   * `viewport`. Derives `targetZoom` and, when `width` is omitted, the raster width.
   * When both `span` and `width` are omitted, the bbox is fitted across the viewport width.
   */
  span?: number | readonly [number, number];
  /** Raster pixel density multiplier relative to the target viewport (default 2). */
  oversample?: number;
  /**
   * Feather the baked raster's edges to transparent over this fraction of its width and
   * height (0..0.5, default 0 = hard edge). Softens the raster's rectangular boundary so
   * a basemap whose extent is visible on screen blends into the layers underneath.
   */
  edgeFade?: number;
  /**
   * Fill the baked raster with this color before drawing OSM layers (e.g. the theme's
   * land color). The fill fades with `edgeFade`; the live fallback fills the bbox too.
   */
  background?: string;
  /** Explicit raster width in pixels; overrides the span-derived width. */
  width?: number;
  /**
   * Explicit display zoom for stroke and LOD scaling (default: derived from `span`,
   * or the bake zoom when only `width` is given).
   */
  targetZoom?: number;
}

const DEFAULT_BAKE_VIEWPORT: Size = { width: 1920, height: 1080 };
const DEFAULT_BAKE_OVERSAMPLE = 2;
const MISSING_PLATFORM_MESSAGE =
  'Baked OSM basemap needs an offscreen canvas: register a canvas platform (registerCanvasPlatform()) in headless hosts, or draw live with f.osm()';

function positiveNumber(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a positive number`);
  }
  return value;
}

function resolveBakeViewport(viewport: Size | undefined): Size {
  const resolved = viewport ?? DEFAULT_BAKE_VIEWPORT;
  return {
    width: positiveNumber(resolved.width, 'viewport.width'),
    height: positiveNumber(resolved.height, 'viewport.height'),
  };
}

function spanZoom(
  span: number | readonly [number, number],
  viewport: Size,
  bounds: Bounds,
): number {
  if (typeof span === 'number') {
    return viewport.width / ((positiveNumber(span, 'span') / 360) * WORLD_SIZE);
  }
  const [lonSpan, latSpan] = span;
  positiveNumber(lonSpan, 'span[0]');
  positiveNumber(latSpan, 'span[1]');
  const center = worldToLonLat([(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2]);
  const top = lonLatToWorld([center[0], center[1] + latSpan / 2])[1];
  const bottom = lonLatToWorld([center[0], center[1] - latSpan / 2])[1];
  const zoomX = viewport.width / ((lonSpan / 360) * WORLD_SIZE);
  const zoomY = viewport.height / Math.max(1e-9, Math.abs(bottom - top));
  return Math.min(zoomX, zoomY);
}

function resolveTargetZoom(options: BakeOsmOptions, viewport: Size, bounds: Bounds): number {
  if (options.targetZoom !== undefined) {
    return positiveNumber(options.targetZoom, 'targetZoom');
  }
  const worldWidth = bounds.maxX - bounds.minX;
  if (options.span !== undefined) {
    return spanZoom(options.span, viewport, bounds);
  }
  if (options.width !== undefined) {
    return positiveNumber(options.width, 'width') / worldWidth;
  }
  return viewport.width / worldWidth;
}

function resolveRasterWidth(
  options: BakeOsmOptions,
  bounds: Bounds,
  targetZoom: number,
  oversample: number,
): number {
  if (options.width !== undefined) {
    return Math.max(1, Math.round(positiveNumber(options.width, 'width')));
  }
  const worldWidth = bounds.maxX - bounds.minX;
  return Math.max(1, Math.ceil(worldWidth * targetZoom * oversample));
}

function resolveEdgeFade(fade: number | undefined): number {
  if (fade === undefined) {
    return 0;
  }
  if (!Number.isFinite(fade) || fade < 0 || fade > 0.5) {
    throw new Error('edgeFade must be a number between 0 and 0.5');
  }
  return fade;
}

function edgeFadeGradient(
  ctx: CanvasRenderingContext2D,
  size: Size,
  fade: number,
  horizontal: boolean,
): CanvasGradient | undefined {
  if (typeof ctx.createLinearGradient !== 'function') {
    return undefined;
  }
  const length = horizontal ? size.width : size.height;
  const gradient = horizontal
    ? ctx.createLinearGradient(0, 0, length, 0)
    : ctx.createLinearGradient(0, 0, 0, length);
  if (!gradient || typeof gradient.addColorStop !== 'function') {
    return undefined;
  }
  const edge = Math.max(1, Math.round(length * fade)) / length;
  const stop = Math.min(0.5, edge);
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(stop, 'rgba(0,0,0,1)');
  gradient.addColorStop(1 - stop, 'rgba(0,0,0,1)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  return gradient;
}

function applyEdgeFade(surface: OffscreenSurface, size: Size, fade: number): void {
  if (fade <= 0) {
    return;
  }
  const { ctx } = surface;
  const horizontal = edgeFadeGradient(ctx, size, fade, true);
  const vertical = edgeFadeGradient(ctx, size, fade, false);
  if (!horizontal || !vertical) {
    return;
  }
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = horizontal;
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.fillStyle = vertical;
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.restore();
}

function bakeBounds(bbox: GeoBounds): Bounds {
  const bounds = lonLatToBounds(bbox);
  if (bounds.maxX <= bounds.minX || bounds.maxY <= bounds.minY) {
    throw new Error('bakeOsmBasemap() needs a non-empty bbox');
  }
  return bounds;
}

function scaledStrokeStyle(style: ShapeStyle, scale: number): ShapeStyle {
  if (scale === 1) {
    return style;
  }
  const width = style.lineWidth ?? style.width;
  return width === undefined ? style : { ...style, lineWidth: width * scale };
}

function scaledFeatureStyle(base: FeatureStyleFn, scale: number): FeatureStyleFn {
  if (scale === 1) {
    return base;
  }
  return (feature) => {
    const style = base(feature);
    return style ? scaledStrokeStyle(style, scale) : style;
  };
}

function bakeCamera(bounds: Bounds, zoom: number): Camera {
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
    zoom,
    rotation: 0,
  };
}

interface BakedOsmDraw {
  surface: OffscreenSurface;
  size: Size;
  geo: GeoJSON;
  camera: Camera;
  featureStyle: FeatureStyleFn;
  lod: GeoJSONLod | undefined;
}

function drawBakedOsm(draw: BakedOsmDraw): void {
  const frame = new Frame(draw.surface.ctx, {
    width: draw.size.width,
    height: draw.size.height,
    time: 0,
    camera: draw.camera,
  });
  drawGeoJSON(frame, draw.geo, {
    camera: draw.camera,
    featureStyle: draw.featureStyle,
    cull: false,
    lod: draw.lod,
  });
}

interface BakedPaint {
  surface: OffscreenSurface;
  size: Size;
  geo: GeoJSON;
  bounds: Bounds;
  bakeZoom: number;
  targetZoom: number;
  options: BakeOsmOptions;
}

function paintBakedOsm(paint: BakedPaint): void {
  const { surface, size, geo, bounds, bakeZoom, targetZoom, options } = paint;
  if (options.background) {
    surface.ctx.fillStyle = options.background;
    surface.ctx.fillRect(0, 0, size.width, size.height);
  }
  const strokeScale = bakeZoom / targetZoom;
  const palette = OSM_STYLES[options.variant ?? 'dark'];
  const baseStyle = cachedOsmFeatureStyle(geo, palette, options, osmOptionsKey(options));
  drawBakedOsm({
    surface,
    size,
    geo,
    camera: bakeCamera(bounds, bakeZoom),
    featureStyle: scaledFeatureStyle(baseStyle, strokeScale),
    lod: bakeLod(options, strokeScale),
  });
  applyEdgeFade(surface, size, resolveEdgeFade(options.edgeFade));
}

/**
 * Rasterize an OSM basemap once into an offscreen canvas, positioned in world space.
 *
 * Size the raster from the visible map view with `span` and `viewport` (or pass an
 * explicit `width`). Stroke widths and LOD are pre-scaled so the raster matches live
 * `f.osm()` drawing at `targetZoom`; `oversample` increases raster pixel density for
 * crisp downscaling without changing world-space placement. Optional `background` fills
 * the raster before drawing layers and `edgeFade` feathers the raster edges to transparent.
 *
 * Draw the result in world space with `f.worldImage(baked.image, baked.at, baked.size)`.
 * For lazy, memoized baking with missing-platform reporting use `createBakedBasemap()`.
 *
 * @param bbox Geographic bounds as `{ west, south, east, north }` or `[west, south, east, north]`.
 * @param data OSM FeatureCollection JSON (validated with `asGeoJSON()`).
 * @param options Palette, layers, styles, sizing, background fill, edge fade, and explicit width/targetZoom.
 * @returns The raster and its world-space placement, or `undefined` without offscreen canvas support.
 *
 * @example
 * ```ts
 * const baked = bakeOsmBasemap(bbox, data, {
 *   variant: 'light',
 *   span: 0.32,
 *   viewport: { width: 1920, height: 1080 },
 * });
 * if (baked) {
 *   frame.worldImage(baked.image, baked.at, baked.size);
 * }
 * ```
 */
export function bakeOsmBasemap(
  bbox: GeoBounds,
  data: GeoJSONFeatureCollection,
  options: BakeOsmOptions = {},
): BakedOsmBasemap | undefined {
  const geo = osmGeoJSON(data);
  const bounds = bakeBounds(bbox);
  const viewport = resolveBakeViewport(options.viewport);
  const oversample = positiveNumber(options.oversample ?? DEFAULT_BAKE_OVERSAMPLE, 'oversample');
  const targetZoom = resolveTargetZoom(options, viewport, bounds);
  const worldWidth = bounds.maxX - bounds.minX;
  const worldHeight = bounds.maxY - bounds.minY;
  const pixelWidth = resolveRasterWidth(options, bounds, targetZoom, oversample);
  const pixelHeight = Math.max(1, Math.round((pixelWidth * worldHeight) / worldWidth));
  const surface = createOffscreenSurface(pixelWidth, pixelHeight);
  if (!surface) {
    return undefined;
  }
  const size: Size = { width: pixelWidth, height: pixelHeight };
  const bakeZoom = pixelWidth / worldWidth;
  paintBakedOsm({ surface, size, geo, bounds, bakeZoom, targetZoom, options });
  return {
    image: surface.canvas as CanvasImageSource,
    at: [bounds.minX, bounds.minY],
    size: { width: worldWidth, height: worldHeight },
    pixelSize: size,
    targetZoom,
    oversample: bakeZoom / targetZoom,
  };
}

function scaleLodSizes(
  sizes: Record<string, number> | undefined,
  scale: number,
): Record<string, number> | undefined {
  if (!sizes) {
    return undefined;
  }
  return Object.fromEntries(Object.entries(sizes).map(([layer, size]) => [layer, size * scale]));
}

function scaleLodZooms(
  zooms: Record<string, { minZoom?: number; maxZoom?: number }> | undefined,
  scale: number,
): Record<string, { minZoom?: number; maxZoom?: number }> | undefined {
  if (!zooms) {
    return undefined;
  }
  return Object.fromEntries(
    Object.entries(zooms).map(([layer, range]) => [
      layer,
      {
        minZoom: range.minZoom === undefined ? undefined : range.minZoom * scale,
        maxZoom: range.maxZoom === undefined ? undefined : range.maxZoom * scale,
      },
    ]),
  );
}

function bakeLod(options: BakeOsmOptions, strokeScale: number): GeoJSONLod | undefined {
  const lod = osmLod(options);
  if (!lod || strokeScale === 1) {
    return lod;
  }
  return {
    minFeatureSize: lod.minFeatureSize === undefined ? undefined : lod.minFeatureSize * strokeScale,
    layerMinSize: scaleLodSizes(lod.layerMinSize, strokeScale),
    layerZooms: scaleLodZooms(lod.layerZooms, strokeScale),
  };
}

/** Options for `createBakedBasemap()`. */
export interface BakedBasemapOptions extends Omit<BakeOsmOptions, 'alpha'> {
  /** Opacity multiplier 0..1, or a per-frame function (default 1); values `<= 0` skip drawing. */
  alpha?: number | ((frame: Frame) => number);
  /**
   * Draw live with the same styles/options when the host has no offscreen canvas
   * (default `true`).
   */
  fallback?: boolean;
  /**
   * Missing-platform handling: `'warn'` logs one warning and falls back when enabled
   * (default), `'silent'` falls back without logging, `'throw'` throws instead of
   * falling back.
   */
  missingPlatform?: 'warn' | 'silent' | 'throw';
  /** Extra attribution entries/sources collected when this basemap draws. */
  attribution?: AttributionItem | readonly AttributionItem[];
}

/** A lazily baked, memoized OSM basemap positioned in world space; callable as a Draw layer. */
export interface BakedBasemap extends SourcedDraw {
  /** True once the raster has been baked successfully. */
  readonly baked: boolean;
  /** Bake on first call and return the memoized raster (`undefined` without an offscreen canvas). */
  get(): BakedOsmBasemap | undefined;
  /**
   * Draw the raster in world space (or the live fallback) at the configured alpha;
   * credits the data and returns `true` when anything drew, `false` when nothing
   * could draw (including `alpha <= 0`).
   *
   * @param frame Current frame.
   * @param camera Camera to draw with (default `frame.camera`).
   */
  draw(frame: Frame, camera?: Camera): boolean;
  /** Layer form: `render: [city]` or inside `f.withAlpha(alpha, () => city(f))`. */
  (frame: Frame): void;
  /** Attributed data/options sources drawn by this basemap (populated on draw). */
  readonly sources: readonly AttributedSource[];
}

interface MissingState {
  warned: boolean;
}

function reportMissingPlatform(
  mode: BakedBasemapOptions['missingPlatform'],
  state: MissingState,
): void {
  if (mode === 'throw') {
    throw new Error(MISSING_PLATFORM_MESSAGE);
  }
  if (mode === 'silent' || state.warned) {
    return;
  }
  state.warned = true;
  console.warn(MISSING_PLATFORM_MESSAGE);
}

function resolveBakedOptions(options: BakedBasemapOptions): {
  live: OsmOptions;
  bake: BakeOsmOptions;
} {
  const variant = options.variant ?? 'dark';
  const styles = options.styles;
  const live: OsmOptions = {
    variant,
    layers: options.layers,
    styles,
    cull: options.cull,
    cullMargin: options.cullMargin,
    lod: options.lod,
  };
  return {
    live,
    bake: {
      ...live,
      viewport: options.viewport,
      span: options.span,
      oversample: options.oversample,
      edgeFade: options.edgeFade,
      background: options.background,
      width: options.width,
      targetZoom: options.targetZoom,
    },
  };
}

function creditBaked(
  frame: Frame,
  data: GeoJSONFeatureCollection,
  attribution: BakedBasemapOptions['attribution'],
): void {
  if (isAttributed(data)) {
    frame.credit(data);
  }
  if (attribution !== undefined) {
    frame.credit(attribution as AttributionItem);
  }
}

function drawBakedRaster(
  frame: Frame,
  baked: BakedOsmBasemap,
  camera: Camera | undefined,
  alpha: number,
): void {
  const draw = (): void => frame.worldImage(baked.image, baked.at, baked.size, camera);
  if (alpha < 1) {
    frame.withAlpha(alpha, draw);
  } else {
    draw();
  }
}

function resolveBakedAlpha(alpha: BakedBasemapOptions['alpha'], frame: Frame): number {
  if (typeof alpha === 'function') {
    return alpha(frame);
  }
  return alpha ?? 1;
}

interface BakedDrawContext {
  bbox: GeoBounds;
  background?: string;
  data: GeoJSONFeatureCollection;
  live: OsmOptions;
  alpha: BakedBasemapOptions['alpha'];
  attribution: BakedBasemapOptions['attribution'];
  fallback: boolean;
  missingPlatform: BakedBasemapOptions['missingPlatform'];
  get: () => BakedOsmBasemap | undefined;
}

function drawBakedFallback(frame: Frame, context: BakedDrawContext, alpha: number): void {
  creditBaked(frame, context.data, context.attribution);
  const draw = (): void => {
    if (context.background) {
      frame.worldRect(context.bbox, context.background);
    }
    drawOsm(frame, context.data, context.live);
  };
  if (alpha < 1) {
    frame.withAlpha(alpha, draw);
  } else {
    draw();
  }
}

interface BakedContextInput {
  bbox: GeoBounds;
  data: GeoJSONFeatureCollection;
  options: BakedBasemapOptions;
  live: OsmOptions;
  get: () => BakedOsmBasemap | undefined;
}

function bakedDrawContext(input: BakedContextInput): BakedDrawContext {
  const { bbox, data, options, live, get } = input;
  return {
    bbox,
    background: options.background,
    data,
    live,
    alpha: options.alpha,
    attribution: options.attribution,
    fallback: options.fallback ?? true,
    missingPlatform: options.missingPlatform,
    get,
  };
}

function drawBakedBasemap(
  frame: Frame,
  camera: Camera | undefined,
  context: BakedDrawContext,
): boolean {
  const alpha = resolveBakedAlpha(context.alpha, frame);
  if (alpha <= 0) {
    return false;
  }
  const baked = context.get();
  if (baked) {
    creditBaked(frame, context.data, context.attribution);
    drawBakedRaster(frame, baked, camera, alpha);
    return true;
  }
  if (context.fallback && context.missingPlatform !== 'throw') {
    drawBakedFallback(frame, context, alpha);
    return true;
  }
  return false;
}

/**
 * Create a lazily baked, memoized basemap drawable. Sizes the raster from `viewport`
 * + `span` (or explicit `width`/`targetZoom`), resolves palette options once and uses
 * the same options for raster and live fallback, and credits `data` +
 * `options.attribution` on draw. `alpha` may be a number or a per-frame function
 * resolved on each draw for both the baked raster and the live fallback; values
 * `<= 0` skip drawing (and crediting).
 *
 * Call it as a layer (`render: [city]`) or with `city.draw(frame)`. When the host has
 * no offscreen canvas it falls back to live `f.osm()` drawing with identical options
 * (`fallback` defaults true); `missingPlatform` controls warning/throwing.
 *
 * @param bbox Geographic bounds (`BBox` tuple or `{ west, south, east, north }`).
 * @param data OSM FeatureCollection JSON (validated with `asGeoJSON()`).
 * @param options Palette, layers, styles, sizing, fallback, missing-platform, and attribution extras.
 *
 * @example
 * ```ts
 * const city = createBakedBasemap(bbox, data, {
 *   ...printMapKit().basemapOptions,
 *   span: 0.32,
 *   viewport: { width: 1920, height: 1080 },
 * });
 * // in render(frame):
 * city(f);
 * ```
 */
export function createBakedBasemap(
  bbox: GeoBounds,
  data: GeoJSONFeatureCollection,
  options: BakedBasemapOptions = {},
): BakedBasemap {
  const { live, bake } = resolveBakedOptions(options);
  let cached: BakedOsmBasemap | undefined;
  const state: MissingState = { warned: false };
  const get = (): BakedOsmBasemap | undefined => {
    if (cached) {
      return cached;
    }
    cached = bakeOsmBasemap(bbox, data, bake);
    if (!cached) {
      reportMissingPlatform(options.missingPlatform, state);
    }
    return cached;
  };
  const context = bakedDrawContext({ bbox, data, options, live, get });
  const draw = (frame: Frame, camera?: Camera): boolean => drawBakedBasemap(frame, camera, context);
  const layer = ((frame: Frame): void => {
    draw(frame);
  }) as BakedBasemap;
  Object.assign(layer, { get, draw });
  Object.defineProperty(layer, 'baked', {
    get: () => cached !== undefined,
    enumerable: false,
  });
  return attachSources(layer, [data, options.attribution]);
}

/** Visible-lon-span fade range for one baked basemap scale. */
export interface BasemapScaleFade {
  /** Visible longitude span (degrees) where the scale is fully opaque; smaller spans stay at 1. */
  from: number;
  /** Visible longitude span (degrees) where the scale is fully transparent; larger spans stay at 0. */
  to: number;
}

/** One baked scale (close-up or overview) of a multi-scale basemap place. */
export interface BasemapScale {
  /** Geographic bounds of the baked raster (`BBox` tuple or `{ west, south, east, north }`). */
  bbox: GeoBounds;
  /** OSM FeatureCollection JSON for this scale (validated when baked). */
  data: GeoJSONFeatureCollection;
  /** Visible lon span (degrees) the raster is sized for (see `BakeOsmOptions.span`). */
  span: number;
  /** Only draw these OSM layers (default: all layers). */
  layers?: readonly OsmLayer[];
  /** Raster pixel density multiplier relative to the target viewport. */
  oversample?: number;
  /** Fade out as the visible lon span grows past this range (default: always opaque). */
  fade?: BasemapScaleFade;
  /**
   * Fill baked under transparent raster pixels: a color, a per-frame resolver, or
   * `false` for no fill. Defaults to the shared `background`, else `frame.theme.land`.
   */
  underlay?: string | ((frame: Frame) => string) | false;
}

/** One place (city, region, …) with its ordered baked scales. */
export interface BasemapPlace<K extends string = string> {
  /** Place key returned by `select()` (unique across places). */
  key: K;
  /** Scales drawn bottom to top, for example `[region, detail]`. */
  scales: readonly BasemapScale[];
}

/** Shared baked-basemap options applied to every scale of a `multiScaleBasemap()`. */
export type MultiScaleBasemapShared = Omit<
  BakedBasemapOptions,
  'alpha' | 'layers' | 'oversample' | 'span' | 'viewport'
>;

/** Options for `multiScaleBasemap()`. */
export interface MultiScaleBasemapOptions<K extends string = string> {
  /** Places that can be active (non-empty, unique keys). */
  places: readonly BasemapPlace<K>[];
  /**
   * Active place key each frame; defaults to the place whose first scale bbox center
   * is nearest the camera center.
   */
  select?: (frame: Frame) => K;
  /** Viewport the rasters are sized for (default 1920×1080). */
  viewport?: Size;
  /**
   * Palette, styles, edge fade, background, fallback, missing-platform, and
   * attribution options shared by every scale.
   */
  basemap?: MultiScaleBasemapShared;
  /**
   * Viewport-coverage fade threshold for every scale: a scale fades out as its bbox
   * covers less than this fraction of the viewport (default 0.35; `false` disables).
   */
  coverageFade?: number | false;
}

/** Callable multi-scale baked-basemap layer; draws the active place's scales in order. */
export interface MultiScaleBasemap<K extends string = string> extends SourcedDraw {
  /**
   * Draw the active place's scales bottom to top at their per-frame alpha, crediting
   * the drawn data; returns `true` when any scale drew.
   *
   * @param frame Current frame.
   */
  draw(frame: Frame): boolean;
  /** Layer form: `render: [basemap]`. */
  (frame: Frame): void;
  /**
   * Active place key for `frame` (from `select()`, else nearest to the camera center).
   *
   * @param frame Current frame.
   */
  placeAt(frame: Frame): K;
  /**
   * Effective opacity (0..1) of scale `scaleIndex` of the active place at `frame`:
   * the visible-span fade multiplied by the viewport-coverage fade.
   *
   * @param frame Current frame.
   * @param scaleIndex Scale index within the active place (default 0, the bottom scale).
   */
  scaleAlpha(frame: Frame, scaleIndex?: number): number;
  /** Attributed data/options sources drawn by this layer. */
  readonly sources: readonly AttributedSource[];
}

const DEFAULT_COVERAGE_FADE = 0.35;

interface ScaleState {
  scale: BasemapScale;
  basemap?: BakedBasemap;
}

interface PlaceState<K extends string> {
  key: K;
  scales: ScaleState[];
  center: Vec2;
}

interface CompositorState<K extends string> {
  places: readonly PlaceState<K>[];
  select?: (frame: Frame) => K;
  shared: MultiScaleBasemapShared | undefined;
  viewport: Size | undefined;
  coverageStart: number | false;
}

function validateFade(fade: BasemapScaleFade, label: string): void {
  if (
    !Number.isFinite(fade.from) ||
    !Number.isFinite(fade.to) ||
    fade.from < 0 ||
    fade.to <= fade.from
  ) {
    throw new Error(`${label} fade must satisfy 0 <= from < to`);
  }
}

function validateScale(scale: BasemapScale, label: string): void {
  const bounds = lonLatToBounds(scale.bbox);
  if (bounds.maxX <= bounds.minX || bounds.maxY <= bounds.minY) {
    throw new Error(`${label} bbox must be non-empty`);
  }
  positiveNumber(scale.span, `${label} span`);
  if (scale.oversample !== undefined) {
    positiveNumber(scale.oversample, `${label} oversample`);
  }
  if (scale.fade) {
    validateFade(scale.fade, label);
  }
}

function validatePlace<K extends string>(place: BasemapPlace<K>, keys: Set<string>): void {
  if (typeof place.key !== 'string' || place.key.length === 0) {
    throw new Error('multiScaleBasemap() place keys must be non-empty strings');
  }
  if (keys.has(place.key)) {
    throw new Error(`multiScaleBasemap() duplicate place key "${place.key}"`);
  }
  keys.add(place.key);
  if (place.scales.length === 0) {
    throw new Error(`multiScaleBasemap() place "${place.key}" needs at least one scale`);
  }
  place.scales.forEach((scale, index) =>
    validateScale(scale, `multiScaleBasemap() place "${place.key}" scale ${index}`),
  );
}

function validatePlaces<K extends string>(places: readonly BasemapPlace<K>[]): void {
  if (places.length === 0) {
    throw new Error('multiScaleBasemap() needs at least one place');
  }
  const keys = new Set<string>();
  for (const place of places) {
    validatePlace(place, keys);
  }
}

function resolveCoverageFade(coverageFade: number | false | undefined): number | false {
  if (coverageFade === false) {
    return false;
  }
  const start = coverageFade ?? DEFAULT_COVERAGE_FADE;
  if (!Number.isFinite(start) || start < 0 || start >= 1) {
    throw new Error('coverageFade must be a number from 0 (inclusive) to 1 (exclusive), or false');
  }
  return start;
}

function validateSharedOptions(
  shared: MultiScaleBasemapShared | undefined,
  viewport: Size | undefined,
): void {
  resolveBakeViewport(viewport);
  if (!shared) {
    return;
  }
  resolveEdgeFade(shared.edgeFade);
  if (shared.width !== undefined) {
    positiveNumber(shared.width, 'width');
  }
  if (shared.targetZoom !== undefined) {
    positiveNumber(shared.targetZoom, 'targetZoom');
  }
}

function spanFade(span: number, fade: BasemapScaleFade | undefined): number {
  if (!fade) {
    return 1;
  }
  return clamp01((fade.to - span) / (fade.to - fade.from));
}

function coverageFade(coverage: number, start: number | false): number {
  if (start === false) {
    return 1;
  }
  const t = clamp01((coverage - start) / (1 - start));
  return t * t * (3 - 2 * t);
}

function scaleAlphaAt(scale: BasemapScale, frame: Frame, coverageStart: number | false): number {
  const span = visibleLonSpan(frame.camera, frame.size);
  const coverage = bboxViewportCoverage(scale.bbox, frame.camera, frame.size);
  return spanFade(span, scale.fade) * coverageFade(coverage, coverageStart);
}

function placeCenter(place: BasemapPlace): Vec2 {
  const bounds = lonLatToBounds(place.scales[0]!.bbox);
  return [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2];
}

function placeStates<K extends string>(places: readonly BasemapPlace<K>[]): PlaceState<K>[] {
  return places.map((place) => ({
    key: place.key,
    scales: place.scales.map((scale) => ({ scale })),
    center: placeCenter(place),
  }));
}

function nearestPlace<K extends string>(
  places: readonly PlaceState<K>[],
  camera: Camera,
): PlaceState<K> {
  let best = places[0]!;
  let bestDistance = Infinity;
  for (const place of places) {
    const distance = Math.hypot(camera.x - place.center[0], camera.y - place.center[1]);
    if (distance < bestDistance) {
      best = place;
      bestDistance = distance;
    }
  }
  return best;
}

function lookupPlace<K extends string>(
  places: readonly PlaceState<K>[],
  key: string,
): PlaceState<K> {
  const place = places.find((entry) => entry.key === key);
  if (!place) {
    throw new Error(`multiScaleBasemap() select() returned unknown place "${key}"`);
  }
  return place;
}

function activePlace<K extends string>(state: CompositorState<K>, frame: Frame): PlaceState<K> {
  if (state.select) {
    return lookupPlace(state.places, state.select(frame));
  }
  return nearestPlace(state.places, frame.camera);
}

function scaleUnderlay(
  scale: BasemapScale,
  shared: MultiScaleBasemapShared | undefined,
  frame: Frame,
): string | undefined {
  if (scale.underlay === false) {
    return undefined;
  }
  if (typeof scale.underlay === 'string') {
    return scale.underlay;
  }
  if (typeof scale.underlay === 'function') {
    return scale.underlay(frame);
  }
  return shared?.background ?? frame.theme.land;
}

interface ScaleBuild<K extends string> {
  scale: BasemapScale;
  state: CompositorState<K>;
  frame: Frame;
}

function buildScaleBasemap<K extends string>({ scale, state, frame }: ScaleBuild<K>): BakedBasemap {
  return createBakedBasemap(scale.bbox, scale.data, {
    ...state.shared,
    viewport: state.viewport,
    span: scale.span,
    layers: scale.layers,
    oversample: scale.oversample,
    background: scaleUnderlay(scale, state.shared, frame),
    alpha: (f) => scaleAlphaAt(scale, f, state.coverageStart),
  });
}

function drawScale<K extends string>(
  scaleState: ScaleState,
  state: CompositorState<K>,
  frame: Frame,
): boolean {
  scaleState.basemap ??= buildScaleBasemap({ scale: scaleState.scale, state, frame });
  return scaleState.basemap.draw(frame);
}

function drawPlace<K extends string>(
  place: PlaceState<K>,
  state: CompositorState<K>,
  frame: Frame,
): boolean {
  let drew = false;
  for (const scaleState of place.scales) {
    if (drawScale(scaleState, state, frame)) {
      drew = true;
    }
  }
  return drew;
}

function activeScaleAlpha<K extends string>(
  state: CompositorState<K>,
  frame: Frame,
  scaleIndex: number,
): number {
  const place = activePlace(state, frame);
  const scaleState = place.scales[scaleIndex];
  if (!scaleState) {
    throw new Error(
      `multiScaleBasemap() scale index ${scaleIndex} is out of range for place "${place.key}"`,
    );
  }
  return scaleAlphaAt(scaleState.scale, frame, state.coverageStart);
}

/**
 * Compose a place's baked basemap scales into one callable layer.
 *
 * Each place lists baked scales bottom to top (for example a regional overview and a
 * city close-up), baked lazily once with `createBakedBasemap()` and drawn in order at a
 * per-frame alpha: the visible-lon-span fade (`BasemapScale.fade`) multiplied by a
 * viewport-coverage fade that hides a raster before its bbox edge enters the frame.
 * The active place each frame comes from `select(frame)`, defaulting to the place whose
 * first scale bbox center is nearest the camera center. Each scale can bake an underlay
 * fill (`BasemapScale.underlay`, defaulting to the shared `background` or
 * `frame.theme.land`), and attributed scale data plus `basemap.attribution` are credited
 * on draw and exposed through `.sources`.
 *
 * Call the result as a layer (`render: [basemap]`) or with `basemap.draw(frame)`;
 * `placeAt(frame)` and `scaleAlpha(frame, scaleIndex)` expose the active place and a
 * scale's opacity for companion layers (such as terrain that fades with the overview).
 *
 * @param options Places and scales, optional `select()`, viewport, shared basemap options, and coverage-fade threshold.
 *
 * @example
 * ```ts
 * const basemap = multiScaleBasemap({
 *   places: [
 *     {
 *       key: 'seoul',
 *       scales: [
 *         { bbox: regionBbox, data: region, span: 0.2, fade: { from: 0.34, to: 0.95 } },
 *         { bbox: cityBbox, data: city, span: 0.075, fade: { from: 0.075, to: 0.09 } },
 *       ],
 *     },
 *   ],
 *   viewport: { width: 1920, height: 1080 },
 *   basemap: { ...printMapKit().basemapOptions, edgeFade: 0.035 },
 * });
 * // in render(frame): basemap(f);
 * ```
 */
export function multiScaleBasemap<K extends string = string>(
  options: MultiScaleBasemapOptions<K>,
): MultiScaleBasemap<K> {
  validatePlaces(options.places);
  validateSharedOptions(options.basemap, options.viewport);
  const state: CompositorState<K> = {
    places: placeStates(options.places),
    select: options.select,
    shared: options.basemap,
    viewport: options.viewport,
    coverageStart: resolveCoverageFade(options.coverageFade),
  };
  const draw = (frame: Frame): boolean => drawPlace(activePlace(state, frame), state, frame);
  const layer = ((frame: Frame): void => {
    draw(frame);
  }) as MultiScaleBasemap<K>;
  Object.assign(layer, {
    draw,
    placeAt: (frame: Frame) => activePlace(state, frame).key,
    scaleAlpha: (frame: Frame, scaleIndex = 0) => activeScaleAlpha(state, frame, scaleIndex),
  });
  const sources = options.places.flatMap((place) => place.scales.map((scale) => scale.data));
  return attachSources(layer, [...sources, options.basemap?.attribution]);
}

/** Options for `drawPoints()` / `f.points()`. */
export interface PointsOptions {
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Circle radius in screen pixels (default 5). */
  radius?: number;
  /** Shorter alias for `radius`. */
  size?: number;
  /** Circle fill color (canonical; wins over `fill`; default `theme.accent`). */
  color?: string;
  /** Alias for `color`; canonical `color` wins. */
  fill?: string;
  /** Circle stroke color (default none). */
  stroke?: string;
  /** Stroke width in screen pixels (default 2). */
  lineWidth?: number;
  /** Shorter alias for `lineWidth`. */
  width?: number;
  /** Opacity multiplier (default 1). */
  alpha?: number;
  /** Optional label per point; undefined entries skip that label. */
  labels?: readonly (string | undefined)[];
  /** Screen-pixel offset for labels (default `[0, -(radius + 14)]`). */
  labelOffset?: Vec2;
  /** Text style overrides for labels. */
  labelStyle?: TextStyle;
}

interface ResolvedPoints {
  camera: Camera;
  radius: number;
  fill: string;
  lineWidth: number;
  offset: Vec2;
  alpha: number;
}

function pointRadius(options: PointsOptions): number {
  return options.radius ?? options.size ?? 5;
}

function pointFill(frame: Frame, options: PointsOptions): string {
  return options.color ?? options.fill ?? frame.theme.accent;
}

function pointLineWidth(options: PointsOptions): number {
  return options.lineWidth ?? options.width ?? 2;
}

function resolvePoints(frame: Frame, options: PointsOptions): ResolvedPoints {
  const radius = pointRadius(options);
  return {
    camera: options.camera ?? frame.camera,
    radius,
    fill: pointFill(frame, options),
    lineWidth: pointLineWidth(options),
    offset: options.labelOffset ?? [0, -(radius + 14)],
    alpha: options.alpha ?? 1,
  };
}

/**
 * Draw lon/lat points as screen-constant circles with optional labels.
 *
 * @param frame Current frame.
 * @param locations Locations `[lon, lat]` in degrees.
 * @param options Circle, label, and camera options.
 */
export function drawPoints(
  frame: Frame,
  locations: readonly LonLat[],
  options: PointsOptions = {},
): Vec2[] {
  if (isAttributed(locations)) {
    frame.credit(locations);
  }
  const resolved = resolvePoints(frame, options);
  const screen = locations.map((location) => locationToScreen(location, frame, resolved.camera));
  frame.withAlpha(resolved.alpha, () => {
    screen.forEach((at, index) => {
      frame.circle(at, resolved.radius, {
        fill: resolved.fill,
        stroke: options.stroke,
        lineWidth: resolved.lineWidth,
      });
      const label = options.labels?.[index];
      if (label) {
        frame.text(label, at[0] + resolved.offset[0], at[1] + resolved.offset[1], {
          fontSize: frame.theme.fontSize.label,
          color: frame.theme.foreground,
          strokeColor: frame.theme.background,
          strokeWidth: 6,
          ...options.labelStyle,
        });
      }
    });
  });
  return screen;
}
