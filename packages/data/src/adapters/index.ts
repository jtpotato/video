/** @layout Adapter registry: one entry per dataset kind (add a kind here plus one file) */

import { gibsRasterAdapter } from '../raster/adapter.ts';
import { earthquakesAdapter } from './earthquakes.ts';
import { geologyAdapter } from './geology.ts';
import { osmBasemapAdapter } from './osm-basemap.ts';
import { osmRouteAdapter } from './osm-route.ts';
import { owidAdapter } from './owid.ts';
import { placesAdapter } from './places.ts';
import { terrainAdapter } from './terrain.ts';
import type { Adapter } from './types.ts';

export type { Adapter, AdapterContext } from './types.ts';
export { RateLimitError, rateLimitedFetch } from './rate-limit.ts';
export type { RateLimitedFetchOptions, RateLimitWaitEvent } from './rate-limit.ts';
export {
  cacheToPath,
  dataFetchHint,
  mainCheckoutDataDir,
  projectCommandArg,
  projectDirFromCache,
  projectDirFromEntry,
} from './hints.ts';

export const ADAPTERS: Record<string, Adapter> = {
  [osmBasemapAdapter.kind]: osmBasemapAdapter,
  [osmRouteAdapter.kind]: osmRouteAdapter,
  [terrainAdapter.kind]: terrainAdapter,
  [geologyAdapter.kind]: geologyAdapter,
  [owidAdapter.kind]: owidAdapter,
  [placesAdapter.kind]: placesAdapter,
  [earthquakesAdapter.kind]: earthquakesAdapter,
  [gibsRasterAdapter.kind]: gibsRasterAdapter,
};

export function adapterFor(kind: string): Adapter | undefined {
  return ADAPTERS[kind];
}

export function registerAdapter(adapter: Adapter): void {
  ADAPTERS[adapter.kind] = adapter;
}

export function listAdapters(): Adapter[] {
  return Object.values(ADAPTERS);
}
