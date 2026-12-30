/** @layout OSM coastline assembly into renderable ocean polygons clipped to a bbox */

import type { GeoBounds, GeoJSONGeometry, LonLat } from '@video/renderer';

import { type BBoxTuple, osmBBox } from '../bounds.ts';

type Ring = LonLat[];

const CLIP_EPS = 1e-9;
const NODE_GRID = 1e7;
const BOUNDARY_EPS = 1e-6;
const MIN_AREA = 1e-12;

interface CoastEdge {
  a: number;
  b: number;
  coast: boolean;
}

interface OceanGraph {
  points: LonLat[];
  nodes: Map<string, number>;
  edges: Map<string, CoastEdge>;
}

interface HalfEdge {
  from: number;
  to: number;
  twin: number;
  angle: number;
  coast: -1 | 0 | 1;
}

interface Face {
  ring: Ring;
  area: number;
  water: number;
  land: number;
}

function samePoint(a: LonLat, b: LonLat): boolean {
  return Math.abs(a[0] - b[0]) <= CLIP_EPS && Math.abs(a[1] - b[1]) <= CLIP_EPS;
}

function cleanWay(way: readonly LonLat[]): LonLat[] {
  const out: LonLat[] = [];
  for (const point of way) {
    const last = out[out.length - 1];
    if (!last || !samePoint(last, point)) {
      out.push([point[0], point[1]]);
    }
  }
  return out;
}

function tightenRange(range: [number, number], p: number, q: number): [number, number] | null {
  if (p === 0) {
    return q < 0 ? null : range;
  }
  const r = q / p;
  if (p < 0) {
    return r > range[1] ? null : [Math.max(range[0], r), range[1]];
  }
  return r < range[0] ? null : [range[0], Math.min(range[1], r)];
}

function clipSegment(a: LonLat, b: LonLat, bbox: BBoxTuple): [LonLat, LonLat] | null {
  const [west, south, east, north] = bbox;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const checks: [number, number][] = [
    [-dx, a[0] - west],
    [dx, east - a[0]],
    [-dy, a[1] - south],
    [dy, north - a[1]],
  ];
  let range: [number, number] = [0, 1];
  for (const [p, q] of checks) {
    const tightened = tightenRange(range, p, q);
    if (!tightened) {
      return null;
    }
    range = tightened;
  }
  const start: LonLat = range[0] === 0 ? a : [a[0] + range[0] * dx, a[1] + range[0] * dy];
  const end: LonLat = range[1] === 1 ? b : [a[0] + range[1] * dx, a[1] + range[1] * dy];
  return samePoint(start, end) ? null : [start, end];
}

function clipPolyline(points: LonLat[], bbox: BBoxTuple): LonLat[][] {
  const parts: LonLat[][] = [];
  let current: LonLat[] = [];
  const flush = (): void => {
    if (current.length >= 2) {
      parts.push(current);
    }
    current = [];
  };
  for (let index = 1; index < points.length; index++) {
    const clipped = clipSegment(points[index - 1]!, points[index]!, bbox);
    if (!clipped) {
      flush();
      continue;
    }
    const last = current[current.length - 1];
    if (last && !samePoint(last, clipped[0])) {
      flush();
    }
    if (current.length === 0) {
      current.push(clipped[0]);
    }
    current.push(clipped[1]);
  }
  flush();
  return parts;
}

function nodeKey(point: LonLat): string {
  return `${Math.round(point[0] * NODE_GRID)},${Math.round(point[1] * NODE_GRID)}`;
}

