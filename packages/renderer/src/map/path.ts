/** @layout Arc-length sampling and trimming helpers for projected polylines */

import type { Vec2 } from '../core/camera.ts';
import { type LonLat, lonLatToWorld, worldToLonLat } from './projection.ts';

export interface PathSample {
  at: Vec2;
  angle: number;
  tangent: Vec2;
}

export function cumulativeLengths(points: Vec2[]): { lengths: number[]; total: number } {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i]![0] - points[i - 1]![0];
    const dy = points[i]![1] - points[i - 1]![1];
    lengths.push(lengths[i - 1]! + Math.hypot(dx, dy));
  }
  return { lengths, total: lengths[lengths.length - 1] ?? 0 };
}

export function fractionBetween(lengths: number[], index: number, target: number): number {
  const segment = lengths[index]! - lengths[index - 1]!;
  return segment > 0 ? (target - lengths[index - 1]!) / segment : 0;
}

export function segmentPoint(a: Vec2, b: Vec2, k: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

function tangentOf(a: Vec2, b: Vec2): Vec2 {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  return len > 0 ? [dx / len, dy / len] : [1, 0];
}

export function trimPolyline(points: Vec2[], progress: number): Vec2[] {
  if (points.length < 2 || progress <= 0) {
    return [];
  }
  const { lengths, total } = cumulativeLengths(points);
  return trimPolylineWithLengths(points, lengths, total, progress);
}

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

export function samplePath(points: Vec2[], progress: number): PathSample | undefined {
  const { lengths, total } = cumulativeLengths(points);
  return sampleAtLength(points, lengths, Math.max(0, Math.min(1, progress)) * total);
}

export interface RouteStopInput {
  at: LonLat;
}

export interface RouteStopSnap {
  location: LonLat;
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
