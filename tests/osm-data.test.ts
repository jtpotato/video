import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildRouteSearchQuery,
  loadOsmBasemap,
  loadOsmRoute,
  OSM_ATTRIBUTION,
  osmBasemapSpec,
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
      expect(JSON.parse(readFileSync(file, 'utf8')).osmSpec).toBe(osmBasemapSpec(['water']));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmBasemap cache', () => {
  test('reads an existing cache without fetching', async () => {
    const { dir, file } = tempCache('basemap.json');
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
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadOsmBasemap fetch', () => {
  test('fetches, filters layers, and writes the cache when missing', async () => {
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
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(cachedData);
    } finally {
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
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(cachedData);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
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
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(cachedRoute);
    } finally {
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
