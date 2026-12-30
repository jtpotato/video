/** @layout GeoJSON path graph construction and shortest-path solving */

import type { Vec2 } from '../core/camera.ts';
import type { GeoJSON, GeoJSONFeature, GeoJSONGeometry, Position } from './geojson.ts';
import { asGeoJSON } from './osm.ts';
import { type LonLat, lonLatToWorld, worldUnitsPerMetre } from './projection.ts';

/** Options for `buildPathGraph()` and `walkPath()`. */
export interface PathGraphOptions {
  /** Only include features whose `properties.layer` is in this list (default: all line features). */
  layers?: readonly string[];
  /** Vertices within this many metres are merged into one graph node (default 1). */
  tolerance?: number;
}

/** A weighted edge in a `PathGraph`. */
export interface PathEdge {
  /** Destination node index. */
  to: number;
  /** Edge length in ground metres. */
  metres: number;
}

/** Undirected walkable graph built from GeoJSON line features. */
export interface PathGraph {
  /** Graph node locations in lon/lat degrees. */
  nodes: LonLat[];
  /** Adjacency list: `adjacency[i]` lists edges from node `i`. */
  adjacency: PathEdge[][];
}

/** Options for `solvePath()`. */
export interface SolvePathOptions {
  /** Maximum metres from an endpoint to its nearest graph node (default 250). */
  snapDistance?: number;
}

/** Reason a path could not be solved. */
export type PathFailure = 'no-start' | 'no-end' | 'disconnected';

/** Result of `solvePath()` / `walkPath()`. */
export interface PathResult {
  /** Ordered lon/lat route from `from` to `to`; empty when no route was found. */
  points: LonLat[];
  /** Total route length in metres, including the connectors to the snapped nodes. */
  distanceMetres: number;
  /** True when a route was found. */
  connected: boolean;
  /** Metres from `from` to its snapped graph node (Infinity for an empty graph). */
  startSnapMetres: number;
  /** Metres from `to` to its snapped graph node (Infinity for an empty graph). */
  endSnapMetres: number;
  /** Failure reason when `connected` is false. */
  reason?: PathFailure;
}

/** Options for `walkPath()` (graph construction plus endpoint snapping). */
export type WalkPathOptions = PathGraphOptions &
  SolvePathOptions & {
    /**
     * Throw a descriptive error when no route connects (default `true`). Pass `false`
     * to receive `{ connected: false, points: [] }` for intentionally optional routes.
     */
    require?: boolean;
  };

interface GraphBuilder {
  nodes: LonLat[];
  world: Vec2[];
  adjacency: PathEdge[][];
  cells: Map<number, Map<number, number[]>>;
  cellSize: number;
  tolerance: number;
}

interface HeapEntry {
  distance: number;
  node: number;
}

class MinHeap {
  private readonly entries: HeapEntry[] = [];

  get size(): number {
    return this.entries.length;
  }

  push(entry: HeapEntry): void {
    const entries = this.entries;
    entries.push(entry);
    let index = entries.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (entries[parent]!.distance <= entry.distance) {
        break;
      }
      entries[index] = entries[parent]!;
      index = parent;
    }
    entries[index] = entry;
  }

  pop(): HeapEntry | undefined {
    const entries = this.entries;
    const top = entries[0];
    const last = entries.pop();
    if (!top || !last || entries.length === 0) {
      return top;
    }
    let index = 0;
    let child = index * 2 + 1;
    while (child < entries.length) {
      const right = child + 1;
      if (right < entries.length && entries[right]!.distance < entries[child]!.distance) {
        child = right;
      }
      if (entries[child]!.distance >= last.distance) {
        break;
      }
      entries[index] = entries[child]!;
      index = child;
      child = index * 2 + 1;
    }
    entries[index] = last;
    return top;
  }
}

/**
 * Ground distance in metres between two lon/lat points (local equirectangular scale).
 *
 * @param a First location `[lon, lat]` in degrees.
 * @param b Second location `[lon, lat]` in degrees.
 */
