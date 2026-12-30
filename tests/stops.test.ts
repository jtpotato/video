import { describe, expect, test } from 'bun:test';

import {
  arrivalLeg,
  busStopLabelAnchor,
  type Camera,
  drawJourney,
  drawLabel,
  drawStopLabel,
  drawStopSymbol,
  Frame,
  type JourneyStop,
  LABEL_GAP,
  type LabelOffsetSpace,
  type LabelSpace,
  linear,
  type LonLat,
  MOTION_EASE,
  printStationStyle,
  resolveStopSymbol,
  type StationLabel,
  stationLabelAnchor,
  stationStop,
  type StopDrawContext,
  type StopLabel,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1000, height: 800 };
const centeredCamera: Camera = { x: 2048, y: 2048, zoom: 480, rotation: 0 };
const zoomedCamera: Camera = { x: 2048, y: 2048, zoom: 4000, rotation: 0 };
const location: LonLat = [0, 0];

interface Call {
  name: string;
  args: unknown[];
}

function makeFrame(options: { time?: number; camera?: Camera; zoom?: number } = {}): {
  frame: Frame;
  calls: Call[];
  writes: { name: string; value: unknown }[];
} {
  const { ctx, calls, writes } = createMockCtx();
  const camera =
    options.camera ??
    (options.zoom === undefined ? centeredCamera : { ...centeredCamera, zoom: options.zoom });
  return {
    frame: new Frame(ctx, {
      width: viewport.width,
      height: viewport.height,
      time: options.time ?? 0,
      camera,
    }),
    calls,
    writes,
  };
}

function fillTexts(calls: Call[]): string[] {
  return calls.filter((call) => call.name === 'fillText').map((call) => String(call.args[0]));
}

function textPosition(calls: Call[], text: string): [number, number] | undefined {
  const call = calls.find((c) => c.name === 'fillText' && c.args[0] === text);
  return call ? [call.args[1] as number, call.args[2] as number] : undefined;
}

function globalAlphaWrites(writes: { name: string; value: unknown }[]): unknown[] {
  return writes.filter((write) => write.name === 'globalAlpha').map((write) => write.value);
}

describe('drawLabel string auto placement', () => {
  test('draws string labels inline above the anchor with LABEL_GAP clearance', () => {
    const { frame, calls } = makeFrame();
    drawLabel(frame, { at: [500, 400], top: 20 }, 'Hello', { scale: 1 });
    const fill = calls.find((call) => call.name === 'fillText' && call.args[0] === 'Hello')!;
    expect(fill.args[1]).toBe(500);
    expect(fill.args[2]).toBeCloseTo(400 - 20 - LABEL_GAP - 26 / 2, 6);
    const stroke = calls.find((call) => call.name === 'strokeText' && call.args[0] === 'Hello')!;
    expect(stroke.args.slice(1)).toEqual(fill.args.slice(1));
  });
});

describe('drawLabel string offsets', () => {
  test('explicit offsets are screen pixels by default and map-scaled with labelSpace', () => {
    const { frame, calls } = makeFrame();
    drawLabel(frame, { at: [500, 400], top: 20 }, 'Hello', {
      scale: 2,
      labelOffset: [10, 20],
    });
    const screen = calls.find((call) => call.name === 'fillText')!;
    expect(screen.args.slice(1)).toEqual([510, 420]);

    const map = makeFrame();
    drawLabel(map.frame, { at: [500, 400], top: 20 }, 'Hello', {
      scale: 2,
      labelOffset: [10, 20],
      labelSpace: 'map',
    });
    const mapped = map.calls.find((call) => call.name === 'fillText')!;
    expect(mapped.args.slice(1)).toEqual([520, 440]);
  });
});

describe('drawLabel string style scaling', () => {
  test('scales string text and outline with scale and applies labelStyle overrides', () => {
    const { frame, calls, writes } = makeFrame();
    drawLabel(frame, { at: [500, 400], top: 10 }, 'Hello', {
      scale: 2,
      labelStyle: { fontSize: 20, strokeWidth: 4, color: '#ff0000' },
    });
    expect(writes).toContainEqual({
      name: 'font',
      value: '500 40px "Noto Sans", "Noto Sans KR", sans-serif',
    });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 8 });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ff0000' });
    const fill = calls.find((call) => call.name === 'fillText')!;
    expect(fill.args[2]).toBeCloseTo(400 - 10 - LABEL_GAP - 20, 6);
  });
});

