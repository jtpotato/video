import { describe, expect, test } from 'bun:test';

import {
  arrivalLeg,
  cameraForBounds,
  drawJourney,
  Frame,
  type JourneyLeg,
  type JourneyOptions,
  linear,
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

describe('arrivalLeg', () => {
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
