/** @layout Adapter: KIGAM 1:50,000 geology (lithology polygons and fault lines) */

import { KIGAM_ATTRIBUTION } from '../attribution.ts';
import type { CacheParams } from '../cache.ts';
import {
  DEFAULT_GEOLOGY_SIMPLIFY_METRES,
  fetchKigamGeology,
  KIGAM_WFS_ENDPOINT,
} from '../geology/fetch.ts';
import type { Adapter, AdapterContext } from './types.ts';
import { isBbox, isGeologyData } from './validate.ts';

async function adaptGeology(params: CacheParams, ctx: AdapterContext): Promise<unknown> {
  if (!isBbox(params.bbox)) {
    throw new Error('geology adapter requires a bbox param');
  }
  return fetchKigamGeology(params.bbox, {
    simplifyMetres:
      typeof params.simplifyMetres === 'number'
        ? params.simplifyMetres
        : DEFAULT_GEOLOGY_SIMPLIFY_METRES,
    endpoint:
      ctx.endpoint ?? (typeof params.endpoint === 'string' ? params.endpoint : KIGAM_WFS_ENDPOINT),
    fetchImpl: ctx.fetchImpl,
  });
}

export const geologyAdapter: Adapter = {
  kind: 'KIGAM geology',
  slug: 'geology',
  attribution: [KIGAM_ATTRIBUTION],
  validate: (data) => isGeologyData(data),
  adapt: adaptGeology,
};