describe('drawLabel PlaceLabel placement', () => {
  test('places plates auto-above the anchor and supports explicit offsets', () => {
    const { frame, calls } = makeFrame();
    drawLabel(frame, { at: [500, 400], top: 20 }, { primary: 'Seoul' }, { scale: 1 });
    const plate = calls.find((call) => call.name === 'fillRect')!;
    const [, y, width, height] = plate.args as number[];
    expect((y as number) + (height as number)).toBeCloseTo(400 - 20 - LABEL_GAP, 6);
    expect(height as number).toBeCloseTo(72, 6);
    expect(width as number).toBeCloseTo(50 + 52, 6);
    const text = calls.find((call) => call.name === 'fillText')!;
    expect(text.args.slice(1)).toEqual([500, (y as number) + (height as number) / 2]);

    const explicit = makeFrame();
    drawLabel(
      explicit.frame,
      { at: [500, 400], top: 20 },
      { primary: 'Seoul' },
      { scale: 2, labelOffset: [10, 30] },
    );
    const explicitPlate = explicit.calls.find((call) => call.name === 'fillRect')!;
    const [, ey, , eh] = explicitPlate.args as number[];
    expect((ey as number) + (eh as number) / 2).toBeCloseTo(430, 6);
  });
});

describe('drawLabel visibility and alpha', () => {
  test('skips undefined labels and alpha <= 0, and wraps alpha once', () => {
    const empty = makeFrame();
    drawLabel(empty.frame, { at: [500, 400], top: 0 }, undefined);
    expect(empty.calls).toHaveLength(0);
    drawLabel(empty.frame, { at: [500, 400], top: 0 }, 'Hidden', { alpha: 0 });
    expect(empty.calls).toHaveLength(0);

    const faded = makeFrame();
    drawLabel(faded.frame, { at: [500, 400], top: 0 }, 'Shown', { alpha: 0.4 });
    expect(globalAlphaWrites(faded.writes)).toEqual([0.4]);
  });
});

describe('stationLabelAnchor', () => {
  test('clears badge radius and code pill height, scaled by camera', () => {
    const { frame } = makeFrame();
    expect(stationLabelAnchor(frame, [100, 200])).toEqual({ at: [100, 200], top: 13 });
    expect(stationLabelAnchor(frame, [100, 200], { radius: 14 })).toEqual({
      at: [100, 200],
      top: 14,
    });
    expect(stationLabelAnchor(frame, [100, 200], { radius: 14, code: 'NS25' }).top).toBeCloseTo(
      14 * 0.7 + 34,
      6,
    );
    expect(
      stationLabelAnchor(frame, [100, 200], {
        radius: 14,
        code: 'NS25',
        codeStyle: { fontSize: 10 },
      }).top,
    ).toBeCloseTo(14 * 0.7 + 17, 6);
    const zoomed = makeFrame({ camera: zoomedCamera });
    const scale = zoomed.frame.mapScale;
    expect(
      stationLabelAnchor(zoomed.frame, [100, 200], { radius: 14, code: 'NS25' }).top,
    ).toBeCloseTo(Math.max(14 * scale, 14 * scale * 0.7 + Math.round(20 * scale * 1.7)), 6);
  });
});

describe('busStopLabelAnchor', () => {
  test('clears the bus stop badge size', () => {
    expect(busStopLabelAnchor([100, 200])).toEqual({ at: [100, 200], top: 17 });
    expect(busStopLabelAnchor([100, 200], { size: 40 }, 2)).toEqual({
      at: [100, 200],
      top: 46,
    });
  });
});

describe('stationStop alpha and label hoisting', () => {
  test('moves alpha, label config, timing, and controls onto the stop', () => {
    const stop = stationStop({
      ...printStationStyle,
      alpha: 0.5,
      code: '408',
      label: { primary: '별내별가람', secondary: 'Byeollae Byeolgaram' },
      labelOffset: [0, -100],
      labelSpace: 'screen',
      labelStyle: { fontSize: 20 },
      labelOptions: { paddingX: 12 },
      labelReveal: -0.5,
      labelFade: 0.4,
      pulse: 2,
      showBeforeArrival: false,
    });
    expect(stop.alpha).toBe(0.5);
    expect(stop.station).toEqual({ ...printStationStyle, code: '408' });
    expect(stop.label).toEqual({ primary: '별내별가람', secondary: 'Byeollae Byeolgaram' });
    expect(stop.labelOffset).toEqual([0, -100]);
    expect(stop.labelSpace).toBe('screen');
    expect(stop.labelStyle).toEqual({ fontSize: 20 });
    expect(stop.labelOptions).toEqual({ paddingX: 12 });
    expect(stop.labelReveal).toBe(-0.5);
    expect(stop.labelFade).toBe(0.4);
    expect(stop.pulse).toBe(2);
    expect(stop.showBeforeArrival).toBe(false);
  });
});

