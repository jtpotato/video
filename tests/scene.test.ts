import { describe, expect, test } from 'bun:test';

import {
  type Draw,
  Frame,
  linear,
  reveal,
  revealAlpha,
  scene,
  type SceneLayer,
  sceneTimeRefs,
  type SceneTreeEntry,
  sequence,
  SEQUENCE_LAYERS,
  type SequencedDraw,
  validateSceneTimes,
  walkLayers,
  walkSceneTree,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

function makeFrame(time: number, markers: Record<string, number> = {}): Frame {
  const { ctx } = createMockCtx();
  return new Frame(ctx, { width: 100, height: 100, time, markers });
}

describe('scene windows', () => {
  test('revealAlpha resolves numeric and marker times', () => {
    const frame = makeFrame(2.5, { start: 2, end: 5 });
    expect(
      revealAlpha(frame, { in: 'start', fadeIn: 1, out: 'end', fadeOut: 1, ease: linear }),
    ).toBeCloseTo(0.5);
    expect(revealAlpha(frame, { in: 0, fadeIn: 1 })).toBe(1);
    expect(() => revealAlpha(frame, { in: 'missing' })).toThrow('missing');
  });

  test('reveal skips draw calls when invisible', () => {
    let draws = 0;
    reveal(makeFrame(0), { in: 2, fadeIn: 1 }, () => draws++);
    expect(draws).toBe(0);
    reveal(makeFrame(2.5), { in: 2, fadeIn: 1 }, () => draws++);
    expect(draws).toBe(1);
  });

  test('sequence composes nested layers in draw order and skips inactive scenes', () => {
    const order: string[] = [];
    const draw = sequence(
      () => order.push('base'),
      [scene({ in: 0, fadeIn: 0, out: 2, fadeOut: 0 }, () => order.push('first'))],
      scene({ in: 'second', fadeIn: 0 }, () => order.push('second')),
    );

    draw(makeFrame(1, { second: 3 }));
    expect(order).toEqual(['base', 'first']);

    order.length = 0;
    draw(makeFrame(4, { second: 3 }));
    expect(order).toEqual(['base', 'second']);
  });

  test('revealAlpha resolves relative in/out refs', () => {
    const frame = makeFrame(2, { start: 1 });
    expect(revealAlpha(frame, { in: ['start', 0.5], fadeIn: 1, ease: linear })).toBeCloseTo(0.5);
  });
});

describe('frame.at time refs', () => {
  test('resolves seconds, marker names, and relative refs, and throws when absent', () => {
    const frame = makeFrame(0, { cue: 4.2 });
    expect(frame.at(1.5)).toBe(1.5);
    expect(frame.at('cue')).toBe(4.2);
    expect(frame.at(['cue', -0.7])).toBeCloseTo(3.5);
    expect(() => frame.at('nope')).toThrow('not defined');
    const { ctx } = createMockCtx();
    expect(frame.child(ctx).at(['cue', 0.5])).toBeCloseTo(4.7);
    expect(makeFrame(4.5, { cue: 4.2 }).tween(['cue', -0.2], 1, linear)).toBeCloseTo(0.5);
  });
});

describe('scene tree walking', () => {
  test('walkSceneTree visits nested arrays, scenes, windows, and sequences with paths', () => {
    const base: Draw = () => {};
    const drawA: Draw = () => {};
    const drawB: Draw = () => {};
    const drawSeq: Draw = () => {};
    const drawC: Draw = () => {};
    const sceneA = scene({ name: 'a', in: 'start', out: ['end', -0.5] }, drawA);
    const sceneB = scene({ name: 'b', in: 2, out: 4 }, drawB);
    const seq = sequence(drawSeq, scene({ name: 'c', in: 1 }, drawC));
    const layer: SceneLayer = [base, [sceneA, sceneB], seq];
    const entries: SceneTreeEntry[] = [];
    walkSceneTree(layer, (entry) => entries.push(entry));
    expect(entries.map((entry) => [entry.scene?.name, entry.path])).toEqual([
      [undefined, [0]],
      ['a', [1, 0]],
      ['b', [1, 1]],
      [undefined, [2, 0]],
      ['c', [2, 1]],
    ]);
    expect(entries[0]!.scene).toBeUndefined();
    expect(entries[1]!.scene).toBe(sceneA);
    expect(entries.map((entry) => entry.draw)).toEqual([base, drawA, drawB, drawSeq, drawC]);
    const visited: Draw[] = [];
    walkLayers(layer, (draw) => visited.push(draw));
    expect(visited).toEqual([base, drawA, drawB, drawSeq, drawC]);
  });

  test('nested arrays of windows with relative time refs are not misread as windows', () => {
    const order: string[] = [];
    const nested: SceneLayer = [
      [scene({ in: ['start', 0.5], out: 10, fadeIn: 0, fadeOut: 0 }, () => order.push('first'))],
      [[['end', -0.5], 10, () => order.push('second'), [0, 0]]],
    ];
    const draw = sequence(nested);
    draw(makeFrame(5, { start: 1, end: 5.5 }));
    expect(order).toEqual(['first', 'second']);
  });
});

describe('scene tree time refs', () => {
  test('sceneTimeRefs collects non-numeric refs in draw order and validateSceneTimes resolves them', () => {
    const sceneA = scene({ name: 'a', in: 'start', out: ['end', -0.5] }, () => {});
    const layer: SceneLayer = [
      () => {},
      [sceneA, scene(2, 4, () => {})],
      sequence(scene({ name: 'c', in: ['start', 1] }, () => {})),
    ];
    const refs = sceneTimeRefs(layer);
    expect(refs.map((ref) => [ref.scene?.name, ref.field, ref.ref, ref.path])).toEqual([
      ['a', 'in', 'start', [1, 0]],
      ['a', 'out', ['end', -0.5], [1, 0]],
      ['c', 'in', ['start', 1], [2, 0]],
    ]);
    expect(() => validateSceneTimes(layer, { start: 1, end: 6 })).not.toThrow();
    expect(() => validateSceneTimes(layer, { start: 1 }, 'demo')).toThrow(
      'Timeline marker "end" is not defined in demo (available: start)',
    );
  });
});

describe('scene sequence tagging', () => {
  test('sequence flattens nested sequences and exposes layers non-enumerably', () => {
    const base: Draw = () => {};
    const a = scene({ in: 0 }, () => {});
    const inner = sequence(a, base);
    const outer = sequence(inner, [() => {}], [[['start', 0], () => {}]]);
    const tagged = (outer as SequencedDraw)[SEQUENCE_LAYERS];
    expect(tagged).toHaveLength(4);
    expect(tagged?.[0]).toBe(a);
    expect(tagged?.[1]).toBe(base);
    expect(Object.getOwnPropertyDescriptor(outer, SEQUENCE_LAYERS)?.enumerable).toBe(false);
    const innerTagged = (inner as SequencedDraw)[SEQUENCE_LAYERS];
    expect(innerTagged).toHaveLength(2);
  });

  test('scene() accepts relative time tuples and revealAlpha resolves them', () => {
    const draw: Draw = () => {};
    const fromTuple = scene(['start', 0.5], ['end', -0.5], draw);
    expect(fromTuple.in).toEqual(['start', 0.5]);
    expect(fromTuple.out).toEqual(['end', -0.5]);
    expect(fromTuple.draw).toBe(draw);
    const fromOptions = scene({ in: ['start', 0.5], out: ['end', 0] }, draw);
    expect(fromOptions.in).toEqual(['start', 0.5]);
    const frame = makeFrame(2, { start: 1, end: 5 });
    expect(
      revealAlpha(frame, { in: ['start', 0.5], fadeIn: 1, out: 'end', fadeOut: 1, ease: linear }),
    ).toBeCloseTo(0.5);
  });
});
