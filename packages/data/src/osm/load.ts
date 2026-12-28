/**
 * @layout Auto-fetching cached OSM basemap and route loader
 *
 * Reads a cached JSON file when present, otherwise fetches from Overpass, writes
 * the cache, and returns renderer-compatible GeoJSON or route data.
 */

import type { GeoJSONFeatureCollection, OsmLayer } from '@video/renderer';

import { OSM_ATTRIBUTION, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, loadCachedJson } from '../cache.ts';
import {
  fetchOsm,
  fetchOsmRoute,
  type OsmBBox,
  type OsmRoute,
  type OverpassRequestOptions,
} from './fetch.ts';

/** Options for cached OSM data loading (`loadOsmBasemap()` and `loadOsmRoute()`). */
export interface OsmDataCacheOptions extends CacheOptions, OverpassRequestOptions {}

/** Options for `loadOsmBasemap()`. */
export interface LoadOsmBasemapOptions extends OsmDataCacheOptions {
  /** Restrict the fetch to these layers (default all). */
  layers?: readonly OsmLayer[];
}

function requestOptions(options: OsmDataCacheOptions): OverpassRequestOptions {
  return {
    endpoint: options.endpoint,
    timeoutMs: options.timeoutMs,
    retries: options.retries,
    retryDelayMs: options.retryDelayMs,
    fetchImpl: options.fetchImpl,
    sleepImpl: options.sleepImpl,
  };
}

/**
 * Load a cached OSM basemap, fetching it from Overpass and writing the cache when missing.
 *
 * The returned FeatureCollection includes an OSM `attribution` array for `f.attribution()`.
 *
 * @param bbox Geographic bounds `[west, south, east, north]` in degrees.
 * @param options Cache location, layer filter, and Overpass request options.
 */
export async function loadOsmBasemap(
  bbox: OsmBBox,
  options: LoadOsmBasemapOptions,
): Promise<WithAttribution<GeoJSONFeatureCollection>> {
  const request = requestOptions(options);
  const data = await loadCachedJson<GeoJSONFeatureCollection>('OSM basemap', options, () =>
    fetchOsm(bbox, { ...request, layers: options.layers }),
  );
  return withAttribution(data, [{ ...OSM_ATTRIBUTION }]);
}

/**
 * Load a cached OSM route relation, fetching it from Overpass and writing the cache when missing.
 *
 * The returned route includes an OSM `attribution` array for `f.attribution()`.
 *
 * @param relationId OSM relation id of the route.
 * @param options Cache location and Overpass request options.
 */
export async function loadOsmRoute(
  relationId: number,
  options: OsmDataCacheOptions,
): Promise<WithAttribution<OsmRoute>> {
  const route = await loadCachedJson<OsmRoute>('OSM route', options, () =>
    fetchOsmRoute(relationId, requestOptions(options)),
  );
  return withAttribution(route, [{ ...OSM_ATTRIBUTION }]);
}
