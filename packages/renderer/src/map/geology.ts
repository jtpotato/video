/** @layout Geology layer: categorized GeoJSON units, highlights, extrusion, and legend */

import type { Vec2 } from '../core/camera.ts';
import { type Camera3D, type Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { createProjector3D, type ProjectedPoint3D, type Projector3D } from '../core/projector3d.ts';
import type { GeoJSON, GeoJSONFeature, GeoJSONGeometry, Position } from './geojson.ts';
import { type LonLat, type LonLatBounds, lonLatToWorld, worldUnitsPerMetre } from './projection.ts';

/** Definition of one geology category (rock unit). */
export interface GeologyCategory {
  /** Display name shown in the legend (defaults to the category key). */
  label?: string;
  /** Fill color (any CSS color; hex colors get shaded side walls). */
  color: string;
  /** Extrusion height in metres for polygons of this category (default 0). */
  extrude?: number;
  /** Outline color for the top face (defaults to a darker shade of `color`). */
  stroke?: string;
  /** Outline width in screen pixels (default 1). */
  lineWidth?: number;
}

/** Highlight one category, feature id, or predicate and dim everything else. */
export type GeologyHighlight =
  | string
  | {
      /** Category key to highlight. */
      category?: string;
      /** Feature id to highlight. */
      id?: string | number;
      /** Feature properties that must all match. */
      match?: Record<string, unknown>;
      /** Custom predicate; wins over the other selectors. */
      where?: (feature: GeoJSONFeature) => boolean;
      /** Opacity applied to non-highlighted features, 0..1 (default 0.2). */
      dim?: number;
      /** Fill color override for highlighted features. */
      color?: string;
      /** Extra extrusion in metres for highlighted features. */
      lift?: number;
      /** Outline color for highlighted features. */
      stroke?: string;
      /** Outline width in screen pixels for highlighted features (default 2.5). */
      lineWidth?: number;
      /** Soft shadow glow color for highlighted top faces and their outline. */
      glow?: string;
    };

/** Options for `drawGeology()` / `f.geology()`. */
export interface GeologyOptions {
  /** Category definitions keyed by unit name. */
  categories: Record<string, GeologyCategory>;
  /** Perspective camera to draw with (default `frame.camera3d`). */
  camera?: Camera3D;
  /**
   * Property name or resolver for a feature's category. Defaults to the first string
   * property among `unit`, `category`, `rock`, `geology`, `unit_name`.
   */
  category?: string | ((feature: GeoJSONFeature) => string | undefined);
  /**
   * Extrusion height in metres per feature: a property name or resolver. Falls back to
   * the category's `extrude` and then 0. Use this to feed DEM heights per polygon.
   */
  height?: string | ((feature: GeoJSONFeature) => number | undefined);
  /** Highlight one category or region and dim the rest. */
  highlight?: GeologyHighlight;
  /** Multiplier applied to every extrusion height (default 1). */
  extrusionScale?: number;
  /** Draw extruded side walls (default true). */
  walls?: boolean;
  /** Default outline color for unhighlighted top faces. */
  stroke?: string;
  /** Default outline width in screen pixels (default 1). */
  lineWidth?: number;
  /** Fill for features whose category is missing or unknown (default `theme.muted`). */
  fallbackColor?: string;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
}

/** Options for `drawGeologyLegend()` / `f.geologyLegend()`. */
export interface GeologyLegendOptions {
  /** Category keys in display order (default all keys in `categories`). */
  entries?: string[];
  /** Highlighted category key to emphasize. */
  highlight?: string;
  /** Anchor corner (default `'bottom-left'`). */
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  /** Explicit top-left screen position; overrides `position`. */
  at?: Vec2;
  /** Margin from the viewport edge in pixels (default 40). */
  margin?: number;
  /** Optional legend title. */
  title?: string;
  /** Draw the frosted plate behind the legend (default true). */
  plate?: boolean;
  /** Swatch size in pixels (default 18). */
  swatchSize?: number;
  /** Label font size in pixels (default `theme.fontSize.label`). */
  fontSize?: number;
  /** Overall opacity multiplier (default 1). */
  alpha?: number;
}

interface CompiledPolygon {
  rings: Vec2[][];
  lat: number;
}

interface CompiledFeature {
  feature: GeoJSONFeature;
  polygons: CompiledPolygon[];
}

interface HighlightSpec {
  test: (feature: GeoJSONFeature, category: string | undefined) => boolean;
  dim: number;
  color?: string;
  lift: number;
  stroke?: string;
  lineWidth?: number;
  glow?: string;
}

interface Face {
  rings: number[][];
  depth: number;
  fill: string;
  alpha: number;
  stroke?: string;
  lineWidth?: number;
  glow?: string;
  outline?: { color: string; lineWidth: number };
  matched?: boolean;
}

interface UnitStyle {
  color: string;
  alpha: number;
  stroke: string;
  lineWidth: number;
  glow?: string;
  heightMetres: number;
  outline?: { color: string; lineWidth: number };
  matched?: boolean;
}

interface RenderContext {
  camera: Camera3D;
  viewport: { width: number; height: number };
  projector: Projector3D;
  point: ProjectedPoint3D;
  faces: Face[];
  walls: boolean;
  extrusionScale: number;
}

interface UnitInput {
  frame: Frame;
  options: GeologyOptions;
  feature: GeoJSONFeature;
  category?: string;
  matched: boolean;
  highlight?: HighlightSpec;
}

const CATEGORY_KEYS = ['unit', 'category', 'rock', 'geology', 'unit_name'];
const LIGHT: Vec2 = [-0.6, -0.8];
const geologyCache = new WeakMap<object, CompiledFeature[]>();

function compilePolygon(rings: Position[][]): CompiledPolygon | null {
  const outer = rings[0];
  if (!outer || outer.length < 3) {
    return null;
  }
  let latSum = 0;
  for (const position of outer) {
    latSum += position[1] as number;
  }
  return {
    rings: rings.map((ring) => ring.map((p) => lonLatToWorld([p[0] as number, p[1] as number]))),
    lat: latSum / outer.length,
  };
}

function pushRings(rings: Position[][], out: CompiledPolygon[]): void {
  const polygon = compilePolygon(rings);
  if (polygon) {
    out.push(polygon);
  }
}

function appendGeometry(geometry: GeoJSONGeometry | null, out: CompiledPolygon[]): void {
  if (!geometry) {
    return;
  }
  if (geometry.type === 'GeometryCollection') {
    geometry.geometries.forEach((child) => appendGeometry(child, out));
    return;
  }
  if (geometry.type === 'Polygon') {
    pushRings(geometry.coordinates, out);
    return;
  }
  if (geometry.type === 'MultiPolygon') {
    geometry.coordinates.forEach((rings) => pushRings(rings, out));
  }
}

function toFeatures(data: GeoJSON): GeoJSONFeature[] {
  if (data.type === 'FeatureCollection') {
    return data.features;
  }
  if (data.type === 'Feature') {
    return [data];
  }
  return [{ type: 'Feature', properties: {}, geometry: data as GeoJSONGeometry }];
}

function compileGeology(data: GeoJSON): CompiledFeature[] {
  const cached = geologyCache.get(data);
  if (cached) {
    return cached;
  }
  const compiled = toFeatures(data).map((feature) => {
    const polygons: CompiledPolygon[] = [];
    appendGeometry(feature.geometry, polygons);
    return { feature, polygons };
  });
  geologyCache.set(data, compiled);
  return compiled;
}

/** Selector matching geology features by category key, predicate, id, or properties. */
export type GeologySelector =
  | string
  | ((feature: GeoJSONFeature) => boolean)
  | {
      /** Category key to match. */
      category?: string;
      /** Feature id to match. */
      id?: string | number;
      /** Feature properties that must all match. */
      match?: Record<string, unknown>;
      /** Custom predicate; wins over the other selectors. */
      where?: (feature: GeoJSONFeature) => boolean;
    };

/** Options for `geologyBounds()` / `geologyRegion()`. */
export interface GeologyBoundsOptions {
  /** Restrict to features matching this selector (default: all features). */
  select?: GeologySelector;
  /** Property name or resolver for a feature's category (same as `GeologyOptions.category`). */
  classify?: GeologyOptions['category'];
  /**
   * Keep only features whose bounds center lies within `radiusKm` of this location,
   * e.g. one pluton of a unit that crops out in several places across the map.
   */
  around?: LonLat;
  /** Search radius in kilometres around `around` (default: unlimited). */
  radiusKm?: number;
}

/** Geographic bounds and center of a set of geology features. */
interface GeologyRegion {
  /** Geographic bounds in degrees. */
  bounds: LonLatBounds;
  /** Bounds center `[lon, lat]` in degrees. */
  center: LonLat;
}

/**
 * Turn a `GeologySelector` into a feature predicate.
 *
 * @param selector Category key, predicate, function, or selector object.
 * @param classify Category resolver (same as `GeologyOptions.category`).
 */
export function geologyWhere(
  selector: GeologySelector = {},
  classify?: GeologyOptions['category'],
): (feature: GeoJSONFeature) => boolean {
  if (typeof selector === 'function') {
    return selector;
  }
  if (typeof selector === 'string') {
    return (feature) => resolveCategory(feature, classify) === selector;
  }
  return (feature) => {
    if (selector.where) {
      return selector.where(feature);
    }
    if (
      selector.category !== undefined &&
      resolveCategory(feature, classify) !== selector.category
    ) {
      return false;
    }
    if (selector.id !== undefined && feature.id !== selector.id) {
      return false;
    }
    return selector.match === undefined || matchProperties(feature.properties, selector.match);
  };
}

function visitCoordinates(value: unknown, visit: (position: Position) => void): void {
  if (!Array.isArray(value)) {
    return;
  }
  if (typeof value[0] === 'number') {
    visit(value as Position);
    return;
  }
  for (const child of value) {
    visitCoordinates(child, visit);
  }
}

function geometryBounds(geometry: GeoJSONGeometry | null): LonLatBounds | undefined {
  if (!geometry) {
    return undefined;
  }
  if (geometry.type === 'GeometryCollection') {
    let combined: LonLatBounds | undefined;
    for (const child of geometry.geometries) {
      const bounds = geometryBounds(child);
      if (!bounds) {
        continue;
      }
      combined = combined
        ? {
            west: Math.min(combined.west, bounds.west),
            south: Math.min(combined.south, bounds.south),
            east: Math.max(combined.east, bounds.east),
            north: Math.max(combined.north, bounds.north),
          }
        : bounds;
    }
    return combined;
  }
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  visitCoordinates(geometry.coordinates, (position) => {
    const [lon = 0, lat = 0] = position;
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  });
  return west <= east ? { west, south, east, north } : undefined;
}

function mergeBounds(a: LonLatBounds | undefined, b: LonLatBounds): LonLatBounds {
  if (!a) {
    return b;
  }
  return {
    west: Math.min(a.west, b.west),
    south: Math.min(a.south, b.south),
    east: Math.max(a.east, b.east),
    north: Math.max(a.north, b.north),
  };
}

function featureInRadius(featureBounds: LonLatBounds, options: GeologyBoundsOptions): boolean {
  if (!options.around) {
    return true;
  }
  const center: LonLat = [
    (featureBounds.west + featureBounds.east) / 2,
    (featureBounds.south + featureBounds.north) / 2,
  ];
  return distanceKm(options.around, center) <= (options.radiusKm ?? 10);
}

/**
 * Geographic bounds of the geology features matching a selector, measured directly
 * from their geometry. Use this to frame the camera on a rock unit or region, or as
 * the `focus` for bokeh, instead of hand-writing bounds.
 *
 * @param data Geology GeoJSON (FeatureCollection, Feature, or geometry).
 * @param options Selector and category resolver.
 *
 * @example
 * const bounds = geologyBounds(units, { select: 'Jbgr' });
 */
export function geologyBounds(
  data: GeoJSON,
  options: GeologyBoundsOptions = {},
): LonLatBounds | undefined {
  const where = geologyWhere(options.select, options.classify);
  let bounds: LonLatBounds | undefined;
  for (const feature of toFeatures(data)) {
    if (!where(feature)) {
      continue;
    }
    const featureBounds = geometryBounds(feature.geometry);
    if (featureBounds && featureInRadius(featureBounds, options)) {
      bounds = mergeBounds(bounds, featureBounds);
    }
  }
  return bounds;
}

function distanceKm(a: LonLat, b: LonLat): number {
  const kmPerLat = 110.574;
  const kmPerLon = 111.32 * Math.cos(((a[1] + b[1]) * Math.PI) / 360);
  return Math.hypot((a[0] - b[0]) * kmPerLon, (a[1] - b[1]) * kmPerLat);
}

/**
 * Bounds and center of the geology features matching a selector.
 *
 * @param data Geology GeoJSON (FeatureCollection, Feature, or geometry).
 * @param options Selector and category resolver.
 *
 * @example
 * const region = geologyRegion(units, { select: 'Jbgr' });
 * const camera = fitCamera3DBounds(region.bounds, viewport, { pitch: 55 });
 */
export function geologyRegion(
  data: GeoJSON,
  options: GeologyBoundsOptions = {},
): GeologyRegion | undefined {
  const bounds = geologyBounds(data, options);
  if (!bounds) {
    return undefined;
  }
  return {
    bounds,
    center: [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2],
  };
}

/**
 * Clip geology features to a geographic extent (features overlapping the extent are kept).
 *
 * @param data Geology GeoJSON (FeatureCollection or Feature).
 * @param extent Geographic extent in degrees.
 */
export function clipGeology(data: GeoJSON, extent: LonLatBounds): GeoJSON {
  const overlaps = (feature: GeoJSONFeature): boolean => {
    const bounds = geometryBounds(feature.geometry);
    if (!bounds) {
      return false;
    }
    return !(
      bounds.east < extent.west ||
      bounds.west > extent.east ||
      bounds.north < extent.south ||
      bounds.south > extent.north
    );
  };
  if (data.type === 'FeatureCollection') {
    return { type: 'FeatureCollection', features: data.features.filter(overlaps) };
  }
  if (data.type === 'Feature') {
    return {
      type: 'FeatureCollection',
      features: overlaps(data) ? [data] : [],
    };
  }
  return data;
}

function defaultCategory(feature: GeoJSONFeature): string | undefined {
  const properties = feature.properties;
  if (!properties) {
    return undefined;
  }
  for (const key of CATEGORY_KEYS) {
    const value = properties[key];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

function resolveCategory(
  feature: GeoJSONFeature,
  option: GeologyOptions['category'],
): string | undefined {
  if (typeof option === 'string') {
    const value = feature.properties?.[option];
    return typeof value === 'string' ? value : undefined;
  }
  return typeof option === 'function' ? option(feature) : defaultCategory(feature);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function resolveHeight(
  feature: GeoJSONFeature,
  option: GeologyOptions['height'],
  fallback: number,
): number {
  if (typeof option === 'string') {
    return finiteNumber(feature.properties?.[option]) ?? fallback;
  }
  return (typeof option === 'function' ? finiteNumber(option(feature)) : undefined) ?? fallback;
}

function matchProperties(
  properties: Record<string, unknown> | undefined,
  match: Record<string, unknown>,
): boolean {
  if (!properties) {
    return false;
  }
  return Object.entries(match).every(([key, value]) => properties[key] === value);
}

type HighlightObject = Exclude<GeologyHighlight, string>;

function matchesSelectors(
  highlight: HighlightObject,
  feature: GeoJSONFeature,
  category: string | undefined,
): boolean {
  if (highlight.category !== undefined && category !== highlight.category) {
    return false;
  }
  if (highlight.id !== undefined && feature.id !== highlight.id) {
    return false;
  }
  return highlight.match === undefined || matchProperties(feature.properties, highlight.match);
}

function hasSelectors(highlight: HighlightObject): boolean {
  return (
    highlight.category !== undefined || highlight.id !== undefined || highlight.match !== undefined
  );
}

function normalizeHighlight(highlight: GeologyHighlight | undefined): HighlightSpec | undefined {
  if (highlight === undefined) {
    return undefined;
  }
  if (typeof highlight === 'string') {
    return { test: (_feature, category) => category === highlight, dim: 0.2, lift: 0 };
  }
  return {
    dim: highlight.dim ?? 0.2,
    color: highlight.color,
    lift: highlight.lift ?? 0,
    stroke: highlight.stroke,
    lineWidth: highlight.lineWidth,
    glow: highlight.glow,
    test: (feature, category) => {
      if (highlight.where) {
        return highlight.where(feature);
      }
      return !hasSelectors(highlight) || matchesSelectors(highlight, feature, category);
    },
  };
}

function parseHex(color: string): [number, number, number] | null {
  const hex = color.startsWith('#') ? color.slice(1) : color;
  if (hex.length !== 3 && hex.length !== 6) {
    return null;
  }
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((char) => char + char)
          .join('')
      : hex;
  const channels = [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16));
  return channels.some(Number.isNaN) ? null : [channels[0]!, channels[1]!, channels[2]!];
}

function shadeColor(color: string, factor: number): string {
  const rgb = parseHex(color);
  if (!rgb) {
    return color;
  }
  const channel = (value: number) => Math.max(0, Math.min(255, Math.round(value * factor)));
  return `rgb(${channel(rgb[0])}, ${channel(rgb[1])}, ${channel(rgb[2])})`;
}

function ringArea(ring: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area;
}

function wallShadeFactor(edge: Vec2, clockwise: boolean): number {
  const length = Math.hypot(edge[0], edge[1]);
  if (length < 1e-9) {
    return 0.7;
  }
  const nx = (clockwise ? edge[1] : -edge[1]) / length;
  const ny = (clockwise ? -edge[0] : edge[0]) / length;
  return 0.58 + 0.42 * Math.max(0, nx * LIGHT[0] + ny * LIGHT[1]);
}

interface ProjectedRing {
  points: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  depthSum: number;
}

function projectRing(
  ring: Vec2[],
  z: number,
  projector: Projector3D,
  point: ProjectedPoint3D,
): ProjectedRing | null {
  const points: number[] = [];
  let depthSum = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const vertex of ring) {
    if (!projector.project(vertex[0], vertex[1], z, point)) {
      return null;
    }
    points.push(point.x, point.y);
    depthSum += point.depth;
    if (point.x < minX) {
      minX = point.x;
    }
    if (point.x > maxX) {
      maxX = point.x;
    }
    if (point.y < minY) {
      minY = point.y;
    }
    if (point.y > maxY) {
      maxY = point.y;
    }
  }
  return { points, minX, minY, maxX, maxY, depthSum };
}

function projectWall(
  corners: Vec3[],
  projector: Projector3D,
  point: ProjectedPoint3D,
): { points: number[]; depth: number } | null {
  const points: number[] = [];
  let depthSum = 0;
  for (const corner of corners) {
    if (!projector.project(corner[0], corner[1], corner[2], point)) {
      return null;
    }
    points.push(point.x, point.y);
    depthSum += point.depth;
  }
  return { points, depth: depthSum / corners.length };
}

interface WallInput {
  context: RenderContext;
  a: Vec2;
  b: Vec2;
  topZ: number;
  style: UnitStyle;
  clockwise: boolean;
}

function pushWall({ context, a, b, topZ, style, clockwise }: WallInput): void {
  const corners: Vec3[] = [
    [a[0], a[1], 0],
    [b[0], b[1], 0],
    [b[0], b[1], topZ],
    [a[0], a[1], topZ],
  ];
  const projected = projectWall(corners, context.projector, context.point);
  if (!projected) {
    return;
  }
  const fill = shadeColor(style.color, wallShadeFactor([b[0] - a[0], b[1] - a[1]], clockwise));
  context.faces.push({
    rings: [projected.points],
    depth: projected.depth,
    fill,
    alpha: style.alpha,
    stroke: fill,
    lineWidth: 0.75,
  });
}

function pushWalls(
  context: RenderContext,
  polygon: CompiledPolygon,
  topZ: number,
  style: UnitStyle,
): void {
  for (const ring of polygon.rings) {
    const clockwise = ringArea(ring) >= 0;
    ring.forEach((a, index) => {
      const b = ring[(index + 1) % ring.length]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) {
        return;
      }
      pushWall({ context, a, b, topZ, style, clockwise });
    });
  }
}

function faceMargin(style: UnitStyle): number {
  const outline = style.outline?.lineWidth ?? style.lineWidth;
  const glow = style.glow ? 72 : 0;
  return outline * 2 + glow + 2;
}

interface ProjectedPolygon {
  rings: ProjectedRing[];
  depthSum: number;
  vertexCount: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function projectPolygon(
  polygon: CompiledPolygon,
  context: RenderContext,
  topZ: number,
): ProjectedPolygon | null {
  const result: ProjectedPolygon = {
    rings: [],
    depthSum: 0,
    vertexCount: 0,
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  for (const ring of polygon.rings) {
    const projected = projectRing(ring, topZ, context.projector, context.point);
    if (!projected) {
      return null;
    }
    result.rings.push(projected);
    result.depthSum += projected.depthSum;
    result.vertexCount += ring.length;
    result.minX = Math.min(result.minX, projected.minX);
    result.minY = Math.min(result.minY, projected.minY);
    result.maxX = Math.max(result.maxX, projected.maxX);
    result.maxY = Math.max(result.maxY, projected.maxY);
  }
  return result;
}

function polygonOffscreen(
  projected: ProjectedPolygon,
  context: RenderContext,
  style: UnitStyle,
): boolean {
  const margin = faceMargin(style);
  return (
    projected.maxX < -margin ||
    projected.minX > context.viewport.width + margin ||
    projected.maxY < -margin ||
    projected.minY > context.viewport.height + margin
  );
}

function pushPolygon(context: RenderContext, polygon: CompiledPolygon, style: UnitStyle): void {
  const topZ = style.heightMetres * worldUnitsPerMetre(polygon.lat);
  const projected = projectPolygon(polygon, context, topZ);
  if (!projected || projected.vertexCount < 3 || polygonOffscreen(projected, context, style)) {
    return;
  }
  context.faces.push({
    rings: projected.rings.map((ring) => ring.points),
    depth: projected.depthSum / projected.vertexCount,
    fill: style.color,
    alpha: style.alpha,
    stroke: style.stroke,
    lineWidth: style.lineWidth,
    glow: style.glow,
    outline: style.outline,
    matched: style.matched,
  });
  if (context.walls && Math.abs(style.heightMetres) > 1e-6) {
    pushWalls(context, polygon, topZ, style);
  }
}

/** Flat projected rings `[x0, y0, x1, y1, ...]`; matched faces fill their outer ring only. */
function faceRings(face: Face): number[][] {
  return face.matched ? face.rings.slice(0, 1) : face.rings;
}

function traceFace(ctx: CanvasRenderingContext2D, rings: number[][]): void {
  ctx.beginPath();
  for (const ring of rings) {
    if (ring.length < 2) {
      continue;
    }
    ctx.moveTo(ring[0]!, ring[1]!);
    for (let i = 2; i < ring.length; i += 2) {
      ctx.lineTo(ring[i]!, ring[i + 1]!);
    }
    ctx.closePath();
  }
}

interface FaceState {
  ctx: CanvasRenderingContext2D;
  baseAlpha: number;
  fill?: string;
  stroke?: string;
  alpha?: number;
}

function setFaceFill(state: FaceState, fill: string): void {
  if (state.fill !== fill) {
    state.ctx.fillStyle = fill;
    state.fill = fill;
  }
}

function setFaceStroke(state: FaceState, stroke: string): void {
  if (state.stroke !== stroke) {
    state.ctx.strokeStyle = stroke;
    state.stroke = stroke;
  }
}

function setFaceAlpha(state: FaceState, alpha: number): void {
  if (state.alpha !== alpha) {
    state.ctx.globalAlpha = alpha;
    state.alpha = alpha;
  }
}

function drawFace(state: FaceState, face: Face): void {
  const { ctx } = state;
  traceFace(ctx, faceRings(face));
  setFaceAlpha(state, state.baseAlpha * face.alpha);
  setFaceFill(state, face.fill);
  if (face.glow) {
    ctx.shadowColor = face.glow;
    ctx.shadowBlur = 24;
  }
  ctx.fill('evenodd');
  if (face.glow) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
  }
  if (face.stroke && !face.outline && (face.lineWidth ?? 0) > 0) {
    setFaceStroke(state, face.stroke);
    ctx.lineWidth = face.lineWidth ?? 1;
    ctx.stroke();
  }
}

function ringEdges(ring: number[], visit: (i: number, j: number) => void): void {
  const count = ring.length / 2;
  for (let i = 0; i < count; i++) {
    visit(i * 2, ((i + 1) % count) * 2);
  }
}

function pointKey(ring: number[], index: number): string {
  return `${Math.round(ring[index]! * 2)},${Math.round(ring[index + 1]! * 2)}`;
}

function edgeKey(ring: number[], i: number, j: number): string {
  const ka = pointKey(ring, i);
  const kb = pointKey(ring, j);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function countMatchedEdges(faces: readonly Face[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const face of faces) {
    if (!face.matched) {
      continue;
    }
    for (const ring of faceRings(face)) {
      ringEdges(ring, (i, j) => {
        const key = edgeKey(ring, i, j);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      });
    }
  }
  return counts;
}

function traceBoundary(
  ctx: CanvasRenderingContext2D,
  rings: number[][],
  counts: Map<string, number>,
): void {
  ctx.beginPath();
  for (const ring of rings) {
    ringEdges(ring, (i, j) => {
      if ((counts.get(edgeKey(ring, i, j)) ?? 0) === 1) {
        ctx.moveTo(ring[i]!, ring[i + 1]!);
        ctx.lineTo(ring[j]!, ring[j + 1]!);
      }
    });
  }
}

const OUTLINE_MIN_AREA = 900;

function screenArea(ring: number[]): number {
  const count = ring.length / 2;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    total += ring[i * 2]! * ring[j * 2 + 1]! - ring[j * 2]! * ring[i * 2 + 1]!;
  }
  return Math.abs(total) / 2;
}

function faceArea(face: Face): number {
  return faceRings(face).reduce((sum, ring) => sum + screenArea(ring), 0);
}

function outlineWidth(face: Face): number {
  const outline = face.outline;
  if (!outline || outline.lineWidth <= 0) {
    return 0;
  }
  if (face.matched && faceArea(face) < OUTLINE_MIN_AREA) {
    return 0;
  }
  return outline.lineWidth;
}

function drawOutline(state: FaceState, face: Face, shared?: Map<string, number>): void {
  const outline = face.outline;
  const lineWidth = outlineWidth(face);
  if (!outline || lineWidth <= 0) {
    return;
  }
  const { ctx } = state;
  if (shared && face.matched) {
    traceBoundary(ctx, faceRings(face), shared);
  } else {
    traceFace(ctx, faceRings(face));
  }
  setFaceAlpha(state, state.baseAlpha * face.alpha);
  setFaceStroke(state, outline.color);
  ctx.lineWidth = lineWidth;
  if (face.glow) {
    ctx.shadowColor = face.glow;
    ctx.shadowBlur = 18;
  }
  ctx.stroke();
  if (face.glow) {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
  }
}

function pickStroke(
  input: UnitInput,
  definition: GeologyCategory | undefined,
  color: string,
): string {
  const emphasized = input.matched ? input.highlight?.stroke : undefined;
  return emphasized ?? definition?.stroke ?? input.options.stroke ?? shadeColor(color, 0.55);
}

function pickLineWidth(input: UnitInput, definition: GeologyCategory | undefined): number {
  const emphasized = input.matched ? input.highlight?.lineWidth : undefined;
  return (
    emphasized ?? definition?.lineWidth ?? input.options.lineWidth ?? (input.matched ? 2.5 : 1)
  );
}

function unitColor(input: UnitInput, definition: GeologyCategory | undefined): string {
  if (input.matched && input.highlight?.color) {
    return input.highlight.color;
  }
  return definition?.color ?? input.options.fallbackColor ?? input.frame.theme.muted;
}

function unitAlpha(input: UnitInput): number {
  const dim = !input.matched && input.highlight ? input.highlight.dim : 1;
  return (input.options.alpha ?? 1) * dim;
}

function unitHeight(input: UnitInput, definition: GeologyCategory | undefined): number {
  const lift = input.matched ? (input.highlight?.lift ?? 0) : 0;
  return resolveHeight(input.feature, input.options.height, definition?.extrude ?? 0) + lift;
}

function resolveUnitStyle(input: UnitInput): UnitStyle {
  const definition = input.category ? input.options.categories[input.category] : undefined;
  const color = unitColor(input, definition);
  const stroke = pickStroke(input, definition, color);
  const lineWidth = pickLineWidth(input, definition);
  const outline = input.matched && lineWidth > 0 ? { color: stroke, lineWidth } : undefined;
  return {
    color,
    alpha: unitAlpha(input),
    stroke,
    lineWidth,
    glow: input.matched ? input.highlight?.glow : undefined,
    heightMetres: unitHeight(input, definition),
    outline,
    matched: input.matched,
  };
}

interface FacePass {
  frame: Frame;
  options: GeologyOptions;
  highlight?: HighlightSpec;
  context: RenderContext;
}

function pushFeatureFaces(pass: FacePass, entry: CompiledFeature): void {
  const { frame, options, highlight, context } = pass;
  const category = resolveCategory(entry.feature, options.category);
  const matched = highlight ? highlight.test(entry.feature, category) : false;
  const style = resolveUnitStyle({
    frame,
    options,
    feature: entry.feature,
    category,
    matched,
    highlight,
  });
  style.heightMetres *= context.extrusionScale;
  for (const polygon of entry.polygons) {
    pushPolygon(context, polygon, style);
  }
}

/**
 * Draw categorized GeoJSON geology polygons with a perspective 3D camera.
 *
 * Each feature is classified into a rock unit (`categories`), projected through the
 * 3D camera, optionally extruded vertically (category `extrude` or per-feature
 * `height` in metres), depth-sorted with a painter's algorithm, and shaded on its
 * side walls. Pass `highlight` to dim everything except one unit or region.
 *
 * @param frame Current frame.
 * @param data GeoJSON polygons (FeatureCollection, Feature, or geometry).
 * @param options Categories, camera, highlight, height, and style options.
 *
 * @example
 * f.geology(units, {
 *   camera: f.camera3d,
 *   categories: { granite: { label: 'Granite', color: '#e08a9b', extrude: 700 } },
 *   highlight: 'granite',
 * });
 */
export function drawGeology(frame: Frame, data: GeoJSON, options: GeologyOptions): void {
  const highlight = normalizeHighlight(options.highlight);
  const camera = options.camera ?? frame.camera3d;
  const context: RenderContext = {
    camera,
    viewport: frame.size,
    projector: createProjector3D(camera, frame.size),
    point: { x: 0, y: 0, depth: 0 },
    faces: [],
    walls: options.walls !== false,
    extrusionScale: options.extrusionScale ?? 1,
  };
  const pass: FacePass = { frame, options, highlight, context };
  for (const entry of compileGeology(data)) {
    pushFeatureFaces(pass, entry);
  }
  context.faces.sort((a, b) => b.depth - a.depth);
  const { ctx } = frame;
  const state: FaceState = { ctx, baseAlpha: ctx.globalAlpha, alpha: ctx.globalAlpha };
  ctx.save();
  for (const face of context.faces) {
    drawFace(state, face);
  }
  const shared = countMatchedEdges(context.faces);
  for (const face of context.faces) {
    drawOutline(state, face, shared);
  }
  ctx.restore();
}

interface LegendRow {
  key: string;
  label: string;
  emphasized: boolean;
}

interface LegendLayout {
  rows: LegendRow[];
  categories: Record<string, GeologyCategory>;
  highlight?: string;
  at: Vec2;
  width: number;
  height: number;
  swatch: number;
  fontSize: number;
  rowHeight: number;
  gap: number;
  pad: number;
  titleHeight: number;
}

interface LegendTextMetrics {
  swatch: number;
  fontSize: number;
  rowHeight: number;
  gap: number;
  pad: number;
  titleHeight: number;
  width: number;
  height: number;
}

function legendTextMetrics(
  frame: Frame,
  labels: string[],
  options: GeologyLegendOptions,
): LegendTextMetrics {
  const swatch = options.swatchSize ?? 18;
  const fontSize = options.fontSize ?? frame.theme.fontSize.label;
  const rowHeight = Math.max(swatch, Math.round(fontSize * 0.95)) + 10;
  const gap = 14;
  const pad = 16;
  const maxLabel = Math.max(...labels.map((label) => frame.measureText(label, { fontSize })));
  const titleWidth = options.title
    ? frame.measureText(options.title, { fontSize: fontSize + 2 })
    : 0;
  const width = pad * 2 + swatch + gap + Math.max(maxLabel, titleWidth);
  const titleHeight = options.title ? fontSize + 18 : 0;
  const height = pad * 2 + titleHeight + labels.length * rowHeight;
  return { swatch, fontSize, rowHeight, gap, pad, titleHeight, width, height };
}

function resolveLegendPosition(
  frame: Frame,
  options: GeologyLegendOptions,
  size: { width: number; height: number },
): Vec2 {
  if (options.at) {
    return options.at;
  }
  const margin = options.margin ?? 40;
  const position = options.position ?? 'bottom-left';
  const x = position.endsWith('right') ? frame.width - margin - size.width : margin;
  const y = position.startsWith('top') ? margin : frame.height - margin - size.height;
  return [x, y];
}

function makeLegendLayout(
  frame: Frame,
  categories: Record<string, GeologyCategory>,
  options: GeologyLegendOptions,
): LegendLayout | null {
  const keys = options.entries ?? Object.keys(categories);
  if (keys.length === 0) {
    return null;
  }
  const rows: LegendRow[] = keys.map((key) => ({
    key,
    label: categories[key]?.label ?? key,
    emphasized: options.highlight === undefined || options.highlight === key,
  }));
  const metrics = legendTextMetrics(
    frame,
    rows.map((row) => row.label),
    options,
  );
  const at = resolveLegendPosition(frame, options, metrics);
  return { rows, categories, highlight: options.highlight, at, ...metrics };
}

function mixGrey(color: string, amount: number): string {
  const rgb = parseHex(color);
  if (!rgb) {
    return color;
  }
  const grey = (rgb[0] + rgb[1] + rgb[2]) / 3;
  const mix = (value: number) => Math.round(value + (grey - value) * amount);
  return `rgb(${mix(rgb[0])}, ${mix(rgb[1])}, ${mix(rgb[2])})`;
}

function drawLegendRow(frame: Frame, layout: LegendLayout, row: LegendRow, y: number): void {
  const emphasized = layout.highlight === row.key;
  const alphas = emphasized ? 1 : 0.45;
  const rowAlpha = layout.highlight === undefined || row.emphasized ? 1 : 0.55;
  frame.withAlpha(rowAlpha, () => {
    frame.withAlpha(alphas, () => {
      frame.roundedRect([layout.at[0] + layout.pad, y, layout.swatch, layout.swatch], 4, {
        fill: mixGrey(
          layout.categories[row.key]?.color ?? frame.theme.muted,
          emphasized ? 0 : 0.45,
        ),
        stroke: emphasized ? frame.theme.foreground : 'rgba(0, 0, 0, 0)',
        lineWidth: emphasized ? 2.5 : 0,
      });
    });
    const x = layout.at[0] + layout.pad + layout.swatch + layout.gap;
    frame.text(row.label, x, y + layout.swatch / 2, {
      fontSize: layout.fontSize,
      color: frame.theme.foreground,
      align: 'left',
      baseline: 'middle',
      fontWeight: emphasized ? 700 : 400,
    });
  });
}

/**
 * Draw a geology legend from category definitions: color swatches plus labels on a
 * frosted plate in a viewport corner (or at an explicit screen position).
 *
 * @param frame Current frame.
 * @param categories Category definitions keyed by unit name.
 * @param options Entries, position, highlight, title, and sizing options.
 *
 * @example
 * f.geologyLegend(categories, { highlight: 'granite', title: 'Bedrock' });
 */
export function drawGeologyLegend(
  frame: Frame,
  categories: Record<string, GeologyCategory>,
  options: GeologyLegendOptions = {},
): void {
  const layout = makeLegendLayout(frame, categories, options);
  if (!layout) {
    return;
  }
  const content = () => {
    let y = layout.at[1] + layout.pad;
    if (options.title) {
      frame.text(options.title, layout.at[0] + layout.pad, y + layout.fontSize + 2, {
        fontSize: layout.fontSize + 2,
        fontWeight: 700,
        color: frame.theme.foreground,
        align: 'left',
      });
      y += layout.titleHeight;
    }
    layout.rows.forEach((row, index) => {
      drawLegendRow(frame, layout, row, y + index * layout.rowHeight);
    });
  };
  frame.withAlpha(options.alpha ?? 1, () => {
    if (options.plate === false) {
      content();
      return;
    }
    frame.plate([layout.at[0], layout.at[1], layout.width, layout.height], {}, content);
  });
}
