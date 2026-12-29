import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildRouteSearchQuery,
  clearCacheMemo,
  loadOsmBasemap,
  loadOsmRoute,
  OSM_ATTRIBUTION,
  OSM_ROUTE_SPEC_VERSION,
  osmBasemapSpec,
  parseOsmRoute,
  parseOsmRouteMatches,
  searchOsmRoutes,
} from '@video/data';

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
