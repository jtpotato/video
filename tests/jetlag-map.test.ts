/** @layout Great-circle curve and focusOn camera helper behaviour tests */

import { describe, expect, test } from 'bun:test';

import { curveRoute, focusOn, greatCircleRoute, type LonLat, lonLatToWorld } from '@video/renderer';

const LONDON: LonLat = [-0.1276, 51.5072];
const NEW_YORK: LonLat = [-74.006, 40.7128];
const PARIS: LonLat = [2.3522, 48.8566];

describe('curveRoute', () => {
  test('greatCircle inserts slerp samples between endpoints', () => {
    const line: LonLat[] = [LONDON, NEW_YORK];
    const curved = curveRoute(line, 'greatCircle');
    expect(curved.length).toBeGreaterThan(2);
    expect(curved[0]).toEqual(LONDON);
    expect(curved[curved.length - 1]).toEqual(NEW_YORK);
    expect(curved).toEqual(greatCircleRoute(LONDON, NEW_YORK, { steps: 64 }));
  });

  test('line returns the original points', () => {
    const line: LonLat[] = [LONDON, NEW_YORK];
    expect(curveRoute(line, 'line')).toBe(line);
    expect(curveRoute(line, undefined)).toBe(line);
  });
});

function pushFocus() {
  return focusOn({
    at: 1,
    target: PARIS,
    zoom: 500,
    duration: 0.8,
    overview: { west: -10, south: 40, east: 20, north: 58 },
    padding: 0.1,
  });
}

describe('focusOn camera push', () => {
  test('builds overview-to-close keys centred on the target', () => {
    const focus = pushFocus();
    expect(focus.start).toBe(1);
    expect(focus.end).toBeCloseTo(1.8, 5);
    expect(focus.keys.length).toBe(2);
    const start = focus.cameraAt(0.5);
    const end = focus.cameraAt(2);
    const [tx, ty] = lonLatToWorld(PARIS);
    expect(end.x).toBeCloseTo(tx, 5);
    expect(end.y).toBeCloseTo(ty, 5);
    expect(end.zoom).toBeCloseTo(500, 5);
    expect(start.zoom).toBeLessThan(end.zoom);
    const mid = focus.cameraAt(1.4);
    expect(mid.zoom).toBeGreaterThan(start.zoom);
    expect(mid.zoom).toBeLessThan(end.zoom);
  });
});

test('focusOn keeps a centred target fixed through the push', () => {
  const [tx, ty] = lonLatToWorld(PARIS);
  const focus = focusOn({
    at: 1,
    target: PARIS,
    zoom: 210,
    duration: 1.2,
    overview: { x: tx, y: ty, zoom: 110 },
  });
  for (const time of [1, 1.3, 1.6, 1.9, 2.2]) {
    const camera = focus.cameraAt(time);
    expect(camera.x).toBeCloseTo(tx, 4);
    expect(camera.y).toBeCloseTo(ty, 4);
  }
  expect(focus.cameraAt(1).zoom).toBeCloseTo(110, 4);
  expect(focus.cameraAt(2.2).zoom).toBeCloseTo(210, 4);
});

describe('focusOn labels', () => {
  test('staggered reveals start after the push is underway', () => {
    const focus = focusOn({
      at: 0,
      target: PARIS,
      duration: 1,
      labelLead: 0.7,
      labelStagger: 0.04,
      labelDuration: 0.12,
      labels: [PARIS, [2.3, 48.86], [2.4, 48.87]],
    });
    const [first, second, third] = focus.labels;
    expect(first!.start).toBeCloseTo(0.7, 5);
    expect(second!.start).toBeCloseTo(0.74, 5);
    expect(third!.start).toBeCloseTo(0.78, 5);
    expect(first!.alpha(0.69)).toBe(0);
    expect(first!.alpha(0.8)).toBeGreaterThan(0);
    expect(first!.alpha(1)).toBe(1);
  });
});
