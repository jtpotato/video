/** @layout Adapter: Our World in Data grapher CSV to typed rows */

import { OWID_ATTRIBUTION } from '../attribution.ts';
import type { CacheParams } from '../cache.ts';
import { fetchOwid, OWID_KIND, type OwidRequest } from '../owid.ts';
import type { Adapter, AdapterContext } from './types.ts';
import { isOwidData } from './validate.ts';

function requestFromParams(params: CacheParams): OwidRequest {
  const request: OwidRequest = { chart: typeof params.chart === 'string' ? params.chart : '' };
  if (Array.isArray(params.entities)) {
    request.entities = params.entities.filter(
      (value): value is string => typeof value === 'string',
    );
  }
  if (typeof params.since === 'number') {
    request.since = params.since;
  }
  if (typeof params.until === 'number') {
    request.until = params.until;
  }
  return request;
}

async function adaptOwidParams(params: CacheParams, ctx: AdapterContext): Promise<unknown> {
  return fetchOwid(requestFromParams(params), {
    endpoint: ctx.endpoint,
    fetchImpl: ctx.fetchImpl,
    timeoutMs: ctx.timeoutMs,
    retries: ctx.retries,
  });
}

export const owidAdapter: Adapter = {
  kind: OWID_KIND,
  slug: 'owid',
  attribution: [OWID_ATTRIBUTION],
  validate: (data, params) => isOwidData(data) && data.chart === params.chart,
  adapt: adaptOwidParams,
};
