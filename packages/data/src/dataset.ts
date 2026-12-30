/**
 * @layout Callable lazy dataset descriptors with caching, provenance, and attribution
 *
 * `datasets(import.meta.url)` binds factories to a module's `src/data/` cache
 * directory. Each factory returns a callable `Dataset<T>` (a lazy loader plus `.meta`)
 * that performs no I/O until called, so `defineScene({ data })` and `resolveScene()`
 * work unchanged. Resolved values carry `.attribution` (renderer auto-credit) and a
 * non-enumerable `.provenance` record (`provenanceOf()`); derived datasets merge their
 * dependencies' credits. Cache policy options (`refresh`, `offline`, `ttlMs`,
 * `optional`, `fallback`, `staleFallback`) and failure codes are shared with
 * `cache.ts`; failures throw `DatasetError` naming the cache and a fix.
 */

import {
  type Attribution,
  type BBox,
  type GeoBounds,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  type GeoJSONGeometry,
  OSM_LAYERS,
  type OsmLayer,
  simplifyBasemap,
  type SimplifyBasemapOptions,
} from '@video/renderer';
import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';

import {
  attachAttribution,
  attributionOf,
  dedupeAttribution,
  KIGAM_ATTRIBUTION,
  NATURAL_EARTH_ATTRIBUTION,
  OSM_ATTRIBUTION,
  TERRAIN_ATTRIBUTION,
  type WithAttribution,
  withAttribution,
} from './attribution.ts';
import { type BBoxTuple, osmBBox, validatedBBox } from './bounds.ts';
import {
  type CachedFetcher,
  CacheLoadError,
  type CacheMetadata,
  type CacheParams,
  dataFile,
  type FetchHint,
  loadCachedJsonWithMeta,
  onCacheMemoClear,
  type ResolvedCacheOptions,
  stableStringify,
} from './cache.ts';
import {
  DEFAULT_GEOLOGY_SIMPLIFY_METRES,
  fetchKigamGeology,
  GEOLOGY_SPEC_VERSION,
  type GeologyData,
  KIGAM_WFS_ENDPOINT,
  type KigamFetchOptions,
} from './geology/fetch.ts';
import {
  basemapCacheParams,
  buildOsmQuery,
  classifyOsmTags,
  DEFAULT_OVERPASS_ENDPOINT,
  fetchOsm,
  fetchOsmRoute,
  OSM_ROUTE_SPEC_VERSION,
  osmBasemapSpec,
  type OsmRoute,
  type OverpassRequestOptions,
  overpassToGeoJSON,
  routeCacheParams,
} from './osm/fetch.ts';
import {
  fetchTerrainGrid,
  type TerrainFetchOptions,
  type TerrainGrid,
  TERRARIUM_TILE_URL,
} from './terrain/fetch.ts';
import type { WorldMap, WorldMapOptions, WorldResolution } from './world.ts';

/** Provenance recorded on every resolved dataset value (`provenanceOf()`). */
export interface DatasetProvenance {
  /** Human-readable kind, e.g. `'OSM basemap'`, `'derived'`, `'fixture'`. */
  kind: string;
  /** Canonical request parameters used to identify the payload. */
  params: CacheParams;
  /** Payload/spec version; bumping invalidates caches. */
  version: number;
  /** Upstream URL or source identifier, e.g. `'bundled:world-atlas'` or `'derived'`. */
  source: string;
  /** Attribution entries carried by the value. */
  attribution: Attribution[];
  /** Resolved cache path or URL (absent for bundled/derived datasets). */
  cache?: string;
  /** ISO-8601 fetch time from cache metadata, when known. */
  fetchedAt?: string;
  /** Payload size in bytes from cache metadata, when known. */
  bytes?: number;
  /** True when the value came from an existing cache (or bundled/derived resolution). */
  fromCache: boolean;
}

/** Cache and failure policy options accepted by every dataset descriptor. */
export interface DatasetOptions {
  /** Explicit cache path; default: `dataFile('<kindSlug>-<paramsHash8>.json', metaUrl)`. */
  cache?: string | URL;
  /** Human label for errors and progress (default: factory label or kind). */
  label?: string;
  /** Refetch even when a valid cache exists (`VIDEO_DATA_REFRESH=1` also enables). */
  refresh?: boolean;
  /** Never touch the network; throw `DatasetError('offline-miss')` on miss/stale (`VIDEO_DATA_OFFLINE=1` also enables). */
  offline?: boolean;
  /** Revalidate when cached payload metadata is older than `ttlMs` milliseconds. */
  ttlMs?: number;
  /** Resolve to `undefined` (warn once) on failure instead of throwing. */
  optional?: boolean;
  /** Resolve to this value (warn once) on failure instead of throwing. */
  fallback?: unknown;
  /** Return an existing stale cache when refetching fails (default true). */
  staleFallback?: boolean;
  /** Browser URL override for the cache file (legacy `CacheOptions.url`). */
  url?: string;
}

/** Metadata describing a dataset descriptor (available without I/O). */
export interface DatasetMeta {
  /** Human-readable kind, e.g. `'OSM basemap'`; also the cache metadata kind. */
  kind: string;
  /** Human label used in errors and progress. */
  label: string;
  /** Canonical request parameters hashed into the default cache filename. */
  params: CacheParams;
  /** Payload/spec version; bumping invalidates caches. */
  version: number;
  /** Upstream URL or source identifier. */
  source: string;
  /** Attribution entries attached to resolved values. */
  attribution: readonly Attribution[];
  /** Default auto cache filename (e.g. `'osm-basemap-3f9a2c1d.json'`); absent when bundled. */
  defaultFile?: string;
  /** Resolved cache path or URL; absent for bundled datasets. */
  cache?: string | URL;
  /** User-supplied dataset options. */
  options: DatasetOptions;
  /** Structural validation used for cached payloads. */
  validate: (data: unknown) => boolean;
}

/** Callable lazy loader; `T` is the resolved value type (usually `WithAttribution<Payload>`). */
export type Dataset<T> = (() => Promise<T>) & {
  /** Discriminator for dataset descriptors. */
  readonly kind: 'dataset';
  /** Descriptor metadata (kind, params, cache, attribution, validation). */
  readonly meta: DatasetMeta;
};

/** Machine-readable failure codes on `DatasetError`. */
export type DatasetErrorCode =
  | 'missing-cache'
  | 'offline-miss'
  | 'invalid-cache'
  | 'params-mismatch'
  | 'upstream-failed'
  | 'timeout';

