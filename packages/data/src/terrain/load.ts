/**
 * @layout Cached terrain loader with attribution
 */

import { type Attribution, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, loadCachedJson } from '../cache.ts';
import {
  fetchTerrainGrid,
  type TerrainBBox,
  type TerrainFetchOptions,
  type TerrainGrid,
} from './fetch.ts';

/** Credit for the AWS-hosted Mapzen terrain tiles (SRTM / ETOPO1, public domain). */
export const TERRAIN_ATTRIBUTION: Attribution = {
  text: 'Terrain: Mapzen Terrain Tiles on AWS Open Data (SRTM courtesy U.S. Geological Survey; ETOPO1 NOAA)',
  url: 'https://registry.opendata.aws/terrain-tiles/',
  licence: 'Public domain',
};

/** Options for `loadTerrain()`. */
export interface LoadTerrainOptions extends CacheOptions, TerrainFetchOptions {}

function cacheOptions(options: LoadTerrainOptions): CacheOptions {
  return {
    cache: options.cache,
    url: options.url,
    refresh: options.refresh,
    label: options.label,
  };
}

function fetchOptions(options: LoadTerrainOptions): TerrainFetchOptions {
  return {
    zoom: options.zoom,
    size: options.size,
    cols: options.cols,
    rows: options.rows,
    tileUrl: options.tileUrl,
    fetchImpl: options.fetchImpl,
  };
}

/**
 * Load a cached terrain height grid, fetching terrarium tiles and writing the cache
 * when missing.
 *
 * Returns the grid with an `attribution` list crediting the terrain tile sources.
 *
 * @param bbox Geographic bounds `[west, south, east, north]` in degrees.
 * @param options Cache location and terrain fetch options.
 */
export async function loadTerrain(
  bbox: TerrainBBox,
  options: LoadTerrainOptions,
): Promise<WithAttribution<TerrainGrid>> {
  const data = await loadCachedJson('terrain grid', cacheOptions(options), () =>
    fetchTerrainGrid(bbox, fetchOptions(options)),
  );
  return withAttribution(data, [TERRAIN_ATTRIBUTION]);
}