export function groundDistanceMetres(a: LonLat, b: LonLat): number {
  const wa = lonLatToWorld(a);
  const wb = lonLatToWorld(b);
  const meanLat = (a[1] + b[1]) / 2;
  return Math.hypot(wb[0] - wa[0], wb[1] - wa[1]) / worldUnitsPerMetre(meanLat);
}

function lineCoordinates(geometry: GeoJSONGeometry | null): Position[][] {
  if (!geometry) {
    return [];
  }
  if (geometry.type === 'LineString') {
    return [geometry.coordinates];
  }
  if (geometry.type === 'MultiLineString') {
    return geometry.coordinates;
  }
  if (geometry.type === 'GeometryCollection') {
    return geometry.geometries.flatMap(lineCoordinates);
  }
  return [];
}

function collectionFeatures(geo: GeoJSON): GeoJSONFeature[] {
  if (geo.type === 'FeatureCollection') {
    return geo.features;
  }
  if (geo.type === 'Feature') {
    return [geo];
  }
  return [{ type: 'Feature', geometry: geo }];
}

function featureIncluded(feature: GeoJSONFeature, layers?: readonly string[]): boolean {
  if (!layers) {
    return true;
  }
  const layer = feature.properties?.layer;
  return typeof layer === 'string' && layers.includes(layer);
}

function createBuilder(tolerance: number): GraphBuilder {
  return {
    nodes: [],
    world: [],
    adjacency: [],
    cells: new Map(),
    cellSize: 0,
    tolerance,
  };
}

function findNearby(
  builder: GraphBuilder,
  world: Vec2,
  cx: number,
  cy: number,
): number | undefined {
  for (let dx = -1; dx <= 1; dx++) {
    const column = builder.cells.get(cx + dx);
    if (!column) {
      continue;
    }
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = column.get(cy + dy);
      if (!bucket) {
        continue;
      }
      for (const index of bucket) {
        const other = builder.world[index]!;
        if (Math.hypot(other[0] - world[0], other[1] - world[1]) <= builder.cellSize) {
          return index;
        }
      }
    }
  }
  return undefined;
}

function insertNode(builder: GraphBuilder, location: LonLat, world: Vec2): number {
  const index = builder.nodes.length;
  builder.nodes.push(location);
  builder.world.push(world);
  builder.adjacency.push([]);
  const cx = Math.floor(world[0] / builder.cellSize);
  const cy = Math.floor(world[1] / builder.cellSize);
  const column = builder.cells.get(cx);
  if (!column) {
    builder.cells.set(cx, new Map([[cy, [index]]]));
  } else {
    const bucket = column.get(cy);
    if (bucket) {
      bucket.push(index);
    } else {
      column.set(cy, [index]);
    }
  }
  return index;
}

function findOrAddNode(builder: GraphBuilder, location: LonLat, world: Vec2): number {
  if (builder.cellSize === 0) {
    builder.cellSize = Math.max(1e-9, builder.tolerance * worldUnitsPerMetre(location[1]));
  }
  const cx = Math.floor(world[0] / builder.cellSize);
  const cy = Math.floor(world[1] / builder.cellSize);
  const existing = findNearby(builder, world, cx, cy);
  if (existing !== undefined) {
    return existing;
  }
  return insertNode(builder, location, world);
}

function addEdge(builder: GraphBuilder, a: number, b: number, metres: number): void {
  if (a === b) {
    return;
  }
  const existing = builder.adjacency[a]!.find((edge) => edge.to === b);
  if (existing) {
    if (metres < existing.metres) {
      existing.metres = metres;
      const reverse = builder.adjacency[b]!.find((edge) => edge.to === a);
      if (reverse) {
        reverse.metres = metres;
      }
    }
    return;
  }
  builder.adjacency[a]!.push({ to: b, metres });
  builder.adjacency[b]!.push({ to: a, metres });
}

