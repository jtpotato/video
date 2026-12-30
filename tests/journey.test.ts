import { describe, expect, test } from 'bun:test';

import {
  arrivalLeg,
  cameraForBounds,
  cameraForSpan,
  drawJourney,
  easeInQuad,
  Frame,
  journeyCamera,
  journeyCameraAt,
  journeyLayer,
  type JourneyLeg,
  type JourneyOptions,
  linear,
  type PlaceLabelOptions,
  pointAlongRoute,
  resolveJourney,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const camera = cameraForBounds(
  { west: 127.07, south: 37.66, east: 127.125, north: 37.677 },
  viewport,
  0.08,
);
const railPoints: [number, number][] = [
  [127.08, 37.67],
  [127.1, 37.669],
  [127.1163, 37.6678],
];
const walkPoints: [number, number][] = [
  [127.1163, 37.6678],
  [127.12, 37.67],
];

function makeFrame(time = 0, markers: Record<string, number> = {}) {
  const { ctx, calls, writes } = createMockCtx();
  return {
    frame: new Frame(ctx, { ...viewport, time, camera, markers }),
    calls,
    writes,
  };
}

function twoLegs(): JourneyLeg[] {
  return [
    { mode: 'rail', points: railPoints, duration: 2, ease: linear },
    { mode: 'walk', points: walkPoints, duration: 2, pause: 1, ease: linear, from: 0.5 },
  ];
}

function hasZeroAlpha(writes: { name: string; value: unknown }[]): boolean {
  return writes.some((write) => write.name === 'globalAlpha' && write.value === 0);
}

function labelText(calls: { name: string; args: unknown[] }[]): string {
  return calls
    .filter((call) => call.name === 'fillText')
    .map((call) => String(call.args[0]))
    .join('');
}

describe('resolveJourney timing', () => {
  test('marker rests at the start before the journey begins', () => {
    const spec: JourneyOptions = { legs: twoLegs(), start: 1 };
    const before = resolveJourney(spec, 0.5);
    expect(before.index).toBe(0);
    expect(before.location).toEqual(railPoints[0]!);
    expect(before.progress).toBe(0);
  });

  test('moves along the active leg and hands over at the shared stop', () => {
    const spec: JourneyOptions = { legs: twoLegs(), start: 1 };
    const midway = resolveJourney(spec, 2);
    expect(midway.index).toBe(0);
    expect(midway.legs[0]!.progress).toBeCloseTo(0.5);
    expect(midway.location).toEqual(pointAlongRoute(railPoints, 0.5));

    const arrived = resolveJourney(spec, 3);
    expect(arrived.legs[0]!.arrived).toBe(true);
    expect(arrived.legs[1]!.start).toBe(4);
    expect(arrived.index).toBe(0);
    expect(arrived.location).toEqual(railPoints[2]!);
  });

  test('waits through pauses, then resumes from the leg from-fraction', () => {
    const spec: JourneyOptions = { legs: twoLegs(), start: 1 };
    const duringPause = resolveJourney(spec, 3.9);
    expect(duringPause.index).toBe(0);
    expect(duringPause.location).toEqual(railPoints[2]!);

    const pauseOver = resolveJourney(spec, 4);
    expect(pauseOver.index).toBe(1);
    expect(pauseOver.legs[1]!.progress).toBe(0);
    expect(pauseOver.legs[1]!.fraction).toBe(0.5);

    const onWalk = resolveJourney(spec, 4.5);
    expect(onWalk.legs[1]!.fraction).toBeCloseTo(0.625);
    expect(onWalk.location).toEqual(pointAlongRoute(walkPoints, 0.625));

    const done = resolveJourney(spec, 9);
    expect(done.progress).toBe(1);
    expect(done.location).toEqual(walkPoints[1]!);
  });
});

describe('resolveJourney marker names', () => {
  test('resolves marker-name starts and explicit leg starts', () => {
    const markers = { go: 2, secondLeg: 5 };
    const spec: JourneyOptions = {
      start: 'go',
      legs: [
        { mode: 'walk', points: walkPoints, duration: 2, ease: linear },
        { mode: 'walk', points: railPoints, start: 'secondLeg', duration: 2, ease: linear },
      ],
    };
    const resolved = resolveJourney(spec, 2.5, markers);
    expect(resolved.legs[0]!.raw).toBeCloseTo(0.25);
    expect(resolved.legs[1]!.start).toBe(5);
    expect(() => resolveJourney({ legs: twoLegs(), start: 'missing' }, 1)).toThrow(
      'Timeline marker "missing" is not defined',
    );
  });
});

describe('resolveJourney explicit progress', () => {
  test('splits progress across legs by path length', () => {
    const spec: JourneyOptions = { legs: twoLegs(), progress: 0.5 };
    const half = resolveJourney(spec, 0);
    expect(half.progress).toBeCloseTo(0.5);
    expect(half.location).toEqual(pointAlongRoute(railPoints, half.legs[0]!.fraction));
    expect(half.legs[1]!.progress).toBe(0);

    const start = resolveJourney({ ...spec, progress: 0 }, 0);
    expect(start.location).toEqual(railPoints[0]!);
    const end = resolveJourney({ ...spec, progress: 1 }, 0);
    expect(end.index).toBe(1);
    expect(end.location).toEqual(walkPoints[1]!);
  });
});

describe('drawJourney paths and labels', () => {
  const label = { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' };
  function labelSpec(): JourneyOptions {
    return {
      start: 1,
      legs: [
        {
          ...twoLegs()[0]!,
          path: { color: '#2f6fb0' },
          stop: { station: {}, label, labelOffset: [0, -178] },
        },
        { ...twoLegs()[1]!, path: false },
      ],
    };
  }

  test('reveals the leg path and hides the stop label until arrival', () => {
    const early = makeFrame(2);
    const result = drawJourney(early.frame, labelSpec());
    expect(early.writes).toContainEqual({ name: 'strokeStyle', value: '#2f6fb0' });
    expect(hasZeroAlpha(early.writes)).toBe(true);
    expect(result.at).toBeDefined();
    expect(result.stops).toHaveLength(1);
  });

  test('shows the stop label after arrival completes', () => {
    const late = makeFrame(6);
    const result = drawJourney(late.frame, labelSpec());
    expect(hasZeroAlpha(late.writes)).toBe(false);
    expect(labelText(late.calls)).toContain('별내별가람');
    expect(labelText(late.calls)).toContain('ByeollaeByeolgaram');
    expect(result.state.index).toBe(1);
  });
});

describe('drawJourney markers and stops', () => {
  test('draws a train marker, an origin stop, and a peak stop label', () => {
    const { frame, calls } = makeFrame(2.5);
    const result = frame.journey(
      [
        { mode: 'rail', points: railPoints, duration: 2, ease: linear, marker: 'train' },
        {
          mode: 'walk',
          points: walkPoints,
          duration: 2,
          pause: 1,
          ease: linear,
          marker: false,
          stop: { symbol: 'peak', label: { primary: '애기봉', secondary: 'Aegibong · 204 m' } },
        },
      ],
      {
        origin: {
          symbol: 'station',
          station: { code: '408' },
          label: { primary: '출발', secondary: 'Origin' },
        },
      },
    );
    expect(calls.some((call) => call.name === 'translate')).toBe(true);
    expect(result.at).toBeDefined();
    expect(result.stops).toHaveLength(2);
    expect(labelText(calls)).toContain('애기봉');
    expect(labelText(calls)).toContain('Origin');
  });
});

describe('drawJourney marker visibility', () => {
  test('hides the marker when a leg sets marker: false', () => {
    const { frame } = makeFrame(4.5);
    const hidden = frame.journey([
      { mode: 'rail', points: railPoints, duration: 2, ease: linear },
      { mode: 'walk', points: walkPoints, duration: 2, pause: 1, ease: linear, marker: false },
    ]);
    expect(hidden.state.index).toBe(1);
    expect(hidden.at).toBeUndefined();
  });
});

describe('drawJourney bus mode', () => {
  test('draws a dashed road path, bus marker, and bus stop symbol by default', () => {
    const { frame, calls } = makeFrame(3);
    const result = frame.journey([
      {
        mode: 'bus',
        points: walkPoints,
        duration: 2,
        ease: linear,
        stop: { label: { primary: 'NTU', secondary: 'Nanyang' } },
      },
    ]);
    const scale = frame.mapScale;
    expect(calls).toContainEqual({ name: 'setLineDash', args: [[18 * scale, 12 * scale]] });
    expect(result.at).toBeDefined();
    expect(result.stops).toHaveLength(1);
    expect(labelText(calls)).toContain('NTU');
  });

  test('accepts an explicit bus marker kind and options', () => {
    const { frame } = makeFrame(1);
    const result = frame.journey([
      {
        mode: 'bus',
        points: walkPoints,
        duration: 2,
        ease: linear,
        marker: { kind: 'bus', bus: { color: '#e09b2d', size: 40 } },
      },
    ]);
    expect(result.at).toBeDefined();
  });
});

describe('arrivalLeg defaults', () => {
  test('fills arrival defaults and keeps explicit overrides', () => {
    const leg = arrivalLeg({
      points: railPoints,
      start: 'go',
      duration: 2,
      from: 0.2,
      pin: { color: '#fff' },
      station: { code: 'A1' },
      label: { primary: 'Alpha', secondary: 'Alpha Stn' },
      stop: { pulse: false },
    });
    expect(leg.mode).toBe('rail');
    expect(leg.path).toBe(false);
    expect(leg.from).toBe(0.2);
    expect(leg.marker).toEqual({ pin: { color: '#fff' } });
    expect(leg.stop).toEqual({
      symbol: 'station',
      station: { code: 'A1' },
      label: { primary: 'Alpha', secondary: 'Alpha Stn' },
      labelOffset: [0, -150],
      pulse: false,
    });
  });
});

describe('arrivalLeg JourneyStop fields', () => {
  test('accepts top-level stop fields and full station styling', () => {
    const leg = arrivalLeg({
      points: railPoints,
      start: 'go',
      duration: 2,
      station: {
        code: 'A1',
        label: 'Station Text',
        labelOffset: [0, -40],
        labelStyle: { fontSize: 20 },
      },
      label: { primary: 'Alpha', secondary: 'Alpha Stn' },
      labelOffset: [0, -180],
      labelReveal: -0.5,
      labelFade: 0.4,
      labelOptions: { paddingX: 12, offsetSpace: 'screen' },
      pulse: false,
      showBeforeArrival: false,
      peak: { radius: 10 },
    });
    expect(leg.stop).toMatchObject({
      symbol: 'station',
      station: { code: 'A1', label: 'Station Text', labelOffset: [0, -40] },
      label: { primary: 'Alpha', secondary: 'Alpha Stn' },
      labelOffset: [0, -180],
      labelReveal: -0.5,
      labelFade: 0.4,
      labelOptions: { paddingX: 12, offsetSpace: 'screen' },
      pulse: false,
      showBeforeArrival: false,
      peak: { radius: 10 },
    });
  });
});

describe('arrivalLeg stop overrides', () => {
  test('merges stop over top-level stop fields', () => {
    const leg = arrivalLeg({
      points: railPoints,
      start: 0,
      label: { primary: 'A', secondary: 'A' },
      labelOffset: [0, -120],
      pulse: 2,
      stop: { labelOffset: [0, -200], pulse: false },
    });
    expect(leg.stop?.labelOffset).toEqual([0, -200]);
    expect(leg.stop?.pulse).toBe(false);
  });
});

describe('journeyLayer state', () => {
  test('returns JourneyResult when drawn and resolves state without drawing', () => {
    const layer = journeyLayer(twoLegs(), { start: 1 });
    const drawn = makeFrame(2);
    const result = layer(drawn.frame);
    expect(result.state.index).toBe(0);
    expect(result.state.legs[0]!.progress).toBeCloseTo(0.5);
    expect(result.at).toBeDefined();
    expect(result.stops).toHaveLength(0);
    const quiet = makeFrame(2);
    expect(layer.state(quiet.frame)).toEqual(result.state);
    expect(quiet.calls).toHaveLength(0);
    expect(quiet.writes).toHaveLength(0);
  });

  test('resolves marker-name starts from frame markers', () => {
    const layer = journeyLayer(
      { mode: 'rail', points: railPoints, start: 'go', end: 'stop', ease: linear },
      { start: 'go' },
    );
    const { frame } = makeFrame(2, { go: 1, stop: 3 });
    const state = layer.state(frame);
    expect(state.legs[0]!.progress).toBeCloseTo(0.5);
    expect(state.legs[0]!.fraction).toBeCloseTo(0.5);
  });
});

describe('journeyCamera .at()', () => {
  const markers = { depart: 0, next: 4 };
  const legs: JourneyLeg[] = [
    { mode: 'flight', points: railPoints, start: 'depart', duration: 2, ease: linear },
    { mode: 'flight', points: walkPoints, start: 'next', duration: 2, ease: linear },
  ];
  const options = { span: [20, 12] as const, lookAhead: 0.1 };

  test('matches journeyCameraAt and per-frame evaluation', () => {
    const camera = journeyCamera(legs, { ...options, markers });
    const expected = journeyCameraAt(legs, 1, { ...options, viewport, markers });
    expect(camera.at(1, viewport)).toEqual(expected);
    const { frame } = makeFrame(1, markers);
    expect(camera(frame)).toEqual(expected);
    expect(camera.at(1, viewport, { depart: 1, next: 5 })).toEqual(
      journeyCameraAt(legs, 1, { ...options, viewport, markers: { depart: 1, next: 5 } }),
    );
  });

  test('reads frame markers when camera options omit them', () => {
    const camera = journeyCamera(legs, options);
    const { frame } = makeFrame(1, markers);
    const expected = journeyCameraAt(legs, 1, { ...options, viewport, markers });
    expect(camera(frame)).toEqual(expected);
    expect(() => camera.at(1, viewport)).toThrow('Timeline marker "depart" is not defined');
  });
});

describe('journeyCamera span progress', () => {
  test('span callback receives the same eased progress that drives the marker', () => {
    const legs: JourneyLeg[] = [
      { mode: 'rail', points: railPoints, start: 0, duration: 2, ease: easeInQuad },
    ];
    const state = resolveJourney({ legs }, 1);
    expect(state.legs[0]!.raw).toBeCloseTo(0.5);
    expect(state.legs[0]!.progress).toBeCloseTo(0.25);
    const seen: number[] = [];
    const camera = journeyCameraAt(legs, 1, {
      span: ({ progress }) => {
        seen.push(progress);
        return [10, 5];
      },
      viewport,
    });
    expect(seen).toEqual([state.legs[0]!.progress]);
    const expected = cameraForSpan(state.location!, [10, 5], viewport);
    expect(camera.x).toBeCloseTo(expected.x, 8);
    expect(camera.y).toBeCloseTo(expected.y, 8);
  });

  test('camera center follows the marker fraction when a leg starts from a fraction', () => {
    const legs: JourneyLeg[] = [
      { mode: 'walk', points: walkPoints, start: 0, duration: 2, ease: linear, from: 0.4 },
    ];
    const state = resolveJourney({ legs }, 1);
    expect(state.legs[0]!.fraction).toBeCloseTo(0.7);
    const camera = journeyCameraAt(legs, 1, { span: [10, 5], viewport });
    const expected = cameraForSpan(state.location!, [10, 5], viewport);
    expect(camera.x).toBeCloseTo(expected.x, 8);
    expect(camera.y).toBeCloseTo(expected.y, 8);
  });
});

function plateCenterY(zoom: number, options: PlaceLabelOptions): number {
  const { ctx, calls } = createMockCtx();
  const frame = new Frame(ctx, {
    width: 1000,
    height: 800,
    time: 0,
    camera: { x: 0, y: 0, zoom, rotation: 0 },
  });
  frame.placeLabel([500, 400], { primary: 'Seoul', secondary: '서울' }, options);
  const plate = calls.find((call) => call.name === 'fillRect')!;
  return (plate.args[1] as number) + (plate.args[3] as number) / 2;
}

describe('label offset contract', () => {
  test('placeLabel offset scales with map scale by default and stays unscaled in screen space', () => {
    expect(plateCenterY(64, { offset: [0, -100] })).toBeCloseTo(400 - 100 * 0.62, 5);
    expect(plateCenterY(480, { offset: [0, -100] })).toBeCloseTo(300, 5);
    expect(plateCenterY(64, { offset: [0, -100], offsetSpace: 'screen' })).toBeCloseTo(300, 5);
    expect(plateCenterY(4000, { offset: [0, -100], offsetSpace: 'screen' })).toBeCloseTo(300, 5);
  });

  test('journey stop labelOptions offsetSpace screen bypasses map scaling', () => {
    const label = { primary: 'Stop', secondary: 'Now' };
    const stop = (labelSpace?: 'screen'): JourneyOptions => ({
      start: 0,
      legs: [
        {
          mode: 'rail',
          points: railPoints,
          duration: 2,
          ease: linear,
          stop: {
            symbol: 'none',
            label,
            labelOffset: [0, -100],
            ...(labelSpace ? { labelSpace } : {}),
          },
        },
      ],
    });
    const screen = makeFrame(4);
    const screenResult = drawJourney(screen.frame, stop('screen'));
    const screenPlate = screen.calls.find((call) => call.name === 'fillRect')!;
    const screenY = (screenPlate.args[1] as number) + (screenPlate.args[3] as number) / 2;
    expect(screenY).toBeCloseTo(screenResult.stops[0]![1] - 100, 3);
    const map = makeFrame(4);
    const mapResult = drawJourney(map.frame, stop());
    const mapPlate = map.calls.find((call) => call.name === 'fillRect')!;
    const mapY = (mapPlate.args[1] as number) + (mapPlate.args[3] as number) / 2;
    expect(mapY).toBeCloseTo(mapResult.stops[0]![1] - 100 * map.frame.mapScale, 3);
  });
});

function stationStopSpec(showBeforeArrival?: boolean): JourneyOptions {
  return {
    start: 1,
    legs: [
      {
        mode: 'rail',
        points: railPoints,
        duration: 2,
        ease: linear,
        stop: {
          station: { code: '408' },
          ...(showBeforeArrival === undefined ? {} : { showBeforeArrival }),
        },
      },
    ],
  };
}

function labelStopSpec(showBeforeArrival?: boolean): JourneyOptions {
  return {
    start: 1,
    legs: [
      {
        mode: 'rail',
        points: railPoints,
        duration: 2,
        ease: linear,
        stop: {
          symbol: 'none',
          label: { primary: 'Arrive', secondary: 'Soon' },
          ...(showBeforeArrival === undefined ? {} : { showBeforeArrival }),
        },
      },
    ],
  };
}

describe('JourneyStop showBeforeArrival', () => {
  test('shows stop symbols before arrival by default', () => {
    const early = makeFrame(2);
    drawJourney(early.frame, stationStopSpec());
    expect(labelText(early.calls)).toContain('408');
  });

  test('hides stop symbols until arrival when showBeforeArrival is false', () => {
    const early = makeFrame(2);
    drawJourney(early.frame, stationStopSpec(false));
    expect(labelText(early.calls)).not.toContain('408');
    const late = makeFrame(4);
    drawJourney(late.frame, stationStopSpec(false));
    expect(labelText(late.calls)).toContain('408');
  });
});

describe('JourneyStop showBeforeArrival label reveal', () => {
  test('gates pre-arrival label reveal with showBeforeArrival false', () => {
    const early = makeFrame(2.9);
    drawJourney(early.frame, labelStopSpec());
    expect(labelText(early.calls)).toContain('Arrive');
    const hidden = makeFrame(2.9);
    drawJourney(hidden.frame, labelStopSpec(false));
    expect(labelText(hidden.calls)).not.toContain('Arrive');
  });
});

type StopStation = NonNullable<NonNullable<JourneyOptions['legs'][number]['stop']>['station']>;

function stationWithLabel(label: string): StopStation {
  return { code: '408', label } as unknown as StopStation;
}

describe('JourneyStop duplicate labels', () => {
  test('ignores station.label when the stop has a place label', () => {
    const { frame, calls } = makeFrame(4);
    frame.journey({
      start: 0,
      legs: [
        {
          mode: 'rail',
          points: railPoints,
          duration: 2,
          ease: linear,
          stop: {
            station: stationWithLabel('Station String'),
            label: { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' },
          },
        },
      ],
    });
    expect(labelText(calls)).toContain('별내별가람');
    expect(labelText(calls)).not.toContain('Station String');
  });

  test('uses station.label when the stop has no place label', () => {
    const { frame, calls } = makeFrame(4);
    frame.journey({
      start: 0,
      legs: [
        {
          mode: 'rail',
          points: railPoints,
          duration: 2,
          ease: linear,
          stop: { station: stationWithLabel('Station String') },
        },
      ],
    });
    expect(labelText(calls)).toContain('Station String');
  });
});
