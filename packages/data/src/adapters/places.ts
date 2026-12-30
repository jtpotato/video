/** @layout Adapter: Natural Earth populated places (normalized city records) */

import { NATURAL_EARTH_ATTRIBUTION } from '../attribution.ts';
import type { CacheParams } from '../cache.ts';
import {
  DEFAULT_PLACES_RESOLUTION,
  fetchPlaces,
  isPlacesResolution,
  NATURAL_EARTH_PLACES_ENDPOINT,
} from '../places/fetch.ts';
import type { Adapter, AdapterContext } from './types.ts';
import { isPlacesData } from './validate.ts';

function resolutionOf(params: CacheParams) {
  return isPlacesResolution(params.resolution) ? params.resolution : DEFAULT_PLACES_RESOLUTION;
}

function placesValidate(data: unknown, params: CacheParams): boolean {
  return isPlacesData(data) && data.resolution === resolutionOf(params);
}

async function adaptPlaces(params: CacheParams, ctx: AdapterContext): Promise<unknown> {
  const endpoint =
    ctx.endpoint ??
    (typeof params.endpoint === 'string' ? params.endpoint : NATURAL_EARTH_PLACES_ENDPOINT);
  return fetchPlaces(resolutionOf(params), {
    endpoint,
    fetchImpl: ctx.fetchImpl,
    sleepImpl: ctx.sleepImpl,
    timeoutMs: ctx.timeoutMs,
    retries: ctx.retries,
  });
}

export const placesAdapter: Adapter = {
  kind: 'Populated places',
  slug: 'places',
  attribution: [NATURAL_EARTH_ATTRIBUTION],
  validate: placesValidate,
  adapt: adaptPlaces,
};
