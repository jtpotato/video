/** @layout Great-circle sampling and distance helpers for lon/lat arcs */

import type { LonLat } from './projection.ts';

const EARTH_RADIUS_METRES = 6371008.8;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MIN_STEPS = 1;
const MAX_STEPS = 10000;

type Vector = [number, number, number];

function unitVector([lon, lat]: LonLat): Vector {
  const lambda = lon * DEG_TO_RAD;
  const phi = lat * DEG_TO_RAD;
  const cosPhi = Math.cos(phi);
  return [cosPhi * Math.cos(lambda), cosPhi * Math.sin(lambda), Math.sin(phi)];
}

function vectorToLonLat([x, y, z]: Vector): LonLat {
  return [Math.atan2(y, x) * RAD_TO_DEG, Math.atan2(z, Math.hypot(x, y)) * RAD_TO_DEG];
}

function dot(a: Vector, b: Vector): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vector, b: Vector): Vector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function centralAngle(a: Vector, b: Vector): number {
  return Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));
}

export function greatCircleDistanceMetres(from: LonLat, to: LonLat): number {
  return centralAngle(unitVector(from), unitVector(to)) * EARTH_RADIUS_METRES;
}

export interface GreatCircleOptions {
  steps?: number;
  spacingMetres?: number;
}

function resolveSteps(distanceMetres: number, options: GreatCircleOptions): number {
  if (options.spacingMetres !== undefined && options.spacingMetres > 0) {
    return Math.min(
      MAX_STEPS,
      Math.max(MIN_STEPS, Math.ceil(distanceMetres / options.spacingMetres)),
    );
  }
  return Math.min(MAX_STEPS, Math.max(MIN_STEPS, Math.floor(options.steps ?? 64)));
}

function slerp(a: Vector, b: Vector, angle: number, t: number): Vector {
  const sinAngle = Math.sin(angle);
  const wa = Math.sin((1 - t) * angle) / sinAngle;
  const wb = Math.sin(t * angle) / sinAngle;
  return [a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb];
}

export function greatCircleRoute(
  from: LonLat,
  to: LonLat,
  options: GreatCircleOptions = {},
): LonLat[] {
  const a = unitVector(from);
  const b = unitVector(to);
  const angle = centralAngle(a, b);
  if (angle < 1e-9 || Math.PI - angle < 1e-9) {
    return [from, to];
  }
  const steps = resolveSteps(angle * EARTH_RADIUS_METRES, options);
  const points: LonLat[] = [];
  for (let i = 0; i <= steps; i++) {
    if (i === 0) {
      points.push(from);
    } else if (i === steps) {
      points.push(to);
    } else {
      points.push(vectorToLonLat(slerp(a, b, angle, i / steps)));
    }
  }
  return points;
}

export type RouteCurve = 'greatCircle' | 'line';

const DEFAULT_CURVE_STEPS = 64;
const curveCache = new WeakMap<readonly LonLat[], readonly LonLat[]>();

function appendArc(out: LonLat[], from: LonLat, to: LonLat): void {
  const arc = greatCircleRoute(from, to, { steps: DEFAULT_CURVE_STEPS });
  const start = out.length === 0 ? 0 : 1;
  for (let i = start; i < arc.length; i++) {
    out.push(arc[i]!);
  }
}

export function curveRoute(
  points: readonly LonLat[],
  curve: RouteCurve | undefined,
): readonly LonLat[] {
  if (curve !== 'greatCircle' || points.length < 2) {
    return points;
  }
  const hit = curveCache.get(points);
  if (hit) {
    return hit;
  }
  const out: LonLat[] = [];
  for (let i = 1; i < points.length; i++) {
    appendArc(out, points[i - 1]!, points[i]!);
  }
  curveCache.set(points, out);
  return out;
}
