/** @layout Arc-length sampling and trimming helpers for projected polylines */

import type { Vec2 } from '../core/camera.ts';
import { type LonLat, lonLatToWorld } from './projection.ts';

/** Position and heading of a point along a polyline. */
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
  /** Known location `[lon, lat]` in degrees, snapped to the nearest path vertex. */
  at: LonLat;
}

/**
 * Snap named stops onto a lon/lat path, adding each stop's snapped `location` and its
 * distance `fraction` (0..1) along the path.
 *
 * @param path Ordered lon/lat waypoints along the route.
 * @param stops Named stops with their approximate locations.
 */
export function routeStops<const S extends Record<string, RouteStopInput>>(
  path: readonly LonLat[],
  stops: S,
): { [K in keyof S]: S[K] & { location: LonLat; fraction: number } } {
  const world = path.map((location) => lonLatToWorld(location));
  const { lengths, total } = cumulativeLengths(world);
  const snap = (target: LonLat): { location: LonLat; fraction: number } => {
    const point = lonLatToWorld(target);
    let index = 0;
    let best = Infinity;
    world.forEach((candidate, i) => {
      const distance = (candidate[0] - point[0]) ** 2 + (candidate[1] - point[1]) ** 2;
      if (distance < best) {
        best = distance;
        index = i;
      }
    });
    const location = path[index] ?? target;
    return { location, fraction: total > 0 ? lengths[index]! / total : 0 };
  };
  const result = {} as { [K in keyof S]: S[K] & { location: LonLat; fraction: number } };
  for (const key of Object.keys(stops) as (keyof S & string)[]) {
    const stop = stops[key]!;
    result[key] = { ...stop, ...snap(stop.at) };
  }
  return result;
}
