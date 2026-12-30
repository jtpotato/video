import { describe, expect, test } from 'bun:test';

import {
  at,
  Frame,
  isTimeline,
  LAYER_TIMING,
  markerEntries,
  mergeMarkers,
  resolveDuration,
  resolveMarkerTime,
  type TimedLayer,
  timeline,
  video,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

describe('timeline()', () => {
  test('resolves absolute declarations into a plain marker record in declaration order', () => {
    const cues = timeline({ intro: 0, trainApproach: 0.15, outro: 10.2 });
    expect(cues).toEqual({ intro: 0, trainApproach: 0.15, outro: 10.2 } as unknown as typeof cues);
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
    expect(cues).toEqual({
      start: 1,
      approach: 3.5,
      arrive: 6.5,
      back: 6,
    } as unknown as typeof cues);
  });

  test('throws on undefined references, cycles, and non-finite times', () => {
    // @ts-expect-error relative ref must name a sibling key
    expect(() => timeline({ a: ['missing', 1] })).toThrow('"missing" is not defined');
    expect(() => timeline({ a: ['b', 1], b: ['a', 1] })).toThrow('circular');
    expect(() => timeline({ a: Number.NaN })).toThrow('finite');
    expect(() => timeline({ start: 0, a: ['start', Number.POSITIVE_INFINITY] })).toThrow('finite');
  });
});

describe('timeline() helpers', () => {
  test('exposes non-enumerable last and end(tail) helpers', () => {
    const cues = timeline({ start: 1, arrive: ['start', 2.5] });
    expect(cues.last).toBe(3.5);
    expect(cues.end()).toBe(3.5);
    expect(cues.end(1.4)).toBeCloseTo(4.9);
    expect(Object.keys(cues)).toEqual(['start', 'arrive']);
    expect({ ...cues } as unknown as Record<string, number>).toEqual({ start: 1, arrive: 3.5 });
    expect(Object.getOwnPropertyDescriptor(cues, 'last')?.enumerable).toBe(false);
    expect(Object.getOwnPropertyDescriptor(cues, 'end')?.enumerable).toBe(false);
    expect(() => cues.end(Number.NaN)).toThrow('finite');
    expect(() => cues.end(Number.POSITIVE_INFINITY)).toThrow('finite');
  });

  test('handles an empty timeline and all-negative declarations', () => {
    const empty = timeline({});
    expect(empty.last).toBe(0);
    expect(empty.end()).toBe(0);
    expect(empty.end(1)).toBe(1);
    expect(Object.keys(empty)).toEqual([]);

    const negative = timeline({ a: -2, b: -1 });
    expect(negative.last).toBe(-1);
    expect(negative.end(3)).toBe(2);
  });

  test('rejects reserved marker names end and last', () => {
    expect(() => timeline({ end: 1 })).toThrow(
      'Timeline marker name "end" is reserved by timeline()',
    );
    expect(() => timeline({ last: 1 })).toThrow(
      'Timeline marker name "last" is reserved by timeline()',
    );
  });
});

describe('timeline() integration and types', () => {
  test('feeds Frame timing helpers and video.at() by marker name', () => {
    const cues = timeline({ go: 1, arrive: ['go', 2] });
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 2, markers: cues });
    expect(frame.at('arrive')).toBe(3);
    expect(frame.tween('go', 2)).toBeCloseTo(0.5);
    const spec = video({ duration: 5, markers: cues, render: () => {} });
    expect(at(spec, 'arrive')).toBe(3);
  });

  test('rejects typos, unknown siblings, and direct self-references at the type level', () => {
    const cues = timeline({ trainApproach: 0.15, trainArrives: ['trainApproach', 6.4] });
    const arrives: number = cues.trainArrives;
    expect(arrives).toBeCloseTo(6.55);
    expect(cues.end(1.4)).toBeCloseTo(7.95);
    expect(cues.last).toBeCloseTo(6.55);
    // @ts-expect-error typo is a compile error
    void cues.trainArives;
    function typeOnly(): void {
      // @ts-expect-error relative ref must name a sibling key
      timeline({ a: 1, b: ['typo', 2] });
      // @ts-expect-error direct self-reference is rejected by the type
      timeline({ a: 1, b: ['b', 2] });
    }
    void typeOnly;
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

describe('resolveMarkerTime()', () => {
  const cues = timeline({ start: 1, arrive: 3 });

  test('resolves seconds, marker names, and relative references', () => {
    expect(resolveMarkerTime(2.5)).toBe(2.5);
    expect(resolveMarkerTime('arrive', cues)).toBe(3);
    expect(resolveMarkerTime(['arrive', -0.5], cues)).toBe(2.5);
    expect(resolveMarkerTime('arrive', { arrive: 4 })).toBe(4);
  });

  test('validates finite numbers and relative offsets', () => {
    expect(() => resolveMarkerTime(Number.NaN)).toThrow(
      'Time reference must be a finite number of seconds',
    );
    expect(() => resolveMarkerTime(Number.POSITIVE_INFINITY, cues, 'demo')).toThrow(
      'Time reference must be a finite number of seconds in demo',
    );
    expect(() => resolveMarkerTime(['arrive', Number.NaN], cues)).toThrow('finite');
    expect(() => resolveMarkerTime(['arrive', Number.POSITIVE_INFINITY], cues)).toThrow('finite');
  });

  test('formats unknown marker errors with context and available names', () => {
    expect(() => resolveMarkerTime('missing', cues, 'demo')).toThrow(
      'Timeline marker "missing" is not defined in demo (available: start, arrive)',
    );
    expect(() => resolveMarkerTime('missing', cues)).toThrow(
      'Timeline marker "missing" is not defined (available: start, arrive)',
    );
    expect(() => resolveMarkerTime('missing')).toThrow('Timeline marker "missing" is not defined');
    expect(() => resolveMarkerTime('missing', {})).toThrow(
      'Timeline marker "missing" is not defined',
    );
    expect(() => resolveMarkerTime(['missing', 1], cues, 'demo')).toThrow(
      'Timeline marker "missing" is not defined in demo',
    );
  });

  test('does not resolve timeline helper names as markers', () => {
    expect(() => resolveMarkerTime('end', cues)).toThrow('Timeline marker "end" is not defined');
    expect(() => resolveMarkerTime('last', cues)).toThrow('Timeline marker "last" is not defined');
  });
});

describe('resolveDuration()', () => {
  const cues = timeline({ start: 1, arrive: 3 });

  test('resolves seconds and marker references', () => {
    expect(resolveDuration(4)).toBe(4);
    expect(resolveDuration('arrive', cues)).toBe(3);
    expect(resolveDuration(['arrive', 0.8], cues)).toBeCloseTo(3.8);
  });

  test('rejects non-positive or non-finite durations', () => {
    expect(() => resolveDuration(0)).toThrow(
      'video() duration must be a positive number of seconds, got 0',
    );
    expect(() => resolveDuration(-1)).toThrow(
      'video() duration must be a positive number of seconds, got -1',
    );
    expect(() => resolveDuration(Number.NaN)).toThrow(
      'video() duration must be a positive number of seconds, got NaN',
    );
    expect(() => resolveDuration('zero', { zero: 0 })).toThrow(
      'video() duration must be a positive number of seconds, got 0',
    );
    expect(() => resolveDuration('missing', cues, 'demo')).toThrow(
      'Timeline marker "missing" is not defined in demo (available: start, arrive)',
    );
  });
});

describe('marker helpers', () => {
  test('markerEntries returns numeric entries only and ignores timeline helpers', () => {
    const cues = timeline({ a: 1, b: 2 });
    expect(markerEntries(cues)).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
    expect(markerEntries({ a: 1, bad: 'x' as unknown as number })).toEqual([['a', 1]]);
    expect(markerEntries(undefined)).toEqual([]);
  });

  test('mergeMarkers copies entries with last source winning', () => {
    const cues = timeline({ a: 1, b: 2 });
    const merged = mergeMarkers(cues, undefined, { b: 5, c: 3 });
    expect(merged).toEqual({ a: 1, b: 5, c: 3 });
    expect(Object.getOwnPropertyDescriptor(merged, 'end')).toBeUndefined();
    expect(mergeMarkers()).toEqual({});
  });

  test('isTimeline detects callable end only', () => {
    const cues = timeline({ a: 1 });
    expect(isTimeline(cues)).toBe(true);
    expect(isTimeline({ a: 1 })).toBe(false);
    expect(isTimeline({ a: 1, end: 2 } as unknown as Record<string, number>)).toBe(false);
    expect(isTimeline(undefined)).toBe(false);
  });

  test('LAYER_TIMING metadata is typed and readable', () => {
    const layer: TimedLayer = {
      [LAYER_TIMING]: { name: 'journey', end: (markers) => resolveMarkerTime('end', markers) },
    };
    expect(layer[LAYER_TIMING]?.name).toBe('journey');
    expect(layer[LAYER_TIMING]?.end({ end: 3 })).toBe(3);
  });
});
