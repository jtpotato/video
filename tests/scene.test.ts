import { describe, expect, test } from 'bun:test';

import { Frame, linear, reveal, revealAlpha, scene, sequence } from '@video/renderer';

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

  test('frame.at() looks up markers and throws when absent', () => {
    const frame = makeFrame(0, { cue: 4.2 });
    expect(frame.at('cue')).toBe(4.2);
    expect(() => frame.at('nope')).toThrow('not defined');
  });
});
