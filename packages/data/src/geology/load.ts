/**
 * @layout Cached KIGAM geology loader with attribution
 */

import { KIGAM_ATTRIBUTION, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, type CacheParams, loadCachedJson } from '../cache.ts';
import {
  DEFAULT_GEOLOGY_SIMPLIFY_METRES,
  fetchKigamGeology,
  GEOLOGY_SPEC_VERSION,
  type GeologyBBox,
  type GeologyData,
  KIGAM_WFS_ENDPOINT,
  type KigamFetchOptions,
} from './fetch.ts';

/** Options for `loadGeology()`. */
export interface LoadGeologyOptions extends CacheOptions, KigamFetchOptions {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFeatureCollection(value: unknown): boolean {
  return isRecord(value) && value.type === 'FeatureCollection' && Array.isArray(value.features);
}

function isGeologyData(data: unknown): data is GeologyData {
  return isRecord(data) && isFeatureCollection(data.lithology) && isFeatureCollection(data.faults);
}

function combineValidate(
  required: (data: unknown) => boolean,
  extra?: (data: unknown) => boolean,
): (data: unknown) => boolean {
  return (data) => required(data) && (extra ? extra(data) : true);
}

function geologyParams(bbox: GeologyBBox, options: LoadGeologyOptions): CacheParams {
  return {
    bbox: [...bbox],
    simplifyMetres: options.simplifyMetres ?? DEFAULT_GEOLOGY_SIMPLIFY_METRES,
    endpoint: options.endpoint ?? KIGAM_WFS_ENDPOINT,
    spec: GEOLOGY_SPEC_VERSION,
  };
}

function fetchOptions(options: LoadGeologyOptions): KigamFetchOptions {
  return {
    simplifyMetres: options.simplifyMetres,
    endpoint: options.endpoint,
    fetchImpl: options.fetchImpl,
  };
}

/**
 * Load cached KIGAM 1:50,000 geology (lithology polygons + fault lines), fetching from
 * the Geo Big Data Open Platform WFS and writing the cache when missing.
 *
 * The cache stores metadata with the bbox, simplification tolerance, endpoint, and
 * output spec; requesting different parameters refetches (or refreshes in the browser).
 * Legacy geology caches without metadata are accepted after structural validation with a
 * one-time warning. Returns the geology data with an `attribution` list crediting KIGAM
 * (CC BY-NC).
 *
 * @param bbox Geographic bounds `[west, south, east, north]` in degrees.
 * @param options Cache location and KIGAM fetch options.
 */
export async function loadGeology(
  bbox: GeologyBBox,
  options: LoadGeologyOptions,
): Promise<WithAttribution<GeologyData>> {
  const validate = combineValidate(isGeologyData, options.validate);
  const data = await loadCachedJson<GeologyData>(
    'KIGAM geology',
    {
      cache: options.cache,
      url: options.url,
      refresh: options.refresh,
      label: options.label,
      params: geologyParams(bbox, options),
      validate,
      validateLegacy: validate,
    },
    () => fetchKigamGeology(bbox, fetchOptions(options)),
  );
  return withAttribution(data, [KIGAM_ATTRIBUTION]);
}
