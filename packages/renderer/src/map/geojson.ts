/** @layout GeoJSON and graticule rendering in world coordinates */

import type { Bounds, Camera, Vec2 } from '../core/camera.ts';
import {
  applyCameraOrigin,
  cameraNeedsPrecision,
  cameraOrigin,
  screenToWorld,
} from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createPath2D } from '../core/platform.ts';
import { isAttributed } from '../draw/attribution.ts';
import { drawCachedLayer } from '../draw/layer-cache.ts';
import { type Paint, resolvePaint } from '../draw/paint.ts';
import { applyShapeStyle, type ShapeStyle, toShapeStyle } from '../draw/shapes.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';
import {
  buildSpatialIndex,
  querySpatialIndex,
  snapSpatialBounds,
  type SpatialIndex,
} from './spatial-index.ts';

export type Position = [number, number] | [number, number, number];
export type GeoJSONGeometry =
  | { type: 'Point'; coordinates: Position }
  | { type: 'MultiPoint'; coordinates: Position[] }
  | { type: 'LineString'; coordinates: Position[] }
  | { type: 'MultiLineString'; coordinates: Position[][] }
  | { type: 'Polygon'; coordinates: Position[][] }
  | { type: 'MultiPolygon'; coordinates: Position[][][] }
  | { type: 'GeometryCollection'; geometries: GeoJSONGeometry[] };

export interface GeoJSONFeature {
  type: 'Feature';
  id?: string | number;
  properties?: Record<string, unknown>;
  geometry: GeoJSONGeometry | null;
}

export interface GeoJSONFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONFeature[];
}

export type GeoJSON = GeoJSONFeatureCollection | GeoJSONFeature | GeoJSONGeometry;

export interface GeoJSONLod {
  minFeatureSize?: number;
  layerMinSize?: Record<string, number>;
  layerZooms?: Record<string, { minZoom?: number; maxZoom?: number }>;
}

export interface GeoJSONStyle extends ShapeStyle {
  camera?: Camera;
  featureStyle?: (feature: GeoJSONFeature, index: number) => ShapeStyle | undefined;
  cacheKey?: string | number;
  radius?: number;
  cull?: boolean;
  cullMargin?: number;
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
  signature: string;
  fillPath?: Path2D;
  strokePath?: Path2D;
  pathsBuilt?: boolean;
  unitPaths?: UnitPaths[];
}

interface GeometryItem {
  units: DrawUnit[];
  bounds: Bounds | null;
  vertices: number;
  pointOnly: boolean;
  simplified?: Map<number, DrawUnit[]>;
}

interface PlannedItem extends GeometryItem {
  feature: number;
  source: GeometryItem;
}

interface GeometryPlan {
  items: GeometryItem[];
  bounds: Bounds | null;
  vertices: number;
  pointOnly: boolean;
}

interface PlannedFeature {
  style: ShapeStyle;
  key: string;
  layer: string | undefined;
  geometry: GeometryPlan;
}

interface VisiblePlan {
  groups: StyleGroup[];
}

interface BatchedPaths {
  fill?: Path2D;
  stroke?: Path2D;
  ok: boolean;
}

interface CompiledPlan {
  baseKey: string;
  featureStyle?: FeatureStyle;
  features: PlannedFeature[];
  items: PlannedItem[];
  bounds: Bounds | null;
  vertices: number;
  index: SpatialIndex;
  marginPx: number;
  hasPoints: boolean;
  styleSignature: string;
  visible: Map<string, VisiblePlan>;
  paths: Map<string, BatchedPaths>;
  lastBounds?: Bounds;
  lastIndices?: number[];
}

interface GroupDraw {
  ctx: CanvasRenderingContext2D;
  radius: number | undefined;
  zoom: number;
  hasFill: boolean;
  hasStroke: boolean;
  origin: Vec2;
}

interface StyleState {
  ctx: CanvasRenderingContext2D;
  baseAlpha: number;
  fill?: Paint;
  stroke?: Paint;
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

interface FeatureEntry {
  geometry: GeoJSONGeometry | null;
  style: ShapeStyle;
  key: string;
  layer: string | undefined;
}

interface DataPlans {
  plain?: CompiledPlan;
  styled: WeakMap<object, CompiledPlan>;
}

const planCache = new WeakMap<object, DataPlans>();

function project(position: Position): Vec2 {
  return lonLatToWorld([position[0] as number, position[1] as number]);
}

function projectRing(ring: Position[]): Vec2[] {
  return ring.map(project);
}

function crossesSeam(ring: Position[]): boolean {
  for (let i = 1; i < ring.length; i++) {
    if (Math.abs((ring[i]![0] as number) - (ring[i - 1]![0] as number)) > 180) {
      return true;
    }
  }
  return false;
}

function unwrapLon(ring: Position[]): [number, number][] {
  const out: [number, number][] = [];
  let prev = 0;
  ring.forEach((point, index) => {
    const lon = point[0] as number;
    const unwrapped = index === 0 ? lon : lon + 360 * Math.round((prev - lon) / 360);
    out.push([unwrapped, point[1] as number]);
    prev = unwrapped;
  });
  return out;
}

function stripClosing(points: [number, number][]): [number, number][] {
  const last = points[points.length - 1];
  const first = points[0];
  if (points.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) {
    return points.slice(0, -1);
  }
  return points;
}

function clipHalfPlane(
  points: [number, number][],
  axis: 0 | 1,
  bound: number,
  keepGreater: boolean,
): [number, number][] {
  const out: [number, number][] = [];
  const inside = (point: [number, number]): boolean =>
    keepGreater ? point[axis] >= bound : point[axis] <= bound;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const aIn = inside(a);
    const bIn = inside(b);
    if (aIn) {
      out.push(a);
    }
    if (aIn !== bIn) {
      const t = (bound - a[axis]) / (b[axis] - a[axis]);
      out.push(axis === 0 ? [bound, a[1] + (b[1] - a[1]) * t] : [a[0] + (b[0] - a[0]) * t, bound]);
    }
  }
  return out;
}

