import { describe, expect, test } from 'bun:test';

import {
  drawCallout,
  drawMarker,
  drawRoute,
  Frame,
  locationToScreen,
  type LonLat,
  pointAlongRoute,
  WORLD_SIZE,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const camera = { x: 960, y: 540, zoom: 2, rotation: 0 };
const route: LonLat[] = [
  [0, 0],
  [10, 0],
  [20, 0],
];

function makeFrame(time = 0): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
  writes: { name: string; value: unknown }[];
} {
  const { ctx, calls, writes } = createMockCtx();
  return { frame: new Frame(ctx, { ...viewport, time, camera }), calls, writes };
}

describe('pointAlongRoute', () => {
  test('handles empty, single and boundary progress', () => {
    expect(pointAlongRoute([], 0.5)).toEqual([0, 0]);
    expect(pointAlongRoute([[1, 2]], 0.5)).toEqual([1, 2]);
    expect(pointAlongRoute(route, 0)).toEqual(route[0]!);
    expect(pointAlongRoute(route, 1)).toEqual(route[2]!);
  });

  test('interpolates by projected distance', () => {
    const mid = pointAlongRoute(route, 0.5);
    expect(mid[0]).toBeCloseTo(10, 6);
    expect(mid[1]).toBeCloseTo(0, 6);
  });
});

describe('screen-space overlays', () => {
  test('locationToScreen and drawMarker use the camera', () => {
    const { frame, calls } = makeFrame();
    const expected = locationToScreen([0, 0], frame, camera);
    expect(expected[0]).toBeCloseTo(
      viewport.width / 2 + (WORLD_SIZE / 2 - camera.x) * camera.zoom,
      8,
    );
    expect(drawMarker(frame, { location: [0, 0], label: 'Origin' })).toEqual(expected);
    expect(calls.filter((c) => c.name === 'arc').length).toBe(2); // glow + core
    expect(calls.filter((c) => c.name === 'fillText').length).toBe(1);
    calls.length = 0;
    drawMarker(frame, { location: [0, 0], pulse: 0.5 });
    expect(calls.filter((c) => c.name === 'arc').length).toBe(3); // pulse ring, glow + core
  });

  test('drawMarker glow is opt-out', () => {
    const { frame, writes } = makeFrame();
    drawMarker(frame, { location: [0, 0], glow: false });
    expect(writes.some((w) => w.name === 'shadowBlur' && (w.value as number) > 0)).toBe(false);
  });

  test('drawRoute draws nothing at progress 0 and glow, line and head at progress 1', () => {
    const early = makeFrame();
    drawRoute(early.frame, { points: route, progress: 0 });
    expect(early.calls.filter((c) => c.name === 'stroke')).toHaveLength(0);

    const full = makeFrame();
    drawRoute(full.frame, { points: route, progress: 1, head: true });
    expect(full.calls.filter((c) => c.name === 'stroke')).toHaveLength(3);
    expect(full.calls.filter((c) => c.name === 'arc')).toHaveLength(1);
  });

  test('drawCallout sizes box from measured text and connects leader line', () => {
    const { frame, calls } = makeFrame();
    drawCallout(frame, { at: [500, 400], text: 'Hello', offset: [0, -100] });
    expect(calls.some((c) => c.name === 'lineTo' && c.args[0] === 500)).toBe(true);
    expect(calls.some((c) => c.name === 'quadraticCurveTo')).toBe(true);
    expect(calls.filter((c) => c.name === 'fillText')).toHaveLength(1);
  });
});
