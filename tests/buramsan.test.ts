import { describe, expect, test } from 'bun:test';

import { cameraForBounds, drawArrival, Frame, pointAlongRoute, type Vec2 } from '@video/renderer';

import { line4Full } from '../videos/buramsan/src/data/line4-full.ts';
import { buramsanStation, byeollaeByeolgaram, line4 } from '../videos/buramsan/src/data/line4.ts';
import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const camera = cameraForBounds(
  { west: 127.07, south: 37.66, east: 127.125, north: 37.677 },
  viewport,
  0.08,
);

function makeFrame(time: number): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
} {
  const { ctx, calls } = createMockCtx();
  return { frame: new Frame(ctx, { ...viewport, time, camera }), calls };
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const k =
    lengthSq > 0
      ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq))
      : 0;
  return Math.hypot(point[0] - (a[0] + dx * k), point[1] - (a[1] + dy * k));
}

function distanceToPolyline(point: Vec2, polyline: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < polyline.length; i++) {
    best = Math.min(best, distanceToSegment(point, polyline[i - 1]!, polyline[i]!));
  }
  return best;
}

describe('buramsan arrival path', () => {
  test('arrival path is the drawn track segment from Buramsan to ByeollaeByeolgaram', () => {
    expect(line4).toEqual(line4Full.slice(53, 115).reverse());
    expect(line4[0]).toEqual(buramsanStation);
    expect(line4[line4.length - 1]).toEqual(byeollaeByeolgaram);
    expect(buramsanStation).toEqual(line4Full[114]!);
    expect(byeollaeByeolgaram).toEqual(line4Full[53]!);
  });

  test('pin tip lies on the drawn Line 4 track at every progress', () => {
    const { frame: projection } = makeFrame(0);
    const drawn = line4Full.map((point) => projection.screen(point));
    for (const progress of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const { frame, calls } = makeFrame(progress * 4);
      drawArrival(frame, {
        points: line4,
        start: 0,
        duration: 4,
        track: false,
        pin: { size: 80 },
      });
      const tip = calls.find((c) => c.name === 'moveTo')!.args as Vec2;
      expect(distanceToPolyline(tip, drawn)).toBeLessThan(1e-3);
    }
  });

  test('pointAlongRoute stays on the drawn track in world space', () => {
    const { frame } = makeFrame(0);
    const drawn = line4Full.map((point) => frame.screen(point));
    for (const progress of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const at = frame.screen(pointAlongRoute(line4, progress));
      expect(distanceToPolyline(at, drawn)).toBeLessThan(1e-3);
    }
  });
});
