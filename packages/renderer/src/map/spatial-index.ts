/** @layout Uniform-grid spatial index for culling GeoJSON features */

import type { Bounds } from '../core/camera.ts';

interface Grid {
  originX: number;
  originY: number;
  cellSize: number;
  cols: number;
  rows: number;
  cells: number[][];
  large: number[];
  stamps: Int32Array;
  stamp: number;
}

/** Per-feature bounds plus a uniform grid of feature indices. */
export interface SpatialIndex {
  featureBounds: (Bounds | null)[];
  grid?: Grid;
}

const MAX_CELLS_PER_FEATURE = 256;
const MAX_CELLS_PER_SIDE = 64;

function collectBounds(featureBounds: (Bounds | null)[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const box of featureBounds) {
    if (!box) {
      continue;
    }
    minX = Math.min(minX, box.minX);
    minY = Math.min(minY, box.minY);
    maxX = Math.max(maxX, box.maxX);
    maxY = Math.max(maxY, box.maxY);
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

function cellsPerSide(featureBounds: (Bounds | null)[]): number {
  const side = Math.round(Math.sqrt(featureBounds.length));
  return Math.max(1, Math.min(MAX_CELLS_PER_SIDE, side));
}

function clampCell(value: number, max: number): number {
  return Math.max(0, Math.min(max, value));
}

function insertFeature(grid: Grid, index: number, box: Bounds): void {
  const { originX, originY, cellSize, cols, rows } = grid;
  const x0 = clampCell(Math.floor((box.minX - originX) / cellSize), cols - 1);
  const x1 = clampCell(Math.floor((box.maxX - originX) / cellSize), cols - 1);
  const y0 = clampCell(Math.floor((box.minY - originY) / cellSize), rows - 1);
  const y1 = clampCell(Math.floor((box.maxY - originY) / cellSize), rows - 1);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS_PER_FEATURE) {
    grid.large.push(index);
    return;
  }
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      grid.cells[y * cols + x]!.push(index);
    }
  }
}

function createGrid(overall: Bounds, featureBounds: (Bounds | null)[]): Grid {
  const width = Math.max(overall.maxX - overall.minX, 0);
  const height = Math.max(overall.maxY - overall.minY, 0);
  const extent = Math.max(width, height, 1e-9);
  const cellSize = extent / cellsPerSide(featureBounds);
  const cols = Math.max(1, Math.ceil(width / cellSize));
  const rows = Math.max(1, Math.ceil(height / cellSize));
  const grid: Grid = {
    originX: overall.minX,
    originY: overall.minY,
    cellSize,
    cols,
    rows,
    cells: Array.from({ length: cols * rows }, () => []),
    large: [],
    stamps: new Int32Array(featureBounds.length),
    stamp: 0,
  };
  featureBounds.forEach((box, index) => {
    if (box) {
      insertFeature(grid, index, box);
    }
  });
  return grid;
}

/**
 * Build a uniform-grid spatial index over per-feature world-space bounds.
 *
 * @param featureBounds Bounds per feature, or `null` for empty features.
 */
export function buildSpatialIndex(featureBounds: (Bounds | null)[]): SpatialIndex {
  const overall = collectBounds(featureBounds);
  if (!overall) {
    return { featureBounds };
  }
  return { featureBounds, grid: createGrid(overall, featureBounds) };
}

function intersects(a: Bounds | null, b: Bounds): boolean {
  return (
    Boolean(a) && a!.minX <= b.maxX && a!.maxX >= b.minX && a!.minY <= b.maxY && a!.maxY >= b.minY
  );
}

function nextStamp(grid: Grid): number {
  if (grid.stamp >= 0x7fffffff) {
    grid.stamps.fill(0);
    grid.stamp = 0;
  }
  grid.stamp++;
  return grid.stamp;
}

interface QueryState {
  index: SpatialIndex;
  grid: Grid;
  bounds: Bounds;
  hits: number[];
}

function addCandidate(state: QueryState, feature: number): void {
  const { index, grid, bounds, hits } = state;
  if (grid.stamps[feature] === grid.stamp) {
    return;
  }
  grid.stamps[feature] = grid.stamp;
  if (intersects(index.featureBounds[feature] ?? null, bounds)) {
    hits.push(feature);
  }
}

interface CellRange {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

function addCells(state: QueryState, range: CellRange): void {
  const { grid } = state;
  for (let y = Math.max(0, range.y0); y <= Math.min(grid.rows - 1, range.y1); y++) {
    for (let x = Math.max(0, range.x0); x <= Math.min(grid.cols - 1, range.x1); x++) {
      for (const feature of grid.cells[y * grid.cols + x]!) {
        addCandidate(state, feature);
      }
    }
  }
}

function addCellRange(state: QueryState): void {
  const { grid, bounds } = state;
  const x0 = Math.floor((bounds.minX - grid.originX) / grid.cellSize);
  const x1 = Math.floor((bounds.maxX - grid.originX) / grid.cellSize);
  const y0 = Math.floor((bounds.minY - grid.originY) / grid.cellSize);
  const y1 = Math.floor((bounds.maxY - grid.originY) / grid.cellSize);
  if (x1 < 0 || y1 < 0 || x0 >= grid.cols || y0 >= grid.rows) {
    return;
  }
  addCells(state, { x0, x1, y0, y1 });
}

/**
 * Return feature indices whose bounds intersect `bounds`, in ascending feature order.
 *
 * @param index Spatial index from `buildSpatialIndex()`.
 * @param bounds World-space query bounds.
 */
export function querySpatialIndex(index: SpatialIndex, bounds: Bounds): number[] {
  const grid = index.grid;
  if (!grid) {
    return [];
  }
  const state: QueryState = { index, grid, bounds, hits: [] };
  nextStamp(grid);
  for (const feature of grid.large) {
    addCandidate(state, feature);
  }
  addCellRange(state);
  state.hits.sort((a, b) => a - b);
  return state.hits;
}

/**
 * Expand world-space bounds outward to the spatial index grid's cell edges.
 *
 * Returns bounds that cover every feature intersecting `bounds` (the grid spans all
 * indexed features). Used to quantize viewport culling so nearby cameras reuse the
 * same cached feature plan; returns `bounds` unchanged when the index has no grid.
 *
 * @param index Spatial index from `buildSpatialIndex()`.
 * @param bounds World-space query bounds.
 */
export function snapSpatialBounds(index: SpatialIndex, bounds: Bounds): Bounds {
  const grid = index.grid;
  if (!grid) {
    return bounds;
  }
  const clampCell = (value: number, max: number): number => Math.max(0, Math.min(max, value));
  const x0 = clampCell(Math.floor((bounds.minX - grid.originX) / grid.cellSize), grid.cols - 1);
  const x1 = clampCell(Math.floor((bounds.maxX - grid.originX) / grid.cellSize), grid.cols - 1);
  const y0 = clampCell(Math.floor((bounds.minY - grid.originY) / grid.cellSize), grid.rows - 1);
  const y1 = clampCell(Math.floor((bounds.maxY - grid.originY) / grid.cellSize), grid.rows - 1);
  return {
    minX: grid.originX + x0 * grid.cellSize,
    minY: grid.originY + y0 * grid.cellSize,
    maxX: grid.originX + (x1 + 1) * grid.cellSize,
    maxY: grid.originY + (y1 + 1) * grid.cellSize,
  };
}
