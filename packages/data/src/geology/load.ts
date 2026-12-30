/**
 * @layout Cached KIGAM geology loader with attribution
 */

import type { GeoBounds } from '@video/renderer';

import {
  attachAttribution,
  KIGAM_ATTRIBUTION,
  type WithAttribution,
  withAttribution,
} from '../attribution.ts';
import { type BBoxTuple, validatedBBox } from '../bounds.ts';
import {
  type CacheOptions,
  type CacheParams,
  loadCachedJson,
  resolveCacheLocation,
} from '../cache.ts';
import {
  DEFAULT_GEOLOGY_SIMPLIFY_METRES,
  fetchKigamGeology,
  GEOLOGY_SPEC_VERSION,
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

function geologyParams(bbox: BBoxTuple, options: LoadGeologyOptions): CacheParams {
  return {
    bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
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
 * (CC BY-NC); `lithology` and `faults` carry the same credits non-enumerably.
 *
 * @param bbox Geographic bounds (tuple or object in degrees).
 * @param options Cache location (`cache` or `dir`; default filename `geology.json`) and
 *   KIGAM fetch options.
 */
export async function loadGeology(
  bbox: GeoBounds,
  options: LoadGeologyOptions,
): Promise<WithAttribution<GeologyData>> {
  const box = validatedBBox(bbox, 'loadGeology()');
  const validate = combineValidate(isGeologyData, options.validate);
  const resolved = resolveCacheLocation(options, 'geology.json', 'loadGeology');
  const data = await loadCachedJson<GeologyData>(
    'KIGAM geology',
    {
      ...resolved,
      params: geologyParams(box, options),
      validate,
      validateLegacy: validate,
    },
    () => fetchKigamGeology(box, fetchOptions(options)),
  );
  const credits = [{ ...KIGAM_ATTRIBUTION }];
  attachAttribution(data.lithology, credits);
  attachAttribution(data.faults, credits);
  return withAttribution(data, credits);
}