function nodeId(graph: OceanGraph, point: LonLat): number {
  const key = nodeKey(point);
  const existing = graph.nodes.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const id = graph.points.length;
  graph.points.push([point[0], point[1]]);
  graph.nodes.set(key, id);
  return id;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

function addEdge(graph: OceanGraph, a: number, b: number, coast: boolean): void {
  if (a === b) {
    return;
  }
  const key = edgeKey(a, b);
  const existing = graph.edges.get(key);
  if (existing) {
    existing.coast = existing.coast && coast;
    return;
  }
  graph.edges.set(key, { a, b, coast });
}

function addCoastEdges(graph: OceanGraph, parts: readonly LonLat[][]): void {
  for (const part of parts) {
    const ids = part.map((point) => nodeId(graph, point));
    for (let index = 1; index < ids.length; index++) {
      addEdge(graph, ids[index - 1]!, ids[index]!, true);
    }
  }
}

interface BoundarySide {
  axis: 0 | 1;
  test: (point: LonLat) => boolean;
  cornerA: LonLat;
  cornerB: LonLat;
}

function boundarySideNodes(graph: OceanGraph, side: BoundarySide): number[] {
  const ids = graph.points.map((point, id) => ({ point, id }));
  return ids.filter(({ point }) => side.test(point)).map(({ id }) => id);
}

function chainBoundary(graph: OceanGraph, side: BoundarySide): void {
  const nodes = boundarySideNodes(graph, side);
  const corners = [nodeId(graph, side.cornerA), nodeId(graph, side.cornerB)];
  const unique = [...new Set([...corners, ...nodes])];
  unique.sort((a, b) => graph.points[a]![side.axis] - graph.points[b]![side.axis]);
  for (let index = 1; index < unique.length; index++) {
    addEdge(graph, unique[index - 1]!, unique[index]!, false);
  }
}

function addBoundaryEdges(graph: OceanGraph, bbox: BBoxTuple): void {
  const [west, south, east, north] = bbox;
  const nearX = (value: number) => (point: LonLat) => Math.abs(point[0] - value) <= BOUNDARY_EPS;
  const nearY = (value: number) => (point: LonLat) => Math.abs(point[1] - value) <= BOUNDARY_EPS;
  const sides: BoundarySide[] = [
    { axis: 0, test: nearY(south), cornerA: [west, south], cornerB: [east, south] },
    { axis: 0, test: nearY(north), cornerA: [west, north], cornerB: [east, north] },
    { axis: 1, test: nearX(west), cornerA: [west, south], cornerB: [west, north] },
    { axis: 1, test: nearX(east), cornerA: [east, south], cornerB: [east, north] },
  ];
  for (const side of sides) {
    chainBoundary(graph, side);
  }
}

function makeHalfEdges(graph: OceanGraph): HalfEdge[] {
  const half: HalfEdge[] = [];
  for (const edge of graph.edges.values()) {
    const index = half.length;
    const a = graph.points[edge.a]!;
    const b = graph.points[edge.b]!;
    half.push({
      from: edge.a,
      to: edge.b,
      twin: index + 1,
      angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
      coast: edge.coast ? 1 : 0,
    });
    half.push({
      from: edge.b,
      to: edge.a,
      twin: index,
      angle: Math.atan2(a[1] - b[1], a[0] - b[0]),
      coast: edge.coast ? -1 : 0,
    });
  }
  return half;
}

function faceSuccessors(half: readonly HalfEdge[], nodeCount: number): number[] {
  const outgoing: number[][] = Array.from({ length: nodeCount }, () => []);
  half.forEach((edge, index) => outgoing[edge.from]!.push(index));
  for (const list of outgoing) {
    list.sort((a, b) => half[a]!.angle - half[b]!.angle);
  }
  return half.map((edge) => {
    const list = outgoing[edge.to]!;
    const position = list.indexOf(edge.twin);
    return list[(position - 1 + list.length) % list.length]!;
  });
}

function ringArea(ring: Ring): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index++) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function faceFromWalk(
  ids: readonly number[],
  half: readonly HalfEdge[],
  points: readonly LonLat[],
): Face {
  const ring = ids.map((id) => {
    const point = points[half[id]!.from]!;
    return [point[0], point[1]] as LonLat;
  });
  let water = 0;
  let land = 0;
  for (const id of ids) {
    if (half[id]!.coast < 0) {
      water++;
    } else if (half[id]!.coast > 0) {
      land++;
    }
  }
  return { ring, area: ringArea(ring), water, land };
}

