import { fitBounds, type Bounds, type Vec2 } from '../core/camera.ts';
import type { GeoJSONGeometry } from './geojson.ts';

/** `[longitude, latitude]` in degrees. */
export type LonLat = [number, number];

/** World pixel size of a full Web Mercator map at camera.zoom = 1. */
export const WORLD_SIZE = 4096;

const MAX_LAT = 85.05112878;

/** Convert lon/lat degrees to world pixels (Web Mercator). */
export function lonLatToWorld([lon, lat]: LonLat): Vec2 {
  const clampedLat = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const rad = (clampedLat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * WORLD_SIZE;
  const y =
    (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 *
    WORLD_SIZE;
  return [x, y];
}

/** Convert world pixels back to lon/lat degrees. */
export function worldToLonLat([x, y]: Vec2): LonLat {
  const lon = (x / WORLD_SIZE) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / WORLD_SIZE;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [lon, lat];
}

export interface LonLatBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** World-space bounding box for a geographic bounding box. */
export function lonLatToBounds(bounds: LonLatBounds): Bounds {
  const topLeft = lonLatToWorld([bounds.west, bounds.north]);
  const bottomRight = lonLatToWorld([bounds.east, bounds.south]);
  return {
    minX: topLeft[0],
    minY: topLeft[1],
    maxX: bottomRight[0],
    maxY: bottomRight[1],
  };
}

/** Convenience: camera centered on a lon/lat bounding box. */
export function cameraForBounds(
  bounds: LonLatBounds,
  viewport: { width: number; height: number },
  padding = 0.1,
) {
  return fitBounds(lonLatToBounds(bounds), viewport, padding);
}

function collectCoords(coords: unknown, out: Vec2[]): void {
  if (!Array.isArray(coords)) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    out.push(lonLatToWorld([coords[0] as number, coords[1] as number]));
  } else {
    for (const child of coords) collectCoords(child, out);
  }
}

/** Compute the world-space bounds of any GeoJSON geometry. */
export function geometryBounds(geometry: GeoJSONGeometry): Bounds | null {
  const points: Vec2[] = [];
  if (geometry.type === 'GeometryCollection') {
    for (const child of geometry.geometries) {
      const bounds = geometryBounds(child);
      if (!bounds) continue;
      points.push([bounds.minX, bounds.minY], [bounds.maxX, bounds.maxY]);
    }
  } else {
    collectCoords(geometry.coordinates, points);
  }
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}
