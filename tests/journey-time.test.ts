import { describe, expect, test } from 'bun:test';

import {
  arrivalLeg,
  type Auditable,
  cameraForSpan,
  easeInQuad,
  Frame,
  type JourneyCamera,
  journeyCamera,
  journeyCameraAt,
  type JourneyCameraAtOptions,
  type JourneyLayer,
  journeyLayer,
  type JourneyLeg,
  type JourneySpanContext,
  type JourneySpec,
  journeyTiming,
  LAYER_TIMING,
  linear,
  type MarkerSource,
  MOTION_EASE,
  resolveJourney,
  timeline,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const points: [number, number][] = [
  [127.08, 37.67],
  [127.1, 37.669],
];
const longPoints: [number, number][] = [
  [127.0, 37.6],
  [127.2, 37.7],
];

function makeFrame(time = 0, markers: MarkerSource = {}) {
  const { ctx } = createMockCtx();
  return new Frame(ctx, { ...viewport, time, markers });
}

function walkLeg(legPoints: [number, number][], extra: Partial<JourneyLeg> = {}): JourneyLeg {
  return { mode: 'walk', points: legPoints, start: 0, duration: 2, ease: linear, ...extra };
}

function legCamera(legPoints: [number, number][], options: JourneyCameraAtOptions = {}, time = 1) {
  return journeyCameraAt([walkLeg(legPoints)], time, { viewport, ...options });
}

function legState(legPoints: [number, number][], time = 1) {
  return resolveJourney([walkLeg(legPoints)], time);
}

describe('journeyLayer input forms and spec copy', () => {
  test('accepts spec, single leg, leg list, and options', () => {
    const trip: JourneySpec = {
      legs: [{ mode: 'walk', points, start: 1, duration: 2, ease: linear }],
    };
    const layer = journeyLayer(trip);
    expect(layer.spec.legs).toHaveLength(1);
    expect(layer.spec.legs[0]!.points).toBe(points);
    expect(layer.spec.legs[0]!.start).toBe(1);

    const fromLeg = journeyLayer({ mode: 'walk', points, duration: 2, ease: linear });
    expect(fromLeg.spec.legs).toHaveLength(1);
    expect(fromLeg.stateAt(1).legs[0]!.progress).toBeCloseTo(0.5);

    const fromList = journeyLayer([{ mode: 'walk', points, duration: 2, ease: linear }]);
    expect(fromList.spec.legs).toHaveLength(1);

    const merged = journeyLayer({ legs: trip.legs, start: 1 }, { start: 3 });
    expect(merged.spec.start).toBe(3);
  });

  test('copies the legs array so later mutation of the source does not change the layer', () => {
    const legs: JourneyLeg[] = [{ mode: 'walk', points, duration: 2, ease: linear }];
    const layer = journeyLayer(legs);
    legs.push({ mode: 'walk', points, duration: 5 });
    expect(layer.spec.legs).toHaveLength(1);
    expect(layer.timing().end).toBe(2);
  });

  test('draws with f.journey options-object input', () => {
    const frame = makeFrame(1);
    const result = frame.journey({ legs: [{ mode: 'walk', points, duration: 2, ease: linear }] });
    expect(result.state.legs[0]!.progress).toBeCloseTo(0.5);
    expect(result.at).toBeDefined();
  });
});

describe('journeyLayer stateAt and timing', () => {
  const cues = timeline({ depart: 1, arrive: ['depart', 2] });
  const trip: JourneySpec = {
    legs: [{ mode: 'rail', points, start: 'depart', end: 'arrive', ease: linear }],
  };

  test('resolves state and timing without a Frame', () => {
    const layer = journeyLayer(trip);
    expect(layer.stateAt(2, cues).legs[0]!.progress).toBeCloseTo(0.5);
    expect(layer.timing(cues)).toEqual({
      start: 1,
      end: 3,
      legs: [{ index: 0, leg: layer.spec.legs[0]!, start: 1, end: 3, duration: 2 }],
    });
    expect(layer.end(cues)).toBe(3);
    expect(layer.timing(cues).legs[0]!.leg).toBe(layer.spec.legs[0]!);
    expect(layer[LAYER_TIMING]?.name).toBe('journey');
    expect(layer[LAYER_TIMING]?.end(cues)).toBe(3);
    expect(layer.state(makeFrame(2, cues))).toEqual(layer.stateAt(2, cues));
  });
});

describe('journey timing windows', () => {
  test('handles pauses, from fractions, and relative leg ends', () => {
    const timing = journeyTiming({
      legs: [
        { mode: 'walk', points, start: 0, duration: 2 },
        { mode: 'walk', points, pause: 1, duration: 3 },
      ],
    });
    expect(timing.start).toBe(0);
    expect(timing.end).toBe(6);
    expect(timing.legs.map((entry) => [entry.start, entry.end, entry.duration])).toEqual([
      [0, 2, 2],
      [3, 6, 3],
    ]);
    const relative = journeyTiming(
      { legs: [{ mode: 'walk', points, start: 1, end: ['stop', 0.5] }] },
      { stop: 4 },
    );
    expect(relative.legs[0]).toMatchObject({ start: 1, end: 4.5, duration: 3.5 });
    const empty = journeyTiming({ legs: [], start: 2 });
    expect(empty).toEqual({ start: 2, end: 2, legs: [] });
  });
});

describe('resolveJourney resolved fields', () => {
  test('resolves start/end/arrived/duration in timed and progress modes', () => {
    const trip: JourneySpec = {
      legs: [{ mode: 'walk', points, start: 1, duration: 2, ease: linear }],
    };
    const mid = resolveJourney(trip, 2);
    expect(mid.start).toBe(1);
    expect(mid.end).toBe(3);
    expect(mid.arrived).toBe(false);
    expect(mid.legs[0]!.duration).toBe(2);
    expect(resolveJourney(trip, 3).arrived).toBe(true);

    const progressDone = resolveJourney({ legs: trip.legs, progress: 1 }, 0);
    expect(progressDone.start).toBe(0);
    expect(progressDone.end).toBe(0);
    expect(progressDone.arrived).toBe(true);
    expect(progressDone.legs[0]!.duration).toBe(0);
    expect(resolveJourney({ legs: trip.legs, progress: 0 }, 0).arrived).toBe(false);
  });

  test('accepts a single leg and a leg list directly', () => {
    const leg = walkLeg(points);
    expect(resolveJourney(leg, 1).legs[0]!.progress).toBeCloseTo(0.5);
    expect(resolveJourney([leg], 1).legs[0]!.progress).toBeCloseTo(0.5);
  });
});

describe('journeyCamera span context', () => {
  test('span callback receives the full eased context', () => {
    const legs: JourneyLeg[] = [{ mode: 'rail', points, start: 0, duration: 2, ease: easeInQuad }];
    const state = resolveJourney({ legs }, 1);
    let seen: JourneySpanContext | undefined;
    const camera = journeyCamera(
      { legs },
      {
        span: (context) => {
          seen = context;
          return [10, 5];
        },
      },
    );
    const result = camera.at(1, viewport);
    expect(seen).toBeDefined();
    expect(seen!.progress).toBeCloseTo(state.legs[0]!.progress);
    expect(seen!.progress).toBeCloseTo(0.25);
    expect(seen!.raw).toBeCloseTo(0.5);
    expect(seen!.fraction).toBeCloseTo(state.legs[0]!.fraction);
    expect(seen!.legIndex).toBe(0);
    expect(seen!.leg).toBe(camera.spec.legs[0]!);
    expect(seen!.entry.leg).toBe(seen!.leg);
    expect(seen!.state.legs[0]).toBe(seen!.entry);
    expect(seen!.arrived).toBe(false);
    expect(result).toEqual(cameraForSpan(state.location!, [10, 5], viewport));
  });
});

describe('journeyCamera default span floor', () => {
  test('uses 0.05 degrees per axis for single-point and short legs', () => {
    const single = legCamera([[127, 37]]);
    expect(single).toEqual(cameraForSpan([127, 37], [0.05, 0.05], viewport));

    const shortPoints: [number, number][] = [
      [127, 37],
      [127.01, 37.01],
    ];
    const short = legCamera(shortPoints);
    expect(short).toEqual(cameraForSpan(legState(shortPoints).location!, [0.05, 0.05], viewport));
  });

  test('fits longer legs with default padding and honours fitPadding', () => {
    const expectedSpan = [0.2 * 1.3, 0.1 * 1.3] as const;
    const expected = cameraForSpan(legState(longPoints).location!, expectedSpan, viewport);
    const long = legCamera(longPoints);
    expect(long.x).toBeCloseTo(expected.x, 8);
    expect(long.y).toBeCloseTo(expected.y, 8);
    expect(long.zoom).toBeCloseTo(expected.zoom, 6);

    const padded = legCamera(longPoints, { fitPadding: 0.5 });
    const paddedExpected = cameraForSpan(
      legState(longPoints).location!,
      [0.2 * 2, 0.1 * 2],
      viewport,
    );
    expect(padded.x).toBeCloseTo(paddedExpected.x, 8);
    expect(padded.y).toBeCloseTo(paddedExpected.y, 8);
    expect(padded.zoom).toBeCloseTo(paddedExpected.zoom, 6);
  });
});

describe('journeyCamera explicit span lists', () => {
  test('uses the per-leg span tuple', () => {
    const twoLegs: JourneyLeg[] = [walkLeg(points), walkLeg(longPoints, { start: 2 })];
    const second = resolveJourney(twoLegs, 3);
    const listCamera = journeyCameraAt(twoLegs, 3, {
      viewport,
      span: [
        [20, 12],
        [10, 5],
      ],
    });
    expect(listCamera).toEqual(cameraForSpan(second.location!, [10, 5], viewport));
  });
});

describe('journeyCamera static queries', () => {
  const cues = timeline({ depart: 0, next: 4 });
  const legs: JourneyLeg[] = [
    { mode: 'flight', points, start: 'depart', duration: 2, ease: linear },
    { mode: 'flight', points, start: 'next', duration: 2, ease: linear },
  ];
  const options = { span: [20, 12] as const, lookAhead: 0.1 };

  test('exposes spec, at, stateAt, timing, and end', () => {
    const camera = journeyCamera(legs, { ...options, markers: cues });
    expect(camera.spec.legs).toHaveLength(2);
    expect(camera.at(1, viewport)).toEqual(
      journeyCameraAt(legs, 1, { ...options, markers: cues, viewport }),
    );
    expect(camera.stateAt(1)).toEqual(resolveJourney(legs, 1, cues));
    expect(camera.timing().end).toBe(6);
    expect(camera.end()).toBe(6);
    expect(camera.end({ depart: 1, next: 5 })).toBe(7);
    expect(camera.at(1, viewport, { depart: 1, next: 5 })).toEqual(
      journeyCameraAt(legs, 1, { ...options, markers: { depart: 1, next: 5 }, viewport }),
    );
    expect(camera[LAYER_TIMING]?.end(cues)).toBe(6);
  });
});

describe('journeyCamera markers and auditable typing', () => {
  const cues = timeline({ depart: 0, next: 4 });
  const legs: JourneyLeg[] = [
    { mode: 'flight', points, start: 'depart', duration: 2, ease: linear },
    { mode: 'flight', points, start: 'next', duration: 2, ease: linear },
  ];
  const options = { span: [20, 12] as const, lookAhead: 0.1 };

  test('merges option markers with frame markers and keeps unknown marker errors', () => {
    const camera = journeyCamera(legs, { ...options, markers: cues });
    const frame = makeFrame(1, { next: 5 });
    expect(camera(frame)).toEqual(
      journeyCameraAt(legs, 1, {
        ...options,
        markers: { depart: 0, next: 5 },
        viewport,
      }),
    );
    const bare = journeyCamera(legs, options);
    expect(() => bare.at(1, viewport)).toThrow('Timeline marker "depart" is not defined');
  });

  test('journeyLayer and journeyCamera satisfy Auditable and attach runtime audits', () => {
    const layer: JourneyLayer = journeyLayer(legs);
    const camera: JourneyCamera = journeyCamera(legs, options);
    const auditable: Auditable[] = [layer, camera];
    expect(auditable).toHaveLength(2);
    expect(typeof layer.audit).toBe('function');
    expect(typeof camera.audit).toBe('function');
    expect(layer.sources).toEqual([]);
    const context = {
      name: 'test',
      duration: 10,
      markers: cues,
      width: viewport.width,
      height: viewport.height,
    };
    expect(layer.audit!(context)).toEqual([]);
    expect(camera.audit!(context)).toEqual([]);
  });
});

describe('arrivalLeg motion defaults', () => {
  test('uses MOTION_EASE by default and preserves via stops', () => {
    const via = [{ fraction: 0.5 }];
    const leg = arrivalLeg({ points, start: 0, duration: 2, via });
    expect(leg.ease).toBe(MOTION_EASE);
    expect(leg.via).toEqual(via);
  });
});
