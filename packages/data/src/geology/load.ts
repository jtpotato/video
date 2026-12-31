/** @layout Cached KIGAM geology loader with attribution (legacy wrapper over datasets) */

import type { GeoBounds } from '@video/renderer';

import type { WithAttribution } from '../attribution.ts';
import { type CacheOptions, resolveCacheLocation } from '../cache.ts';
import { geologyDataset } from '../dataset.ts';
import type { GeologyData, KigamFetchOptions } from './fetch.ts';

export interface LoadGeologyOptions extends CacheOptions, KigamFetchOptions {}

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
