/** @layout Batched flat geology map layer: category fills, holes, and target boundary outlines */

import {
  type Camera3D,
  type Draw,
  type Frame,
  type GeoJSON,
  type GeoJSONFeature,
  type GeoJSONGeometry,
  type GeologyCategory,
  type GeologyStory,
  type LonLat,
  lonLatToWorld,
  type ResolvedGeologyTarget,
  type Size,
} from '@video/renderer';

export const GEOLOGY_HIGHLIGHT = { dim: 0.5, stroke: '#ffffff', lineWidth: 4 } as const;
const HIGHLIGHT_STROKE = GEOLOGY_HIGHLIGHT.stroke;
const FALLBACK_COLOR = '#c2b8a4';
const EDGE_CELL = 0.001;
const DEG = Math.PI / 180;
const MAX_PITCH = 89;

interface CategoryBatch {
  fill: string;
  stroke?: string;
  lineWidth: number;
  polygons: Float64Array[][];
}

interface MatchedSet {
  batches: CategoryBatch[];
  boundary: Float64Array;
}

interface BatchBuilder {
  categories: Record<string, GeologyCategory>;
  batches: Map<string, CategoryBatch>;
  classifyFeature: (feature: GeoJSONFeature) => string | undefined;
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
}

export interface GeologyLayerOptions {
  story: GeologyStory;
  data: GeoJSON;
  categories: Record<string, GeologyCategory>;
  classify: (feature: GeoJSONFeature) => string | undefined;
}

function reverseRing(coords: Float64Array): void {
  const count = coords.length / 2;
  for (let i = 0; i < count / 2; i++) {
    const j = count - 1 - i;
    const x = coords[i * 2]!;
    const y = coords[i * 2 + 1]!;
    coords[i * 2] = coords[j * 2]!;
    coords[i * 2 + 1] = coords[j * 2 + 1]!;
    coords[j * 2] = x;
    coords[j * 2 + 1] = y;
  }
}

function openRing(ring: readonly LonLat[]): readonly LonLat[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (ring.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) {
    return ring.slice(0, -1);
  }
  return ring;
}

