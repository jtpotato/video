import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  basemapCacheParams,
  type BBox,
  buildOsmQuery,
  buildRouteQuery,
  classifyOsmTags,
  clearCacheMemo,
  createCacheEnvelope,
  fetchOsm,
  fetchOsmRoute,
  loadOsmBasemap,
  loadOsmRoute,
  type OsmLayer,
  type OsmRoute,
  overpassToGeoJSON,
  parseBbox,
  parseOsmRoute,
  routeCacheParams,
  routeSegment,
} from '@video/data';

function coastlineResponse(ways: [number, number][][]) {
  return {
    elements: ways.map((way, index) => ({
      type: 'way',
      id: index + 1,
      tags: { natural: 'coastline' },
      geometry: way.map(([lon, lat]) => ({ lon, lat })),
    })),
  };
}

const overpassFixture = {
  elements: [
    {
      type: 'way',
      id: 1,
      tags: { highway: 'residential' },
      geometry: [
        { lat: 37.6756826, lon: 127.0897647 },
        { lat: 37.67578, lon: 127.0892753 },
      ],
    },
    {
      type: 'way',
      id: 2,
      tags: { building: 'yes' },
      geometry: [
        { lat: 37.67, lon: 127.08 },
        { lat: 37.67, lon: 127.081 },
        { lat: 37.671, lon: 127.081 },
        { lat: 37.67, lon: 127.08 },
      ],
    },
    {
      type: 'way',
      id: 3,
      tags: { amenity: 'cafe' },
      geometry: [
        { lat: 37.67, lon: 127.08 },
        { lat: 37.671, lon: 127.081 },
      ],
    },
    {
      type: 'relation',
      id: 4,
      tags: { type: 'multipolygon', natural: 'water' },
      members: [
        {
          type: 'way',
          ref: 10,
          role: 'outer',
          geometry: [
            { lat: 37.68, lon: 127.09 },
            { lat: 37.68, lon: 127.091 },
            { lat: 37.681, lon: 127.091 },
            { lat: 37.681, lon: 127.09 },
            { lat: 37.68, lon: 127.09 },
          ],
        },
        {
          type: 'way',
          ref: 11,
          role: 'inner',
          geometry: [
            { lat: 37.6802, lon: 127.0902 },
            { lat: 37.6802, lon: 127.0908 },
            { lat: 37.6808, lon: 127.0908 },
            { lat: 37.6808, lon: 127.0902 },
            { lat: 37.6802, lon: 127.0902 },
          ],
        },
        {
          type: 'way',
          ref: 12,
          role: 'outer',
          geometry: [
            { lat: 37.68, lon: 127.092 },
            { lat: 37.68, lon: 127.093 },
            { lat: 37.681, lon: 127.093 },
            { lat: 37.681, lon: 127.092 },
            { lat: 37.68, lon: 127.092 },
          ],
        },
      ],
    },
  ],
};

const routeFixture = {
  elements: [
    {
      type: 'relation',
      id: 100,
      tags: {
        type: 'route',
        route: 'subway',
        name: 'Line 4',
        ref: '4',
        colour: '#00A4E3',
      },
      members: [
        { type: 'node', ref: 2, role: 'stop', lat: 37.67, lon: 127.09 },
        {
          type: 'way',
          ref: 10,
          role: '',
          geometry: [
            { lat: 37.66, lon: 127.08 },
            { lat: 37.67, lon: 127.09 },
          ],
        },
        { type: 'node', ref: 1, role: 'stop', lat: 37.66, lon: 127.08 },
        {
          type: 'way',
          ref: 11,
          role: '',
          geometry: [
            { lat: 37.68, lon: 127.1 },
            { lat: 37.67, lon: 127.09 },
          ],
        },
      ],
    },
    {
      type: 'node',
      id: 1,
      lat: 37.66,
      lon: 127.08,
      tags: { name: 'Buramsan', ref: '409' },
    },
    {
      type: 'node',
      id: 2,
      lat: 37.67,
      lon: 127.09,
      tags: { name: 'ByeollaeByeolgaram', ref: '408' },
    },
  ],
};

