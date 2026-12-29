/**
 * @layout Cached terrain loader with attribution
 */

import { TERRAIN_ATTRIBUTION, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, type CacheParams, loadCachedJson } from '../cache.ts';
import {
  fetchTerrainGrid,
  type TerrainBBox,
  type TerrainFetchOptions,
  type TerrainGrid,
  TERRARIUM_TILE_URL,
} from './fetch.ts';

const DEFAULT_TERRAIN_ZOOM = 11;
const DEFAULT_TERRAIN_SIZE = 256;

/** Options for `loadTerrain()`. */
export interface LoadTerrainOptions extends CacheOptions, TerrainFetchOptions {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBbox(value: unknown): value is TerrainBBox {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((part) => typeof part === 'number' && Number.isFinite(part))
  );
}

function isTerrainGridData(data: unknown): data is TerrainGrid {
  if (!isRecord(data) || !isBbox(data.bbox)) {
    return false;
  }
  if (!Number.isInteger(data.cols) || !Number.isInteger(data.rows)) {
    return false;
  }
  const cols = data.cols as number;
  const rows = data.rows as number;
  if (!Array.isArray(data.heights) || data.heights.length !== cols * rows) {
    return false;
  }
  return typeof data.min === 'number' && typeof data.max === 'number';
}

function sameBbox(a: TerrainBBox, b: TerrainBBox): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function combineValidate(
  required: (data: unknown) => boolean,
  extra?: (data: unknown) => boolean,
): (data: unknown) => boolean {
  return (data) => required(data) && (extra ? extra(data) : true);
}

function matchesRequest(
  bbox: TerrainBBox,
  options: LoadTerrainOptions,
): (data: unknown) => boolean {
  return (data) => {
    if (!isTerrainGridData(data) || !sameBbox(data.bbox, bbox)) {
      return false;
    }
    if (options.cols !== undefined && data.cols !== options.cols) {
      return false;
    }
    if (options.rows !== undefined && data.rows !== options.rows) {
      return false;
    }
    return true;
  };
}

function terrainParams(bbox: TerrainBBox, options: LoadTerrainOptions): CacheParams {
  const params: CacheParams = {
    bbox: [...bbox],
    zoom: options.zoom ?? DEFAULT_TERRAIN_ZOOM,
    size: options.size ?? DEFAULT_TERRAIN_SIZE,
    tileUrl: options.tileUrl ?? TERRARIUM_TILE_URL,
  };
  if (options.cols !== undefined) {
    params.cols = options.cols;
  }
  if (options.rows !== undefined) {
    params.rows = options.rows;
  }
  return params;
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
 * The cache stores metadata with the bbox, zoom, size, explicit cols/rows, and tile
 * template; requesting different parameters refetches (or refreshes in the browser).
 * Legacy terrain caches without metadata are accepted when their bbox and any explicit
 * cols/rows match, with a one-time warning. Returns the grid with an `attribution` list
 * crediting the terrain tile sources.
 *
 * @param bbox Geographic bounds `[west, south, east, north]` in degrees.
 * @param options Cache location and terrain fetch options.
 */
export async function loadTerrain(
  bbox: TerrainBBox,
  options: LoadTerrainOptions,
): Promise<WithAttribution<TerrainGrid>> {
  const validate = combineValidate(matchesRequest(bbox, options), options.validate);
  const data = await loadCachedJson<TerrainGrid>(
    'terrain grid',
    {
      cache: options.cache,
      url: options.url,
      refresh: options.refresh,
      label: options.label,
      params: terrainParams(bbox, options),
      validate,
      validateLegacy: validate,
    },
    () => fetchTerrainGrid(bbox, fetchOptions(options)),
  );
  return withAttribution(data, [TERRAIN_ATTRIBUTION]);
}
