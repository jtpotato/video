import { describe, expect, test } from 'bun:test';

import {
  type ArrivalOptions,
  cameraForBounds,
  cumulativeLengths,
  drawArrival,
  drawStation,
  drawTrack,
  drawTrain,
  Frame,
  type LonLat,
  pointAlongRoute,
  sampleAtLength,
  samplePath,
  screenToWorld,
  type Vec2,
  worldToScreen,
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
  cam = camera,
): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
  writes: { name: string; value: unknown }[];
} {
  const { ctx, calls, writes } = createMockCtx();
  return { frame: new Frame(ctx, { ...viewport, time, camera: cam, markers }), calls, writes };
}

function finiteAngles(calls: { name: string; args: unknown[] }[]): boolean {
  return calls
    .filter((call) => call.name === 'rotate')
    .every((call) => Number.isFinite(call.args[0]));
}

function hasGlow(writes: { name: string; value: unknown }[]): boolean {
  return writes.some((w) => w.name === 'shadowBlur' && (w.value as number) > 0);
}

function segmentMidpoint(path: { name: string; args: unknown[] }[]): Vec2 | undefined {
  if (path.length !== 2 || path[0]!.name !== 'moveTo' || path[1]!.name !== 'lineTo') {
    return undefined;
  }
  const a = path[0]!.args as Vec2;
  const b = path[1]!.args as Vec2;
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** Midpoints of two-point stroked segments (the cross-ties), in screen pixels. */
function tieMidpoints(calls: { name: string; args: unknown[] }[]): Vec2[] {
  const midpoints: Vec2[] = [];
  let path: { name: string; args: unknown[] }[] = [];
  for (const call of calls) {
    if (call.name === 'beginPath') {
      path = [];
      continue;
    }
    if (call.name === 'moveTo' || call.name === 'lineTo') {
      path.push(call);
      continue;
    }
    if (call.name === 'stroke') {
      const midpoint = segmentMidpoint(path);
      if (midpoint) {
        midpoints.push(midpoint);
      }
      path = [];
    }
  }
  return midpoints;
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const k =
    lengthSq > 0
      ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSq))
      : 0;
  return Math.hypot(point[0] - (a[0] + dx * k), point[1] - (a[1] + dy * k));
}

function distanceToPolyline(point: Vec2, polyline: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < polyline.length; i++) {
    best = Math.min(best, distanceToSegment(point, polyline[i - 1]!, polyline[i]!));
  }
  return best;
}

function pinTip(calls: { name: string; args: unknown[] }[]): Vec2 {
  return calls.find((c) => c.name === 'moveTo')!.args as Vec2;
}

