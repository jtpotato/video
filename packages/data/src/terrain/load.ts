/** @layout Cached terrain loader with attribution (legacy wrapper over datasets) */

import type { GeoBounds } from '@video/renderer';

import type { WithAttribution } from '../attribution.ts';
import { type CacheOptions, resolveCacheLocation } from '../cache.ts';
import { terrainDataset } from '../dataset.ts';
import type { TerrainFetchOptions, TerrainGrid } from './fetch.ts';

export interface LoadTerrainOptions extends CacheOptions, TerrainFetchOptions {}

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
