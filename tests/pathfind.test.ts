import { describe, expect, test } from 'bun:test';

import {
  buildPathGraph,
  type GeoJSONFeatureCollection,
  groundDistanceMetres,
  routeStops,
  solvePath,
  walkPath,
} from '@video/renderer';

import { loadBasemap } from '../videos/south-korea/src/data/basemap.ts';
import { hasVideoCaches } from './helpers/scene-data.ts';

const A: [number, number] = [127.0, 37.66];
const B: [number, number] = [127.001, 37.66];
const C: [number, number] = [127.001, 37.661];
const D: [number, number] = [127.002, 37.661];
const E: [number, number] = [127.0, 37.662];
const F: [number, number] = [127.002, 37.662];
const G: [number, number] = [127.02, 37.66];
const H: [number, number] = [127.021, 37.66];

function line(layer: string, coordinates: [number, number][]) {
  return {
    type: 'Feature' as const,
    properties: { layer },
    geometry: { type: 'LineString' as const, coordinates },
  };
}

const network: GeoJSONFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    line('road_path', [A, B, C, D]),
    line('road_minor', [A, E, F, D]),
    line('road_path', [G, H]),
    line('rail', [A, D]),
  ],
};

const walkLayers = ['road_path', 'road_minor'];

describe('buildPathGraph', () => {
  test('merges shared vertices and filters features by layer', () => {
    const graph = buildPathGraph(network, { layers: walkLayers });
    expect(graph.nodes).toHaveLength(8);
    const edges = graph.adjacency.reduce((sum, list) => sum + list.length, 0);
    expect(edges).toBe(14);
    const railOnly = buildPathGraph(network, { layers: ['rail'] });
    expect(railOnly.nodes).toHaveLength(2);
    expect(railOnly.adjacency[0]).toHaveLength(1);
  });
});

describe('buildPathGraph tolerance', () => {
  test('merges near-coincident vertices and reads MultiLineString', () => {
    const data: GeoJSONFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        line('road_path', [
          [127.0, 37.66],
          [127.001, 37.66],
        ]),
        {
          type: 'Feature',
          properties: { layer: 'road_path' },
          geometry: {
            type: 'MultiLineString',
            coordinates: [
              [
                [127.0010001, 37.6600001],
                [127.002, 37.66],
              ],
              [
                [127.002, 37.66],
                [127.003, 37.66],
              ],
            ],
          },
        },
      ],
    };
    const graph = buildPathGraph(data, { layers: ['road_path'], tolerance: 1 });
    expect(graph.nodes).toHaveLength(4);
    const route = solvePath(graph, [127.0, 37.66], [127.003, 37.66]);
    expect(route.connected).toBe(true);
    expect(route.points).toHaveLength(4);
  });
});

describe('solvePath shortest route', () => {
  const graph = buildPathGraph(network, { layers: walkLayers });

  test('picks the shortest route and includes the exact endpoints', () => {
    const route = solvePath(graph, A, D);
    expect(route.connected).toBe(true);
    expect(route.points).toEqual([A, B, C, D]);
    const expected =
      groundDistanceMetres(A, B) + groundDistanceMetres(B, C) + groundDistanceMetres(C, D);
    expect(route.distanceMetres).toBeCloseTo(expected, 6);
    expect(route.startSnapMetres).toBeCloseTo(0, 6);
    expect(route.endSnapMetres).toBeCloseTo(0, 6);
  });
});

describe('solvePath snapping', () => {
  const graph = buildPathGraph(network, { layers: walkLayers });

  test('snaps off-network endpoints to the nearest nodes and adds connectors', () => {
    const from: [number, number] = [127.0002, 37.6602];
    const to: [number, number] = [127.0021, 37.6611];
    const route = solvePath(graph, from, to);
    expect(route.connected).toBe(true);
    expect(route.points[0]).toEqual(from);
    expect(route.points.at(-1)).toEqual(to);
    expect(route.points.slice(1, -1)).toEqual([A, B, C, D]);
    expect(route.startSnapMetres).toBeCloseTo(groundDistanceMetres(from, A), 6);
    expect(route.endSnapMetres).toBeCloseTo(groundDistanceMetres(to, D), 6);
    const core =
      groundDistanceMetres(A, B) + groundDistanceMetres(B, C) + groundDistanceMetres(C, D);
    expect(route.distanceMetres).toBeCloseTo(route.startSnapMetres + core + route.endSnapMetres, 6);
  });
});

