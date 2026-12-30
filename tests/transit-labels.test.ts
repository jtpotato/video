import { describe, expect, test } from 'bun:test';

import {
  type ArrivalOptions,
  type Camera,
  cameraForBounds,
  drawArrival,
  drawStation,
  Frame,
  LABEL_GAP,
  lightPrintPalette,
  type LonLat,
  printStationStyle,
  stationLabelAnchor,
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
const zoomedCamera: Camera = { x: 0, y: 0, zoom: 4000, rotation: 0 };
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

function makeFrame(
  time = 0,
  cam: Camera = camera,
): {
  frame: Frame;
  calls: Call[];
  writes: { name: string; value: unknown }[];
} {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { ...viewport, time, camera: cam }),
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

function plateRect(calls: Call[]): { x: number; y: number; width: number; height: number } {
  const call = calls.find((c) => c.name === 'fillRect')!;
  const [x, y, width, height] = call.args as number[];
  return { x: x!, y: y!, width: width!, height: height! };
}

describe('drawStation string labels', () => {
  test('draws string labels as stroked text with screen-pixel offsets', () => {
    const { frame, calls } = makeFrame();
    const at = frame.screen(stationAt);
    drawStation(frame, { location: stationAt, label: 'Byeollae', labelOffset: [12, -30] });
    const position = textPosition(calls, 'Byeollae');
    expect(position).toBeDefined();
    expect(position![0]).toBeCloseTo(at[0] + 12, 3);
    expect(position![1]).toBeCloseTo(at[1] - 30, 3);
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(1);
  });

  test('places string labels automatically above the badge with code-pill clearance', () => {
    const { frame, calls } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    drawStation(frame, { location: stationAt, label: 'Byeollae', code: '408' });
    const anchor = stationLabelAnchor(frame, at, { code: '408' });
    const position = textPosition(calls, 'Byeollae')!;
    expect(position[0]).toBeCloseTo(at[0], 3);
    expect(position[1]).toBeCloseTo(at[1] - anchor.top - LABEL_GAP - (26 * scale) / 2, 3);
  });
});

describe('drawStation string label options', () => {
  test('labelSpace map scales explicit offsets', () => {
    const { frame, calls } = makeFrame(0, zoomedCamera);
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    expect(scale).not.toBe(1);
    drawStation(frame, {
      location: stationAt,
      label: 'Byeollae',
      labelOffset: [12, -30],
      labelSpace: 'map',
    });
    const position = textPosition(calls, 'Byeollae')!;
    expect(position[0]).toBeCloseTo(at[0] + 12 * scale, 3);
    expect(position[1]).toBeCloseTo(at[1] - 30 * scale, 3);
  });

  test('drawStation draws no label when label is omitted', () => {
    const { frame, calls } = makeFrame();
    drawStation(frame, { location: stationAt, code: '408' });
    expect(fillTexts(calls)).toEqual(['408']);
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(0);
  });
});

describe('drawStation single-line plates', () => {
  test('draws a single-line plate above the badge when secondary is omitted', () => {
    const { frame, calls, writes } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    drawStation(frame, {
      location: stationAt,
      label: { primary: 'City Hall' },
      labelOptions: { paddingX: 10, plate: { tint: '#fff8e0' } },
    });
    const anchor = stationLabelAnchor(frame, at);
    const plate = plateRect(calls);
    expect(plate.height).toBeCloseTo((40 + 32) * scale, 3);
    expect(plate.width).toBeCloseTo('City Hall'.length * 10 + 20 * scale, 3);
    expect(plate.y + plate.height).toBeCloseTo(at[1] - anchor.top - LABEL_GAP, 3);
    const position = textPosition(calls, 'City Hall')!;
    expect(position[0]).toBeCloseTo(at[0], 3);
    expect(position[1]).toBeCloseTo(plate.y + plate.height / 2, 3);
    expect(calls.filter((call) => call.name === 'fillText')).toHaveLength(1);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#fff8e0' });
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(0);
  });
});

describe('drawStation two-line plates', () => {
  test('draws two-line PlaceLabel plates with primary/secondary text and plate options', () => {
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
    const anchor = stationLabelAnchor(frame, at);
    const plate = plateRect(calls);
    const secondaryWidth = 'Byeollae Byeolgaram'.length * (10 + 2.6 * scale);
    expect(plate.width).toBeCloseTo(secondaryWidth + 20 * scale, 3);
    expect(plate.y + plate.height).toBeCloseTo(at[1] - anchor.top - LABEL_GAP, 3);
    const position = textPosition(calls, '별내별가람')!;
    const centerY = plate.y + plate.height / 2;
    expect(position[0]).toBeCloseTo(at[0], 3);
    expect(position[1]).toBeCloseTo(centerY - (22 * scale + 6 * scale) / 2, 3);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#fff8e0' });
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(0);
  });
});

describe('drawStation plate offsets', () => {
  test('applies explicit screen-pixel labelOffset to PlaceLabel plates', () => {
    const { frame, calls } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    drawStation(frame, {
      location: stationAt,
      label: { primary: 'Alpha', secondary: 'Alpha Station' },
      labelOffset: [40, 150],
    });
    const position = textPosition(calls, 'Alpha')!;
    expect(position[0]).toBeCloseTo(at[0] + 40, 3);
    expect(position[1]).toBeCloseTo(at[1] + 150 - (22 * scale + 6 * scale) / 2, 3);
  });
});

describe('transitLine plate station labels', () => {
  test('draws a PlaceLabel station label as a plate above the badge and code pill', () => {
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
    const anchor = stationLabelAnchor(frame, at, {
      radius: printStationStyle.radius,
      code: 'NS25',
      codeStyle: printStationStyle.codeStyle,
    });
    const plate = plateRect(calls);
    expect(plate.y + plate.height).toBeCloseTo(at[1] - anchor.top - LABEL_GAP, 3);
    const position = textPosition(calls, '시청')!;
    const centerY = plate.y + plate.height / 2;
    expect(position[0]).toBeCloseTo(at[0], 3);
    expect(position[1]).toBeCloseTo(centerY - (22 * scale + 6 * scale) / 2, 3);
    expect(writes).toContainEqual({ name: 'fillStyle', value: printStationStyle.fill });
  });
});

describe('transitLine string station labels', () => {
  test('draws a string station label inline above the badge with code-pill clearance', () => {
    const { frame, calls } = makeFrame();
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    transitLine({
      points: route,
      color: '#dc241f',
      stations: [{ at: stationAt, label: 'City Hall', code: 'NS25' }],
    })(frame);
    const anchor = stationLabelAnchor(frame, at, {
      radius: printStationStyle.radius,
      code: 'NS25',
      codeStyle: printStationStyle.codeStyle,
    });
    const position = textPosition(calls, 'City Hall')!;
    expect(position[0]).toBeCloseTo(at[0], 3);
    expect(position[1]).toBeCloseTo(at[1] - anchor.top - LABEL_GAP - (26 * scale) / 2, 3);
    expect(
      calls.filter((call) => call.name === 'strokeText' && call.args[0] === 'City Hall'),
    ).toHaveLength(1);
  });
});

describe('transitLine single labels', () => {
  test('draws exactly one label from station.label and none when omitted', () => {
    const { frame, calls } = makeFrame();
    transitLine({
      points: route,
      stations: [
        { at: stationAt, label: 'City Hall', code: 'NS25' },
        { at: stationAt, code: 'NS26' },
      ],
    })(frame);
    const texts = fillTexts(calls);
    expect(texts.filter((text) => text === 'City Hall')).toHaveLength(1);
    expect(texts.filter((text) => text === 'NS25')).toHaveLength(1);
    expect(texts.filter((text) => text === 'NS26')).toHaveLength(1);
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(1);
  });
});

describe('transitLine plate label options', () => {
  test('merges line and station labelOptions for plates (station wins)', () => {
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
    expect(writes).not.toContainEqual({ name: 'fillStyle', value: '#111111' });
  });

  test('uses line labelOptions when the station omits them', () => {
    const { frame, writes } = makeFrame();
    transitLine({
      points: route,
      labelOptions: { plate: { tint: '#111111' } },
      stations: [{ at: stationAt, label: { primary: 'Alpha', secondary: 'Alpha Station' } }],
    })(frame);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#111111' });
  });
});

describe('transitLine default station style', () => {
  test('defaults to printStationStyle (radius 14, ring 4) with a print code pill and 0.95 alpha', () => {
    const { frame, calls, writes } = makeFrame();
    const scale = frame.mapScale;
    transitLine({
      points: route,
      color: '#dc241f',
      stations: [{ at: stationAt, label: 'City Hall', code: 'NS25' }],
    })(frame);
    expect(writes).toContainEqual({ name: 'fillStyle', value: printStationStyle.fill });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#dc241f' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 4 * scale });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: lightPrintPalette.border });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 1.5 * scale });
    expect(writes).toContainEqual({ name: 'fillStyle', value: lightPrintPalette.ink });
    expect(writes).toContainEqual({ name: 'globalAlpha', value: 0.95 });
    expect(calls.some((call) => call.name === 'arc' && call.args[2] === 14 * scale)).toBe(true);
  });
});

describe('transitLine station overrides', () => {
  test('station fields override line.stationStyle and printStationStyle, merging codeStyle', () => {
    const { frame, calls, writes } = makeFrame();
    const scale = frame.mapScale;
    transitLine({
      points: route,
      color: '#dc241f',
      stationStyle: {
        radius: 16,
        ringWidth: 5,
        color: '#007a3d',
        codeStyle: { color: '#aa0000' },
      },
      stations: [
        {
          at: stationAt,
          label: 'City Hall',
          code: 'NS25',
          radius: 18,
          color: '#ff0000',
          codeStyle: { fill: '#123456' },
        },
      ],
    })(frame);
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#ff0000' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 5 * scale });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ffffff' });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: lightPrintPalette.border });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#123456' });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#aa0000' });
    expect(calls.some((call) => call.name === 'arc' && call.args[2] === 18 * scale)).toBe(true);
  });
});

describe('transitLine stationStyle color', () => {
  test('line.stationStyle color wins over line.color when the station omits color', () => {
    const { frame, writes } = makeFrame();
    transitLine({
      points: route,
      color: '#dc241f',
      stationStyle: { color: '#007a3d' },
      stations: [{ at: stationAt, label: 'City Hall' }],
    })(frame);
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#007a3d' });
    expect(
      writes.filter((write) => write.name === 'strokeStyle' && write.value === '#dc241f'),
    ).toHaveLength(1);
  });
});

describe('transitLine label offsets', () => {
  test('applies line labelOffset screen pixels and station overrides; labelSpace map opts in', () => {
    const { frame, calls } = makeFrame(0, zoomedCamera);
    const at = frame.screen(stationAt);
    const scale = frame.mapScale;
    expect(scale).not.toBe(1);
    transitLine({
      points: route,
      labelOffset: [20, 60],
      stations: [
        { at: stationAt, label: 'Line Offset' },
        { at: stationAt, label: 'Station Offset', labelOffset: [-30, 90] },
      ],
    })(frame);
    const linePosition = textPosition(calls, 'Line Offset')!;
    const stationPosition = textPosition(calls, 'Station Offset')!;
    expect(linePosition[0]).toBeCloseTo(at[0] + 20, 3);
    expect(linePosition[1]).toBeCloseTo(at[1] + 60, 3);
    expect(stationPosition[0]).toBeCloseTo(at[0] - 30, 3);
    expect(stationPosition[1]).toBeCloseTo(at[1] + 90, 3);

    const map = makeFrame(0, zoomedCamera);
    transitLine({
      points: route,
      labelOffset: [20, 60],
      labelSpace: 'map',
      stations: [{ at: stationAt, label: 'Map Offset' }],
    })(map.frame);
    const mapPosition = textPosition(map.calls, 'Map Offset')!;
    expect(mapPosition[0]).toBeCloseTo(at[0] + 20 * scale, 3);
    expect(mapPosition[1]).toBeCloseTo(at[1] + 60 * scale, 3);
  });
});

describe('transitLine label styles', () => {
  test('merges line labelStyle under station labelStyle; default is 26px foreground with 6px outline', () => {
    const { frame, writes } = makeFrame();
    const scale = frame.mapScale;
    transitLine({
      points: route,
      labelStyle: { fontSize: 20, color: '#6f7680', strokeWidth: 4 },
      stations: [{ at: stationAt, label: 'Styled', labelStyle: { color: '#123456' } }],
    })(frame);
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#123456' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 4 * scale });
    expect(writes).toContainEqual({
      name: 'font',
      value: `500 ${20 * scale}px "Noto Sans", "Noto Sans KR", sans-serif`,
    });

    const plain = makeFrame();
    transitLine({ points: route, stations: [{ at: stationAt, label: 'Plain' }] })(plain.frame);
    expect(plain.writes).toContainEqual({ name: 'fillStyle', value: '#f4f7ff' });
    expect(plain.writes).toContainEqual({ name: 'lineWidth', value: 6 * scale });
    expect(plain.writes).toContainEqual({
      name: 'font',
      value: `500 ${26 * scale}px "Noto Sans", "Noto Sans KR", sans-serif`,
    });
  });
});

describe('transitLine station pulse', () => {
  function pulseRadii(pulse: number | false | undefined, time = 0.9): number[] {
    const { frame, calls } = makeFrame(time);
    transitLine({
      points: route,
      stations: [{ at: stationAt, pulse }],
    })(frame);
    return calls.filter((call) => call.name === 'arc').map((call) => call.args[2] as number);
  }

  test('treats pulse as a period in seconds via frame.pulse', () => {
    const scale = makeFrame().frame.mapScale;
    const radius = printStationStyle.radius! * scale;
    const radii = pulseRadii(1.8);
    expect(radii.some((value) => Math.abs(value - (radius + 0.5 * 54 * scale)) < 1e-6)).toBe(true);
  });

  test('disables pulse for false, 0, non-finite, negative, and undefined', () => {
    const scale = makeFrame().frame.mapScale;
    const radius = printStationStyle.radius! * scale;
    for (const off of [false, 0, Number.NaN, -1, undefined] as const) {
      const radii = pulseRadii(off);
      expect(radii).toHaveLength(2);
      expect(radii.some((value) => value > radius + 1)).toBe(false);
    }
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