describe('classifyOsmTags', () => {
  test('maps OSM tags to the fixed layer taxonomy', () => {
    expect(classifyOsmTags({ leisure: 'park' })).toBe('green');
    expect(classifyOsmTags({ landuse: 'forest' })).toBe('green');
    expect(classifyOsmTags({ natural: 'wood' })).toBe('green');
    expect(classifyOsmTags({ natural: 'water' })).toBe('water');
    expect(classifyOsmTags({ waterway: 'riverbank' })).toBe('water');
    expect(classifyOsmTags({ landuse: 'reservoir' })).toBe('water');
    expect(classifyOsmTags({ waterway: 'river' })).toBe('water');
    expect(classifyOsmTags({ building: 'yes' })).toBe('building');
    expect(classifyOsmTags({ building: 'no' })).toBeUndefined();
    expect(classifyOsmTags({ highway: 'primary' })).toBe('road_major');
    expect(classifyOsmTags({ highway: 'tertiary_link' })).toBe('road_major');
    expect(classifyOsmTags({ highway: 'residential' })).toBe('road_minor');
    expect(classifyOsmTags({ highway: 'footway' })).toBe('road_path');
    expect(classifyOsmTags({ railway: 'subway' })).toBe('rail');
    expect(classifyOsmTags({ amenity: 'cafe' })).toBeUndefined();
    expect(classifyOsmTags(undefined)).toBeUndefined();
  });
});

describe('overpassToGeoJSON', () => {
  test('converts ways and multipolygons, rounds coordinates, and skips unknown tags', () => {
    const data = overpassToGeoJSON(overpassFixture);
    expect(data.features.map((feature) => feature.properties?.layer)).toEqual([
      'road_minor',
      'building',
      'water',
    ]);
    const road = data.features[0]!;
    expect(road.geometry?.type).toBe('LineString');
    if (road.geometry?.type === 'LineString') {
      expect(road.geometry.coordinates[0]).toEqual([127.08976, 37.67568]);
    }
    expect(data.features[1]!.geometry?.type).toBe('Polygon');
    const water = data.features[2]!.geometry;
    expect(water?.type).toBe('MultiPolygon');
    if (water?.type === 'MultiPolygon') {
      expect(water.coordinates).toHaveLength(2);
      expect(water.coordinates[0]).toHaveLength(2);
      expect(water.coordinates[1]).toHaveLength(1);
    }
  });

  test('filters to requested layers and rejects malformed responses', () => {
    const data = overpassToGeoJSON(overpassFixture, { layers: ['building'] });
    expect(data.features).toHaveLength(1);
    expect(data.features[0]!.properties?.layer).toBe('building');
    expect(() => overpassToGeoJSON({ nope: true })).toThrow(/elements/);
  });
});

const coastBbox: [number, number, number, number] = [0, 0, 10, 10];

function polygonLonRange(response: unknown): [number, number] {
  const geometry = overpassToGeoJSON(response, { bbox: coastBbox }).features[0]!.geometry;
  expect(geometry?.type).toBe('Polygon');
  const ring = geometry?.type === 'Polygon' ? geometry.coordinates[0]! : [];
  const lons = ring.map((point) => point[0] as number);
  return [Math.min(...lons), Math.max(...lons)];
}

describe('ocean coastline closure', () => {
  test('stitches ways and closes a chain along the bbox on the sea side', () => {
    const response = coastlineResponse([
      [
        [4, 5],
        [4, 10],
      ],
      [
        [4, 0],
        [4, 5],
      ],
    ]);
    const data = overpassToGeoJSON(response, { bbox: coastBbox });
    expect(data.features).toHaveLength(1);
    expect(data.features[0]!.properties?.layer).toBe('ocean');
    const [west, east] = polygonLonRange(response);
    expect(west).toBeCloseTo(4, 5);
    expect(east).toBeCloseTo(10, 5);
  });

  test('puts the ocean on the west when the coastline runs south', () => {
    const response = coastlineResponse([
      [
        [6, 10],
        [6, 0],
      ],
    ]);
    const [west, east] = polygonLonRange(response);
    expect(west).toBeCloseTo(0, 5);
    expect(east).toBeCloseTo(6, 5);
  });
});

function pointInRing(point: [number, number], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    const crosses = yi! > point[1] !== yj! > point[1];
    if (crosses && point[0] < ((xj! - xi!) * (point[1] - yi!)) / (yj! - yi!) + xi!) {
      inside = !inside;
    }
  }
  return inside;
}

