/**
 * @layout Terrain grid sampling helper
 */

import type { TerrainGrid } from './fetch.ts';

/**
 * Bilinearly sample a terrain grid at a lon/lat position, clamped to the grid bounds.
 *
 * @param grid Terrain grid returned by `loadTerrain()` or `fetchTerrainGrid()`.
 * @param lon Longitude in degrees.
 * @param lat Latitude in degrees.
 * @returns Elevation in metres.
 */
export function sampleTerrain(grid: TerrainGrid, lon: number, lat: number): number {
  const [west, south, east, north] = grid.bbox;
  const fx = ((lon - west) / (east - west)) * grid.cols - 0.5;
  const fy = ((north - lat) / (north - south)) * grid.rows - 0.5;
  const cx = Math.min(Math.max(fx, 0), grid.cols - 1);
  const cy = Math.min(Math.max(fy, 0), grid.rows - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, grid.cols - 1);
  const y1 = Math.min(y0 + 1, grid.rows - 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const top =
    grid.heights[y0 * grid.cols + x0]! * (1 - tx) + grid.heights[y0 * grid.cols + x1]! * tx;
  const bottom =
    grid.heights[y1 * grid.cols + x0]! * (1 - tx) + grid.heights[y1 * grid.cols + x1]! * tx;
  return top * (1 - ty) + bottom * ty;
}
