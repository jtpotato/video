/**
 * @layout Auto-fetching cached OSM basemap and route loader
 *
 * Reads a cached JSON file when present, otherwise fetches from Overpass, writes
 * the cache, and returns renderer-compatible GeoJSON or route data.
 */

import type { GeoJSONFeatureCollection, OsmLayer } from '@video/renderer';

import { type Attribution, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, loadCachedJson } from '../cache.ts';
import {
  fetchOsm,
  fetchOsmRoute,
  type OsmBBox,
  type OsmRoute,
  type OverpassRequestOptions,
} from './fetch.ts';

/** Credit for OpenStreetMap data (ODbL 1.0). */
export const OSM_ATTRIBUTION: Attribution = {
  text: '© OpenStreetMap contributors',
  url: 'https://www.openstreetmap.org/copyright',
  licence: 'ODbL 1.0',
};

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
 * Returns the GeoJSON collection with an `attribution` list crediting OpenStreetMap.
 *
 * @param bbox Geographic bounds `[west, south, east, north]` in degrees.
 * @param options Cache location, layer filter, and Overpass request options.
 */
export async function loadOsmBasemap(
  bbox: OsmBBox,
  options: LoadOsmBasemapOptions,
): Promise<WithAttribution<GeoJSONFeatureCollection>> {
  const request = requestOptions(options);
  const data = await loadCachedJson('OSM basemap', options, () =>
    fetchOsm(bbox, { ...request, layers: options.layers }),
  );
  return withAttribution(data, [OSM_ATTRIBUTION]);
}

/**
 * Load a cached OSM route relation, fetching it from Overpass and writing the cache when missing.
 *
 * Returns the route with an `attribution` list crediting OpenStreetMap.
 *
 * @param relationId OSM relation id of the route.
 * @param options Cache location and Overpass request options.
 */
export async function loadOsmRoute(
  relationId: number,
  options: OsmDataCacheOptions,
): Promise<WithAttribution<OsmRoute>> {
  const data = await loadCachedJson('OSM route', options, () =>
    fetchOsmRoute(relationId, requestOptions(options)),
  );
  return withAttribution(data, [OSM_ATTRIBUTION]);
}