function clipToWorldRect(points: [number, number][]): [number, number][] {
  const clipped = clipHalfPlane(
    clipHalfPlane(clipHalfPlane(clipHalfPlane(points, 0, -180, true), 0, 180, false), 1, -90, true),
    1,
    90,
    false,
  );
  return clipped;
}

function ringArea2d(points: [number, number][]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area;
}

function splitRingPieces(ring: Position[]): Position[][] {
  if (!crossesSeam(ring)) {
    return [ring];
  }
  const unwrapped = unwrapLon(ring);
  const lons = unwrapped.map((point) => point[0]);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const kMin = Math.ceil((-180 - maxLon) / 360);
  const kMax = Math.floor((180 - minLon) / 360);
  const pieces: Position[][] = [];
  for (let k = kMin; k <= kMax; k++) {
    const shifted = unwrapped.map(([lon, lat]) => [lon + k * 360, lat] as [number, number]);
    const clipped = clipToWorldRect(stripClosing(shifted));
    if (clipped.length >= 3 && Math.abs(ringArea2d(clipped)) > 1e-9) {
      pieces.push(clipped);
    }
  }
  return pieces;
}

function seamLayer(lon: number): number {
  if (lon > 180) {
    return Math.ceil((lon - 180) / 360);
  }
  if (lon < -180) {
    return Math.floor((lon + 180) / 360);
  }
  return 0;
}

function seamCrossing(prev: [number, number], next: [number, number]): [number, number] | null {
  const layerPrev = seamLayer(prev[0]);
  const layerNext = seamLayer(next[0]);
  if (layerPrev === layerNext) {
    return null;
  }
  const goingUp = next[0] > prev[0];
  const boundary = goingUp ? (layerPrev + 1) * 360 - 180 : layerPrev * 360 - 180;
  const t = (boundary - prev[0]) / (next[0] - prev[0]);
  return [boundary, prev[1] + (next[1] - prev[1]) * t];
}

function splitLine(line: Position[]): Position[][] {
  if (!crossesSeam(line)) {
    return [line];
  }
  const points = unwrapLon(line);
  const pieces: Position[][] = [];
  let offset = 0;
  let current: [number, number][] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const next = points[i]!;
    let candidate: [number, number] = [next[0] + offset, next[1]];
    let crossing = seamCrossing(current[current.length - 1]!, candidate);
    while (crossing) {
      current.push(crossing);
      pieces.push(current);
      offset += crossing[0] > 0 ? -360 : 360;
      const seam = crossing[0] > 0 ? -180 : 180;
      current = [[seam, crossing[1]]];
      candidate = [next[0] + offset, next[1]];
      crossing = seamCrossing(current[current.length - 1]!, candidate);
    }
    current.push(candidate);
  }
  if (current.length >= 2) {
    pieces.push(current);
  }
  return pieces;
}