function inOcean(point: [number, number], geometry: unknown): boolean {
  const polygon = geometry as { type?: string; coordinates?: number[][][] } | undefined;
  if (polygon?.type !== 'Polygon' || !polygon.coordinates) {
    return false;
  }
  const [outer, ...holes] = polygon.coordinates;
  return pointInRing(point, outer!) && !holes.some((hole) => pointInRing(point, hole));
}

describe('ocean coastline islands and filters', () => {
  test('uses closed coastline rings as island holes and omits ocean without a bbox', () => {
    const response = coastlineResponse([
      [
        [4, 0],
        [4, 10],
      ],
      [
        [6.5, 4.5],
        [8, 4.5],
        [8, 5.5],
        [6.5, 5.5],
        [6.5, 4.5],
      ],
    ]);
    const geometry = overpassToGeoJSON(response, { bbox: coastBbox }).features[0]!.geometry;
    expect(geometry?.type).toBe('Polygon');
    if (geometry?.type === 'Polygon') {
      expect(geometry.coordinates).toHaveLength(2);
    }
    expect(overpassToGeoJSON(response).features).toHaveLength(0);
    const otherLayers = overpassToGeoJSON(response, { bbox: coastBbox, layers: ['building'] });
    expect(otherLayers.features).toHaveLength(0);
  });
});

test('ocean keeps land dry when an island is clipped by the bbox edge', () => {
  const response = coastlineResponse([
    [
      [4, 0],
      [4, 10],
    ],
    [
      [6, 9.5],
      [8, 9.5],
      [8, 10.5],
      [6, 10.5],
      [6, 9.5],
    ],
  ]);
  const geometry = overpassToGeoJSON(response, { bbox: coastBbox }).features[0]!.geometry;
  expect(geometry?.type).toBe('Polygon');
  expect(inOcean([5.5, 5], geometry)).toBe(true);
  expect(inOcean([7, 9.8], geometry)).toBe(false);
  expect(inOcean([2, 5], geometry)).toBe(false);
});

function evenOddInGeometry(point: [number, number], geometry: unknown): boolean {
  const shape = geometry as
    { type?: string; coordinates?: number[][][] | number[][][][] } | null | undefined;
  if (!shape?.coordinates) {
    return false;
  }
  const polygons =
    shape.type === 'MultiPolygon'
      ? (shape.coordinates as number[][][][])
      : [shape.coordinates as number[][][]];
  let inside = false;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      if (pointInRing(point, ring)) {
        inside = !inside;
      }
    }
  }
  return inside;
}

test('splits coastline ways that dip outside the bbox without adding a boundary chord', () => {
  const response = coastlineResponse([
    [
      [0, 1],
      [3, 1],
      [3.5, -1],
      [4, 1],
      [7, 1],
      [10, 1],
    ],
  ]);
  const geometry = overpassToGeoJSON(response, { bbox: coastBbox }).features[0]!.geometry;
  expect(evenOddInGeometry([5, 0.5], geometry)).toBe(true);
  expect(evenOddInGeometry([5, 5], geometry)).toBe(false);
  expect(evenOddInGeometry([1, 5], geometry)).toBe(false);
});

describe('parseOsmRoute', () => {
  test('chains ways in order and sorts stations along the path', () => {
    const route = parseOsmRoute(routeFixture, 100);
    expect(route.name).toBe('Line 4');
    expect(route.ref).toBe('4');
    expect(route.colour).toBe('#00A4E3');
    expect(route.path).toEqual([
      [127.08, 37.66],
      [127.09, 37.67],
      [127.1, 37.68],
    ]);
    expect(route.stations).toEqual([
      { name: 'Buramsan', location: [127.08, 37.66], code: '409' },
      { name: 'ByeollaeByeolgaram', location: [127.09, 37.67], code: '408' },
    ]);
  });

  test('throws clearly when the relation is missing', () => {
    expect(() => parseOsmRoute(routeFixture, 999)).toThrow(/relation 999/);
  });
});

const middleRoute: OsmRoute = {
  name: 'Test line',
  ref: 'T',
  path: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [4, 0],
  ],
  stations: [
    { name: 'A', location: [0, 0], code: '1' },
    { name: 'B', location: [2, 0], code: '2' },
    { name: 'C', location: [4, 0], code: '3' },
  ],
};

