/** @layout Auto-fetching cached OSM data loader for basemaps and routes */

import type { GeoJSONFeatureCollection } from '../map/geojson.ts';
import type { OsmLayer } from '../map/osm.ts';
import {
  fetchOsm,
  fetchOsmRoute,
  type OsmBBox,
  type OsmRoute,
  type OverpassRequestOptions,
} from './fetch.ts';

/** Options for cached OSM data loading (`loadOsmBasemap()` and `loadOsmRoute()`). */
export interface OsmDataCacheOptions extends OverpassRequestOptions {
  /** Cache file path or URL (Bun) / fallback URL (browser). */
  cache: string | URL;
  /** URL to fetch the cached JSON from in the browser (default: `cache` when it is an http(s) URL). */
  url?: string;
  /** Refetch from Overpass even when the cache exists (default false; Bun only). */
  refresh?: boolean;
  /** Human-readable label used in errors (default derived from the cache path). */
  label?: string;
}

/** Options for `loadOsmBasemap()`. */
export interface LoadOsmBasemapOptions extends OsmDataCacheOptions {
  /** Restrict the fetch to these layers (default all). */
  layers?: readonly OsmLayer[];
}

interface BunFileLike {
  exists: () => Promise<boolean>;
  text: () => Promise<string>;
}

interface BunRuntime {
  file: (path: string | URL) => BunFileLike;
  write: (path: string | URL, data: string) => Promise<number>;
}

const inflight = new Map<string, Promise<unknown>>();

function bunRuntime(): BunRuntime | undefined {
  return (globalThis as { Bun?: BunRuntime }).Bun;
}

function cacheLabel(cache: string | URL): string {
  return typeof cache === 'string' ? cache : cache.href;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readBunCache(runtime: BunRuntime, cache: string | URL): Promise<unknown> {
  const file = runtime.file(cache);
  if (!(await file.exists())) {
    return undefined;
  }
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Cached OSM data at ${cacheLabel(cache)} is not valid JSON: ${errorMessage(error)}. Delete the file to refetch it.`,
      { cause: error },
    );
  }
}

function browserCacheUrl(options: OsmDataCacheOptions): string | undefined {
  if (options.url) {
    return options.url;
  }
  if (options.cache instanceof URL) {
    const protocol = options.cache.protocol;
    return protocol === 'http:' || protocol === 'https:' ? options.cache.href : undefined;
  }
  return /^https?:\/\//.test(options.cache) ? options.cache : undefined;
}

async function fetchBrowserCache(options: OsmDataCacheOptions): Promise<unknown> {
  const url = browserCacheUrl(options);
  if (!url) {
    throw new Error(
      `Cannot read OSM data cache "${cacheLabel(options.cache)}" in the browser. Pass a "url" option or run through the renderer dev server or build.`,
    );
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Missing OSM data cache at ${url} (HTTP ${response.status}). Run the video through the renderer dev server or build so it can fetch and serve cached OSM data.`,
    );
  }
  return response.json();
}

function requestOptions(options: OsmDataCacheOptions): OverpassRequestOptions {
  return {
    endpoint: options.endpoint,
    timeoutMs: options.timeoutMs,
    retries: options.retries,
    retryDelayMs: options.retryDelayMs,
    fetchImpl: options.fetchImpl,
    sleepImpl: options.sleepImpl,
  };
}

async function loadBunCached<T>(
  runtime: BunRuntime,
  kind: string,
  options: OsmDataCacheOptions,
  fetchFresh: () => Promise<T>,
): Promise<T> {
  if (!options.refresh) {
    const cached = await readBunCache(runtime, options.cache);
    if (cached !== undefined) {
      return cached as T;
    }
  }
  let data: T;
  try {
    data = await fetchFresh();
  } catch (error) {
    throw new Error(
      `Failed to fetch OSM ${kind} and no cache exists at ${cacheLabel(options.cache)}. Check your network connection and retry. (${errorMessage(error)})`,
      { cause: error },
    );
  }
  await runtime.write(options.cache, JSON.stringify(data));
  return data;
}

async function loadCached<T>(
  kind: string,
  options: OsmDataCacheOptions,
  fetchFresh: () => Promise<T>,
): Promise<T> {
  const runtime = bunRuntime();
  if (!runtime) {
    return (await fetchBrowserCache(options)) as T;
  }
  const key = `${kind}:${cacheLabel(options.cache)}`;
  const existing = inflight.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const task = loadBunCached(runtime, kind, options, fetchFresh);
  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}

/** Load a cached OSM basemap, fetching it from Overpass and writing the cache when missing. */
export async function loadOsmBasemap(
  bbox: OsmBBox,
  options: LoadOsmBasemapOptions,
): Promise<GeoJSONFeatureCollection> {
  const request = requestOptions(options);
  return loadCached('basemap', options, () =>
    fetchOsm(bbox, { ...request, layers: options.layers }),
  );
}

/** Load a cached OSM route relation, fetching it from Overpass and writing the cache when missing. */
export async function loadOsmRoute(
  relationId: number,
  options: OsmDataCacheOptions,
): Promise<OsmRoute> {
  return loadCached('route', options, () => fetchOsmRoute(relationId, requestOptions(options)));
}
