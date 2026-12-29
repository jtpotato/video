/** @layout Web Mercator projection, bounds, and camera fitting */

import { type Bounds, type Camera, fitBounds, type Vec2 } from '../core/camera.ts';
import type { GeoJSONGeometry } from './geojson.ts';

/** `[longitude, latitude]` in degrees. */
export type LonLat = [number, number];

/** World pixel size of a full Web Mercator map at camera.zoom = 1. */
export const WORLD_SIZE = 4096;

const MAX_LAT = 85.05112878;
const EARTH_CIRCUMFERENCE = 40075016.686;

/**
 * World units per metre on the ground at `latitude` (Web Mercator scale).
 *
 * @param latitude Latitude in degrees.
 */
export function worldUnitsPerMetre(latitude: number): number {
  return WORLD_SIZE / (EARTH_CIRCUMFERENCE * Math.cos((latitude * Math.PI) / 180));
}

/**
 * Screen pixels per metre on the ground at `latitude` under `camera`.
 *
 * @param camera Current camera.
 * @param latitude Latitude in degrees.
 */
export function pixelsPerMetre(camera: Camera, latitude: number): number {
  return camera.zoom * worldUnitsPerMetre(latitude);
}

/**
 * Convert lon/lat degrees to world pixels (Web Mercator).
 *
 * @param location Location `[lon, lat]` in degrees.
 */
export function lonLatToWorld([lon, lat]: LonLat): Vec2 {
  const clampedLat = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  const rad = (clampedLat * Math.PI) / 180;
  const x = ((lon + 180) / 360) * WORLD_SIZE;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * WORLD_SIZE;
  return [x, y];
}

/**
 * Convert world pixels back to lon/lat degrees.
 *
 * @param point World-space point `[x, y]`.
 */
export function worldToLonLat([x, y]: Vec2): LonLat {
  const lon = (x / WORLD_SIZE) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / WORLD_SIZE;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [lon, lat];
}

/**
 * Geographic bounding box in degrees.
 *
 * Projection helpers also accept the equivalent `[west, south, east, north]` tuple
 * (`LonLatBBox` / `LonLatBoundsLike`); `lonLatBounds()` returns this object form.
 */
export interface LonLatBounds {
  /** Western longitude in degrees. */
  west: number;
  /** Southern latitude in degrees. */
  south: number;
  /** Eastern longitude in degrees. */
  east: number;
  /** Northern latitude in degrees. */
  north: number;
}

/** `[west, south, east, north]` geographic bounding box tuple in degrees. */
export type LonLatBBox = readonly [west: number, south: number, east: number, north: number];

/** Geographic bounds accepted by projection helpers: object or `[west, south, east, north]`. */
export type LonLatBoundsLike = (LonLatBounds & { padding?: number }) | LonLatBBox;

/**
 * Normalize geographic bounds from either an object or a `[west, south, east, north]` tuple.
 *
 * @param bounds Geographic bounds in degrees.
 */
export function toLonLatBounds(bounds: LonLatBoundsLike): LonLatBounds {
  if ('west' in bounds) {
    return { west: bounds.west, south: bounds.south, east: bounds.east, north: bounds.north };
  }
  const [west, south, east, north] = bounds;
  return { west, south, east, north };
}

/**
 * Geographic bounding box covering one or more locations.
 *
 * @param locations Locations `[lon, lat]` in degrees (at least one).
 * @param padding Optional camera padding fraction passed through on the returned box.
 */
export function lonLatBounds(
  locations: readonly LonLat[],
  padding?: number,
): LonLatBounds & { padding?: number } {
  const first = locations[0];
  if (!first) {
    throw new Error('lonLatBounds() needs at least one location');
  }
  let west = first[0];
  let east = first[0];
  let south = first[1];
  let north = first[1];
  for (const [lon, lat] of locations) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  const box = { west, south, east, north };
  return padding === undefined ? box : { ...box, padding };
}

/**
 * World-space bounding box for a geographic bounding box.
 *
 * @param bounds Geographic bounds in degrees as `{ west, south, east, north }` or
 * `[west, south, east, north]`.
 */
