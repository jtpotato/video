/**
 * @layout Disk/HTTP JSON cache shared by data loaders
 *
 * Cached data is stored as JSON on disk for Bun hosts (CLI, dev, build, tests) and
 * served from a URL in the browser preview. Missing caches are fetched through the
 * loader's `fetchFresh` callback, written to disk, and reused on later loads.
 */

/** Options shared by cached JSON loaders. */
export interface CacheOptions {
  /**
   * Cache file path or URL (Bun) / fallback URL (browser). Paths under `src/data/`
   * are served at `/src/data/<file>` in the browser preview automatically.
   */
  cache: string | URL;
  /**
   * URL to fetch the cached JSON from in the browser (default: `cache` when it is an
   * http(s) URL, otherwise the `/src/data/<file>` path for caches under `src/data/`).
   */
  url?: string;
  /** Refetch from the network even when the cache exists (default false; Bun only). */
  refresh?: boolean;
  /** Refetch when this returns false for an existing cached value (Bun: refetch; browser: ask the dev server to refetch). */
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

function projectDataUrl(cache: string | URL): string | undefined {
  const href = (typeof cache === 'string' ? cache : cache.href).replaceAll('\\', '/');
  const marker = '/src/data/';
  const index = href.lastIndexOf(marker);
  return index >= 0 ? href.slice(index) : undefined;
}

function browserCacheUrl(options: CacheOptions): string | undefined {
  if (options.url) {
    return options.url;
  }
  if (options.cache instanceof URL) {
    const protocol = options.cache.protocol;
    if (protocol === 'http:' || protocol === 'https:') {
      return options.cache.href;
    }
  } else if (/^https?:\/\//.test(options.cache)) {
    return options.cache;
  }
  return projectDataUrl(options.cache);
}

async function readBrowserCache(kind: string, url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Missing ${kind} data cache at ${url} (HTTP ${response.status}). Run the video through the renderer dev server or build so it can fetch and serve cached data.`,
    );
  }
  return response.json();
}

function staleFallback<T>(kind: string, options: CacheOptions, cached: unknown, error: unknown): T {
  console.warn(
    `Falling back to cached ${kind} at ${cacheLabel(options.cache)}: refetch failed (${errorMessage(error)}). Run with refresh: true once online to update it.`,
  );
  return cached as T;
}

async function requestBrowserRefresh(
  kind: string,
  url: string,
  stale: unknown,
  validate: (data: unknown) => boolean,
): Promise<unknown> {
  try {
    const response = await fetch(url, { method: 'POST' });
    if (response.ok) {
      const refreshed = await response.json();
      if (validate(refreshed)) {
        return refreshed;
      }
    }
  } catch {
    // Fall through to the warning and stale cache below.
  }
  console.warn(
    `${kind} cache at ${url} is stale and could not be refreshed automatically. Run through the dev server with network access, or delete the cache file to refetch it.`,
  );
  return stale;
}

/**
 * Load cached JSON in the browser, refreshing stale caches through the host dev server.
 *
 * When `validate` rejects the fetched file, the loader POSTs the same URL so the
 * renderer dev server can re-run the scene loaders in Bun (which refetch stale
 * data), then returns the regenerated JSON. Static hosts without the refresh
 * endpoint fall back to the stale cache with a warning.
 *
 * @param kind Human-readable data kind used in error messages (e.g. "OSM basemap").
 * @param options Cache URL and validation options.
 */
export async function loadBrowserCachedJson<T = unknown>(
  kind: string,
  options: CacheOptions,
): Promise<T> {
  const url = browserCacheUrl(options);
  if (!url) {
    throw new Error(
      `Cannot read ${kind} data cache "${cacheLabel(options.cache)}" in the browser. Pass a "url" option or run through the renderer dev server or build.`,
    );
  }
  const data = await readBrowserCache(kind, url);
  if (!options.validate || options.validate(data)) {
    return data as T;
  }
  return (await requestBrowserRefresh(kind, url, data, options.validate)) as T;
}

async function loadBunCached<T>(
  runtime: BunRuntime,
  kind: string,
  options: CacheOptions,
  fetchFresh: CachedFetcher<T>,
): Promise<T> {
  const cached = await readBunCache(runtime, kind, options.cache);
  const usable = cached !== undefined && (!options.validate || options.validate(cached));
  if (usable && !options.refresh) {
    return cached as T;
  }
  let data: T;
  try {
    data = await fetchFresh({ cached: cached !== undefined });
  } catch (error) {
    if (cached !== undefined) {
      return staleFallback(kind, options, cached, error);
    }
    throw new Error(
      `Failed to fetch ${kind} and no cache exists at ${cacheLabel(options.cache)}. Check your network connection and retry. (${errorMessage(error)})`,
      { cause: error },
    );
  }
  await runtime.write(options.cache, JSON.stringify(data));
  return data;
}

/** Hint passed to a cached loader's fresh-fetch callback. */
export interface FetchHint {
  /** True when a cached JSON file already exists on disk (possibly stale or refreshing). */
  cached: boolean;
}

/** Fresh-data callback for a cached loader; `hint.cached` reports an existing cache file. */
export type CachedFetcher<T> = (hint: FetchHint) => Promise<T>;

/**
 * Load JSON from a cache, fetching and writing it first when missing.
 *
 * @param kind Human-readable data kind used in error messages (e.g. "OSM basemap").
 * @param options Cache location and refresh options.
 * @param fetchFresh Fetches fresh data from the upstream source; `hint.cached` is true
 * when a cache file already exists (loaders can shorten their retry budget then).
 */
export async function loadCachedJson<T>(
  kind: string,
  options: CacheOptions,
  fetchFresh: CachedFetcher<T>,
): Promise<T> {
  const runtime = bunRuntime();
  if (!runtime) {
    return loadBrowserCachedJson<T>(kind, options);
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
