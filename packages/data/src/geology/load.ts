/**
 * @layout Cached KIGAM geology loader with attribution (legacy wrapper over datasets)
 */

import type { GeoBounds } from '@video/renderer';

import type { WithAttribution } from '../attribution.ts';
import { type CacheOptions, resolveCacheLocation } from '../cache.ts';
import { geologyDataset } from '../dataset.ts';
import type { GeologyData, KigamFetchOptions } from './fetch.ts';

/** Options for `loadGeology()`. */
export interface LoadGeologyOptions extends CacheOptions, KigamFetchOptions {}

/**
 * Load cached KIGAM 1:50,000 geology (lithology polygons + fault lines), fetching from
 * the Geo Big Data Open Platform WFS and writing the cache when missing.
 *
 * The cache stores metadata with the bbox, simplification tolerance, endpoint, and
 * output spec; requesting different parameters refetches (or refreshes in the browser).
 * Legacy geology caches without metadata are accepted after structural validation with a
 * one-time warning. Returns the geology data with an `attribution` list crediting KIGAM
 * (CC BY-NC); `lithology` and `faults` carry the same credits non-enumerably, and
 * provenance is readable with `provenanceOf()`. Default cache filename under `dir` is
 * `geology.json`; new code can use `datasets(import.meta.url).geology(...)` for auto
 * cache names.
 *
 * @param bbox Geographic bounds (tuple or object in degrees).
 * @param options Cache location (`cache` or `dir`; default filename `geology.json`) and
 *   KIGAM fetch options.
 */
export async function loadGeology(
  bbox: GeoBounds,
  options: LoadGeologyOptions,
): Promise<WithAttribution<GeologyData>> {
  const resolved = resolveCacheLocation(options, 'geology.json', 'loadGeology');
  const dataset = geologyDataset(
    { ...options, bbox, cache: resolved.cache },
    { owner: 'loadGeology()', envelopeMeta: false },
  );
  return dataset();
}