/** Error thrown by dataset descriptors and cache loads, naming the cache and source. */
export class DatasetError extends Error {
  /** Machine-readable failure code. */
  readonly code: DatasetErrorCode;
  /** Dataset kind, e.g. `'OSM basemap'`. */
  readonly kind: string;
  /** Resolved cache path or URL involved in the failure. */
  readonly cache?: string;
  /** Upstream source involved in the failure. */
  readonly source?: string;

  constructor(
    message: string,
    init: {
      code: DatasetErrorCode;
      kind: string;
      cache?: string;
      source?: string;
      cause?: unknown;
    },
  ) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'DatasetError';
    this.code = init.code;
    this.kind = init.kind;
    this.cache = init.cache;
    this.source = init.source;
  }
}

/** Progress event emitted by dataset loads (`datasets(metaUrl, { onProgress })`). */
export interface DatasetProgressEvent {
  /** Dataset kind. */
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

/** One row of the browser-safe dataset manifest returned by `describeDatasets()`. */
export interface DatasetManifestEntry {
  /** Key in the input data map. */
  key: string;
  /** Dataset kind. */
  kind: string;
  /** Human label. */
  label: string;
  /** Canonical request parameters. */
  params: CacheParams;
  /** Payload/spec version. */
  version: number;
  /** Upstream source identifier. */
  source: string;
  /** Attribution entries. */
  attribution: readonly Attribution[];
  /** Default auto cache filename, when the dataset has one. */
  defaultFile?: string;
  /** Resolved cache path or URL, absent for bundled/derived datasets. */
  cache?: string;
  /** True when `optional: true` was requested. */
  optional: boolean;
  /** True when the dataset resolves without a cache file (bundled or derived). */
  bundled: boolean;
}

/** Options for `datasets()`. */
export interface DatasetKitOptions {
  /** Default cache directory URL/string (overrides the module's `src/data/`). */
  dir?: string | URL;
  /** Progress callback forwarded to every descriptor load. */
  onProgress?: (event: DatasetProgressEvent) => void;
}

/** Options for `d.osmBasemap()`. */
export interface OsmBasemapOptions extends OverpassRequestOptions {
  /** Geographic bounds (tuple or object in degrees). */
  bbox: GeoBounds;
  /** Restrict the fetch to these layers (default all `OSM_LAYERS`). */
  layers?: readonly OsmLayer[];
  /** Simplify geometry for drawing (default false). */
  simplify?: boolean | SimplifyBasemapOptions;
  /** Persist simplified geometry in the cache (default false). */
  persistSimplify?: boolean;
  /** Decimal places persisted for coordinates in new caches (default 5; `0` disables). */
  precision?: number;
  /** OSM tag keys kept on `feature.properties.tags` (e.g. `['height', 'building:levels']`). */
  keepTags?: readonly string[];
  /** Extra structural validation for cached payloads. */
  validate?: (data: unknown) => boolean;
}

/** Options for `d.osmRoute()`. */
export interface OsmRouteOptions extends OverpassRequestOptions {
  /** OSM relation id of the route. */
  relation: number;
  /** Extra structural validation for cached payloads. */
  validate?: (data: unknown) => boolean;
}

/** Options for `d.terrain()`. */
export interface TerrainOptions extends TerrainFetchOptions {
  /** Geographic bounds (tuple or object in degrees). */
  bbox: GeoBounds;
  /** Extra structural validation for cached payloads. */
  validate?: (data: unknown) => boolean;
}

/** Options for `d.geology()`. */
export interface GeologyOptions extends KigamFetchOptions {
  /** Geographic bounds (tuple or object in degrees). */
  bbox: GeoBounds;
  /** Extra structural validation for cached payloads. */
  validate?: (data: unknown) => boolean;
}

/** Options for `d.derive()`. */
export interface DeriveOptions {
  /** Human label for errors/progress (default `'derived'`). */
  label?: string;
  /** Recompute even when a memoized derived value exists. */
  refresh?: boolean;
  /** Resolve to `undefined` (warn once) when a dependency or `compute` fails. */
  optional?: boolean;
  /** Resolve to this value (warn once) when a dependency or `compute` fails. */
  fallback?: unknown;
}

/** Spec for the generic `d.define()` / `d.custom()` dataset escape hatch. */
export interface DatasetSpec<T = unknown> {
  /** Human-readable kind used in cache metadata, errors, and provenance. */
  kind: string;
  /** Human label for errors/progress (default: kind). */
  label?: string;
  /** Filename slug for auto caches (default: kebab-case of kind). */
  slug?: string;
  /** Canonical request params (default `{}`). */
  params?: CacheParams;
  /** Payload/spec version; bumping invalidates caches (default 1). */
  version?: number;
  /** Upstream URL or source identifier (default: kind). */
  source?: string;
  /** Attribution entries attached to resolved values. */
  attribution?: readonly Attribution[];
  /** Explicit cache path override. */
  cache?: string | URL;
  /** Structural validation for cached payloads. */
  validate?: (data: unknown) => boolean;
  /** Structural validation for legacy caches without metadata (default: `validate`). */
  validateLegacy?: (data: unknown) => boolean;
  /** Fetch fresh payload from upstream (cached descriptors). */
  fetch?: (hint: FetchHint) => Promise<T>;
  /** Resolve directly without a cache file (bundled/inline descriptors). */
  load?: () => Promise<T> | T;
  /** Finalize payload before attribution wrapping (e.g. attach nested credits). */
  finalize?: (payload: T, attribution: Attribution[]) => T;
  /** Cache and failure policy options. */
  options?: DatasetOptions;
}

/** Context passed to low-level dataset builders (kit binding or legacy wrapper owner). */
export interface DatasetFactoryContext {
  /** Module URL used for default cache locations. */
  metaUrl?: string | URL;
  /** Default cache directory (overrides `metaUrl`). */
  dir?: string | URL;
  /** Progress callback forwarded to loads. */
  onProgress?: (event: DatasetProgressEvent) => void;
  /** Owner name used in validation error messages (legacy wrappers). */
  owner?: string;
  /**
   * Write additive envelope metadata (`fetchedAt`, `source`, `bytes`, `specVersion`).
   * Defaults to true; legacy wrappers disable it to keep their four-field envelopes
   * identical to earlier releases and the data CLI.
   */
  envelopeMeta?: boolean;
}

/** Result type of a dataset factory given its options (widened by `optional`/`fallback`). */
export type DatasetResult<T, O> = O extends { optional: true }
  ? WithAttribution<T> | undefined
  : O extends { fallback: infer V }
    ? WithAttribution<T> | V
    : WithAttribution<T>;

/** Factories bound to one module URL by `datasets(metaUrl)`. */
export interface DatasetKit {
  /** Module URL the kit resolves default cache locations from. */
  readonly metaUrl: string | URL;
  /** Cached OSM basemap descriptor (auto cache `osm-basemap-<hash>.json`). */
  osmBasemap<const O extends OsmBasemapOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<GeoJSONFeatureCollection, O>>;
  /** Cached OSM route descriptor (auto cache `osm-route-<hash>.json`). */
  osmRoute<const O extends OsmRouteOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<OsmRoute, O>>;
  /** Cached terrain height grid descriptor (auto cache `terrain-<hash>.json`). */
  terrain<const O extends TerrainOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<TerrainGrid, O>>;
  /** Cached KIGAM geology descriptor (auto cache `geology-<hash>.json`). */
  geology<const O extends GeologyOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<GeologyData, O>>;
  /** Bundled world-atlas basemap descriptor (no cache file). */
  worldMap<const O extends WorldMapOptions & DatasetOptions = WorldMapOptions & DatasetOptions>(
    options?: O,
  ): Dataset<DatasetResult<WorldMap, O>>;
  /** Derived descriptor whose value merges its dependencies' deduped attribution. */
  derive<D extends Record<string, Dataset<unknown>>, T extends object>(
    deps: D,
    compute: (deps: { [K in keyof D]: Awaited<ReturnType<D[K]>> }) => T | Promise<T>,
    options?: DeriveOptions,
  ): Dataset<WithAttribution<T>>;
  /** Generic cached descriptor escape hatch for new data sources. */
  define<T>(spec: DatasetSpec<T>): Dataset<WithAttribution<T>>;
  /** Alias of `define()` for custom source descriptors. */
  custom<T>(spec: DatasetSpec<T>): Dataset<WithAttribution<T>>;
}

interface InternalDatasetSpec<T> {
  kind: string;
  label?: string;
  params: CacheParams;
  version: number;
  source: string;
  attribution: readonly Attribution[];
  defaultFile?: string;
  cache?: string | URL;
  validate: (data: unknown) => boolean;
  validateLegacy?: (data: unknown) => boolean;
  options: DatasetOptions;
  fetch?: CachedFetcher<T>;
  load?: () => Promise<T> | T;
  finalize?: (payload: T, attribution: Attribution[]) => T;
  creditsFor?: (payload: T) => readonly Attribution[];
  onProgress?: (event: DatasetProgressEvent) => void;
  envelopeMeta: boolean;
}

interface BasemapRequest {
  bbox: BBoxTuple;
  layers: readonly OsmLayer[];
  spec: string;
  simplify?: Required<SimplifyBasemapOptions>;
  precision: number;
  keepTags?: readonly string[];
}

interface BasemapInput {
  bbox: GeoBounds;
  layers?: readonly OsmLayer[];
  simplify?: boolean | SimplifyBasemapOptions;
  persistSimplify?: boolean;
  precision?: number;
  keepTags?: readonly string[];
}

const DEFAULT_PRECISION = 5;
const DEFAULT_SIMPLIFY_TOLERANCE = 0.00005;
const DEFAULT_SIMPLIFY_MIN_BUILDING_SIZE = 0.0001;
const DEFAULT_TERRAIN_ZOOM = 11;
const DEFAULT_TERRAIN_SIZE = 256;
const OVERPASS_USER_AGENT = 'video-renderer-osm/0.1 (https://github.com/jtpotato/video)';

const descriptorMemo = new Map<string, Promise<unknown>>();
const descriptorWarned = new Set<number>();
let datasetSequence = 0;

onCacheMemoClear(() => {
  descriptorMemo.clear();
  descriptorWarned.clear();
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

function envFlag(name: string): boolean {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  const value = env?.[name];
  return value === '1' || value === 'true';
}

function isRefreshRequested(options: DatasetOptions): boolean {
  return options.refresh === true || envFlag('VIDEO_DATA_REFRESH');
}

function cacheString(cache: string | URL | undefined): string | undefined {
  if (cache === undefined) {
    return undefined;
  }
  return typeof cache === 'string' ? cache : cache.href;
}

function normalizeDir(dir: string | URL): URL {
  const href = dir instanceof URL ? dir.href : dir;
  return new URL(href.endsWith('/') ? href : `${href}/`);
}

function kebabCase(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Hash canonical request parameters to 8 lowercase hex characters (FNV-1a over
 * `stableStringify(params)`); browser-safe and used for auto cache filenames.
 *
 * @param params Canonical request parameters.
 */
export function paramsHash(params: CacheParams): string {
  const source = stableStringify(params ?? {});
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Attach a provenance record non-enumerably to a resolved value (object or array).
 *
 * @param value Resolved dataset value.
 * @param provenance Provenance to record.
 */
export function attachProvenance<T>(value: T, provenance: DatasetProvenance): T {
  if (isObject(value)) {
    Object.defineProperty(value, 'provenance', {
      value: provenance,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  return value;
}

/**
 * Read provenance attached to a resolved value (enumerable or non-enumerable).
 *
 * @param value Any loaded data value.
 */
export function provenanceOf(value: unknown): DatasetProvenance | undefined {
  if (!isObject(value)) {
    return undefined;
  }
  const provenance = (value as { provenance?: unknown }).provenance;
  if (!isRecord(provenance) || typeof provenance.kind !== 'string') {
    return undefined;
  }
  return provenance as unknown as DatasetProvenance;
}

/**
 * Browser-safe dataset manifest (no I/O): one row per dataset for prefetch/status/docs/tests.
 *
 * @param data Record of dataset descriptors keyed by scene data key.
 */
export function describeDatasets(data: Record<string, Dataset<unknown>>): DatasetManifestEntry[] {
  return Object.entries(data).map(([key, dataset]) => manifestEntry(key, dataset.meta));
}

function manifestEntry(key: string, meta: DatasetMeta): DatasetManifestEntry {
  const entry: DatasetManifestEntry = {
    key,
    kind: meta.kind,
    label: meta.label,
    params: meta.params,
    version: meta.version,
    source: meta.source,
    attribution: meta.attribution,
    optional: meta.options.optional === true,
    bundled: meta.cache === undefined,
  };
  if (meta.defaultFile !== undefined) {
    entry.defaultFile = meta.defaultFile;
  }
  const cache = cacheString(meta.cache);
  if (cache !== undefined) {
    entry.cache = cache;
  }
  return entry;
}

const DATASET_OPTION_KEYS = [
  'cache',
  'label',
  'refresh',
  'offline',
  'ttlMs',
  'optional',
  'fallback',
  'staleFallback',
  'url',
] as const;

function pickDatasetOptions(options: DatasetOptions): DatasetOptions {
  const picked: DatasetOptions = {};
  for (const key of DATASET_OPTION_KEYS) {
    const value = options[key];
    if (value !== undefined) {
      (picked as Record<string, unknown>)[key] = value;
    }
  }
  return picked;
}

function resolveDatasetCache(
  explicit: string | URL | undefined,
  defaultFile: string,
  context: DatasetFactoryContext,
): string | URL {
  if (explicit !== undefined) {
    return explicit;
  }
  if (context.dir !== undefined) {
    return new URL(defaultFile, normalizeDir(context.dir));
  }
  if (context.metaUrl !== undefined) {
    return dataFile(defaultFile, context.metaUrl);
  }
  throw new Error(`Dataset cache "${defaultFile}" needs a cache file: pass cache or dir`);
}

function createDescriptor<T>(spec: InternalDatasetSpec<T>): Dataset<WithAttribution<T>> {
  const meta = createMeta(spec);
  const id = ++datasetSequence;
  const load = async (): Promise<WithAttribution<T>> => {
    const key = String(id);
    const memo = descriptorMemo.get(key);
    if (!isRefreshRequested(spec.options) && memo !== undefined) {
      return memo as Promise<WithAttribution<T>>;
    }
    const task = resolveDescriptor(spec, id).catch((error: unknown) => {
      descriptorMemo.delete(key);
      throw error;
    });
    if (!isRefreshRequested(spec.options)) {
      descriptorMemo.set(key, task);
    }
    return task;
  };
  const dataset = load as Dataset<WithAttribution<T>>;
  Object.defineProperty(dataset, 'kind', { value: 'dataset', enumerable: true });
  Object.defineProperty(dataset, 'meta', { value: meta, enumerable: true });
  return dataset;
}

function createMeta<T>(spec: InternalDatasetSpec<T>): DatasetMeta {
  return {
    kind: spec.kind,
    label: spec.label ?? spec.kind,
    params: spec.params,
    version: spec.version,
    source: spec.source,
    attribution: spec.attribution,
    defaultFile: spec.defaultFile,
    cache: spec.cache,
    options: { ...spec.options },
    validate: spec.validate,
  };
}

async function resolveDescriptor<T>(
  spec: InternalDatasetSpec<T>,
  id: number,
): Promise<WithAttribution<T>> {
  try {
    return await resolvePayload(spec);
  } catch (error) {
    if (spec.options.fallback !== undefined || spec.options.optional === true) {
      warnDescriptorFailure(spec, id, error);
      return (
        spec.options.fallback !== undefined ? spec.options.fallback : undefined
      ) as WithAttribution<T>;
    }
    throw toDatasetError(error, spec);
  }
}

function warnDescriptorFailure<T>(spec: InternalDatasetSpec<T>, id: number, error: unknown): void {
  if (descriptorWarned.has(id)) {
    return;
  }
  descriptorWarned.add(id);
  const fallback = spec.options.fallback !== undefined;
  const detail = spec.label ? ` (${spec.label})` : '';
  const message = error instanceof Error ? error.message : String(error);
  console.warn(
    `Optional ${spec.kind}${detail} failed; ${fallback ? 'using the fallback value' : 'continuing without it'} (${message}).`,
  );
}

function toDatasetError<T>(error: unknown, spec: InternalDatasetSpec<T>): DatasetError {
  if (error instanceof DatasetError) {
    return error;
  }
  const code = error instanceof CacheLoadError ? error.code : 'upstream-failed';
  const message = error instanceof Error ? error.message : String(error);
  return new DatasetError(message, {
    code,
    kind: spec.kind,
    cache: cacheString(spec.cache),
    source: spec.source,
    cause: error,
  });
}

const CACHE_POLICY_KEYS = [
  'refresh',
  'offline',
  'ttlMs',
  'staleFallback',
  'optional',
  'fallback',
  'label',
  'url',
] as const;

function cacheOptionsFor<T>(spec: InternalDatasetSpec<T>): ResolvedCacheOptions {
  if (spec.cache === undefined) {
    throw new Error(`Dataset "${spec.kind}" has no cache location`);
  }
  const cacheOptions: ResolvedCacheOptions = {
    cache: spec.cache,
    params: spec.params,
    validate: spec.validate,
    validateLegacy: spec.validateLegacy ?? spec.validate,
    onProgress: spec.onProgress,
  };
  if (spec.envelopeMeta) {
    cacheOptions.source = spec.source;
    cacheOptions.specVersion = spec.version;
  }
  for (const key of CACHE_POLICY_KEYS) {
    const value = spec.options[key];
    if (value !== undefined) {
      (cacheOptions as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return cacheOptions;
}

async function resolvePayload<T>(spec: InternalDatasetSpec<T>): Promise<WithAttribution<T>> {
  if (spec.load) {
    const payload = await spec.load();
    return finalizeValue(spec, payload, { fromCache: true });
  }
  const fetchFresh = spec.fetch;
  if (!fetchFresh) {
    throw new Error(`Dataset "${spec.kind}" needs a fetch() or load() function`);
  }
  const result = await loadCachedJsonWithMeta<T>(spec.kind, cacheOptionsFor(spec), fetchFresh);
  if (result.failed) {
    return result.data as WithAttribution<T>;
  }
  return finalizeValue(spec, result.data, {
    fromCache: result.fromCache,
    metadata: result.metadata,
  });
}

function finalizeValue<T>(
  spec: InternalDatasetSpec<T>,
  payload: T,
  info: { fromCache: boolean; metadata?: CacheMetadata },
): WithAttribution<T> {
  const source = spec.creditsFor ? spec.creditsFor(payload) : spec.attribution;
  const credits = source.map((entry) => ({ ...entry }));
  const finalized = spec.finalize ? spec.finalize(payload, credits) : payload;
  const wrapped = isObject(finalized)
    ? withAttribution(finalized, credits)
    : (finalized as WithAttribution<T>);
  const provenance: DatasetProvenance = {
    kind: spec.kind,
    params: spec.params,
    version: spec.version,
    source: spec.source,
    attribution: credits,
    cache: cacheString(spec.cache),
    fetchedAt: info.metadata?.fetchedAt,
    bytes: info.metadata?.bytes,
    fromCache: info.fromCache,
  };
  return attachProvenance(wrapped, provenance) as WithAttribution<T>;
}

function combineValidate(
  required: (data: unknown) => boolean,
  extra?: (data: unknown) => boolean,
): (data: unknown) => boolean {
  return (data) => required(data) && (extra ? extra(data) : true);
}

function isFeatureCollectionData(data: unknown): data is GeoJSONFeatureCollection {
  return isRecord(data) && data.type === 'FeatureCollection' && Array.isArray(data.features);
}

function matchesSpec(spec: string, extra?: (data: unknown) => boolean): (data: unknown) => boolean {
  return (data) =>
    isRecord(data) &&
    data.osmSpec === spec &&
    isFeatureCollectionData(data) &&
    (!extra || extra(data));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isLonLatData(value: unknown): boolean {
  return Array.isArray(value) && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);
}

function isRouteStationData(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (typeof value.name !== 'string' || !isLonLatData(value.location)) {
    return false;
  }
  return value.code === undefined || typeof value.code === 'string';
}

function isOsmRouteData(data: unknown): data is OsmRoute {
  if (!isRecord(data) || typeof data.name !== 'string' || typeof data.ref !== 'string') {
    return false;
  }
  if (!Array.isArray(data.path) || !data.path.every(isLonLatData)) {
    return false;
  }
  return Array.isArray(data.stations) && data.stations.every(isRouteStationData);
}

function validateSimplifyValue(name: string, value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`OSM basemap simplify.${name} must be a non-negative number, got "${value}"`);
  }
  return value;
}

function resolveSimplify(
  value: boolean | SimplifyBasemapOptions | undefined,
): Required<SimplifyBasemapOptions> | undefined {
  if (!value) {
    return undefined;
  }
  const options = value === true ? {} : value;
  return {
    tolerance: validateSimplifyValue('tolerance', options.tolerance ?? DEFAULT_SIMPLIFY_TOLERANCE),
    minBuildingSize: validateSimplifyValue(
      'minBuildingSize',
      options.minBuildingSize ?? DEFAULT_SIMPLIFY_MIN_BUILDING_SIZE,
    ),
  };
}

function resolvePrecision(value: number | undefined): number {
  const precision = value ?? DEFAULT_PRECISION;
  if (!Number.isInteger(precision) || precision < 0 || precision > 10) {
    throw new Error(`OSM basemap precision must be an integer between 0 and 10, got "${value}"`);
  }
  return precision;
}

function roundCoord(value: number, precision: number): number {
  if (precision === 0) {
    return value;
  }
  const factor = 10 ** precision;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function quantizeCoordinates(value: unknown, precision: number): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  if (typeof value[0] === 'number') {
    return value.map((part) => (typeof part === 'number' ? roundCoord(part, precision) : part));
  }
  return value.map((child) => quantizeCoordinates(child, precision));
}

function quantizeGeometry(geometry: GeoJSONGeometry, precision: number): GeoJSONGeometry {
  if (geometry.type === 'GeometryCollection') {
    return {
      ...geometry,
      geometries: geometry.geometries.map((child) => quantizeGeometry(child, precision)),
    };
  }
  return {
    ...geometry,
    coordinates: quantizeCoordinates(geometry.coordinates, precision),
  } as GeoJSONGeometry;
}

function quantizeBasemap(
  data: GeoJSONFeatureCollection,
  precision: number,
): GeoJSONFeatureCollection {
  if (precision === 0) {
    return data;
  }
  return {
    ...data,
    features: data.features.map((featureItem) =>
      featureItem.geometry
        ? { ...featureItem, geometry: quantizeGeometry(featureItem.geometry, precision) }
        : featureItem,
    ),
  };
}

function canonicalKeepTags(tags: readonly string[] | undefined): readonly string[] | undefined {
  if (!tags || tags.length === 0) {
    return undefined;
  }
  return [...new Set(tags.filter((tag) => tag.length > 0))].sort();
}

function basemapRequest(
  input: BasemapInput,
  owner: string,
): { request: BasemapRequest; simplify?: Required<SimplifyBasemapOptions> } {
  const box = osmBBox(input.bbox, owner);
  const layers = input.layers ?? OSM_LAYERS;
  const spec = osmBasemapSpec(layers);
  const simplify = resolveSimplify(input.simplify);
  if (input.persistSimplify && !simplify) {
    throw new Error(`${owner.replace(/\(\)$/, '')}: persistSimplify requires simplify`);
  }
  const precision = resolvePrecision(input.precision);
  const keepTags = canonicalKeepTags(input.keepTags);
  const request: BasemapRequest = {
    bbox: box,
    layers,
    spec,
    simplify: input.persistSimplify ? simplify : undefined,
    precision,
    keepTags,
  };
  return { request, simplify };
}

function basemapParams(request: BasemapRequest): CacheParams {
  const params = basemapCacheParams(
    request.bbox,
    request.layers,
    request.simplify,
    request.precision,
  );
  if (request.keepTags) {
    params.keepTags = [...request.keepTags];
  }
  return params;
}

function prepareFreshBasemap(
  data: GeoJSONFeatureCollection,
  request: BasemapRequest,
): GeoJSONFeatureCollection {
  const simplified = request.simplify ? simplifyBasemap(data, request.simplify) : data;
  return quantizeBasemap(simplified, request.precision);
}

function isLegacyBasemap(data: unknown): boolean {
  return isRecord(data) && typeof data.osmSpec === 'string';
}

function simplifyLoadedBasemap(
  data: GeoJSONFeatureCollection,
  simplify: Required<SimplifyBasemapOptions> | undefined,
  persisted: boolean,
): GeoJSONFeatureCollection {
  if (!simplify) {
    return data;
  }
  if (persisted && !isLegacyBasemap(data)) {
    return data;
  }
  return simplifyBasemap(data, simplify);
}

function requestOptions(options: OverpassRequestOptions): OverpassRequestOptions {
  return {
    endpoint: options.endpoint,
    timeoutMs: options.timeoutMs,
    retries: options.retries,
    retryDelayMs: options.retryDelayMs,
    fetchImpl: options.fetchImpl,
    sleepImpl: options.sleepImpl,
  };
}

function fetchRequestOptions(
  options: OverpassRequestOptions,
  hint: FetchHint,
): OverpassRequestOptions {
  const request = requestOptions(options);
  return hint.cached ? { ...request, retries: 0 } : request;
}

function isCoastlineElement(element: unknown): boolean {
  return (
    isRecord(element) &&
    element.type === 'way' &&
    isRecord(element.tags) &&
    element.tags.natural === 'coastline'
  );
}

function pickTags(
  tags: Record<string, unknown>,
  keepTags: readonly string[] | undefined,
): Record<string, string> | undefined {
  if (!keepTags || keepTags.length === 0) {
    return undefined;
  }
  const picked: Record<string, string> = {};
  let count = 0;
  for (const key of keepTags) {
    const value = tags[key];
    if (typeof value === 'string') {
      picked[key] = value;
      count++;
    }
  }
  return count > 0 ? picked : undefined;
}

function elementFeatureWithTags(
  element: unknown,
  request: BasemapRequest,
): GeoJSONFeature | undefined {
  if (!isRecord(element) || !isRecord(element.tags)) {
    return undefined;
  }
  const layer = classifyOsmTags(element.tags as Record<string, string>);
  if (!layer || !request.layers.includes(layer)) {
    return undefined;
  }
  const converted = overpassToGeoJSON({ elements: [element] }, { layers: request.layers });
  const featureItem = converted.features[0];
  if (!featureItem) {
    return undefined;
  }
  const tags = pickTags(element.tags, request.keepTags);
  if (tags) {
    featureItem.properties = { ...featureItem.properties, tags };
  }
  return featureItem;
}

function overpassWithTags(raw: unknown, request: BasemapRequest): GeoJSONFeatureCollection {
  const elements = isRecord(raw) && Array.isArray(raw.elements) ? raw.elements : [];
  const features: GeoJSONFeature[] = [];
  const coastline = elements.filter((element) => isCoastlineElement(element));
  if (coastline.length > 0 && request.layers.includes('ocean')) {
    const ocean = overpassToGeoJSON(
      { elements: coastline },
      { layers: request.layers, bbox: request.bbox },
    );
    features.push(...ocean.features);
  }
  for (const element of elements) {
    const converted = elementFeatureWithTags(element, request);
    if (converted) {
      features.push(converted);
    }
  }
  return { type: 'FeatureCollection', features };
}

async function fetchOverpassRaw(query: string, options: OverpassRequestOptions): Promise<unknown> {
  const endpoint = options.endpoint ?? DEFAULT_OVERPASS_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? 90_000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': OVERPASS_USER_AGENT,
    },
    body: new URLSearchParams({ data: query }).toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Overpass request failed (HTTP ${response.status})`);
  }
  return response.json();
}

async function fetchBasemapPayload(
  request: BasemapRequest,
  options: OverpassRequestOptions,
  hint: FetchHint,
): Promise<GeoJSONFeatureCollection> {
  const requestOpts = fetchRequestOptions(options, hint);
  if (request.keepTags && request.keepTags.length > 0) {
    const raw = await fetchOverpassRaw(buildOsmQuery(request.bbox, request.layers), requestOpts);
    return prepareFreshBasemap(overpassWithTags(raw, request), request);
  }
  const data = await fetchOsm(request.bbox, { ...requestOpts, layers: request.layers });
  return prepareFreshBasemap(data, request);
}

/**
 * Build an OSM basemap descriptor bound to explicit options (kit and legacy wrapper).
 *
 * @param options Basemap options plus dataset cache policy.
 * @param context Cache location and progress context.
 */
export function osmBasemapDataset(
  options: OsmBasemapOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<GeoJSONFeatureCollection>> {
  const owner = context.owner ?? 'osmBasemap()';
  const { request, simplify } = basemapRequest(options, owner);
  const params = basemapParams(request);
  const defaultFile = `osm-basemap-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const validate = combineValidate(isFeatureCollectionData, options.validate);
  const validateLegacy = combineValidate(matchesSpec(request.spec), options.validate);
  const spec: InternalDatasetSpec<GeoJSONFeatureCollection> = {
    kind: 'OSM basemap',
    label: options.label,
    params,
    version: 1,
    source: options.endpoint ?? DEFAULT_OVERPASS_ENDPOINT,
    attribution: [OSM_ATTRIBUTION],
    defaultFile,
    cache,
    validate,
    validateLegacy,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: (hint) => fetchBasemapPayload(request, options, hint),
    finalize: (payload) => simplifyLoadedBasemap(payload, simplify, request.simplify !== undefined),
  };
  return createDescriptor(spec);
}

/**
 * Build an OSM route descriptor bound to explicit options (kit and legacy wrapper).
 *
 * @param options Route options plus dataset cache policy.
 * @param context Cache location and progress context.
 */
export function osmRouteDataset(
  options: OsmRouteOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<OsmRoute>> {
  const relationId = options.relation;
  const params = routeCacheParams(relationId);
  const defaultFile = `osm-route-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const validate = combineValidate(isOsmRouteData, options.validate);
  const spec: InternalDatasetSpec<OsmRoute> = {
    kind: 'OSM route',
    label: options.label,
    params,
    version: OSM_ROUTE_SPEC_VERSION,
    source: options.endpoint ?? DEFAULT_OVERPASS_ENDPOINT,
    attribution: [OSM_ATTRIBUTION],
    defaultFile,
    cache,
    validate,
    validateLegacy: validate,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: (hint) => fetchOsmRoute(relationId, fetchRequestOptions(options, hint)),
    finalize: (route, credits) => {
      attachAttribution(route.path, credits);
      for (const station of route.stations) {
        attachAttribution(station.location, credits);
      }
      return route;
    },
  };
  return createDescriptor(spec);
}

function isBbox(value: unknown): value is [number, number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((part) => typeof part === 'number' && Number.isFinite(part))
  );
}

function isTerrainGridData(data: unknown): data is TerrainGrid {
  if (!isRecord(data) || !isBbox(data.bbox)) {
    return false;
  }
  if (!Number.isInteger(data.cols) || !Number.isInteger(data.rows)) {
    return false;
  }
  const cols = data.cols as number;
  const rows = data.rows as number;
  if (!Array.isArray(data.heights) || data.heights.length !== cols * rows) {
    return false;
  }
  return typeof data.min === 'number' && typeof data.max === 'number';
}

function sameBbox(a: BBox, b: BBoxTuple): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

function matchesTerrainRequest(
  bbox: BBoxTuple,
  options: TerrainOptions,
): (data: unknown) => boolean {
  return (data) => {
    if (!isTerrainGridData(data) || !sameBbox(data.bbox, bbox)) {
      return false;
    }
    if (options.cols !== undefined && data.cols !== options.cols) {
      return false;
    }
    if (options.rows !== undefined && data.rows !== options.rows) {
      return false;
    }
    return true;
  };
}

function terrainParams(bbox: BBoxTuple, options: TerrainOptions): CacheParams {
  const params: CacheParams = {
    bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
    zoom: options.zoom ?? DEFAULT_TERRAIN_ZOOM,
    size: options.size ?? DEFAULT_TERRAIN_SIZE,
    tileUrl: options.tileUrl ?? TERRARIUM_TILE_URL,
  };
  if (options.cols !== undefined) {
    params.cols = options.cols;
  }
  if (options.rows !== undefined) {
    params.rows = options.rows;
  }
  return params;
}

function terrainFetchOptions(options: TerrainOptions): TerrainFetchOptions {
  return {
    zoom: options.zoom,
    size: options.size,
    cols: options.cols,
    rows: options.rows,
    tileUrl: options.tileUrl,
    fetchImpl: options.fetchImpl,
  };
}

/**
 * Build a terrain grid descriptor bound to explicit options (kit and legacy wrapper).
 *
 * @param options Terrain options plus dataset cache policy.
 * @param context Cache location and progress context.
 */
export function terrainDataset(
  options: TerrainOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<TerrainGrid>> {
  const owner = context.owner ?? 'terrain()';
  const box = validatedBBox(options.bbox, owner);
  const params = terrainParams(box, options);
  const defaultFile = `terrain-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const validate = combineValidate(matchesTerrainRequest(box, options), options.validate);
  const spec: InternalDatasetSpec<TerrainGrid> = {
    kind: 'terrain grid',
    label: options.label,
    params,
    version: 1,
    source: options.tileUrl ?? TERRARIUM_TILE_URL,
    attribution: [TERRAIN_ATTRIBUTION],
    defaultFile,
    cache,
    validate,
    validateLegacy: validate,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: () => fetchTerrainGrid(box, terrainFetchOptions(options)),
  };
  return createDescriptor(spec);
}

function isFeatureCollection(value: unknown): boolean {
  return isRecord(value) && value.type === 'FeatureCollection' && Array.isArray(value.features);
}

function isGeologyData(data: unknown): data is GeologyData {
  return isRecord(data) && isFeatureCollection(data.lithology) && isFeatureCollection(data.faults);
}

function geologyParams(bbox: BBoxTuple, options: GeologyOptions): CacheParams {
  return {
    bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
    simplifyMetres: options.simplifyMetres ?? DEFAULT_GEOLOGY_SIMPLIFY_METRES,
    endpoint: options.endpoint ?? KIGAM_WFS_ENDPOINT,
    spec: GEOLOGY_SPEC_VERSION,
  };
}

function geologyFetchOptions(options: GeologyOptions): KigamFetchOptions {
  return {
    simplifyMetres: options.simplifyMetres,
    endpoint: options.endpoint,
    fetchImpl: options.fetchImpl,
  };
}

/**
 * Build a KIGAM geology descriptor bound to explicit options (kit and legacy wrapper).
 *
 * @param options Geology options plus dataset cache policy.
 * @param context Cache location and progress context.
 */
export function geologyDataset(
  options: GeologyOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<GeologyData>> {
  const owner = context.owner ?? 'geology()';
  const box = validatedBBox(options.bbox, owner);
  const params = geologyParams(box, options);
  const defaultFile = `geology-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const validate = combineValidate(isGeologyData, options.validate);
  const spec: InternalDatasetSpec<GeologyData> = {
    kind: 'KIGAM geology',
    label: options.label,
    params,
    version: GEOLOGY_SPEC_VERSION,
    source: options.endpoint ?? KIGAM_WFS_ENDPOINT,
    attribution: [KIGAM_ATTRIBUTION],
    defaultFile,
    cache,
    validate,
    validateLegacy: validate,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: () => fetchKigamGeology(box, geologyFetchOptions(options)),
    finalize: (data, credits) => {
      attachAttribution(data.lithology, credits);
      attachAttribution(data.faults, credits);
      return data;
    },
  };
  return createDescriptor(spec);
}

type WorldTopology = Topology<{
  countries: GeometryCollection<{ name: string }>;
  land: GeometryCollection;
}>;

async function loadWorldTopology(resolution: WorldResolution): Promise<WorldTopology> {
  if (resolution === '50m') {
    const mod = await import('world-atlas/countries-50m.json');
    return mod.default as unknown as WorldTopology;
  }
  const mod = await import('world-atlas/countries-110m.json');
  return mod.default as unknown as WorldTopology;
}

async function decodeWorldMap(resolution: WorldResolution): Promise<WorldMap> {
  const topology = await loadWorldTopology(resolution);
  return {
    countries: feature(topology, topology.objects.countries) as unknown as GeoJSONFeatureCollection,
    borders: mesh(topology, topology.objects.countries) as unknown as GeoJSONGeometry,
    land: feature(topology, topology.objects.land) as unknown as GeoJSONFeatureCollection,
  };
}

/**
 * Build a bundled world-atlas map descriptor (no cache file, no network).
 *
 * @param options Resolution and dataset policy options.
 * @param context Progress context.
 */
export function worldMapDataset(
  options: WorldMapOptions & DatasetOptions = {},
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<WorldMap>> {
  const resolution = options.resolution ?? '110m';
  const params: CacheParams = { resolution };
  const spec: InternalDatasetSpec<WorldMap> = {
    kind: 'World map',
    label: options.label,
    params,
    version: 1,
    source: 'bundled:world-atlas',
    attribution: [NATURAL_EARTH_ATTRIBUTION],
    validate: (data) =>
      isRecord(data) && isRecord(data.countries) && isRecord(data.borders) && isRecord(data.land),
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    load: () => decodeWorldMap(resolution),
    finalize: (map, credits) => {
      attachAttribution(map.countries, credits);
      attachAttribution(map.borders, credits);
      attachAttribution(map.land, credits);
      return map;
    },
  };
  return createDescriptor(spec);
}

function validateDefineSpec<T>(spec: DatasetSpec<T>): void {
  if (typeof spec.kind !== 'string' || spec.kind.length === 0) {
    throw new Error('define() requires a non-empty kind');
  }
  if (!spec.fetch && !spec.load) {
    throw new Error(`Dataset "${spec.kind}" needs a fetch() or load() function`);
  }
}

interface DefineLayout {
  params: CacheParams;
  version: number;
  defaultFile?: string;
  cache?: string | URL;
  validate: (data: unknown) => boolean;
}

function defineCacheLocation<T>(
  spec: DatasetSpec<T>,
  params: CacheParams,
  context: DatasetFactoryContext,
): { defaultFile?: string; cache?: string | URL } {
  if (spec.load !== undefined) {
    return {};
  }
  const defaultFile = `${spec.slug ?? kebabCase(spec.kind)}-${paramsHash(params)}.json`;
  const explicit = spec.cache ?? spec.options?.cache;
  return { defaultFile, cache: resolveDatasetCache(explicit, defaultFile, context) };
}

function defineLayout<T>(spec: DatasetSpec<T>, context: DatasetFactoryContext): DefineLayout {
  const params = spec.params ?? {};
  const location = defineCacheLocation(spec, params, context);
  return {
    params,
    version: spec.version ?? 1,
    defaultFile: location.defaultFile,
    cache: location.cache,
    validate: spec.validate ?? (() => true),
  };
}

function defineOptions<T>(spec: DatasetSpec<T>): DatasetOptions {
  const options = spec.options;
  const cache = options?.cache ?? spec.cache;
  return pickDatasetOptions({ ...options, cache });
}

function defineLabel<T>(spec: DatasetSpec<T>): string | undefined {
  return spec.label ?? spec.options?.label;
}

/**
 * Build a generic dataset descriptor from a spec (cached via `fetch` or bundled via
 * `load`); used by `d.define()` / `d.custom()` for new data sources.
 *
 * @param spec Dataset specification.
 * @param context Cache location and progress context.
 */
export function defineDataset<T>(
  spec: DatasetSpec<T>,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<T>> {
  validateDefineSpec(spec);
  const layout = defineLayout(spec, context);
  const internal: InternalDatasetSpec<T> = {
    kind: spec.kind,
    label: defineLabel(spec),
    params: layout.params,
    version: layout.version,
    source: spec.source ?? spec.kind,
    attribution: spec.attribution ?? [],
    defaultFile: layout.defaultFile,
    cache: layout.cache,
    validate: layout.validate,
    validateLegacy: spec.validateLegacy ?? layout.validate,
    options: defineOptions(spec),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: spec.fetch,
    load: spec.load,
    finalize: spec.finalize,
  };
  return createDescriptor(internal);
}

async function resolveDeriveValues<D extends Record<string, Dataset<unknown>>>(
  deps: D,
  keys: readonly (keyof D & string)[],
): Promise<{ input: { [K in keyof D]: Awaited<ReturnType<D[K]>> }; credits: Attribution[] }> {
  const values = await Promise.all(keys.map((key) => deps[key]!()));
  const entries = keys.flatMap((_key, index) => [...(attributionOf(values[index]) ?? [])]);
  const input = Object.fromEntries(keys.map((key, index) => [key, values[index]])) as {
    [K in keyof D]: Awaited<ReturnType<D[K]>>;
  };
  return { input, credits: dedupeAttribution(entries) };
}

/**
 * Build a derived dataset descriptor: awaits dependency descriptors, runs `compute`,
 * merges their deduped attribution, and records `'derived'` provenance.
 *
 * @param deps Dependency descriptors keyed by argument name.
 * @param compute Pure function receiving resolved dependency values.
 * @param options Label and failure policy options.
 */
export function deriveDataset<D extends Record<string, Dataset<unknown>>, T extends object>(
  deps: D,
  compute: (deps: { [K in keyof D]: Awaited<ReturnType<D[K]>> }) => T | Promise<T>,
  options: DeriveOptions = {},
): Dataset<WithAttribution<T>> {
  const keys = Object.keys(deps) as (keyof D & string)[];
  const attribution = dedupeAttribution(
    keys.flatMap((key) => [...(deps[key]?.meta.attribution ?? [])]),
  );
  const datasetOptions = pickDatasetOptions({
    label: options.label,
    refresh: options.refresh,
    optional: options.optional,
    fallback: options.fallback,
  });
  const spec: InternalDatasetSpec<T> = {
    kind: 'derived',
    label: options.label ?? 'derived',
    params: {},
    version: 1,
    source: 'derived',
    attribution,
    validate: (data) => data !== undefined,
    options: datasetOptions,
    envelopeMeta: true,
    load: async () => {
      const { input, credits } = await resolveDeriveValues(deps, keys);
      const result = await compute(input);
      const merged = dedupeAttribution([...credits, ...(attributionOf(result) ?? [])]);
      if (isObject(result)) {
        attachAttribution(result, merged);
      }
      return result;
    },
    creditsFor: (payload) => attributionOf(payload) ?? [],
  };
  return createDescriptor(spec);
}

/**
 * Bind dataset factories to a module URL; default caches resolve under its
 * `src/data/` directory (or `options.dir`).
 *
 * @param metaUrl Usually `import.meta.url` of the module defining datasets.
 * @param options Default cache directory and progress callback.
 */
export function datasets(metaUrl: string | URL, options: DatasetKitOptions = {}): DatasetKit {
  const context: DatasetFactoryContext = {
    metaUrl,
    dir: options.dir,
    onProgress: options.onProgress,
  };
  return {
    metaUrl,
    osmBasemap: ((factoryOptions: OsmBasemapOptions & DatasetOptions) =>
      osmBasemapDataset(factoryOptions, context)) as unknown as DatasetKit['osmBasemap'],
    osmRoute: ((factoryOptions: OsmRouteOptions & DatasetOptions) =>
      osmRouteDataset(factoryOptions, context)) as unknown as DatasetKit['osmRoute'],
    terrain: ((factoryOptions: TerrainOptions & DatasetOptions) =>
      terrainDataset(factoryOptions, context)) as unknown as DatasetKit['terrain'],
    geology: ((factoryOptions: GeologyOptions & DatasetOptions) =>
      geologyDataset(factoryOptions, context)) as unknown as DatasetKit['geology'],
    worldMap: ((factoryOptions: WorldMapOptions & DatasetOptions = {}) =>
      worldMapDataset(factoryOptions, context)) as unknown as DatasetKit['worldMap'],
    derive: ((
      deps: Record<string, Dataset<unknown>>,
      compute: (deps: Record<string, unknown>) => object | Promise<object>,
      deriveOptions?: DeriveOptions,
    ) => deriveDataset(deps, compute, deriveOptions)) as unknown as DatasetKit['derive'],
    define: ((spec: DatasetSpec<unknown>) =>
      defineDataset(spec, context)) as unknown as DatasetKit['define'],
    custom: ((spec: DatasetSpec<unknown>) =>
      defineDataset(spec, context)) as unknown as DatasetKit['custom'],
  };
}