describe('routeSegment forward', () => {
  test('slices between stations by code or name, inclusive', () => {
    const route = parseOsmRoute(routeFixture, 100);
    const segment = routeSegment(route, '409', '408');
    expect(segment.path).toEqual([
      [127.08, 37.66],
      [127.09, 37.67],
    ]);
    expect(segment.stations.map((station) => station.code)).toEqual(['409', '408']);
    expect(routeSegment(route, 'Buramsan', 'ByeollaeByeolgaram').path).toEqual(segment.path);
    const middle = routeSegment(middleRoute, '2', '3');
    expect(middle.path).toEqual([
      [2, 0],
      [3, 0],
      [4, 0],
    ]);
    expect(middle.stations.map((station) => station.name)).toEqual(['B', 'C']);
  });
});

describe('routeSegment reverse and errors', () => {
  test('reverses the path so it runs from from to to', () => {
    const route = parseOsmRoute(routeFixture, 100);
    const segment = routeSegment(route, '408', '409');
    expect(segment.path).toEqual([
      [127.09, 37.67],
      [127.08, 37.66],
    ]);
    expect(segment.stations.map((station) => station.code)).toEqual(['408', '409']);
    const middle = routeSegment(middleRoute, '3', '2');
    expect(middle.path).toEqual([
      [4, 0],
      [3, 0],
      [2, 0],
    ]);
    expect(middle.stations.map((station) => station.name)).toEqual(['C', 'B']);
  });

  test('throws clearly when a station is missing', () => {
    const route = parseOsmRoute(routeFixture, 100);
    expect(() => routeSegment(route, '999', '408')).toThrow(
      /Station "999" not found on route "Line 4"/,
    );
    expect(() => routeSegment(route, '409', 'Nowhere')).toThrow(/Station "Nowhere"/);
  });
});

describe('Overpass query builders', () => {
  test('builds bbox queries in Overpass order and route queries with member nodes', () => {
    const query = buildOsmQuery([127.05, 37.64, 127.14, 37.71], ['building', 'road_major']);
    expect(query).toContain('way["building"](37.64,127.05,37.71,127.14);');
    expect(query).toContain(
      'way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"](37.64,127.05,37.71,127.14);',
    );
    expect(query).not.toContain('road_minor');
    expect(query).toContain('out body geom;');
    const oceanQuery = buildOsmQuery([127, 35, 129, 37], ['ocean']);
    expect(oceanQuery).toContain('way["natural"="coastline"](34.5,126.5,37.5,129.5);');
    expect(buildRouteQuery(2718884)).toContain('rel(2718884);');
    expect(buildRouteQuery(2718884)).toContain('node(r);');
  });

  test('parses and validates CLI bboxes', () => {
    const parsed: BBox = parseBbox('127.05, 37.64, 127.14, 37.71');
    expect(parsed).toEqual([127.05, 37.64, 127.14, 37.71]);
    expect(() => parseBbox('127.05,37.64')).toThrow(/west,south,east,north/);
    expect(() => parseBbox('127.14,37.64,127.05,37.71')).toThrow(/west .* must be less than east/);
    expect(() => parseBbox('-200,37.64,127.05,37.71')).toThrow(/out of range/);
  });
});

describe('fetchOsm errors', () => {
  test('reports rate limits, timeouts, and Overpass remarks clearly', async () => {
    const rateLimited = (async () =>
      new Response('busy', { status: 429 })) as unknown as typeof fetch;
    await expect(fetchOsm([0, 0, 1, 1], { fetchImpl: rateLimited, retries: 0 })).rejects.toThrow(
      /rate limit/i,
    );
    const timedOut = (async () => {
      throw new DOMException('timed out', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(fetchOsm([0, 0, 1, 1], { fetchImpl: timedOut, retries: 0 })).rejects.toThrow(
      /timed out/,
    );
    const remarked = (async () =>
      new Response(JSON.stringify({ remark: 'runtime error: Query timed out' }), {
        status: 200,
      })) as unknown as typeof fetch;
    await expect(fetchOsm([0, 0, 1, 1], { fetchImpl: remarked, retries: 0 })).rejects.toThrow(
      /Overpass query failed/,
    );
  });
});

const okResponse = () => new Response(JSON.stringify({ elements: [] }), { status: 200 });

describe('Overpass retries', () => {
  test('retries transient statuses with exponential backoff', async () => {
    const statuses = [429, 504];
    let calls = 0;
    const fetchImpl = (async () => {
      const status = statuses[calls] ?? 200;
      calls++;
      return status === 200 ? okResponse() : new Response('busy', { status });
    }) as unknown as typeof fetch;
    const delays: number[] = [];
    const data = await fetchOsm([0, 0, 1, 1], {
      fetchImpl,
      retryDelayMs: 100,
      sleepImpl: async (ms) => {
        delays.push(ms);
      },
    });
    expect(data.features).toEqual([]);
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);
  });

  test('retries network errors and fetchOsmRoute shares the retry loop', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      if (calls === 1) {
        throw new TypeError('fetch failed');
      }
      return new Response(JSON.stringify(routeFixture), { status: 200 });
    }) as unknown as typeof fetch;
    const route = await fetchOsmRoute(100, {
      fetchImpl,
      retryDelayMs: 0,
      sleepImpl: async () => {},
    });
    expect(route.name).toBe('Line 4');
    expect(calls).toBe(2);
  });
});

