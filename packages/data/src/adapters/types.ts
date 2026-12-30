/** @layout Adapter registry types: one adapter per dataset kind, shared by CLI and descriptors */

import type { Attribution } from '@video/renderer';

import type { CacheParams } from '../cache.ts';

export interface AdapterContext {
  endpoint?: string;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  retries?: number;
}

export interface Adapter {
  kind: string;
  slug: string;
  attribution: readonly Attribution[];
  validate: (data: unknown, params: CacheParams) => boolean;
  adapt: (params: CacheParams, ctx: AdapterContext) => Promise<unknown>;
}
