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
 * New envelopes also record additive metadata (`fetchedAt`, `source`, `bytes`, and
 * optional `etag`, `lastModified`, `specVersion`); older caches without those fields
 * keep working. Legacy cache files without an envelope are still accepted after
 * structural validation with a one-time warning, so existing local caches keep working.
 *
 * Cache policy options cover explicit `refresh`, `offline` mode (also
 * `VIDEO_DATA_OFFLINE=1`), `ttlMs` staleness revalidation, `optional`/`fallback`
 * failure absorption, and stale-cache fallback when refetching fails.
 */

import {
  dataCacheReadPaths,
  dataCacheWritePaths,
  writeDataCache,
} from '@video/renderer/data-store';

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
  /** ISO-8601 fetch time (additive, optional). */
  fetchedAt?: string;
  /** Upstream URL or source identifier (additive, optional). */
  source?: string;
  /** Payload JSON size in bytes (additive, optional). */
  bytes?: number;
  /** HTTP ETag of the fetched payload (optional). */
  etag?: string;
  /** HTTP Last-Modified header (optional). */
  lastModified?: string;
  /** Payload/spec version written by the dataset (optional). */
  specVersion?: number;
}

/** Additive metadata written into new cache envelopes. */
export interface CacheEnvelopeMeta {
  /** ISO-8601 fetch time. */
  fetchedAt?: string;
  /** Upstream URL or source identifier. */
  source?: string;
  /** Payload JSON size in bytes. */
  bytes?: number;
  /** HTTP ETag from the upstream response. */
  etag?: string;
  /** HTTP Last-Modified from the upstream response. */
  lastModified?: string;
  /** Payload/spec version written by the dataset. */
  specVersion?: number;
}

/** JSON wrapper written for metadata-aware caches. */
export interface CacheEnvelope<T = unknown> {
  /** Format, version, kind, request params, and additive metadata. */
  cache: CacheMetadata;
  /** Cached payload. */
  data: T;
}

/** Failure codes reported by cache loads and `DatasetError`. */
export type CacheErrorCode =
  | 'missing-cache'
  | 'offline-miss'
  | 'invalid-cache'
  | 'params-mismatch'
  | 'upstream-failed'
  | 'timeout';

/** Cache load error carrying a machine-readable failure code. */
export class CacheLoadError extends Error {
  /** Failure code. */
  readonly code: CacheErrorCode;

  constructor(message: string, init: { code: CacheErrorCode; cause?: unknown }) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'CacheLoadError';
    this.code = init.code;
  }
}

