/**
 * @layout Cached terrain loader with attribution (legacy wrapper over datasets)
 */

import type { GeoBounds } from '@video/renderer';

import type { WithAttribution } from '../attribution.ts';
import { type CacheOptions, resolveCacheLocation } from '../cache.ts';
import { terrainDataset } from '../dataset.ts';
import type { TerrainFetchOptions, TerrainGrid } from './fetch.ts';

/** Options for `loadTerrain()`. */
export interface LoadTerrainOptions extends CacheOptions, TerrainFetchOptions {}

/**
 * Load a cached terrain height grid, fetching terrarium tiles and writing the cache
 * when missing.
 *
 * The cache stores metadata with the bbox, zoom, size, explicit cols/rows, and tile
 * template; requesting different parameters refetches (or refreshes in the browser).
 * Legacy terrain caches without metadata are accepted when their bbox and any explicit
 * cols/rows match, with a one-time warning. Returns the grid with an `attribution` list
 * crediting the terrain tile sources and provenance readable with `provenanceOf()`.
 * Default cache filename under `dir` is `terrain.json`; new code can use
 * `datasets(import.meta.url).terrain(...)` for auto cache names.
 *
 * @param bbox Geographic bounds (tuple or object in degrees).
 * @param options Cache location (`cache` or `dir`; default filename `terrain.json`) and
 *   terrain fetch options.
 */
export async function loadTerrain(
  bbox: GeoBounds,
  options: LoadTerrainOptions,
): Promise<WithAttribution<TerrainGrid>> {
  const resolved = resolveCacheLocation(options, 'terrain.json', 'loadTerrain');
  const dataset = terrainDataset(
    { ...options, bbox, cache: resolved.cache },
    { owner: 'loadTerrain()', envelopeMeta: false },
  );
  return dataset();
}
