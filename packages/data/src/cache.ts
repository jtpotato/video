/**
 * @layout Disk/HTTP JSON cache shared by data loaders
 *
 * Cached data is stored as JSON on disk for Bun hosts (CLI, dev, build, tests) and
 * served from a URL in the browser preview. Missing caches are fetched through the
 * loader's `fetchFresh` callback, written to disk, and reused on later loads.
 *
 * Loaders that pass request `params` write a metadata envelope
 * (`{ cache: { format, version, kind, params }, data }`) so a cache created for a
 * different bbox, layer set, relation id, or option set is detected and refetched.
 * Legacy cache files without an envelope are still accepted after structural
 * validation with a one-time warning, so existing local caches keep working.
 */

/** Format marker stored in metadata-aware cache files. */
export const CACHE_FORMAT = 'video-data-cache';
/** Metadata schema version stored in metadata-aware cache files. */
export const CACHE_VERSION = 1;

/** Loader-defined request parameters stored alongside cached data. */
export type CacheParams = Record<string, unknown>;

/** Metadata stored in a cache file to validate it against the current request. */
export interface CacheMetadata {
  /** Always `'video-data-cache'`. */
  format: typeof CACHE_FORMAT;
  /** Metadata schema version (`1`). */
  version: number;
  /** Human-readable data kind, e.g. `'OSM basemap'`. */
  kind: string;
  /** Request parameters used to produce the cached data. */
  params: CacheParams;
}

/** JSON wrapper written for metadata-aware caches. */
export interface CacheEnvelope<T = unknown> {
  /** Format, version, kind, and request parameters of the cached payload. */
  cache: CacheMetadata;
  /** Cached payload. */
  data: T;
}

/**
 * Resolve the `src/data/` directory URL of the video project containing `metaUrl`.
 * Works from any module under the project's `src/` tree (`src/scene.ts` or
 * `src/data/line4.ts`).
 *
 * Throws when `metaUrl` has no `/src/` segment, so a module placed outside the
 * project's `src/` directory fails fast in Bun instead of only in the browser.
 *
 * @param metaUrl Usually `import.meta.url` of the calling module.
 */
