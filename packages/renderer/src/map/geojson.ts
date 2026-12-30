/** @layout GeoJSON and graticule rendering in world coordinates */

import type { Bounds, Camera, Vec2 } from '../core/camera.ts';
import { screenToWorld } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createPath2D } from '../core/platform.ts';
import { isAttributed } from '../draw/attribution.ts';
import { drawCachedLayer } from '../draw/layer-cache.ts';
import { applyShapeStyle, type ShapeStyle, toShapeStyle } from '../draw/shapes.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';
import {
  buildSpatialIndex,
  querySpatialIndex,
  snapSpatialBounds,
  type SpatialIndex,
} from './spatial-index.ts';

/** GeoJSON position `[lon, lat]` or `[lon, lat, altitude]` in degrees. */
export type Position = [number, number] | [number, number, number];
/** GeoJSON geometry object (Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, or GeometryCollection). */
export type GeoJSONGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
  | { type: 'GeometryCollection'; geometries: GeoJSONGeometry[] };

/** GeoJSON Feature with optional properties and a nullable geometry. */
export interface GeoJSONFeature {
  /** Always `'Feature'`. */
  type: 'Feature';
  /** Optional feature id. */
  id?: string | number;
  /** Arbitrary feature properties (e.g. `layer` for OSM data). */
  properties?: Record<string, unknown>;
  /** Feature geometry, or `null` for an empty feature. */
  geometry: GeoJSONGeometry | null;
}

/** GeoJSON FeatureCollection. */
export interface GeoJSONFeatureCollection {
  /** Always `'FeatureCollection'`. */
  type: 'FeatureCollection';
  /** Features in the collection. */
  features: GeoJSONFeature[];
}

/** Any GeoJSON value accepted by `drawGeoJSON()` and `f.geo()`. */
export type GeoJSON = GeoJSONFeatureCollection | GeoJSONFeature | GeoJSONGeometry;

/** Zoom-aware level-of-detail rules for `drawGeoJSON()` / `f.geo()` / `f.osm()`. */
export interface GeoJSONLod {
  /** Skip non-point features whose on-screen bbox longest side is below this many pixels (0 disables). */
  minFeatureSize?: number;
  /** Per-layer minimum on-screen bbox size in pixels, keyed by `properties.layer`. */
  layerMinSize?: Record<string, number>;
  /** Per-layer camera zoom visibility ranges, keyed by `properties.layer`. */
  layerZooms?: Record<string, { minZoom?: number; maxZoom?: number }>;
}

/** Style options for `drawGeoJSON()` / `f.geo()`. */
export interface GeoJSONStyle extends ShapeStyle {
  /** Apply this camera before drawing (otherwise caller must set the transform). */
  camera?: Camera;
  /**
   * Per-feature style override, e.g. to highlight one country.
   * Must be pure: compiled paths are cached by data object, base style, and
   * feature-style results, so changing results rebuild the cache.
   */
  featureStyle?: (feature: GeoJSONFeature, index: number) => ShapeStyle | undefined;
  /** Point radius in screen pixels (default 6). */
  radius?: number;
  /** Skip features outside the visible viewport plus margin (default true). */
  cull?: boolean;
  /** Extra screen-pixel culling margin beyond stroke and shadow extents (default 2). */
  cullMargin?: number;
  /** Zoom-aware level-of-detail filter (default off). */
  lod?: GeoJSONLod;
}

type FeatureStyle = (feature: GeoJSONFeature, index: number) => ShapeStyle | undefined;

interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
}

interface PathUnit {
  kind: 'path';
  lines: Vec2[][];
  polygons: Vec2[][][];
}

interface PointUnit {
  kind: 'point';
  at: Vec2;
}

type DrawUnit = PathUnit | PointUnit;

interface UnitPaths {
  fill?: Path2D;
  stroke?: Path2D;
}

interface StyleGroup {
  key: string;
  style: ShapeStyle;
  batched: boolean;
  hasFill: boolean;
  hasStroke: boolean;
  units: DrawUnit[];
  fillPath?: Path2D;
  strokePath?: Path2D;
  pathsBuilt?: boolean;
  unitPaths?: UnitPaths[];
}

interface FeatureEntry {
  geometry: GeoJSONGeometry | null;
  style: ShapeStyle;
  key: string;
  layer: string | undefined;
}

interface PlannedFeature {
  style: ShapeStyle;
  key: string;
  units: DrawUnit[];
  layer: string | undefined;
  pointOnly: boolean;
  bounds: Bounds | null;
  vertices: number;
}

interface VisiblePlan {
  groups: StyleGroup[];
}

interface CompiledPlan {
  featureStyle?: FeatureStyle;
  featureStyleKeys: string[];
  features: PlannedFeature[];
  vertices: number;
  index: SpatialIndex;
  marginPx: number;
  hasPoints: boolean;
  visible: Map<string, VisiblePlan>;
}