function trainPosition(calls: { name: string; args: unknown[] }[]): Vec2 {
  return calls.find((c) => c.name === 'translate')!.args as Vec2;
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

describe('track', () => {
  test('drawTrack draws one thick rail line by default with reveal progress', () => {
    const early = makeFrame();
    expect(drawTrack(early.frame, { points: westToEast, progress: 0 })).toHaveLength(0);
    expect(early.calls.filter((c) => c.name === 'stroke')).toHaveLength(0);

    const full = makeFrame();
    const points = drawTrack(full.frame, { points: westToEast, width: 14 });
    expect(points).toHaveLength(3);
    expect(full.calls.filter((c) => c.name === 'stroke')).toHaveLength(1);
    expect(hasGlow(full.writes)).toBe(false);

    const glowing = makeFrame();
    drawTrack(glowing.frame, { points: westToEast, glow: true });
    expect(glowing.calls.filter((c) => c.name === 'stroke')).toHaveLength(2);
    expect(hasGlow(glowing.writes)).toBe(true);
  });

  test('casing draws a wider underlay stroke beneath the rail line', () => {
    const { frame, calls, writes } = makeFrame();
    const scale = frame.mapScale;
    drawTrack(frame, { points: westToEast, width: 12, color: '#00A4E3', casing: true });
    expect(calls.filter((c) => c.name === 'stroke')).toHaveLength(2);
    expect(hasGlow(writes)).toBe(false);
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#0b1020' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 18 * scale });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#00A4E3' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 12 * scale });
    const casingIndex = writes.findIndex((w) => w.name === 'strokeStyle' && w.value === '#0b1020');
    const railIndex = writes.findIndex((w) => w.name === 'strokeStyle' && w.value === '#00A4E3');
    expect(casingIndex).toBeLessThan(railIndex);

    const custom = makeFrame();
    const customScale = custom.frame.mapScale;
    drawTrack(custom.frame, {
      points: westToEast,
      width: 10,
      casing: { color: '#ffffff', width: 20 },
    });
    expect(custom.writes).toContainEqual({ name: 'strokeStyle', value: '#ffffff' });
    expect(custom.writes).toContainEqual({ name: 'lineWidth', value: 20 * customScale });
  });
});

describe('world-anchored ties', () => {
  test('ties are opt-in and stay fixed on the ground across zoom levels', () => {
    const near = cameraForBounds(
      { west: 127.09, south: 37.665, east: 127.11, north: 37.675 },
      viewport,
      0.08,
    );
    const far = cameraForBounds(
      { west: 127.07, south: 37.66, east: 127.125, north: 37.677 },
      viewport,
      0.08,
    );
    const nearFrame = makeFrame(0, {}, near);
    drawTrack(nearFrame.frame, { points: westToEast, ties: true, tieSpacing: 20 });
    const farFrame = makeFrame(0, {}, far);
    drawTrack(farFrame.frame, { points: westToEast, ties: true, tieSpacing: 20 });
    const nearTies = tieMidpoints(nearFrame.calls);
    const farTies = tieMidpoints(farFrame.calls);
    expect(nearTies.length).toBeGreaterThan(2);
    expect(farTies.length).toBe(nearTies.length);

    const worlds = nearTies.map((point) => screenToWorld(point, near, viewport));
    for (let i = 0; i < worlds.length; i++) {
      const expected = worldToScreen(worlds[i]!, far, viewport);
      expect(farTies[i]![0]).toBeCloseTo(expected[0], 3);
      expect(farTies[i]![1]).toBeCloseTo(expected[1], 3);
    }
    expect(distance(worlds[1]!, worlds[0]!)).toBeCloseTo(
      distance(worlds[worlds.length - 1]!, worlds[worlds.length - 2]!),
      5,
    );
    expect(distance(nearTies[1]!, nearTies[0]!)).toBeGreaterThan(
      distance(farTies[1]!, farTies[0]!) * 1.5,
    );
  });
});

describe('station', () => {
  test('drawStation draws badge, code and label at the projected location', () => {
    const { frame, calls, writes } = makeFrame();
    const at = drawStation(frame, {
      location: westToEast[2]!,
      label: 'ByeollaeByeolgaram',
      code: '408',
      pulse: 0.5,
    });
    expect(at).toEqual(frame.screen(westToEast[2]!));
    expect(calls.filter((c) => c.name === 'arc')).toHaveLength(3); // pulse, core, center
    expect(calls.filter((c) => c.name === 'fillText')).toHaveLength(2); // code + label
    expect(calls.some((c) => c.name === 'quadraticCurveTo')).toBe(true);
    expect(hasGlow(writes)).toBe(false);

    const decorated = makeFrame();
    drawStation(decorated.frame, { location: westToEast[2]!, halo: true, glow: true });
    expect(decorated.calls.filter((c) => c.name === 'arc')).toHaveLength(3); // halo, core, center
    expect(hasGlow(decorated.writes)).toBe(true);
  });
});

describe('station styling', () => {
  test('fill, dot, ring width and code pill are configurable', () => {
    const { frame, calls, writes } = makeFrame();
    drawStation(frame, {
      location: westToEast[2]!,
      code: '408',
      color: '#00A4E3',
      fill: '#ffffff',
      dotColor: '#1c2430',
      ringWidth: 3.5,
      codeStyle: {
        fill: '#ffffff',
        stroke: '#c9c4b8',
        lineWidth: 1.5,
        color: '#1c2430',
        fontWeight: 600,
      },
    });
    const scale = frame.mapScale;
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#ffffff' });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#00A4E3' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 3.5 * scale });
    expect(writes).toContainEqual({ name: 'strokeStyle', value: '#c9c4b8' });
    expect(writes).toContainEqual({ name: 'lineWidth', value: 1.5 * scale });
    expect(writes).toContainEqual({ name: 'fillStyle', value: '#1c2430' });
    expect(calls.filter((c) => c.name === 'fillText')).toHaveLength(1);
    expect(hasGlow(writes)).toBe(false);
  });
});

describe('train', () => {
  test('drawTrain positions and orients along the track without non-finite angles', () => {
    const start = makeFrame();
    expect(drawTrain(start.frame, { points: [], progress: 0.5 })).toBeUndefined();
    const atStart = drawTrain(start.frame, { points: westToEast, progress: 0, cars: 3 });
    expect(atStart).toEqual(start.frame.screen(westToEast[0]!));
    expect(start.calls.some((c) => c.name === 'rotate')).toBe(true);
    expect(finiteAngles(start.calls)).toBe(true);
    expect(hasGlow(start.writes)).toBe(false);

    const end = makeFrame();
    const atEnd = drawTrain(end.frame, { points: westToEast, progress: 1 });
    expect(atEnd).toEqual(end.frame.screen(westToEast[2]!));
    expect(atEnd![0]).toBeGreaterThan(atStart![0]); // eastward
    expect(finiteAngles(end.calls)).toBe(true);

    const glowing = makeFrame();
    drawTrain(glowing.frame, { points: westToEast, progress: 0.5, glow: 20 });
    expect(hasGlow(glowing.writes)).toBe(true);
  });
});

describe('arrival', () => {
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

  test('stopBefore halts the train short of the station marker', () => {
    const { frame, calls } = makeFrame(5);
    const station = frame.screen(westToEast[2]!);
    expect(
      drawArrival(frame, { points: westToEast, start: 0, duration: 4, stopBefore: 120 }),
    ).toEqual(station);
    const rotated = calls.find((c) => c.name === 'translate');
    expect(rotated!.args[0] as number).toBeLessThan(station[0] - 80);
  });
});

describe('arrival track option', () => {
  test('track: false skips the track stroke but still draws station and train', () => {
    const { frame, calls, writes } = makeFrame(2);
    const at = drawArrival(frame, {
      points: westToEast,
      start: 0,
      duration: 4,
      track: false,
      train: { cars: 3 },
    });
    expect(at).toEqual(frame.screen(westToEast[2]!));
    expect(calls.filter((c) => c.name === 'arc').length).toBeGreaterThan(0);
    expect(calls.some((c) => c.name === 'rotate')).toBe(true);
    expect(writes.some((w) => w.name === 'lineWidth' && w.value === 12)).toBe(false);

    const withTrack = makeFrame(2);
    drawArrival(withTrack.frame, {
      points: westToEast,
      start: 0,
      duration: 4,
      train: { cars: 3 },
    });
    const lineTos = (list: { name: string }[]) => list.filter((c) => c.name === 'lineTo').length;
    expect(lineTos(withTrack.calls) - lineTos(calls)).toBe(2); // the 3-point track polyline
  });
});

describe('arrival from', () => {
  test('from starts the train partway along the path and combines with stopBefore', () => {
    const start = makeFrame(0);
    drawArrival(start.frame, { points: westToEast, start: 0, duration: 4, from: 0.5 });
    const expectedStart = start.frame.screen(pointAlongRoute(westToEast, 0.5));
    const startAt = start.calls.find((c) => c.name === 'translate')!.args;
    expect(startAt[0] as number).toBeCloseTo(expectedStart[0], 3);
    expect(startAt[1] as number).toBeCloseTo(expectedStart[1], 3);

    const end = makeFrame(4);
    drawArrival(end.frame, { points: westToEast, start: 0, duration: 4, from: 0.5 });
    const station = end.frame.screen(westToEast[2]!);
    const endAt = end.calls.find((c) => c.name === 'translate')!.args;
    expect(endAt[0] as number).toBeCloseTo(station[0], 3);

    const stopped = makeFrame(4);
    drawArrival(stopped.frame, {
      points: westToEast,
      start: 0,
      duration: 4,
      from: 0.5,
      stopBefore: 120,
    });
    const stoppedX = stopped.calls.find((c) => c.name === 'translate')!.args[0] as number;
    expect(stoppedX).toBeLessThan(station[0] - 80);
    expect(stoppedX).toBeGreaterThan(expectedStart[0]);
  });
});

describe('arrival pin option', () => {
  test('drawArrival draws a moving pin instead of a train', () => {
    const start = makeFrame(0);
    drawArrival(start.frame, {
      points: westToEast,
      start: 0,
      duration: 4,
      from: 0.5,
      track: false,
      pin: { size: 80 },
    });
    expect(start.calls.some((c) => c.name === 'rotate')).toBe(false);
    expect(start.calls.some((c) => c.name === 'bezierCurveTo')).toBe(true);
    const expectedStart = start.frame.screen(pointAlongRoute(westToEast, 0.5));
    const startTip = start.calls.find((c) => c.name === 'moveTo')!.args;
    expect(startTip[0] as number).toBeCloseTo(expectedStart[0], 3);
    expect(startTip[1] as number).toBeCloseTo(expectedStart[1], 3);

    const end = makeFrame(4);
    drawArrival(end.frame, {
      points: westToEast,
      start: 0,
      duration: 4,
      from: 0.5,
      track: false,
      pin: { size: 80 },
    });
    const station = end.frame.screen(westToEast[2]!);
    const endTip = end.calls.find((c) => c.name === 'moveTo')!.args;
    expect(endTip[0] as number).toBeCloseTo(station[0], 3);
    expect(endTip[1] as number).toBeCloseTo(station[1], 3);
  });
});

describe('arrival pin alignment', () => {
  test('stopBefore does not offset a pin: the tip lands on the station center', () => {
    const { frame, calls } = makeFrame(4);
    drawArrival(frame, {
      points: westToEast,
      start: 0,
      duration: 4,
      stopBefore: 120,
      track: false,
      pin: { size: 80 },
    });
    const station = frame.screen(westToEast[2]!);
    const tip = calls.find((c) => c.name === 'moveTo')!.args;
    expect(tip[0] as number).toBeCloseTo(station[0], 3);
    expect(tip[1] as number).toBeCloseTo(station[1], 3);
  });

  test('drawArrival draws the pin beneath the station badge', () => {
    const { frame, calls } = makeFrame(4);
    drawArrival(frame, {
      points: westToEast,
      start: 0,
      duration: 4,
      track: false,
      code: '408',
      pin: { size: 80 },
    });
    const pinBody = calls.findIndex((c) => c.name === 'bezierCurveTo');
    const stationBadge = calls.findIndex(
      (c) => c.name === 'arc' && c.args[2] === 13 * frame.mapScale,
    );
    expect(pinBody).toBeGreaterThanOrEqual(0);
    expect(stationBadge).toBeGreaterThan(pinBody);
  });
});

const curved: LonLat[] = [
  [127.08, 37.67],
  [127.095, 37.675],
  [127.108, 37.668],
  [127.1163, 37.6678],
];

describe('arrival path sampling', () => {
  test('pin tip lies on the projected polyline at every progress', () => {
    for (const progress of [0, 0.15, 0.35, 0.5, 0.7, 0.9, 1]) {
      const { frame, calls } = makeFrame(progress * 4);
      drawArrival(frame, {
        points: curved,
        start: 0,
        duration: 4,
        track: false,
        pin: { size: 80 },
      });
      const polyline = curved.map((point) => frame.screen(point));
      expect(distanceToPolyline(pinTip(calls), polyline)).toBeLessThan(1e-3);
    }
  });

  test('pin stays on the track under camera rotation', () => {
    const rotated = { ...camera, rotation: 0.6 };
    for (const progress of [0.2, 0.5, 0.8]) {
      const { frame, calls } = makeFrame(progress * 4, {}, rotated);
      drawArrival(frame, {
        points: curved,
        start: 0,
        duration: 4,
        track: false,
        pin: { size: 80 },
      });
      const polyline = curved.map((point) => frame.screen(point));
      expect(distanceToPolyline(pinTip(calls), polyline)).toBeLessThan(1e-3);
    }
  });
});

describe('arrival path parameterization', () => {
  test('pin and train share the same arc-length parameterization', () => {
    const pinFrame = makeFrame(1.6);
    drawArrival(pinFrame.frame, {
      points: curved,
      start: 0,
      duration: 4,
      track: false,
      pin: { size: 80 },
    });
    const trainFrame = makeFrame(1.6);
    drawArrival(trainFrame.frame, { points: curved, start: 0, duration: 4, track: false });
    const tip = pinTip(pinFrame.calls);
    const at = trainPosition(trainFrame.calls);
    expect(tip[0]).toBeCloseTo(at[0], 6);
    expect(tip[1]).toBeCloseTo(at[1], 6);
  });

  test('stopBefore stops the train an exact screen distance short of the station', () => {
    for (const cam of [camera, { ...camera, rotation: 0.6 }]) {
      const { frame, calls } = makeFrame(4, {}, cam);
      drawArrival(frame, { points: curved, start: 0, duration: 4, stopBefore: 120 });
      const polyline = curved.map((point) => frame.screen(point));
      const total = cumulativeLengths(polyline).total;
      const expected = samplePath(polyline, (total - 120) / total)!.at;
      const at = trainPosition(calls);
      expect(at[0]).toBeCloseTo(expected[0], 3);
      expect(at[1]).toBeCloseTo(expected[1], 3);
    }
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