function traceFaces(
  half: readonly HalfEdge[],
  next: readonly number[],
  points: readonly LonLat[],
): Face[] {
  const used = new Array<boolean>(half.length).fill(false);
  const faces: Face[] = [];
  for (let start = 0; start < half.length; start++) {
    if (used[start]) {
      continue;
    }
    const walk: number[] = [];
    let edge = start;
    while (!used[edge]) {
      used[edge] = true;
      walk.push(edge);
      edge = next[edge]!;
    }
    faces.push(faceFromWalk(walk, half, points));
  }
  return faces;
}

function pointInRing(point: LonLat, ring: Ring): boolean {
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

function ringInteriorPoint(ring: Ring): LonLat | null {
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
    const candidate: LonLat = [
      (a[0] + b[0]) / 2 - (dy / length) * scale,
      (a[1] + b[1]) / 2 + (dx / length) * scale,
    ];
    if (pointInRing(candidate, ring)) {
      return candidate;
    }
  }
  return null;
}

function enclosingRingIndex(outerRings: readonly Ring[], hole: Ring): number {
  const point = ringInteriorPoint(hole);
  if (!point) {
    return -1;
  }
  const holeArea = Math.abs(ringArea(hole));
  let target = -1;
  let smallest = Infinity;
  outerRings.forEach((polygon, index) => {
    const area = Math.abs(ringArea(polygon));
    if (area > holeArea && area < smallest && pointInRing(point, polygon)) {
      target = index;
      smallest = area;
    }
  });
  return target;
}

function roundRing(ring: Ring): Ring {
  const rounded = ring.map((point) => {
    const lon = Math.round(point[0] * 1e5) / 1e5;
    const lat = Math.round(point[1] * 1e5) / 1e5;
    return [lon === 0 ? 0 : lon, lat === 0 ? 0 : lat] as LonLat;
  });
  rounded.push([rounded[0]![0], rounded[0]![1]]);
  return rounded;
}

function oceanPolygons(faces: readonly Face[]): Ring[][] {
  const sea = faces.filter((face) => face.water > face.land);
  const outers = sea.filter((face) => face.area > MIN_AREA).map((face) => face.ring);
  const polygons = outers.map((ring) => [ring]);
  for (const hole of sea.filter((face) => face.area < -MIN_AREA)) {
    const index = enclosingRingIndex(outers, hole.ring);
    if (index >= 0) {
      polygons[index]!.push(hole.ring);
    }
  }
  return polygons;
}

function formatGeometry(polygons: Ring[][]): GeoJSONGeometry | null {
  const formatted = polygons
    .map((polygon) => polygon.map(roundRing).filter((ring) => ring.length >= 4))
    .filter((polygon) => polygon.length > 0);
  if (formatted.length === 0) {
    return null;
  }
  if (formatted.length === 1) {
    return { type: 'Polygon', coordinates: formatted[0]! };
  }
  return { type: 'MultiPolygon', coordinates: formatted };
}

/**
 * Assemble `natural=coastline` ways into ocean polygons covering the sea inside a bbox.
 *
 * Coastline ways follow the OSM convention (land on the left, water on the right).
 * Ways are clipped to the bbox, joined with the bbox boundary into a planar graph,
 * and its faces are traced; faces bounded by coastline with water on the left are
 * kept as ocean, with closed coastline rings (islands) becoming holes.
 *
 * @param ways Coastline way geometries as lon/lat point lists.
 * @param bounds Target bounding box `[west, south, east, north]` or bounds object.
 */
export function assembleOceanGeometry(
  ways: readonly (readonly LonLat[])[],
  bounds: GeoBounds,
): GeoJSONGeometry | null {
  const bbox = osmBBox(bounds, 'assembleOceanGeometry()');
  const parts: LonLat[][] = [];
  for (const way of ways) {
    const cleaned = cleanWay(way);
    if (cleaned.length >= 2) {
      parts.push(...clipPolyline(cleaned, bbox));
    }
  }
  const graph: OceanGraph = { points: [], nodes: new Map(), edges: new Map() };
  addCoastEdges(graph, parts);
  addBoundaryEdges(graph, bbox);
  const half = makeHalfEdges(graph);
  const next = faceSuccessors(half, graph.points.length);
  return formatGeometry(oceanPolygons(traceFaces(half, next, graph.points)));
}
