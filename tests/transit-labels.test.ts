import { describe, expect, test } from 'bun:test';

import {
  type ArrivalOptions,
  cameraForBounds,
  drawArrival,
  drawStation,
  Frame,
  lightPrintPalette,
  type LonLat,
  printStationStyle,
  transitLine,
  type Vec2,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const stationAt: LonLat = [127.1, 37.67];
const camera = cameraForBounds(
  { west: 127.09, south: 37.665, east: 127.11, north: 37.675 },
  viewport,
  0,
);
const route: LonLat[] = [
  [127.09, 37.67],
  [127.11, 37.67],
];
const arrivalRoute: LonLat[] = [
  [127.09, 37.67],
  [127.1, 37.67],
];

interface Call {
  name: string;
  args: unknown[];
}

function makeFrame(time = 0): {
  frame: Frame;
  calls: Call[];
  writes: { name: string; value: unknown }[];
} {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { ...viewport, time, camera }),
    calls,
    writes,
  };
}

function fillTexts(calls: Call[]): string[] {
  return calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
}

function joinedText(calls: Call[]): string {
  return fillTexts(calls).join('');
}

function textPosition(calls: Call[], text: string): Vec2 | undefined {
  const call = calls.find((c) => c.name === 'fillText' && c.args[0] === text);
  return call ? [call.args[1] as number, call.args[2] as number] : undefined;
}

describe('drawStation string labels', () => {
  test('draws string labels as stroked text with scaled offsets', () => {
    const { frame, calls } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    drawStation(frame, { location: stationAt, label: 'Byeollae', labelOffset: [12, -30] });
    const position = textPosition(calls, 'Byeollae');
    expect(position).toBeDefined();
    expect(position![0]).toBeCloseTo(at[0] + 12 * scale, 3);
    expect(position![1]).toBeCloseTo(at[1] - 30 * scale, 3);
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(1);
  });
});

describe('drawStation PlaceLabel plates', () => {
  test('draws PlaceLabel plates with primary/secondary text and plate options', () => {
    const { frame, calls, writes } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    drawStation(frame, {
      location: stationAt,
      label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
      labelOptions: { paddingX: 10, plate: { tint: '#fff8e0' } },
    });
    expect(joinedText(calls)).toContain('별내별가람');
    expect(joinedText(calls)).toContain('Byeollae Byeolgaram');
    const position = textPosition(calls, '별내별가람')!;
    expect(position[0]).toBeCloseTo(at[0], 3);
    expect(position[1]).toBeCloseTo(at[1] - (120 + 14) * scale, 2);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#fff8e0' });
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(0);
  });

  test('applies labelOffset to PlaceLabel plates', () => {
    const { frame, calls } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    drawStation(frame, {
      location: stationAt,
      label: { primary: 'Alpha', secondary: 'Alpha Station' },
      labelOffset: [40, 150],
    });
    const position = textPosition(calls, 'Alpha')!;
    expect(position[0]).toBeCloseTo(at[0] + 40 * scale, 3);
    expect(position[1]).toBeCloseTo(at[1] + (150 - 14) * scale, 3);
  });
});

describe('transitLine PlaceLabel stations', () => {
  test('accepts a PlaceLabel on a station label and draws the plate', () => {
    const { frame, calls, writes } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    transitLine({
      points: route,
      color: '#dc241f',
      stations: [
        {
          at: stationAt,
          label: { primary: '시청', secondary: 'City Hall' },
          code: 'NS25',
        },
      ],
    })(frame);
    const texts = joinedText(calls);
    expect(texts).toContain('시청');
    expect(texts).toContain('City Hall');
    expect(texts).toContain('NS25');
    const position = textPosition(calls, '시청')!;
    expect(position[0]).toBeCloseTo(at[0], 3);
    expect(position[1]).toBeCloseTo(at[1] + (110 - 14) * scale, 3);
    expect(writes).toContainEqual({ name: 'fillStyle', value: printStationStyle.fill });
  });

  test('accepts a PlaceLabel as station name', () => {
    const { frame, calls } = makeFrame();
    transitLine({
      points: route,
      stations: [
        { at: stationAt, name: { primary: '불암산', secondary: 'Buramsan' }, code: '409' },
      ],
    })(frame);
    const texts = joinedText(calls);
    expect(texts).toContain('불암산');
    expect(texts).toContain('Buramsan');
  });
});

