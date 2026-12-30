/**
 * @layout Auto-fetching cached OSM basemap and route loader
 *
 * Reads a cached JSON file when present, otherwise fetches from Overpass, writes
 * the cache, and returns renderer-compatible GeoJSON or route data.
 */

import {
  type GeoBounds,
  type GeoJSONFeatureCollection,
  type GeoJSONGeometry,
  type LonLat,
  OSM_LAYERS,
  type OsmLayer,
  simplifyBasemap,
  type SimplifyBasemapOptions,
} from '@video/renderer';

import {
  attachAttribution,
  OSM_ATTRIBUTION,
  type WithAttribution,
  withAttribution,
} from '../attribution.ts';
import { type BBoxTuple, osmBBox } from '../bounds.ts';
import {
  type CacheOptions,
  type FetchHint,
  loadCachedJson,
  resolveCacheLocation,
} from '../cache.ts';
import {
  basemapCacheParams,
  fetchOsm,
  fetchOsmRoute,
  osmBasemapSpec,
  type OsmRoute,
  type OverpassRequestOptions,
  routeCacheParams,
} from './fetch.ts';

const DEFAULT_PRECISION = 5;
const DEFAULT_SIMPLIFY_TOLERANCE = 0.00005;
const DEFAULT_SIMPLIFY_MIN_BUILDING_SIZE = 0.0001;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFeatureCollectionData(data: unknown): data is GeoJSONFeatureCollection {
  return isRecord(data) && data.type === 'FeatureCollection' && Array.isArray(data.features);
}

function combineValidate(
  required: (data: unknown) => boolean,
  extra?: (data: unknown) => boolean,
): (data: unknown) => boolean {
  return (data) => required(data) && (extra ? extra(data) : true);
}

function matchesSpec(spec: string, extra?: (data: unknown) => boolean): (data: unknown) => boolean {
  return (data) =>
    isRecord(data) &&
    data.osmSpec === spec &&
    isFeatureCollectionData(data) &&
    (!extra || extra(data));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isLonLatData(value: unknown): value is LonLat {
  return Array.isArray(value) && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);
}

function isRouteStationData(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (typeof value.name !== 'string' || !isLonLatData(value.location)) {
    return false;
  }
  return value.code === undefined || typeof value.code === 'string';
}

function isOsmRouteData(data: unknown): data is OsmRoute {
  if (!isRecord(data) || typeof data.name !== 'string' || typeof data.ref !== 'string') {
    return false;
  }
  if (!Array.isArray(data.path) || !data.path.every(isLonLatData)) {
    return false;
  }
  return Array.isArray(data.stations) && data.stations.every(isRouteStationData);
}

function validateSimplifyValue(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`OSM basemap simplify.${name} must be a non-negative number, got "${value}"`);
  }
  return value;
}

function resolveSimplify(
  value: boolean | SimplifyBasemapOptions | undefined,
): Required<SimplifyBasemapOptions> | undefined {
  if (!value) {
    return undefined;
  }
  const options = value === true ? {} : value;
  return {
    tolerance: validateSimplifyValue('tolerance', options.tolerance ?? DEFAULT_SIMPLIFY_TOLERANCE),
    minBuildingSize: validateSimplifyValue(
      'minBuildingSize',
      options.minBuildingSize ?? DEFAULT_SIMPLIFY_MIN_BUILDING_SIZE,
    ),
  };
}

function resolvePrecision(value: number | undefined): number {
  const precision = value ?? DEFAULT_PRECISION;
  if (!Number.isInteger(precision) || precision < 0 || precision > 10) {
    throw new Error(`OSM basemap precision must be an integer between 0 and 10, got "${value}"`);
  }
  return precision;
}

function roundCoord(value: number, precision: number): number {
  if (precision === 0) {
    return value;
  }
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function quantizeCoordinates(value: unknown, precision: number): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  if (typeof value[0] === 'number') {
    return value.map((part) => (typeof part === 'number' ? roundCoord(part, precision) : part));
  }
  return value.map((child) => quantizeCoordinates(child, precision));
}

function quantizeGeometry(geometry: GeoJSONGeometry, precision: number): GeoJSONGeometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      ...geometry,
      geometries: geometry.geometries.map((child) => quantizeGeometry(child, precision)),
    };
  }
  return {
    ...geometry,
    coordinates: quantizeCoordinates(geometry.coordinates, precision),
  } as GeoJSONGeometry;
}

function quantizeBasemap(
  data: GeoJSONFeatureCollection,
  precision: number,
): GeoJSONFeatureCollection {
  if (precision === 0) {
    return data;
  }
  return {
    ...data,
    features: data.features.map((feature) =>
      feature.geometry
        ? { ...feature, geometry: quantizeGeometry(feature.geometry, precision) }
        : feature,
    ),
  };
}

interface BasemapRequest {
  bbox: BBoxTuple;
  layers: readonly OsmLayer[];
  spec: string;
  simplify?: Required<SimplifyBasemapOptions>;
  precision: number;
}

function prepareFreshBasemap(
  data: GeoJSONFeatureCollection,
  request: BasemapRequest,
): GeoJSONFeatureCollection {
  const simplified = request.simplify ? simplifyBasemap(data, request.simplify) : data;
  return quantizeBasemap(simplified, request.precision);
}

