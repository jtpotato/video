/** @layout Adapter: USGS earthquake feeds to compact time-sorted quake rows */

import type { GeoBounds } from '@video/renderer';

import { USGS_ATTRIBUTION } from '../attribution.ts';
import type { CacheParams } from '../cache.ts';
import {
  earthquakeMinMagnitude,
  type EarthquakeQueryOptions,
  earthquakeWindow,
  fetchUsgsEarthquakes,
} from '../earthquakes.ts';
import type { Adapter, AdapterContext } from './types.ts';
import { isEarthquakeRows, isRecord } from './validate.ts';

function paramsOptions(params: CacheParams): EarthquakeQueryOptions {
  const options: EarthquakeQueryOptions = {
    minMagnitude: earthquakeMinMagnitude(
      typeof params.minMagnitude === 'number' ? params.minMagnitude : undefined,
    ),
  };
  if (typeof params.window === 'string') {
    options.window = earthquakeWindow(params.window);
  }
  if (typeof params.start === 'string') {
    options.start = params.start;
  }
  if (typeof params.end === 'string') {
    options.end = params.end;
  }
  if (Array.isArray(params.bbox)) {
    options.bbox = params.bbox as unknown as GeoBounds;
  }
  return options;
}

function contextOptions(
  options: EarthquakeQueryOptions,
  ctx: AdapterContext,
): EarthquakeQueryOptions {
  const merged: EarthquakeQueryOptions = { ...options };
  if (ctx.endpoint !== undefined) {
    merged.endpoint = ctx.endpoint;
  }
  if (ctx.fetchImpl !== undefined) {
    merged.fetchImpl = ctx.fetchImpl;
  }
  if (ctx.timeoutMs !== undefined) {
    merged.timeoutMs = ctx.timeoutMs;
  }
  if (ctx.retries !== undefined) {
    merged.retries = ctx.retries;
  }
  return merged;
}

async function adaptEarthquakes(params: CacheParams, ctx: AdapterContext): Promise<unknown> {
  if (!isRecord(params)) {
    throw new Error('earthquakes adapter requires query params');
  }
  return fetchUsgsEarthquakes(contextOptions(paramsOptions(params), ctx));
}

export const earthquakesAdapter: Adapter = {
  kind: 'earthquakes',
  slug: 'earthquakes',
  attribution: [USGS_ATTRIBUTION],
  validate: (data) => isEarthquakeRows(data),
  adapt: adaptEarthquakes,
};
