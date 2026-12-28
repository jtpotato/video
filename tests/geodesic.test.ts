import { describe, expect, test } from 'bun:test';

import { greatCircleDistanceMetres, greatCircleRoute, type LonLat } from '@video/renderer';

const MEL: LonLat = [144.841, -37.669];
const TPE: LonLat = [121.2328, 25.0777];
const TOKYO: LonLat = [139.7, 35.7];
const SAN_FRANCISCO: LonLat = [-122.4, 37.8];

function wrapLonDelta(a: number, b: number): number {
  const delta = Math.abs(a - b) % 360;
  return delta > 180 ? 360 - delta : delta;
}

describe('greatCircleDistanceMetres', () => {
  test('matches known route distances', () => {
    expect(greatCircleDistanceMetres(MEL, TPE) / 1000).toBeCloseTo(7400, -2);
    expect(greatCircleDistanceMetres(TPE, TPE)).toBe(0);
  });
});

describe('greatCircleRoute', () => {
  test('returns the exact endpoints and evenly sampled waypoints', () => {
    const route = greatCircleRoute(MEL, TPE, { steps: 24 });
    expect(route).toHaveLength(25);
    expect(route[0]).toEqual(MEL);
    expect(route.at(-1)).toEqual(TPE);
    for (const point of route) {
      expect(Number.isFinite(point[0])).toBe(true);
      expect(Number.isFinite(point[1])).toBe(true);
    }
    expect(route[12]![0]).toBeLessThan(MEL[0]);
    expect(route[12]![0]).toBeGreaterThan(TPE[0]);
  });

  test('passes over the Pacific when crossing the antimeridian', () => {
    const route = greatCircleRoute(TOKYO, SAN_FRANCISCO, { steps: 64 });
    expect(route[0]).toEqual(TOKYO);
    expect(route.at(-1)).toEqual(SAN_FRANCISCO);
    expect(route.some(([lon]) => Math.abs(lon) > 170)).toBe(true);
    expect(route.some(([lon]) => Math.abs(lon) < 90)).toBe(false);
    for (let i = 1; i < route.length; i++) {
      expect(wrapLonDelta(route[i]![0], route[i - 1]![0])).toBeLessThan(10);
    }
  });

  test('spacingMetres chooses the waypoint count', () => {
    const route = greatCircleRoute(MEL, TPE, { spacingMetres: 100_000 });
    const distance = greatCircleDistanceMetres(MEL, TPE);
    expect(route.length).toBeGreaterThan(60);
    expect(route.length).toBeLessThan(90);
    const first = greatCircleDistanceMetres(route[0]!, route[1]!);
    expect(first).toBeCloseTo(distance / (route.length - 1), -4);
  });
});
