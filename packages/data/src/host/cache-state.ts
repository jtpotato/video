/** @layout Inspect and write adapted dataset caches for the data CLI */

import { existsSync, readFileSync, statSync } from 'node:fs';

import { dataCacheReadPaths, writeDataCache } from '@video/renderer/data-store';

import { cacheToPath } from '../adapters/hints.ts';
import { isRecord } from '../adapters/validate.ts';
import {
  CACHE_FORMAT,
  type CacheMetadata,
  type CacheParams,
  createCacheEnvelope,
  stableStringify,
} from '../cache.ts';
import type { DatasetManifestEntry, DatasetMeta } from '../dataset.ts';

export interface CacheInspection {
  state: 'missing' | 'cached' | 'stale';
  bytes?: number;
  reason?: string;
  metadata?: CacheMetadata;
  location?: 'worktree' | 'store';
  path?: string;
}

export function cachePathOf(entry: DatasetManifestEntry): string | undefined {
  return cacheToPath(entry.cache as string | URL | undefined);
}

function envelopeProblem(
  raw: Record<string, unknown>,
  meta: DatasetMeta,
): { reason?: string; metadata?: CacheMetadata } {
  const cache = raw.cache as Record<string, unknown>;
  if (cache.kind !== meta.kind) {
    return { reason: `kind "${String(cache.kind)}" does not match "${meta.kind}"` };
  }
  if (stableStringify(cache.params ?? {}) !== stableStringify(meta.params)) {
    return { reason: 'request params changed' };
  }
  if (typeof cache.specVersion === 'number' && cache.specVersion !== meta.version) {
    return { reason: `spec version ${cache.specVersion} (expected ${meta.version})` };
  }
  if (!meta.validate(raw.data)) {
    return { reason: 'cached data failed validation' };
  }
  return { metadata: raw.cache as unknown as CacheMetadata };
}

function readJsonFile(path: string): { raw?: unknown; error?: string } {
  try {
    return { raw: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function isEnvelope(raw: unknown): raw is { cache: Record<string, unknown>; data: unknown } {
  return isRecord(raw) && isRecord(raw.cache) && raw.cache.format === CACHE_FORMAT && 'data' in raw;
}

function inspectParsed(raw: unknown, meta: DatasetMeta, bytes: number): CacheInspection {
  if (isEnvelope(raw)) {
    const problem = envelopeProblem(raw, meta);
    return problem.reason
      ? { state: 'stale', bytes, reason: problem.reason }
      : { state: 'cached', bytes, metadata: problem.metadata };
  }
  if (!meta.validate(raw)) {
    return { state: 'stale', bytes, reason: 'cached data failed validation' };
  }
  return { state: 'cached', bytes };
}

function inspectFile(path: string, meta: DatasetMeta): CacheInspection {
  const bytes = statSync(path).size;
  const { raw, error } = readJsonFile(path);
  if (error !== undefined) {
    return { state: 'stale', bytes, reason: 'invalid JSON' };
  }
  return inspectParsed(raw, meta, bytes);
}

export function inspectCacheFile(path: string, meta: DatasetMeta): CacheInspection {
  return inspectFile(path, meta);
}

export function inspectCache(path: string | undefined, meta: DatasetMeta): CacheInspection {
  if (!path) {
    return { state: 'missing' };
  }
  const candidates = dataCacheReadPaths(path);
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index]!;
    if (!existsSync(candidate)) {
      continue;
    }
    const location = index === 0 ? 'worktree' : 'store';
    return { ...inspectFile(candidate, meta), location, path: candidate };
  }
  return { state: 'missing' };
}

export function writeCache(path: string, meta: DatasetMeta, data: unknown): number {
  const json = JSON.stringify(data);
  const bytes = new TextEncoder().encode(json).length;
  const envelope = createCacheEnvelope(meta.kind, meta.params as CacheParams, data, {
    fetchedAt: new Date().toISOString(),
    source: meta.source,
    bytes,
    specVersion: meta.version,
  });
  writeDataCache(path, JSON.stringify(envelope));
  return bytes;
}

export function byteSize(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