describe('Overpass retry limits', () => {
  test('gives up after the configured retries with a clear message', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response('busy', { status: 429 });
    }) as unknown as typeof fetch;
    await expect(
      fetchOsm([0, 0, 1, 1], {
        fetchImpl,
        retries: 2,
        retryDelayMs: 0,
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow(/rate limit.*after 3 attempts/i);
    expect(calls).toBe(3);
  });

  test('does not retry non-transient errors and validates retry options', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response('bad query', { status: 400 });
    }) as unknown as typeof fetch;
    await expect(
      fetchOsm([0, 0, 1, 1], { fetchImpl, retryDelayMs: 0, sleepImpl: async () => {} }),
    ).rejects.toThrow(/HTTP 400/);
    expect(calls).toBe(1);
    await expect(fetchOsm([0, 0, 1, 1], { retries: -1 })).rejects.toThrow(/non-negative integer/);
  });
});

describe('Overpass unreachable hosts', () => {
  test('fails fast without retrying', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      throw Object.assign(new TypeError('ECONNREFUSED: unable to connect'), {
        code: 'ECONNREFUSED',
      });
    }) as unknown as typeof fetch;
    await expect(
      fetchOsm([0, 0, 1, 1], {
        fetchImpl,
        retries: 3,
        retryDelayMs: 1000,
        sleepImpl: async () => {},
      }),
    ).rejects.toThrow(/ECONNREFUSED/);
    expect(calls).toBe(1);
  });
});

describe('Overpass retries disabled', () => {
  test('retries: 0 disables retries', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return new Response('busy', { status: 504 });
    }) as unknown as typeof fetch;
    await expect(
      fetchOsm([0, 0, 1, 1], { fetchImpl, retries: 0, retryDelayMs: 0, sleepImpl: async () => {} }),
    ).rejects.toThrow(/HTTP 504/);
    expect(calls).toBe(1);
  });
});

describe('CLI cache envelopes', () => {
  test('basemap and route envelopes match loader metadata params', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'video-osm-cli-'));
    try {
      const bbox = parseBbox('127.05,37.64,127.14,37.71');
      const layers: readonly OsmLayer[] = ['water'];
      const cliBasemap = createCacheEnvelope('OSM basemap', basemapCacheParams(bbox, layers), {});
      const cliRoute = createCacheEnvelope('OSM route', routeCacheParams(100), {});
      const basemapFile = join(dir, 'basemap.json');
      const routeFile = join(dir, 'route-100.json');
      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const query = new URLSearchParams(String(init?.body)).get('data') ?? '';
        const payload = query.includes('rel(100)') ? routeFixture : { elements: [] };
        return new Response(JSON.stringify(payload), { status: 200 });
      }) as unknown as typeof fetch;
      await loadOsmBasemap(bbox, { cache: basemapFile, layers, fetchImpl, retries: 0 });
      await loadOsmRoute(100, { cache: routeFile, fetchImpl, retries: 0 });
      const storedBasemap = JSON.parse(readFileSync(basemapFile, 'utf8'));
      const storedRoute = JSON.parse(readFileSync(routeFile, 'utf8'));
      expect(storedBasemap.cache).toEqual(cliBasemap.cache);
      expect(storedRoute.cache).toEqual(cliRoute.cache);
      expect(storedRoute.cache.params).toEqual({ relationId: 100, spec: 1 });
    } finally {
      clearCacheMemo();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
