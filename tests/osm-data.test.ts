import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  attachAttribution,
  attributionOf,
  buildOsmQuery,
  buildRouteSearchQuery,
  clearCacheMemo,
  type GeoBounds,
  joinRoutes,
  loadOsmBasemap,
  loadOsmBasemaps,
  loadOsmRoute,
  loadOsmRoutes,
  type LonLat,
  OSM_ATTRIBUTION,
  OSM_ROUTE_SPEC_VERSION,
  osmBasemapSpec,
  type OsmLayer,
  type OsmRoute,
  parseOsmRoute,
  parseOsmRouteMatches,
  routeSegment,
  routeStation,
  routeStops,
  searchOsmRoutes,
  type WithAttribution,
  withAttribution,
} from '@video/data';
import { type PlaceLabel, routeStops as rendererRouteStops } from '@video/renderer';

const basemapResponse = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { natural: 'water' },
      geometry: [
        { lat: 37.66, lon: 127.1 },
        { lat: 37.661, lon: 127.101 },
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

const routeResponse = {
  elements: [
    {
      type: 'relation',
      id: 100,
      tags: { type: 'route', route: 'subway', name: 'Line 4', ref: '4' },
      members: [
        { type: 'node', ref: 1, role: 'stop', lat: 37.66, lon: 127.08 },
        {
          type: 'way',
          ref: 10,
          role: '',
          geometry: [
            { lat: 37.66, lon: 127.08 },
            { lat: 37.67, lon: 127.09 },
          ],
        },
        { type: 'node', ref: 2, role: 'stop', lat: 37.67, lon: 127.09 },
      ],
    },
    { type: 'node', id: 1, lat: 37.66, lon: 127.08, tags: { name: 'Buramsan', ref: '409' } },
    {
      type: 'node',
      id: 2,
      lat: 37.67,
      lon: 127.09,
      tags: { name: 'ByeollaeByeolgaram', ref: '408' },
    },
  ],
};

const bbox: [number, number, number, number] = [127.08, 37.65, 127.1, 37.67];

function tempCache(name: string): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'video-osm-data-'));
  return { dir, file: join(dir, name) };
}

