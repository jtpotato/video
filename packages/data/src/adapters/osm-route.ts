/** @layout Adapter: OSM route (Overpass relation to ordered path, stations, and metadata) */

import { OSM_ATTRIBUTION } from '../attribution.ts';
import type { CacheParams } from '../cache.ts';
import { fetchOsmRoute } from '../osm/fetch.ts';
import type { Adapter, AdapterContext } from './types.ts';
import { isOsmRouteData } from './validate.ts';

function relationIdOf(params: CacheParams): number {
  const relationId = params.relationId;
  if (typeof relationId !== 'number' || !Number.isInteger(relationId) || relationId <= 0) {
    throw new Error('OSM route adapter requires a positive relationId param');
  }
  return relationId;
}

async function adaptRoute(params: CacheParams, ctx: AdapterContext): Promise<unknown> {
  return fetchOsmRoute(relationIdOf(params), {
    endpoint: ctx.endpoint,
    timeoutMs: ctx.timeoutMs,
    retries: ctx.retries,
    fetchImpl: ctx.fetchImpl,
    sleepImpl: ctx.sleepImpl,
  });
}

export const osmRouteAdapter: Adapter = {
  kind: 'OSM route',
  slug: 'osm-route',
  attribution: [OSM_ATTRIBUTION],
  validate: (data) => isOsmRouteData(data),
  adapt: adaptRoute,
};