export function dataDir(metaUrl: string | URL): URL {
  const href = metaHref(metaUrl);
  const withoutQuery = href.split(/[?#]/, 1)[0] ?? href;
  const normalized = withoutQuery.replaceAll('\\', '/');
  const marker = '/src/';
  const index = normalized.lastIndexOf(marker);
  if (index < 0) {
    throw new Error(
      `dataDir() could not find a "/src/" directory in module URL "${href}"; pass an explicit cache path or dir instead`,
    );
  }
  const base = `${normalized.slice(0, index)}${marker}data/`;
  try {
    return new URL(base);
  } catch (error) {
    throw new Error(`dataDir() needs an absolute module URL, got "${href}"`, { cause: error });
  }
}

/**
 * Resolve a cache file under the project's `src/data/` directory.
 * `name` is relative to `src/data/` (e.g. `'geology.json'`, `'ktx/region.json'`).
 *
 * Throws for absolute paths, URL schemes, `..` escapes, or module URLs outside `src/`.
 *
 * @param name File name relative to `src/data/`.
 * @param metaUrl Usually `import.meta.url` of the calling module.
 */
export function dataFile(name: string, metaUrl: string | URL): URL {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new Error('dataFile() needs a non-empty file name relative to src/data/');
  }
  if (URL_SCHEME.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('\\')) {
    throw new Error(`dataFile() name must be relative to src/data/, got "${name}"`);
  }
  const relative = trimmed.replaceAll('\\', '/');
  if (relative.split('/').some((segment) => segment === '..')) {
    throw new Error(`dataFile() name must stay inside src/data/, got "${name}"`);
  }
  const dir = dataDir(metaUrl);
  const file = new URL(relative, dir);
  if (!file.href.startsWith(dir.href)) {
    throw new Error(`dataFile() name must stay inside src/data/, got "${name}"`);
  }
  return file;
}

/** Options shared by cached JSON loaders. */
export interface CacheOptions {
  /**
   * Cache file path or URL (Bun) / fallback URL (browser). Use
   * `dataFile('name.json', import.meta.url)` so it lives under `src/data/` and is
   * served by the browser preview and static build. Required unless `dir` is given.
   */
  cache?: string | URL;
  /**
   * Cache directory URL (e.g. `dataDir(import.meta.url)`) used with the loader's default
   * filename when `cache` is omitted. `cache` wins when both are set.
   */
  dir?: string | URL;
  /**
   * URL to fetch the cached JSON from in the browser (default: `cache` when it is an
   * http(s) URL, otherwise the `/src/data/<file>` path for caches under `src/data/`).
   */
  url?: string;
  /** Refetch from the network even when the cache exists (default false; Bun only). */
  refresh?: boolean;
  /**
   * Request parameters stored with a new cache and compared against existing
   * metadata. A mismatch triggers a refetch (Bun) or stale refresh (browser).
   * Legacy cache files without metadata are accepted with a one-time warning.
   */
  params?: CacheParams;
  /** Structural validation for cached data; returning false refetches (or refreshes in the browser). */
  validate?: (data: unknown) => boolean;
  /** Structural validation for legacy cache files without metadata (default: `validate`). */
  validateLegacy?: (data: unknown) => boolean;
  /** Human-readable label used in errors (default derived from the cache path). */
  label?: string;
}

/** Resolved cache location passed to `loadCachedJson()`. */
export interface ResolvedCacheOptions extends CacheOptions {
  /** Resolved cache file path or URL. */
  cache: string | URL;
}

/**
 * Resolve `cache` or `dir` + default filename for a loader.
 * `cache` wins when both are set.
 *
 * @param options Cache options from the loader call.
 * @param defaultName Default filename under `dir` (e.g. `'geology.json'`).
 * @param owner Loader name shown in the missing-location error.
 */
export function resolveCacheLocation(
  options: CacheOptions,
  defaultName: string,
  owner: string,
): ResolvedCacheOptions {
  if (options.cache !== undefined) {
    return { ...options, cache: options.cache };
  }
  if (options.dir !== undefined) {
    return { ...options, cache: new URL(defaultName, normalizeCacheDir(options.dir)) };
  }
  throw new Error(
    `${owner}() needs a cache file: pass cache: dataFile("${defaultName}", import.meta.url) or dir: dataDir(import.meta.url)`,
  );
}

interface BunFileLike {
  exists: () => Promise<boolean>;
  text: () => Promise<string>;
}

interface BunRuntime {
  file: (path: string | URL) => BunFileLike;
  write: (path: string | URL, data: string) => Promise<number>;
}

interface CacheInspection {
  data: unknown;
  ok: boolean;
  legacy: boolean;
  reason?: string;
}

interface StaleInfo {
  data: unknown;
  reason?: string;
}

interface LoadedResult<T> {
  value: T;
  memoize: boolean;
}

const inflight = new Map<string, Promise<unknown>>();
const resolvedMemo = new Map<string, unknown>();
const legacyWarned = new Set<string>();

function bunRuntime(): BunRuntime | undefined {
  return (globalThis as { Bun?: BunRuntime }).Bun;
}

const URL_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

function metaHref(metaUrl: string | URL): string {
  if (metaUrl instanceof URL) {
    return metaUrl.href;
  }
  try {
    return new URL(metaUrl).href;
  } catch {
    return metaUrl.replaceAll('\\', '/');
  }
}

function normalizeCacheDir(dir: string | URL): URL {
  const href = dir instanceof URL ? dir.href : dir;
  return new URL(href.endsWith('/') ? href : `${href}/`);
}

function cacheLabel(cache: string | URL | undefined): string {
  if (cache === undefined) {
    return '(no cache file)';
  }
  return typeof cache === 'string' ? cache : cache.href;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function looksLikeEnvelope(value: unknown): value is { cache: unknown; data: unknown } {
  return (
    isRecord(value) &&
    isRecord(value.cache) &&
    value.cache.format === CACHE_FORMAT &&
    'data' in value
  );
}

function arrayMismatch(a: unknown[], b: unknown[], path: string): string | undefined {
  if (a.length !== b.length) {
    return path || 'params';
  }
  for (let index = 0; index < a.length; index++) {
    const mismatch = firstMismatch(a[index], b[index], `${path}[${index}]`);
    if (mismatch !== undefined) {
      return mismatch;
    }
  }
  return undefined;
}

function objectMismatch(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  path: string,
): string | undefined {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const key of keys) {
    if (a[key] === undefined && b[key] === undefined) {
      continue;
    }
    const childPath = path ? `${path}.${key}` : key;
    const mismatch = firstMismatch(a[key], b[key], childPath);
    if (mismatch !== undefined) {
      return mismatch;
    }
  }
  return undefined;
}

function firstMismatch(a: unknown, b: unknown, path: string): string | undefined {
  if (a === b) {
    return undefined;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return arrayMismatch(a, b, path);
  }
  if (isRecord(a) && isRecord(b)) {
    return objectMismatch(a, b, path);
  }
  return path || 'params';
}

function metadataReason(
  kind: string,
  options: CacheOptions,
  meta: Record<string, unknown>,
): string | undefined {
  if (meta.version !== CACHE_VERSION) {
    return `metadata version ${String(meta.version)} (expected ${CACHE_VERSION})`;
  }
  if (meta.kind !== kind) {
    return `metadata kind "${String(meta.kind)}" does not match "${kind}"`;
  }
  if (options.params === undefined) {
    return undefined;
  }
  if (!isRecord(meta.params)) {
    return 'metadata params are missing or malformed';
  }
  const mismatch = firstMismatch(meta.params, options.params, '');
  return mismatch === undefined ? undefined : `request parameter "${mismatch}" changed`;
}

function validationReason(
  validate: ((data: unknown) => boolean) | undefined,
  data: unknown,
): string | undefined {
  return validate && !validate(data) ? 'cached data failed validation' : undefined;
}

function inspectEnvelope(
  kind: string,
  options: CacheOptions,
  raw: { cache: unknown; data: unknown },
): CacheInspection {
  const meta = raw.cache as Record<string, unknown>;
  const reason =
    metadataReason(kind, options, meta) ?? validationReason(options.validate, raw.data);
  return { data: raw.data, ok: reason === undefined, legacy: false, reason };
}

function inspectLegacy(options: CacheOptions, raw: unknown): CacheInspection {
  const validate = options.validateLegacy ?? options.validate;
  const reason = validationReason(validate, raw);
  return { data: raw, ok: reason === undefined, legacy: options.params !== undefined, reason };
}

function inspectCache(kind: string, options: CacheOptions, raw: unknown): CacheInspection {
  if (looksLikeEnvelope(raw)) {
    return inspectEnvelope(kind, options, raw);
  }
  return inspectLegacy(options, raw);
}

function legacyKey(kind: string, options: CacheOptions): string {
  return `${kind}\0${cacheLabel(options.cache)}`;
}

function warnLegacy(kind: string, options: CacheOptions): void {
  const key = legacyKey(kind, options);
  if (legacyWarned.has(key)) {
    return;
  }
  legacyWarned.add(key);
  console.warn(
    `Cached ${kind} at ${cacheLabel(options.cache)} has no cache metadata (legacy cache format); using it without validating request parameters. Run with refresh: true to rewrite it with metadata.`,
  );
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    const entries = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function cacheKey(kind: string, options: CacheOptions): string {
  const params = options.params === undefined ? '' : stableStringify(options.params);
  return `${kind}\0${cacheLabel(options.cache)}\0${options.url ?? ''}\0${params}`;
}

function memoHit<T>(key: string, options: CacheOptions): T | undefined {
  if (!resolvedMemo.has(key)) {
    return undefined;
  }
  const value = resolvedMemo.get(key);
  if (options.validate && !options.validate(value)) {
    resolvedMemo.delete(key);
    return undefined;
  }
  return value as T;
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
  const cache = options.cache;
  if (cache === undefined) {
    return undefined;
  }
  if (cache instanceof URL) {
    const protocol = cache.protocol;
    if (protocol === 'http:' || protocol === 'https:') {
      return cache.href;
    }
  } else if (/^https?:\/\//.test(cache)) {
    return cache;
  }
  return projectDataUrl(cache);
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

function staleFallback<T>(
  kind: string,
  options: CacheOptions,
  stale: StaleInfo,
  error: unknown,
): T {
  const detail = stale.reason ? ` (${stale.reason})` : '';
  console.warn(
    `Falling back to cached ${kind} at ${cacheLabel(options.cache)}${detail}: refetch failed (${errorMessage(error)}). Run with refresh: true once online to update it.`,
  );
  return stale.data as T;
}

async function requestBrowserRefresh(
  kind: string,
  url: string,
  stale: CacheInspection,
  options: CacheOptions,
): Promise<unknown> {
  try {
    const response = await fetch(url, { method: 'POST' });
    if (response.ok) {
      const refreshed = inspectCache(kind, options, await response.json());
      if (refreshed.ok) {
        if (refreshed.legacy) {
          warnLegacy(kind, options);
        }
        return refreshed.data;
      }
    }
  } catch {
    // Fall through to the warning and stale cache below.
  }
  console.warn(
    `${kind} cache at ${url} is stale (${stale.reason ?? 'validation failed'}) and could not be refreshed automatically. Run through the dev server with network access, or delete the cache file to refetch it.`,
  );
  return stale.data;
}

/**
 * Load cached JSON in the browser, refreshing stale caches through the host dev server.
 *
 * When the cached file fails metadata or structural validation, the loader POSTs the
 * same URL so the renderer dev server can re-run the scene loaders in Bun (which
 * refetch stale data), then returns the regenerated JSON. Static hosts without the
 * refresh endpoint fall back to the stale cache with a warning.
 *
 * @param kind Human-readable data kind used in error messages (e.g. "OSM basemap").
 * @param options Cache URL, request metadata, and validation options.
 */
export async function loadBrowserCachedJson<T = unknown>(
  kind: string,
  options: CacheOptions,
): Promise<T> {
  const url = browserCacheUrl(options);
  if (!url) {
    throw new Error(
      `Cannot read ${kind} data cache "${cacheLabel(options.cache)}" in the browser. Use cache: dataFile("<name>.json", import.meta.url) (or pass a "url" option), or run through the renderer dev server or build.`,
    );
  }
  const raw = await readBrowserCache(kind, url);
  const inspection = inspectCache(kind, options, raw);
  if (inspection.ok) {
    if (inspection.legacy) {
      warnLegacy(kind, options);
    }
    return inspection.data as T;
  }
  return (await requestBrowserRefresh(kind, url, inspection, options)) as T;
}

async function writeCached<T>(
  runtime: BunRuntime,
  kind: string,
  options: ResolvedCacheOptions,
  data: T,
): Promise<void> {
  const payload =
    options.params === undefined ? data : createCacheEnvelope(kind, options.params, data);
  await runtime.write(options.cache, JSON.stringify(payload));
}

async function fetchFreshResult<T>(
  kind: string,
  options: ResolvedCacheOptions,
  fetchFresh: CachedFetcher<T>,
  stale: CacheInspection | undefined,
): Promise<LoadedResult<T>> {
  try {
    const data = await fetchFresh({ cached: stale !== undefined });
    return { value: data, memoize: true };
  } catch (error) {
    if (stale !== undefined) {
      return { value: staleFallback<T>(kind, options, stale, error), memoize: false };
    }
    throw new Error(
      `Failed to fetch ${kind} and no cache exists at ${cacheLabel(options.cache)}. Check your network connection and retry. (${errorMessage(error)})`,
      { cause: error },
    );
  }
}

async function loadBunCached<T>(
  runtime: BunRuntime,
  kind: string,
  options: ResolvedCacheOptions,
  fetchFresh: CachedFetcher<T>,
): Promise<LoadedResult<T>> {
  const raw = await readBunCache(runtime, kind, options.cache);
  const cached = raw === undefined ? undefined : inspectCache(kind, options, raw);
  if (cached?.ok && !options.refresh) {
    if (cached.legacy) {
      warnLegacy(kind, options);
    }
    return { value: cached.data as T, memoize: true };
  }
  const result = await fetchFreshResult(kind, options, fetchFresh, cached);
  if (result.memoize) {
    await writeCached(runtime, kind, options, result.value);
  }
  return result;
}

/** Hint passed to a cached loader's fresh-fetch callback. */
export interface FetchHint {
  /** True when a cached JSON file already exists on disk (possibly stale or refreshing). */
  cached: boolean;
}

/** Fresh-data callback for a cached loader; `hint.cached` reports an existing cache file. */
export type CachedFetcher<T> = (hint: FetchHint) => Promise<T>;

/**
 * Wrap cached data with metadata for writing to a cache file.
 *
 * `loadCachedJson()` writes this envelope automatically when `params` is provided;
 * this helper is exported for tools that write cache files directly (such as the
 * data CLI).
 *
 * @param kind Human-readable data kind (e.g. `'OSM basemap'`).
 * @param params Request parameters that identify the cached data.
 * @param data Payload to wrap.
 */
export function createCacheEnvelope<T>(
  kind: string,
  params: CacheParams,
  data: T,
): CacheEnvelope<T> {
  return {
    cache: { format: CACHE_FORMAT, version: CACHE_VERSION, kind, params },
    data,
  };
}

/**
 * Load JSON from a cache, fetching and writing it first when missing.
 *
 * When `options.params` is set, new cache files store metadata and existing metadata
 * is compared against the requested parameters; mismatches refetch. Legacy files
 * without metadata are accepted after structural validation with a one-time warning.
 * Resolved values are memoized per kind, cache location, URL, and parameters, so
 * repeated loads avoid re-reading and re-parsing the cache file; `refresh: true`
 * bypasses the memo and rewrites it.
 *
 * @param kind Human-readable data kind used in error messages (e.g. "OSM basemap").
 * @param options Cache location, request metadata, and refresh options.
 * @param fetchFresh Fetches fresh data from the upstream source; `hint.cached` is true
 * when a cache file already exists (loaders can shorten their retry budget then).
 */
export async function loadCachedJson<T>(
  kind: string,
  options: ResolvedCacheOptions,
  fetchFresh: CachedFetcher<T>,
): Promise<T> {
  const key = cacheKey(kind, options);
  if (!options.refresh) {
    const memoized = memoHit<T>(key, options);
    if (memoized !== undefined) {
      return memoized;
    }
  }
  const runtime = bunRuntime();
  if (!runtime) {
    const data = await loadBrowserCachedJson<T>(kind, options);
    resolvedMemo.set(key, data);
    return data;
  }
  const flightKey = options.refresh ? `${key}\0refresh` : key;
  const existing = inflight.get(flightKey);
  if (existing) {
    return existing as Promise<T>;
  }
  const task = loadBunCached(runtime, kind, options, fetchFresh).then((result) => {
    if (result.memoize) {
      resolvedMemo.set(key, result.value);
    } else {
      resolvedMemo.delete(key);
    }
    return result.value;
  });
  inflight.set(flightKey, task);
  try {
    return await task;
  } finally {
    inflight.delete(flightKey);
  }
}

/** Clear memoized resolved cache values and one-time legacy-cache warnings. */
export function clearCacheMemo(): void {
  resolvedMemo.clear();
  legacyWarned.clear();
}