function jsonFetch(payload: unknown, counter?: { calls: number }): typeof fetch {
  return (async () => {
    if (counter) {
      counter.calls++;
    }
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as unknown as typeof fetch;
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

function storedEnvelope(file: string): {
  cache: { format: string; version: number; kind: string; params: Record<string, unknown> };
  data: unknown;
} {
  return JSON.parse(readFileSync(file, 'utf8'));
}

describe('loadOsmBasemap cache spec', () => {
  test('refetches a cache written by an older fetch spec', async () => {
    const { dir, file } = tempCache('basemap.json');
    try {
      writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features: [] }));
      const data = await loadOsmBasemap(bbox, {
        cache: file,
        layers: ['water'],
        fetchImpl: jsonFetch(basemapResponse),
      });
      expect(data.features).toHaveLength(1);
      const stored = storedEnvelope(file);
      expect(stored.cache.params).toEqual({
        bbox,
        layers: ['water'],
        precision: 5,
        spec: osmBasemapSpec(['water']),
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmBasemap cache', () => {
  test('reads an existing legacy cache without fetching and warns once', async () => {
    const { dir, file } = tempCache('basemap.json');
    const { warnings, restore } = captureWarnings();
    try {
      const cached = {
        type: 'FeatureCollection' as const,
        features: [],
        osmSpec: osmBasemapSpec(),
      };
      writeFileSync(file, JSON.stringify(cached));
      let called = false;
      const fetchImpl = (async () => {
        called = true;
        return new Response('{}');
      }) as unknown as typeof fetch;
      const data = await loadOsmBasemap(bbox, { cache: file, fetchImpl });
      expect(data.features).toEqual(cached.features);
      expect(data.attribution).toEqual([OSM_ATTRIBUTION]);
      expect(called).toBe(false);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('legacy cache format');
    } finally {
      restore();
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmBasemap fetch', () => {
  test('fetches, filters layers, and writes metadata with the cache', async () => {
    const { dir, file } = tempCache('basemap.json');
    try {
      const data = await loadOsmBasemap(bbox, {
        cache: file,
        layers: ['water'],
        fetchImpl: jsonFetch(basemapResponse),
      });
      expect(data.features).toHaveLength(1);
      expect(data.features[0]!.properties?.layer).toBe('water');
      expect(data.attribution).toEqual([OSM_ATTRIBUTION]);
      expect(existsSync(file)).toBe(true);
      const { attribution: _attribution, ...cachedData } = data;
      const stored = storedEnvelope(file);
      expect(stored.cache.kind).toBe('OSM basemap');
      expect(stored.cache.params).toEqual({
        bbox,
        layers: ['water'],
        precision: 5,
        spec: osmBasemapSpec(['water']),
      });
      expect(stored.data).toEqual(cachedData);
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmBasemap refresh', () => {
  test('refresh refetches over an existing cache', async () => {
    const { dir, file } = tempCache('basemap.json');
    try {
      writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features: [] }));
      const data = await loadOsmBasemap(bbox, {
        cache: file,
        refresh: true,
        fetchImpl: jsonFetch(basemapResponse),
      });
      expect(data.features).toHaveLength(2);
      const { attribution: _attribution, ...cachedData } = data;
      expect(storedEnvelope(file).data).toEqual(cachedData);
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test('loadOsmBasemap refetches when the bbox changes', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    const counter = { calls: 0 };
    await loadOsmBasemap(bbox, {
      cache: file,
      layers: ['water'],
      fetchImpl: jsonFetch(basemapResponse, counter),
    });
    const other: [number, number, number, number] = [127.2, 37.7, 127.3, 37.8];
    await loadOsmBasemap(other, {
      cache: file,
      layers: ['water'],
      fetchImpl: jsonFetch(basemapResponse, counter),
    });
    expect(counter.calls).toBe(2);
    expect(storedEnvelope(file).cache.params.bbox).toEqual(other);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadOsmBasemap refetches when the layer set changes', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    const counter = { calls: 0 };
    const first = await loadOsmBasemap(bbox, {
      cache: file,
      layers: ['water'],
      fetchImpl: jsonFetch(basemapResponse, counter),
    });
    expect(first.features).toHaveLength(1);
    const second = await loadOsmBasemap(bbox, {
      cache: file,
      layers: ['water', 'road_minor'],
      fetchImpl: jsonFetch(basemapResponse, counter),
    });
    expect(counter.calls).toBe(2);
    expect(second.features).toHaveLength(2);
    expect(storedEnvelope(file).cache.params.layers).toEqual(['water', 'road_minor']);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('loadOsmBasemap errors', () => {
  test('reports offline fetch failures with the cache path and no cache written', async () => {
    const { dir, file } = tempCache('basemap.json');
    try {
      const fetchImpl = (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch;
      await expect(loadOsmBasemap(bbox, { cache: file, retries: 0, fetchImpl })).rejects.toThrow(
        /Failed to fetch OSM basemap.*Check your network connection/,
      );
      expect(existsSync(file)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('rejects invalid cached JSON with a clear message', async () => {
    const { dir, file } = tempCache('basemap.json');
    try {
      writeFileSync(file, 'not json');
      await expect(loadOsmBasemap(bbox, { cache: file })).rejects.toThrow(/not valid JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test('falls back to a stale cache when refetching fails', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features: [] }));
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (message: string) => warnings.push(message);
    try {
      const data = await loadOsmBasemap(bbox, {
        cache: file,
        layers: ['water'],
        retries: 0,
        fetchImpl,
      });
      expect(data.features).toEqual([]);
    } finally {
      console.warn = original;
    }
    expect(warnings.some((warning) => warning.includes('Falling back to cached OSM basemap'))).toBe(
      true,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const gappedRouteResponse = {
  elements: [
    {
      type: 'relation',
      id: 101,
      tags: { type: 'route', route: 'train', name: 'Gapped line' },
      members: [
        {
          type: 'way',
          ref: 20,
          role: '',
          geometry: [
            { lat: 37.0, lon: 127.0 },
            { lat: 37.0, lon: 127.1 },
          ],
        },
        {
          type: 'way',
          ref: 21,
          role: '',
          geometry: [
            { lat: 37.0004, lon: 127.1004 },
            { lat: 37.0, lon: 127.2 },
          ],
        },
        {
          type: 'way',
          ref: 22,
          role: '',
          geometry: [
            { lat: 37.0, lon: 127.3 },
            { lat: 37.0, lon: 127.2 },
          ],
        },
      ],
    },
  ],
};

describe('loadOsmRoute', () => {
  test('fetches and caches a route relation when missing', async () => {
    const { dir, file } = tempCache('route.json');
    try {
      const route = await loadOsmRoute(100, {
        cache: file,
        fetchImpl: jsonFetch(routeResponse),
      });
      expect(route.name).toBe('Line 4');
      expect(route.path).toHaveLength(2);
      expect(route.stations.map((station) => station.code)).toEqual(['409', '408']);
      expect(route.attribution).toEqual([OSM_ATTRIBUTION]);
      const { attribution: _attribution, ...cachedRoute } = route;
      const stored = storedEnvelope(file);
      expect(stored.cache.kind).toBe('OSM route');
      expect(stored.cache.params).toEqual({ relationId: 100, spec: OSM_ROUTE_SPEC_VERSION });
      expect(stored.data).toEqual(cachedRoute);
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('deduplicates concurrent loads for the same cache path', async () => {
    const { dir, file } = tempCache('route.json');
    try {
      const counter = { calls: 0 };
      const options = { cache: file, fetchImpl: jsonFetch(routeResponse, counter) };
      const [first, second] = await Promise.all([
        loadOsmRoute(100, options),
        loadOsmRoute(100, options),
      ]);
      expect(counter.calls).toBe(1);
      expect(first).toEqual(second);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmRoute chaining', () => {
  test('joins gapped ways by nearest endpoint and reverses them when needed', async () => {
    const { dir, file } = tempCache('route.json');
    try {
      const route = await loadOsmRoute(101, {
        cache: file,
        fetchImpl: jsonFetch(gappedRouteResponse),
      });
      expect(route.path[0]).toEqual([127.0, 37.0]);
      expect(route.path.at(-1)).toEqual([127.3, 37.0]);
      expect(route.path).toHaveLength(5);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const routeSearchResponse = {
  elements: [
    {
      type: 'relation',
      id: 2,
      tags: { type: 'route', route: 'subway', name: 'Beta Line', ref: 'BL', operator: 'SMRT' },
    },
    {
      type: 'relation',
      id: 1,
      tags: { type: 'route', route: 'train', name: 'Alpha Line', ref: 'AL' },
    },
    { type: 'node', id: 5, tags: { route: 'subway' } },
  ],
};

describe('searchOsmRoutes', () => {
  test('builds a route-relation query with the bbox and type filter', () => {
    const query = buildRouteSearchQuery(bbox, ['subway', 'train']);
    expect(query).toContain('relation["type"="route"]["route"~"^(subway|train)$"]');
    expect(query).toContain('(37.65,127.08,37.67,127.1)');
  });

  test('parses route relation metadata and skips non-relations', () => {
    const matches = parseOsmRouteMatches(routeSearchResponse);
    expect(matches).toHaveLength(2);
    expect(matches[0]).toEqual({
      id: 2,
      route: 'subway',
      name: 'Beta Line',
      ref: 'BL',
      operator: 'SMRT',
    });
  });

  test('filters matches by query text, sorts by name, and respects limit', async () => {
    const fetchImpl = jsonFetch(routeSearchResponse);
    const all = await searchOsmRoutes({ bbox, fetchImpl });
    expect(all.map((match) => match.id)).toEqual([1, 2]);
    const found = await searchOsmRoutes({ bbox, query: 'smrt', fetchImpl });
    expect(found.map((match) => match.id)).toEqual([2]);
    const limited = await searchOsmRoutes({ bbox, fetchImpl, limit: 1 });
    expect(limited.map((match) => match.id)).toEqual([1]);
  });
});

test('uses one fetch attempt when a stale cache exists and refetch fails', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    writeFileSync(file, JSON.stringify({ type: 'FeatureCollection', features: [] }));
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const original = console.warn;
    console.warn = () => {};
    try {
      const data = await loadOsmBasemap(bbox, { cache: file, layers: ['water'], fetchImpl });
      expect(data.features).toEqual([]);
    } finally {
      console.warn = original;
    }
    expect(calls).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function routeResponseFor(id: number, name: string) {
  return {
    elements: [
      {
        ...routeResponse.elements[0],
        id,
        tags: { ...routeResponse.elements[0]!.tags, name },
      },
      ...routeResponse.elements.slice(1),
    ],
  };
}

test('loadOsmRoute refetches when the relation id changes', async () => {
  const { dir, file } = tempCache('route.json');
  try {
    const counter = { calls: 0 };
    await loadOsmRoute(100, { cache: file, fetchImpl: jsonFetch(routeResponse, counter) });
    const route = await loadOsmRoute(101, {
      cache: file,
      fetchImpl: jsonFetch(routeResponseFor(101, 'Line 101'), counter),
    });
    expect(counter.calls).toBe(2);
    expect(route.name).toBe('Line 101');
    expect(storedEnvelope(file).cache.params).toEqual({
      relationId: 101,
      spec: OSM_ROUTE_SPEC_VERSION,
    });
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadOsmRoute accepts a legacy route cache with a warning without fetching', async () => {
  const { dir, file } = tempCache('route.json');
  const { warnings, restore } = captureWarnings();
  try {
    const cached = {
      name: 'Legacy line',
      ref: 'L',
      path: [
        [127.08, 37.66],
        [127.09, 37.67],
      ],
      stations: [{ name: 'A', location: [127.08, 37.66], code: '1' }],
    };
    writeFileSync(file, JSON.stringify(cached));
    const fetchImpl = (async () => {
      throw new Error('should not fetch a valid legacy cache');
    }) as unknown as typeof fetch;
    const route = await loadOsmRoute(100, { cache: file, fetchImpl });
    expect(route.name).toBe('Legacy line');
    expect(route.attribution).toEqual([OSM_ATTRIBUTION]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('legacy cache format');
  } finally {
    restore();
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

const simplifyResponse = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { building: 'yes' },
      geometry: [
        { lat: 37.66, lon: 127.08 },
        { lat: 37.66, lon: 127.08005 },
        { lat: 37.66005, lon: 127.08005 },
        { lat: 37.66005, lon: 127.08 },
        { lat: 37.66, lon: 127.08 },
      ],
    },
    {
      type: 'way',
      id: 2,
      tags: { highway: 'footway' },
      geometry: [
        { lat: 37.66, lon: 127.08 },
        { lat: 37.660001, lon: 127.08001 },
        { lat: 37.660002, lon: 127.08002 },
        { lat: 37.67, lon: 127.09 },
      ],
    },
    {
      type: 'way',
      id: 3,
      tags: { highway: 'residential' },
      geometry: [
        { lat: 37.66, lon: 127.08 },
        { lat: 37.67, lon: 127.09 },
      ],
    },
  ],
};
const simplifyLayers = ['building', 'road_path', 'road_minor'] as const;

test('loadOsmBasemap simplifies returned data without persisting by default', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    const data = await loadOsmBasemap(bbox, {
      cache: file,
      layers: simplifyLayers,
      simplify: true,
      fetchImpl: jsonFetch(simplifyResponse),
    });
    expect(data.features).toHaveLength(2);
    const path = data.features.find((feature) => feature.properties?.layer === 'road_path');
    expect(path?.geometry?.type).toBe('LineString');
    if (path?.geometry?.type === 'LineString') {
      expect(path.geometry.coordinates).toHaveLength(2);
    }
    const stored = storedEnvelope(file);
    expect(stored.cache.params.simplify).toBeUndefined();
    expect((stored.data as typeof data).features).toHaveLength(3);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadOsmBasemap persists simplified data and reuses it', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    const counter = { calls: 0 };
    const options = {
      cache: file,
      layers: simplifyLayers,
      simplify: true,
      persistSimplify: true,
      fetchImpl: jsonFetch(simplifyResponse, counter),
    };
    const first = await loadOsmBasemap(bbox, options);
    expect(first.features).toHaveLength(2);
    expect(counter.calls).toBe(1);
    const stored = storedEnvelope(file);
    expect(stored.cache.params.simplify).toEqual({
      tolerance: 0.00005,
      minBuildingSize: 0.0001,
    });
    expect((stored.data as typeof first).features).toHaveLength(2);
    const second = await loadOsmBasemap(bbox, options);
    expect(counter.calls).toBe(1);
    expect(second.features).toEqual(first.features);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadOsmBasemap refetches unsimplified data after a persisted simplification', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    const counter = { calls: 0 };
    await loadOsmBasemap(bbox, {
      cache: file,
      layers: simplifyLayers,
      simplify: true,
      persistSimplify: true,
      fetchImpl: jsonFetch(simplifyResponse, counter),
    });
    const unsimplified = await loadOsmBasemap(bbox, {
      cache: file,
      layers: simplifyLayers,
      fetchImpl: jsonFetch(simplifyResponse, counter),
    });
    expect(counter.calls).toBe(2);
    expect(unsimplified.features).toHaveLength(3);
    expect(unsimplified.features.map((feature) => feature.properties?.layer).sort()).toEqual([
      'building',
      'road_minor',
      'road_path',
    ]);
    expect(storedEnvelope(file).cache.params.simplify).toBeUndefined();
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadOsmBasemap validates simplify and persistSimplify options', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    await expect(loadOsmBasemap(bbox, { cache: file, persistSimplify: true })).rejects.toThrow(
      /persistSimplify requires simplify/,
    );
    await expect(
      loadOsmBasemap(bbox, { cache: file, simplify: { tolerance: -1 } }),
    ).rejects.toThrow(/non-negative/);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

const preciseResponse = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { natural: 'water' },
      geometry: [
        { lat: 37.654321, lon: 127.123456 },
        { lat: 37.654999, lon: 127.124999 },
      ],
    },
  ],
};

test('loadOsmBasemap rounds persisted coordinates to the requested precision', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    const data = await loadOsmBasemap(bbox, {
      cache: file,
      layers: ['water'],
      precision: 3,
      fetchImpl: jsonFetch(preciseResponse),
    });
    expect(data.features[0]!.geometry).toEqual({
      type: 'LineString',
      coordinates: [
        [127.123, 37.654],
        [127.125, 37.655],
      ],
    });
    const stored = storedEnvelope(file);
    expect(stored.cache.params.precision).toBe(3);
    expect((stored.data as typeof data).features[0]!.geometry).toEqual(data.features[0]!.geometry);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('loadOsmBasemap rejects invalid precision values', async () => {
  const { dir, file } = tempCache('basemap.json');
  try {
    await expect(loadOsmBasemap(bbox, { cache: file, precision: 11 })).rejects.toThrow(/precision/);
  } finally {
    clearCacheMemo();
    rmSync(dir, { recursive: true, force: true });
  }
});

const fallbackRouteResponse = {
  elements: [
    {
      type: 'relation',
      id: 200,
      tags: { type: 'route', route: 'train', name: 'KTX', ref: 'KTX' },
      members: [
        { type: 'node', ref: 1, role: 'stop', lat: 35.11, lon: 129.04 },
        { type: 'node', ref: 2, role: 'stop', lat: 35.2, lon: 129.02 },
        { type: 'node', ref: 3, role: 'stop', lat: 35.3, lon: 129.0 },
        { type: 'node', ref: 4, role: 'stop', lat: 35.4, lon: 128.98 },
        { type: 'node', ref: 5, role: 'stop', lat: 35.5, lon: 128.96 },
        {
          type: 'node',
          ref: 6,
          role: 'stop',
          lat: 35.6,
          lon: 128.94,
          tags: { 'name:en': 'Member Stop' },
        },
        {
          type: 'way',
          ref: 10,
          role: '',
          geometry: [
            { lat: 35.11, lon: 129.04 },
            { lat: 35.2, lon: 129.02 },
            { lat: 35.3, lon: 129.0 },
            { lat: 35.4, lon: 128.98 },
            { lat: 35.5, lon: 128.96 },
            { lat: 35.6, lon: 128.94 },
          ],
        },
      ],
    },
    {
      type: 'node',
      id: 1,
      lat: 35.11,
      lon: 129.04,
      tags: { name: '', 'name:ko': '부산', 'name:en': 'Busan' },
    },
    {
      type: 'node',
      id: 2,
      lat: 35.2,
      lon: 129.02,
      tags: { name: '   ', 'name:en': 'Busan Station' },
    },
    { type: 'node', id: 3, lat: 35.3, lon: 129.0, tags: { name: '', ref: 'KTX' } },
    { type: 'node', id: 4, lat: 35.4, lon: 128.98, tags: { official_name: 'Seoul Station' } },
    { type: 'node', id: 5, lat: 35.5, lon: 128.96, tags: { local_name: 'Daejeon' } },
  ],
};

describe('parseOsmRoute station name fallback', () => {
  test('falls back through localized names, ref, official/local names, and member tags', () => {
    const route = parseOsmRoute(fallbackRouteResponse, 200);
    expect(route.stations.map((station) => station.name)).toEqual([
      '부산',
      'Busan Station',
      'KTX',
      'Seoul Station',
      'Daejeon',
      'Member Stop',
    ]);
    expect(route.stations[2]!.code).toBe('KTX');
  });
});

describe('OSM bounds cache params', () => {
  test('tuple and object bounds produce identical cache params and reuse the cache', async () => {
    const { dir, file } = tempCache('basemap.json');
    try {
      const counter = { calls: 0 };
      await loadOsmBasemap(
        { west: 127.08, south: 37.65, east: 127.1, north: 37.67, padding: 0.2 },
        { cache: file, layers: ['water'], fetchImpl: jsonFetch(basemapResponse, counter) },
      );
      expect(counter.calls).toBe(1);
      expect(storedEnvelope(file).cache.params.bbox).toEqual([127.08, 37.65, 127.1, 37.67]);
      clearCacheMemo();
      await loadOsmBasemap(bbox, {
        cache: file,
        layers: ['water'],
        fetchImpl: jsonFetch(basemapResponse, counter),
      });
      expect(counter.calls).toBe(1);
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('OSM bounds query helpers', () => {
  test('buildOsmQuery, fetchOsm, and searchOsmRoutes accept object bounds', async () => {
    const objectBounds: GeoBounds = { west: 127.05, south: 37.64, east: 127.14, north: 37.71 };
    expect(buildOsmQuery(objectBounds, ['building'])).toBe(
      buildOsmQuery([127.05, 37.64, 127.14, 37.71], ['building']),
    );
    const queries: string[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      queries.push(new URLSearchParams(String(init?.body)).get('data') ?? '');
      return new Response(JSON.stringify({ elements: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const { fetchOsm } = await import('@video/data');
    await fetchOsm(objectBounds, { layers: ['building'], fetchImpl, retries: 0 });
    expect(queries[0]).toContain('(37.64,127.05,37.71,127.14)');
    const matches = await searchOsmRoutes({ bbox: objectBounds, fetchImpl });
    expect(matches).toEqual([]);
    expect(queries[1]).toContain('(37.64,127.05,37.71,127.14)');
  });
});

describe('loadOsmRoute cache directory and attribution tagging', () => {
  test('defaults the cache file under dir to route-<id>.json and tags path and stations', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-osm-dir-'));
    try {
      const route = await loadOsmRoute(100, {
        dir: pathToFileURL(`${dir}/`),
        fetchImpl: jsonFetch(routeResponse),
      });
      const file = join(dir, 'route-100.json');
      expect(existsSync(file)).toBe(true);
      expect(storedEnvelope(file).cache.params).toEqual({
        relationId: 100,
        spec: OSM_ROUTE_SPEC_VERSION,
      });
      expect(Object.getOwnPropertyDescriptor(route, 'attribution')?.enumerable).toBe(true);
      expect(route.attribution).toEqual([OSM_ATTRIBUTION]);
      expect(attributionOf(route.path)).toEqual([OSM_ATTRIBUTION]);
      expect(Object.getOwnPropertyDescriptor(route.path, 'attribution')?.enumerable).toBe(false);
      for (const station of route.stations) {
        expect(attributionOf(station.location)).toEqual([OSM_ATTRIBUTION]);
        expect(Object.getOwnPropertyDescriptor(station.location, 'attribution')?.enumerable).toBe(
          false,
        );
      }
      const serialized = JSON.parse(JSON.stringify(route));
      expect(serialized.attribution).toEqual([OSM_ATTRIBUTION]);
      expect(serialized.path.attribution).toBeUndefined();
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function basemapBatchRequests() {
  return {
    seoul: { bbox, layers: ['water'] as OsmLayer[], file: 'seoul-basemap.json' },
    busan: {
      bbox: { west: 129.0, south: 35.08, east: 129.1, north: 35.15 },
      layers: ['water'] as OsmLayer[],
      simplify: true,
    },
  };
}

function basemapBatchFetch(calls: string[]): typeof fetch {
  return (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new URLSearchParams(String(init?.body)).get('data') ?? '');
    return new Response(JSON.stringify(basemapResponse), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('loadOsmBasemaps', () => {
  test('loads named basemaps sequentially with default and explicit files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-osm-batch-'));
    try {
      const calls: string[] = [];
      const basemaps = await loadOsmBasemaps(basemapBatchRequests(), {
        dir: pathToFileURL(`${dir}/`),
        retries: 0,
        fetchImpl: basemapBatchFetch(calls),
      });
      expect(Object.keys(basemaps)).toEqual(['seoul', 'busan']);
      expect(basemaps.seoul.features).toHaveLength(1);
      expect(basemaps.busan.attribution).toEqual([OSM_ATTRIBUTION]);
      expect(calls).toHaveLength(2);
      expect(calls[0]).toContain('(37.65,127.08,37.67,127.1)');
      expect(calls[1]).toContain('(35.08,129,35.15,129.1)');
      expect(existsSync(join(dir, 'seoul-basemap.json'))).toBe(true);
      expect(existsSync(join(dir, 'busan.json'))).toBe(true);
      expect(storedEnvelope(join(dir, 'busan.json')).cache.params).toEqual({
        bbox: [129.0, 35.08, 129.1, 35.15],
        layers: ['water'],
        precision: 5,
        spec: osmBasemapSpec(['water']),
      });
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmBasemaps errors', () => {
  test('propagates request errors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-osm-batch-'));
    try {
      const fetchImpl = (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch;
      await expect(
        loadOsmBasemaps(
          { broken: { bbox, layers: ['water'] } },
          { dir: pathToFileURL(`${dir}/`), retries: 0, fetchImpl },
        ),
      ).rejects.toThrow(/Failed to fetch OSM basemap/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmRoutes', () => {
  test('loads named relations keyed by name using route-<id>.json files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-osm-routes-'));
    try {
      const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const query = new URLSearchParams(String(init?.body)).get('data') ?? '';
        const match = /rel\((\d+)\)/.exec(query);
        const id = Number(match?.[1] ?? 0);
        return new Response(JSON.stringify(routeResponseFor(id, `Line ${id}`)), { status: 200 });
      }) as unknown as typeof fetch;
      const routes = await loadOsmRoutes(
        { first: 100, second: 101 },
        { dir: pathToFileURL(`${dir}/`), retries: 0, fetchImpl },
      );
      expect(Object.keys(routes)).toEqual(['first', 'second']);
      expect(routes.first.name).toBe('Line 100');
      expect(routes.second.name).toBe('Line 101');
      expect(routes.first.attribution).toEqual([OSM_ATTRIBUTION]);
      expect(attributionOf(routes.second.path)).toEqual([OSM_ATTRIBUTION]);
      expect(existsSync(join(dir, 'route-100.json'))).toBe(true);
      expect(existsSync(join(dir, 'route-101.json'))).toBe(true);
      expect(storedEnvelope(join(dir, 'route-101.json')).cache.params).toEqual({
        relationId: 101,
        spec: OSM_ROUTE_SPEC_VERSION,
      });
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const creditA = { text: 'Route A', licence: 'CC0' };
const creditB = { text: 'Route B', licence: 'CC0' };

function pathOf(...points: LonLat[]): LonLat[] {
  return points.map(([lon, lat]) => [lon, lat]);
}

describe('routeSegment attribution', () => {
  test('attaches the route credits to the returned path non-enumerably', () => {
    const route: OsmRoute = {
      name: 'Line 4',
      ref: '4',
      path: attachAttribution(pathOf([127.08, 37.66], [127.09, 37.67], [127.1, 37.68]), [creditA]),
      stations: [
        { name: 'Buramsan', location: [127.08, 37.66], code: '409' },
        { name: 'ByeollaeByeolgaram', location: [127.09, 37.67], code: '408' },
        { name: 'Sadang', location: [127.1, 37.68], code: '410' },
      ],
    };
    const segment = routeSegment(withAttribution(route, [creditA]), '409', '410');
    expect(segment.path).toEqual([
      [127.08, 37.66],
      [127.09, 37.67],
      [127.1, 37.68],
    ]);
    expect(attributionOf(segment.path)).toEqual([creditA]);
    expect(Object.getOwnPropertyDescriptor(segment.path, 'attribution')?.enumerable).toBe(false);
  });
});

describe('joinRoutes junction and credits', () => {
  test('drops the shared junction vertex and dedupes tagged credits', () => {
    const first = attachAttribution(pathOf([0, 0], [1, 0]), [creditA]);
    const second = attachAttribution(pathOf([1, 0], [2, 0]), [creditA, creditB]);
    const joined: WithAttribution<LonLat[]> = joinRoutes([first, second]);
    expect([...joined]).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(attributionOf(joined)).toEqual([creditA, creditB]);
    expect(Object.getOwnPropertyDescriptor(joined, 'attribution')?.enumerable).toBe(false);
    const assignable: LonLat[] = joined;
    expect(assignable === joined).toBe(true);
  });

  test('accepts routeSegment objects and collects path credits', () => {
    const route: OsmRoute = {
      name: 'Line',
      ref: 'L',
      path: attachAttribution(pathOf([0, 0], [1, 0], [2, 0]), [creditA]),
      stations: [
        { name: 'A', location: [0, 0], code: '1' },
        { name: 'B', location: [1, 0], code: '2' },
        { name: 'C', location: [2, 0], code: '3' },
      ],
    };
    const tagged = withAttribution(route, [creditA]);
    const joined = joinRoutes([routeSegment(tagged, '1', '2'), routeSegment(tagged, '2', '3')]);
    expect([...joined]).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(attributionOf(joined)).toEqual([creditA]);
  });
});

describe('joinRoutes tolerance and gaps', () => {
  test('uses a 1e-4 degree tolerance by default, strict 0, and reports gaps', () => {
    const near = joinRoutes([pathOf([0, 0], [1, 0]), pathOf([1.00005, 0], [2, 0])]);
    expect([...near]).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(() =>
      joinRoutes([pathOf([0, 0], [1, 0]), pathOf([1.00005, 0], [2, 0])], { toleranceDeg: 0 }),
    ).toThrow(
      /joinRoutes\(\) gap between segment 0 ending at \[1, 0\] and segment 1 starting at \[1\.00005, 0\]/,
    );
    expect([
      ...joinRoutes([pathOf([0, 0], [1, 0]), pathOf([1, 0], [2, 0])], { toleranceDeg: 0 }),
    ]).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(() => joinRoutes([pathOf([0, 0], [1, 0]), pathOf([1.01, 0], [2, 0])])).toThrow(
      /gap.*is 0\.01/,
    );
    expect(() => joinRoutes([pathOf([0, 0]), pathOf([0, 0])], { toleranceDeg: -1 })).toThrow(
      /toleranceDeg/,
    );
  });
});

const ktxRouteFixture: OsmRoute = {
  name: '경부선 KTX: 서울 → 부산',
  ref: 'KTX',
  path: [
    [126.97, 37.55],
    [127.38, 36.35],
    [128.6, 35.87],
    [129.04, 35.11],
  ],
  stations: [
    { name: '서울', location: [126.97, 37.55], code: 'S' },
    { name: '대전', location: [127.38, 36.35], code: 'D' },
    { name: '동대구', location: [128.6, 35.87], code: 'G' },
    { name: '', location: [129.04, 35.11], code: 'B' },
  ],
};

const KTX_STOP_SPECS = {
  seoul: {
    station: 'S',
    korean: '서울',
    latin: 'Seoul',
    label: { primary: '서울', secondary: 'Seoul' },
  },
  busan: {
    station: '부산',
    korean: '부산',
    latin: 'Busan',
    fallback: 'last' as const,
    label: { primary: '부산', secondary: 'Busan' },
  },
} as const;

describe('routeStops station resolution and field inference', () => {
  test('resolves stations, preserves extra fields, and infers KTX field types', () => {
    const stops = routeStops(ktxRouteFixture, KTX_STOP_SPECS);
    const label: PlaceLabel = stops.seoul.label;
    const korean: string = stops.seoul.korean;
    const station: string | undefined = stops.busan.station;
    const fallback: 'last' | undefined = stops.busan.fallback;
    const at: LonLat = stops.busan.at;
    const location: LonLat = stops.busan.location;
    const fraction: number = stops.busan.fraction;
    expect(label).toEqual({ primary: '서울', secondary: 'Seoul' });
    expect(korean).toBe('서울');
    expect(station).toBe('부산');
    expect(fallback).toBe('last');
    expect(stops.seoul.at).toEqual([126.97, 37.55]);
    expect(stops.seoul.location).toEqual([126.97, 37.55]);
    expect(stops.seoul.fraction).toBeCloseTo(0, 6);
    expect(stops.seoul.label).toEqual({ primary: '서울', secondary: 'Seoul' });
    expect(stops.seoul.korean).toBe('서울');
    expect(stops.busan.at).toEqual([129.04, 35.11]);
    expect(stops.busan.location).toEqual([129.04, 35.11]);
    expect(stops.busan.fraction).toBeCloseTo(1, 6);
    expect(stops.busan.label).toEqual({ primary: '부산', secondary: 'Busan' });
    expect(at).toEqual([129.04, 35.11]);
    expect(location).toEqual([129.04, 35.11]);
    expect(fraction).toBeCloseTo(1, 6);
  });
});

describe('routeStops fallback and explicit at', () => {
  test('supports fallback endpoints and explicit at locations', () => {
    const fallback = routeStops(ktxRouteFixture, {
      start: { station: 'missing', fallback: 'first' },
      end: { station: 'missing', fallback: 'last' },
    });
    expect(fallback.start.at).toEqual([126.97, 37.55]);
    expect(fallback.end.at).toEqual([129.04, 35.11]);
    const explicit = routeStops(ktxRouteFixture, {
      mid: { station: 'S', at: [127.38, 36.35] },
    });
    expect(explicit.mid.at).toEqual([127.38, 36.35]);
    expect(explicit.mid.fraction).toBeGreaterThan(0);
    expect(explicit.mid.fraction).toBeLessThan(1);
    expect(explicit.mid.location[0]).toBeCloseTo(127.38, 6);
    expect(explicit.mid.location[1]).toBeCloseTo(36.35, 6);
  });
});

describe('routeStops custom and plain paths', () => {
  test('snaps against custom paths and plain path input', () => {
    const customPath = routeStops(ktxRouteFixture, {
      mid: {
        station: 'D',
        path: [
          [127.0, 37.0],
          [127.38, 36.35],
        ],
      },
    });
    expect(customPath.mid.location).toEqual([127.38, 36.35]);
    expect(customPath.mid.fraction).toBeCloseTo(1, 6);
    const plain = routeStops(
      [
        [0, 0],
        [2, 0],
      ],
      { mid: { at: [1, 0], tag: 'x' } },
    );
    expect(plain.mid.at).toEqual([1, 0]);
    expect(plain.mid.location[0]).toBeCloseTo(1, 6);
    expect(plain.mid.fraction).toBeCloseTo(0.5, 6);
    expect(plain.mid.tag).toBe('x');
  });
});

describe('routeStops parity and errors', () => {
  test('matches renderer routeStops fractions and reports clear errors', () => {
    const snapped = routeStops(ktxRouteFixture, {
      daejeon: { at: [127.38, 36.35] },
    }).daejeon;
    const rendererSnapped = rendererRouteStops(ktxRouteFixture.path, {
      daejeon: { at: [127.38, 36.35] },
    }).daejeon;
    expect(snapped.location).toEqual(rendererSnapped.location);
    expect(snapped.fraction).toBeCloseTo(rendererSnapped.fraction, 12);
    expect(routeStation(ktxRouteFixture, 'S')).toEqual([126.97, 37.55]);
    expect(() => routeStops(ktxRouteFixture, { x: { station: 'nowhere' } })).toThrow(
      /Station "nowhere" not found on route "경부선 KTX: 서울 → 부산"/,
    );
    expect(() => routeStops(ktxRouteFixture, { x: {} })).toThrow(
      'routeStops() stop "x" needs a station name on the route or an explicit at location',
    );
    expect(() => routeStops(ktxRouteFixture.path, { x: { station: 'S' } })).toThrow(
      'routeStops() stop "x" needs a station name on the route or an explicit at location',
    );
    expect(() => routeStops(ktxRouteFixture, { x: { at: [Number.NaN, 1] } })).toThrow(
      /finite \[lon, lat\]/,
    );
  });
});
