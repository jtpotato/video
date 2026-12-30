import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  attributionOf,
  basemapCacheParams,
  buildingHeight,
  CACHE_FORMAT,
  CACHE_VERSION,
  clearCacheMemo,
  createCacheEnvelope,
  type Dataset,
  DatasetError,
  datasets,
  DEFAULT_BUILDING_HEIGHT_M,
  describeDatasets,
  type GeoJSONFeature,
  type GeoJSONFeatureCollection,
  loadBrowserCachedJson,
  loadOsmBasemap,
  NATURAL_EARTH_ATTRIBUTION,
  OSM_ATTRIBUTION,
  paramsHash,
  provenanceOf,
  stableStringify,
  type WithAttribution,
} from '@video/data';
import { fixture, hasCaches } from '@video/data/testing';
import { defineScene, resolveScene, video } from '@video/renderer';

const bbox: [number, number, number, number] = [127.08, 37.65, 127.1, 37.67];
const otherBbox: [number, number, number, number] = [127.2, 37.7, 127.3, 37.8];

const basemapResponse = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { building: 'yes', height: '12', 'building:levels': '4' },
      geometry: [
        { lat: 37.66, lon: 127.1 },
        { lat: 37.6601, lon: 127.1001 },
        { lat: 37.6602, lon: 127.1002 },
      ],
    },
    {
      type: 'way',
      id: 2,
      tags: { highway: 'residential' },
      geometry: [
        { lat: 37.66, lon: 127.1 },
        { lat: 37.661, lon: 127.101 },
      ],
    },
  ],
};

interface StoredCache {
  format?: string;
  version?: number;
  kind?: string;
  params?: Record<string, unknown>;
  fetchedAt?: string;
  source?: string;
  bytes?: number;
  specVersion?: number;
}

interface StoredData {
  attribution?: unknown;
  provenance?: unknown;
  features?: GeoJSONFeature[];
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'video-dataset-'));
}

function dirUrl(dir: string): URL {
  return pathToFileURL(`${dir}/`);
}

