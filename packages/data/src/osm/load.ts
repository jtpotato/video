/**
 * @layout Auto-fetching cached OSM basemap and route loader
 *
 * Reads a cached JSON file when present, otherwise fetches from Overpass, writes
 * the cache, and returns renderer-compatible GeoJSON or route data.
 */

import {
  type GeoJSONFeatureCollection,
  type GeoJSONGeometry,
  type LonLat,
  OSM_LAYERS,
  type OsmLayer,
  simplifyBasemap,
  type SimplifyBasemapOptions,
} from '@video/renderer';

import { OSM_ATTRIBUTION, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, type CacheParams, type FetchHint, loadCachedJson } from '../cache.ts';
import {
  fetchOsm,
  fetchOsmRoute,
  OSM_ROUTE_SPEC_VERSION,
  osmBasemapSpec,
  type OsmBBox,
  type OsmRoute,
  type OverpassRequestOptions,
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
  bbox: OsmBBox;
  layers: readonly OsmLayer[];
  spec: string;
  simplify?: Required<SimplifyBasemapOptions>;
  precision: number;
}

function basemapParams(request: BasemapRequest): CacheParams {
  const params: CacheParams = {
    bbox: [...request.bbox],
    layers: [...request.layers],
    spec: request.spec,
    precision: request.precision,
  };
  if (request.simplify) {
    params.simplify = request.simplify;
  }
  return params;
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

async function fetchBasemap(
  bbox: OsmBBox,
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
 * @param bbox Geographic bounds `[west, south, east, north]` in degrees.
 * @param options Cache location, layer filter, simplification, and Overpass request options.
 */
export async function loadOsmBasemap(
  bbox: OsmBBox,
  options: LoadOsmBasemapOptions,
): Promise<WithAttribution<GeoJSONFeatureCollection>> {
  const layers = options.layers ?? OSM_LAYERS;
  const spec = osmBasemapSpec(layers);
  const simplify = resolveSimplify(options.simplify);
  if (options.persistSimplify && !simplify) {
    throw new Error('loadOsmBasemap: persistSimplify requires simplify');
  }
  const request: BasemapRequest = {
    bbox,
    layers,
    spec,
    simplify: options.persistSimplify ? simplify : undefined,
    precision: resolvePrecision(options.precision),
  };
  const data = await loadCachedJson<GeoJSONFeatureCollection>(
    'OSM basemap',
    {
      ...options,
      params: basemapParams(request),
      validate: combineValidate(isFeatureCollectionData, options.validate),
      validateLegacy: combineValidate(matchesSpec(spec), options.validate),
    },
    (hint) => fetchBasemap(bbox, request, options, hint),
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
 * The returned route includes an OSM `attribution` array for `f.attribution()`.
 *
 * @param relationId OSM relation id of the route.
 * @param options Cache location and Overpass request options.
 */
export async function loadOsmRoute(
  relationId: number,
  options: OsmDataCacheOptions,
): Promise<WithAttribution<OsmRoute>> {
  const route = await loadCachedJson<OsmRoute>(
    'OSM route',
    {
      ...options,
      params: { relationId, spec: OSM_ROUTE_SPEC_VERSION },
      validate: combineValidate(isOsmRouteData, options.validate),
      validateLegacy: combineValidate(isOsmRouteData, options.validate),
    },
    (hint) => fetchOsmRoute(relationId, fetchRequestOptions(options, hint)),
  );
  return withAttribution(route, [{ ...OSM_ATTRIBUTION }]);
}