function ringToWorld(input: readonly LonLat[], hole: boolean): Float64Array {
  const ring = openRing(input);
  const count = ring.length;
  const coords = new Float64Array(count * 2);
  let area = 0;
  for (let i = 0; i < count; i++) {
    const [x, y] = lonLatToWorld(ring[i]!);
    coords[i * 2] = x;
    coords[i * 2 + 1] = y;
    if (i > 0) {
      area += coords[(i - 1) * 2]! * y - x * coords[(i - 1) * 2 + 1]!;
    }
  }
  area += coords[(count - 1) * 2]! * coords[1]! - coords[0]! * coords[(count - 1) * 2 + 1]!;
  if (hole ? area > 0 : area < 0) {
    reverseRing(coords);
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

function batchFor(builder: BatchBuilder, category: string): CategoryBatch {
  const existing = builder.batches.get(category);
  if (existing) {
    return existing;
  }
  const style = builder.categories[category];
  const batch: CategoryBatch = {
    fill: style?.color ?? FALLBACK_COLOR,
    stroke: style?.stroke,
    lineWidth: style?.lineWidth ?? 1,
    polygons: [],
  };
  builder.batches.set(category, batch);
  return batch;
}

function polygonRings(polygon: LonLat[][]): Float64Array[] {
  return polygon.map((ring, index) => ringToWorld(ring, index > 0));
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

function addFeature(builder: BatchBuilder, feature: GeoJSONFeature, edges?: EdgeTable): void {
  const category = builder.classifyFeature(feature) ?? 'other';
  const batch = batchFor(builder, category);
  for (const polygon of geometryPolygons(feature.geometry)) {
    const rings = polygonRings(polygon);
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

function buildBatches(
  data: GeoJSON,
  categories: Record<string, GeologyCategory>,
  classify: GeologyLayerOptions['classify'],
): CategoryBatch[] {
  const builder = {
    categories,
    batches: new Map<string, CategoryBatch>(),
    classifyFeature: classify,
  };
  for (const feature of data.type === 'FeatureCollection' ? data.features : []) {
    addFeature(builder, feature, undefined);
  }
  return [...builder.batches.values()];
}

function buildMatched(
  data: GeoJSON,
  targets: readonly ResolvedGeologyTarget[],
  categories: Record<string, GeologyCategory>,
  classify: GeologyLayerOptions['classify'],
): Map<string, MatchedSet> {
  const result = new Map<string, MatchedSet>();
  for (const target of targets) {
    const builder = {
      categories,
      batches: new Map<string, CategoryBatch>(),
      classifyFeature: classify,
    };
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

function projectRing(ring: Float64Array, basis: ViewBasis, scratch: Scratch): boolean {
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
      return false;
    }
    const scale = basis.focal / depth;
    scratch.xs[i] = basis.halfW + (dx * basis.rx + dy * basis.ry) * scale;
    scratch.ys[i] = basis.halfH - (dx * basis.ux + dy * basis.uy) * scale;
  }
  return true;
}

function traceRing(ctx: CanvasRenderingContext2D, scratch: Scratch, count: number): void {
  ctx.moveTo(scratch.xs[0]!, scratch.ys[0]!);
  for (let i = 1; i < count; i++) {
    ctx.lineTo(scratch.xs[i]!, scratch.ys[i]!);
  }
  ctx.closePath();
}

function tracePolygon(draw: DrawContext, polygon: readonly Float64Array[]): void {
  const { ctx, basis, scratch } = draw;
  const outer = polygon[0];
  if (!outer || !projectRing(outer, basis, scratch)) {
    return;
  }
  traceRing(ctx, scratch, outer.length / 2);
  for (let i = 1; i < polygon.length; i++) {
    const hole = polygon[i]!;
    if (projectRing(hole, basis, scratch)) {
      traceRing(ctx, scratch, hole.length / 2);
    }
  }
}

function traceBatch(draw: DrawContext, batch: CategoryBatch): void {
  draw.ctx.beginPath();
  for (const polygon of batch.polygons) {
    tracePolygon(draw, polygon);
  }
}

function drawBase(draw: DrawContext, batches: readonly CategoryBatch[]): void {
  const { ctx } = draw;
  for (const batch of batches) {
    traceBatch(draw, batch);
    ctx.fillStyle = batch.fill;
    ctx.fill('nonzero');
    if (batch.stroke && batch.lineWidth > 0) {
      ctx.strokeStyle = batch.stroke;
      ctx.lineWidth = batch.lineWidth;
      ctx.stroke();
    }
  }
}

function traceBoundary(draw: DrawContext, boundary: Float64Array, lineWidth: number): void {
  const { ctx, basis } = draw;
  ctx.beginPath();
  for (let i = 0; i < boundary.length; i += 4) {
    const ax = boundary[i]! - basis.tx;
    const ay = boundary[i + 1]! - basis.ty;
    const bx = boundary[i + 2]! - basis.tx;
    const by = boundary[i + 3]! - basis.ty;
    const da = ax * basis.fx + ay * basis.fy + basis.distance;
    const db = bx * basis.fx + by * basis.fy + basis.distance;
    if (da > 1e-4 && db > 1e-4) {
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
  }
  ctx.strokeStyle = HIGHLIGHT_STROKE;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawMatched(draw: DrawContext, matched: MatchedSet | undefined, weight: number): void {
  if (!matched) {
    return;
  }
  for (const batch of matched.batches) {
    traceBatch(draw, batch);
    draw.ctx.fillStyle = batch.fill;
    draw.ctx.fill('nonzero');
  }
  if (weight > 0) {
    traceBoundary(draw, matched.boundary, GEOLOGY_HIGHLIGHT.lineWidth * weight);
  }
}

export function createGeologyLayer(options: GeologyLayerOptions): Draw {
  const { story, data, categories, classify } = options;
  const batches = buildBatches(data, categories, classify);
  const matched = buildMatched(data, story.targets, categories, classify);
  const scratch: Scratch = { xs: new Float64Array(256), ys: new Float64Array(256) };
  return (f: Frame): void => {
    const state = story.activeAt(f.time);
    const dim = state ? 1 - (1 - GEOLOGY_HIGHLIGHT.dim) * state.weight : 1;
    const draw: DrawContext = { ctx: f.ctx, basis: viewBasis(f.camera3d, f.size), scratch };
    f.withAlpha(dim, () => drawBase(draw, batches));
    if (state) {
      drawMatched(draw, matched.get(state.target.key), state.weight);
    }
  };
}