/** Progress event emitted during cache loads. */
export interface CacheProgressEvent {
  /** Data kind. */
  kind: string;
  /** Human label (defaults to kind). */
  label: string;
  /** Current load state. */
  state: 'cached' | 'fetching' | 'fetched' | 'revalidated' | 'stale' | 'failed' | 'skipped';
  /** Elapsed milliseconds for fetch steps. */
  ms?: number;
  /** Payload size in bytes when known. */
  bytes?: number;
  /** Resolved cache path or URL. */
  cache?: string;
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
  /** Refetch from the network even when the cache exists (default false). */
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
  /** Human-readable label used in errors and progress. */
  label?: string;
  /** Never touch the network; use only a valid cache (`VIDEO_DATA_OFFLINE=1` also enables). */
  offline?: boolean;
  /** Revalidate when cached payload metadata is older than `ttlMs` ms. */
  ttlMs?: number;
  /** Return an existing stale cache when refetching fails (default true). */
  staleFallback?: boolean;
  /** Upstream URL recorded in new cache metadata. */
  source?: string;
  /** Payload/spec version recorded in metadata and compared on read. */
  specVersion?: number;
  /** Resolve to `undefined` (warn once) instead of throwing on failure. */
  optional?: boolean;
  /** Resolve to this value (warn once) instead of throwing on failure. */
  fallback?: unknown;
  /** Progress callback for loaders and prefetch tools. */
  onProgress?: (event: CacheProgressEvent) => void;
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

/** Hint passed to a cached loader's fresh-fetch callback. */
export interface FetchHint {
  /** True when a cached JSON file already exists on disk (possibly stale or refreshing). */
  cached: boolean;
  /** Conditional-request hints from existing cache metadata, when present. */
  revalidate?: { etag?: string; lastModified?: string };
  /** Existing cache metadata when a cache file was read. */
  metadata?: CacheMetadata;
}

/** Fresh-data callback for a cached loader; `hint.cached` reports an existing cache file. */
export type CachedFetcher<T> = (hint: FetchHint) => Promise<T>;

/** Cached load result with provenance metadata. */
export interface CachedLoadResult<T> {
  /** Loaded payload. */
  data: T;
  /** True when the payload came from an existing cache (or stale fallback). */
  fromCache: boolean;
  /** Cache metadata of the file read or written. */
  metadata?: CacheMetadata;
  /** True when `optional`/`fallback` absorbed a failure. */
  failed?: boolean;
}

interface BunFileLike {
  exists: () => Promise<boolean>;
  text: () => Promise<string>;
}

interface BunRuntime {
  file: (path: string | URL) => BunFileLike;
  write: (path: string | URL, data: string) => Promise<number>;
}

interface Reason {
  reason: string;
  code: CacheErrorCode;
}

interface CacheInspection {
  data: unknown;
  ok: boolean;
  legacy: boolean;
  reason?: string;
  code?: CacheErrorCode;
  metadata?: CacheMetadata;
}

interface FreshOutcome<T> {
  value: T;
  metadata?: CacheMetadata;
  stale: boolean;
}

interface MemoEntry {
  data: unknown;
  fromCache: boolean;
  metadata?: CacheMetadata;
  failed?: boolean;
}

const inflight = new Map<string, Promise<CachedLoadResult<unknown>>>();
const resolvedMemo = new Map<string, MemoEntry>();
const legacyWarned = new Set<string>();
const failureWarned = new Set<string>();
const clearListeners = new Set<() => void>();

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

function envFlag(name: string): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  const value = env?.[name];
  return value === '1' || value === 'true';
}

function isOffline(options: CacheOptions): boolean {
  return options.offline === true || envFlag('VIDEO_DATA_OFFLINE');
}

function isRefresh(options: CacheOptions): boolean {
  return options.refresh === true || envFlag('VIDEO_DATA_REFRESH');
}

function emitProgress(options: CacheOptions, event: CacheProgressEvent): void {
  if (!options.onProgress) {
    return;
  }
  try {
    options.onProgress(event);
  } catch {
    // Progress reporting must never break a data load.
  }
}

interface StepExtra {
  started?: number;
  bytes?: number;
  cache?: string;
}

