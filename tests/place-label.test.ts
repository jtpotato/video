import { describe, expect, test } from 'bun:test';

import { Frame, lightPrintTheme } from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

function makeFrame() {
  const { ctx, calls, writes } = createMockCtx();
  Object.defineProperty(ctx, 'letterSpacing', { value: '0px', writable: true });
  const frame = new Frame(ctx, {
    width: 1000,
    height: 800,
    time: 0,
    theme: lightPrintTheme,
  });
  return { frame, calls, writes };
}

describe('placeLabel plate', () => {
  test('draws a frosted plate with stacked primary and secondary lines', () => {
    const { frame, calls, writes } = makeFrame();
    frame.placeLabel(
      [500, 400],
      { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' },
      { offset: [0, -178] },
    );
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills.map((call) => call.args[0])).toEqual(['별내별가람', 'ByeollaeByeolgaram']);
    expect(fills[0]!.args.slice(1)).toEqual([500, 208]);
    expect(fills[1]!.args.slice(1)).toEqual([500, 245]);
    const plate = calls.find((call) => call.name === 'fillRect')!;
    expect(plate.args.slice(0, 4)).toEqual([500 - 116, 222 - 50, 232, 100]);
    expect(calls.some((call) => call.name === 'stroke')).toBe(true);
    expect(writes).toContainEqual({ name: 'shadowColor', value: 'rgba(28, 36, 48, 0.18)' });
    expect(writes).toContainEqual({ name: 'shadowBlur', value: 16 });
    expect(writes).toContainEqual({ name: 'shadowOffsetY', value: 5 });
  });
});

describe('placeLabel options', () => {
  test('applies alpha to the whole label and supports style overrides', () => {
    const { frame, calls, writes } = makeFrame();
    frame.placeLabel(
      [100, 200],
      { primary: 'Peak', secondary: '204 m' },
      {
        alpha: 0.5,
        offset: [10, -20],
        primaryStyle: { size: 30, color: '#ff0000' },
        secondaryStyle: { fontSize: 18, letterSpacing: 0 },
        paddingX: 10,
        paddingY: 6,
        gap: 4,
      },
    );
    expect(writes).toContainEqual({ name: 'globalAlpha', value: 0.5 });
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills[0]!.args.slice(1)).toEqual([110, 180 - (18 + 4) / 2]);
    expect(fills[1]!.args.slice(1)).toEqual([110, 180 + (30 + 4) / 2]);
    const plate = calls.find((call) => call.name === 'fillRect')!;
    expect(plate.args.slice(2, 4)).toEqual([50 + 20, 30 + 4 + 18 + 12]);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
  });
});
