/** @layout GeoJSON basemap simplification (Douglas-Peucker) and building filtering */

import type {
  GeoJSONFeature,
  GeoJSONFeatureCollection,
  GeoJSONGeometry,
  Position,
} from './geojson.ts';

/** Options for `simplifyBasemap()`. */
export interface SimplifyBasemapOptions {
  /** Douglas–Peucker tolerance in degrees (default 0.00005). */
  tolerance?: number;
  /** Drop building polygons whose bounding box is smaller than this in degrees (default 0.0001). */
  minBuildingSize?: number;
}

type Bounds = [west: number, south: number, east: number, north: number];

function extendPoint(bounds: Bounds, point: Position): void {
  const lon = point[0];
  const lat = point[1];
  if (lon < bounds[0]) {
    bounds[0] = lon;
  }
  if (lat < bounds[1]) {
    bounds[1] = lat;
  }
  if (lon > bounds[2]) {
    bounds[2] = lon;
  }
  if (lat > bounds[3]) {
    bounds[3] = lat;
  }
}

function extendRing(bounds: Bounds, ring: Position[]): void {
  for (const point of ring) {
    extendPoint(bounds, point);
  }
}

function geometryBounds(geometry: GeoJSONGeometry): Bounds {
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates) {
      extendRing(bounds, ring);
    }
  } else if (geometry.type === 'MultiPolygon') {
    for (const polygon of geometry.coordinates) {
      for (const ring of polygon) {
        extendRing(bounds, ring);
      }
    }
  } else if ('coordinates' in geometry) {
    extendBounds(bounds, geometry.coordinates);
  }
  return bounds;
}

function extendBounds(bounds: Bounds, coordinates: unknown): void {
  if (!Array.isArray(coordinates)) {
    return;
  }
  if (typeof coordinates[0] === 'number') {
    extendPoint(bounds, coordinates as Position);
    return;
  }
  for (const child of coordinates) {
    extendBounds(bounds, child);
  }
}

function geometrySize(geometry: GeoJSONGeometry): number {
  const bounds = geometryBounds(geometry);
  return Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
}

function squaredDistanceToSegment(point: Position, a: Position, b: Position): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq));
  const x = a[0] + t * dx;
  const y = a[1] + t * dy;
  return (point[0] - x) ** 2 + (point[1] - y) ** 2;
}

function farthestIndex(points: Position[], span: [number, number], toleranceSq: number): number {
  const [start, end] = span;
  let farthest = 0;
  let index = -1;
  for (let i = start + 1; i < end; i++) {
    const distance = squaredDistanceToSegment(points[i]!, points[start]!, points[end]!);
    if (distance > farthest) {
      farthest = distance;
      index = i;
    }
  }
  return index >= 0 && farthest > toleranceSq ? index : -1;
}

function markKept(points: Position[], toleranceSq: number): boolean[] {
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const span = stack.pop()!;
    const index = farthestIndex(points, span, toleranceSq);
    if (index >= 0) {
      keep[index] = true;
      stack.push([span[0], index], [index, span[1]]);
    }
  }
  return keep;
}

function selectKept(points: Position[], keep: boolean[]): Position[] | undefined {
  const kept: Position[] = [];
  let removed = false;
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) {
      kept.push(points[i]!);
    } else {
      removed = true;
    }
  }
  return removed ? kept : undefined;
}

function simplifyLine(points: Position[], toleranceSq: number): Position[] {
  if (points.length <= 2) {
    return points;
  }
  const keep = markKept(points, toleranceSq);
  return selectKept(points, keep) ?? points;
}

function simplifyRing(ring: Position[], toleranceSq: number): Position[] {
  const simplified = simplifyLine(ring, toleranceSq);
  if (simplified.length >= 4) {
    return simplified;
  }
  return ring;
}

function simplifyPointLists(rings: Position[][], toleranceSq: number): Position[][] | undefined {
  let changed = false;
  const out = rings.map((ring) => {
    const simplified = simplifyRing(ring, toleranceSq);
    if (simplified !== ring) {
      changed = true;
    }
    return simplified;
  });
  return changed ? out : undefined;
}