export function lonLatToBounds(bounds: LonLatBoundsLike): Bounds {
  const box = toLonLatBounds(bounds);
  const topLeft = lonLatToWorld([box.west, box.north]);
  const bottomRight = lonLatToWorld([box.east, box.south]);
  return {
    minX: topLeft[0],
    minY: topLeft[1],
    maxX: bottomRight[0],
    maxY: bottomRight[1],
  };
}

function boundsPadding(bounds: LonLatBoundsLike): number | undefined {
  return 'west' in bounds ? bounds.padding : undefined;
}

/**
 * Convenience: camera centered on a lon/lat bounding box.
 *
 * @param bounds Geographic bounds in degrees as `{ west, south, east, north }` or
 * `[west, south, east, north]`.
 * @param viewport Viewport size in pixels.
 * @param padding Fraction of the viewport kept as margin on each side (default: the
 * bounds object's `padding` when present, otherwise 0.1).
 */
export function cameraForBounds(
  bounds: LonLatBoundsLike,
  viewport: { width: number; height: number },
  padding?: number,
) {
  const resolved = padding ?? boundsPadding(bounds) ?? 0.1;
  return fitBounds(lonLatToBounds(bounds), viewport, resolved);
}

/**
 * Visible longitude span in degrees under a camera and viewport.
 *
 * @param camera Camera zoom and position.
 * @param viewport Viewport size in pixels.
 */
export function visibleLonSpan(
  camera: Camera,
  viewport: { width: number; height: number },
): number {
  return viewport.width / camera.zoom / (WORLD_SIZE / 360);
}

/**
 * Camera centered on a lon/lat point showing a fixed span.
 *
 * A numeric `span` is the visible longitude span in degrees (full-bleed, height
 * follows the viewport aspect); a `[lonDeg, latDeg]` tuple fits that geographic
 * span inside the viewport with no padding.
 *
 * @param center Center location `[lon, lat]` in degrees.
 * @param span Visible longitude degrees, or `[lonDeg, latDeg]` degrees to fit.
 * @param viewport Viewport size in pixels.
 */
export function cameraForSpan(
  center: LonLat,
  span: number | readonly [number, number],
  viewport: { width: number; height: number },
): Camera {
  if (typeof span === 'number') {
    const [x, y] = lonLatToWorld(center);
    return { x, y, zoom: viewport.width / ((span / 360) * WORLD_SIZE), rotation: 0 };
  }
  const [lonSpan, latSpan] = span;
  return cameraForBounds(
    {
      west: center[0] - lonSpan / 2,
      south: center[1] - latSpan / 2,
      east: center[0] + lonSpan / 2,
      north: center[1] + latSpan / 2,
    },
    viewport,
    0,
  );
}

function collectCoords(coords: unknown, out: Vec2[]): void {
  if (!Array.isArray(coords)) {
    return;
  }
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    out.push(lonLatToWorld([coords[0] as number, coords[1] as number]));
  } else {
    for (const child of coords) {
      collectCoords(child, out);
    }
  }
}

function extent(values: number[]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const value of values) {
    if (value < min) {
      min = value;
    }
    if (value > max) {
      max = value;
    }
  }
  return [min, max];
}

function boundsOfPoints(points: Vec2[]): Bounds | null {
  if (points.length === 0) {
    return null;
  }
  const [minX, maxX] = extent(points.map((p) => p[0]));
  const [minY, maxY] = extent(points.map((p) => p[1]));
  return { minX, minY, maxX, maxY };
}

function geometryPoints(geometry: GeoJSONGeometry): Vec2[] {
  if (geometry.type === 'GeometryCollection') {
    return geometry.geometries.flatMap((child) => {
      const bounds = geometryBounds(child);
      return bounds ? [[bounds.minX, bounds.minY] as Vec2, [bounds.maxX, bounds.maxY] as Vec2] : [];
    });
  }
  const points: Vec2[] = [];
  collectCoords(geometry.coordinates, points);
  return points;
}

/**
 * Compute the world-space bounds of any GeoJSON geometry.
 *
 * @param geometry GeoJSON geometry to measure.
 */
export function geometryBounds(geometry: GeoJSONGeometry): Bounds | null {
  return boundsOfPoints(geometryPoints(geometry));
}