function worldDistanceMetres(builder: GraphBuilder, a: number, b: number): number {
  const wa = builder.world[a]!;
  const wb = builder.world[b]!;
  const meanLat = (builder.nodes[a]![1] + builder.nodes[b]![1]) / 2;
  return Math.hypot(wb[0] - wa[0], wb[1] - wa[1]) / worldUnitsPerMetre(meanLat);
}

function addLine(builder: GraphBuilder, line: Position[]): void {
  let previous = -1;
  for (const position of line) {
    const location: LonLat = [position[0], position[1]];
    const node = findOrAddNode(builder, location, lonLatToWorld(location));
    if (previous >= 0 && node !== previous) {
      addEdge(builder, previous, node, worldDistanceMetres(builder, previous, node));
    }
    previous = node;
  }
}

const validatedGeo = new WeakMap<object, GeoJSON>();

function asGeo(data: GeoJSON): GeoJSON {
  if (typeof data === 'object' && data !== null) {
    const cached = validatedGeo.get(data);
    if (cached) {
      return cached;
    }
    const geo = asGeoJSON(data);
    validatedGeo.set(data, geo);
    return geo;
  }
  return asGeoJSON(data);
}

/**
 * Build a walkable graph from GeoJSON line features (LineString / MultiLineString).
 *
 * @param data GeoJSON FeatureCollection, Feature, or geometry.
 * @param options Layer filter and vertex merge tolerance.
 */
export function buildPathGraph(data: GeoJSON, options: PathGraphOptions = {}): PathGraph {
  const geo = asGeo(data);
  const builder = createBuilder(options.tolerance ?? 1);
  for (const feature of collectionFeatures(geo)) {
    if (!featureIncluded(feature, options.layers)) {
      continue;
    }
    for (const line of lineCoordinates(feature.geometry)) {
      addLine(builder, line);
    }
  }
  return { nodes: builder.nodes, adjacency: builder.adjacency };
}

function nearestNode(
  graph: PathGraph,
  location: LonLat,
): { index: number; metres: number } | undefined {
  let bestIndex = -1;
  let bestMetres = Infinity;
  graph.nodes.forEach((node, index) => {
    const metres = groundDistanceMetres(node, location);
    if (metres < bestMetres) {
      bestMetres = metres;
      bestIndex = index;
    }
  });
  return bestIndex >= 0 ? { index: bestIndex, metres: bestMetres } : undefined;
}

function shortestPath(
  graph: PathGraph,
  start: number,
  end: number,
): { nodes: number[]; metres: number } | undefined {
  const count = graph.nodes.length;
  const distances = new Float64Array(count).fill(Infinity);
  const previous = new Int32Array(count).fill(-1);
  const heap = new MinHeap();
  distances[start] = 0;
  heap.push({ distance: 0, node: start });
  while (heap.size > 0) {
    const entry = heap.pop()!;
    if (entry.distance > distances[entry.node]!) {
      continue;
    }
    if (entry.node === end) {
      break;
    }
    for (const edge of graph.adjacency[entry.node]!) {
      const next = entry.distance + edge.metres;
      if (next < distances[edge.to]!) {
        distances[edge.to] = next;
        previous[edge.to] = entry.node;
        heap.push({ distance: next, node: edge.to });
      }
    }
  }
  const total = distances[end]!;
  if (!Number.isFinite(total)) {
    return undefined;
  }
  const nodes: number[] = [];
  for (let node = end; node !== -1; node = previous[node]!) {
    nodes.push(node);
  }
  nodes.reverse();
  return { nodes, metres: total };
}

function failureResult(
  reason: PathFailure,
  startSnapMetres: number,
  endSnapMetres: number,
): PathResult {
  return {
    points: [],
    distanceMetres: 0,
    connected: false,
    startSnapMetres,
    endSnapMetres,
    reason,
  };
}

function samePoint(a: LonLat, b: LonLat): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function routePoints(from: LonLat, nodes: LonLat[], to: LonLat): LonLat[] {
  const points: LonLat[] = [from];
  for (const node of nodes) {
    if (!samePoint(node, points[points.length - 1]!)) {
      points.push(node);
    }
  }
  if (!samePoint(to, points[points.length - 1]!)) {
    points.push(to);
  }
  return points;
}

