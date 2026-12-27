import { describe, expect, test } from 'bun:test';

import {
  at,
  createTheme,
  defaultTheme,
  drawArrow,
  fontString,
  frameToTime,
  roundedRectPath,
  timeToFrame,
  totalFrames,
  tracePolygon,
  tracePolyline,
  type VideoSpec,
  wrapText,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const video = {
  name: 'demo',
  width: 100,
  height: 100,
  fps: 60,
  duration: 2,
  markers: { cue: 1.5 },
  render: () => {},
} satisfies VideoSpec;

describe('video helpers', () => {
  test('frame/time conversions and total frame count', () => {
    expect(frameToTime(90, 60)).toBe(1.5);
    expect(timeToFrame(1.5, 60)).toBe(90);
    expect(totalFrames(video)).toBe(120);
  });

  test('at() reads markers and throws clearly for missing ones', () => {
    expect(at(video, 'cue')).toBe(1.5);
    expect(() => at(video, 'nope')).toThrow('"nope"');
  });
});

describe('theme and text', () => {
  test('createTheme merges top-level and nested font sizes without mutating default', () => {
    const theme = createTheme({ accent: '#ff0000', fontSize: { title: 100 } });
    expect(theme.accent).toBe('#ff0000');
    expect(theme.fontSize.title).toBe(100);
    expect(theme.fontSize.body).toBe(defaultTheme.fontSize.body);
    expect(defaultTheme.accent).not.toBe('#ff0000');
  });

  test('fontString and wrapText respect newlines and width', () => {
    expect(fontString({ fontWeight: 700, fontSize: 32, fontFamily: 'Inter' })).toBe(
      '700 32px Inter',
    );
    const { ctx } = createMockCtx();
    // mock measureText returns 10px per character, so maxWidth 50 fits 5 chars.
    expect(wrapText(ctx, 'hello world\nsecond line', 50)).toEqual([
      'hello',
      'world',
      'second',
      'line',
    ]);
  });
});

describe('shape paths', () => {
  test('roundedRectPath clamps radius and closes the path', () => {
    const { ctx, calls } = createMockCtx();
    roundedRectPath(ctx, { x: 10, y: 20, width: 100, height: 40 }, 999);
    expect(calls[0]?.name).toBe('beginPath');
    expect(calls.at(-1)?.name).toBe('closePath');
    expect(calls[1]?.args).toEqual([30, 20]); // radius clamped to height/2 = 20
  });

  test('tracePolyline and tracePolygon emit moveTo/lineTo/closePath', () => {
    const { ctx, calls } = createMockCtx();
    tracePolyline(ctx, [
      [0, 0],
      [1, 2],
      [3, 4],
    ]);
    expect(calls.map((c) => c.name)).toEqual(['beginPath', 'moveTo', 'lineTo', 'lineTo']);
    expect(calls[1]?.args).toEqual([0, 0]);
    expect(calls[3]?.args).toEqual([3, 4]);

    const poly = createMockCtx();
    tracePolygon(poly.ctx, [
      [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
    ]);
    expect(poly.calls.map((c) => c.name)).toEqual([
      'beginPath',
      'moveTo',
      'lineTo',
      'lineTo',
      'closePath',
    ]);
  });
});

describe('drawArrow', () => {
  test('strokes shaft and fills triangular head', () => {
    const { ctx, calls } = createMockCtx();
    drawArrow(ctx, [0, 0], [100, 0], { style: { stroke: '#fff' }, headSize: 10 });
    expect(calls.filter((c) => c.name === 'stroke').length).toBe(1);
    expect(calls.filter((c) => c.name === 'fill').length).toBe(1);
  });
});
