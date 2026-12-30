import { describe, expect, test } from 'bun:test';

import { drawPlaceLabel, Frame, lightPrintTheme } from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

function makeFrame(zoom = 480) {
  const { ctx, calls, writes } = createMockCtx();
  Object.defineProperty(ctx, 'letterSpacing', { value: '0px', writable: true });
  const frame = new Frame(ctx, {
    width: 1000,
    height: 800,
    time: 0,
    theme: lightPrintTheme,
    camera: { x: 0, y: 0, zoom, rotation: 0 },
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

describe('placeLabel zoom scaling', () => {
  test('scales text and plate with the camera zoom while offsets stay screen pixels', () => {
    const near = makeFrame(4000);
    near.frame.placeLabel(
      [500, 400],
      { primary: 'Seoul', secondary: '서울' },
      { offset: [0, -100] },
    );
    const far = makeFrame(64);
    far.frame.placeLabel(
      [500, 400],
      { primary: 'Seoul', secondary: '서울' },
      { offset: [0, -100] },
    );
    const nearPlate = near.calls.find((call) => call.name === 'fillRect')!.args;
    const farPlate = far.calls.find((call) => call.name === 'fillRect')!.args;
    expect((nearPlate[3] as number) / (farPlate[3] as number)).toBeGreaterThan(1.4);
    expect(near.frame.mapScale).toBeGreaterThan(far.frame.mapScale);
    expect((nearPlate[1] as number) + (nearPlate[3] as number) / 2).toBeCloseTo(300, 5);
    expect((farPlate[1] as number) + (farPlate[3] as number) / 2).toBeCloseTo(300, 5);
  });
});

describe('placeLabel single-line layout', () => {
  test('draws one centered primary line with no gap when secondary is absent', () => {
    const { frame, calls } = makeFrame();
    frame.placeLabel([500, 400], { primary: 'Seoul' }, { offset: [0, 0] });
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills.map((call) => call.args[0])).toEqual(['Seoul']);
    expect(fills[0]!.args.slice(1)).toEqual([500, 400]);
    const plate = calls.find((call) => call.name === 'fillRect')!;
    expect(plate.args.slice(2, 4)).toEqual([50 + 26 * 2, 40 + 16 * 2]);
  });

  test('treats an empty secondary string as single-line', () => {
    const { frame, calls } = makeFrame();
    frame.placeLabel([500, 400], { primary: 'Seoul', secondary: '' }, { offset: [0, 0] });
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills.map((call) => call.args[0])).toEqual(['Seoul']);
    const plate = calls.find((call) => call.name === 'fillRect')!;
    expect(plate.args.slice(2, 4)).toEqual([50 + 26 * 2, 40 + 16 * 2]);
  });
});

describe('placeLabel auto placement', () => {
  test('places the plate above the anchor with the default 12px gap', () => {
    const { frame, calls } = makeFrame();
    frame.placeLabel([500, 400], { primary: 'Seoul' });
    const plate = calls.find((call) => call.name === 'fillRect')!;
    const [, y, , height] = plate.args as number[];
    expect((y as number) + (height as number)).toBeCloseTo(400 - 12, 5);
    expect(y as number).toBeCloseTo(400 - 12 - 72, 5);
  });

  test('supports a custom offsetGap', () => {
    const { frame, calls } = makeFrame();
    frame.placeLabel([500, 400], { primary: 'Seoul' }, { offsetGap: 24 });
    const plate = calls.find((call) => call.name === 'fillRect')!;
    const [, y, , height] = plate.args as number[];
    expect((y as number) + (height as number)).toBeCloseTo(400 - 24, 5);
  });
});

describe('placeLabel offset spaces and string labels', () => {
  test('offsetSpace map multiplies the offset by the map scale', () => {
    const near = makeFrame(4000);
    near.frame.placeLabel(
      [500, 400],
      { primary: 'Seoul', secondary: '서울' },
      { offset: [0, -100], offsetSpace: 'map' },
    );
    const far = makeFrame(64);
    far.frame.placeLabel(
      [500, 400],
      { primary: 'Seoul', secondary: '서울' },
      { offset: [0, -100], offsetSpace: 'map' },
    );
    const nearPlate = near.calls.find((call) => call.name === 'fillRect')!.args;
    const farPlate = far.calls.find((call) => call.name === 'fillRect')!.args;
    expect((nearPlate[1] as number) + (nearPlate[3] as number) / 2).toBeCloseTo(400 - 110, 5);
    expect((farPlate[1] as number) + (farPlate[3] as number) / 2).toBeCloseTo(400 - 62, 5);
  });

  test('drawPlaceLabel accepts a string as a single-line plate', () => {
    const { frame, calls } = makeFrame();
    drawPlaceLabel(frame, [500, 400], 'City Hall', { offset: [0, 0] });
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills.map((call) => call.args[0])).toEqual(['City Hall']);
    expect(fills[0]!.args.slice(1)).toEqual([500, 400]);
    const plate = calls.find((call) => call.name === 'fillRect')!;
    expect(plate.args.slice(2, 4)).toEqual(['City Hall'.length * 10 + 26 * 2, 40 + 16 * 2]);
  });
});
