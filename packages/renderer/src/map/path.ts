/** @layout Arc-length sampling and trimming helpers for projected polylines */

import type { Vec2 } from '../core/camera.ts';
import { type LonLat, lonLatToWorld, worldToLonLat } from './projection.ts';

/** Position and heading of a point along a polyline. */
export interface PathSample {
  /** Point on the polyline in the same space as the input. */
  at: Vec2;
  /** Radians; 0 points along +x (east on screen). */
  angle: number;
  /** Unit tangent vector at the sample. */
  tangent: Vec2;
}

/**
 * Cumulative arc length at each vertex, plus total length.
 *
 * @param points Ordered points in any consistent 2D space.
 */
export function cumulativeLengths(points: Vec2[]): { lengths: number[]; total: number } {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]![0] - points[i - 1]![0];
    const dy = points[i]![1] - points[i - 1]![1];
    lengths.push(lengths[i - 1]! + Math.hypot(dx, dy));
  }
  return { lengths, total: lengths[lengths.length - 1] ?? 0 };
}

/** Fractional position of `target` within segment `index`. */
export function fractionBetween(lengths: number[], index: number, target: number): number {
  const segment = lengths[index]! - lengths[index - 1]!;
  return segment > 0 ? (target - lengths[index - 1]!) / segment : 0;
}

/** Linearly interpolate between points `a` and `b` by `k`. */
export function segmentPoint(a: Vec2, b: Vec2, k: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

function tangentOf(a: Vec2, b: Vec2): Vec2 {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  return len > 0 ? [dx / len, dy / len] : [1, 0];
}

/**
 * Trim a projected polyline to a fraction (0..1) of its total length.
 *
 * @param points Ordered points in any consistent 2D space.
 * @param progress Fraction of total length to keep, 0..1.
 */
export function trimPolyline(points: Vec2[], progress: number): Vec2[] {
  if (points.length < 2 || progress <= 0) {
    return [];
  }
  const { lengths, total } = cumulativeLengths(points);
  return trimPolylineWithLengths(points, lengths, total, progress);
}

/**
 * Trim a polyline to a fraction (0..1) using precomputed cumulative lengths.
 *
 * @param points Ordered points in any consistent 2D space.
 * @param lengths Cumulative lengths from `cumulativeLengths(points)`.
 * @param total Total arc length.
 * @param progress Fraction of total length to keep, 0..1.
 */
export function trimPolylineWithLengths(
  points: Vec2[],
  lengths: number[],
  total: number,
  progress: number,
): Vec2[] {
  if (points.length < 2 || progress <= 0 || total <= 0) {
    return [];
  }
  if (progress >= 1) {
    return points;
  }
  const target = progress * total;
  const result: Vec2[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    if (lengths[i]! > target) {
      result.push(segmentPoint(points[i - 1]!, points[i]!, fractionBetween(lengths, i, target)));
      return result;
    }
    result.push(points[i]!);
  }
  return result;
}

/**
 * Sample position and heading at an absolute arc length along a polyline.
 *
 * @param points Ordered points in any consistent 2D space.
 * @param lengths Cumulative lengths from `cumulativeLengths(points)`.
 * @param distance Arc length from the start.
 */
export function sampleAtLength(
  points: Vec2[],
  lengths: number[],
  distance: number,
): PathSample | undefined {
  const first = points[0];
  if (!first) {
    return undefined;
  }
  const total = lengths[lengths.length - 1] ?? 0;
  if (points.length === 1 || total <= 0) {
    return { at: first, angle: 0, tangent: [1, 0] };
  }
  const target = Math.max(0, Math.min(total, distance));
  const index = Math.max(
    1,
    lengths.findIndex((length) => length >= target),
  );
  const a = points[index - 1]!;
  const b = points[index]!;
  const tangent = tangentOf(a, b);
  return {
    at: segmentPoint(a, b, fractionBetween(lengths, index, target)),
    angle: Math.atan2(tangent[1], tangent[0]),
    tangent,
  };
}

/**
 * Sample position and heading at a fraction (0..1) of a polyline's length.
 *
 * @param points Ordered points in any consistent 2D space.
 * @param progress Fraction of total length, 0..1.
 */
export function samplePath(points: Vec2[], progress: number): PathSample | undefined {
  const { lengths, total } = cumulativeLengths(points);
  return sampleAtLength(points, lengths, Math.max(0, Math.min(1, progress)) * total);
}

/** A stop declared with a known location to snap onto a path in `routeStops()`. */
export interface RouteStopInput {
  /** Approximate stop location `[lon, lat]` in degrees; snapped to the nearest point on the path. */
  at: LonLat;
}

/** Result of snapping a stop onto a path with `routeStops()`. */
export interface RouteStopSnap {
  /** Nearest point on the path, `[lon, lat]` in degrees. */
  location: LonLat;
  /** Distance along the path from the start as a fraction of total length, 0..1. */
  fraction: number;
}

interface SegmentProjection {
  point: Vec2;
  k: number;
}

function projectOnSegment(point: Vec2, a: Vec2, b: Vec2): SegmentProjection {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const k =
    lengthSq > 0
      ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq))
      : 0;
  return { point: [a[0] + dx * k, a[1] + dy * k], k };
}