function isLegacyBasemap(data: unknown): boolean {
  return isRecord(data) && typeof data.osmSpec === 'string';
}

function simplifyLoadedBasemap(
  data: GeoJSONFeatureCollection,
  simplify: Required<SimplifyBasemapOptions> | undefined,
  persisted: boolean,
): GeoJSONFeatureCollection {
  if (!simplify) {
    return data;
  }
  if (persisted && !isLegacyBasemap(data)) {
    return data;
  }
  return simplifyBasemap(data, simplify);
}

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
}

function fetchRequestOptions(
  options: OsmDataCacheOptions,
  hint: FetchHint,
): OverpassRequestOptions {
  const request = requestOptions(options);
  return hint.cached ? { ...request, retries: 0 } : request;
}

function requestOptions(options: OverpassRequestOptions): OverpassRequestOptions {
  return {
    endpoint: options.endpoint,
    timeoutMs: options.timeoutMs,
    retries: options.retries,
    retryDelayMs: options.retryDelayMs,
    fetchImpl: options.fetchImpl,
    sleepImpl: options.sleepImpl,
  };
}

async function fetchBasemap(
  bbox: BBoxTuple,
  request: BasemapRequest,
  options: OsmDataCacheOptions,
  hint: FetchHint,
): Promise<GeoJSONFeatureCollection> {
  const data = await fetchOsm(bbox, {
    ...fetchRequestOptions(options, hint),
    layers: request.layers,
  });
  return prepareFreshBasemap(data, request);
}

/**
 * Load a cached OSM basemap, fetching it from Overpass and writing the cache when missing.
 *
 * The cache stores metadata with the bbox, layer set, fetch spec, persisted
 * simplification, and coordinate precision; requesting different parameters refetches
 * (or refreshes in the browser). Legacy caches without metadata are accepted after
 * spec validation with a one-time warning. The returned FeatureCollection includes an
 * OSM `attribution` array for `f.attribution()`.
 *
 * @param bbox Geographic bounds (tuple or object in degrees).
 * @param options Cache location (`cache` or `dir`), layer filter, simplification, and
 *   Overpass request options.
 */
export async function loadOsmBasemap(
  bbox: GeoBounds,
  options: LoadOsmBasemapOptions,
): Promise<WithAttribution<GeoJSONFeatureCollection>> {
  const box = osmBBox(bbox, 'loadOsmBasemap()');
  const layers = options.layers ?? OSM_LAYERS;
  const spec = osmBasemapSpec(layers);
  const simplify = resolveSimplify(options.simplify);
  if (options.persistSimplify && !simplify) {
    throw new Error('loadOsmBasemap: persistSimplify requires simplify');
  }
  const precision = resolvePrecision(options.precision);
  const request: BasemapRequest = {
    bbox: box,
    layers,
    spec,
    simplify: options.persistSimplify ? simplify : undefined,
    precision,
  };
  const resolved = resolveCacheLocation(options, 'basemap.json', 'loadOsmBasemap');
  const data = await loadCachedJson<GeoJSONFeatureCollection>(
    'OSM basemap',
    {
      ...resolved,
      params: basemapCacheParams(box, layers, request.simplify, precision),
      validate: combineValidate(isFeatureCollectionData, options.validate),
      validateLegacy: combineValidate(matchesSpec(spec), options.validate),
    },
    (hint) => fetchBasemap(box, request, options, hint),
  );
  const result = simplifyLoadedBasemap(data, simplify, request.simplify !== undefined);
  return withAttribution(result, [{ ...OSM_ATTRIBUTION }]);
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
  const route = await loadCachedJson<OsmRoute>(
    'OSM route',
    {
      ...resolved,
      params: routeCacheParams(relationId),
      validate: combineValidate(isOsmRouteData, options.validate),
      validateLegacy: combineValidate(isOsmRouteData, options.validate),
    },
    (hint) => fetchOsmRoute(relationId, fetchRequestOptions(options, hint)),
  );
  const credits = [{ ...OSM_ATTRIBUTION }];
  attachAttribution(route.path, credits);
  for (const station of route.stations) {
    attachAttribution(station.location, credits);
  }
  return withAttribution(route, credits);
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
  const base = requestOptions(options);
  const result = {} as { [K in keyof R]: WithAttribution<GeoJSONFeatureCollection> };
  for (const name of Object.keys(requests) as (keyof R & string)[]) {
    const request = requests[name]!;
    const { cache } = resolveCacheLocation(
      { dir: options.dir },
      request.file ?? `${name}.json`,
      'loadOsmBasemaps',
    );
    result[name] = await loadOsmBasemap(request.bbox, {
      ...base,
      refresh: options.refresh,
      cache,
      layers: request.layers,
      simplify: request.simplify,
      persistSimplify: request.persistSimplify,
      precision: request.precision,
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
  const base = requestOptions(options);
  const result = {} as { [K in keyof R]: WithAttribution<OsmRoute> };
  for (const name of Object.keys(relations) as (keyof R & string)[]) {
    const relationId = relations[name]!;
    const { cache } = resolveCacheLocation(
      { dir: options.dir },
      `route-${relationId}.json`,
      'loadOsmRoutes',
    );
    result[name] = await loadOsmRoute(relationId, {
      ...base,
      refresh: options.refresh,
      cache,
    });
  }
  return result;
}