describe('solvePath snap failures', () => {
  const graph = buildPathGraph(network, { layers: walkLayers });

  test('reports snap failures when endpoints are beyond snapDistance', () => {
    const far: [number, number] = [127.01, 37.66];
    const noStart = solvePath(graph, far, D, { snapDistance: 50 });
    expect(noStart.connected).toBe(false);
    expect(noStart.reason).toBe('no-start');
    expect(noStart.points).toEqual([]);
    expect(noStart.distanceMetres).toBe(0);
    expect(noStart.startSnapMetres).toBeGreaterThan(50);

    const noEnd = solvePath(graph, A, far, { snapDistance: 50 });
    expect(noEnd.connected).toBe(false);
    expect(noEnd.reason).toBe('no-end');
    expect(noEnd.endSnapMetres).toBeGreaterThan(50);
  });
});

describe('solvePath disconnected components', () => {
  const graph = buildPathGraph(network, { layers: walkLayers });

  test('handles disconnected components and empty graphs gracefully', () => {
    const disconnected = solvePath(graph, A, G);
    expect(disconnected.connected).toBe(false);
    expect(disconnected.reason).toBe('disconnected');
    expect(disconnected.points).toEqual([]);
    expect(disconnected.distanceMetres).toBe(0);
    expect(disconnected.startSnapMetres).toBeCloseTo(0, 6);
    expect(disconnected.endSnapMetres).toBeCloseTo(0, 6);

    const empty = buildPathGraph({ type: 'FeatureCollection', features: [] });
    const none = solvePath(empty, A, D);
    expect(none.connected).toBe(false);
    expect(none.reason).toBe('no-start');
    expect(none.startSnapMetres).toBe(Infinity);
    expect(none.endSnapMetres).toBe(Infinity);
  });
});

describe('solvePath same node', () => {
  const graph = buildPathGraph(network, { layers: walkLayers });

  test('returns a zero-length route when both endpoints snap to the same node', () => {
    const route = solvePath(graph, A, A);
    expect(route.connected).toBe(true);
    expect(route.points).toEqual([A]);
    expect(route.distanceMetres).toBe(0);
  });
});

describe('walkPath', () => {
  test('walkPath caches graphs per data object and matches solvePath', () => {
    const expected = solvePath(buildPathGraph(network, { layers: walkLayers }), A, D);
    const first = walkPath(network, A, D, { layers: walkLayers });
    const second = walkPath(network, A, D, { layers: walkLayers });
    expect(first).toEqual(expected);
    expect(second).toEqual(expected);
  });

  test('throws by default when no route connects and require:false returns disconnected', () => {
    expect(() => walkPath(network, A, [140, 0], { layers: walkLayers })).toThrow(
      /No connected route.*over layers/,
    );
    const result = walkPath(network, A, [140, 0], { layers: walkLayers, require: false });
    expect(result.connected).toBe(false);
    expect(result.points).toEqual([]);
  });
});

const stopRoute: [number, number][] = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
];