function emitStep(
  options: CacheOptions,
  kind: string,
  state: CacheProgressEvent['state'],
  extra: StepExtra = {},
): void {
  const event: CacheProgressEvent = {
    kind,
    label: options.label ?? kind,
    state,
    cache: extra.cache ?? cacheLabel(options.cache),
  };
  if (extra.started !== undefined) {
    event.ms = Date.now() - extra.started;
  }
  if (extra.bytes !== undefined) {
    event.bytes = extra.bytes;
  }
  emitProgress(options, event);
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

function metadataVersionReason(
  kind: string,
  options: CacheOptions,
  meta: Record<string, unknown>,
): Reason | undefined {
  if (meta.version !== CACHE_VERSION) {
    return {
      reason: `metadata version ${String(meta.version)} (expected ${CACHE_VERSION})`,
      code: 'params-mismatch',
    };
  }
  if (meta.kind !== kind) {
    return {
      reason: `metadata kind "${String(meta.kind)}" does not match "${kind}"`,
      code: 'params-mismatch',
    };
  }
  if (
    options.specVersion !== undefined &&
    meta.specVersion !== undefined &&
    meta.specVersion !== options.specVersion
  ) {
    return {
      reason: `payload spec version ${String(meta.specVersion)} (expected ${options.specVersion})`,
      code: 'params-mismatch',
    };
  }
  return undefined;
}

function metadataParamsReason(
  options: CacheOptions,
  meta: Record<string, unknown>,
): Reason | undefined {
  if (options.params === undefined) {
    return undefined;
  }
  if (!isRecord(meta.params)) {
    return { reason: 'metadata params are missing or malformed', code: 'params-mismatch' };
  }
  const mismatch = firstMismatch(meta.params, options.params, '');
  return mismatch === undefined
    ? undefined
    : { reason: `request parameter "${mismatch}" changed`, code: 'params-mismatch' };
}

function metadataReason(
  kind: string,
  options: CacheOptions,
  meta: Record<string, unknown>,
): Reason | undefined {
  return metadataVersionReason(kind, options, meta) ?? metadataParamsReason(options, meta);
}

function validationReason(
  validate: ((data: unknown) => boolean) | undefined,
  data: unknown,
): Reason | undefined {
  return validate && !validate(data)
    ? { reason: 'cached data failed validation', code: 'invalid-cache' }
    : undefined;
}

function envelopeMetadata(raw: { cache: unknown }): CacheMetadata {
  return raw.cache as CacheMetadata;
}

function inspectEnvelope(
  kind: string,
  options: CacheOptions,
  raw: { cache: unknown; data: unknown },
): CacheInspection {
  const meta = raw.cache as Record<string, unknown>;
  const problem =
    metadataReason(kind, options, meta) ?? validationReason(options.validate, raw.data);
  return {
    data: raw.data,
    ok: problem === undefined,
    legacy: false,
    reason: problem?.reason,
    code: problem?.code,
    metadata: envelopeMetadata(raw),
  };
}

function inspectLegacy(options: CacheOptions, raw: unknown): CacheInspection {
  const validate = options.validateLegacy ?? options.validate;
  const problem = validationReason(validate, raw);
  return {
    data: raw,
    ok: problem === undefined,
    legacy: options.params !== undefined,
    reason: problem?.reason,
    code: problem?.code,
  };
}

function inspectCache(kind: string, options: CacheOptions, raw: unknown): CacheInspection {
  if (looksLikeEnvelope(raw)) {
    return inspectEnvelope(kind, options, raw);
  }
  return inspectLegacy(options, raw);
}

function ttlReason(
  metadata: CacheMetadata | undefined,
  ttlMs: number | undefined,
): string | undefined {
  if (ttlMs === undefined) {
    return undefined;
  }
  if (!metadata?.fetchedAt) {
    return `cache has no fetch time (ttl ${ttlMs} ms)`;
  }
  const fetched = Date.parse(metadata.fetchedAt);
  if (Number.isNaN(fetched)) {
    return `cache fetch time "${metadata.fetchedAt}" is invalid`;
  }
  return Date.now() - fetched > ttlMs ? `cache is older than ttl ${ttlMs} ms` : undefined;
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

function warnOnceFailure(kind: string, options: CacheOptions, error: unknown): void {
  const key = `${legacyKey(kind, options)}\0${options.label ?? ''}`;
  if (failureWarned.has(key)) {
    return;
  }
  failureWarned.add(key);
  const fallback = options.fallback !== undefined;
  const detail = options.label ? ` (${options.label})` : '';
  console.warn(
    `Optional ${kind}${detail} failed; ${fallback ? 'using the fallback value' : 'continuing without it'} (${errorMessage(error)}).`,
  );
}

/**
 * Serialize JSON with recursively sorted keys so equal params hash identically.
 *
 * @param value Value to serialize.
 */
export function stableStringify(value: unknown): string {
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
  return `${kind}\0${cacheLabel(options.cache)}\0${options.url ?? ''}\0${options.specVersion ?? ''}\0${params}`;
}

function memoHit<T>(key: string, options: CacheOptions): CachedLoadResult<T> | undefined {
  const entry = resolvedMemo.get(key);
  if (entry === undefined) {
    return undefined;
  }
  if (options.validate && !options.validate(entry.data)) {
    resolvedMemo.delete(key);
    return undefined;
  }
  if (ttlReason(entry.metadata, options.ttlMs) !== undefined) {
    resolvedMemo.delete(key);
    return undefined;
  }
  return {
    data: entry.data as T,
    fromCache: entry.fromCache,
    metadata: entry.metadata,
    failed: entry.failed,
  };
}

function memoStore(key: string, result: CachedLoadResult<unknown>): void {
  resolvedMemo.set(key, {
    data: result.data,
    fromCache: result.fromCache,
    metadata: result.metadata,
    failed: result.failed,
  });
}

async function readBunCache(
  runtime: BunRuntime,
  kind: string,
  cache: string | URL,
): Promise<unknown> {
  for (const candidate of dataCacheReadPaths(cache)) {
    const file = runtime.file(candidate);
    if (!(await file.exists())) {
      continue;
    }
    const text = await file.text();
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new CacheLoadError(
        `Cached ${kind} data at ${candidate} is not valid JSON: ${errorMessage(error)}. Delete the file to refetch it.`,
        { code: 'invalid-cache', cause: error },
      );
    }
  }
  return undefined;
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
    throw new CacheLoadError(
      `Missing ${kind} data cache at ${url} (HTTP ${response.status}). Run the video through the renderer dev server or build so it can fetch and serve cached data.`,
      { code: 'missing-cache' },
    );
  }
  try {
    return await response.json();
  } catch (error) {
    throw new CacheLoadError(
      `Cached ${kind} data at ${url} is not valid JSON: ${errorMessage(error)}. Delete the file to refetch it.`,
      { code: 'invalid-cache', cause: error },
    );
  }
}

