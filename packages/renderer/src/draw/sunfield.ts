/** @layout Height-field sun occlusion and shadow raster for extruded 3D scenes */

import type { Vec2 } from '../core/camera.ts';
import { type LonLat, lonLatToWorld, worldUnitsPerMetre } from '../map/projection.ts';

export interface HeightFieldBuilding {
  ring: LonLat[];
  height: number;
}

export interface HeightFieldOptions {
  cellMetres?: number;
}

export interface SunShadowOptions {
  heading: number;
  elevation: number;
}

export interface ShadowField {
  shadowed(x: number, y: number, z: number): boolean;
}

export interface HeightField {
  shadow(options: SunShadowOptions): ShadowField;
}

interface Grid {
  minX: number;
  minY: number;
  cell: number;
  width: number;
  height: number;
  data: Float32Array;
}

interface ShadowCache {
  values: Float32Array;
  stamps: Uint32Array;
  generation: number;
  lastHeading: number;
  lastElevation: number;
  lastField: ShadowField | undefined;
}

interface ShadowState {
  grid: Grid;
  cache: ShadowCache;
  ray: Ray;
  stamp: number;
  data: Float32Array;
}

interface Ray {
  stepX: number;
  stepY: number;
  drop: number;
}

const DEFAULT_CELL_METRES = 5;
const MIN_ELEVATION = 0.5;

function ringBounds(ring: Vec2[]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  }
  return [minX, minY, maxX, maxY];
}

function spanAt(ring: Vec2[], y: number): [number, number] | undefined {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (a[1] <= y === b[1] <= y) {
      continue;
    }
    const x = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    low = Math.min(low, x);
    high = Math.max(high, x);
  }
  return high > low ? [low, high] : undefined;
}

function fillRow(grid: Grid, row: number, span: [number, number], height: number): void {
  const start = Math.max(0, Math.floor((span[0] - grid.minX) / grid.cell));
  const end = Math.min(grid.width - 1, Math.floor((span[1] - grid.minX) / grid.cell));
  const offset = row * grid.width;
  for (let col = start; col <= end; col++) {
    if (height > grid.data[offset + col]!) {
      grid.data[offset + col] = height;
    }
  }
}

function fillRing(grid: Grid, ring: Vec2[], height: number): void {
  const [, minY, , maxY] = ringBounds(ring);
  const first = Math.max(0, Math.floor((minY - grid.minY) / grid.cell));
  const last = Math.min(grid.height - 1, Math.floor((maxY - grid.minY) / grid.cell));
  for (let row = first; row <= last; row++) {
    const y = grid.minY + (row + 0.5) * grid.cell;
    const span = spanAt(ring, y);
    if (span !== undefined) {
      fillRow(grid, row, span, height);
    }
  }
}

function unionBounds(rings: Vec2[][]): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    const [a, b, c, d] = ringBounds(ring);
    minX = Math.min(minX, a);
    minY = Math.min(minY, b);
    maxX = Math.max(maxX, c);
    maxY = Math.max(maxY, d);
  }
  return [minX, minY, maxX, maxY];
}

function rasterize(
  rings: Vec2[][],
  heights: number[],
  bounds: [number, number, number, number],
  cell: number,
): Grid {
  const [minX, minY, maxX, maxY] = bounds;
  const width = Math.max(1, Math.ceil((maxX - minX) / cell) + 1);
  const height = Math.max(1, Math.ceil((maxY - minY) / cell) + 1);
  const grid: Grid = { minX, minY, cell, width, height, data: new Float32Array(width * height) };
  for (let i = 0; i < rings.length; i++) {
    fillRing(grid, rings[i]!, heights[i]!);
  }
  return grid;
}

function rayFor(options: SunShadowOptions): Ray {
  const radians = (options.heading * Math.PI) / 180;
  const elevation = (Math.max(MIN_ELEVATION, options.elevation) * Math.PI) / 180;
  return {
    stepX: Math.sin(radians),
    stepY: -Math.cos(radians),
    drop: Math.tan(elevation),
  };
}

function castCell(grid: Grid, ray: Ray, col: number, row: number): number {
  let fx = col + 0.5;
  let fy = row + 0.5;
  let best = 0;
  const limit = grid.width + grid.height;
  for (let step = 1; step < limit; step++) {
    fx += ray.stepX;
    fy += ray.stepY;
    const cx = Math.floor(fx);
    const cy = Math.floor(fy);
    if (cx < 0 || cy < 0 || cx >= grid.width || cy >= grid.height) {
      break;
    }
    const height = grid.data[cy * grid.width + cx]!;
    if (height <= 0) {
      continue;
    }
    const cast = height - step * grid.cell * ray.drop;
    if (cast > best) {
      best = cast;
    }
  }
  return best;
}

function shadowValue(state: ShadowState, index: number): number {
  if (state.cache.stamps[index] === state.stamp) {
    return state.data[index]!;
  }
  const col = index % state.grid.width;
  const row = (index - col) / state.grid.width;
  const value = castCell(state.grid, state.ray, col, row);
  state.cache.stamps[index] = state.stamp;
  state.data[index] = value;
  return value;
}

function createField(state: ShadowState): ShadowField {
  const { grid } = state;
  return {
    shadowed(x: number, y: number, z: number): boolean {
      const col = Math.floor((x - grid.minX) / grid.cell);
      const row = Math.floor((y - grid.minY) / grid.cell);
      if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) {
        return false;
      }
      return shadowValue(state, row * grid.width + col) > z;
    },
  };
}

function shadowFor(grid: Grid, cache: ShadowCache, options: SunShadowOptions): ShadowField {
  if (
    cache.lastField !== undefined &&
    cache.lastHeading === options.heading &&
    cache.lastElevation === options.elevation
  ) {
    return cache.lastField;
  }
  cache.generation = (cache.generation + 1) >>> 0;
  if (cache.generation === 0) {
    cache.stamps.fill(0);
    cache.generation = 1;
  }
  const state: ShadowState = {
    grid,
    cache,
    ray: rayFor(options),
    stamp: cache.generation,
    data: cache.values,
  };
  const field = createField(state);
  cache.lastHeading = options.heading;
  cache.lastElevation = options.elevation;
  cache.lastField = field;
  return field;
}

function makeCache(grid: Grid): ShadowCache {
  return {
    values: new Float32Array(grid.width * grid.height),
    stamps: new Uint32Array(grid.width * grid.height),
    generation: 0,
    lastHeading: Number.NaN,
    lastElevation: Number.NaN,
    lastField: undefined,
  };
}

export function buildHeightField(
  buildings: HeightFieldBuilding[],
  options: HeightFieldOptions = {},
): HeightField {
  const world: Vec2[][] = [];
  const heights: number[] = [];
  let latSum = 0;
  let latCount = 0;
  for (const building of buildings) {
    if (building.ring.length < 3 || building.height <= 0) {
      continue;
    }
    world.push(building.ring.map(lonLatToWorld));
    heights.push(building.height);
    for (const point of building.ring) {
      latSum += point[1];
      latCount++;
    }
  }
  if (world.length === 0) {
    return { shadow: () => ({ shadowed: () => false }) };
  }
  const lat = latSum / latCount;
  const unit = worldUnitsPerMetre(lat);
  const cell = (options.cellMetres ?? DEFAULT_CELL_METRES) * unit;
  const bounds = unionBounds(world);
  const grid = rasterize(
    world,
    heights.map((h) => h * unit),
    bounds,
    cell,
  );
  const cache = makeCache(grid);
  return { shadow: (sun) => shadowFor(grid, cache, sun) };
}
