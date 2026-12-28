import { describe, expect, test } from 'bun:test';

import {
  cameraKeyframes,
  Frame,
  linear,
  locationToScreen,
  renderFrame,
  scene,
  sequence,
  video,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

function makeFrame(
  time = 0,
  markers: Record<string, number> = {},
): {
  frame: Frame;
  calls: { name: string; args: unknown[] }[];
} {
  const { ctx, calls } = createMockCtx();
  return { frame: new Frame(ctx, { width: 100, height: 100, time, markers }), calls };
}

describe('video() factory', () => {
  test('fills 1080p60 defaults and keeps explicit overrides', () => {
    const spec = video({ duration: 8, render: () => {} });
    expect(spec.name).toBe('video');
    expect(spec.width).toBe(1920);
    expect(spec.height).toBe(1080);
    expect(spec.fps).toBe(60);
    expect(spec.duration).toBe(8);

    const wide = video({
      name: 'custom',
      width: 640,
      height: 360,
      fps: 30,
      duration: 2,
      render: () => {},
    });
    expect([wide.name, wide.width, wide.height, wide.fps]).toEqual(['custom', 640, 360, 30]);
  });
});

describe('compact styles', () => {
  test('bare colors, rect tuples, and width alias draw expected canvas calls', () => {
    const { frame, calls } = makeFrame();
    frame.rect([10, 20, 30, 40], '#ff0000');
    expect(calls.find((c) => c.name === 'fillRect')?.args).toEqual([10, 20, 30, 40]);
    expect(frame.ctx.fillStyle).toBe('#ff0000');

    calls.length = 0;
    frame.line([0, 0], [50, 0], { stroke: '#00ff00', width: 4 });
    expect(frame.ctx.strokeStyle).toBe('#00ff00');
    expect(frame.ctx.lineWidth).toBe(4);
    expect(calls.some((c) => c.name === 'stroke')).toBe(true);

    calls.length = 0;
    frame.circle([10, 10], 5, '#0000ff');
    expect(frame.ctx.fillStyle).toBe('#0000ff');
    expect(calls.some((c) => c.name === 'arc')).toBe(true);
  });

  test('text accepts a bare size, short aliases, and outline', () => {
    const { frame } = makeFrame();
    frame.text('Big', 10, 20, 72);
    expect(frame.ctx.font).toBe('500 72px "Noto Sans", "Noto Sans KR", sans-serif');

    frame.text('Styled', 10, 20, {
      size: 32,
      font: 'monospace',
      weight: 700,
      outline: 6,
      color: '#abc',
    });
    expect(frame.ctx.font).toBe('700 32px monospace');
    expect(frame.ctx.strokeStyle).toBe(frame.theme.background);
    expect(frame.ctx.lineWidth).toBe(6);
    expect(frame.measureText('Styled', { size: 32 })).toBeGreaterThan(0);
  });
});

describe('frame-bound animation', () => {
  const markers = { cue: 2 };

  test('tween, stagger, fade and pulse resolve marker names', () => {
    const frame = makeFrame(3, markers).frame;
    expect(frame.tween('cue', 2, linear)).toBeCloseTo(0.5);
    expect(frame.stagger(1, 'cue', 1, 2)).toBeCloseTo(0);
    expect(frame.fade('cue', 5, 2)).toBeCloseTo(0.875);
    expect(frame.pulse(2, 1)).toBeCloseTo(0);
    expect(frame.at('cue')).toBe(2);
  });
});

describe('compact scene windows', () => {
  test('tuple windows and scene overloads respect fades and marker names', () => {
    const order: string[] = [];
    const draw = sequence(
      () => order.push('base'),
      [0, 2, () => order.push('first'), [0, 0]],
      ['cue', () => order.push('second')],
      scene(0.5, 3, () => order.push('third')),
      scene({ in: 1, fadeIn: 0 }, () => order.push('fourth')),
    );
    const { frame: at1 } = makeFrame(1, { cue: 2 });
    draw(at1);
    expect(order).toEqual(['base', 'first', 'third', 'fourth']);

    order.length = 0;
    const { frame: at25 } = makeFrame(2.5, { cue: 2 });
    draw(at25);
    expect(order).toEqual(['base', 'second', 'third', 'fourth']);
  });
});

describe('frame-bound map helpers', () => {
  test('screen, route, marker and callout delegate with the frame camera', () => {
    const camera = { x: 960, y: 540, zoom: 2, rotation: 0 };
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 1920, height: 1080, time: 0, camera });
    expect(frame.screen([0, 0])).toEqual(locationToScreen([0, 0], frame));

    const routeFrame = makeFrame();
    routeFrame.frame.route(
      [
        [0, 0],
        [10, 0],
      ],
      { progress: 0.5, head: true },
    );
    expect(routeFrame.calls.filter((c) => c.name === 'stroke')).toHaveLength(3);

    const markerFrame = makeFrame();
    expect(markerFrame.frame.marker([0, 0], 'Origin')).toEqual(
      locationToScreen([0, 0], markerFrame.frame),
    );
    expect(markerFrame.calls.filter((c) => c.name === 'fillText')).toHaveLength(1);

    const calloutFrame = makeFrame();
    calloutFrame.frame.callout([500, 400], 'Hello', { offset: [0, -100] });
    expect(calloutFrame.calls.some((c) => c.name === 'quadraticCurveTo')).toBe(true);

    const pinFrame = makeFrame();
    expect(pinFrame.frame.pin([0, 0], 'Origin')).toEqual(locationToScreen([0, 0], pinFrame.frame));
    expect(pinFrame.calls.filter((c) => c.name === 'fillText')).toHaveLength(1);
  });
});

describe('compact camera keys', () => {
  test('tuple keys with bbox tuples and bounds objects resolve at the right viewport', () => {
    const world = cameraKeyframes(
      5,
      [
        [0, [-170, -60, 170, 75, 0.04]],
        [5, { west: -15, south: 35, east: 25, north: 60, padding: 0.12 }],
      ],
      linear,
      { width: 1920, height: 1080 },
    );
    expect(world.x).toBeGreaterThan(0);
    expect(world.zoom).toBeGreaterThan(1);
  });

  test('partial camera keyframes accumulate previous fields', () => {
    const cam = cameraKeyframes(
      2,
      [
        [0, { x: 10, zoom: 2 }],
        [2, { y: 20 }],
      ],
      linear,
    );
    expect(cam).toEqual({ x: 10, y: 20, zoom: 2, rotation: 0 });
  });
});

test('dynamic camera functions are evaluated per frame', () => {
  const seen: number[] = [];
  const spec = video({
    duration: 2,
    camera: (f) => ({ x: f.time * 10, y: 0, zoom: 1 + f.time, rotation: 0 }),
    render: (f) => {
      seen.push(f.camera.x);
    },
  });
  const { ctx } = createMockCtx();
  renderFrame(spec, ctx, 1.5);
  expect(seen).toEqual([15]);
});

test('peakMarker projects a lon/lat location and returns its screen position', () => {
  const { ctx, calls } = createMockCtx();
  const camera = { x: 960, y: 540, zoom: 2, rotation: 0 };
  const frame = new Frame(ctx, { width: 100, height: 100, time: 0, camera });
  const at = frame.peakMarker([0, 0]);
  expect(at).toEqual(locationToScreen([0, 0], frame));
  expect(calls.some((call) => call.name === 'arc')).toBe(true);
});
