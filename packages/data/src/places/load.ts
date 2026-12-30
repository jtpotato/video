/** @layout Cached Natural Earth populated places loader with attribution (legacy wrapper over datasets) */

import type { WithAttribution } from '../attribution.ts';
import { type CacheOptions, resolveCacheLocation } from '../cache.ts';
import { placesDataset } from '../dataset.ts';
import type { PlacesData, PlacesFetchOptions, PlacesResolution } from './fetch.ts';

export interface LoadPlacesOptions extends CacheOptions, PlacesFetchOptions {
  resolution?: PlacesResolution;
  minPopulation?: number;
  maxPlaces?: number;
}

export async function loadPlaces(
  options: LoadPlacesOptions = {},
): Promise<WithAttribution<PlacesData>> {
  const resolved = resolveCacheLocation(options, 'places.json', 'loadPlaces');
  return placesDataset(
    { ...options, cache: resolved.cache },
    { owner: 'loadPlaces()', envelopeMeta: false },
  )();
}
