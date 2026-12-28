/**
 * @layout Auto-fetching cached OSM basemap and route loader
 *
 * Reads a cached JSON file when present, otherwise fetches from Overpass, writes
 * the cache, and returns renderer-compatible GeoJSON or route data.
 */

import {
  type GeoJSONFeatureCollection,
  OSM_LAYERS,
  type OsmLayer,
  simplifyBasemap,
} from '@video/renderer';

import { OSM_ATTRIBUTION, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, type FetchHint, loadCachedJson } from '../cache.ts';
import {
  fetchOsm,
  fetchOsmRoute,
  osmBasemapSpec,
  type OsmBBox,
  type OsmRoute,
  type OverpassRequestOptions,
} from './fetch.ts';

interface CachedOsmBasemap extends GeoJSONFeatureCollection {
  osmSpec?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matchesSpec(spec: string): (data: unknown) => boolean {
  return (data) => isRecord(data) && data.osmSpec === spec && Array.isArray(data.features);
}

/** Options for cached OSM data loading (`loadOsmBasemap()` and `loadOsmRoute()`). */
export interface OsmDataCacheOptions extends CacheOptions, OverpassRequestOptions {}

/** Options for `loadOsmBasemap()`. */
export interface LoadOsmBasemapOptions extends OsmDataCacheOptions {
  /** Restrict the fetch to these layers (default all). */
  layers?: readonly OsmLayer[];
  /** Simplify geometry for drawing (default false; keep unsimplified when solving paths). */
  simplify?: boolean;
}

function fetchRequestOptions(
  options: OsmDataCacheOptions,
  hint: FetchHint,
): OverpassRequestOptions {
  const request = requestOptions(options);
  return hint.cached ? { ...request, retries: 0 } : request;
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
  const layers = options.layers ?? OSM_LAYERS;
  const spec = osmBasemapSpec(layers);
  const data = await loadCachedJson<CachedOsmBasemap>(
    'OSM basemap',
    { ...options, validate: matchesSpec(spec) },
    async (hint) => ({
      ...(await fetchOsm(bbox, { ...fetchRequestOptions(options, hint), layers })),
      osmSpec: spec,
    }),
  );
  const simplified = options.simplify ? simplifyBasemap(data) : data;
  return withAttribution(simplified, [{ ...OSM_ATTRIBUTION }]);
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
  const route = await loadCachedJson<OsmRoute>('OSM route', options, (hint) =>
    fetchOsmRoute(relationId, fetchRequestOptions(options, hint)),
  );
  return withAttribution(route, [{ ...OSM_ATTRIBUTION }]);
}
