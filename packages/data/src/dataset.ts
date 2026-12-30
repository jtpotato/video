/** @layout Callable lazy dataset descriptors with caching, provenance, and attribution */

import {
  type Attribution,
  type GeoBounds,
  type GeoJSONFeatureCollection,
  type GeoJSONGeometry,
  OSM_LAYERS,
  type OsmLayer,
  simplifyBasemap,
  type SimplifyBasemapOptions,
} from '@video/renderer';
import { feature, mesh } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';

import { dataFetchHint } from './adapters/hints.ts';
import { adapterFor } from './adapters/index.ts';
import type { Adapter, AdapterContext } from './adapters/types.ts';
import { isRecord, matchesOsmSpec } from './adapters/validate.ts';
import {
  attachAttribution,
  attributionOf,
  dedupeAttribution,
  KIGAM_ATTRIBUTION,
  NATURAL_EARTH_ATTRIBUTION,
  OSM_ATTRIBUTION,
  OWID_ATTRIBUTION,
  TERRAIN_ATTRIBUTION,
  USGS_ATTRIBUTION,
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
  DEFAULT_EARTHQUAKE_MIN_MAGNITUDE,
  DEFAULT_EARTHQUAKE_WINDOW,
  EARTHQUAKE_SPEC_VERSION,
  earthquakeMinMagnitude,
  type EarthquakeQueryOptions,
  type EarthquakeRow,
  earthquakeWindow,
  USGS_EARTHQUAKE_FEED,
} from './earthquakes.ts';
import {
  DEFAULT_GEOLOGY_SIMPLIFY_METRES,
  GEOLOGY_SPEC_VERSION,
  type GeologyData,
  KIGAM_WFS_ENDPOINT,
  type KigamFetchOptions,
} from './geology/fetch.ts';
import {
  basemapCacheParams,
  DEFAULT_OVERPASS_ENDPOINT,
  OSM_ROUTE_SPEC_VERSION,
  osmBasemapSpec,
  type OsmRoute,
  type OverpassRequestOptions,
  routeCacheParams,
} from './osm/fetch.ts';
import {
  OWID_GRAPHER_ENDPOINT,
  OWID_KIND,
  owidChart,
  type OwidData,
  owidEntities,
  type OwidFetchOptions,
  type OwidFilters,
} from './owid.ts';
import {
  DEFAULT_PLACES_RESOLUTION,
  filterPlaces,
  NATURAL_EARTH_PLACES_ENDPOINT,
  type PlaceColumn,
  PLACES_RESOLUTIONS,
  PLACES_SPEC_VERSION,
  type PlacesData,
  type PlacesResolution,
  placesSourceUrl,
} from './places.ts';
import type { RasterData } from './raster/adapter.ts';
import {
  autoGibsZoom,
  GIBS_ENDPOINT,
  gibsAttribution,
  type GibsLayer,
  gibsLayer,
} from './raster/gibs.ts';
import type { TerrainFetchOptions, TerrainGrid } from './terrain/fetch.ts';
import { TERRARIUM_TILE_URL } from './terrain/fetch.ts';
import type { WorldMap, WorldMapOptions, WorldResolution } from './world.ts';

export interface DatasetProvenance {
  kind: string;
  params: CacheParams;
  version: number;
  source: string;
  attribution: Attribution[];
  cache?: string;
  fetchedAt?: string;
  bytes?: number;
  fromCache: boolean;
}

export interface DatasetOptions {
  cache?: string | URL;
  label?: string;
  refresh?: boolean;
  offline?: boolean;
  ttlMs?: number;
  optional?: boolean;
  fallback?: unknown;
  staleFallback?: boolean;
  url?: string;
}

export interface DatasetMeta {
  kind: string;
  label: string;
  params: CacheParams;
  version: number;
  source: string;
  attribution: readonly Attribution[];
  defaultFile?: string;
  cache?: string | URL;
  options: DatasetOptions;
  validate: (data: unknown) => boolean;
}

export type Dataset<T> = (() => Promise<T>) & {
  readonly kind: 'dataset';
  readonly meta: DatasetMeta;
};

export type DatasetErrorCode =
  | 'missing-cache'
  | 'offline-miss'
  | 'invalid-cache'
  | 'params-mismatch'
  | 'upstream-failed'
  | 'timeout';

