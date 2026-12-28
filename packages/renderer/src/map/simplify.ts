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

function extendBounds(bounds: Bounds, coordinates: unknown): void {
  if (!Array.isArray(coordinates)) {
    return;
  }
  if (typeof coordinates[0] === 'number') {
    const lon = coordinates[0] as number;
    const lat = coordinates[1] as number;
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
    return;
  }
  for (const child of coordinates) {
    extendBounds(bounds, child);
  }
}

function geometrySize(geometry: GeoJSONGeometry): number {
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  if ('coordinates' in geometry) {
    extendBounds(bounds, geometry.coordinates);
  }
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

function simplifyLine(points: Position[], toleranceSq: number): Position[] {
  if (points.length <= 2) {
    return points;
  }
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let farthest = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const distance = squaredDistanceToSegment(points[i]!, points[start]!, points[end]!);
      if (distance > farthest) {
        farthest = distance;
        index = i;
      }
    }
    if (index >= 0 && farthest > toleranceSq) {
      keep[index] = true;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

function simplifyRing(ring: Position[], toleranceSq: number): Position[] {
  const simplified = simplifyLine(ring, toleranceSq);
  if (simplified.length >= 4) {
    return simplified;
  }
  return ring;
}

function simplifyGeometry(
  geometry: GeoJSONGeometry | null,
  toleranceSq: number,
): GeoJSONGeometry | null {
  if (!geometry) {
    return geometry;
  }
  if (geometry.type === 'LineString') {
    return { ...geometry, coordinates: simplifyLine(geometry.coordinates, toleranceSq) };
  }
  if (geometry.type === 'MultiLineString') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((line) => simplifyLine(line, toleranceSq)),
    };
  }
  if (geometry.type === 'Polygon') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((ring) => simplifyRing(ring, toleranceSq)),
    };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((polygon) =>
        polygon.map((ring) => simplifyRing(ring, toleranceSq)),
      ),
    };
  }
  return geometry;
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
  return { ...feature, geometry: simplifyGeometry(feature.geometry, toleranceSq) };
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
