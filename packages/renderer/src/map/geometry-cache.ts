/** @layout Cached world/screen projections, arc lengths, and tie geometry */

import type { Camera, Size, Vec2 } from '../core/camera.ts';
import { worldToScreen } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { cameraKey, dataId, Path2DCache, polylinePath } from '../draw/cache.ts';
import { cumulativeLengths, sampleAtLength, trimPolylineWithLengths } from './path.ts';
import { type LonLat, lonLatToWorld, worldUnitsPerMetre } from './projection.ts';

/** World-space projection and arc lengths for a lon/lat polyline. */
export interface WorldGeometry {
  /** Projected world coordinates. */
  world: Vec2[];
  /** Cumulative arc length at each vertex. */
  lengths: number[];
  /** Total arc length. */
  total: number;
}

const worldCache = new WeakMap<readonly LonLat[], WorldGeometry>();

/**
 * Project a lon/lat polyline to world space and cache its arc lengths by input identity.
 *
 * @param points Ordered lon/lat waypoints.
 */
export function cachedWorldGeometry(points: readonly LonLat[]): WorldGeometry {
  const hit = worldCache.get(points);
  if (hit) {
    return hit;
  }
  const world = points.map((point) => lonLatToWorld(point));
  const { lengths, total } = cumulativeLengths(world);
  const entry: WorldGeometry = { world, lengths, total };
  worldCache.set(points, entry);
  return entry;
}

/** Mean latitude of a lon/lat path in degrees. */
export function meanLatitude(points: readonly LonLat[]): number {
  if (points.length === 0) {
    return 0;
  }
  return points.reduce((sum, [, lat]) => sum + lat, 0) / points.length;
}

interface ScreenGeometry {
  screen: Vec2[];
  lengths: number[];
  total: number;
}

const screenCache = new WeakMap<readonly LonLat[], Map<string, ScreenGeometry>>();
const SCREEN_LIMIT = 4;

function cachedScreenGeometry(
  points: readonly LonLat[],
  camera: Camera,
  viewport: Size,
): ScreenGeometry {
  const key = cameraKey(camera, viewport.width, viewport.height);
  let entries = screenCache.get(points);
  if (!entries) {
    entries = new Map();
    screenCache.set(points, entries);
  }
  const hit = entries.get(key);
  if (hit) {
    entries.delete(key);
    entries.set(key, hit);
    return hit;
  }
  const world = cachedWorldGeometry(points).world;
  const screen = world.map((point) => worldToScreen(point, camera, viewport));
  const { lengths, total } = cumulativeLengths(screen);
  const entry: ScreenGeometry = { screen, lengths, total };
  entries.set(key, entry);
  if (entries.size > SCREEN_LIMIT) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) {
      entries.delete(oldest);
    }
  }
  return entry;
}

/**
 * Project a lon/lat polyline to screen pixels and trim it to `progress`, reusing cached
 * projections and arc lengths when the camera and data are unchanged.
 *
 * @param points Ordered lon/lat waypoints.
 * @param frame Current frame (viewport size).
 * @param camera Camera to project with.
 * @param progress Fraction of the path to keep, 0..1.
 */
export function trimmedScreenPolyline(
  points: readonly LonLat[],
  frame: Frame,
  camera: Camera,
  progress: number,
): Vec2[] {
  const geometry = cachedScreenGeometry(points, camera, frame.size);
  return trimPolylineWithLengths(geometry.screen, geometry.lengths, geometry.total, progress);
}

const pathCache = new Path2DCache(16);

/** Inputs for `cachedPolylinePath()`. */
export interface PolylinePathRequest {
  /** Input lon/lat waypoints (identity key). */
  points: readonly LonLat[];
  /** Current frame (viewport size). */
  frame: Frame;
  /** Camera the screen points were projected with. */
  camera: Camera;
  /** Reveal fraction used to build `visible`. */
  progress: number;
  /** Screen-space points to trace. */
  visible: readonly Vec2[];
}

/**
 * Return a cached `Path2D` for a projected polyline keyed by data, camera, and progress.
 *
 * @param request Waypoints, frame, camera, progress, and screen points.
 */