interface GroupDraw {
  ctx: CanvasRenderingContext2D;
  radius: number | undefined;
  zoom: number;
  hasFill: boolean;
  hasStroke: boolean;
}

interface StyleState {
  ctx: CanvasRenderingContext2D;
  baseAlpha: number;
  fill?: string;
  stroke?: string;
  lineWidth?: number;
  lineCap?: string;
  lineJoin?: string;
  lineDash?: string;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  alpha?: number;
}

const planCache = new WeakMap<object, Map<string, CompiledPlan>>();
const spatialIndexCache = new WeakMap<object, SpatialIndex>();

function project(position: Position): Vec2 {
  return lonLatToWorld([position[0] as number, position[1] as number]);
}

function projectRing(ring: Position[]): Vec2[] {
  return ring.map(project);
}

function projectLines(lines: Position[][]): Vec2[][] {
  return lines.map(projectRing);
}

function pointInRing(point: Vec2, ring: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    const crosses = a[1] > point[1] !== b[1] > point[1];
    if (crosses && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function ringInteriorPoint(ring: Vec2[]): Vec2 | null {
  const sign = ringArea(ring) >= 0 ? 1 : -1;
  for (let index = 0; index < ring.length; index++) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    if (length === 0) {
      continue;
    }
    const scale = length * 1e-3 * sign;
    const candidate: Vec2 = [
      (a[0] + b[0]) / 2 - (dy / length) * scale,
      (a[1] + b[1]) / 2 + (dx / length) * scale,
    ];
    if (pointInRing(candidate, ring)) {
      return candidate;
    }
  }
  return null;
}

function holeInsideOuter(outer: Vec2[], hole: Vec2[]): boolean {
  if (Math.abs(ringArea(hole)) >= Math.abs(ringArea(outer))) {
    return false;
  }
  const point = ringInteriorPoint(hole);
  return point !== null && pointInRing(point, outer);
}

function projectPolygon(rings: Position[][]): Vec2[][] {
  const projected = rings.map(projectRing);
  const outer = projected[0];
  if (!outer || projected.length <= 1) {
    return projected;
  }
  return [outer, ...projected.slice(1).filter((hole) => holeInsideOuter(outer, hole))];
}

function projectPolygons(polygons: Position[][][]): Vec2[][][] {
  return polygons.map(projectPolygon);
}

function collectShapeGeometry(geometry: GeoJSONGeometry, units: DrawUnit[]): void {
  if (geometry.type === 'LineString') {
    units.push({ kind: 'path', lines: [projectRing(geometry.coordinates)], polygons: [] });
    return;
  }
  if (geometry.type === 'MultiLineString') {
    units.push({ kind: 'path', lines: projectLines(geometry.coordinates), polygons: [] });
    return;
  }
  if (geometry.type === 'Polygon') {
    units.push({ kind: 'path', lines: [], polygons: [projectPolygon(geometry.coordinates)] });
    return;
  }
  if (geometry.type === 'MultiPolygon') {
    units.push({ kind: 'path', lines: [], polygons: projectPolygons(geometry.coordinates) });
  }
}

function collectGeometry(geometry: GeoJSONGeometry | null, units: DrawUnit[]): void {
  if (!geometry) {
    return;
  }
  if (geometry.type === 'Point') {
    units.push({ kind: 'point', at: project(geometry.coordinates) });
    return;
  }
  if (geometry.type === 'MultiPoint') {
    for (const position of geometry.coordinates) {
      units.push({ kind: 'point', at: project(position) });
    }
    return;
  }
  if (geometry.type === 'GeometryCollection') {
    for (const child of geometry.geometries) {
      collectGeometry(child, units);
    }
    return;
  }
  collectShapeGeometry(geometry, units);
}

function or<T>(value: T | undefined, fallback: T): T {
  return value ?? fallback;
}

function paintColor(value: string | undefined): string | null {
  return value && value !== 'transparent' ? value : null;
}

function paintDash(value: number[] | undefined): number[] | null {
  return value && value.length > 0 ? value : null;
}

function styleKey(style: ShapeStyle): string {
  const s = toShapeStyle(style);
  return JSON.stringify([
    paintColor(s.fill),
    paintColor(s.stroke),
    or(s.lineWidth, 1),
    or(s.alpha, 1),
    paintDash(s.lineDash),
    or(s.lineCap, 'round'),
    or(s.lineJoin, 'round'),
    paintColor(s.shadowColor),
    or(s.shadowBlur, 0),
    or(s.shadowOffsetX, 0),
    or(s.shadowOffsetY, 0),
  ]);
}

function mergeStyle(base: ShapeStyle, override: ShapeStyle | undefined): ShapeStyle {
  if (!override) {
    return base;
  }
  return { ...base, ...toShapeStyle(override) };
}

function featureLayer(feature: GeoJSONFeature): string | undefined {
  const layer = feature.properties?.layer;
  return typeof layer === 'string' ? layer : undefined;
}

function resolveEntries(
  data: GeoJSON,
  baseStyle: ShapeStyle,
  featureStyle?: FeatureStyle,
): FeatureEntry[] {
  if (data.type === 'FeatureCollection') {
    return data.features.map((feature, index) => {
      const style = mergeStyle(baseStyle, featureStyle?.(feature, index));
      return {
        geometry: feature.geometry,
        style,
        key: styleKey(style),
        layer: featureLayer(feature),
      };
    });
  }
  if (data.type === 'Feature') {
    const style = mergeStyle(baseStyle, featureStyle?.(data, 0));
    return [{ geometry: data.geometry, style, key: styleKey(style), layer: featureLayer(data) }];
  }
  const style = mergeStyle(baseStyle, undefined);
  return [{ geometry: data, style, key: styleKey(style), layer: undefined }];
}

function canBatch(style: ShapeStyle): boolean {
  const s = toShapeStyle(style);
  if (or(s.alpha, 1) < 1) {
    return false;
  }
  if (paintColor(s.fill) !== null && paintColor(s.stroke) !== null) {
    return false;
  }
  if (or(s.shadowBlur, 0) > 0) {
    return false;
  }
  return paintDash(s.lineDash) === null;
}

function createGroup(feature: PlannedFeature): StyleGroup {
  return {
    key: feature.key,
    style: feature.style,
    batched: canBatch(feature.style),
    hasFill: paintColor(feature.style.fill) !== null,
    hasStroke: paintColor(feature.style.stroke) !== null,
    units: [],
  };
}

function addUnitPoints(unit: DrawUnit, add: (p: Vec2) => void): void {
  if (unit.kind === 'point') {
    add(unit.at);
    return;
  }
  for (const line of unit.lines) {
    line.forEach(add);
  }
  for (const polygon of unit.polygons) {
    for (const ring of polygon) {
      ring.forEach(add);
    }
  }
}

function boundsOfUnits(units: DrawUnit[]): { bounds: Bounds; vertices: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let vertices = 0;
  const add = (p: Vec2): void => {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
    vertices++;
  };
  for (const unit of units) {
    addUnitPoints(unit, add);
  }
  return Number.isFinite(minX) ? { bounds: { minX, minY, maxX, maxY }, vertices } : null;
}

function planFeature(entry: FeatureEntry): PlannedFeature {
  const units: DrawUnit[] = [];
  collectGeometry(entry.geometry, units);
  const pointOnly = units.length > 0 && units.every((unit) => unit.kind === 'point');
  const measured = boundsOfUnits(units);
  return {
    style: entry.style,
    key: entry.key,
    units,
    layer: entry.layer,
    pointOnly,
    bounds: measured?.bounds ?? null,
    vertices: measured?.vertices ?? 0,
  };
}

function styleMarginPx(style: ShapeStyle): number {
  const stroke = style.lineWidth ?? style.width ?? 1;
  const shadow = (style.shadowBlur ?? 0) * 2;
  const offset = Math.max(Math.abs(style.shadowOffsetX ?? 0), Math.abs(style.shadowOffsetY ?? 0));
  return stroke + shadow + offset;
}

function compilePlan(
  data: GeoJSON,
  entries: FeatureEntry[],
  featureStyle?: FeatureStyle,
): CompiledPlan {
  const features = entries.map(planFeature);
  const index = spatialIndexCache.get(data) ?? buildSpatialIndex(features.map((f) => f.bounds));
  spatialIndexCache.set(data, index);
  return {
    featureStyle,
    featureStyleKeys: entries.map((entry) => entry.key),
    features,
    vertices: features.reduce((sum, feature) => sum + feature.vertices, 0),
    index,
    marginPx: features.reduce((max, feature) => Math.max(max, styleMarginPx(feature.style)), 0),
    hasPoints: features.some((feature) => feature.pointOnly),
    visible: new Map(),
  };
}

function keysMatch(plan: CompiledPlan, entries: FeatureEntry[]): boolean {
  if (plan.featureStyleKeys.length !== entries.length) {
    return false;
  }
  return plan.featureStyleKeys.every((key, index) => key === entries[index]!.key);
}

function getPlan(data: GeoJSON, baseStyle: ShapeStyle, featureStyle?: FeatureStyle): CompiledPlan {
  const baseKey = styleKey(baseStyle);
  let byBase = planCache.get(data);
  if (!byBase) {
    byBase = new Map();
    planCache.set(data, byBase);
  }
  const existing = byBase.get(baseKey);
  if (existing && existing.featureStyle === featureStyle) {
    return existing;
  }
  const entries = resolveEntries(data, baseStyle, featureStyle);
  if (existing && keysMatch(existing, entries)) {
    existing.featureStyle = featureStyle;
    return existing;
  }
  const plan = compilePlan(data, entries, featureStyle);
  byBase.set(baseKey, plan);
  return plan;
}

const VISIBLE_PLAN_LIMIT = 8;
const SNAP_MIN_VERTICES = 1024;
const lodKeyCache = new WeakMap<object, string>();

interface SelectionOptions {
  camera: Camera;
  margin: number;
  cull: boolean | undefined;
}

/**
 * Quantize the culling region of large datasets to the spatial index grid so nearby
 * cameras reuse the cached visible plan and its compiled paths; small datasets keep
 * exact per-view culling since rebuilding them is cheap.
 */
function visibleBounds(
  plan: CompiledPlan,
  frame: Frame,
  options: SelectionOptions,
): Bounds | undefined {
  const { camera, margin, cull } = options;
  if (cull === false) {
    return undefined;
  }
  const raw = viewportBounds(frame, camera, margin);
  return plan.vertices >= SNAP_MIN_VERTICES ? snapSpatialBounds(plan.index, raw) : raw;
}

function lodKey(lod: GeoJSONLod | undefined): string {
  if (!lod) {
    return '';
  }
  const cached = lodKeyCache.get(lod);
  if (cached !== undefined) {
    return cached;
  }
  const key = JSON.stringify(lod);
  lodKeyCache.set(lod, key);
  return key;
}

function viewportBounds(frame: Frame, camera: Camera, marginPx: number): Bounds {
  const corners: Vec2[] = [
    [-marginPx, -marginPx],
    [frame.width + marginPx, -marginPx],
    [frame.width + marginPx, frame.height + marginPx],
    [-marginPx, frame.height + marginPx],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const corner of corners) {
    const [x, y] = screenToWorld(corner, camera, frame.size);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

function zoomVisible(feature: PlannedFeature, lod: GeoJSONLod, zoom: number): boolean {
  const range = feature.layer !== undefined ? lod.layerZooms?.[feature.layer] : undefined;
  if (!range) {
    return true;
  }
  if (range.minZoom !== undefined && zoom < range.minZoom) {
    return false;
  }
  return !(range.maxZoom !== undefined && zoom > range.maxZoom);
}

function sizeVisible(feature: PlannedFeature, lod: GeoJSONLod, zoom: number): boolean {
  if (feature.pointOnly) {
    return true;
  }
  const layerMin = feature.layer !== undefined ? lod.layerMinSize?.[feature.layer] : undefined;
  const minSize = layerMin ?? lod.minFeatureSize ?? 0;
  if (minSize <= 0) {
    return true;
  }
  const box = feature.bounds;
  if (!box) {
    return false;
  }
  return Math.max(box.maxX - box.minX, box.maxY - box.minY) * zoom >= minSize;
}

function passesLod(feature: PlannedFeature, zoom: number, lod: GeoJSONLod | undefined): boolean {
  if (!lod) {
    return true;
  }
  return zoomVisible(feature, lod, zoom) && sizeVisible(feature, lod, zoom);
}

function selectFeatures(
  plan: CompiledPlan,
  bounds: Bounds | undefined,
  zoom: number,
  lod: GeoJSONLod | undefined,
): number[] {
  const candidates = bounds
    ? querySpatialIndex(plan.index, bounds)
    : plan.features.map((_, index) => index);
  if (!lod) {
    return candidates;
  }
  return candidates.filter((index) => passesLod(plan.features[index]!, zoom, lod));
}

function buildVisiblePlan(plan: CompiledPlan, indices: number[]): VisiblePlan {
  const groups: StyleGroup[] = [];
  let current: StyleGroup | undefined;
  for (const index of indices) {
    const feature = plan.features[index]!;
    if (!current || current.key !== feature.key) {
      current = createGroup(feature);
      groups.push(current);
    }
    for (const unit of feature.units) {
      current.units.push(unit);
    }
  }
  for (const group of groups) {
    if (group.batched && group.units.some((unit) => unit.kind === 'point')) {
      group.batched = false;
    }
  }
  return { groups };
}

function visiblePlanKey(
  bounds: Bounds | undefined,
  zoom: number,
  lod: GeoJSONLod | undefined,
): string {
  if (!bounds && !lod) {
    return '*';
  }
  const region = bounds ? `${bounds.minX},${bounds.minY},${bounds.maxX},${bounds.maxY}` : '*';
  const zoomPart = lod ? `${zoom}` : '';
  return `${region}|${zoomPart}|${lodKey(lod)}`;
}

function resolveVisiblePlan(
  plan: CompiledPlan,
  bounds: Bounds | undefined,
  zoom: number,
  lod: GeoJSONLod | undefined,
): VisiblePlan {
  const key = visiblePlanKey(bounds, zoom, lod);
  const hit = plan.visible.get(key);
  if (hit) {
    plan.visible.delete(key);
    plan.visible.set(key, hit);
    return hit;
  }
  const visible = buildVisiblePlan(plan, selectFeatures(plan, bounds, zoom, lod));
  plan.visible.set(key, visible);
  if (plan.visible.size > VISIBLE_PLAN_LIMIT) {
    const oldest = plan.visible.keys().next().value;
    if (oldest !== undefined) {
      plan.visible.delete(oldest);
    }
  }
  return visible;
}

function traceLine(sink: PathSink, line: Vec2[]): void {
  if (line.length === 0) {
    return;
  }
  sink.moveTo(line[0]![0], line[0]![1]);
  for (let i = 1; i < line.length; i++) {
    sink.lineTo(line[i]![0], line[i]![1]);
  }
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

function traceRing(sink: PathSink, ring: Vec2[], reverse: boolean): void {
  if (ring.length === 0) {
    return;
  }
  if (reverse) {
    sink.moveTo(ring[ring.length - 1]![0], ring[ring.length - 1]![1]);
    for (let i = ring.length - 2; i >= 0; i--) {
      sink.lineTo(ring[i]![0], ring[i]![1]);
    }
  } else {
    sink.moveTo(ring[0]![0], ring[0]![1]);
    for (let i = 1; i < ring.length; i++) {
      sink.lineTo(ring[i]![0], ring[i]![1]);
    }
  }
  sink.closePath();
}

function tracePolygon(sink: PathSink, rings: Vec2[][], normalize: boolean): void {
  rings.forEach((ring, index) => {
    const area = normalize ? ringArea(ring) : 0;
    const reverse = normalize && (index === 0 ? area < 0 : area > 0);
    traceRing(sink, ring, reverse);
  });
}

function tracePolygons(sink: PathSink, polygons: Vec2[][][], normalize: boolean): void {
  for (const polygon of polygons) {
    tracePolygon(sink, polygon, normalize);
  }
}

function traceUnit(sink: PathSink, unit: PathUnit, normalize: boolean): void {
  for (const line of unit.lines) {
    traceLine(sink, line);
  }
  tracePolygons(sink, unit.polygons, normalize);
}

function traceGroupPath(group: StyleGroup, fill: boolean): Path2D | undefined {
  const path = createPath2D();
  if (!path) {
    return undefined;
  }
  for (const unit of group.units) {
    if (unit.kind !== 'path') {
      continue;
    }
    if (fill) {
      tracePolygons(path, unit.polygons, true);
    } else {
      traceUnit(path, unit, false);
    }
  }
  return path;
}

function buildBatchedPaths(group: StyleGroup): boolean {
  const fill = group.hasFill ? traceGroupPath(group, true) : undefined;
  if (group.hasFill && !fill) {
    return false;
  }
  const stroke = group.hasStroke ? traceGroupPath(group, false) : undefined;
  if (group.hasStroke && !stroke) {
    return false;
  }
  group.fillPath = fill;
  group.strokePath = stroke;
  return true;
}

function traceUnitPath(unit: PathUnit, fill: boolean): Path2D | undefined {
  const path = createPath2D();
  if (!path) {
    return undefined;
  }
  if (fill) {
    tracePolygons(path, unit.polygons, false);
  } else {
    traceUnit(path, unit, false);
  }
  return path;
}

function buildUnitPath(unit: PathUnit, group: StyleGroup): UnitPaths {
  const paths: UnitPaths = {};
  if (group.hasFill && unit.polygons.length > 0) {
    paths.fill = traceUnitPath(unit, true);
  }
  if (!group.hasStroke || (unit.lines.length === 0 && unit.polygons.length === 0)) {
    return paths;
  }
  if (unit.lines.length === 0 && paths.fill) {
    paths.stroke = paths.fill;
    return paths;
  }
  paths.stroke = traceUnitPath(unit, false);
  return paths;
}

function buildUnitPaths(group: StyleGroup): UnitPaths[] | undefined {
  if (!createPath2D()) {
    return undefined;
  }
  return group.units.map((unit) => (unit.kind === 'path' ? buildUnitPath(unit, group) : {}));
}

function ensurePaths(group: StyleGroup): boolean {
  if (group.batched) {
    if (!group.pathsBuilt) {
      group.pathsBuilt = buildBatchedPaths(group);
    }
    return group.pathsBuilt;
  }
  if (!group.unitPaths) {
    group.unitPaths = buildUnitPaths(group);
  }
  return group.unitPaths !== undefined;
}

function drawPoint(state: GroupDraw, at: Vec2): void {
  state.ctx.beginPath();
  state.ctx.arc(at[0], at[1], (state.radius ?? 6) / state.zoom, 0, Math.PI * 2);
  if (state.hasFill) {
    state.ctx.fill();
  }
  if (state.hasStroke) {
    state.ctx.stroke();
  }
}

function drawBatchedPaths(state: GroupDraw, group: StyleGroup): void {
  if (state.hasFill && group.fillPath) {
    state.ctx.fill(group.fillPath, 'nonzero');
  }
  if (state.hasStroke && group.strokePath) {
    state.ctx.stroke(group.strokePath);
  }
}

function traceBatched(state: GroupDraw, group: StyleGroup, fill: boolean): void {
  state.ctx.beginPath();
  for (const unit of group.units) {
    if (unit.kind !== 'path') {
      continue;
    }
    if (fill) {
      tracePolygons(state.ctx, unit.polygons, true);
    } else {
      traceUnit(state.ctx, unit, false);
    }
  }
}

function drawBatchedFallback(state: GroupDraw, group: StyleGroup): void {
  if (state.hasFill) {
    traceBatched(state, group, true);
    state.ctx.fill('nonzero');
  }
  if (state.hasStroke) {
    traceBatched(state, group, false);
    state.ctx.stroke();
  }
}

function drawBatchedGroup(state: GroupDraw, group: StyleGroup): void {
  if (!state.hasFill && !state.hasStroke) {
    return;
  }
  if (ensurePaths(group)) {
    drawBatchedPaths(state, group);
    return;
  }
  drawBatchedFallback(state, group);
}

function drawUnitFallback(state: GroupDraw, unit: PathUnit): void {
  const hasPolygons = unit.polygons.length > 0;
  const hasLines = unit.lines.length > 0;
  if (state.hasFill && hasPolygons) {
    state.ctx.beginPath();
    tracePolygons(state.ctx, unit.polygons, false);
    state.ctx.fill('evenodd');
  }
  if (state.hasStroke && (hasLines || hasPolygons)) {
    state.ctx.beginPath();
    traceUnit(state.ctx, unit, false);
    state.ctx.stroke();
  }
}

function drawUnits(state: GroupDraw, group: StyleGroup): void {
  const paths = ensurePaths(group) ? group.unitPaths : undefined;
  group.units.forEach((unit, index) => {
    if (unit.kind === 'point') {
      drawPoint(state, unit.at);
      return;
    }
    const unitPath = paths?.[index];
    if (!unitPath) {
      drawUnitFallback(state, unit);
      return;
    }
    if (state.hasFill && unitPath.fill) {
      state.ctx.fill(unitPath.fill, 'evenodd');
    }
    if (state.hasStroke && unitPath.stroke) {
      state.ctx.stroke(unitPath.stroke);
    }
  });
}

function createStyleState(ctx: CanvasRenderingContext2D): StyleState {
  return { ctx, baseAlpha: ctx.globalAlpha };
}

function applyFillStyle(state: StyleState, style: ShapeStyle): void {
  const fill = style.fill ?? 'transparent';
  if (state.fill === fill) {
    return;
  }
  state.ctx.fillStyle = fill;
  state.fill = fill;
}

function applyStrokeStyle(state: StyleState, style: ShapeStyle, zoom: number): void {
  const stroke = style.stroke ?? 'transparent';
  if (state.stroke !== stroke) {
    state.ctx.strokeStyle = stroke;
    state.stroke = stroke;
  }
  const lineWidth = (style.lineWidth ?? style.width ?? 1) / zoom;
  if (state.lineWidth !== lineWidth) {
    state.ctx.lineWidth = lineWidth;
    state.lineWidth = lineWidth;
  }
}

function applyAlpha(state: StyleState, style: ShapeStyle): void {
  const alpha = state.baseAlpha * (style.alpha ?? 1);
  if (state.alpha === alpha) {
    return;
  }
  state.ctx.globalAlpha = alpha;
  state.alpha = alpha;
}

function setStringState(
  state: StyleState,
  key: 'lineCap' | 'lineJoin' | 'lineDash' | 'shadowColor',
  value: string,
  apply: (ctx: CanvasRenderingContext2D) => void,
): void {
  if (state[key] === value) {
    return;
  }
  apply(state.ctx);
  state[key] = value;
}

function setNumberState(
  state: StyleState,
  key: 'lineWidth' | 'shadowBlur' | 'shadowOffsetX' | 'shadowOffsetY' | 'alpha',
  value: number,
  apply: (ctx: CanvasRenderingContext2D) => void,
): void {
  if (state[key] === value) {
    return;
  }
  apply(state.ctx);
  state[key] = value;
}

function applyStrokeExtras(state: StyleState, style: ShapeStyle): void {
  const lineCap = style.lineCap ?? 'round';
  setStringState(state, 'lineCap', lineCap, (ctx) => {
    ctx.lineCap = lineCap;
  });
  const lineJoin = style.lineJoin ?? 'round';
  setStringState(state, 'lineJoin', lineJoin, (ctx) => {
    ctx.lineJoin = lineJoin;
  });
  const dash = style.lineDash && style.lineDash.length > 0 ? style.lineDash.join(',') : '';
  setStringState(state, 'lineDash', dash, (ctx) => {
    ctx.setLineDash(style.lineDash ?? []);
  });
}

function applyShadow(state: StyleState, style: ShapeStyle): void {
  const shadowColor = style.shadowColor ?? 'transparent';
  setStringState(state, 'shadowColor', shadowColor, (ctx) => {
    ctx.shadowColor = shadowColor;
  });
  const shadowBlur = style.shadowBlur ?? 0;
  setNumberState(state, 'shadowBlur', shadowBlur, (ctx) => {
    ctx.shadowBlur = shadowBlur;
  });
  const shadowOffsetX = style.shadowOffsetX ?? 0;
  setNumberState(state, 'shadowOffsetX', shadowOffsetX, (ctx) => {
    ctx.shadowOffsetX = shadowOffsetX;
  });
  const shadowOffsetY = style.shadowOffsetY ?? 0;
  setNumberState(state, 'shadowOffsetY', shadowOffsetY, (ctx) => {
    ctx.shadowOffsetY = shadowOffsetY;
  });
}

function applyGroupStyle(state: StyleState, group: StyleGroup, zoom: number): void {
  if (group.hasFill) {
    applyFillStyle(state, group.style);
  }
  if (group.hasStroke) {
    applyStrokeStyle(state, group.style, zoom);
  }
  applyAlpha(state, group.style);
  applyStrokeExtras(state, group.style);
  applyShadow(state, group.style);
}

function drawGroup(state: GroupDraw, group: StyleGroup): void {
  state.hasFill = group.hasFill;
  state.hasStroke = group.hasStroke;
  if (group.batched) {
    drawBatchedGroup(state, group);
  } else {
    drawUnits(state, group);
  }
}

/**
 * Project and draw GeoJSON (FeatureCollection, Feature, or bare geometry).
 *
 * Features are projected once and cached per data object; opaque single-paint
 * runs batch into one `Path2D` per contiguous run, while translucent or
 * fill+stroke styles keep per-feature paths to preserve overlap darkening.
 * By default features outside the visible viewport (plus a stroke/shadow
 * margin) are culled through a cached spatial index, and an optional `lod`
 * filter drops tiny or layer-specific detail by zoom.
 *
 * @param frame Current frame.
 * @param data GeoJSON FeatureCollection, Feature, or geometry.
 * @param style Style options; stroke widths are screen pixels.
 */
export function drawGeoJSON(frame: Frame, data: GeoJSON, style: GeoJSONStyle = {}): void {
  if (isAttributed(data)) {
    frame.credit(data);
  }
  const draw = () => {
    const { camera: _camera, featureStyle, radius, cull, cullMargin, lod, ...rest } = style;
    const baseStyle = toShapeStyle(rest);
    const plan = getPlan(data, baseStyle, featureStyle);
    const zoom = frame.camera.zoom;
    const pointMargin = plan.hasPoints ? (radius ?? 6) : 0;
    const margin = (cullMargin ?? 2) + plan.marginPx + pointMargin;
    const bounds = visibleBounds(plan, frame, { camera: frame.camera, margin, cull });
    const visible = resolveVisiblePlan(plan, bounds, zoom, lod);
    const styleState = createStyleState(frame.ctx);
    const drawState: GroupDraw = {
      ctx: frame.ctx,
      radius,
      zoom,
      hasFill: false,
      hasStroke: false,
    };
    for (const group of visible.groups) {
      applyGroupStyle(styleState, group, zoom);
      drawGroup(drawState, group);
    }
  };

  frame.withCamera(style.camera ?? frame.camera, draw);
}

/** Options for `drawGraticule()` / `f.grid()`. */
export interface GraticuleOptions {
  /** Camera to draw with (default `frame.camera`). */
  camera?: Camera;
  /** Degrees between meridians/parallels (default 15). */
  step?: number;
  /** Line color (default `theme.grid`). */
  stroke?: string;
  /** Line width in screen pixels (default 1). */
  lineWidth?: number;
  /** Shorter alias for `lineWidth`. */
  width?: number;
  /** Line opacity (default 0.7). */
  alpha?: number;
  /** Draw degree labels along the edges (default false; `worldLayer()` defaults to true). */
  labels?: boolean;
}

interface GraticuleGrid {
  step: number;
  stroke: string;
  lineWidth: number;
  alpha: number;
  labels: boolean;
  camera: Camera;
}

function resolveGrid(frame: Frame, options: GraticuleOptions): GraticuleGrid {
  return {
    step: options.step ?? 15,
    stroke: options.stroke ?? frame.theme.grid,
    lineWidth: options.lineWidth ?? options.width ?? 1,
    alpha: options.alpha ?? 0.7,
    labels: options.labels ?? false,
    camera: options.camera ?? frame.camera,
  };
}

function screenBounds(frame: Frame, camera: Camera): Bounds {
  const screenCorners: Vec2[] = [
    [0, 0],
    [frame.width, 0],
    [0, frame.height],
    [frame.width, frame.height],
  ];
  const corners = screenCorners.map((p) => screenToWorld(p, camera, frame.size));
  return {
    minX: Math.min(...corners.map((p) => p[0])),
    maxX: Math.max(...corners.map((p) => p[0])),
    minY: Math.min(...corners.map((p) => p[1])),
    maxY: Math.max(...corners.map((p) => p[1])),
  };
}

function drawGridLines(frame: Frame, grid: GraticuleGrid, bounds: Bounds): void {
  const style: ShapeStyle = {
    stroke: grid.stroke,
    lineWidth: grid.lineWidth / grid.camera.zoom,
    alpha: grid.alpha,
  };
  frame.withCamera(grid.camera, () => {
    const { ctx } = frame;
    ctx.save();
    applyShapeStyle(ctx, style);
    for (let lon = -180; lon <= 180; lon += grid.step) {
      const x = lonLatToWorld([lon, 0] satisfies LonLat)[0];
      if (x >= bounds.minX && x <= bounds.maxX) {
        ctx.beginPath();
        ctx.moveTo(x, bounds.minY);
        ctx.lineTo(x, bounds.maxY);
        ctx.stroke();
      }
    }
    for (let lat = -75; lat <= 75; lat += grid.step) {
      const y = lonLatToWorld([0, lat] satisfies LonLat)[1];
      if (y >= bounds.minY && y <= bounds.maxY) {
        ctx.beginPath();
        ctx.moveTo(bounds.minX, y);
        ctx.lineTo(bounds.maxX, y);
        ctx.stroke();
      }
    }
    ctx.restore();
  });
}

function hemisphere(value: number, negative: string, positive: string): string {
  return value < 0 ? negative : value > 0 ? positive : '';
}

function labelStyle(frame: Frame, grid: GraticuleGrid) {
  return {
    fontSize: frame.theme.fontSize.label,
    color: frame.theme.muted,
    alpha: grid.alpha,
  };
}

function drawLonLabels(frame: Frame, grid: GraticuleGrid): void {
  const style = { ...labelStyle(frame, grid), baseline: 'bottom' as const };
  const y = frame.height - frame.safe.bottom - 10;
  const inset = frame.safe.left + 30;
  for (let lon = -180; lon <= 180; lon += grid.step) {
    const [sx] = frame.worldToScreen(lonLatToWorld([lon, 0] as LonLat), grid.camera);
    if (sx > inset && sx < frame.width - frame.safe.right - 30) {
      const suffix = hemisphere(lon, 'W', 'E');
      frame.text(`${Math.abs(lon)}°${suffix}`, sx, y, style);
    }
  }
}

function drawLatLabels(frame: Frame, grid: GraticuleGrid): void {
  const style = { ...labelStyle(frame, grid), align: 'left' as const };
  const x = frame.safe.left + 8;
  const top = frame.safe.top + 20;
  const bottom = frame.height - frame.safe.bottom - 20;
  for (let lat = -75; lat <= 75; lat += grid.step) {
    const [, sy] = frame.worldToScreen(lonLatToWorld([0, lat] as LonLat), grid.camera);
    if (sy > top && sy < bottom) {
      const suffix = hemisphere(lat, 'S', 'N');
      frame.text(`${Math.abs(lat)}°${suffix}`, x, sy, style);
    }
  }
}

function graticuleKey(frame: Frame, grid: GraticuleGrid): string {
  return [
    'graticule',
    grid.step,
    grid.stroke,
    grid.lineWidth,
    grid.alpha,
    grid.labels ? 1 : 0,
    frame.theme.fontSize.label,
    frame.theme.muted,
    frame.theme.fontSans,
    frame.safe.left,
    frame.safe.right,
    frame.safe.top,
    frame.safe.bottom,
  ].join('|');
}

function drawGraticuleDirect(frame: Frame, grid: GraticuleGrid): void {
  const bounds = screenBounds(frame, grid.camera);
  drawGridLines(frame, grid, bounds);
  if (grid.labels) {
    drawLonLabels(frame, grid);
    drawLatLabels(frame, grid);
  }
}

/**
 * Draw a latitude/longitude grid with optional degree labels.
 *
 * When the camera holds still, the grid and labels are cached in an offscreen layer
 * and blitted on later frames; moving cameras draw directly.
 *
 * @param frame Current frame.
 * @param options Step, stroke, label, and camera options.
 */
export function drawGraticule(frame: Frame, options: GraticuleOptions = {}): void {
  const grid = resolveGrid(frame, options);
  const key = graticuleKey(frame, grid);
  const draw = (layer: Frame) => drawGraticuleDirect(layer, grid);
  if (drawCachedLayer(frame, key, { camera: grid.camera }, draw)) {
    return;
  }
  drawGraticuleDirect(frame, grid);
}