function staleFallback<T>(
  kind: string,
  options: CacheOptions,
  stale: CacheInspection,
  error: unknown,
): T {
  const detail = stale.reason ? ` (${stale.reason})` : '';
  console.warn(
    `Falling back to cached ${kind} at ${cacheLabel(options.cache)}${detail}: refetch failed (${errorMessage(error)}). Run with refresh: true once online to update it.`,
  );
  return stale.data as T;
}

function classifyFetchError(error: unknown): CacheErrorCode {
  const name = error instanceof Error ? error.name : '';
  const code = (error as { code?: unknown } | null)?.code;
  const message = errorMessage(error);
  if (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    code === 'ETIMEDOUT' ||
    /timed? ?out|timeout/i.test(message)
  ) {
    return 'timeout';
  }
  return 'upstream-failed';
}

const PREFETCH_COMMAND = 'video-data fetch <project>';

function offlineMiss(kind: string, options: CacheOptions, reason?: string): CacheLoadError {
  const label = options.label ? ` (${options.label})` : '';
  const detail = reason ? ` (${reason})` : '';
  return new CacheLoadError(
    `Offline mode is enabled (offline or VIDEO_DATA_OFFLINE=1) and no valid ${kind}${label} cache exists at ${cacheLabel(options.cache)}${detail}. Run \`${PREFETCH_COMMAND}\` online to download it, then retry offline.`,
    { code: 'offline-miss' },
  );
}

function fetchFailureError(
  kind: string,
  options: CacheOptions,
  stale: CacheInspection | undefined,
  error: unknown,
): CacheLoadError {
  const label = options.label ? ` (${options.label})` : '';
  const fetchCode = classifyFetchError(error);
  if (stale === undefined) {
    return new CacheLoadError(
      `Failed to fetch ${kind}${label} and no cache exists at ${cacheLabel(options.cache)}. Check your network connection and retry, or run \`${PREFETCH_COMMAND}\` to prefetch it. (${errorMessage(error)})`,
      { code: fetchCode, cause: error },
    );
  }
  const code = stale.code === 'params-mismatch' ? 'params-mismatch' : fetchCode;
  const detail = stale.reason ? ` (${stale.reason})` : '';
  return new CacheLoadError(
    `Failed to fetch ${kind}${label} and the cache at ${cacheLabel(options.cache)} is unusable${detail}. Check your network connection and retry, or run \`${PREFETCH_COMMAND}\` to prefetch it. (${errorMessage(error)})`,
    { code, cause: error },
  );
}

function revalidateHint(metadata: CacheMetadata | undefined): FetchHint['revalidate'] {
  if (!metadata) {
    return undefined;
  }
  const hint: { etag?: string; lastModified?: string } = {};
  if (metadata.etag !== undefined) {
    hint.etag = metadata.etag;
  }
  if (metadata.lastModified !== undefined) {
    hint.lastModified = metadata.lastModified;
  }
  return hint.etag !== undefined || hint.lastModified !== undefined ? hint : undefined;
}