export function cachedPolylinePath(request: PolylinePathRequest): Path2D | undefined {
  const { points, frame, camera, progress, visible } = request;
  const key = `${dataId(points)}|${cameraKey(camera, frame.width, frame.height)}|${progress}`;
  return pathCache.get(key, () => polylinePath(visible));
}

/** Drop cached route/track paths (tests and explicit invalidation). */
export function clearGeometryCaches(): void {
  pathCache.clear();
}

interface TieSample {
  distance: number;
  at: Vec2;
  tangent: Vec2;
}

const tieSampleCache = new WeakMap<readonly LonLat[], Map<number, TieSample[]>>();

function cachedTieSamples(points: readonly LonLat[], spacingMetres: number): TieSample[] {
  let bySpacing = tieSampleCache.get(points);
  if (!bySpacing) {
    bySpacing = new Map();
    tieSampleCache.set(points, bySpacing);
  }
  const hit = bySpacing.get(spacingMetres);
  if (hit) {
    return hit;
  }
  const geometry = cachedWorldGeometry(points);
  const step = spacingMetres * worldUnitsPerMetre(meanLatitude(points));
  const samples: TieSample[] = [];
  for (let distance = step * 0.5; distance < geometry.total; distance += step) {
    const sample = sampleAtLength(geometry.world, geometry.lengths, distance);
    if (sample) {
      samples.push({ distance, at: sample.at, tangent: sample.tangent });
    }
  }
  bySpacing.set(spacingMetres, samples);
  return samples;
}

/** One cross-tie segment in screen pixels, with its arc-length position along the track. */
export interface TieSegment {
  /** Arc length from the start of the track in world units. */
  distance: number;
  /** First endpoint in screen pixels. */
  from: Vec2;
  /** Second endpoint in screen pixels. */
  to: Vec2;
}

interface ScreenTies {
  segments: TieSegment[];
}

const tieScreenCache = new WeakMap<readonly LonLat[], Map<string, ScreenTies>>();
const TIE_SCREEN_LIMIT = 4;

/** Inputs for `cachedTieSegments()`. */
export interface TieSegmentRequest {
  /** Ordered lon/lat waypoints. */
  points: readonly LonLat[];
  /** Camera to project with. */
  camera: Camera;
  /** Viewport size in pixels. */
  viewport: Size;
  /** Tie spacing in ground metres. */
  spacing: number;
  /** Rail width in screen pixels. */
  width: number;
}

function buildTieSegments(
  samples: TieSample[],
  camera: Camera,
  viewport: Size,
  half: number,
): TieSegment[] {
  return samples.map((sample) => {
    const at = worldToScreen(sample.at, camera, viewport);
    const ahead = worldToScreen(
      [sample.at[0] + sample.tangent[0], sample.at[1] + sample.tangent[1]],
      camera,
      viewport,
    );
    const angle = Math.atan2(ahead[1] - at[1], ahead[0] - at[0]);
    const nx = -Math.sin(angle) * half;
    const ny = Math.cos(angle) * half;
    return {
      distance: sample.distance,
      from: [at[0] - nx, at[1] - ny] as Vec2,
      to: [at[0] + nx, at[1] + ny] as Vec2,
    };
  });
}

/**
 * Screen-space cross-tie segments for a track, cached by data, camera, spacing, and width.
 *
 * @param request Waypoints, camera, viewport, spacing, and rail width.
 */
export function cachedTieSegments(request: TieSegmentRequest): TieSegment[] {
  const { points, camera, viewport, spacing, width } = request;
  const key = `${cameraKey(camera, viewport.width, viewport.height)}|${spacing}|${width}`;
  let entries = tieScreenCache.get(points);
  if (!entries) {
    entries = new Map();
    tieScreenCache.set(points, entries);
  }
  const hit = entries.get(key);
  if (hit) {
    entries.delete(key);
    entries.set(key, hit);
    return hit.segments;
  }
  const segments = buildTieSegments(
    cachedTieSamples(points, spacing),
    camera,
    viewport,
    width * 0.5 + 5,
  );
  const entry: ScreenTies = { segments };
  entries.set(key, entry);
  if (entries.size > TIE_SCREEN_LIMIT) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) {
      entries.delete(oldest);
    }
  }
  return segments;
}