interface PathProjection {
  index: number;
  k: number;
  point: Vec2;
}

function nearestOnPath(world: Vec2[], point: Vec2): PathProjection {
  let best: PathProjection = { index: 1, k: 0, point: world[0]! };
  let bestDistance = Infinity;
  for (let i = 1; i < world.length; i++) {
    const projected = projectOnSegment(point, world[i - 1]!, world[i]!);
    const distance = (point[0] - projected.point[0]) ** 2 + (point[1] - projected.point[1]) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { index: i, k: projected.k, point: projected.point };
    }
  }
  return best;
}

function snapOnPath(
  path: readonly LonLat[],
  lengths: number[],
  total: number,
  best: PathProjection,
): RouteStopSnap {
  const start = path[best.index - 1];
  const end = path[best.index];
  const location =
    best.k <= 0 && start ? start : best.k >= 1 && end ? end : worldToLonLat(best.point);
  const distance =
    lengths[best.index - 1]! + best.k * (lengths[best.index]! - lengths[best.index - 1]!);
  return { location, fraction: Math.max(0, Math.min(1, distance / total)) };
}

function snapStop(
  path: readonly LonLat[],
  world: Vec2[],
  lengths: number[],
  target: LonLat,
): RouteStopSnap {
  const total = lengths[lengths.length - 1] ?? 0;
  const first = world[0];
  if (!first) {
    return { location: target, fraction: 0 };
  }
  if (world.length === 1 || total <= 0) {
    return { location: path[0] ?? target, fraction: 0 };
  }
  const best = nearestOnPath(world, lonLatToWorld(target));
  return snapOnPath(path, lengths, total, best);
}

/**
 * Snap named stops onto the nearest point of a lon/lat path polyline, returning each stop's
 * original fields plus its snapped `location` on the path and its distance `fraction` (0..1)
 * along the path. Projection happens in projected world space, so stops off a segment snap
 * perpendicularly onto its interior rather than only to vertices.
 *
 * @param path Ordered lon/lat waypoints along the route.
 * @param stops Named stops with their approximate locations.
 *
 * @example
 * ```ts
 * const stops = routeStops(route.path, {
 *   start: { at: [126.97, 37.55] },
 *   mid: { at: [127.44, 36.33] },
 * });
 * stops.mid.location; // nearest point on the route polyline
 * stops.mid.fraction; // 0..1 distance along the route
 * ```
 */
export function routeStops<const S extends Record<string, RouteStopInput>>(
  path: readonly LonLat[],
  stops: S,
): { [K in keyof S]: S[K] & RouteStopSnap } {
  const world = path.map((location) => lonLatToWorld(location));
  const { lengths } = cumulativeLengths(world);
  const result = {} as { [K in keyof S]: S[K] & RouteStopSnap };
  for (const key of Object.keys(stops) as (keyof S & string)[]) {
    const stop = stops[key]!;
    result[key] = { ...stop, ...snapStop(path, world, lengths, stop.at) };
  }
  return result;
}