function projectLines(lines: Position[][]): Vec2[][] {
  return lines.flatMap(splitLine).map(projectRing);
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

function projectPolygonPieces(rings: Position[][]): Vec2[][][] {
  if (!rings.some(crossesSeam)) {
    return [projectPolygon(rings)];
  }
  const outerPieces = splitRingPieces(rings[0] ?? []).map(projectRing);
  if (outerPieces.length === 0) {
    return [];
  }
  const holes: Vec2[][][] = outerPieces.map(() => []);
  for (const hole of rings.slice(1)) {
    for (const piece of splitRingPieces(hole)) {
      const projected = projectRing(piece);
      const owner = outerPieces.findIndex((outer) => holeInsideOuter(outer, projected));
      if (owner >= 0) {
        holes[owner]!.push(projected);
      }
    }
  }
  return outerPieces.map((outer, index) => [outer, ...holes[index]!]);
}

function projectPolygons(polygons: Position[][][]): Vec2[][][] {
  return polygons.flatMap(projectPolygonPieces);
}

function pathItem(unit: PathUnit): GeometryItem | null {
  const measured = boundsOfUnits([unit]);
  if (!measured) {
    return null;
  }
  return { units: [unit], bounds: measured.bounds, vertices: measured.vertices, pointOnly: false };
}

function lineItems(lines: Vec2[][]): GeometryItem[] {
  const items: GeometryItem[] = [];
  for (const line of lines) {
    for (const chunk of chunkLine(line)) {
      const item = pathItem({ kind: 'path', lines: [chunk], polygons: [] });
      if (item) {
        items.push(item);
      }
    }
  }
  return items;
}

function polygonItems(polygons: Vec2[][][]): GeometryItem[] {
  const items: GeometryItem[] = [];
  for (const polygon of polygons) {
    const item = pathItem({ kind: 'path', lines: [], polygons: [polygon] });
    if (item) {
      items.push(item);
    }
  }
  return items;
}

function collectShapeItems(geometry: GeoJSONGeometry, items: GeometryItem[]): void {
  if (geometry.type === 'LineString') {
    items.push(...lineItems([projectRing(geometry.coordinates)]));
    return;
  }
  if (geometry.type === 'MultiLineString') {
    items.push(...lineItems(projectLines(geometry.coordinates)));
    return;
  }
  if (geometry.type === 'Polygon') {
    items.push(...polygonItems(projectPolygonPieces(geometry.coordinates)));
    return;
  }
  if (geometry.type === 'MultiPolygon') {
    items.push(...polygonItems(projectPolygons(geometry.coordinates)));
  }
}

function pointItems(points: Vec2[]): GeometryItem[] {
  if (points.length === 0) {
    return [];
  }
  const units: DrawUnit[] = points.map((at) => ({ kind: 'point', at }));
  const measured = boundsOfUnits(units);
  if (!measured) {
    return [];
  }
  return [{ units, bounds: measured.bounds, vertices: 0, pointOnly: true }];
}

function collectItems(geometry: GeoJSONGeometry, items: GeometryItem[]): void {
  if (geometry.type === 'Point') {
    items.push(...pointItems([project(geometry.coordinates)]));
    return;
  }
  if (geometry.type === 'MultiPoint') {
    items.push(...pointItems(geometry.coordinates.map(project)));
    return;
  }
  if (geometry.type === 'GeometryCollection') {
    for (const child of geometry.geometries) {
      collectItems(child, items);
    }
    return;
  }
  collectShapeItems(geometry, items);
}

function or<T>(value: T | undefined, fallback: T): T {
  return value ?? fallback;
}

function paintColor(value: Paint | undefined): Paint | null {
  return value && value !== 'transparent' ? value : null;
}

function paintDash(value: number[] | undefined): number[] | null {
  return value && value.length > 0 ? value : null;
}

const paintKeys = new WeakMap<object, string>();

function paintKey(value: Paint | string | undefined): string {
  if (!value || value === 'transparent') {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  const cached = paintKeys.get(value);
  if (cached !== undefined) {
    return cached;
  }
  const key = JSON.stringify(value);
  paintKeys.set(value, key);
  return key;
}

function styleWidth(style: ShapeStyle): number {
  return style.lineWidth ?? style.width ?? 1;
}

function styleDash(style: ShapeStyle): string {
  const dash = style.lineDash;
  return dash && dash.length > 0 ? dash.join(',') : '';
}

function styleShadowKey(style: ShapeStyle): string {
  return [
    paintKey(style.shadowColor),
    style.shadowBlur ?? 0,
    style.shadowOffsetX ?? 0,
    style.shadowOffsetY ?? 0,
  ].join('\u0002');
}

function styleKey(style: ShapeStyle): string {
  return [
    paintKey(style.fill),
    paintKey(style.stroke),
    styleWidth(style),
    style.alpha ?? 1,
    styleDash(style),
    style.lineCap ?? 'round',
    style.lineJoin ?? 'round',
    styleShadowKey(style),
  ].join('\u0001');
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

function entryPainted(style: ShapeStyle): boolean {
  return paintColor(style.fill) !== null || paintColor(style.stroke) !== null;
}

function resolveEntries(
  data: GeoJSON,
  baseStyle: ShapeStyle,
  featureStyle?: FeatureStyle,
): FeatureEntry[] {
  if (data.type === 'FeatureCollection') {
    const entries: FeatureEntry[] = [];
    data.features.forEach((feature, index) => {
      const style = mergeStyle(baseStyle, featureStyle?.(feature, index));
      if (!entryPainted(style)) {
        return;
      }
      entries.push({
        geometry: feature.geometry,
        style,
        key: styleKey(style),
        layer: featureLayer(feature),
      });
    });
    return entries;
  }
  if (data.type === 'Feature') {
    const style = mergeStyle(baseStyle, featureStyle?.(data, 0));
    return entryPainted(style)
      ? [{ geometry: data.geometry, style, key: styleKey(style), layer: featureLayer(data) }]
      : [];
  }
  const style = mergeStyle(baseStyle, undefined);
  return entryPainted(style)
    ? [{ geometry: data, style, key: styleKey(style), layer: undefined }]
    : [];
}

function canBatch(style: ShapeStyle): boolean {
  const s = toShapeStyle(style);
  if (or(s.shadowBlur, 0) > 0) {
    return false;
  }
  return paintDash(s.lineDash) === null;
}

function createGroup(feature: PlannedFeature, signature: string): StyleGroup {
  return {
    key: feature.key,
    style: feature.style,
    batched: canBatch(feature.style),
    hasFill: paintColor(feature.style.fill) !== null,
    hasStroke: paintColor(feature.style.stroke) !== null,
    units: [],
    signature,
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

const EMPTY_GEOMETRY: GeometryPlan = { items: [], bounds: null, vertices: 0, pointOnly: false };
const geometryCache = new WeakMap<object, GeometryPlan>();

function mergeBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) {
    return b;
  }
  if (!b) {
    return a;
  }
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function planGeometry(geometry: GeoJSONGeometry | null): GeometryPlan {
  if (!geometry) {
    return EMPTY_GEOMETRY;
  }
  const cached = geometryCache.get(geometry);
  if (cached) {
    return cached;
  }
  const items: GeometryItem[] = [];
  collectItems(geometry, items);
  let bounds: Bounds | null = null;
  let vertices = 0;
  for (const item of items) {
    bounds = mergeBounds(bounds, item.bounds);
    vertices += item.vertices;
  }
  const plan: GeometryPlan = {
    items,
    bounds,
    vertices,
    pointOnly: items.length > 0 && items.every((item) => item.pointOnly),
  };
  geometryCache.set(geometry, plan);
  return plan;
}

function styleMarginPx(style: ShapeStyle): number {
  const stroke = style.lineWidth ?? style.width ?? 1;
  const shadow = (style.shadowBlur ?? 0) * 2;
  const offset = Math.max(Math.abs(style.shadowOffsetX ?? 0), Math.abs(style.shadowOffsetY ?? 0));
  return stroke + shadow + offset;
}

function styleSignature(features: PlannedFeature[]): string {
  return features.map((feature) => feature.key).join('\u0001');
}

function buildItems(features: PlannedFeature[]): PlannedItem[] {
  const items: PlannedItem[] = [];
  features.forEach((feature, index) => {
    for (const source of feature.geometry.items) {
      items.push({
        feature: index,
        source,
        units: source.units,
        bounds: source.bounds,
        vertices: source.vertices,
        pointOnly: source.pointOnly,
      });
    }
  });
  return items;
}

function spatialIndexFor(items: PlannedItem[]): SpatialIndex {
  return buildSpatialIndex(items.map((item) => item.bounds));
}

function compilePlan(
  data: GeoJSON,
  baseKey: string,
  entries: FeatureEntry[],
  featureStyle?: FeatureStyle,
): CompiledPlan {
  const features = entries.map((entry) => ({
    style: entry.style,
    key: entry.key,
    layer: entry.layer,
    geometry: planGeometry(entry.geometry),
  }));
  const items = buildItems(features);
  let marginPx = 0;
  let vertices = 0;
  let bounds: Bounds | null = null;
  for (const feature of features) {
    marginPx = Math.max(marginPx, styleMarginPx(feature.style));
    vertices += feature.geometry.vertices;
    bounds = mergeBounds(bounds, feature.geometry.bounds);
  }
  return {
    baseKey,
    featureStyle,
    features,
    items,
    bounds,
    vertices,
    index: spatialIndexFor(items),
    marginPx,
    hasPoints: features.some((feature) => feature.geometry.pointOnly),
    styleSignature: styleSignature(features),
    visible: new Map(),
    paths: new Map(),
  };
}

function keysMatch(plan: CompiledPlan, entries: FeatureEntry[]): boolean {
  return plan.features.every((feature, index) => feature.key === entries[index]!.key);
}

function updatePlan(
  plan: CompiledPlan,
  baseKey: string,
  entries: FeatureEntry[],
  featureStyle?: FeatureStyle,
): void {
  entries.forEach((entry, index) => {
    const feature = plan.features[index]!;
    feature.style = entry.style;
    feature.key = entry.key;
    feature.layer = entry.layer;
  });
  plan.baseKey = baseKey;
  plan.featureStyle = featureStyle;
  let marginPx = 0;
  for (const feature of plan.features) {
    marginPx = Math.max(marginPx, styleMarginPx(feature.style));
  }
  plan.marginPx = marginPx;
  plan.styleSignature = styleSignature(plan.features);
}

function plansFor(data: GeoJSON): DataPlans {
  let plans = planCache.get(data);
  if (!plans) {
    plans = { styled: new WeakMap() };
    planCache.set(data, plans);
  }
  return plans;
}

function storePlan(
  plans: DataPlans,
  featureStyle: FeatureStyle | undefined,
  plan: CompiledPlan,
): void {
  if (featureStyle) {
    plans.styled.set(featureStyle, plan);
  } else {
    plans.plain = plan;
  }
}

function getPlan(
  data: GeoJSON,
  baseStyle: ShapeStyle,
  featureStyle?: FeatureStyle,
  cacheKey?: string | number,
): CompiledPlan {
  const baseKey =
    cacheKey === undefined
      ? styleKey(baseStyle)
      : `${styleKey(baseStyle)}\u0003${String(cacheKey)}`;
  const plans = plansFor(data);
  const existing = featureStyle ? plans.styled.get(featureStyle) : plans.plain;
  if (existing && existing.baseKey === baseKey) {
    return existing;
  }
  const entries = resolveEntries(data, baseStyle, featureStyle);
  if (existing && existing.features.length === entries.length) {
    if (!keysMatch(existing, entries)) {
      updatePlan(existing, baseKey, entries, featureStyle);
    }
    return existing;
  }
  const plan = compilePlan(data, baseKey, entries, featureStyle);
  storePlan(plans, featureStyle, plan);
  return plan;
}

const WORLD_ORIGIN: Vec2 = [0, 0];
const VISIBLE_PLAN_LIMIT = 8;
const PATH_CACHE_LIMIT = 24;
const SNAP_MIN_VERTICES = 1024;
const LINE_CHUNK = 256;
const SIMPLIFY_MIN_VERTICES = 16;
const SIMPLIFY_MIN_BUCKET = -4;
const SIMPLIFY_MAX_BUCKET = 4;
const SIMPLIFY_PX = 0.75;
const lodKeyCache = new WeakMap<object, string>();

function chunkLine(line: Vec2[]): Vec2[][] {
  if (line.length <= LINE_CHUNK) {
    return [line];
  }
  const chunks: Vec2[][] = [];
  for (let i = 0; i < line.length - 1; i += LINE_CHUNK - 1) {
    chunks.push(line.slice(i, Math.min(line.length, i + LINE_CHUNK)));
  }
  return chunks;
}

function sqSegDist(p: Vec2, a: Vec2, b: Vec2): number {
  let x = a[0];
  let y = a[1];
  const dx = b[0] - x;
  const dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  const px = p[0] - x;
  const py = p[1] - y;
  return px * px + py * py;
}

function simplifyLine(line: Vec2[], tolSq: number): Vec2[] {
  if (line.length <= 2) {
    return line;
  }
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: number[] = [0, line.length - 1];
  while (stack.length > 0) {
    const last = stack.pop()!;
    const first = stack.pop()!;
    const a = line[first]!;
    const b = line[last]!;
    let max = tolSq;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const distance = sqSegDist(line[i]!, a, b);
      if (distance > max) {
        max = distance;
        index = i;
      }
    }
    if (index !== -1) {
      keep[index] = 1;
      stack.push(first, index, index, last);
    }
  }
  const out: Vec2[] = [];
  for (let i = 0; i < line.length; i++) {
    if (keep[i]) {
      out.push(line[i]!);
    }
  }
  return out;
}

function simplifyRing(ring: Vec2[], tolSq: number): Vec2[] {
  if (ring.length <= 4) {
    return ring;
  }
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  const closed = first[0] === last[0] && first[1] === last[1];
  const simplified = simplifyLine(closed ? ring : [...ring, first], tolSq);
  if (simplified.length < 4) {
    return ring;
  }
  if (!closed) {
    simplified.pop();
  }
  return simplified.length >= 3 ? simplified : ring;
}

function simplifyUnit(unit: PathUnit, tolSq: number): PathUnit {
  return {
    kind: 'path',
    lines: unit.lines.map((line) => simplifyLine(line, tolSq)),
    polygons: unit.polygons.map((polygon) => polygon.map((ring) => simplifyRing(ring, tolSq))),
  };
}

function simplifyItem(item: PlannedItem): Map<number, DrawUnit[]> {
  const map = new Map<number, DrawUnit[]>();
  for (let bucket = SIMPLIFY_MIN_BUCKET; bucket <= SIMPLIFY_MAX_BUCKET; bucket++) {
    const tolSq = (SIMPLIFY_PX / 2 ** (bucket / 2)) ** 2;
    map.set(
      bucket,
      item.units.map((unit) => (unit.kind === 'path' ? simplifyUnit(unit, tolSq) : unit)),
    );
  }
  return map;
}

function itemUnits(item: PlannedItem, bucket: number): DrawUnit[] {
  if (
    item.vertices < SIMPLIFY_MIN_VERTICES ||
    bucket < SIMPLIFY_MIN_BUCKET ||
    bucket > SIMPLIFY_MAX_BUCKET
  ) {
    return item.units;
  }
  if (!item.source.simplified) {
    item.source.simplified = simplifyItem(item);
  }
  return item.source.simplified.get(bucket) ?? item.units;
}

function zoomBucket(zoom: number): number {
  const bucket = Math.floor(Math.log2(Math.max(zoom, 1e-6)) * 2);
  if (!Number.isFinite(bucket)) {
    return bucket;
  }
  if (bucket > SIMPLIFY_MAX_BUCKET) {
    return SIMPLIFY_MAX_BUCKET + 1;
  }
  if (bucket < SIMPLIFY_MIN_BUCKET) {
    return SIMPLIFY_MIN_BUCKET - 1;
  }
  return bucket;
}

interface SelectionOptions {
  camera: Camera;
  margin: number;
  cull: boolean | undefined;
}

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
  const left = -marginPx;
  const top = -marginPx;
  const right = frame.width + marginPx;
  const bottom = frame.height + marginPx;
  const halfWidth = frame.width / 2;
  const halfHeight = frame.height / 2;
  const cos = Math.cos(-camera.rotation);
  const sin = Math.sin(-camera.rotation);
  const invZoom = 1 / camera.zoom;
  const px0 = (left - halfWidth) * invZoom;
  const px1 = (right - halfWidth) * invZoom;
  const py0 = (top - halfHeight) * invZoom;
  const py1 = (bottom - halfHeight) * invZoom;
  const x0 = camera.x + px0 * cos - py0 * sin;
  const y0 = camera.y + px0 * sin + py0 * cos;
  const x1 = camera.x + px1 * cos - py0 * sin;
  const y1 = camera.y + px1 * sin + py0 * cos;
  const x2 = camera.x + px1 * cos - py1 * sin;
  const y2 = camera.y + px1 * sin + py1 * cos;
  const x3 = camera.x + px0 * cos - py1 * sin;
  const y3 = camera.y + px0 * sin + py1 * cos;
  return {
    minX: Math.min(x0, x1, x2, x3),
    maxX: Math.max(x0, x1, x2, x3),
    minY: Math.min(y0, y1, y2, y3),
    maxY: Math.max(y0, y1, y2, y3),
  };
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
  if (feature.geometry.pointOnly) {
    return true;
  }
  const layerMin = feature.layer !== undefined ? lod.layerMinSize?.[feature.layer] : undefined;
  const minSize = layerMin ?? lod.minFeatureSize ?? 0;
  if (minSize <= 0) {
    return true;
  }
  const box = feature.geometry.bounds;
  if (!box) {
    return false;
  }
  return Math.max(box.maxX - box.minX, box.maxY - box.minY) * zoom >= minSize;
}

function passesLod(
  plan: CompiledPlan,
  item: PlannedItem,
  zoom: number,
  lod: GeoJSONLod | undefined,
): boolean {
  if (!lod) {
    return true;
  }
  const feature = plan.features[item.feature]!;
  return zoomVisible(feature, lod, zoom) && sizeVisible(feature, lod, zoom);
}

function sameBounds(a: Bounds, b: Bounds): boolean {
  return a.minX === b.minX && a.minY === b.minY && a.maxX === b.maxX && a.maxY === b.maxY;
}

function cachedSelection(plan: CompiledPlan, bounds: Bounds | undefined): number[] | undefined {
  if (!bounds || !plan.lastBounds || !plan.lastIndices) {
    return undefined;
  }
  return sameBounds(plan.lastBounds, bounds) ? plan.lastIndices : undefined;
}

function selectItems(
  plan: CompiledPlan,
  bounds: Bounds | undefined,
  zoom: number,
  lod: GeoJSONLod | undefined,
): number[] {
  if (!lod) {
    const cached = cachedSelection(plan, bounds);
    if (cached) {
      return cached;
    }
  }
  const candidates = bounds
    ? querySpatialIndex(plan.index, bounds)
    : plan.items.map((_, index) => index);
  if (!lod) {
    if (bounds) {
      plan.lastBounds = bounds;
      plan.lastIndices = candidates;
    }
    return candidates;
  }
  return candidates.filter((index) => passesLod(plan, plan.items[index]!, zoom, lod));
}

function buildVisiblePlan(
  plan: CompiledPlan,
  indices: number[],
  bucket: number,
  originKey: string,
): VisiblePlan {
  const groups: StyleGroup[] = [];
  let current: StyleGroup | undefined;
  let currentKey: string | undefined;
  let sig: string[] = [];
  const suffix = originKey === '' ? `|${bucket}` : `|${bucket}|${originKey}`;
  for (const index of indices) {
    const item = plan.items[index]!;
    const feature = plan.features[item.feature]!;
    if (!current || currentKey !== feature.key) {
      if (current) {
        current.signature = `${sig.join(',')}${suffix}`;
      }
      current = createGroup(feature, '');
      currentKey = feature.key;
      sig = [];
      groups.push(current);
    }
    sig.push(String(index));
    for (const unit of itemUnits(item, bucket)) {
      current.units.push(unit);
    }
  }
  if (current) {
    current.signature = `${sig.join(',')}${suffix}`;
  }
  return finalizeGroups(groups);
}

function finalizeGroups(groups: StyleGroup[]): VisiblePlan {
  for (const group of groups) {
    if (group.batched && group.units.some((unit) => unit.kind === 'point')) {
      group.batched = false;
    }
  }
  return { groups };
}

function indicesHash(indices: number[]): number {
  let hash = 2166136261;
  for (let i = 0; i < indices.length; i++) {
    hash ^= indices[i]!;
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

interface VisibleSelection {
  zoom: number;
  lod: GeoJSONLod | undefined;
  originKey: string;
}

function resolveVisiblePlan(
  plan: CompiledPlan,
  indices: number[],
  selection: VisibleSelection,
): VisiblePlan {
  const { zoom, lod, originKey } = selection;
  const bucket = zoomBucket(zoom);
  const key = `${plan.styleSignature}|${bucket}|${lod ? zoom : ''}|${lodKey(lod)}|${indices.length}:${indicesHash(indices)}|${originKey}`;
  const hit = plan.visible.get(key);
  if (hit) {
    plan.visible.delete(key);
    plan.visible.set(key, hit);
    return hit;
  }
  const visible = buildVisiblePlan(plan, indices, bucket, originKey);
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

function offsetSink(sink: PathSink, origin: Vec2): PathSink {
  if (origin[0] === 0 && origin[1] === 0) {
    return sink;
  }
  const [ox, oy] = origin;
  return {
    moveTo(x, y) {
      sink.moveTo(x - ox, y - oy);
    },
    lineTo(x, y) {
      sink.lineTo(x - ox, y - oy);
    },
    closePath() {
      sink.closePath();
    },
  };
}

function traceGroupPath(group: StyleGroup, fill: boolean, origin: Vec2): Path2D | undefined {
  const path = createPath2D();
  if (!path) {
    return undefined;
  }
  const sink = offsetSink(path, origin);
  for (const unit of group.units) {
    if (unit.kind !== 'path') {
      continue;
    }
    if (fill) {
      tracePolygons(sink, unit.polygons, true);
    } else {
      traceUnit(sink, unit, false);
    }
  }
  return path;
}

function trimPathCache(paths: Map<string, BatchedPaths>): void {
  if (paths.size <= PATH_CACHE_LIMIT) {
    return;
  }
  const oldest = paths.keys().next().value;
  if (oldest !== undefined) {
    paths.delete(oldest);
  }
}

function cachedBatchedPaths(plan: CompiledPlan, group: StyleGroup, origin: Vec2): BatchedPaths {
  const hit = plan.paths.get(group.signature);
  if (hit) {
    plan.paths.delete(group.signature);
    plan.paths.set(group.signature, hit);
    return hit;
  }
  const fill = group.hasFill ? traceGroupPath(group, true, origin) : undefined;
  const stroke = group.hasStroke ? traceGroupPath(group, false, origin) : undefined;
  const ok = (!group.hasFill || Boolean(fill)) && (!group.hasStroke || Boolean(stroke));
  const built: BatchedPaths = { fill, stroke, ok };
  plan.paths.set(group.signature, built);
  trimPathCache(plan.paths);
  return built;
}

function traceUnitPath(unit: PathUnit, fill: boolean, origin: Vec2): Path2D | undefined {
  const path = createPath2D();
  if (!path) {
    return undefined;
  }
  const sink = offsetSink(path, origin);
  if (fill) {
    tracePolygons(sink, unit.polygons, false);
  } else {
    traceUnit(sink, unit, false);
  }
  return path;
}

function buildUnitPath(unit: PathUnit, group: StyleGroup, origin: Vec2): UnitPaths {
  const paths: UnitPaths = {};
  if (group.hasFill && unit.polygons.length > 0) {
    paths.fill = traceUnitPath(unit, true, origin);
  }
  if (!group.hasStroke || (unit.lines.length === 0 && unit.polygons.length === 0)) {
    return paths;
  }
  if (unit.lines.length === 0 && paths.fill) {
    paths.stroke = paths.fill;
    return paths;
  }
  paths.stroke = traceUnitPath(unit, false, origin);
  return paths;
}

function buildUnitPaths(group: StyleGroup, origin: Vec2): UnitPaths[] | undefined {
  if (!createPath2D()) {
    return undefined;
  }
  return group.units.map((unit) =>
    unit.kind === 'path' ? buildUnitPath(unit, group, origin) : {},
  );
}

function ensurePaths(plan: CompiledPlan, group: StyleGroup, origin: Vec2): boolean {
  if (group.batched) {
    if (!group.pathsBuilt) {
      const paths = cachedBatchedPaths(plan, group, origin);
      group.fillPath = paths.fill;
      group.strokePath = paths.stroke;
      group.pathsBuilt = paths.ok;
    }
    return group.pathsBuilt;
  }
  if (!group.unitPaths) {
    group.unitPaths = buildUnitPaths(group, origin);
  }
  return group.unitPaths !== undefined;
}

function drawPoint(state: GroupDraw, at: Vec2): void {
  state.ctx.beginPath();
  state.ctx.arc(
    at[0] - state.origin[0],
    at[1] - state.origin[1],
    (state.radius ?? 6) / state.zoom,
    0,
    Math.PI * 2,
  );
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
  const sink = offsetSink(state.ctx, state.origin);
  for (const unit of group.units) {
    if (unit.kind !== 'path') {
      continue;
    }
    if (fill) {
      tracePolygons(sink, unit.polygons, true);
    } else {
      traceUnit(sink, unit, false);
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

function drawBatchedGroup(plan: CompiledPlan, state: GroupDraw, group: StyleGroup): void {
  if (!state.hasFill && !state.hasStroke) {
    return;
  }
  if (ensurePaths(plan, group, state.origin)) {
    drawBatchedPaths(state, group);
    return;
  }
  drawBatchedFallback(state, group);
}

function drawUnitFallback(state: GroupDraw, unit: PathUnit): void {
  const hasPolygons = unit.polygons.length > 0;
  const hasLines = unit.lines.length > 0;
  const sink = offsetSink(state.ctx, state.origin);
  if (state.hasFill && hasPolygons) {
    state.ctx.beginPath();
    tracePolygons(sink, unit.polygons, false);
    state.ctx.fill('evenodd');
  }
  if (state.hasStroke && (hasLines || hasPolygons)) {
    state.ctx.beginPath();
    traceUnit(sink, unit, false);
    state.ctx.stroke();
  }
}

function drawUnits(plan: CompiledPlan, state: GroupDraw, group: StyleGroup): void {
  const paths = ensurePaths(plan, group, state.origin) ? group.unitPaths : undefined;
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
  state.ctx.fillStyle = resolvePaint(state.ctx, fill);
  state.fill = fill;
}

function applyStrokeStyle(state: StyleState, style: ShapeStyle, zoom: number): void {
  const stroke = style.stroke ?? 'transparent';
  if (state.stroke !== stroke) {
    state.ctx.strokeStyle = resolvePaint(state.ctx, stroke);
    state.stroke = stroke;
  }
  const deviceWidth = style.lineWidth ?? style.width ?? 1;
  const lineWidth = (deviceWidth === 1 ? 0.999 : deviceWidth) / zoom;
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

function drawGroup(plan: CompiledPlan, state: GroupDraw, group: StyleGroup): void {
  state.hasFill = group.hasFill;
  state.hasStroke = group.hasStroke;
  if (group.batched) {
    drawBatchedGroup(plan, state, group);
  } else {
    drawUnits(plan, state, group);
  }
}

interface CameraRebase {
  origin: Vec2;
  originKey: string;
}

function rebaseFor(camera: Camera, bounds: Bounds | null): CameraRebase | undefined {
  if (!cameraNeedsPrecision(camera, bounds)) {
    return undefined;
  }
  const origin = cameraOrigin(camera);
  return { origin, originKey: `${origin[0]},${origin[1]}` };
}

function selectedBounds(plan: CompiledPlan, indices: number[]): Bounds | null {
  let bounds: Bounds | null = null;
  for (const index of indices) {
    bounds = mergeBounds(bounds, plan.items[index]!.bounds);
  }
  return bounds;
}

function geoRebase(
  camera: Camera,
  plan: CompiledPlan,
  indices: number[],
): CameraRebase | undefined {
  if (!cameraNeedsPrecision(camera, plan.bounds)) {
    return undefined;
  }
  return rebaseFor(camera, selectedBounds(plan, indices));
}

function drawWithCamera(
  frame: Frame,
  camera: Camera,
  rebase: CameraRebase | undefined,
  draw: () => void,
): void {
  if (!rebase) {
    frame.withCamera(camera, draw);
    return;
  }
  const previous = frame.camera;
  const { ctx } = frame;
  ctx.save();
  frame.camera = camera;
  try {
    applyCameraOrigin(ctx, camera, frame.size, rebase.origin);
    draw();
  } finally {
    frame.camera = previous;
    ctx.restore();
  }
}

interface GeoDrawContext {
  plan: CompiledPlan;
  radius: number | undefined;
  lod: GeoJSONLod | undefined;
  zoom: number;
  indices: number[];
  rebase: CameraRebase | undefined;
}

function drawGeoPlan(frame: Frame, context: GeoDrawContext): void {
  const { plan, radius, lod, zoom, indices, rebase } = context;
  const origin = rebase === undefined ? WORLD_ORIGIN : rebase.origin;
  const originKey = rebase === undefined ? '' : rebase.originKey;
  const visible = resolveVisiblePlan(plan, indices, { zoom, lod, originKey });
  const styleState = createStyleState(frame.ctx);
  const drawState: GroupDraw = {
    ctx: frame.ctx,
    radius,
    zoom,
    hasFill: false,
    hasStroke: false,
    origin,
  };
  for (const group of visible.groups) {
    applyGroupStyle(styleState, group, zoom);
    drawGroup(plan, drawState, group);
  }
}

export function drawGeoJSON(frame: Frame, data: GeoJSON, style: GeoJSONStyle = {}): void {
  if (isAttributed(data)) {
    frame.credit(data);
  }
  const {
    camera: styleCamera,
    featureStyle,
    cacheKey,
    radius,
    cull,
    cullMargin,
    lod,
    ...rest
  } = style;
  const camera = styleCamera ?? frame.camera;
  const plan = getPlan(data, toShapeStyle(rest), featureStyle, cacheKey);
  const zoom = camera.zoom;
  const pointMargin = plan.hasPoints ? (radius ?? 6) : 0;
  const margin = (cullMargin ?? 2) + plan.marginPx + pointMargin;
  const bounds = visibleBounds(plan, frame, { camera, margin, cull });
  const indices = selectItems(plan, bounds, zoom, lod);
  const rebase = geoRebase(camera, plan, indices);
  const context: GeoDrawContext = { plan, radius, lod, zoom, indices, rebase };
  const draw = () => drawGeoPlan(frame, context);
  drawWithCamera(frame, camera, rebase, draw);
}

export interface GraticuleOptions {
  camera?: Camera;
  step?: number;
  stroke?: string;
  lineWidth?: number;
  width?: number;
  alpha?: number;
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

function gridLineStyle(grid: GraticuleGrid): ShapeStyle {
  return {
    stroke: grid.stroke,
    lineWidth: grid.lineWidth / grid.camera.zoom,
    alpha: grid.alpha,
  };
}

function drawGraticuleVertical(
  ctx: CanvasRenderingContext2D,
  grid: GraticuleGrid,
  bounds: Bounds,
  origin: Vec2,
): void {
  const y0 = bounds.minY - origin[1];
  const y1 = bounds.maxY - origin[1];
  for (let lon = -180; lon <= 180; lon += grid.step) {
    const x = lonLatToWorld([lon, 0] satisfies LonLat)[0];
    if (x >= bounds.minX && x <= bounds.maxX) {
      ctx.beginPath();
      ctx.moveTo(x - origin[0], y0);
      ctx.lineTo(x - origin[0], y1);
      ctx.stroke();
    }
  }
}

function drawGraticuleHorizontal(
  ctx: CanvasRenderingContext2D,
  grid: GraticuleGrid,
  bounds: Bounds,
  origin: Vec2,
): void {
  const x0 = bounds.minX - origin[0];
  const x1 = bounds.maxX - origin[0];
  for (let lat = -75; lat <= 75; lat += grid.step) {
    const y = lonLatToWorld([0, lat] satisfies LonLat)[1];
    if (y >= bounds.minY && y <= bounds.maxY) {
      ctx.beginPath();
      ctx.moveTo(x0, y - origin[1]);
      ctx.lineTo(x1, y - origin[1]);
      ctx.stroke();
    }
  }
}

function drawGridPath(frame: Frame, grid: GraticuleGrid, bounds: Bounds, origin: Vec2): void {
  const { ctx } = frame;
  ctx.save();
  applyShapeStyle(ctx, gridLineStyle(grid));
  drawGraticuleVertical(ctx, grid, bounds, origin);
  drawGraticuleHorizontal(ctx, grid, bounds, origin);
  ctx.restore();
}

function drawGridLines(frame: Frame, grid: GraticuleGrid, bounds: Bounds): void {
  const rebase = rebaseFor(grid.camera, bounds);
  const origin = rebase === undefined ? WORLD_ORIGIN : rebase.origin;
  drawWithCamera(frame, grid.camera, rebase, () => drawGridPath(frame, grid, bounds, origin));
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

export function drawGraticule(frame: Frame, options: GraticuleOptions = {}): void {
  const grid = resolveGrid(frame, options);
  const key = graticuleKey(frame, grid);
  const draw = (layer: Frame) => drawGraticuleDirect(layer, grid);
  if (drawCachedLayer(frame, key, { camera: grid.camera }, draw)) {
    return;
  }
  drawGraticuleDirect(frame, grid);
}
