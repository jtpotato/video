/**
 * @layout Auto-fetching cached OSM basemap and route loaders (legacy wrappers over datasets)
 *
 * Reads a cached JSON file when present, otherwise fetches from Overpass, writes
 * the cache, and returns renderer-compatible GeoJSON or route data. Default cache
 * filenames (`basemap.json`, `route-<id>.json`) and request metadata match earlier
 * releases so existing `videos/*` caches stay valid; new code can use
 * `datasets(import.meta.url)` descriptors with auto cache names.
 */

import type {
  GeoBounds,
  GeoJSONFeatureCollection,
  OsmLayer,
  SimplifyBasemapOptions,
} from '@video/renderer';

import type { WithAttribution } from '../attribution.ts';
import { type CacheOptions, resolveCacheLocation } from '../cache.ts';
import { osmBasemapDataset, osmRouteDataset } from '../dataset.ts';
import type { OsmRoute, OverpassRequestOptions } from './fetch.ts';

/** Options for cached OSM data loading (`loadOsmBasemap()` and `loadOsmRoute()`). */
export interface OsmDataCacheOptions extends CacheOptions, OverpassRequestOptions {}

/** Options for `loadOsmBasemap()`. */
export interface LoadOsmBasemapOptions extends OsmDataCacheOptions {
  /** Restrict the fetch to these layers (default all). */
  layers?: readonly OsmLayer[];
  /**
   * Simplify geometry for drawing (default false; keep unsimplified when solving paths).
   * Pass `true` for default `simplifyBasemap()` settings or an options object.
   */
  simplify?: boolean | SimplifyBasemapOptions;
  /**
   * Persist simplified geometry in the cache (default false). Only applies when
   * `simplify` is set. Cache metadata records the simplification so a later request
   * without it refetches the unsimplified data for path solving.
   */
  persistSimplify?: boolean;
  /**
   * Decimal places persisted for coordinates in new caches (default 5; `0` disables
   * rounding). Legacy caches are returned as-is.
   */
  precision?: number;
  /**
   * OSM tag keys to keep on each feature's `properties.tags` (e.g. `height`,
   * `building:levels`, `levels`) in the cached and returned GeoJSON. Request
   * metadata records the tag list so caches do not collide. Use `buildingHeight()`
   * from `@video/data` to parse kept building tags into metres.
   */
  keepTags?: readonly string[];
}

/**
 * Load a cached OSM basemap, fetching it from Overpass and writing the cache when missing.
 *
 * The cache stores metadata with the bbox, layer set, fetch spec, persisted
 * simplification, coordinate precision, and kept tags; requesting different parameters
 * refetches (or refreshes in the browser). Legacy caches without metadata are accepted
 * after spec validation with a one-time warning. The returned FeatureCollection
 * includes an OSM `attribution` array for `f.attribution()` and provenance readable
 * with `provenanceOf()`.
 *
 * @param bbox Geographic bounds (tuple or object in degrees).
 * @param options Cache location (`cache` or `dir`), layer filter, simplification,
 *   kept tags, and Overpass request options.
 */
export async function loadOsmBasemap(
  bbox: GeoBounds,
  options: LoadOsmBasemapOptions,
): Promise<WithAttribution<GeoJSONFeatureCollection>> {
  const resolved = resolveCacheLocation(options, 'basemap.json', 'loadOsmBasemap');
  const dataset = osmBasemapDataset(
    { ...options, bbox, cache: resolved.cache },
    { owner: 'loadOsmBasemap()', envelopeMeta: false },
  );
  return dataset();
}

/**
 * Load a cached OSM route relation, fetching it from Overpass and writing the cache when missing.
 *
 * The cache stores metadata with the route `relationId` and parser spec; requesting a
 * different relation refetches (or refreshes in the browser). Legacy route caches
 * without metadata are accepted after structural validation with a one-time warning.
 * The returned route includes an OSM `attribution` array for `f.attribution()`; its
 * `path` and station locations carry the same credits non-enumerably.
 *
 * @param relationId OSM relation id of the route.
 * @param options Cache location (`cache` or `dir`; default filename
 *   `route-<relationId>.json` under `dir`) and Overpass request options.
 */
