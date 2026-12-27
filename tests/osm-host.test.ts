import { describe, expect, test } from 'bun:test';

import {
  buildOsmQuery,
  buildRouteQuery,
  classifyOsmTags,
  fetchOsm,
  overpassToGeoJSON,
  parseBbox,
  parseOsmRoute,
} from '@video/renderer/osm';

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

describe('Overpass query builders', () => {
  test('builds bbox queries in Overpass order and route queries with member nodes', () => {
    const query = buildOsmQuery([127.05, 37.64, 127.14, 37.71], ['building', 'road_major']);
    expect(query).toContain('way["building"](37.64,127.05,37.71,127.14);');
    expect(query).toContain(
      'way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"](37.64,127.05,37.71,127.14);',
    );
    expect(query).not.toContain('road_minor');
    expect(query).toContain('out body geom;');
    expect(buildRouteQuery(2718884)).toContain('rel(2718884);');
    expect(buildRouteQuery(2718884)).toContain('node(r);');
  });

  test('parses and validates CLI bboxes', () => {
    expect(parseBbox('127.05, 37.64, 127.14, 37.71')).toEqual([127.05, 37.64, 127.14, 37.71]);
    expect(() => parseBbox('127.05,37.64')).toThrow(/west,south,east,north/);
    expect(() => parseBbox('127.14,37.64,127.05,37.71')).toThrow(/west < east/);
  });
});

describe('fetchOsm errors', () => {
  test('reports rate limits, timeouts, and Overpass remarks clearly', async () => {
    const rateLimited = (async () =>
      new Response('busy', { status: 429 })) as unknown as typeof fetch;
    await expect(fetchOsm([0, 0, 1, 1], { fetchImpl: rateLimited })).rejects.toThrow(/rate limit/i);
    const timedOut = (async () => {
      throw new DOMException('timed out', 'TimeoutError');
    }) as unknown as typeof fetch;
    await expect(fetchOsm([0, 0, 1, 1], { fetchImpl: timedOut })).rejects.toThrow(/timed out/);
    const remarked = (async () =>
      new Response(JSON.stringify({ remark: 'runtime error: Query timed out' }), {
        status: 200,
      })) as unknown as typeof fetch;
    await expect(fetchOsm([0, 0, 1, 1], { fetchImpl: remarked })).rejects.toThrow(
      /Overpass query failed/,
    );
  });
});