function buildFetchHint(stale: CacheInspection | undefined): FetchHint {
  const hint: FetchHint = { cached: stale !== undefined };
  const revalidate = revalidateHint(stale?.metadata);
  if (revalidate) {
    hint.revalidate = revalidate;
  }
  if (stale?.metadata) {
    hint.metadata = stale.metadata;
  }
  return hint;
}

interface FetchFailureContext {
  stale?: CacheInspection;
  error: unknown;
  started: number;
}

function staleUsable(stale: CacheInspection | undefined): stale is CacheInspection {
  return stale !== undefined && (stale.ok || stale.code === undefined);
}

function handleFetchFailure<T>(
  kind: string,
  options: ResolvedCacheOptions,
  context: FetchFailureContext,
): FreshOutcome<T> {
  const { stale, error, started } = context;
  if (staleUsable(stale) && options.staleFallback !== false) {
    const value = staleFallback<T>(kind, options, stale, error);
    emitStep(options, kind, 'stale', { started });
    return { value, metadata: stale.metadata, stale: true };
  }
  emitStep(options, kind, 'failed', { started });
  throw fetchFailureError(kind, options, stale, error);
}

function freshPayloadValid<T>(options: ResolvedCacheOptions, data: T): boolean {
  if (data === undefined || data === null) {
    return false;
  }
  return options.validate === undefined || options.validate(data);
}

async function fetchFreshResult<T>(
  kind: string,
  options: ResolvedCacheOptions,
  fetchFresh: CachedFetcher<T>,
  stale: CacheInspection | undefined,
): Promise<FreshOutcome<T>> {
  const started = Date.now();
  emitStep(options, kind, 'fetching');
  try {
    const data = await fetchFresh(buildFetchHint(stale));
    if (!freshPayloadValid(options, data)) {
      throw new Error(`Fetched ${kind} payload failed validation`);
    }
    const bytes = byteLength(JSON.stringify(data));
    emitStep(options, kind, stale !== undefined ? 'revalidated' : 'fetched', { started, bytes });
    return { value: data, stale: false };
  } catch (error) {
    return handleFetchFailure<T>(kind, options, { stale, error, started });
  }
}

async function requestBrowserRefresh(
  kind: string,
  url: string,
  stale: CacheInspection,
  options: CacheOptions,
): Promise<CachedLoadResult<unknown> | undefined> {
  try {
    const response = await fetch(url, { method: 'POST' });
    if (response.ok) {
      const refreshed = inspectCache(kind, options, await response.json());
      if (refreshed.ok) {
        if (refreshed.legacy) {
          warnLegacy(kind, options);
        }
        return {
          data: refreshed.data,
          fromCache: false,
          metadata: refreshed.metadata,
        };
      }
    }
  } catch {
    // Fall through to the warning and stale cache below.
  }
  if (stale.data !== undefined && options.staleFallback !== false) {
    console.warn(
      `${kind} cache at ${url} is stale (${stale.reason ?? 'validation failed'}) and could not be refreshed automatically. Run through the dev server with network access, or delete the cache file to refetch it.`,
    );
    return { data: stale.data, fromCache: true, metadata: stale.metadata };
  }
  return undefined;
}

function browserHit<T>(
  kind: string,
  url: string,
  inspection: CacheInspection,
  options: CacheOptions,
): CachedLoadResult<T> {
  if (inspection.legacy) {
    warnLegacy(kind, options);
  }
  emitStep(options, kind, 'cached', { bytes: inspection.metadata?.bytes, cache: url });
  return { data: inspection.data as T, fromCache: true, metadata: inspection.metadata };
}

async function readBrowserCacheForLoad(
  kind: string,
  url: string,
  options: CacheOptions,
): Promise<unknown> {
  try {
    return await readBrowserCache(kind, url);
  } catch (error) {
    if (isOffline(options)) {
      throw offlineMiss(kind, options, 'cache missing');
    }
    throw error;
  }
}

async function browserRefresh<T>(
  kind: string,
  url: string,
  stale: CacheInspection,
  options: CacheOptions,
): Promise<CachedLoadResult<T>> {
  const refreshed = await requestBrowserRefresh(kind, url, stale, options);
  if (refreshed) {
    emitStep(options, kind, 'revalidated', {
      bytes: refreshed.metadata?.bytes,
      cache: url,
    });
    return refreshed as CachedLoadResult<T>;
  }
  throw new CacheLoadError(
    `Failed to refresh ${kind} cache at ${url}. Run through the dev server with network access, or delete the cache file to refetch it.`,
    { code: 'upstream-failed' },
  );
}