describe('routeStops segment interiors', () => {
  test('projects stops onto segment interiors with accurate fractions', () => {
    const stops = routeStops(stopRoute, {
      quarter: { at: [0.25, 0.2], name: 'Quarter' },
      half: { at: [1.5, -0.3], name: 'Half' },
      late: { at: [2.75, 0.1], name: 'Late' },
    });
    expect(stops.quarter.location[0]).toBeCloseTo(0.25, 6);
    expect(stops.quarter.location[1]).toBeCloseTo(0, 6);
    expect(stops.quarter.fraction).toBeCloseTo(0.25 / 3, 6);
    expect(stops.half.location[0]).toBeCloseTo(1.5, 6);
    expect(stops.half.location[1]).toBeCloseTo(0, 6);
    expect(stops.half.fraction).toBeCloseTo(0.5, 6);
    expect(stops.late.location[0]).toBeCloseTo(2.75, 6);
    expect(stops.late.fraction).toBeCloseTo(2.75 / 3, 6);
    expect(stops.half.name).toBe('Half');
  });
});

describe('routeStops endpoint and degenerate paths', () => {
  test('clamps projections past the path ends to the endpoint vertices', () => {
    const stops = routeStops(stopRoute, {
      before: { at: [-0.5, 0.4] },
      after: { at: [3.5, -0.4] },
    });
    expect(stops.before.location).toEqual([0, 0]);
    expect(stops.before.fraction).toBe(0);
    expect(stops.after.location).toEqual([3, 0]);
    expect(stops.after.fraction).toBe(1);
  });

  test('handles empty, single-point, and zero-length paths', () => {
    expect(routeStops([], { stop: { at: [1, 2] } }).stop).toEqual({
      at: [1, 2],
      location: [1, 2],
      fraction: 0,
    });
    expect(routeStops([[4, 5]], { stop: { at: [0, 0] } }).stop).toEqual({
      at: [0, 0],
      location: [4, 5],
      fraction: 0,
    });
    const flat = routeStops(
      [
        [0, 0],
        [0, 0],
      ],
      { stop: { at: [0.5, 0.5] } },
    );
    expect(flat.stop.location).toEqual([0, 0]);
    expect(flat.stop.fraction).toBe(0);
  });
});

describe('routeStops bent path', () => {
  test('projects onto the nearest segment of a bent path', () => {
    const bent: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    const stops = routeStops(bent, {
      horizontal: { at: [0.4, 0.3] },
      vertical: { at: [1.2, 0.5] },
      corner: { at: [0.9, 0.9] },
    });
    expect(stops.horizontal.location[0]).toBeCloseTo(0.4, 6);
    expect(stops.horizontal.location[1]).toBeCloseTo(0, 6);
    expect(stops.horizontal.fraction).toBeCloseTo(0.2, 2);
    expect(stops.vertical.location[0]).toBeCloseTo(1, 6);
    expect(stops.vertical.location[1]).toBeCloseTo(0.5, 2);
    expect(stops.vertical.fraction).toBeGreaterThan(0.6);
    expect(stops.vertical.fraction).toBeLessThan(0.85);
    expect(stops.corner.location[0]).toBeCloseTo(1, 6);
    expect(stops.corner.location[1]).toBeCloseTo(0.9, 2);
    expect(stops.corner.fraction).toBeGreaterThan(0.9);
  });
});

describe.skipIf(!hasVideoCaches('south-korea', ['basemap.json']))(
  'south-korea basemap route',
  () => {
    const station: [number, number] = [127.11695, 37.66809];
    const aegibong: [number, number] = [127.100058, 37.661156];

    test('solves the station to Aegibong walk on paths plus minor roads', async () => {
      const basemap = await loadBasemap();
      const route = walkPath(basemap, station, aegibong, { layers: walkLayers });
      expect(route.connected).toBe(true);
      expect(route.points[0]).toEqual(station);
      expect(route.points.at(-1)).toEqual(aegibong);
      expect(route.points.length).toBeGreaterThan(50);
      expect(route.distanceMetres).toBeGreaterThan(1900);
      expect(route.distanceMetres).toBeLessThan(2500);
    });

    test('footpaths alone do not connect the station to the peak', async () => {
      const basemap = await loadBasemap();
      const route = walkPath(basemap, station, aegibong, {
        layers: ['road_path'],
        require: false,
      });
      expect(route.connected).toBe(false);
      expect(route.reason).toBe('disconnected');
    });
  },
);
