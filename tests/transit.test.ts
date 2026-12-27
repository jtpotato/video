import { describe, expect, test } from 'bun:test';

import {
  type ArrivalOptions,
  cameraForBounds,
  drawArrival,
  drawStation,
  drawTrack,
  drawTrain,
  Frame,
  type LonLat,
  sampleAtLength,
  samplePath,
  type Vec2,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const camera = cameraForBounds(
  { west: 127.07, south: 37.66, east: 127.125, north: 37.677 },
  viewport,
  0.08,
);
const westToEast: LonLat[] = [
  [127.08, 37.67],
  [127.1, 37.669],
  [127.1163, 37.6678],
];

function makeFrame(
  time = 0,
  markers: Record<string, number> = {},
): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
} {
  const { ctx, calls } = createMockCtx();
  return { frame: new Frame(ctx, { ...viewport, time, camera, markers }), calls };
}

function finiteAngles(calls: { name: string; args: unknown[] }[]): boolean {
  return calls
    .filter((call) => call.name === 'rotate')
    .every((call) => Number.isFinite(call.args[0]));
}

describe('polyline sampling', () => {
  const line: Vec2[] = [
    [0, 0],
    [100, 0],
    [100, 100],
  ];

  test('samples position and heading by arc length', () => {
    expect(samplePath([], 0.5)).toBeUndefined();
    expect(samplePath([[5, 7]], 0.5)).toEqual({ at: [5, 7], angle: 0, tangent: [1, 0] });
    expect(
      samplePath(
        [
          [5, 7],
          [5, 7],
        ],
        0.5,
      ),
    ).toEqual({ at: [5, 7], angle: 0, tangent: [1, 0] });
    expect(samplePath(line, 0)).toEqual({ at: [0, 0], angle: 0, tangent: [1, 0] });
    expect(samplePath(line, 0.25)?.at).toEqual([50, 0]);
    expect(samplePath(line, 0.5)).toEqual({ at: [100, 0], angle: 0, tangent: [1, 0] });
    expect(samplePath(line, 0.75)?.at).toEqual([100, 50]);
    expect(samplePath(line, 0.75)?.angle).toBeCloseTo(Math.PI / 2);
    expect(sampleAtLength(line, [0, 100, 200], 200)?.at).toEqual([100, 100]);
  });
});

describe('track and station', () => {
  test('drawTrack renders rails, ties and glow with reveal progress', () => {
    const early = makeFrame();
    expect(drawTrack(early.frame, { points: westToEast, progress: 0 })).toHaveLength(0);
    expect(early.calls.filter((c) => c.name === 'stroke')).toHaveLength(0);

    const full = makeFrame();
    const points = drawTrack(full.frame, { points: westToEast, width: 14, tieSpacing: 30 });
    expect(points).toHaveLength(3);
    expect(full.calls.filter((c) => c.name === 'stroke').length).toBeGreaterThan(5);

    const bare = makeFrame();
    drawTrack(bare.frame, { points: westToEast, ties: false, glow: false });
    expect(bare.calls.filter((c) => c.name === 'stroke')).toHaveLength(2); // two rails
  });

  test('drawStation draws badge, code and label at the projected location', () => {
    const { frame, calls } = makeFrame();
    const at = drawStation(frame, {
      location: westToEast[2]!,
      label: 'ByeollaeByeolgaram',
      code: '408',
      pulse: 0.5,
    });
    expect(at).toEqual(frame.screen(westToEast[2]!));
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(4); // pulse, halo, core, center
    expect(calls.filter((c) => c.name === 'fillText')).toHaveLength(2); // code + label
    expect(calls.some((c) => c.name === 'quadraticCurveTo')).toBe(true);
  });
});

describe('train and arrival', () => {
  test('drawTrain positions and orients along the track without non-finite angles', () => {
    const start = makeFrame();
    expect(drawTrain(start.frame, { points: [], progress: 0.5 })).toBeUndefined();
    const atStart = drawTrain(start.frame, { points: westToEast, progress: 0, cars: 3 });
    expect(atStart).toEqual(start.frame.screen(westToEast[0]!));
    expect(start.calls.some((c) => c.name === 'rotate')).toBe(true);
    expect(finiteAngles(start.calls)).toBe(true);

    const end = makeFrame();
    const atEnd = drawTrain(end.frame, { points: westToEast, progress: 1 });
    expect(atEnd).toEqual(end.frame.screen(westToEast[2]!));
    expect(atEnd![0]).toBeGreaterThan(atStart![0]); // eastward
    expect(finiteAngles(end.calls)).toBe(true);
  });

  test('drawArrival animates the train, pulses on arrival, and rejects empty tracks', () => {
    const options: ArrivalOptions = {
      points: westToEast,
      start: 0,
      duration: 4,
      label: 'ByeollaeByeolgaram',
    };
    const approaching = makeFrame(2);
    expect(() => drawArrival(approaching.frame, { ...options, points: [] })).toThrow('track point');
    const earlyPos = drawTrain(approaching.frame, { points: westToEast, progress: 0.5 });
    const arrivalPos = drawArrival(approaching.frame, options);
    expect(arrivalPos).toEqual(approaching.frame.screen(westToEast[2]!));
    expect(approaching.calls.filter((c) => c.name === 'arc').length).toBeGreaterThan(3);

    const arrived = makeFrame(5);
    const before = arrived.calls.length;
    drawArrival(arrived.frame, options);
    const arcs = arrived.calls.slice(before).filter((c) => c.name === 'arc');
    expect(arcs.length).toBeGreaterThan(3); // includes arrival pulse ring
    expect(earlyPos![0]).toBeLessThan(arrivalPos[0]);
  });
});

describe('frame-bound transit helpers', () => {
  test('track, station, train and arrival delegate with marker names', () => {
    const { frame, calls } = makeFrame(3, { depart: 1 });
    expect(frame.track(westToEast)).toHaveLength(3);
    expect(frame.station(westToEast[2]!, 'Station')).toEqual(frame.screen(westToEast[2]!));
    expect(frame.train(westToEast, frame.tween('depart', 4))).toBeDefined();
    expect(frame.arrival(westToEast, { start: 'depart', duration: 4 })).toEqual(
      frame.screen(westToEast[2]!),
    );
    expect(calls.some((c) => c.name === 'rotate')).toBe(true);
    expect(finiteAngles(calls)).toBe(true);
  });
});
