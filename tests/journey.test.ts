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
  type LabelSpace,
  linear,
  MOTION_EASE,
  type PlaceLabelOptions,
  pointAlongRoute,
  resolveJourney,
  stationStop,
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
    expect(labelText(early.calls)).not.toContain('별내별가람');
    expect(result.at).toBeDefined();
    expect(result.stops).toHaveLength(1);
  });

  test('shows the stop label after arrival completes', () => {
    const late = makeFrame(6);
    const result = drawJourney(late.frame, labelSpec());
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
          stop: {
            symbol: 'peak',
            label: { primary: '애기봉', secondary: 'Aegibong · 204 m' },
            labelReveal: -3,
          },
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
  test('draws a dashed road path, bus marker, and bus stop symbol inferred from bus field', () => {
    const { frame, calls } = makeFrame(3);
    const result = frame.journey([
      {
        mode: 'bus',
        points: walkPoints,
        duration: 2,
        ease: linear,
        stop: { bus: {}, label: { primary: 'NTU', secondary: 'Nanyang' } },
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
  test('fills arrival defaults and preserves inherited via', () => {
    const via = [{ fraction: 0.5, label: 'Via' }];
    const leg = arrivalLeg({
      points: railPoints,
      start: 'go',
      duration: 2,
      from: 0.2,
      via,
    });
    expect(leg.mode).toBe('rail');
    expect(leg.ease).toBe(MOTION_EASE);
    expect(leg.path).toBe(false);
    expect(leg.marker).toBe('pin');
    expect(leg.stop).toEqual({ station: {} });
    expect(leg.from).toBe(0.2);
    expect(leg.via).toEqual(via);
    expect(leg.points).toBe(railPoints);
    expect(leg.start).toBe('go');
    expect(leg.duration).toBe(2);
  });
});

describe('arrivalLeg pass-through', () => {
  test('passes marker, path, mode, timing, and stop through unchanged', () => {
    const stop = stationStop({
      code: '408',
      label: { primary: 'Alpha', secondary: 'Alpha Stn' },
      pulse: false,
      labelReveal: -0.5,
      labelFade: 0.4,
      showBeforeArrival: false,
    });
    const marker = { pin: { color: '#fff' } };
    const path = { color: '#2f6fb0', width: 8 };
    const leg = arrivalLeg({
      points: railPoints,
      start: 0,
      end: 3,
      pause: 1,
      from: 0.2,
      mode: 'walk',
      ease: linear,
      path,
      marker,
      stop,
    });
    expect(leg.mode).toBe('walk');
    expect(leg.ease).toBe(linear);
    expect(leg.path).toBe(path);
    expect(leg.marker).toBe(marker);
    expect(leg.stop).toBe(stop);
    expect(leg.end).toBe(3);
    expect(leg.pause).toBe(1);
  });
});

describe('arrivalLeg legacy fields', () => {
  test('does not merge removed top-level stop fields or pin shorthand', () => {
    const legacy = {
      points: railPoints,
      start: 0,
      duration: 2,
      pin: { color: '#fff' },
      station: { code: 'A1' },
      label: { primary: 'Alpha', secondary: 'Alpha Stn' },
      labelOffset: [0, -150],
      pulse: false,
    } as unknown as Parameters<typeof arrivalLeg>[0];
    const leg = arrivalLeg(legacy);
    expect(leg.marker).toBe('pin');
    expect(leg.stop).toEqual({ station: {} });
    expect(leg.stop).not.toHaveProperty('label');
    expect(leg.stop).not.toHaveProperty('labelOffset');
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
  test('placeLabel offset is screen pixels by default and map-scaled with offsetSpace map', () => {
    expect(plateCenterY(64, { offset: [0, -100] })).toBeCloseTo(300, 5);
    expect(plateCenterY(480, { offset: [0, -100] })).toBeCloseTo(300, 5);
    expect(plateCenterY(4000, { offset: [0, -100] })).toBeCloseTo(300, 5);
    expect(plateCenterY(64, { offset: [0, -100], offsetSpace: 'map' })).toBeCloseTo(
      400 - 100 * 0.62,
      5,
    );
    expect(plateCenterY(4000, { offset: [0, -100], offsetSpace: 'map' })).toBeCloseTo(
      400 - 100 * 1.1,
      5,
    );
  });
});

describe('journey stop label offset contract', () => {
  test('labelOffset is screen pixels by default and map-scaled with labelSpace map', () => {
    const label = { primary: 'Stop', secondary: 'Now' };
    const stop = (labelSpace?: LabelSpace): JourneyOptions => ({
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
    const screenResult = drawJourney(screen.frame, stop());
    const screenPlate = screen.calls.find((call) => call.name === 'fillRect')!;
    const screenY = (screenPlate.args[1] as number) + (screenPlate.args[3] as number) / 2;
    expect(screenY).toBeCloseTo(screenResult.stops[0]![1] - 100, 3);
    const map = makeFrame(4);
    const mapResult = drawJourney(map.frame, stop('map'));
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

describe('JourneyStop single label', () => {
  test('stationStop draws exactly one place label and one code pill', () => {
    const { frame, calls } = makeFrame(4);
    frame.journey({
      start: 0,
      legs: [
        {
          mode: 'rail',
          points: railPoints,
          duration: 2,
          ease: linear,
          stop: stationStop({
            code: '408',
            label: { primary: '별내별가람', secondary: 'ByeollaeByeolgaram' },
          }),
        },
      ],
    });
    const texts = calls
      .filter((call) => call.name === 'fillText')
      .map((call) => String(call.args[0]));
    expect(texts.filter((text) => text === '별내별가람')).toHaveLength(1);
    expect(labelText(calls)).toContain('ByeollaeByeolgaram');
    expect(texts.filter((text) => text === '408')).toHaveLength(1);
  });
});

describe('JourneyStop string label', () => {
  test('stationStop with a string label draws one inline stroked label', () => {
    const { frame, calls } = makeFrame(4);
    frame.journey({
      start: 0,
      legs: [
        {
          mode: 'rail',
          points: railPoints,
          duration: 2,
          ease: linear,
          stop: stationStop({ label: 'Station Text' }),
        },
      ],
    });
    expect(labelText(calls)).toContain('Station Text');
    expect(
      calls.filter((call) => call.name === 'strokeText' && call.args[0] === 'Station Text'),
    ).toHaveLength(1);
  });
});

describe('JourneyStop unlabeled station', () => {
  test('station badge without a stop label draws no label', () => {
    const { frame, calls } = makeFrame(4);
    frame.journey({
      start: 0,
      legs: [
        {
          mode: 'rail',
          points: railPoints,
          duration: 2,
          ease: linear,
          stop: { station: { code: '408' } },
        },
      ],
    });
    expect(labelText(calls)).toContain('408');
    expect(calls.filter((call) => call.name === 'strokeText')).toHaveLength(0);
  });
});