function simplifyMultiPolygon(
  geometry: Extract<GeoJSONGeometry, { type: 'MultiPolygon' }>,
  toleranceSq: number,
): GeoJSONGeometry {
  const polygons: Position[][][] = [];
  let changed = false;
  for (const polygon of geometry.coordinates) {
    const rings = simplifyPointLists(polygon, toleranceSq);
    if (rings) {
      changed = true;
    }
    polygons.push(rings ?? polygon);
  }
  return changed ? { ...geometry, coordinates: polygons } : geometry;
}

function simplifyLineString(
  geometry: Extract<GeoJSONGeometry, { type: 'LineString' }>,
  toleranceSq: number,
): GeoJSONGeometry {
  const coordinates = simplifyLine(geometry.coordinates, toleranceSq);
  return coordinates === geometry.coordinates ? geometry : { ...geometry, coordinates };
}

function simplifyMultiLineString(
  geometry: Extract<GeoJSONGeometry, { type: 'MultiLineString' }>,
  toleranceSq: number,
): GeoJSONGeometry {
  const coordinates = simplifyPointLists(geometry.coordinates, toleranceSq);
  return coordinates ? { ...geometry, coordinates } : geometry;
}

function simplifyPolygon(
  geometry: Extract<GeoJSONGeometry, { type: 'Polygon' }>,
  toleranceSq: number,
): GeoJSONGeometry {
  const coordinates = simplifyPointLists(geometry.coordinates, toleranceSq);
  return coordinates ? { ...geometry, coordinates } : geometry;
}

function simplifyGeometry(
  geometry: GeoJSONGeometry | null,
  toleranceSq: number,
): GeoJSONGeometry | null {
  if (!geometry) {
    return geometry;
  }
  switch (geometry.type) {
    case 'LineString':
      return simplifyLineString(geometry, toleranceSq);
    case 'MultiLineString':
      return simplifyMultiLineString(geometry, toleranceSq);
    case 'Polygon':
      return simplifyPolygon(geometry, toleranceSq);
    case 'MultiPolygon':
      return simplifyMultiPolygon(geometry, toleranceSq);
    default:
      return geometry;
  }
}

function keepFeature(feature: GeoJSONFeature, minBuildingSize: number): boolean {
  if (feature.properties?.layer !== 'building' || !feature.geometry) {
    return true;
  }
  if (feature.geometry.type !== 'Polygon' && feature.geometry.type !== 'MultiPolygon') {
    return true;
  }
  return geometrySize(feature.geometry) >= minBuildingSize;
}

function simplifyFeature(
  feature: GeoJSONFeature,
  toleranceSq: number,
  minBuildingSize: number,
): GeoJSONFeature | undefined {
  if (!keepFeature(feature, minBuildingSize)) {
    return undefined;
  }
  const geometry = simplifyGeometry(feature.geometry, toleranceSq);
  return geometry === feature.geometry ? feature : { ...feature, geometry };
}

/**
 * Reduce OSM basemap geometry for a scene with a bounded closest zoom.
 *
 * Buildings smaller than `minBuildingSize` (sub-pixel at the closest camera) are
 * dropped and rings/lines are simplified with Douglas–Peucker.
 *
 * @param data OSM FeatureCollection from `loadOsmBasemap()`.
 * @param options Simplification tolerance and minimum building footprint size.
 */
export function simplifyBasemap<T extends GeoJSONFeatureCollection>(
  data: T,
  options: SimplifyBasemapOptions = {},
): T {
  const tolerance = options.tolerance ?? 0.00005;
  const minBuildingSize = options.minBuildingSize ?? 0.0001;
  const toleranceSq = tolerance * tolerance;
  const features: GeoJSONFeature[] = [];
  for (const feature of data.features) {
    const simplified = simplifyFeature(feature, toleranceSq, minBuildingSize);
    if (simplified) {
      features.push(simplified);
    }
  }
  return { ...data, features };
}