export class DatasetError extends Error {
  readonly code: DatasetErrorCode;
  readonly kind: string;
  readonly cache?: string;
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

export interface DatasetProgressEvent {
  kind: string;
  label: string;
  state: 'cached' | 'fetching' | 'fetched' | 'revalidated' | 'stale' | 'failed' | 'skipped';
  ms?: number;
  bytes?: number;
  cache?: string;
}

export interface DatasetManifestEntry {
  key: string;
  kind: string;
  label: string;
  params: CacheParams;
  version: number;
  source: string;
  attribution: readonly Attribution[];
  defaultFile?: string;
  cache?: string;
  optional: boolean;
  bundled: boolean;
}

export interface DatasetKitOptions {
  dir?: string | URL;
  onProgress?: (event: DatasetProgressEvent) => void;
}

export interface OsmBasemapOptions extends OverpassRequestOptions {
  bbox: GeoBounds;
  layers?: readonly OsmLayer[];
  simplify?: boolean | SimplifyBasemapOptions;
  persistSimplify?: boolean;
  precision?: number;
  keepTags?: readonly string[];
  validate?: (data: unknown) => boolean;
}

export interface OsmRouteOptions extends OverpassRequestOptions {
  relation: number;
  validate?: (data: unknown) => boolean;
}

export interface TerrainOptions extends TerrainFetchOptions {
  bbox: GeoBounds;
  validate?: (data: unknown) => boolean;
}

export interface GeologyOptions extends KigamFetchOptions {
  bbox: GeoBounds;
  validate?: (data: unknown) => boolean;
}

export interface RasterOptions {
  source?: 'gibs';
  layer: string;
  date?: string;
  bbox?: GeoBounds;
  zoom?: number;
  endpoint?: string;
  validate?: (data: unknown) => boolean;
}

export interface EarthquakesOptions extends EarthquakeQueryOptions {
  minMagnitude?: number;
  window?: EarthquakeQueryOptions['window'];
  validate?: (data: unknown) => boolean;
}

export interface OwidOptions extends OwidFetchOptions, OwidFilters {
  chart: string;
  validate?: (data: unknown) => boolean;
}

export interface PlacesOptions {
  resolution?: PlacesResolution;
  minPopulation?: number;
  max?: number;
  columns?: readonly PlaceColumn[];
  endpoint?: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  validate?: (data: unknown) => boolean;
}

export interface DeriveOptions {
  label?: string;
  refresh?: boolean;
  optional?: boolean;
  fallback?: unknown;
}

export interface DatasetSpec<T = unknown> {
  kind: string;
  label?: string;
  slug?: string;
  params?: CacheParams;
  version?: number;
  source?: string;
  attribution?: readonly Attribution[];
  cache?: string | URL;
  validate?: (data: unknown) => boolean;
  validateLegacy?: (data: unknown) => boolean;
  fetch?: (hint: FetchHint) => Promise<T>;
  load?: () => Promise<T> | T;
  finalize?: (payload: T, attribution: Attribution[]) => T;
  options?: DatasetOptions;
}

export interface DatasetFactoryContext {
  metaUrl?: string | URL;
  dir?: string | URL;
  onProgress?: (event: DatasetProgressEvent) => void;
  owner?: string;
  envelopeMeta?: boolean;
}

export type DatasetResult<T, O> = O extends { optional: true }
  ? WithAttribution<T> | undefined
  : O extends { fallback: infer V }
    ? WithAttribution<T> | V
    : WithAttribution<T>;

export interface DatasetKit {
  readonly metaUrl: string | URL;
  osmBasemap<const O extends OsmBasemapOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<GeoJSONFeatureCollection, O>>;
  osmRoute<const O extends OsmRouteOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<OsmRoute, O>>;
  terrain<const O extends TerrainOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<TerrainGrid, O>>;
  geology<const O extends GeologyOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<GeologyData, O>>;
  earthquakes<
    const O extends EarthquakesOptions & DatasetOptions = EarthquakesOptions & DatasetOptions,
  >(
    options?: O,
  ): Dataset<DatasetResult<EarthquakeRow[], O>>;
  owid<const O extends OwidOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<OwidData, O>>;
  places<const O extends PlacesOptions & DatasetOptions = PlacesOptions & DatasetOptions>(
    options?: O,
  ): Dataset<DatasetResult<PlacesData, O>>;
  worldMap<const O extends WorldMapOptions & DatasetOptions = WorldMapOptions & DatasetOptions>(
    options?: O,
  ): Dataset<DatasetResult<WorldMap, O>>;
  raster<const O extends RasterOptions & DatasetOptions>(
    options: O,
  ): Dataset<DatasetResult<RasterData, O>>;
  derive<D extends Record<string, Dataset<unknown>>, T extends object>(
    deps: D,
    compute: (deps: { [K in keyof D]: Awaited<ReturnType<D[K]>> }) => T | Promise<T>,
    options?: DeriveOptions,
  ): Dataset<WithAttribution<T>>;
  define<T>(spec: DatasetSpec<T>): Dataset<WithAttribution<T>>;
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

const descriptorMemo = new Map<string, Promise<unknown>>();
const descriptorWarned = new Set<number>();
let datasetSequence = 0;

onCacheMemoClear(() => {
  descriptorMemo.clear();
  descriptorWarned.clear();
});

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

export function paramsHash(params: CacheParams): string {
  const source = stableStringify(params ?? {});
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index++) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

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

function stripOldFetchHint(message: string): string {
  return message
    .replace(/\s*Check your network connection and retry, or run `[^`]+` to prefetch it\./, '')
    .replace(/\s*Run `[^`]+` online to download it, then retry offline\./, '')
    .trim();
}

function datasetErrorMessage<T>(
  spec: InternalDatasetSpec<T>,
  code: DatasetErrorCode,
  base: string,
): string {
  const cache = cacheString(spec.cache);
  const hint = dataFetchHint({ cache });
  if (code === 'missing-cache' || code === 'offline-miss') {
    const subject = spec.label ?? spec.kind;
    return `Missing cached data for "${subject}" (${cache ?? 'no cache file'}). ${hint}`;
  }
  return `${stripOldFetchHint(base)} ${hint}`;
}

function toDatasetError<T>(error: unknown, spec: InternalDatasetSpec<T>): DatasetError {
  if (error instanceof DatasetError) {
    return error;
  }
  const code = error instanceof CacheLoadError ? error.code : 'upstream-failed';
  const base = error instanceof Error ? error.message : String(error);
  return new DatasetError(datasetErrorMessage(spec, code, base), {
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

function adapterForKind(kind: string): Adapter {
  const adapter = adapterFor(kind);
  if (!adapter) {
    throw new Error(`No adapter registered for dataset kind "${kind}"`);
  }
  return adapter;
}

interface AdapterRequestOptions {
  endpoint?: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

function adapterContext(options: AdapterRequestOptions, hint: FetchHint): AdapterContext {
  const ctx: AdapterContext = {};
  if (options.endpoint !== undefined) {
    ctx.endpoint = options.endpoint;
  }
  if (options.timeoutMs !== undefined) {
    ctx.timeoutMs = options.timeoutMs;
  }
  const retries = hint.cached ? 0 : options.retries;
  if (retries !== undefined) {
    ctx.retries = retries;
  }
  if (options.fetchImpl !== undefined) {
    ctx.fetchImpl = options.fetchImpl;
  }
  if (options.sleepImpl !== undefined) {
    ctx.sleepImpl = options.sleepImpl;
  }
  return ctx;
}

export function osmBasemapDataset(
  options: OsmBasemapOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<GeoJSONFeatureCollection>> {
  const owner = context.owner ?? 'osmBasemap()';
  const { request, simplify } = basemapRequest(options, owner);
  const params = basemapParams(request);
  const defaultFile = `osm-basemap-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const adapter = adapterForKind('OSM basemap');
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
  const validateLegacy = combineValidate(matchesOsmSpec(request.spec), options.validate);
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
    fetch: (hint) =>
      adapter.adapt(params, adapterContext(options, hint)) as Promise<GeoJSONFeatureCollection>,
    finalize: (payload) => simplifyLoadedBasemap(payload, simplify, request.simplify !== undefined),
  };
  return createDescriptor(spec);
}

export function osmRouteDataset(
  options: OsmRouteOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<OsmRoute>> {
  const relationId = options.relation;
  const params = routeCacheParams(relationId);
  const defaultFile = `osm-route-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const adapter = adapterForKind('OSM route');
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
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
    fetch: (hint) => adapter.adapt(params, adapterContext(options, hint)) as Promise<OsmRoute>,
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

export function terrainDataset(
  options: TerrainOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<TerrainGrid>> {
  const owner = context.owner ?? 'terrain()';
  const box = validatedBBox(options.bbox, owner);
  const params = terrainParams(box, options);
  const defaultFile = `terrain-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const adapter = adapterForKind('terrain grid');
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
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
    fetch: (hint) => adapter.adapt(params, adapterContext(options, hint)) as Promise<TerrainGrid>,
  };
  return createDescriptor(spec);
}

function geologyParams(bbox: BBoxTuple, options: GeologyOptions): CacheParams {
  return {
    bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
    simplifyMetres: options.simplifyMetres ?? DEFAULT_GEOLOGY_SIMPLIFY_METRES,
    endpoint: options.endpoint ?? KIGAM_WFS_ENDPOINT,
    spec: GEOLOGY_SPEC_VERSION,
  };
}

export function geologyDataset(
  options: GeologyOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<GeologyData>> {
  const owner = context.owner ?? 'geology()';
  const box = validatedBBox(options.bbox, owner);
  const params = geologyParams(box, options);
  const defaultFile = `geology-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const adapter = adapterForKind('KIGAM geology');
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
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
    fetch: (hint) => adapter.adapt(params, adapterContext(options, hint)) as Promise<GeologyData>,
    finalize: (data, credits) => {
      attachAttribution(data.lithology, credits);
      attachAttribution(data.faults, credits);
      return data;
    },
  };
  return createDescriptor(spec);
}

function placesParams(resolution: PlacesResolution, endpoint: string): CacheParams {
  return { resolution, endpoint };
}

interface PlacesRequest {
  resolution: PlacesResolution;
  endpoint: string;
  params: CacheParams;
  defaultFile: string;
  cache: string | URL;
}

function resolvePlacesRequest(
  options: PlacesOptions & DatasetOptions,
  context: DatasetFactoryContext,
): PlacesRequest {
  const resolution = options.resolution ?? DEFAULT_PLACES_RESOLUTION;
  if (!PLACES_RESOLUTIONS.includes(resolution)) {
    throw new Error(
      `places() resolution must be one of ${PLACES_RESOLUTIONS.join(', ')}, got "${String(resolution)}"`,
    );
  }
  const endpoint = options.endpoint ?? NATURAL_EARTH_PLACES_ENDPOINT;
  const params = placesParams(resolution, endpoint);
  const defaultFile = `places-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  return { resolution, endpoint, params, defaultFile, cache };
}

function earthquakesParams(options: EarthquakesOptions, owner: string): CacheParams {
  const params: CacheParams = {
    minMagnitude: earthquakeMinMagnitude(options.minMagnitude),
  };
  if (options.start !== undefined || options.end !== undefined) {
    if (options.start !== undefined) {
      params.start = options.start;
    }
    if (options.end !== undefined) {
      params.end = options.end;
    }
  } else {
    params.window = earthquakeWindow(options.window ?? DEFAULT_EARTHQUAKE_WINDOW);
  }
  if (options.bbox !== undefined) {
    params.bbox = [...osmBBox(options.bbox, owner)];
  }
  return params;
}

export function earthquakesDataset(
  options: EarthquakesOptions & DatasetOptions = {},
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<EarthquakeRow[]>> {
  const params = earthquakesParams(options, context.owner ?? 'earthquakes()');
  const defaultFile = `earthquakes-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const adapter = adapterForKind('earthquakes');
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
  const spec: InternalDatasetSpec<EarthquakeRow[]> = {
    kind: 'earthquakes',
    label: options.label,
    params,
    version: EARTHQUAKE_SPEC_VERSION,
    source: options.endpoint ?? USGS_EARTHQUAKE_FEED,
    attribution: [USGS_ATTRIBUTION],
    defaultFile,
    cache,
    validate,
    validateLegacy: validate,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: (hint) =>
      adapter.adapt(params, adapterContext(options, hint)) as Promise<EarthquakeRow[]>,
  };
  return createDescriptor(spec);
}

function owidParams(options: OwidOptions): CacheParams {
  const params: CacheParams = { chart: owidChart(options.chart) };
  const entities = owidEntities(options.entities);
  if (entities) {
    params.entities = entities;
  }
  if (options.since !== undefined) {
    params.since = options.since;
  }
  if (options.until !== undefined) {
    params.until = options.until;
  }
  return params;
}

export function owidDataset(
  options: OwidOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<OwidData>> {
  const chart = owidChart(options.chart);
  const params = owidParams(options);
  const defaultFile = `owid-${chart}-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const adapter = adapterForKind(OWID_KIND);
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
  const spec: InternalDatasetSpec<OwidData> = {
    kind: OWID_KIND,
    label: options.label ?? chart,
    params,
    version: 1,
    source: options.endpoint ?? OWID_GRAPHER_ENDPOINT,
    attribution: [OWID_ATTRIBUTION],
    defaultFile,
    cache,
    validate,
    validateLegacy: validate,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: (hint) => adapter.adapt(params, adapterContext(options, hint)) as Promise<OwidData>,
  };
  return createDescriptor(spec);
}

export function placesDataset(
  options: PlacesOptions & DatasetOptions = {},
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<PlacesData>> {
  const { resolution, endpoint, params, defaultFile, cache } = resolvePlacesRequest(
    options,
    context,
  );
  const adapter = adapterForKind('Populated places');
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
  const spec: InternalDatasetSpec<PlacesData> = {
    kind: 'Populated places',
    label: options.label,
    params,
    version: PLACES_SPEC_VERSION,
    source: placesSourceUrl(resolution, endpoint),
    attribution: [NATURAL_EARTH_ATTRIBUTION],
    defaultFile,
    cache,
    validate,
    validateLegacy: validate,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: (hint) => adapter.adapt(params, adapterContext(options, hint)) as Promise<PlacesData>,
    finalize: (data) =>
      filterPlaces(data, {
        minPopulation: options.minPopulation,
        max: options.max,
        columns: options.columns,
      }),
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

function rasterSource(options: RasterOptions): GibsLayer {
  if (options.source !== undefined && options.source !== 'gibs') {
    throw new Error(`raster() source must be "gibs", got "${String(options.source)}"`);
  }
  return gibsLayer(options.layer);
}

function rasterZoom(layer: GibsLayer, box: BBoxTuple, requested: number | undefined): number {
  const zoom = requested ?? autoGibsZoom(box, layer.maxZoom);
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > layer.maxZoom) {
    throw new Error(
      `raster() zoom must be an integer between 0 and ${layer.maxZoom} for ${layer.id}, got "${zoom}"`,
    );
  }
  return zoom;
}

function rasterParams(options: RasterOptions, owner: string): CacheParams {
  const layer = rasterSource(options);
  const box = osmBBox(options.bbox ?? [-180, -90, 180, 90], owner);
  const zoom = rasterZoom(layer, box, options.zoom);
  const date = options.date ?? layer.date;
  const params: CacheParams = {
    source: 'gibs',
    layer: layer.id,
    bbox: [box[0], box[1], box[2], box[3]],
    zoom,
    matrixSet: layer.matrixSet,
    format: layer.output,
  };
  return {
    ...params,
    ...(date === undefined ? {} : { date }),
    ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
  };
}

export function rasterDataset(
  options: RasterOptions & DatasetOptions,
  context: DatasetFactoryContext = {},
): Dataset<WithAttribution<RasterData>> {
  const params = rasterParams(options, context.owner ?? 'raster()');
  const layer = gibsLayer(options.layer);
  const defaultFile = `raster-${layer.id.toLowerCase()}-${paramsHash(params)}.json`;
  const cache = resolveDatasetCache(options.cache, defaultFile, context);
  const adapter = adapterForKind('NASA GIBS raster');
  const validate = combineValidate((data) => adapter.validate(data, params), options.validate);
  const spec: InternalDatasetSpec<RasterData> = {
    kind: 'NASA GIBS raster',
    label: options.label ?? layer.title,
    params,
    version: 1,
    source: options.endpoint ?? GIBS_ENDPOINT,
    attribution: [gibsAttribution(layer)],
    defaultFile,
    cache,
    validate,
    validateLegacy: validate,
    options: pickDatasetOptions(options),
    onProgress: context.onProgress,
    envelopeMeta: context.envelopeMeta !== false,
    fetch: (hint) => adapter.adapt(params, adapterContext(options, hint)) as Promise<RasterData>,
  };
  return createDescriptor(spec);
}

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
    earthquakes: ((factoryOptions: EarthquakesOptions & DatasetOptions = {}) =>
      earthquakesDataset(factoryOptions, context)) as unknown as DatasetKit['earthquakes'],
    owid: ((factoryOptions: OwidOptions & DatasetOptions) =>
      owidDataset(factoryOptions, context)) as unknown as DatasetKit['owid'],
    places: ((factoryOptions: PlacesOptions & DatasetOptions = {}) =>
      placesDataset(factoryOptions, context)) as unknown as DatasetKit['places'],
    worldMap: ((factoryOptions: WorldMapOptions & DatasetOptions = {}) =>
      worldMapDataset(factoryOptions, context)) as unknown as DatasetKit['worldMap'],
    raster: ((factoryOptions: RasterOptions & DatasetOptions) =>
      rasterDataset(factoryOptions, context)) as unknown as DatasetKit['raster'],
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
