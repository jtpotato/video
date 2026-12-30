/** @layout Web Mercator projection, bounds, and camera fitting */

import {
  type Bounds,
  type Camera,
  fitBounds,
  type Size,
  type Vec2,
  worldToScreen,
} from '../core/camera.ts';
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
 * Geographic bounds `[west, south, east, north]`; `padding` is used only by camera framing.
 */
export type BBox = readonly [
  west: number,
  south: number,
  east: number,
  north: number,
  padding?: number,
];

/** Geographic bounds object in degrees. */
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

/** Any geographic bounds accepted by cameras, geology stories, and data loaders. */
export type GeoBounds = BBox | (LonLatBounds & { padding?: number });

/**
 * Alias of `BBox` kept for existing imports.
 *
 * @deprecated Use `BBox`.
 */
export type LonLatBBox = BBox;
/**
 * Alias of `GeoBounds` kept for existing imports.
 *
 * @deprecated Use `GeoBounds`.
 */
export type LonLatBoundsLike = GeoBounds;

function isBBox(bounds: GeoBounds): bounds is BBox {
  return Array.isArray(bounds);
}

/**
 * Normalize geographic bounds from either an object or a `[west, south, east, north]` tuple.
 * Does not validate ordering.
 *
 * @param bounds Geographic bounds in degrees.
 */
export function toLonLatBounds(bounds: GeoBounds): LonLatBounds {
  if (isBBox(bounds)) {
    const [west, south, east, north] = bounds;
    return { west, south, east, north };
  }
  return { west: bounds.west, south: bounds.south, east: bounds.east, north: bounds.north };
}

/**
 * Normalize either bounds form to a 4-number tuple `[west, south, east, north]`
 * (for cache params and queries; `padding` is ignored).
 *
 * @param bounds Geographic bounds in degrees.
 */
export function toBBoxTuple(bounds: GeoBounds): readonly [number, number, number, number] {
  const box = toLonLatBounds(bounds);
  return [box.west, box.south, box.east, box.north];
}

/**
 * Validate finite numbers and `west < east`, `south < north`; returns the normalized object.
 *
 * @param bounds Geographic bounds in degrees.
 * @param owner Optional owner name shown in error messages.
 */
export function validateGeoBounds(bounds: GeoBounds, owner?: string): LonLatBounds {
  const box = toLonLatBounds(bounds);
  const where = owner ? ` for ${owner}` : '';
  for (const key of ['west', 'south', 'east', 'north'] as const) {
    if (!Number.isFinite(box[key])) {
      throw new Error(
        `Invalid geographic bounds${where}: ${key} must be a finite number, got ${String(box[key])}`,
      );
    }
  }
  if (box.west >= box.east) {
    throw new Error(
      `Invalid geographic bounds${where}: west (${box.west}) must be less than east (${box.east})`,
    );
  }
  if (box.south >= box.north) {
    throw new Error(
      `Invalid geographic bounds${where}: south (${box.south}) must be less than north (${box.north})`,
    );
  }
  return box;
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
export function lonLatToBounds(bounds: GeoBounds): Bounds {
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

function boundsPadding(bounds: GeoBounds): number | undefined {
  return isBBox(bounds) ? bounds[4] : bounds.padding;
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
  bounds: GeoBounds,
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
 * Fraction of the viewport area covered by a geographic bbox (0..1).
 *
 * Projects the bbox corners to screen space and intersects their axis-aligned bounds
 * with the viewport, so it stays exact for axis-aligned cameras and conservative under
 * rotation. Use it to fade a basemap baked to `bounds` out before its rectangular edge
 * enters the frame instead of showing a hard seam.
 *
 * @param bounds Geographic bounds in degrees as `{ west, south, east, north }` or `[west, south, east, north]`.
 * @param camera Camera zoom, position, and rotation.
 * @param viewport Viewport size in pixels.
 */
export function bboxViewportCoverage(bounds: GeoBounds, camera: Camera, viewport: Size): number {
  const box = toLonLatBounds(bounds);
  const corners: LonLat[] = [
    [box.west, box.north],
    [box.east, box.north],
    [box.east, box.south],
    [box.west, box.south],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const corner of corners) {
    const [x, y] = worldToScreen(lonLatToWorld(corner), camera, viewport);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const width = Math.max(0, Math.min(maxX, viewport.width) - Math.max(minX, 0));
  const height = Math.max(0, Math.min(maxY, viewport.height) - Math.max(minY, 0));
  const area = viewport.width * viewport.height;
  return area > 0 ? Math.min(1, (width * height) / area) : 0;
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