function browserUrlOrThrow(kind: string, options: CacheOptions): string {
  const url = browserCacheUrl(options);
  if (!url) {
    throw new CacheLoadError(
      `Cannot read ${kind} data cache "${cacheLabel(options.cache)}" in the browser. Use cache: dataFile("<name>.json", import.meta.url) (or pass a "url" option), or run through the renderer dev server or build.`,
      { code: 'missing-cache' },
    );
  }
  return url;
}

function browserStaleInspection(
  inspection: CacheInspection,
  staleReason: string | undefined,
): CacheInspection {
  if (staleReason === undefined || !inspection.ok) {
    return inspection;
  }
  return { ...inspection, ok: false, reason: staleReason };
}

function browserOfflineReason(
  inspection: CacheInspection,
  usable: boolean,
  staleReason: string | undefined,
): string | undefined {
  return usable ? staleReason : (inspection.reason ?? 'cache missing');
}

async function loadBrowserResult<T>(
  kind: string,
  options: CacheOptions,
): Promise<CachedLoadResult<T>> {
  const url = browserUrlOrThrow(kind, options);
  const raw = await readBrowserCacheForLoad(kind, url, options);
  const inspection = inspectCache(kind, options, raw);
  const staleReason = ttlReason(inspection.metadata, options.ttlMs);
  const usable = inspection.ok && staleReason === undefined;
  if (usable && (!isRefresh(options) || isOffline(options))) {
    return browserHit<T>(kind, url, inspection, options);
  }
  if (isOffline(options)) {
    throw offlineMiss(kind, options, browserOfflineReason(inspection, usable, staleReason));
  }
  return browserRefresh<T>(kind, url, browserStaleInspection(inspection, staleReason), options);
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

async function writeCached<T>(
  runtime: BunRuntime,
  kind: string,
  options: ResolvedCacheOptions,
  data: T,
): Promise<CacheMetadata | undefined> {
  if (!freshPayloadValid(options, data)) {
    throw new CacheLoadError(`Refusing to cache invalid ${kind} data`, { code: 'invalid-cache' });
  }
  if (options.params === undefined) {
    await writeCacheText(runtime, options.cache, JSON.stringify(data));
    return undefined;
  }
  const extra = envelopeMetaFor(options, data);
  const payload = createCacheEnvelope(kind, options.params, data, extra);
  await writeCacheText(runtime, options.cache, JSON.stringify(payload));
  return payload.cache;
}

async function writeCacheText(
  runtime: BunRuntime,
  cache: string | URL,
  text: string,
): Promise<void> {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new CacheLoadError('Refusing to write an empty cache payload', { code: 'invalid-cache' });
  }
  if (dataCacheWritePaths(cache).length === 0) {
    await runtime.write(cache, text);
    return;
  }
  writeDataCache(cache, text);
}

function envelopeMetaFor(options: CacheOptions, data: unknown): CacheEnvelopeMeta | undefined {
  if (options.source === undefined && options.specVersion === undefined) {
    return undefined;
  }
  const extra: CacheEnvelopeMeta = {
    fetchedAt: new Date().toISOString(),
    bytes: byteLength(JSON.stringify(data)),
  };
  if (options.source !== undefined) {
    extra.source = options.source;
  }
  if (options.specVersion !== undefined) {
    extra.specVersion = options.specVersion;
  }
  return extra;
}

interface BunLoadOutcome<T> {
  result: CachedLoadResult<T>;
  memoize: boolean;
}

interface CachedState {
  usable: boolean;
  staleReason?: string;
}

function cachedState(cached: CacheInspection | undefined, options: CacheOptions): CachedState {
  if (!cached || !cached.ok) {
    return { usable: false };
  }
  const staleReason = ttlReason(cached.metadata, options.ttlMs);
  return { usable: staleReason === undefined, staleReason };
}

