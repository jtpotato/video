import { describe, expect, test } from 'bun:test';

import {
  type CameraKey,
  cameraKeyframes,
  type Frame,
  journeyCamera,
  journeyLayer,
  LAYER_TIMING,
  type MarkerSource,
  renderFrame,
  sequence,
  type TimedLayer,
  timeline,
  video,
  type VideoSpec,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const points: [number, number][] = [
  [127.08, 37.67],
  [127.1, 37.669],
];

function timedLayer(name: string, end: number): TimedLayer & ((frame: Frame) => void) {
  const draw = (() => {}) as TimedLayer & ((frame: Frame) => void);
  Object.defineProperty(draw, LAYER_TIMING, {
    value: { name, end: () => end },
    enumerable: false,
  });
  return draw;
}

function timedMarkerLayer(name: string, marker: string): TimedLayer & ((frame: Frame) => void) {
  const draw = (() => {}) as TimedLayer & ((frame: Frame) => void);
  Object.defineProperty(draw, LAYER_TIMING, {
    value: {
      name,
      end: (markers: MarkerSource) => {
        const value = (markers as Record<string, number>)[marker];
        if (value === undefined) {
          throw new Error(`Timeline marker "${marker}" is not defined`);
        }
        return value;
      },
    },
    enumerable: false,
  });
  return draw;
}

describe('video() duration references', () => {
  test('accepts numeric durations and duration references', () => {
    const cues = timeline({ arrive: 6.55 });
    expect(video({ duration: 7.95, markers: cues, render: () => {} }).duration).toBe(7.95);
    expect(video({ duration: 'arrive', markers: cues, render: () => {} }).duration).toBe(6.55);
    expect(video({ duration: ['arrive', 0.8], markers: cues, render: () => {} }).duration).toBe(
      7.35,
    );
    expect(
      video({ duration: cues.end(0.8), markers: cues, render: () => {} }).duration,
    ).toBeCloseTo(7.35);
  });

  test('resolves chained timelines and relative durations against the named marker', () => {
    const chained = timeline({ arrive: 6.55, outro: ['arrive', 1.4] });
    expect(video({ duration: chained.end(0.8), markers: chained, render: () => {} }).duration).toBe(
      8.75,
    );
    expect(video({ duration: ['outro', 0.8], markers: chained, render: () => {} }).duration).toBe(
      8.75,
    );
    expect(() => video({ duration: ['arrive', 0.8], markers: chained, render: () => {} })).toThrow(
      'Marker "outro" at 7.95s is after video duration 7.35s in video',
    );
  });
});

describe('video() derived duration', () => {
  test('derives omitted duration from timeline.end() or the latest marker', () => {
    const cues = timeline({ arrive: 6.55 });
    expect(video({ markers: cues, render: () => {} }).duration).toBe(6.55);
    expect(video({ markers: { a: 1, b: 4 }, render: () => {} }).duration).toBe(4);
    expect(video({ markers: { late: 4, early: 1 }, render: () => {} }).duration).toBe(4);
  });

  test('requires a duration when no markers are given', () => {
    expect(() => video({ render: () => {} })).toThrow(
      'video() needs a duration: pass duration or timeline() markers',
    );
    expect(() => video({ markers: {}, render: () => {} })).toThrow(
      'video() needs a duration: pass duration or timeline() markers',
    );
    expect(() => video({ markers: timeline({}), render: () => {} })).toThrow(
      'video() duration must be a positive number of seconds, got 0',
    );
  });

  test('rejects non-positive and non-finite durations with the video name context', () => {
    expect(() => video({ duration: 0, render: () => {} })).toThrow(
      'video() duration must be a positive number of seconds, got 0',
    );
    expect(() => video({ duration: Number.NaN, render: () => {} })).toThrow(
      'video() duration must be a positive number of seconds, got NaN',
    );
    expect(() =>
      video({
        name: 'demo',
        duration: 'missing',
        markers: { arrive: 1 } as Record<string, number>,
        render: () => {},
      }),
    ).toThrow('Timeline marker "missing" is not defined in demo (available: arrive)');
  });
});

describe('video() marker validation', () => {
  test('rejects non-finite, non-number, negative, and post-duration markers', () => {
    expect(() =>
      video({
        duration: 2,
        markers: { bad: 'x' as unknown as number },
        render: () => {},
      }),
    ).toThrow('video() marker "bad" must be a finite number of seconds, got x');
    expect(() => video({ duration: 2, markers: { bad: Number.NaN }, render: () => {} })).toThrow(
      'video() marker "bad" must be a finite number of seconds, got NaN',
    );
    expect(() =>
      video({ name: 'demo', duration: 2, markers: { early: -1 }, render: () => {} }),
    ).toThrow('video() marker "early" at -1s is before 0s in demo');
    expect(() =>
      video({ name: 'demo', duration: 2, markers: { late: 3 }, render: () => {} }),
    ).toThrow(
      'Marker "late" at 3s is after video duration 2s in demo; extend duration (for example duration: cues.end(tail))',
    );
  });

  test('allows a marker exactly at the duration', () => {
    expect(() => video({ duration: 2, markers: { arrive: 2 }, render: () => {} })).not.toThrow();
  });
});

describe('video() dimensions', () => {
  test('rejects invalid dimensions and fps', () => {
    expect(() => video({ duration: 1, width: 0, render: () => {} })).toThrow(
      'video() width must be a positive integer',
    );
    expect(() => video({ duration: 1, height: 1.5, render: () => {} })).toThrow(
      'video() height must be a positive integer',
    );
    expect(() => video({ duration: 1, fps: 0, render: () => {} })).toThrow(
      'video() fps must be a positive finite number',
    );
  });
});

describe('video() camera key validation', () => {
  test('rejects unknown 2D and 3D camera markers at construction with video context', () => {
    expect(() =>
      video({
        name: 'broken-camera',
        duration: 2,
        markers: { start: 0 } as Record<string, number>,
        camera: [['missing', { x: 0 }]],
        render: () => {},
      }),
    ).toThrow('Timeline marker "missing" is not defined in broken-camera (available: start)');
    expect(() =>
      video({
        name: 'broken-3d',
        duration: 2,
        markers: { start: 0 } as Record<string, number>,
        camera3d: [['missing', { pitch: 1 }]],
        render: () => {},
      }),
    ).toThrow('Timeline marker "missing" is not defined in broken-3d (available: start)');
  });
});

describe('video() camera key normalisation', () => {
  test('normalises camera and camera3d timed keys to numeric times', () => {
    const cues = timeline({ start: 1, zoomed: 3 });
    const spec = video({
      duration: 5,
      markers: cues,
      camera: [
        ['start', { x: 0, y: 0, zoom: 1 }],
        ['zoomed', { x: 100, zoom: 4 }],
      ],
      camera3d: [
        [0, { lon: 127, lat: 37 }],
        ['zoomed', { pitch: 60 }],
      ],
      render: () => {},
    });
    expect(spec.camera).toEqual([
      [1, { x: 0, y: 0, zoom: 1 }, undefined],
      [3, { x: 100, zoom: 4 }, undefined],
    ]);
    expect(spec.camera3d).toEqual([
      [0, { lon: 127, lat: 37 }, undefined],
      [3, { pitch: 60 }, undefined],
    ]);
  });
});

describe('renderFrame timed camera keys', () => {
  test('resolves timed keys on a manually built VideoSpec', () => {
    const seen: number[] = [];
    const spec: VideoSpec = {
      name: 'raw',
      width: 1920,
      height: 1080,
      fps: 60,
      duration: 4,
      markers: { start: 1 },
      camera: [['start', { x: 10, zoom: 2 }]] as unknown as CameraKey[],
      render: (f) => {
        seen.push(f.camera.x);
      },
    };
    const { ctx } = createMockCtx();
    renderFrame(spec, ctx, 1);
    expect(seen).toEqual([10]);
    expect(cameraKeyframes(1, spec.camera as CameraKey[]).zoom).toBe(2);
  });
});

describe('video() scene window validation', () => {
  test('validates scene windows and relative refs with the video name', () => {
    const cues = timeline({ start: 0.5, finish: 1.5 });
    expect(() =>
      video({
        duration: 3,
        markers: cues,
        render: [
          ['start', () => {}],
          [['start', 0.5], ['finish', -0.25], () => {}],
        ],
      }),
    ).not.toThrow();
    expect(() =>
      video({
        name: 'windows',
        duration: 3,
        markers: cues,
        render: [['missing', () => {}]],
      }),
    ).toThrow('Timeline marker "missing" is not defined in windows (available: start, finish)');
    expect(() =>
      video({
        name: 'window-seq',
        duration: 3,
        markers: cues,
        render: [sequence([['missing', () => {}]])],
      }),
    ).toThrow('Timeline marker "missing" is not defined in window-seq (available: start, finish)');
  });
});

describe('video() timed layer validation', () => {
  test('rejects a direct LAYER_TIMING layer ending after the duration', () => {
    const layer = timedLayer('overlay', 5);
    expect(() => video({ name: 'demo', duration: 4, render: layer })).toThrow(
      'overlay ends at 5s, after video duration 4s in demo',
    );
    expect(() => video({ duration: 5, render: layer })).not.toThrow();
  });

  test('walks sequence() results for LAYER_TIMING layers', () => {
    const layer = timedLayer('overlay', 5);
    expect(() => video({ name: 'demo', duration: 4, render: sequence(layer) })).toThrow(
      'overlay ends at 5s, after video duration 4s in demo',
    );
  });

  test('surfaces unknown marker names in layer timing metadata', () => {
    const layer = timedMarkerLayer('overlay', 'missing');
    expect(() =>
      video({
        duration: 4,
        markers: { start: 0 } as Record<string, number>,
        render: layer,
      }),
    ).toThrow('Timeline marker "missing" is not defined');
  });
});

describe('video() journey timing validation', () => {
  test('rejects journeys ending after the duration, including inside sequence()', () => {
    const trip = { legs: [{ mode: 'walk' as const, points, start: 0, duration: 5 }] };
    expect(() => video({ name: 'demo', duration: 4, render: journeyLayer(trip) })).toThrow(
      'journey ends at 5s, after video duration 4s in demo',
    );
    expect(() =>
      video({ name: 'demo', duration: 4, render: sequence([journeyLayer(trip)]) }),
    ).toThrow('journey ends at 5s, after video duration 4s in demo');
    expect(() => video({ duration: 5, render: journeyLayer(trip) })).not.toThrow();
  });

  test('surfaces journey start/end marker names at construction', () => {
    const layer = journeyLayer({
      legs: [{ mode: 'walk', points, start: 'missing', duration: 1 }],
    });
    expect(() =>
      video({
        duration: 4,
        markers: { start: 0 } as Record<string, number>,
        render: layer,
      }),
    ).toThrow('Timeline marker "missing" is not defined (available: start)');
  });

  test('validates journey follow-cameras used as the video camera', () => {
    const camera = journeyCamera({
      legs: [{ mode: 'walk', points, start: 0, duration: 5 }],
    });
    expect(() => video({ name: 'demo', duration: 4, camera, render: () => {} })).toThrow(
      'journey ends at 5s, after video duration 4s in demo',
    );
    expect(() => video({ duration: 5, camera, render: () => {} })).not.toThrow();
  });
});
