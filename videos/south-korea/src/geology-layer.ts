/** @layout Batched flat geology map layer: cached fills, holes, and target boundary outlines */

import {
  type BBox,
  type Camera3D,
  createOffscreenSurface,
  createPath2D,
  type Draw,
  type Frame,
  type GeoJSON,
  type GeoJSONFeature,
  type GeoJSONGeometry,
  type GeologyCategory,
  type GeologyStory,
  type LonLat,
  lonLatToWorld,
  type OffscreenSurface,
  platformEpoch,
  type ResolvedGeologyTarget,
  type Size,
} from '@video/renderer';

export const GEOLOGY_HIGHLIGHT = { dim: 0.5, stroke: '#ffffff', lineWidth: 4 } as const;

const BASE_CATEGORY = 'alluvium';
const FALLBACK_COLOR = '#c2b8a4';
const BACKGROUND_TOLERANCE = 0.008;
const FOREGROUND_TOLERANCE = 0.0004;
const FOREGROUND = new Set(['granite', 'Jbgr', 'Jsgr', 'Jdgr']);
const EDGE_CELL = 0.001;
const VIEW_MARGIN = 64;
const MAX_PITCH = 89;
const DEG = Math.PI / 180;
const FMT_MAX = 4000;

type Point = [number, number];
type FeatureClassify = (feature: GeoJSONFeature) => string | undefined;
type PathCtor = new (svg?: string) => Path2D;

interface Batch {
  fill: string;
  stroke?: string;
  lineWidth: number;
  polygons: Float64Array[][];
}

interface MatchedSet {
  batches: Batch[];
  boundary: Float64Array;
}

interface GeometryBuilder {
  categories: Record<string, GeologyCategory>;
  classify: FeatureClassify;
  batches: Map<string, Batch>;
}

interface EdgeTable {
  counts: Map<string, number>;
  points: Map<string, number[]>;
}

interface ViewBasis {
  tx: number;
  ty: number;
  fx: number;
  fy: number;
  rx: number;
  ry: number;
  ux: number;
  uy: number;
  distance: number;
  focal: number;
  halfW: number;
  halfH: number;
}

interface Scratch {
  xs: Float64Array;
  ys: Float64Array;
}

interface DrawContext {
  ctx: CanvasRenderingContext2D;
  basis: ViewBasis;
  scratch: Scratch;
  width: number;
  height: number;
}

export interface GeologyView {
  key: string;
  target?: string;
  camera: Camera3D;
}

export interface GeologyBlend {
  view: GeologyView;
  alpha: number;
  labelAlpha: number;
}

export interface GeologyLayerOptions {
  story: GeologyStory;
  data: GeoJSON;
  categories: Record<string, GeologyCategory>;
  classify: FeatureClassify;
  extent: BBox;
  blends: (time: number) => readonly GeologyBlend[];
}

let fmtTable: string[] | undefined;
let cachedCtor: PathCtor | null | undefined;

function buildFmtTable(): string[] {
  const table = new Array<string>(FMT_MAX * 10 + 1);
  for (let i = 0; i <= FMT_MAX * 10; i++) {
    table[i] = i % 10 === 0 ? String(i / 10) : `${(i / 10) | 0}.${i % 10}`;
  }
  return table;
}

function fmt(value: number): string {
  const magnitude = value < 0 ? -value : value;
  if (magnitude < FMT_MAX) {
    let table = fmtTable;
    if (table === undefined) {
      table = buildFmtTable();
      fmtTable = table;
    }
    const entry = table[(magnitude * 10 + 0.5) | 0]!;
    return value < 0 ? `-${entry}` : entry;
  }
  return String(Math.round(value * 10) / 10);
}

function pathCtor(): PathCtor | undefined {
  if (cachedCtor === undefined) {
    const probe = createPath2D();
    let ctor = probe ? (probe.constructor as PathCtor) : null;
    if (ctor) {
      try {
        new ctor('M0 0L1 1');
      } catch {
        ctor = null;
      }
    }
    cachedCtor = ctor;
  }
  return cachedCtor ?? undefined;
}

function signedArea(points: readonly Point[]): number {
  let area = 0;
  const count = points.length;
  for (let i = 0; i < count; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % count]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area;
}

