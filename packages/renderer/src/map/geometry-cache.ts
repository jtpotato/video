/** @layout Cached world/screen projections, arc lengths, and tie geometry */

import type { Camera, Size, Vec2 } from '../core/camera.ts';
import { worldToScreen } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { cameraKey, dataId, Path2DCache, polylinePath } from '../draw/cache.ts';
import { cumulativeLengths, sampleAtLength, trimPolylineWithLengths } from './path.ts';
import { type LonLat, lonLatToWorld, worldUnitsPerMetre } from './projection.ts';

export interface WorldGeometry {
  world: Vec2[];
  lengths: number[];
  total: number;
}

const worldCache = new WeakMap<readonly LonLat[], WorldGeometry>();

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

export interface PolylinePathRequest {
  points: readonly LonLat[];
  frame: Frame;
  camera: Camera;
  progress: number;
  visible: readonly Vec2[];
}

export function cachedPolylinePath(request: PolylinePathRequest): Path2D | undefined {
  const { points, frame, camera, progress, visible } = request;
  const key = `${dataId(points)}|${cameraKey(camera, frame.width, frame.height)}|${progress}`;
  return pathCache.get(key, () => polylinePath(visible));
}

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

export interface TieSegment {
  distance: number;
  from: Vec2;
  to: Vec2;
}

interface ScreenTies {
  segments: TieSegment[];
}

const tieScreenCache = new WeakMap<readonly LonLat[], Map<string, ScreenTies>>();
const TIE_SCREEN_LIMIT = 4;

export interface TieSegmentRequest {
  points: readonly LonLat[];
  camera: Camera;
  viewport: Size;
  spacing: number;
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