interface Snap {
  index: number;
  metres: number;
}

function snapEndpoint(
  graph: PathGraph,
  location: LonLat,
  snapDistance: number,
): { snap?: Snap; metres: number } {
  const nearest = nearestNode(graph, location);
  if (!nearest) {
    return { metres: Infinity };
  }
  if (nearest.metres > snapDistance) {
    return { metres: nearest.metres };
  }
  return { snap: nearest, metres: nearest.metres };
}

/**
 * Solve the shortest walking route between two lon/lat points on a `PathGraph`.
 * Endpoints snap to the nearest graph node within `snapDistance`; the returned
 * points include short connectors from the exact endpoints to those nodes.
 *
 * @param graph Walkable graph from `buildPathGraph()`.
 * @param from Start location `[lon, lat]` in degrees.
 * @param to End location `[lon, lat]` in degrees.
 * @param options Endpoint snap distance.
 */
export function solvePath(
  graph: PathGraph,
  from: LonLat,
  to: LonLat,
  options: SolvePathOptions = {},
): PathResult {
  const snapDistance = options.snapDistance ?? 250;
  const start = snapEndpoint(graph, from, snapDistance);
  const end = snapEndpoint(graph, to, snapDistance);
  if (!start.snap) {
    return failureResult('no-start', start.metres, end.metres);
  }
  if (!end.snap) {
    return failureResult('no-end', start.metres, end.metres);
  }
  const route = shortestPath(graph, start.snap.index, end.snap.index);
  if (!route) {
    return failureResult('disconnected', start.metres, end.metres);
  }
  const nodes = route.nodes.map((index) => graph.nodes[index]!);
  return {
    points: routePoints(from, nodes, to),
    distanceMetres: start.metres + route.metres + end.metres,
    connected: true,
    startSnapMetres: start.metres,
    endSnapMetres: end.metres,
  };
}

const graphCache = new WeakMap<object, Map<string, PathGraph>>();

function graphKey(options: PathGraphOptions): string {
  return `${options.layers?.join(',') ?? '*'}|${options.tolerance ?? 1}`;
}

function cachedGraph(data: GeoJSON, options: PathGraphOptions): PathGraph {
  if (typeof data !== 'object' || data === null) {
    return buildPathGraph(data, options);
  }
  let byKey = graphCache.get(data);
  if (!byKey) {
    byKey = new Map();
    graphCache.set(data, byKey);
  }
  const key = graphKey(options);
  const existing = byKey.get(key);
  if (existing) {
    return existing;
  }
  const graph = buildPathGraph(data, options);
  byKey.set(key, graph);
  return graph;
}

/**
 * Build (and cache per GeoJSON object) a path graph, then solve a walking route.
 * Throws a descriptive error when no route connects unless `require: false`.
 *
 * @param data GeoJSON containing line features.
 * @param from Start location `[lon, lat]` in degrees.
 * @param to End location `[lon, lat]` in degrees.
 * @param options Layer filter, merge tolerance, snap distance, and `require` (default true).
 */
export function walkPath(
  data: GeoJSON,
  from: LonLat,
  to: LonLat,
  options: WalkPathOptions = {},
): PathResult {
  const result = solvePath(cachedGraph(data, options), from, to, options);
  if ((options.require ?? true) && !result.connected) {
    throw routeNotFound(options, from, to, result);
  }
  return result;
}

function routeNotFound(
  options: WalkPathOptions,
  from: LonLat,
  to: LonLat,
  result: PathResult,
): Error {
  const layers = options.layers ? ` over layers ${options.layers.join(', ')}` : '';
  const snap = options.snapDistance ?? 250;
  return new Error(
    `No connected route from [${from.join(', ')}] to [${to.join(', ')}]${layers}: ${result.reason ?? 'unknown'}. Check both endpoints are within ${snap} m of the selected line features.`,
  );
}
