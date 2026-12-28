import { describe, expect, test } from 'bun:test';

import {
  dotCloudPlacements,
  drawDotCloud,
  drawText,
  fontString,
  Frame,
  polylineLength,
  slicePolyline,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

describe('text style extensions', () => {
  test('fontStyle prefixes the CSS font string only when set', () => {
    expect(fontString({ fontStyle: 'italic' })).toBe('italic 500 48px sans-serif');
    expect(fontString({ fontStyle: 'normal' })).toBe('500 48px sans-serif');
    expect(fontString({ fontStyle: 'italic', fontWeight: 700, fontSize: 32 })).toBe(
      'italic 700 32px sans-serif',
    );
  });

  test('italic style reaches the canvas font through Frame.text', () => {
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
    frame.text('x', 10, 20, { fontStyle: 'italic', fontFamily: 'Georgia, serif' });
    expect(frame.ctx.font).toContain('italic');
    expect(frame.ctx.font).toContain('Georgia');
  });
});

describe('text reveal', () => {
  test('draws only the leading fraction of characters', () => {
    const { ctx, calls } = createMockCtx();
    drawText(ctx, 'ABCDE', [10, 20], { reveal: 0.4 });
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills.map((call) => call.args[0])).toEqual(['AB']);
  });

  test('hides everything at zero and draws the full string at one', () => {
    const { ctx, calls } = createMockCtx();
    drawText(ctx, 'ABCDE', [10, 20], { reveal: 0 });
    expect(calls.filter((call) => call.name === 'fillText')).toEqual([]);
    drawText(ctx, 'ABCDE', [10, 20], { reveal: 1 });
    expect(calls.filter((call) => call.name === 'fillText').map((call) => call.args[0])).toEqual([
      'ABCDE',
    ]);
  });
});

describe('polyline slicing', () => {
  const path: [number, number][] = [
    [0, 0],
    [10, 0],
    [10, 10],
  ];

  test('measures arc length', () => {
    expect(polylineLength(path)).toBe(20);
  });

  test('clips the path to a progress fraction', () => {
    expect(slicePolyline(path, 0)).toEqual([]);
    expect(slicePolyline(path, 0.5)).toEqual([
      [0, 0],
      [10, 0],
    ]);
    expect(slicePolyline(path, 0.75)).toEqual([
      [0, 0],
      [10, 0],
      [10, 5],
    ]);
    expect(slicePolyline(path, 1)).toEqual(path);
  });
});

describe('dot clouds', () => {
  test('is deterministic for a seed and stays inside the radius', () => {
    const a = dotCloudPlacements({ center: [0, 0], radius: 100, count: 40, seed: 7 });
    const b = dotCloudPlacements({ center: [0, 0], radius: 100, count: 40, seed: 7 });
    expect(a).toEqual(b);
    expect(a).toHaveLength(40);
    for (const dot of a) {
      expect(Math.hypot(dot.dx, dot.dy)).toBeLessThanOrEqual(100);
    }
  });

  test('honors the hollow center and count', () => {
    const dots = dotCloudPlacements({
      radius: 100,
      count: 12,
      seed: 3,
      hollow: 0.25,
      center: [0, 0],
    });
    expect(dots).toHaveLength(12);
    for (const dot of dots) {
      expect(Math.hypot(dot.dx, dot.dy)).toBeGreaterThanOrEqual(49);
    }
  });

  test('draws nothing at zero alpha and uses the fallback color', () => {
    const { ctx, calls } = createMockCtx();
    drawDotCloud(ctx, { center: [50, 50], radius: 20, alpha: 0 });
    expect(calls.filter((call) => call.name === 'arc')).toEqual([]);
    drawDotCloud(ctx, { center: [50, 50], radius: 20, count: 3, alpha: 1 }, '#123456');
    expect(calls.filter((call) => call.name === 'arc')).toHaveLength(3);
    expect(ctx.fillStyle).toBe('#123456');
  });
});