describe('transitLine single labels', () => {
  test('prefers label over name without drawing duplicate labels', () => {
    const { frame, calls } = makeFrame();
    transitLine({
      points: route,
      stations: [{ at: stationAt, name: 'Old Name', label: 'City Hall', code: 'NS25' }],
    })(frame);
    const texts = fillTexts(calls);
    expect(texts).toContain('City Hall');
    expect(texts).not.toContain('Old Name');
    expect(texts.filter((text) => text === 'City Hall')).toHaveLength(1);
  });

  test('prefers a PlaceLabel over a string name', () => {
    const { frame, calls } = makeFrame();
    transitLine({
      points: route,
      stations: [
        {
          at: stationAt,
          name: 'Fallback Name',
          label: { primary: '시청', secondary: 'City Hall' },
        },
      ],
    })(frame);
    const texts = joinedText(calls);
    expect(texts).toContain('시청');
    expect(texts).toContain('City Hall');
    expect(texts).not.toContain('Fallback Name');
  });
});

describe('transitLine plate label options', () => {
  test('merges line, station style, and station labelOptions for plates', () => {
    const { frame, writes } = makeFrame();
    transitLine({
      points: route,
      labelOptions: { plate: { tint: '#111111' } },
      stations: [
        {
          at: stationAt,
          label: { primary: 'Alpha', secondary: 'Alpha Station' },
          labelOptions: { plate: { tint: '#222222' } },
        },
      ],
    })(frame);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#222222' });
  });
});

describe('transitLine default station style', () => {
  test('defaults to the compact print station style with a print code pill', () => {
    const { frame, writes } = makeFrame();
    const scale = frame.mapScale;
    transitLine({
      points: route,
      color: '#dc241f',
      stations: [{ at: stationAt, name: 'City Hall', code: 'NS25' }],
    })(frame);
    expect(writes).toContainEqual({ name: 'fillStyle', value: printStationStyle.fill });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#dc241f' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 3.5 * scale });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: lightPrintPalette.border });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 1.5 * scale });
    expect(writes).toContainEqual({ name: 'fillStyle', value: lightPrintPalette.ink });
  });
});

describe('transitLine badge overrides', () => {
  test('stationStyle and per-station style override badge size, color, and code pill', () => {
    const { frame, calls, writes } = makeFrame();
    const scale = frame.mapScale;
    transitLine({
      points: route,
      color: '#dc241f',
      stationStyle: {
        radius: 14,
        ringWidth: 4,
        codeStyle: { color: '#aa0000' },
      },
      stations: [
        {
          at: stationAt,
          name: 'City Hall',
          code: 'NS25',
          style: { color: '#007a3d' },
        },
      ],
    })(frame);
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#007a3d' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 4 * scale });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ffffff' });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: lightPrintPalette.border });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#aa0000' });
    expect(calls.some((call) => call.name === 'arc' && call.args[2] === 14 * scale)).toBe(true);
  });
});

describe('transitLine label offsets', () => {
  test('respects line and per-station label offsets', () => {
    const { frame, calls } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    transitLine({
      points: route,
      stationStyle: { labelOffset: [20, 60] },
      stations: [
        { at: stationAt, name: 'Line Offset' },
        { at: stationAt, name: 'Station Offset', labelOffset: [-30, 90] },
      ],
    })(frame);
    const linePosition = textPosition(calls, 'Line Offset')!;
    const stationPosition = textPosition(calls, 'Station Offset')!;
    expect(linePosition[0]).toBeCloseTo(at[0] + 20 * scale, 3);
    expect(linePosition[1]).toBeCloseTo(at[1] + 60 * scale, 3);
    expect(stationPosition[0]).toBeCloseTo(at[0] - 30 * scale, 3);
    expect(stationPosition[1]).toBeCloseTo(at[1] + 90 * scale, 3);
  });
});

describe('drawArrival station labels', () => {
  test('accepts a PlaceLabel label', () => {
    const { frame, calls } = makeFrame(4);
    const options: ArrivalOptions = {
      points: arrivalRoute,
      start: 0,
      duration: 4,
      label: { primary: 'Maxwell', secondary: 'Maxwell MRT · TE18' },
    };
    drawArrival(frame, options);
    const texts = joinedText(calls);
    expect(texts).toContain('Maxwell');
    expect(texts).toContain('Maxwell MRT · TE18');
  });
});
