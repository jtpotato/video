import { describe, expect, test } from 'bun:test';

import {
  type Camera,
  Frame,
  journeyCamera,
  type JourneyLeg,
  resolveMarkerTime,
  timeline,
  video,
} from '@video/renderer';
import {
  captureFrame,
  captureScene,
  createMockContext,
  describeScene,
  drawnTexts,
  frameAt,
  isSceneDefinition,
  pinTip,
  resolveScene,
  sceneCameraAt,
} from '@video/renderer/testing';

function textVideo(label = 'Hello') {
  return video({
    name: 'testing',
    width: 320,
    height: 180,
    duration: 2,
    render: (f) => {
      f.clear('#000000');
      f.circle([f.width / 2, f.height / 2], 10, '#58d5ff');
      f.text(label, 20, 40, 24);
    },
  });
}

describe('createMockContext()', () => {
  test('records calls, property writes, and last property values', () => {
    const mock = createMockContext();
    mock.ctx.fillStyle = '#ff0000';
    mock.ctx.fillRect(1, 2, 3, 4);
    expect(mock.calls).toEqual([{ name: 'fillRect', args: [1, 2, 3, 4] }]);
    expect(mock.writes).toEqual([{ name: 'fillStyle', value: '#ff0000' }]);
    expect(mock.props.fillStyle).toBe('#ff0000');
    expect(mock.ctx.globalAlpha).toBe(1);
  });

  test('supports a custom measureText estimator', () => {
    const mock = createMockContext({ measureText: (text) => text.length * 5 });
    expect(mock.ctx.measureText('abcd').width).toBe(20);
  });
});

describe('captureFrame()', () => {
  test('renders through a mock context and returns calls, texts, and the frame', () => {
    const capture = captureFrame(textVideo(), 1);
    expect(capture.frame).toBeInstanceOf(Frame);
    expect(capture.frame.time).toBe(1);
    expect(capture.frame.size).toEqual({ width: 320, height: 180 });
    expect(capture.calls.some((call) => call.name === 'fillRect')).toBe(true);
    expect(capture.texts).toEqual(['Hello']);
    expect(capture.text).toBe('Hello');
    expect(capture.writes.some((write) => write.name === 'fillStyle')).toBe(true);
  });

  test('is deterministic across captures and accepts the record option', () => {
    const first = captureFrame(textVideo(), 0.5);
    const second = captureFrame(textVideo(), 0.5, { record: true });
    expect(second.calls).toEqual(first.calls);
    expect(second.writes).toEqual(first.writes);
  });
});

describe('captureScene()', () => {
  test('resolves a lazy definition with data overrides and captures a frame', async () => {
    let loads = 0;
    const definition = {
      kind: 'scene' as const,
      name: 'lazy',
      data: {
        label: () => {
          loads++;
          return 'Loaded';
        },
      },
      build: ({ label }: { label: string }) => textVideo(label),
    };
    const capture = await captureScene(definition, 0, { data: { label: 'Fixture' } });
    expect(loads).toBe(0);
    expect(capture.texts).toEqual(['Fixture']);
    const resolved = await captureScene(definition, 0);
    expect(resolved.texts).toEqual(['Loaded']);
    expect(loads).toBe(1);
  });

  test('captures plain video specs', async () => {
    const capture = await captureScene(textVideo('Plain'), 0);
    expect(capture.texts).toEqual(['Plain']);
  });
});

describe('frameAt() — key arrays and JourneyCamera', () => {
  test('resolves numeric and marker-named key arrays', () => {
    const cues = timeline({ arrive: 2 });
    const videoWithKeys = video({
      duration: 4,
      markers: cues,
      camera: [
        [0, { x: 0, y: 0, zoom: 1 }],
        ['arrive', { x: 100, y: 0, zoom: 2 }],
      ],
      render: () => {},
    });
    expect(frameAt(videoWithKeys, 1).camera.x).toBeCloseTo(50, 5);
    expect(frameAt(videoWithKeys, 2).camera.x).toBe(100);
    expect(frameAt(videoWithKeys, 2).camera.zoom).toBe(2);
  });

  test('uses JourneyCamera.at for callable cameras with at()', () => {
    const cues = timeline({ arrive: 2 });
    const leg: JourneyLeg = {
      mode: 'rail',
      points: [
        [127, 37.5],
        [127.2, 37.6],
      ],
      start: 0,
      duration: 2,
    };
    const camera = journeyCamera([leg], { span: 12, markers: cues });
    const spec = video({ duration: 4, markers: cues, camera, render: () => {} });
    const expected = camera.at(1, { width: spec.width, height: spec.height }, cues);
    expect(frameAt(spec, 1).camera).toEqual(expected);
  });
});