export async function loadOsmRoute(
  relationId: number,
  options: OsmDataCacheOptions,
): Promise<WithAttribution<OsmRoute>> {
  const resolved = resolveCacheLocation(options, `route-${relationId}.json`, 'loadOsmRoute');
  const dataset = osmRouteDataset(
    { ...options, relation: relationId, cache: resolved.cache },
    { owner: 'loadOsmRoute()', envelopeMeta: false },
  );
  return dataset();
}

/** One named basemap request in `loadOsmBasemaps()`. */
export interface OsmBasemapRequest {
  /** Geographic bounds (tuple or object in degrees). */
  bbox: GeoBounds;
  /** Restrict the fetch to these layers (default all). */
  layers?: readonly OsmLayer[];
  /** Simplify geometry for drawing (default false). */
  simplify?: boolean | SimplifyBasemapOptions;
  /** Persist simplified geometry in the cache (default false). */
  persistSimplify?: boolean;
  /** Decimal places persisted for coordinates in new caches (default 5). */
  precision?: number;
  /** OSM tag keys kept on `properties.tags` (see `LoadOsmBasemapOptions.keepTags`). */
  keepTags?: readonly string[];
  /** Cache filename under the batch `dir` (default `<requestName>.json`). */
  file?: string;
}

/** Options for `loadOsmBasemaps()`. */
export interface LoadOsmBasemapsOptions extends OverpassRequestOptions {
  /** Cache directory URL, e.g. `dataDir(import.meta.url)`. */
  dir: string | URL;
  /** Refetch every basemap even when cached (default false). */
  refresh?: boolean;
}

/**
 * Load named OSM basemaps sequentially (predictable memory; no concurrency option) and
 * return them keyed by name. Each request caches under `dir` as `request.file` or
 * `<requestName>.json`.
 *
 * @param requests Named basemap requests.
 * @param options Cache directory, refresh flag, and Overpass request options.
 */
export async function loadOsmBasemaps<const R extends Record<string, OsmBasemapRequest>>(
  requests: R,
  options: LoadOsmBasemapsOptions,
): Promise<{ [K in keyof R]: WithAttribution<GeoJSONFeatureCollection> }> {
  const result = {} as { [K in keyof R]: WithAttribution<GeoJSONFeatureCollection> };
  for (const name of Object.keys(requests) as (keyof R & string)[]) {
    const request = requests[name]!;
    const { cache } = resolveCacheLocation(
      { dir: options.dir },
      request.file ?? `${name}.json`,
      'loadOsmBasemaps',
    );
    result[name] = await loadOsmBasemap(request.bbox, {
      ...options,
      refresh: options.refresh,
      cache,
      layers: request.layers,
      simplify: request.simplify,
      persistSimplify: request.persistSimplify,
      precision: request.precision,
      keepTags: request.keepTags,
    });
  }
  return result;
}

/** Options for `loadOsmRoutes()`. */
export interface LoadOsmRoutesOptions extends OverpassRequestOptions {
  /** Cache directory URL, e.g. `dataDir(import.meta.url)`; files are `route-<relationId>.json`. */
  dir: string | URL;
  /** Refetch every route even when cached (default false). */
  refresh?: boolean;
}

/**
 * Load named route relations and return them keyed by name (cache files are
 * `route-<relationId>.json` under `dir`).
 *
 * @param relations Relation ids keyed by caller name.
 * @param options Cache directory, refresh flag, and Overpass request options.
 */
export async function loadOsmRoutes<const R extends Record<string, number>>(
  relations: R,
  options: LoadOsmRoutesOptions,
): Promise<{ [K in keyof R]: WithAttribution<OsmRoute> }> {
  const result = {} as { [K in keyof R]: WithAttribution<OsmRoute> };
  for (const name of Object.keys(relations) as (keyof R & string)[]) {
    const relationId = relations[name]!;
    const { cache } = resolveCacheLocation(
      { dir: options.dir },
      `route-${relationId}.json`,
      'loadOsmRoutes',
    );
    result[name] = await loadOsmRoute(relationId, {
      ...options,
      refresh: options.refresh,
      cache,
    });
  }
  return result;
}
