/** @layout OSM layer styles, basemap drawing, and screen-space point lists */

import type { Bounds, Camera, Size, Vec2 } from '../core/camera.ts';
import { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import { dataId } from '../draw/cache.ts';
import { drawCachedLayer } from '../draw/layer-cache.ts';
import type { ShapeStyle } from '../draw/shapes.ts';
import type { TextStyle } from '../draw/text.ts';
import {
  drawGeoJSON,
  type GeoJSON,
  type GeoJSONFeature,
  type GeoJSONGeometry,
  type GeoJSONLod,
} from './geojson.ts';
import { locationToScreen } from './overlay.ts';
import { type LonLat, lonLatToBounds } from './projection.ts';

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
  /** Built-in palette (default 'dark'). */
  variant?: OsmVariant;
  /** Only draw these layers (default: all known layers). */
  layers?: readonly OsmLayer[];
  /** Per-layer style overrides merged over the palette. */
  styles?: Partial<Record<OsmLayer, ShapeStyle>>;
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Skip features outside the visible viewport plus margin (default true). */
  cull?: boolean;
  /** Extra screen-pixel culling margin beyond stroke and shadow extents (default 2). */
  cullMargin?: number;
  /** Zoom-aware LOD overrides merged over `OSM_LOD`; `false` disables LOD. */
  lod?: GeoJSONLod | false;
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

/**
 * Draw a layer-tagged OSM FeatureCollection with built-in dark/light styles.
 *
 * @param frame Current frame.
 * @param data OSM FeatureCollection JSON (validated with `asGeoJSON()`).
 * @param options Palette, layer filter, and per-layer style overrides.
 */
export function drawOsm(frame: Frame, data: unknown, options: OsmOptions = {}): void {
  const geo = osmGeoJSON(data);
  const palette = OSM_STYLES[options.variant ?? 'dark'];
  const optionsKey = osmOptionsKey(options);
  const featureStyle = cachedOsmFeatureStyle(geo, palette, options, optionsKey);
  const camera = options.camera ?? frame.camera;
  const lod = osmLod(options);
  const key = `osm|${dataId(geo)}|${optionsKey}`;
  const draw = (layer: Frame) =>
    drawGeoJSON(layer, geo, {
      camera,
      featureStyle,
      cull: options.cull,
      cullMargin: options.cullMargin,
      lod,
    });
  if (drawCachedLayer(frame, key, { camera, track: true }, draw)) {
    return;
  }
  draw(frame);
}

/** A static raster of an OSM basemap, positioned in world space. */
export interface BakedOsmBasemap {
  /** Rasterized basemap canvas. */
  image: CanvasImageSource;
  /** World-space top-left corner where the raster starts. */
  at: Vec2;
  /** World-space size the raster covers. */
  size: Size;
}

/** Options for `bakeOsmBasemap()`. */
export interface BakeOsmOptions extends OsmOptions {
  /** Raster width in pixels; height follows the bounding box's world aspect. */
  width: number;
  /**
   * Camera zoom the raster is expected to be drawn at (default: the bake zoom).
   * Stroke widths are pre-scaled so they match normal live drawing at this zoom.
   */
  targetZoom?: number;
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

function bakeCamera(bounds: Bounds, width: number): Camera {
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
    zoom: width / (bounds.maxX - bounds.minX),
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

/**
 * Rasterize an OSM basemap once into an offscreen canvas, positioned in world space.
 *
 * Draw the result with `f.image(baked.image, baked.at, baked.size)` inside
 * `f.withCamera()` so a static basemap costs one image blit per frame instead of
 * re-rasterizing vector geometry as the camera zooms. Pass `targetZoom` so stroke
 * widths and LOD match normal live drawing at the zoom the raster is shown at.
 *
 * @param bbox Geographic bounds `[west, south, east, north]` the raster covers.
 * @param data OSM FeatureCollection JSON (validated with `asGeoJSON()`).
 * @param options Palette, layer filter, style overrides, target zoom, and raster width.
 * @returns The raster and its world-space placement, or `undefined` without offscreen canvas support.
 */
export function bakeOsmBasemap(
  bbox: [west: number, south: number, east: number, north: number],
  data: unknown,
  options: BakeOsmOptions,
): BakedOsmBasemap | undefined {
  const geo = osmGeoJSON(data);
  const palette = OSM_STYLES[options.variant ?? 'dark'];
  const bounds = lonLatToBounds({ west: bbox[0], south: bbox[1], east: bbox[2], north: bbox[3] });
  const width = Math.max(1, Math.round(options.width));
  const height = Math.max(
    1,
    Math.round((width * (bounds.maxY - bounds.minY)) / (bounds.maxX - bounds.minX)),
  );
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  const camera = bakeCamera(bounds, width);
  const strokeScale = options.targetZoom === undefined ? 1 : camera.zoom / options.targetZoom;
  const baseStyle = cachedOsmFeatureStyle(geo, palette, options, osmOptionsKey(options));
  drawBakedOsm({
    surface,
    size: { width, height },
    geo,
    camera,
    featureStyle: scaledFeatureStyle(baseStyle, strokeScale),
    lod: bakeLod(options, strokeScale),
  });
  return {
    image: surface.canvas as CanvasImageSource,
    at: [bounds.minX, bounds.minY],
    size: { width: bounds.maxX - bounds.minX, height: bounds.maxY - bounds.minY },
  };
}

function scaleLodSizes(lod: GeoJSONLod, scale: number): GeoJSONLod {
  const scaled: GeoJSONLod = {
    minFeatureSize: lod.minFeatureSize === undefined ? undefined : lod.minFeatureSize * scale,
    layerMinSize: lod.layerMinSize
      ? Object.fromEntries(
          Object.entries(lod.layerMinSize).map(([layer, size]) => [layer, size * scale]),
        )
      : undefined,
    layerZooms: lod.layerZooms,
  };
  return scaled;
}

function bakeLod(options: BakeOsmOptions, strokeScale: number): GeoJSONLod | undefined {
  const lod = osmLod(options);
  if (!lod || strokeScale === 1) {
    return lod;
  }
  return scaleLodSizes(lod, 1 / strokeScale);
}

/** Options for `drawPoints()` / `f.points()`. */
export interface PointsOptions {
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Circle radius in screen pixels (default 5). */
  radius?: number;
  /** Shorter alias for `radius`. */
  size?: number;
  /** Fill color (default `theme.accent`). */
  color?: string;
  /** Explicit fill color; wins over `color`. */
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
  return options.fill ?? options.color ?? frame.theme.accent;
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