function jsonFetch(payload: unknown, counter?: { calls: number }): typeof fetch {
  return (async () => {
    if (counter) {
      counter.calls++;
    }
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as unknown as typeof fetch;
}

function failingFetch(): typeof fetch {
  return (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
}

function readJson(file: string): { cache: StoredCache; data: StoredData } {
  return JSON.parse(readFileSync(file, 'utf8')) as { cache: StoredCache; data: StoredData };
}

function captureWarnings(): { warnings: string[]; restore: () => void } {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (message: unknown) => warnings.push(String(message));
  return {
    warnings,
    restore: () => {
      console.warn = original;
    },
  };
}

test('dataset descriptors are lazy, callable, and expose metadata', () => {
  const dir = tempDir();
  try {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response(JSON.stringify(basemapResponse), { status: 200 });
    }) as unknown as typeof fetch;
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const basemap = d.osmBasemap({ bbox, layers: ['building'], fetchImpl });
    const route = d.osmRoute({ relation: 42, fetchImpl });
    const world = d.worldMap({ resolution: '50m' });
    expect(calls).toBe(0);
    expect(readdirSync(dir)).toEqual([]);
    expect(typeof basemap).toBe('function');
    expect(basemap.kind).toBe('dataset');
    expect(basemap.meta.kind).toBe('OSM basemap');
    expect(basemap.meta.source).toContain('overpass');
    expect(route.meta.kind).toBe('OSM route');
    expect(world.meta.cache).toBeUndefined();
    expect(world.meta.defaultFile).toBeUndefined();
    expect(world.meta.source).toBe('bundled:world-atlas');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('auto cache filenames are stable, params-sensitive, and canonically hashed', () => {
  const d = datasets('file:///demo/src/data/datasets.ts');
  const base = { bbox, layers: ['water'] as const };
  const a = d.osmBasemap(base);
  const b = d.osmBasemap({ layers: ['water'], bbox: [...bbox] as typeof bbox });
  const c = d.osmBasemap({ bbox: otherBbox, layers: ['water'] });
  expect(a.meta.defaultFile).toMatch(/^osm-basemap-[0-9a-f]{8}\.json$/);
  expect(a.meta.defaultFile).toBe(b.meta.defaultFile);
  expect(a.meta.defaultFile).not.toBe(c.meta.defaultFile);
  expect((a.meta.cache as URL).href).toBe(`file:///demo/src/data/${a.meta.defaultFile as string}`);
  expect(d.osmRoute({ relation: 7 }).meta.defaultFile).toMatch(/^osm-route-[0-9a-f]{8}\.json$/);
  expect(d.terrain({ bbox }).meta.defaultFile).toMatch(/^terrain-[0-9a-f]{8}\.json$/);
  expect(d.geology({ bbox }).meta.defaultFile).toMatch(/^geology-[0-9a-f]{8}\.json$/);
  expect(paramsHash({ b: 1, a: 2 })).toBe(paramsHash({ a: 2, b: 1 }));
  expect(paramsHash({ a: 1 })).not.toBe(paramsHash({ a: 2 }));
  expect(stableStringify({ b: 1, a: 2 })).toBe(stableStringify({ a: 2, b: 1 }));
});

test('optional and fallback options widen the descriptor result type', () => {
  const d = datasets('file:///demo/src/data/datasets.ts');
  const optional: Dataset<WithAttribution<GeoJSONFeatureCollection> | undefined> = d.osmBasemap({
    bbox,
    optional: true,
  });
  const fallback: Dataset<WithAttribution<GeoJSONFeatureCollection> | null> = d.osmBasemap({
    bbox,
    fallback: null,
  });
  expect(optional.meta.kind).toBe('OSM basemap');
  expect(fallback.meta.kind).toBe('OSM basemap');
});

test('osmBasemap resolves with attribution, provenance, and an additive cache envelope', async () => {
  const dir = tempDir();
  const counter = { calls: 0 };
  try {
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const basemap = d.osmBasemap({
      bbox,
      layers: ['building', 'road_minor'],
      fetchImpl: jsonFetch(basemapResponse, counter),
    });
    const data = await basemap();
    expect(counter.calls).toBe(1);
    expect(data.attribution).toEqual([OSM_ATTRIBUTION]);
    const provenance = provenanceOf(data)!;
    expect(provenance).toMatchObject({
      kind: 'OSM basemap',
      source: basemap.meta.source,
      attribution: [OSM_ATTRIBUTION],
      fromCache: false,
    });
    expect(provenance.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(provenance.bytes).toBeGreaterThan(0);
    expect(Object.getOwnPropertyDescriptor(data, 'provenance')?.enumerable).toBe(false);
    const stored = readJson(join(dir, basemap.meta.defaultFile as string));
    expect(stored.cache).toMatchObject({
      format: CACHE_FORMAT,
      version: CACHE_VERSION,
      kind: 'OSM basemap',
      params: basemap.meta.params,
      fetchedAt: provenance.fetchedAt,
      source: provenance.source,
      bytes: provenance.bytes,
    });
    expect(stored.data.attribution).toBeUndefined();
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cached loads report fromCache provenance without refetching', async () => {
  const dir = tempDir();
  const counter = { calls: 0 };
  try {
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const options = { bbox, layers: ['building'] as const };
    const first = await d.osmBasemap({
      ...options,
      fetchImpl: jsonFetch(basemapResponse, counter),
    })();
    clearCacheMemo();
    const second = await d.osmBasemap({
      ...options,
      fetchImpl: jsonFetch(basemapResponse, counter),
    })();
    expect(counter.calls).toBe(1);
    expect(provenanceOf(second)).toMatchObject({
      fromCache: true,
      fetchedAt: provenanceOf(first)!.fetchedAt,
      bytes: provenanceOf(first)!.bytes,
    });
    expect(second.attribution).toEqual([OSM_ATTRIBUTION]);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('params mismatch refetches and reports a DatasetError when stale fallback is off', async () => {
  const dir = tempDir();
  const counter = { calls: 0 };
  try {
    const cache = join(dir, 'shared.json');
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const fetchImpl = jsonFetch(basemapResponse, counter);
    await d.osmBasemap({ bbox, layers: ['building'], cache, fetchImpl })();
    await d.osmBasemap({ bbox: otherBbox, layers: ['building'], cache, fetchImpl })();
    expect(counter.calls).toBe(2);
    expect(readJson(cache).cache.params?.bbox).toEqual(otherBbox);
    clearCacheMemo();
    const error = await d
      .osmBasemap({
        bbox,
        layers: ['building'],
        cache,
        staleFallback: false,
        retries: 0,
        fetchImpl: failingFetch(),
      })()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DatasetError);
    expect((error as DatasetError).code).toBe('params-mismatch');
    expect((error as DatasetError).message).toContain('request parameter "bbox[0]" changed');
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('define() and custom() build cached descriptors with version invalidation', async () => {
  const dir = tempDir();
  try {
    const cache = join(dir, 'custom.json');
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    let calls = 0;
    const make = (version: number) =>
      d.define({
        kind: 'Custom feed',
        params: { q: 'x' },
        version,
        source: 'https://example.test/feed',
        attribution: [{ text: 'Example' }],
        validate: (data) => typeof (data as { v?: unknown }).v === 'number',
        cache,
        fetch: async () => ({ v: ++calls }),
      });
    const first = await make(1)();
    expect(first.v).toBe(1);
    expect(first.attribution).toEqual([{ text: 'Example' }]);
    expect(provenanceOf(first)?.kind).toBe('Custom feed');
    expect(readJson(cache).cache.specVersion).toBe(1);
    clearCacheMemo();
    expect((await make(1)()).v).toBe(1);
    expect((await make(2)()).v).toBe(2);
    expect(calls).toBe(2);
    const inline = await d.custom({ kind: 'Inline', load: () => ({ value: 7 }) })();
    expect(inline.value).toBe(7);
    expect(provenanceOf(inline)?.kind).toBe('Inline');
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('derive() merges deduped dependency attribution and passes optional undefined', async () => {
  const { restore } = captureWarnings();
  try {
    const d = datasets(import.meta.url);
    const creditA = { text: 'A', licence: 'CC0' };
    const creditB = { text: 'B', licence: 'CC BY 4.0' };
    const a = d.define({
      kind: 'A',
      source: 'src:a',
      attribution: [creditA],
      load: async () => ({ n: 2 }),
    });
    const b = d.define({
      kind: 'B',
      source: 'src:b',
      attribution: [creditA, creditB],
      load: async () => ({ n: 3 }),
    });
    const missing = d.define({
      kind: 'Missing',
      options: { optional: true },
      load: () => {
        throw new Error('nope');
      },
    });
    const derived = d.derive({ a, b, missing }, ({ a: av, b: bv, missing: mv }) => ({
      sum: av.n + bv.n,
      absent: mv === undefined,
    }));
    const result = await derived();
    expect(result.sum).toBe(5);
    expect(result.absent).toBe(true);
    expect(result.attribution).toEqual([creditA, creditB]);
    expect(attributionOf(result)).toEqual([creditA, creditB]);
    expect(provenanceOf(result)).toMatchObject({ kind: 'derived', source: 'derived' });
  } finally {
    restore();
  }
});

test('optional and fallback descriptors absorb failures instead of throwing', async () => {
  const dir = tempDir();
  const { warnings, restore } = captureWarnings();
  try {
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const optional = d.osmBasemap({
      bbox,
      layers: ['building'],
      optional: true,
      retries: 0,
      fetchImpl: failingFetch(),
    });
    const fallback = d.osmBasemap({
      bbox,
      layers: ['building'],
      fallback: { type: 'FeatureCollection' as const, features: [] },
      retries: 0,
      fetchImpl: failingFetch(),
    });
    const required = d.osmBasemap({
      bbox,
      layers: ['building'],
      retries: 0,
      fetchImpl: failingFetch(),
    });
    expect(await optional()).toBeUndefined();
    expect(await fallback()).toEqual({ type: 'FeatureCollection', features: [] });
    expect(warnings.some((warning) => warning.includes('OSM basemap'))).toBe(true);
    await expect(required()).rejects.toBeInstanceOf(DatasetError);
  } finally {
    restore();
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('offline mode errors with offline-miss naming the cache and command, and reuses caches', async () => {
  const dir = tempDir();
  const counter = { calls: 0 };
  try {
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const basemap = d.osmBasemap({
      bbox,
      layers: ['building'],
      offline: true,
      fetchImpl: failingFetch(),
    });
    const error = await basemap().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DatasetError);
    expect((error as DatasetError).code).toBe('offline-miss');
    expect((error as DatasetError).message).toContain(basemap.meta.defaultFile as string);
    expect((error as DatasetError).message).toContain('bun run data:fetch');
    expect((error as DatasetError).message).toContain('another worktree');
    const options = { bbox, layers: ['building'] as const };
    await d.osmBasemap({ ...options, fetchImpl: jsonFetch(basemapResponse, counter) })();
    process.env.VIDEO_DATA_OFFLINE = '1';
    clearCacheMemo();
    const cached = await d.osmBasemap({ ...options, fetchImpl: failingFetch() })();
    expect(cached.features).toHaveLength(1);
    expect(counter.calls).toBe(1);
    expect(provenanceOf(cached)?.fromCache).toBe(true);
  } finally {
    delete process.env.VIDEO_DATA_OFFLINE;
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ttlMs revalidates old caches and stale fallback keeps them on failure', async () => {
  const dir = tempDir();
  const counter = { calls: 0 };
  const { warnings, restore } = captureWarnings();
  try {
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const cache = join(dir, 'ttl.json');
    const options = { bbox, layers: ['building'] as const, cache };
    const fetchImpl = jsonFetch(basemapResponse, counter);
    await d.osmBasemap({ ...options, fetchImpl })();
    clearCacheMemo();
    const cached = await d.osmBasemap({ ...options, ttlMs: 60_000, fetchImpl })();
    expect(counter.calls).toBe(1);
    expect(provenanceOf(cached)?.fromCache).toBe(true);
    const envelope = readJson(cache);
    envelope.cache.fetchedAt = '2020-01-01T00:00:00.000Z';
    writeFileSync(cache, JSON.stringify(envelope));
    clearCacheMemo();
    const refreshed = await d.osmBasemap({ ...options, ttlMs: 1000, fetchImpl })();
    expect(counter.calls).toBe(2);
    expect(provenanceOf(refreshed)?.fromCache).toBe(false);
    writeFileSync(cache, JSON.stringify(envelope));
    clearCacheMemo();
    const stale = await d.osmBasemap({
      ...options,
      ttlMs: 1000,
      retries: 0,
      fetchImpl: failingFetch(),
    })();
    expect(stale.features).toHaveLength(1);
    expect(provenanceOf(stale)?.fromCache).toBe(true);
    expect(warnings.some((w) => w.includes('Falling back to cached OSM basemap'))).toBe(true);
  } finally {
    restore();
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('describeDatasets() reports a no-I/O manifest for prefetch and status', () => {
  const d = datasets('file:///demo/src/data/datasets.ts');
  const data = {
    seoul: d.osmBasemap({ bbox, layers: ['building'] }),
    route: d.osmRoute({ relation: 7 }),
    terrain: d.terrain({ bbox, optional: true }),
    world: d.worldMap(),
  };
  const manifest = describeDatasets(data);
  expect(manifest.map((entry) => entry.key)).toEqual(['seoul', 'route', 'terrain', 'world']);
  expect(manifest[0]).toMatchObject({
    kind: 'OSM basemap',
    optional: false,
    attribution: [OSM_ATTRIBUTION],
    source: 'https://overpass-api.de/api/interpreter',
  });
  expect(manifest[0]!.cache).toContain('/demo/src/data/osm-basemap-');
  expect(manifest[2]!.optional).toBe(true);
  expect(manifest[3]).toMatchObject({ source: 'bundled:world-atlas', bundled: true });
  expect(manifest[3]!.cache).toBeUndefined();
});

test('fixture() tags scene overrides with attribution and provenance', async () => {
  const credit = { text: 'Fixture source', licence: 'CC0' };
  const route = fixture(
    { name: 'KTX', ref: 'KTX', path: [[127, 37.5] as [number, number]], stations: [] },
    [credit],
  );
  expect(attributionOf(route)).toEqual([credit]);
  expect(provenanceOf(route)).toMatchObject({
    kind: 'fixture',
    source: 'fixture',
    fromCache: true,
  });
  let loaded = false;
  const scene = defineScene({
    name: 'fixture-demo',
    data: {
      route: () => {
        loaded = true;
        return Promise.resolve(route);
      },
    },
    build: () => video({ duration: 1, render: () => {} }),
  });
  expect((await resolveScene(scene, { data: { route } })).duration).toBe(1);
  expect(loaded).toBe(false);
});

test('hasCaches() checks descriptor cache files without fetching', async () => {
  const dir = tempDir();
  try {
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const basemap = d.osmBasemap({
      bbox,
      layers: ['building'],
      fetchImpl: jsonFetch(basemapResponse),
    });
    const world = d.worldMap();
    expect(hasCaches({ basemap, world })).toBe(false);
    await basemap();
    expect(hasCaches({ basemap, world })).toBe(true);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('keepTags keeps selected OSM tags in features, cache, and legacy wrapper', async () => {
  const dir = tempDir();
  try {
    const d = datasets(import.meta.url, { dir: dirUrl(dir) });
    const basemap = d.osmBasemap({
      bbox,
      layers: ['building', 'road_minor'],
      keepTags: ['height', 'building:levels'],
      fetchImpl: jsonFetch(basemapResponse),
    });
    const data = await basemap();
    const building = data.features.find((f) => f.properties?.layer === 'building')!;
    const road = data.features.find((f) => f.properties?.layer === 'road_minor')!;
    expect(building.properties?.tags).toEqual({ height: '12', 'building:levels': '4' });
    expect(road.properties?.tags).toBeUndefined();
    expect(basemap.meta.params.keepTags).toEqual(['building:levels', 'height']);
    const stored = readJson(join(dir, basemap.meta.defaultFile as string));
    expect(stored.cache.params?.keepTags).toEqual(['building:levels', 'height']);
    clearCacheMemo();
    const cached = await d.osmBasemap({
      bbox,
      layers: ['building', 'road_minor'],
      keepTags: ['building:levels', 'height'],
      fetchImpl: failingFetch(),
    })();
    const cachedBuilding = cached.features.find((f) => f.properties?.layer === 'building')!;
    expect(cachedBuilding.properties?.tags).toEqual({ height: '12', 'building:levels': '4' });
    const legacy = await loadOsmBasemap(bbox, {
      cache: join(dir, 'legacy.json'),
      layers: ['building'],
      keepTags: ['height'],
      fetchImpl: jsonFetch(basemapResponse),
    });
    expect(legacy.features[0]!.properties?.tags).toEqual({ height: '12' });
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildingHeight() parses metres, feet, levels, and defaults', () => {
  const feature = (tags: Record<string, string>): GeoJSONFeature => ({
    type: 'Feature',
    properties: { layer: 'building', tags },
    geometry: null,
  });
  expect(buildingHeight(feature({ height: '18 m' }))).toBe(18);
  expect(buildingHeight(feature({ height: '60 ft' }))).toBeCloseTo(18.288);
  expect(buildingHeight(feature({ 'building:levels': '5' }))).toBeCloseTo(16);
  expect(buildingHeight(feature({ levels: '2' }))).toBeCloseTo(6.4);
  expect(buildingHeight(feature({ height: 'oops', levels: '2' }))).toBeCloseTo(6.4);
  expect(buildingHeight(feature({}))).toBe(DEFAULT_BUILDING_HEIGHT_M);
});

test('browser cache offline refuses to refresh a mismatched cache', async () => {
  const url = 'http://localhost/src/data/basemap.json';
  const envelope = createCacheEnvelope(
    'OSM basemap',
    { bbox: [0, 0, 1, 1] },
    { osmSpec: 'current', features: [] },
  );
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
    return new Response(JSON.stringify(envelope), { status: 200 });
  }) as unknown as typeof fetch;
  try {
    const validate = (data: unknown) => (data as { osmSpec?: string }).osmSpec === 'current';
    const data = await loadBrowserCachedJson('OSM basemap', {
      cache: url,
      params: { bbox: [0, 0, 1, 1] },
      offline: true,
      validate,
    });
    expect((data as { features: unknown[] }).features).toEqual([]);
    expect(calls).toEqual([`GET ${url}`]);
    const error = await loadBrowserCachedJson('OSM basemap', {
      cache: url,
      params: { bbox: [2, 2, 3, 3] },
      offline: true,
      validate,
    }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'offline-miss' });
    expect(calls).toEqual([`GET ${url}`, `GET ${url}`]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('four-field legacy envelopes still load through legacy wrappers', async () => {
  const dir = tempDir();
  try {
    const cache = join(dir, 'basemap.json');
    writeFileSync(
      cache,
      JSON.stringify(
        createCacheEnvelope('OSM basemap', basemapCacheParams(bbox, ['building']), {
          type: 'FeatureCollection',
          features: [],
        }),
      ),
    );
    const data = await loadOsmBasemap(bbox, {
      cache,
      layers: ['building'],
      fetchImpl: failingFetch(),
      retries: 0,
    });
    expect(data.features).toEqual([]);
    expect(provenanceOf(data)?.fromCache).toBe(true);
    expect(provenanceOf(data)?.fetchedAt).toBeUndefined();
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});
