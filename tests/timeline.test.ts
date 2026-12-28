import { describe, expect, test } from 'bun:test';

import { at, Frame, timeline, video } from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

describe('timeline()', () => {
  test('resolves absolute declarations into a plain marker record in declaration order', () => {
    const cues = timeline({ intro: 0, trainApproach: 0.15, outro: 10.2 });
    expect(cues).toEqual({ intro: 0, trainApproach: 0.15, outro: 10.2 });
    expect(Object.keys(cues)).toEqual(['intro', 'trainApproach', 'outro']);
    expect(cues.trainApproach).toBe(0.15);
  });

  test('resolves relative offsets, chains, and negative offsets', () => {
    const cues = timeline({
      start: 1,
      approach: ['start', 2.5],
      arrive: ['approach', 3],
      back: ['arrive', -0.5],
    });
    expect(cues).toEqual({ start: 1, approach: 3.5, arrive: 6.5, back: 6 });
  });

  test('throws on undefined references, cycles, and non-finite times', () => {
    expect(() => timeline({ a: ['missing', 1] })).toThrow('"missing" is not defined');
    expect(() => timeline({ a: ['b', 1], b: ['a', 1] })).toThrow('circular');
    expect(() => timeline({ a: Number.NaN })).toThrow('finite');
    expect(() => timeline({ start: 0, a: ['start', Number.POSITIVE_INFINITY] })).toThrow('finite');
  });

  test('feeds Frame timing helpers and video.at() by marker name', () => {
    const cues = timeline({ go: 1, arrive: ['go', 2] });
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 2, markers: cues });
    expect(frame.at('arrive')).toBe(3);
    expect(frame.tween('go', 2)).toBeCloseTo(0.5);
    const spec = video({ duration: 5, markers: cues, render: () => {} });
    expect(at(spec, 'arrive')).toBe(3);
  });
});

test('missing marker errors list the available marker names', () => {
  const cues = timeline({ go: 1, arrive: 3 });
  const { ctx } = createMockCtx();
  const frame = new Frame(ctx, { width: 100, height: 100, time: 2, markers: cues });
  expect(() => frame.at('arive')).toThrow('(available: go, arrive)');
  const spec = video({ duration: 5, name: 'demo', markers: cues, render: () => {} });
  expect(() => at(spec, 'arive')).toThrow('Timeline marker "arive" is not defined in demo');
});