function dpOpen(points: readonly Point[], tol: number): Point[] {
  const count = points.length;
  if (count < 3) {
    return [...points];
  }
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: [number, number][] = [[0, count - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const ax = points[a]![0];
    const ay = points[a]![1];
    const dx = points[b]![0] - ax;
    const dy = points[b]![1] - ay;
    const length = Math.hypot(dx, dy) || 1e-12;
    let index = -1;
    let maxDistance = tol;
    for (let i = a + 1; i < b; i++) {
      const distance = Math.abs((points[i]![0] - ax) * dy - (points[i]![1] - ay) * dx) / length;
      if (distance > maxDistance) {
        maxDistance = distance;
        index = i;
      }
    }
    if (index >= 0) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

function simplifyRing(points: readonly Point[], tol: number): Point[] {
  if (tol <= 0 || points.length < 4) {
    return [...points];
  }
  let far = 0;
  let best = -1;
  for (let i = 1; i < points.length; i++) {
    const distance = Math.hypot(points[i]![0] - points[0]![0], points[i]![1] - points[0]![1]);
    if (distance > best) {
      best = distance;
      far = i;
    }
  }
  const first = dpOpen(points.slice(0, far + 1), tol);
  const second = dpOpen([...points.slice(far), points[0]!], tol);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

function openRing(ring: readonly LonLat[]): readonly LonLat[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (ring.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) {
    return ring.slice(0, -1);
  }
  return ring;
}

function ringToWorld(input: readonly LonLat[], hole: boolean, tol: number): Float64Array {
  const points = openRing(input).map(([lon, lat]): Point => lonLatToWorld([lon, lat]));
  const simplified = simplifyRing(points, tol);
  const reversed = signedArea(simplified) < 0 !== hole;
  const coords = new Float64Array(simplified.length * 2);
  for (let i = 0; i < simplified.length; i++) {
    const point = simplified[reversed ? simplified.length - 1 - i : i]!;
    coords[i * 2] = point[0];
    coords[i * 2 + 1] = point[1];
  }
  return coords;
}

function geometryPolygons(geometry: GeoJSONGeometry | null): LonLat[][][] {
  if (!geometry) {
    return [];
  }
  if (geometry.type === 'Polygon') {
    return [geometry.coordinates as LonLat[][]];
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates as LonLat[][][];
  }
  return [];
}

function batchFor(builder: GeometryBuilder, category: string): Batch {
  const existing = builder.batches.get(category);
  if (existing) {
    return existing;
  }
  const style = builder.categories[category];
  const batch: Batch = {
    fill: style?.color ?? FALLBACK_COLOR,
    lineWidth: 0,
    polygons: [],
  };
  if (FOREGROUND.has(category)) {
    batch.stroke = style?.stroke;
    batch.lineWidth = style?.lineWidth ?? 1;
  }
  builder.batches.set(category, batch);
  return batch;
}

function addEdges(edges: EdgeTable, ring: Float64Array): void {
  const count = ring.length / 2;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const x1 = ring[i * 2]!;
    const y1 = ring[i * 2 + 1]!;
    const x2 = ring[j * 2]!;
    const y2 = ring[j * 2 + 1]!;
    const ka = `${Math.round(x1 / EDGE_CELL)},${Math.round(y1 / EDGE_CELL)}`;
    const kb = `${Math.round(x2 / EDGE_CELL)},${Math.round(y2 / EDGE_CELL)}`;
    const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    edges.counts.set(key, (edges.counts.get(key) ?? 0) + 1);
    if (!edges.points.has(key)) {
      edges.points.set(key, [x1, y1, x2, y2]);
    }
  }
}

function addFeature(builder: GeometryBuilder, feature: GeoJSONFeature, edges?: EdgeTable): void {
  const category = builder.classify(feature) ?? 'other';
  const tol = FOREGROUND.has(category) ? FOREGROUND_TOLERANCE : BACKGROUND_TOLERANCE;
  const batch = batchFor(builder, category);
  for (const polygon of geometryPolygons(feature.geometry)) {
    const rings = polygon.map((ring, index) => ringToWorld(ring, index > 0, tol));
    batch.polygons.push(rings);
    if (edges) {
      for (const ring of rings) {
        addEdges(edges, ring);
      }
    }
  }
}

function boundaryOf(edges: EdgeTable): Float64Array {
  const segments: number[] = [];
  for (const [key, count] of edges.counts) {
    if (count === 1) {
      segments.push(...(edges.points.get(key) ?? []));
    }
  }
  return Float64Array.from(segments);
}

function extentRing(extent: BBox): Float64Array {
  const [west, south, east, north] = extent;
  const corners: LonLat[] = [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
  ];
  const coords = new Float64Array(corners.length * 2);
  corners.forEach((corner, index) => {
    const [x, y] = lonLatToWorld(corner);
    coords[index * 2] = x;
    coords[index * 2 + 1] = y;
  });
  return coords;
}

function buildBatches(
  data: GeoJSON,
  categories: Record<string, GeologyCategory>,
  classify: FeatureClassify,
  extent: BBox,
): Batch[] {
  const builder: GeometryBuilder = { categories, batches: new Map(), classify };
  const base: Batch = {
    fill: categories[BASE_CATEGORY]?.color ?? FALLBACK_COLOR,
    lineWidth: 0,
    polygons: [[extentRing(extent)]],
  };
  for (const feature of data.type === 'FeatureCollection' ? data.features : []) {
    if ((classify(feature) ?? 'other') === BASE_CATEGORY) {
      continue;
    }
    addFeature(builder, feature);
  }
  return [base, ...builder.batches.values()];
}

function buildMatched(
  data: GeoJSON,
  targets: readonly ResolvedGeologyTarget[],
  categories: Record<string, GeologyCategory>,
  classify: FeatureClassify,
): Map<string, MatchedSet> {
  const result = new Map<string, MatchedSet>();
  for (const target of targets) {
    const builder: GeometryBuilder = { categories, batches: new Map(), classify };
    const edges: EdgeTable = { counts: new Map(), points: new Map() };
    for (const feature of data.type === 'FeatureCollection' ? data.features : []) {
      if (target.where(feature)) {
        addFeature(builder, feature, edges);
      }
    }
    result.set(target.key, { batches: [...builder.batches.values()], boundary: boundaryOf(edges) });
  }
  return result;
}

function viewBasis(camera: Camera3D, size: Size): ViewBasis {
  const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
  const heading = camera.heading * DEG;
  const pitch = Math.max(0, Math.min(MAX_PITCH, camera.pitch)) * DEG;
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const fov = Math.max(1, Math.min(170, camera.fov)) * DEG;
  const focal = size.height / 2 / Math.tan(fov / 2);
  return {
    tx,
    ty,
    fx: sinH * sinP,
    fy: -cosH * sinP,
    rx: cosH,
    ry: sinH,
    ux: cosP * sinH,
    uy: -cosP * cosH,
    distance: focal / Math.max(1e-9, camera.zoom),
    focal,
    halfW: size.width / 2,
    halfH: size.height / 2,
  };
}

function projectRing(ring: Float64Array, basis: ViewBasis, scratch: Scratch): number {
  const count = ring.length / 2;
  if (scratch.xs.length < count) {
    scratch.xs = new Float64Array(count);
    scratch.ys = new Float64Array(count);
  }
  for (let i = 0; i < count; i++) {
    const dx = ring[i * 2]! - basis.tx;
    const dy = ring[i * 2 + 1]! - basis.ty;
    const depth = dx * basis.fx + dy * basis.fy + basis.distance;
    if (!(depth > 1e-4)) {
      return 0;
    }
    const scale = basis.focal / depth;
    scratch.xs[i] = basis.halfW + (dx * basis.rx + dy * basis.ry) * scale;
    scratch.ys[i] = basis.halfH - (dx * basis.ux + dy * basis.uy) * scale;
  }
  return count;
}

function polygonVisible(draw: DrawContext, count: number): boolean {
  const { xs, ys } = draw.scratch;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, xs[i]!);
    maxX = Math.max(maxX, xs[i]!);
    minY = Math.min(minY, ys[i]!);
    maxY = Math.max(maxY, ys[i]!);
  }
  return (
    maxX >= -VIEW_MARGIN &&
    minX <= draw.width + VIEW_MARGIN &&
    maxY >= -VIEW_MARGIN &&
    minY <= draw.height + VIEW_MARGIN
  );
}

function ringPath(scratch: Scratch, count: number): string {
  let text = `M${fmt(scratch.xs[0]!)} ${fmt(scratch.ys[0]!)}`;
  for (let i = 1; i < count; i++) {
    text += `L${fmt(scratch.xs[i]!)} ${fmt(scratch.ys[i]!)}`;
  }
  return `${text}Z`;
}

function batchPath(batch: Batch, draw: DrawContext): string | undefined {
  let text = '';
  for (const polygon of batch.polygons) {
    const outer = polygon[0];
    if (!outer) {
      continue;
    }
    const count = projectRing(outer, draw.basis, draw.scratch);
    if (count < 3 || !polygonVisible(draw, count)) {
      continue;
    }
    text += ringPath(draw.scratch, count);
    for (let i = 1; i < polygon.length; i++) {
      const holeCount = projectRing(polygon[i]!, draw.basis, draw.scratch);
      if (holeCount >= 3) {
        text += ringPath(draw.scratch, holeCount);
      }
    }
  }
  return text === '' ? undefined : text;
}

function traceRing(ctx: CanvasRenderingContext2D, scratch: Scratch, count: number): void {
  ctx.moveTo(scratch.xs[0]!, scratch.ys[0]!);
  for (let i = 1; i < count; i++) {
    ctx.lineTo(scratch.xs[i]!, scratch.ys[i]!);
  }
  ctx.closePath();
}

function drawBatchPath(draw: DrawContext, batch: Batch, ctor: PathCtor): void {
  const text = batchPath(batch, draw);
  if (text === undefined) {
    return;
  }
  const path = new ctor(text);
  const { ctx } = draw;
  ctx.fillStyle = batch.fill;
  ctx.fill(path, 'nonzero');
  if (batch.stroke && batch.lineWidth > 0) {
    ctx.strokeStyle = batch.stroke;
    ctx.lineWidth = batch.lineWidth;
    ctx.stroke(path);
  }
}

function tracePolygonDirect(draw: DrawContext, polygon: readonly Float64Array[]): boolean {
  const outer = polygon[0];
  if (!outer) {
    return false;
  }
  const count = projectRing(outer, draw.basis, draw.scratch);
  if (count < 3 || !polygonVisible(draw, count)) {
    return false;
  }
  const { ctx } = draw;
  ctx.beginPath();
  traceRing(ctx, draw.scratch, count);
  for (let i = 1; i < polygon.length; i++) {
    const holeCount = projectRing(polygon[i]!, draw.basis, draw.scratch);
    if (holeCount >= 3) {
      traceRing(ctx, draw.scratch, holeCount);
    }
  }
  return true;
}

function drawBatchDirect(draw: DrawContext, batch: Batch, stroke: boolean): void {
  const { ctx } = draw;
  ctx.fillStyle = batch.fill;
  ctx.strokeStyle = batch.stroke ?? 'transparent';
  ctx.lineWidth = batch.lineWidth;
  for (const polygon of batch.polygons) {
    if (!tracePolygonDirect(draw, polygon)) {
      continue;
    }
    ctx.fill('nonzero');
    if (stroke && batch.stroke && batch.lineWidth > 0) {
      ctx.stroke();
    }
  }
}

function drawBatches(
  draw: DrawContext,
  batches: readonly Batch[],
  ctor: PathCtor | undefined,
): void {
  for (const batch of batches) {
    if (ctor) {
      drawBatchPath(draw, batch, ctor);
    } else {
      drawBatchDirect(draw, batch, true);
    }
  }
}

function fillBatches(
  draw: DrawContext,
  batches: readonly Batch[],
  ctor: PathCtor | undefined,
): void {
  const { ctx } = draw;
  for (const batch of batches) {
    const text = ctor ? batchPath(batch, draw) : undefined;
    if (ctor && text !== undefined) {
      ctx.fillStyle = batch.fill;
      ctx.fill(new ctor(text), 'nonzero');
    } else if (!ctor) {
      drawBatchDirect(draw, batch, false);
    }
  }
}

function boundaryPath(boundary: Float64Array, draw: DrawContext): string | undefined {
  const { basis } = draw;
  let text = '';
  for (let i = 0; i < boundary.length; i += 4) {
    const ax = boundary[i]! - basis.tx;
    const ay = boundary[i + 1]! - basis.ty;
    const bx = boundary[i + 2]! - basis.tx;
    const by = boundary[i + 3]! - basis.ty;
    const da = ax * basis.fx + ay * basis.fy + basis.distance;
    const db = bx * basis.fx + by * basis.fy + basis.distance;
    if (!(da > 1e-4 && db > 1e-4)) {
      continue;
    }
    const sa = basis.focal / da;
    const sb = basis.focal / db;
    const sx = basis.halfW + (ax * basis.rx + ay * basis.ry) * sa;
    const sy = basis.halfH - (ax * basis.ux + ay * basis.uy) * sa;
    const ex = basis.halfW + (bx * basis.rx + by * basis.ry) * sb;
    const ey = basis.halfH - (bx * basis.ux + by * basis.uy) * sb;
    text += `M${fmt(sx)} ${fmt(sy)}L${fmt(ex)} ${fmt(ey)}`;
  }
  return text === '' ? undefined : text;
}

function boundaryDirect(draw: DrawContext, boundary: Float64Array, lineWidth: number): void {
  const { basis, ctx } = draw;
  ctx.beginPath();
  for (let i = 0; i < boundary.length; i += 4) {
    const ax = boundary[i]! - basis.tx;
    const ay = boundary[i + 1]! - basis.ty;
    const bx = boundary[i + 2]! - basis.tx;
    const by = boundary[i + 3]! - basis.ty;
    const da = ax * basis.fx + ay * basis.fy + basis.distance;
    const db = bx * basis.fx + by * basis.fy + basis.distance;
    if (!(da > 1e-4 && db > 1e-4)) {
      continue;
    }
    const sa = basis.focal / da;
    const sb = basis.focal / db;
    ctx.moveTo(
      basis.halfW + (ax * basis.rx + ay * basis.ry) * sa,
      basis.halfH - (ax * basis.ux + ay * basis.uy) * sa,
    );
    ctx.lineTo(
      basis.halfW + (bx * basis.rx + by * basis.ry) * sb,
      basis.halfH - (bx * basis.ux + by * basis.uy) * sb,
    );
  }
  ctx.strokeStyle = GEOLOGY_HIGHLIGHT.stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function strokeBoundary(
  draw: DrawContext,
  boundary: Float64Array,
  lineWidth: number,
  ctor: PathCtor | undefined,
): void {
  if (ctor) {
    const text = boundaryPath(boundary, draw);
    if (text === undefined) {
      return;
    }
    draw.ctx.strokeStyle = GEOLOGY_HIGHLIGHT.stroke;
    draw.ctx.lineWidth = lineWidth;
    draw.ctx.stroke(new ctor(text));
    return;
  }
  boundaryDirect(draw, boundary, lineWidth);
}

function drawMatched(
  draw: DrawContext,
  matched: MatchedSet | undefined,
  weight: number,
  ctor: PathCtor | undefined,
): void {
  if (!matched) {
    return;
  }
  fillBatches(draw, matched.batches, ctor);
  if (weight > 0) {
    strokeBoundary(draw, matched.boundary, GEOLOGY_HIGHLIGHT.lineWidth * weight, ctor);
  }
}

interface PlateBaker {
  size: Size;
  batches: readonly Batch[];
  matched: Map<string, MatchedSet>;
  scratch: Scratch;
  epoch: number;
  plates: Map<string, OffscreenSurface | undefined>;
}

function drawView(
  ctx: CanvasRenderingContext2D,
  view: GeologyView,
  baker: PlateBaker,
  ctor: PathCtor | undefined,
): void {
  const draw: DrawContext = {
    ctx,
    basis: viewBasis(view.camera, baker.size),
    scratch: baker.scratch,
    width: baker.size.width,
    height: baker.size.height,
  };
  const dim = view.target === undefined ? 1 : GEOLOGY_HIGHLIGHT.dim;
  if (dim < 1) {
    ctx.save();
    ctx.globalAlpha *= dim;
    drawBatches(draw, baker.batches, ctor);
    ctx.restore();
  } else {
    drawBatches(draw, baker.batches, ctor);
  }
  const matched = view.target === undefined ? undefined : baker.matched.get(view.target);
  if (matched) {
    drawMatched(draw, matched, 1, ctor);
  }
}

function bakeView(
  view: GeologyView,
  baker: PlateBaker,
  ctor: PathCtor | undefined,
): OffscreenSurface | undefined {
  const surface = createOffscreenSurface(baker.size.width, baker.size.height);
  if (!surface) {
    return undefined;
  }
  drawView(surface.ctx, view, baker, ctor);
  return surface;
}

function plateFor(
  view: GeologyView,
  baker: PlateBaker,
  ctor: PathCtor | undefined,
): OffscreenSurface | undefined {
  if (!baker.plates.has(view.key)) {
    baker.plates.set(view.key, bakeView(view, baker, ctor));
  }
  return baker.plates.get(view.key);
}

export function createGeologyLayer(options: GeologyLayerOptions): Draw {
  const { story, data, categories, classify, extent, blends } = options;
  const baker: PlateBaker = {
    size: story.viewport,
    batches: buildBatches(data, categories, classify, extent),
    matched: buildMatched(data, story.targets, categories, classify),
    scratch: { xs: new Float64Array(256), ys: new Float64Array(256) },
    epoch: platformEpoch(),
    plates: new Map(),
  };
  return (f: Frame): void => {
    const epoch = platformEpoch();
    if (baker.epoch !== epoch) {
      baker.epoch = epoch;
      baker.plates.clear();
    }
    const ctor = pathCtor();
    for (const blend of blends(f.time)) {
      if (blend.alpha <= 0.004) {
        continue;
      }
      const plate = plateFor(blend.view, baker, ctor);
      if (plate) {
        f.withAlpha(blend.alpha, () => f.image(plate.canvas, [0, 0]));
      } else {
        f.withAlpha(blend.alpha, () => drawView(f.ctx, blend.view, baker, ctor));
      }
    }
  };
}