describe('frameAt() — camera functions', () => {
  test('evaluates arbitrary camera functions on the constructed frame', () => {
    const cues = timeline({ arrive: 2 });
    const camera = (frame: Frame): Camera => ({
      x: frame.time * 10,
      y: resolveMarkerTime('arrive', frame.markers),
      zoom: 1,
      rotation: 0,
    });
    const spec = video({ duration: 4, markers: cues, camera, render: () => {} });
    const frame = frameAt(spec, 1.5);
    expect(frame.camera).toEqual({ x: 15, y: 2, zoom: 1, rotation: 0 });
  });

  test('accepts a caller-provided Canvas2D context', () => {
    const mock = createMockContext();
    const frame = frameAt(textVideo(), 1, mock.ctx);
    expect(frame.ctx).toBe(mock.ctx);
  });
});

describe('sceneCameraAt()', () => {
  test('resolves key arrays with a viewport override', () => {
    const spec = video({
      duration: 2,
      camera: [[0, [0, 0, 10, 10, 0.1]]],
      render: () => {},
    });
    const small = sceneCameraAt(spec, 0, { width: 100, height: 100 });
    const wide = sceneCameraAt(spec, 0, { width: 400, height: 400 });
    expect(small).toBeDefined();
    expect(wide).toBeDefined();
    expect(wide!.zoom).toBeGreaterThan(small!.zoom);
  });

  test('resolves JourneyCamera and arbitrary camera functions', () => {
    const cues = timeline({ arrive: 2 });
    const leg: JourneyLeg = {
      mode: 'rail',
      points: [
        [127, 37.5],
        [127.2, 37.6],
      ],
      start: 0,
      duration: 2,
    };
    const camera = journeyCamera([leg], { span: 12, markers: cues });
    const journeySpec = video({ duration: 4, markers: cues, camera, render: () => {} });
    const viewport = { width: 640, height: 360 };
    expect(sceneCameraAt(journeySpec, 1, viewport)).toEqual(camera.at(1, viewport, cues));

    const arbitrary = (frame: Frame): Camera => ({
      x: frame.time * 2,
      y: 0,
      zoom: 1,
      rotation: 0,
    });
    const functionSpec = video({ duration: 4, camera: arbitrary, render: () => {} });
    expect(sceneCameraAt(functionSpec, 3)).toEqual({ x: 6, y: 0, zoom: 1, rotation: 0 });
    expect(sceneCameraAt(video({ duration: 1, render: () => {} }), 0)).toBeUndefined();
  });
});

describe('drawnTexts() and pinTip()', () => {
  test('extracts fillText and strokeText strings', () => {
    const calls = [
      { name: 'fillRect', args: [0, 0, 1, 1] },
      { name: 'fillText', args: ['Seoul', 10, 20] },
      { name: 'strokeText', args: ['Busan', 30, 40] },
    ];
    expect(drawnTexts(calls)).toEqual(['Seoul', 'Busan']);
  });

  test('finds the pin tip before the pin curve and throws when absent', () => {
    const calls = [
      { name: 'fillRect', args: [0, 0, 1, 1] },
      { name: 'moveTo', args: [10, 20] },
      { name: 'bezierCurveTo', args: [1, 2, 3, 4, 5, 6] },
    ];
    expect(pinTip(calls)).toEqual([10, 20]);
    expect(() => pinTip([{ name: 'fillRect', args: [] }])).toThrow('Pin tip not found');
    expect(() => pinTip([{ name: 'bezierCurveTo', args: [] }])).toThrow(
      'Pin tip not found: no moveTo call precedes the pin curve',
    );
  });
});

describe('scene helper re-exports', () => {
  test('re-exports describeScene, isSceneDefinition, and resolveScene', async () => {
    const definition = {
      kind: 'scene' as const,
      name: 'reexport',
      data: { n: () => 1 },
      build: () => video({ name: 'reexport-video', duration: 1, render: () => {} }),
    };
    expect(isSceneDefinition(definition)).toBe(true);
    expect(describeScene(definition)).toEqual({
      name: 'reexport',
      lazy: true,
      dataKeys: ['n'],
    });
    expect((await resolveScene(definition)).name).toBe('reexport-video');
  });
});
