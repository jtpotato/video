/**
 * @layout Disk/HTTP JSON cache shared by data loaders
 *
 * Cached data is stored as JSON on disk for Bun hosts (CLI, dev, build, tests) and
 * served from a URL in the browser preview. Missing caches are fetched through the
 * loader's `fetchFresh` callback, written to disk, and reused on later loads.
 */

/** Options shared by cached JSON loaders. */
export interface CacheOptions {
  /** Cache file path or URL (Bun) / fallback URL (browser). */
  cache: string | URL;
  /** URL to fetch the cached JSON from in the browser (default: `cache` when it is an http(s) URL). */
  url?: string;
  /** Refetch from the network even when the cache exists (default false; Bun only). */
  refresh?: boolean;
  /** Refetch when this returns false for an existing cached value (Bun only). */
  validate?: (data: unknown) => boolean;
  /** Human-readable label used in errors (default derived from the cache path). */
  label?: string;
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

async function readBunCache(
  runtime: BunRuntime,
  kind: string,
  cache: string | URL,
): Promise<unknown> {
  const file = runtime.file(cache);
  if (!(await file.exists())) {
    return undefined;
  }
  const text = await file.text();
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(
      `Cached ${kind} data at ${cacheLabel(cache)} is not valid JSON: ${errorMessage(error)}. Delete the file to refetch it.`,
      { cause: error },
    );
  }
}

function browserCacheUrl(options: CacheOptions): string | undefined {
  if (options.url) {
    return options.url;
  }
  if (options.cache instanceof URL) {
    const protocol = options.cache.protocol;
    return protocol === 'http:' || protocol === 'https:' ? options.cache.href : undefined;
  }
  return /^https?:\/\//.test(options.cache) ? options.cache : undefined;
}

async function fetchBrowserCache(kind: string, options: CacheOptions): Promise<unknown> {
  const url = browserCacheUrl(options);
  if (!url) {
    throw new Error(
      `Cannot read ${kind} data cache "${cacheLabel(options.cache)}" in the browser. Pass a "url" option or run through the renderer dev server or build.`,
    );
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Missing ${kind} data cache at ${url} (HTTP ${response.status}). Run the video through the renderer dev server or build so it can fetch and serve cached data.`,
    );
  }
  return response.json();
}

async function loadBunCached<T>(
  runtime: BunRuntime,
  kind: string,
  options: CacheOptions,
  fetchFresh: () => Promise<T>,
): Promise<T> {
  if (!options.refresh) {
    const cached = await readBunCache(runtime, kind, options.cache);
    if (cached !== undefined && (!options.validate || options.validate(cached))) {
      return cached as T;
    }
  }
  let data: T;
  try {
    data = await fetchFresh();
  } catch (error) {
    throw new Error(
      `Failed to fetch ${kind} and no cache exists at ${cacheLabel(options.cache)}. Check your network connection and retry. (${errorMessage(error)})`,
      { cause: error },
    );
  }
  await runtime.write(options.cache, JSON.stringify(data));
  return data;
}

/**
 * Load JSON from a cache, fetching and writing it first when missing.
 *
 * @param kind Human-readable data kind used in error messages (e.g. "OSM basemap").
 * @param options Cache location and refresh options.
 * @param fetchFresh Fetches fresh data from the upstream source.
 */
export async function loadCachedJson<T>(
  kind: string,
  options: CacheOptions,
  fetchFresh: () => Promise<T>,
): Promise<T> {
  const runtime = bunRuntime();
  if (!runtime) {
    return (await fetchBrowserCache(kind, options)) as T;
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
