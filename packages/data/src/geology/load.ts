/**
 * @layout Cached KIGAM geology loader with attribution
 */

import { type Attribution, type WithAttribution, withAttribution } from '../attribution.ts';
import { type CacheOptions, loadCachedJson } from '../cache.ts';
import {
  fetchKigamGeology,
  type GeologyBBox,
  type GeologyData,
  type KigamFetchOptions,
} from './fetch.ts';

/** Credit for KIGAM's 1:50,000 digital geologic map (CC BY-NC — non-commercial). */
export const KIGAM_ATTRIBUTION: Attribution = {
  text: 'Geology: KIGAM 1:50,000 digital geologic map (Geo Big Data Open Platform)',
  url: 'https://data.kigam.re.kr/',
  licence: 'CC BY-NC',
};

/** Options for `loadGeology()`. */
export interface LoadGeologyOptions extends CacheOptions, KigamFetchOptions {}

function cacheOptions(options: LoadGeologyOptions): CacheOptions {
  return {
    cache: options.cache,
    url: options.url,
    refresh: options.refresh,
    label: options.label,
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
 * Returns the geology data with an `attribution` list crediting KIGAM (CC BY-NC).
 *
 * @param bbox Geographic bounds `[west, south, east, north]` in degrees.
 * @param options Cache location and KIGAM fetch options.
 */
export async function loadGeology(
  bbox: GeologyBBox,
  options: LoadGeologyOptions,
): Promise<WithAttribution<GeologyData>> {
  const data = await loadCachedJson('KIGAM geology', cacheOptions(options), () =>
    fetchKigamGeology(bbox, fetchOptions(options)),
  );
  return withAttribution(data, [KIGAM_ATTRIBUTION]);
}