describe('stationStop badge fields', () => {
  test('defaults the station badge to printStationStyle and keeps alpha and label off it', () => {
    const stop = stationStop({
      alpha: 0.5,
      label: 'Stop',
      labelOffset: [0, -10],
    });
    expect(stop.station).toEqual(printStationStyle);
    expect(stop.station).not.toHaveProperty('alpha');
    expect(stop.station).not.toHaveProperty('label');
    expect(stop.station).not.toHaveProperty('labelOffset');
  });

  test('overrides default badge fields and keeps code last', () => {
    const codeStyle = { ...printStationStyle.codeStyle, fontSize: 12 };
    const stop = stationStop({
      code: '408',
      color: '#009530',
      radius: 20,
      codeStyle,
    });
    expect(stop.station).toEqual({
      ...printStationStyle,
      color: '#009530',
      radius: 20,
      codeStyle,
      code: '408',
    });
  });
});

describe('stationStop undefined keys and symbol', () => {
  test('omits undefined keys, defaults the badge, and keeps an explicit symbol', () => {
    const stop = stationStop({ code: '408' });
    expect(stop).toEqual({ station: { ...printStationStyle, code: '408' } });
    expect(Object.keys(stop)).toEqual(['station']);
    expect(stationStop({ symbol: 'none' }).symbol).toBe('none');
  });
});

describe('resolveStopSymbol', () => {
  test('infers from fields in station > peak > bus order and prefers an explicit symbol', () => {
    expect(resolveStopSymbol({})).toBe('none');
    expect(resolveStopSymbol({ station: {} })).toBe('station');
    expect(resolveStopSymbol({ peak: {} })).toBe('peak');
    expect(resolveStopSymbol({ bus: {} })).toBe('bus');
    expect(resolveStopSymbol({ station: {}, peak: {}, bus: {} })).toBe('station');
    expect(resolveStopSymbol({ peak: {}, bus: {} })).toBe('peak');
    expect(resolveStopSymbol({ symbol: 'none', station: {} })).toBe('none');
    expect(resolveStopSymbol({ symbol: 'peak', station: {} })).toBe('peak');
  });

  test('a station field on a flight leg draws a station badge without an explicit symbol', () => {
    const { frame, calls } = makeFrame({ time: 4 });
    drawJourney(frame, {
      start: 0,
      legs: [
        {
          mode: 'flight',
          points: [
            [0, 0],
            [0.01, 0],
          ],
          duration: 2,
          ease: linear,
          stop: { station: { code: 'TPE' }, label: 'Taipei' },
        },
      ],
    });
    expect(fillTexts(calls)).toContain('TPE');
    expect(fillTexts(calls)).toContain('Taipei');
    expect(
      calls.some(
        (call) =>
          call.name === 'arc' && Math.abs((call.args[2] as number) - 13 * frame.mapScale) < 1e-6,
      ),
    ).toBe(true);
  });
});

describe('stop alpha application', () => {
  test('drawStopSymbol applies stop alpha once to the station badge', () => {
    const { frame, writes } = makeFrame();
    drawStopSymbol({
      frame,
      camera: frame.camera,
      location,
      stop: { station: {}, alpha: 0.5 },
      alpha: 1,
      arrived: true,
      labelAlpha: 1,
      role: 'origin',
    });
    expect(globalAlphaWrites(writes)).toEqual([0.5]);
  });

  test('station badge alpha multiplies with stop alpha once', () => {
    const { frame, writes } = makeFrame();
    drawStopSymbol({
      frame,
      camera: frame.camera,
      location,
      stop: { station: { alpha: 0.5 }, alpha: 0.5 },
      alpha: 1,
      arrived: true,
      labelAlpha: 1,
      role: 'origin',
    });
    expect(globalAlphaWrites(writes)).toEqual([0.25]);
  });
});

describe('stop alpha composition', () => {
  test('journey alpha multiplies with stop alpha for the symbol', () => {
    const { frame, writes } = makeFrame();
    drawStopSymbol({
      frame,
      camera: frame.camera,
      location,
      stop: { station: {}, alpha: 0.5 },
      alpha: 0.5,
      arrived: true,
      labelAlpha: 1,
      role: 'origin',
    });
    expect(globalAlphaWrites(writes)).toEqual([0.25]);
  });

  test('drawStopLabel multiplies journey, stop, symbol, and label alpha', () => {
    const { frame, calls, writes } = makeFrame();
    drawStopLabel(
      {
        frame,
        camera: frame.camera,
        location,
        stop: { symbol: 'none', label: 'Stop', alpha: 0.5 },
        alpha: 0.8,
        arrived: true,
        labelAlpha: 0.5,
        role: 'stop',
      },
      frame.screen(location),
    );
    expect(fillTexts(calls)).toContain('Stop');
    expect(globalAlphaWrites(writes)).toEqual([0.2]);
  });
});