function staleInspectionFor(
  cached: CacheInspection | undefined,
  state: CachedState,
): CacheInspection | undefined {
  if (!cached) {
    return undefined;
  }
  if (cached.ok && state.staleReason !== undefined) {
    return { ...cached, ok: false, reason: state.staleReason };
  }
  return cached;
}

function offlineMissReason(
  cached: CacheInspection | undefined,
  state: CachedState,
): string | undefined {
  return state.usable ? state.staleReason : (cached?.reason ?? 'cache missing');
}

function bunCacheHit<T>(
  kind: string,
  cached: CacheInspection,
  options: ResolvedCacheOptions,
): BunLoadOutcome<T> {
  if (cached.legacy) {
    warnLegacy(kind, options);
  }
  emitStep(options, kind, 'cached', { bytes: cached.metadata?.bytes });
  return {
    result: { data: cached.data as T, fromCache: true, metadata: cached.metadata },
    memoize: true,
  };
}

async function loadBunResult<T>(
  runtime: BunRuntime,
  kind: string,
  options: ResolvedCacheOptions,
  fetchFresh: CachedFetcher<T>,
): Promise<BunLoadOutcome<T>> {
  const raw = await readBunCache(runtime, kind, options.cache);
  const cached = raw === undefined ? undefined : inspectCache(kind, options, raw);
  const state = cachedState(cached, options);
  const offline = isOffline(options);
  if (state.usable && cached && (!isRefresh(options) || offline)) {
    return bunCacheHit<T>(kind, cached, options);
  }
  if (offline) {
    throw offlineMiss(kind, options, offlineMissReason(cached, state));
  }
  const fresh = await fetchFreshResult(
    kind,
    options,
    fetchFresh,
    staleInspectionFor(cached, state),
  );
  if (fresh.stale) {
    return {
      result: { data: fresh.value, fromCache: true, metadata: fresh.metadata },
      memoize: false,
    };
  }
  const metadata = await writeCached(runtime, kind, options, fresh.value);
  return { result: { data: fresh.value, fromCache: false, metadata }, memoize: true };
}

function absorbFailure<T>(
  kind: string,
  options: CacheOptions,
  error: unknown,
): CachedLoadResult<T> | undefined {
  if (options.fallback === undefined && options.optional !== true) {
    return undefined;
  }
  warnOnceFailure(kind, options, error);
  emitProgress(options, {
    kind,
    label: options.label ?? kind,
    state: 'skipped',
    cache: cacheLabel(options.cache),
  });
  const data = options.fallback !== undefined ? options.fallback : undefined;
  return { data: data as T, fromCache: false, failed: true };
}

async function loadCachedBrowser<T>(
  kind: string,
  options: ResolvedCacheOptions,
  key: string,
): Promise<CachedLoadResult<T>> {
  try {
    const result = await loadBrowserResult<T>(kind, options);
    memoStore(key, result);
    return result;
  } catch (error) {
    const absorbed = absorbFailure<T>(kind, options, error);
    if (absorbed) {
      return absorbed;
    }
    throw error;
  }
}

interface BunLoadContext {
  runtime: BunRuntime;
  kind: string;
  options: ResolvedCacheOptions;
  key: string;
}

async function loadCachedBun<T>(
  context: BunLoadContext,
  fetchFresh: CachedFetcher<T>,
): Promise<CachedLoadResult<T>> {
  const { runtime, kind, options, key } = context;
  const flightKey = `${key}\0${isRefresh(options) ? 'refresh' : ''}\0${isOffline(options) ? 'offline' : ''}`;
  const existing = inflight.get(flightKey);
  if (existing) {
    return existing as Promise<CachedLoadResult<T>>;
  }
  const task = loadBunResult(runtime, kind, options, fetchFresh)
    .then((outcome) => {
      if (outcome.memoize) {
        memoStore(key, outcome.result);
      } else {
        resolvedMemo.delete(key);
      }
      return outcome.result;
    })
    .catch((error: unknown) => {
      const absorbed = absorbFailure<T>(kind, options, error);
      if (absorbed) {
        return absorbed;
      }
      throw error;
    });
  inflight.set(flightKey, task as Promise<CachedLoadResult<unknown>>);
  try {
    return await task;
  } finally {
    inflight.delete(flightKey);
  }
}

