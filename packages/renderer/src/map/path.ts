/** @layout Arc-length sampling and trimming helpers for projected polylines */

import type { Vec2 } from '../core/camera.ts';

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