describe('stop label clearance', () => {
  test('uses station code clearance and includes badge alpha', () => {
    const { frame, calls, writes } = makeFrame();
    const at = frame.screen(location);
    drawStopLabel(
      {
        frame,
        camera: frame.camera,
        location,
        stop: { station: { alpha: 0.5, code: '408' }, label: 'Station', alpha: 0.5 },
        alpha: 1,
        arrived: true,
        labelAlpha: 1,
        role: 'stop',
      },
      at,
    );
    const anchor = stationLabelAnchor(frame, at, { code: '408' });
    const position = textPosition(calls, 'Station')!;
    expect(position[0]).toBeCloseTo(at[0], 6);
    expect(position[1]).toBeCloseTo(at[1] - anchor.top - LABEL_GAP - 26 / 2, 6);
    expect(globalAlphaWrites(writes)).toEqual([0.25]);
  });
});

function arcCount(
  stop: JourneyStop,
  role: StopDrawContext['role'],
  arrived = true,
  time = 0,
): number {
  const { frame, calls } = makeFrame({ time });
  drawStopSymbol({
    frame,
    camera: frame.camera,
    location,
    stop,
    alpha: 1,
    arrived,
    labelAlpha: 1,
    role,
  });
  return calls.filter((call) => call.name === 'arc').length;
}

describe('JourneyStop pulse roles', () => {
  test('arrival station and bus stops pulse by default; origins and vias do not', () => {
    expect(arcCount({ station: {} }, 'stop')).toBe(3);
    expect(arcCount({ station: {} }, 'origin')).toBe(2);
    expect(arcCount({ station: {} }, 'via')).toBe(2);
    expect(arcCount({ bus: {} }, 'stop')).toBe(3);
    expect(arcCount({ bus: {} }, 'origin')).toBe(2);
    expect(arcCount({ peak: {} }, 'stop')).toBe(1);
    expect(arcCount({ symbol: 'none' }, 'stop')).toBe(0);
  });

  test('explicit pulse enables anywhere and invalid values disable', () => {
    expect(arcCount({ station: {}, pulse: 2 }, 'origin')).toBe(3);
    expect(arcCount({ station: {}, pulse: 2 }, 'via')).toBe(3);
    expect(arcCount({ station: {}, pulse: false }, 'stop')).toBe(2);
    for (const off of [0, Number.NaN, Number.POSITIVE_INFINITY, -1] as const) {
      expect(arcCount({ station: {}, pulse: off }, 'stop')).toBe(2);
    }
    expect(arcCount({ station: {}, pulse: 2 }, 'stop', false)).toBe(2);
  });
});

describe('JourneyStop pulse period', () => {
  test('uses a 1.8s period via frame.pulse and explicit periods override', () => {
    const { frame, calls } = makeFrame({ time: 0.9 });
    drawStopSymbol({
      frame,
      camera: frame.camera,
      location,
      stop: { station: {} },
      alpha: 1,
      arrived: true,
      labelAlpha: 1,
      role: 'stop',
    });
    const radii = calls.filter((call) => call.name === 'arc').map((call) => call.args[2] as number);
    expect(radii.some((radius) => Math.abs(radius - 40) < 1e-6)).toBe(true);

    const explicit = makeFrame({ time: 0.9 });
    drawStopSymbol({
      frame: explicit.frame,
      camera: explicit.frame.camera,
      location,
      stop: { station: {}, pulse: 3.6 },
      alpha: 1,
      arrived: true,
      labelAlpha: 1,
      role: 'stop',
    });
    const explicitRadii = explicit.calls
      .filter((call) => call.name === 'arc')
      .map((call) => call.args[2] as number);
    expect(explicitRadii.some((radius) => Math.abs(radius - (13 + 0.25 * 54)) < 1e-6)).toBe(true);
  });
});

describe('arrivalLeg', () => {
  test('defaults to a station stop, MOTION_EASE, hidden path, and pin marker', () => {
    const via = [{ fraction: 0.5 }];
    const leg = arrivalLeg({
      points: [
        [0, 0],
        [0.01, 0],
      ],
      start: 0,
      duration: 2,
      via,
    });
    expect(leg.mode).toBe('rail');
    expect(leg.ease).toBe(MOTION_EASE);
    expect(leg.path).toBe(false);
    expect(leg.marker).toBe('pin');
    expect(leg.stop).toEqual({ station: {} });
    expect(leg.via).toEqual(via);
  });
});

describe('deprecated label aliases', () => {
  test('LabelOffsetSpace accepts LabelSpace values and StationLabel accepts StopLabel', () => {
    const spaces: LabelOffsetSpace[] = ['screen', 'map'];
    const canonical: LabelSpace[] = spaces;
    expect(canonical).toEqual(['screen', 'map']);
    const legacy: StationLabel = { primary: 'Legacy' };
    const label: StopLabel = legacy;
    expect(label).toEqual({ primary: 'Legacy' });
  });
});
