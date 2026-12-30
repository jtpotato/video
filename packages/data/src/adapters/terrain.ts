/** @layout Adapter: terrain height grid from Mapzen/AWS terrarium tiles */

import { TERRAIN_ATTRIBUTION } from '../attribution.ts';
import type { CacheParams } from '../cache.ts';
import { fetchTerrainGrid, TERRARIUM_TILE_URL } from '../terrain/fetch.ts';
import type { Adapter, AdapterContext } from './types.ts';
import { isBbox, isTerrainGridData, sameBbox } from './validate.ts';

function terrainValidate(data: unknown, params: CacheParams): boolean {
  if (!isTerrainGridData(data) || !isBbox(params.bbox) || !sameBbox(data.bbox, params.bbox)) {
    return false;
  }
  if (typeof params.cols === 'number' && data.cols !== params.cols) {
    return false;
  }
  if (typeof params.rows === 'number' && data.rows !== params.rows) {
    return false;
  }
  return true;
}

async function adaptTerrain(params: CacheParams, ctx: AdapterContext): Promise<unknown> {
  if (!isBbox(params.bbox)) {
    throw new Error('terrain adapter requires a bbox param');
  }
  return fetchTerrainGrid(params.bbox, {
    zoom: typeof params.zoom === 'number' ? params.zoom : undefined,
    size: typeof params.size === 'number' ? params.size : undefined,
    cols: typeof params.cols === 'number' ? params.cols : undefined,
    rows: typeof params.rows === 'number' ? params.rows : undefined,
    tileUrl: typeof params.tileUrl === 'string' ? params.tileUrl : TERRARIUM_TILE_URL,
    fetchImpl: ctx.fetchImpl,
  });
}

export const terrainAdapter: Adapter = {
  kind: 'terrain grid',
  slug: 'terrain',
  attribution: [TERRAIN_ATTRIBUTION],
  validate: terrainValidate,
  adapt: adaptTerrain,
};