/**
 * Load cached JSON with full cache policy (memo, refresh/offline env, ttlMs, stale
 * fallback, optional/fallback) and return the payload plus cache metadata.
 *
 * @param kind Human-readable data kind (e.g. "OSM basemap").
 * @param options Cache location, request metadata, and policy options.
 * @param fetchFresh Fetches fresh data from the upstream source.
 */
export async function loadCachedJsonWithMeta<T>(
  kind: string,
  options: ResolvedCacheOptions,
  fetchFresh: CachedFetcher<T>,
): Promise<CachedLoadResult<T>> {
  const key = cacheKey(kind, options);
  const refresh = isRefresh(options);
  if (!refresh) {
    const memoized = memoHit<T>(key, options);
    if (memoized !== undefined) {
      return memoized;
    }
  }
  const runtime = bunRuntime();
  if (!runtime) {
    return loadCachedBrowser<T>(kind, options, key);
  }
  return loadCachedBun<T>({ runtime, kind, options, key }, fetchFresh);
}

/**
 * Load cached JSON in the browser, refreshing stale caches through the host dev server.
 *
 * When the cached file fails metadata or structural validation, the loader POSTs the
 * same URL so the renderer dev server can re-run the scene loaders in Bun (which
 * refetch stale data), then returns the regenerated JSON. Static hosts without the
 * refresh endpoint fall back to the stale cache with a warning. `offline: true` skips
 * the refresh request and reports `offline-miss` for missing or stale caches.
 *
 * @param kind Human-readable data kind used in error messages (e.g. "OSM basemap").
 * @param options Cache URL, request metadata, and validation options.
 */
export async function loadBrowserCachedJson<T = unknown>(
  kind: string,
  options: CacheOptions,
): Promise<T> {
  try {
    return (await loadBrowserResult<T>(kind, options)).data;
  } catch (error) {
    const absorbed = absorbFailure<T>(kind, options, error);
    if (absorbed) {
      return absorbed.data;
    }
    throw error;
  }
}

const ENVELOPE_EXTRA_KEYS = [
  'fetchedAt',
  'source',
  'bytes',
  'etag',
  'lastModified',
  'specVersion',
] as const;

/**
 * Wrap cached data in a metadata envelope for tools that write caches directly.
 *
 * @param kind Human-readable data kind (e.g. `'OSM basemap'`).
 * @param params Request parameters identifying the cached data.
 * @param data Payload to wrap.
 * @param extra Optional additive metadata (`fetchedAt`, `source`, `bytes`, `etag`, `lastModified`, `specVersion`).
 */
export function createCacheEnvelope<T>(
  kind: string,
  params: CacheParams,
  data: T,
  extra?: CacheEnvelopeMeta,
): CacheEnvelope<T> {
  const cache: CacheMetadata = { format: CACHE_FORMAT, version: CACHE_VERSION, kind, params };
  if (extra) {
    for (const key of ENVELOPE_EXTRA_KEYS) {
      const value = extra[key];
      if (value !== undefined) {
        (cache as unknown as Record<string, unknown>)[key] = value;
      }
    }
  }
  return { cache, data };
}

/**
 * Load JSON from a cache, fetching and writing it first when missing.
 *
 * When `options.params` is set, new cache files store metadata and existing metadata
 * is compared against the requested parameters; mismatches refetch. Legacy files
 * without metadata are accepted after structural validation with a one-time warning.
 * Resolved values are memoized per kind, cache location, URL, parameters, and spec
 * version, so repeated loads avoid re-reading and re-parsing the cache file;
 * `refresh: true` bypasses the memo and rewrites it.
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
  return (await loadCachedJsonWithMeta(kind, options, fetchFresh)).data;
}

/**
 * Register a callback run by `clearCacheMemo()`.
 *
 * @param listener Callback invoked when the memo clears.
 * @returns Unsubscribe function.
 */
export function onCacheMemoClear(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => clearListeners.delete(listener);
}

/** Clear memoized resolved cache values, one-time warnings, and registered clear listeners. */
export function clearCacheMemo(): void {
  resolvedMemo.clear();
  legacyWarned.clear();
  failureWarned.clear();
  for (const listener of clearListeners) {
    listener();
  }
}
