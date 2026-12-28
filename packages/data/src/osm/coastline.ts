/** @layout OSM coastline assembly into renderable ocean polygons clipped to a bbox */

import type { GeoJSONGeometry, LonLat } from '@video/renderer';

import type { OsmBBox } from './fetch.ts';

const EPS = 1e-7;

type Ring = LonLat[];

function samePoint(a: LonLat, b: LonLat): boolean {
  return Math.abs(a[0] - b[0]) <= EPS && Math.abs(a[1] - b[1]) <= EPS;
}

function isClosedRing(points: LonLat[]): boolean {
  return points.length >= 4 && samePoint(points[0]!, points[points.length - 1]!);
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

function appendAtEnd(chain: LonLat[], remaining: LonLat[][]): boolean {
  const end = chain[chain.length - 1]!;
  const index = remaining.findIndex((way) => samePoint(way[0]!, end));
  if (index < 0) {
    return false;
  }
  const [way] = remaining.splice(index, 1);
  chain.push(...way!.slice(1));
  return true;
}

function prependAtStart(chain: LonLat[], remaining: LonLat[][]): boolean {
  const start = chain[0]!;
  const index = remaining.findIndex((way) => samePoint(way[way.length - 1]!, start));
  if (index < 0) {
    return false;
  }
  const [way] = remaining.splice(index, 1);
  chain.unshift(...way!.slice(0, -1));
  return true;
}

function stitchChains(ways: LonLat[][]): LonLat[][] {
  const remaining = ways.map(cleanWay).filter((way) => way.length >= 2 && !isClosedRing(way));
  const chains: LonLat[][] = [];
  while (remaining.length > 0) {
    const chain = remaining.pop()!;
    let extended = true;
    while (extended) {
      extended = appendAtEnd(chain, remaining) || prependAtStart(chain, remaining);
    }
    chains.push(chain);
  }
  return chains;
}

function clipSegment(a: LonLat, b: LonLat, bbox: OsmBBox): [LonLat, LonLat] | null {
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
  const [t0, t1] = range;
  const start: LonLat = t0 === 0 ? a : [a[0] + t0 * dx, a[1] + t0 * dy];
  const end: LonLat = t1 === 1 ? b : [a[0] + t1 * dx, a[1] + t1 * dy];
  return samePoint(start, end) ? null : [start, end];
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

function appendPoint(points: LonLat[], point: LonLat): void {
  const last = points[points.length - 1];
  if (!last || !samePoint(last, point)) {
    points.push(point);
  }
}

function clipPolyline(points: LonLat[], bbox: OsmBBox): LonLat[][] {
  const parts: LonLat[][] = [];
  let current: LonLat[] = [];
  for (let index = 1; index < points.length; index++) {
    const clipped = clipSegment(points[index - 1]!, points[index]!, bbox);
    if (!clipped) {
      if (current.length >= 2) {
        parts.push(current);
      }
      current = [];
      continue;
    }
    appendPoint(current, clipped[0]);
    appendPoint(current, clipped[1]);
  }
  if (current.length >= 2) {
    parts.push(current);
  }
  return parts;
}

function onBoundary(point: LonLat, bbox: OsmBBox): boolean {
  const [west, south, east, north] = bbox;
  return (
    Math.abs(point[0] - west) <= EPS ||
    Math.abs(point[0] - east) <= EPS ||
    Math.abs(point[1] - south) <= EPS ||
    Math.abs(point[1] - north) <= EPS
  );
}

function clampPoint(point: LonLat, bbox: OsmBBox): LonLat {
  const [west, south, east, north] = bbox;
  return [Math.max(west, Math.min(east, point[0])), Math.max(south, Math.min(north, point[1]))];
}

function nearestBoundaryPoint(point: LonLat, bbox: OsmBBox): LonLat {
  const [west, south, east, north] = bbox;
  const options: LonLat[] = [
    [west, point[1]],
    [east, point[1]],
    [point[0], south],
    [point[0], north],
  ];
  let best = options[0]!;
  for (const option of options) {
    if (
      Math.hypot(option[0] - point[0], option[1] - point[1]) <
      Math.hypot(best[0] - point[0], best[1] - point[1])
    ) {
      best = option;
    }
  }
  return best;
}

function rayToBoundary(point: LonLat, direction: LonLat, bbox: OsmBBox): LonLat {
  if (onBoundary(point, bbox)) {
    return point;
  }
  const [west, south, east, north] = bbox;
  const hits: number[] = [];
  const addHit = (t: number): void => {
    if (t > 0 && Number.isFinite(t)) {
      hits.push(t);
    }
  };
  if (direction[0] > 1e-12) {
    addHit((east - point[0]) / direction[0]);
  } else if (direction[0] < -1e-12) {
    addHit((west - point[0]) / direction[0]);
  }
  if (direction[1] > 1e-12) {
    addHit((north - point[1]) / direction[1]);
  } else if (direction[1] < -1e-12) {
    addHit((south - point[1]) / direction[1]);
  }
  if (hits.length === 0) {
    return nearestBoundaryPoint(point, bbox);
  }
  const t = Math.min(...hits);
  return clampPoint([point[0] + t * direction[0], point[1] + t * direction[1]], bbox);
}

function extendToBoundary(chain: LonLat[], bbox: OsmBBox): LonLat[] {
  const first = chain[0]!;
  const second = chain[1]!;
  const last = chain[chain.length - 1]!;
  const previous = chain[chain.length - 2]!;
  const start = rayToBoundary(first, [first[0] - second[0], first[1] - second[1]], bbox);
  const end = rayToBoundary(last, [last[0] - previous[0], last[1] - previous[1]], bbox);
  return [start, ...chain.slice(1, -1), end];
}

function perimeterLength(bbox: OsmBBox): number {
  return 2 * (bbox[2] - bbox[0] + (bbox[3] - bbox[1]));
}

function perimeterParam(point: LonLat, bbox: OsmBBox): number {
  const [west, south, east, north] = bbox;
  const dx = east - west;
  const dy = north - south;
  const tol = EPS;
  if (Math.abs(point[1] - south) <= tol) {
    return clampRange(point[0] - west, dx);
  }
  if (Math.abs(point[0] - east) <= tol) {
    return dx + clampRange(point[1] - south, dy);
  }
  if (Math.abs(point[1] - north) <= tol) {
    return dx + dy + clampRange(east - point[0], dx);
  }
  return 2 * dx + dy + clampRange(north - point[1], dy);
}

function clampRange(value: number, max: number): number {
  return Math.max(0, Math.min(max, value));
}

function mod(value: number, mask: number): number {
  return ((value % mask) + mask) % mask;
}

interface PerimeterCorner {
  t: number;
  point: LonLat;
}

function perimeterCorners(bbox: OsmBBox): PerimeterCorner[] {
  const [west, south, east, north] = bbox;
  const dx = east - west;
  const dy = north - south;
  return [
    { t: dx, point: [east, south] },
    { t: dx + dy, point: [east, north] },
    { t: 2 * dx + dy, point: [west, north] },
    { t: 2 * dx + 2 * dy, point: [west, south] },
  ];
}

function boundaryArc(from: LonLat, to: LonLat, forward: boolean, bbox: OsmBBox): LonLat[] {
  const total = perimeterLength(bbox);
  const start = perimeterParam(from, bbox);
  const end = perimeterParam(to, bbox);
  let span = forward ? end - start : start - end;
  if (span <= 1e-12) {
    span += total;
  }
  const hits = perimeterCorners(bbox)
    .map((corner) => ({
      point: corner.point,
      delta: mod(forward ? corner.t - start : start - corner.t, total),
    }))
    .filter((corner) => corner.delta > 1e-12 && corner.delta < span - 1e-12)
    .sort((a, b) => a.delta - b.delta)
    .map((corner) => corner.point);
  return [from, ...hits, to];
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

function closeAlongBoundary(chain: LonLat[], bbox: OsmBBox): Ring {
  const extended = extendToBoundary(chain, bbox);
  const start = extended[0]!;
  const end = extended[extended.length - 1]!;
  const forward = boundaryArc(end, start, true, bbox);
  const backward = boundaryArc(end, start, false, bbox);
  const forwardRing = [...extended, ...forward.slice(1)];
  const backwardRing = [...extended, ...backward.slice(1)];
  return ringArea(forwardRing) < 0 ? forwardRing : backwardRing;
}

function pointInRing(point: LonLat, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    const crosses = yi > point[1] !== yj > point[1];
    if (crosses && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

type Axis = 0 | 1;

function lerpAt(a: LonLat, b: LonLat, axis: Axis, value: number): LonLat {
  const delta = b[axis] - a[axis];
  const t = delta === 0 ? 0 : Math.max(0, Math.min(1, (value - a[axis]) / delta));
  return axis === 0 ? [value, a[1] + (b[1] - a[1]) * t] : [a[0] + (b[0] - a[0]) * t, value];
}

interface ClipEdge {
  inside: (point: LonLat) => boolean;
  intersect: (a: LonLat, b: LonLat) => LonLat;
}

function bboxEdges(bbox: OsmBBox): ClipEdge[] {
  const [west, south, east, north] = bbox;
  return [
    { inside: (p) => p[0] >= west - EPS, intersect: (a, b) => lerpAt(a, b, 0, west) },
    { inside: (p) => p[0] <= east + EPS, intersect: (a, b) => lerpAt(a, b, 0, east) },
    { inside: (p) => p[1] >= south - EPS, intersect: (a, b) => lerpAt(a, b, 1, south) },
    { inside: (p) => p[1] <= north + EPS, intersect: (a, b) => lerpAt(a, b, 1, north) },
  ];
}

function clipHalfPlane(points: LonLat[], edge: ClipEdge): LonLat[] {
  const out: LonLat[] = [];
  for (let index = 0; index < points.length; index++) {
    const current = points[index]!;
    const previous = points[(index + points.length - 1) % points.length]!;
    const currentIn = edge.inside(current);
    if (currentIn) {
      if (!edge.inside(previous)) {
        out.push(edge.intersect(previous, current));
      }
      out.push(current);
    } else if (edge.inside(previous)) {
      out.push(edge.intersect(previous, current));
    }
  }
  return out;
}

function clipRing(ring: Ring, bbox: OsmBBox): Ring | undefined {
  let points = ring.slice(0, -1);
  for (const edge of bboxEdges(bbox)) {
    points = clipHalfPlane(points, edge);
  }
  if (points.length < 3) {
    return undefined;
  }
  return [...points, points[0]!];
}

function roundCoord(value: number): number {
  const rounded = Math.round(value * 1e5) / 1e5;
  return rounded === 0 ? 0 : rounded;
}

function roundRing(ring: Ring): Ring {
  const rounded = ring.map((point) => [roundCoord(point[0]), roundCoord(point[1])] as LonLat);
  return rounded;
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

function assignHoles(polygons: Ring[][], islands: Ring[], bbox: OsmBBox): void {
  for (const island of islands) {
    const hole = clipRing(island, bbox);
    if (!hole) {
      continue;
    }
    const anchor = hole[0]!;
    const target = polygons.find((polygon) => pointInRing(anchor, polygon[0]!));
    if (target) {
      target.push(hole);
    }
  }
}

/**
 * Assemble `natural=coastline` ways into ocean polygons covering the sea inside a bbox.
 *
 * Coastline ways follow the OSM convention (land on the left, water on the right).
 * Open chains are clipped to the bbox and closed along the bbox boundary on the sea
 * side; closed coastline rings (islands) become holes in the enclosing ocean polygon.
 *
 * @param ways Coastline way geometries as lon/lat point lists.
 * @param bbox Target bounding box `[west, south, east, north]`.
 */
export function assembleOceanGeometry(
  ways: readonly (readonly LonLat[])[],
  bbox: OsmBBox,
): GeoJSONGeometry | null {
  const cleaned = ways.map(cleanWay).filter((way) => way.length >= 2);
  const islands = cleaned.filter(isClosedRing);
  const polygons: Ring[][] = [];
  for (const chain of stitchChains(cleaned)) {
    for (const part of clipPolyline(chain, bbox)) {
      const ring = closeAlongBoundary(part, bbox);
      if (ring.length >= 4 && Math.abs(ringArea(ring)) > 1e-12) {
        polygons.push([ring]);
      }
    }
  }
  assignHoles(polygons, islands, bbox);
  return formatGeometry(polygons);
}
