import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  cameraKeyframes,
  Frame,
  linear,
  locationToScreen,
  lonLatToWorld,
  renderFrame,
  scene,
  sequence,
  type Vec2,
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

describe('Frame.clear alpha semantics', () => {
  test('top-level clear resets globalAlpha while clear inside withAlpha paints at the current alpha', () => {
    const { ctx, writes } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
    frame.clear('#ff0000');
    expect(writes).toContainEqual({ name: 'globalAlpha', value: 1 });
    writes.length = 0;
    frame.withAlpha(0.5, () => frame.clear('#00ff00'));
    const alphaWrites = writes.filter((write) => write.name === 'globalAlpha');
    expect(alphaWrites).toEqual([{ name: 'globalAlpha', value: 0.5 }]);
  });

  test('clear inside withAlpha blends on a real canvas', () => {
    const canvas = createCanvas(10, 10);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const frame = new Frame(ctx, { width: 10, height: 10, time: 0 });
    frame.clear('#000000');
    frame.withAlpha(0.5, () => frame.clear('#ffffff'));
    const pixel = ctx.getImageData(5, 5, 1, 1).data;
    expect(pixel[0]).toBeGreaterThan(100);
    expect(pixel[0]).toBeLessThan(160);
    frame.clear('#ffffff');
    expect(ctx.getImageData(5, 5, 1, 1).data[0]).toBe(255);
  });
});

describe('Frame.worldRect', () => {
  test('projects NW/NE/SE/SW corners through the camera as a screen-space polygon', () => {
    const { ctx } = createMockCtx();
    const camera = { x: 2048, y: 2048, zoom: 2, rotation: 0.3 };
    const frame = new Frame(ctx, { width: 400, height: 300, time: 0, camera });
    const calls: { rings: Vec2[][]; style: unknown }[] = [];
    const original = frame.polygon.bind(frame);
    frame.polygon = (rings, style) => {
      calls.push({ rings, style });
      original(rings, style);
    };
    const bounds = { west: 10, south: 20, east: 30, north: 40 };
    frame.worldRect(bounds, { fill: '#ff0000' });
    expect(calls[0]?.rings).toEqual([
      [
        frame.screen([10, 40]),
        frame.screen([30, 40]),
        frame.screen([30, 20]),
        frame.screen([10, 20]),
      ],
    ]);
    expect(calls[0]?.style).toEqual({ fill: '#ff0000' });
    frame.worldRect([10, 20, 30, 40]);
    expect(calls[1]?.rings).toEqual(calls[0]?.rings);
  });

  test('fills the projected screen-space bounds on a real canvas', () => {
    const canvas = createCanvas(100, 100);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const frame = new Frame(ctx, {
      width: 100,
      height: 100,
      time: 0,
      camera: { x: lonLatToWorld([5, 5])[0], y: lonLatToWorld([5, 5])[1], zoom: 20, rotation: 0 },
    });
    frame.worldRect({ west: 4, south: 4, east: 6, north: 6 }, { fill: '#ff0000' });
    const pixel = ctx.getImageData(50, 50, 1, 1).data;
    expect([pixel[0], pixel[1], pixel[2]]).toEqual([255, 0, 0]);
  });
});

describe('Frame.fade and Frame.stagger overloads', () => {
  test('fade accepts RevealOptions and asymmetric options with custom easing', () => {
    const { frame } = makeFrame(2.5, { cue: 2 });
    expect(frame.fade({ in: 'cue', fadeIn: 1, ease: linear })).toBeCloseTo(0.5);
    const atOut = makeFrame(4.5, {}).frame;
    expect(atOut.fade(0, 4, { fadeIn: 1, fadeOut: 1, ease: linear })).toBeCloseTo(0.5);
    const early = makeFrame(0.5, {}).frame;
    expect(early.fade(0, 4, { fadeIn: 1, fadeOut: 2, ease: linear })).toBeCloseTo(0.5);
  });

  test('stagger accepts optional ease and an object form with marker start', () => {
    const { frame } = makeFrame(4, { cue: 2 });
    expect(frame.stagger(1, 'cue', 1, 2, linear)).toBeCloseTo(0.5);
    expect(
      frame.stagger({ index: 1, start: 'cue', step: 1, duration: 2, ease: linear }),
    ).toBeCloseTo(0.5);
    expect(frame.stagger(1, 'cue', 1, 2)).toBeCloseTo(
      frame.stagger({ index: 1, start: 'cue', step: 1, duration: 2 }),
    );
  });
});

describe('Frame credit helpers and placeLabel strings', () => {
  test('drawCredits draws collected entries once and marks them drawn', () => {
    const { frame, calls } = makeFrame();
    frame.credit({ text: 'Credit A' });
    frame.credit({ text: 'Credit A' }, { text: 'Credit B' });
    frame.drawCredits({ position: 'top-left' });
    const texts = calls
      .filter((call) => call.name === 'fillText')
      .map((call) => String(call.args[0]));
    expect(texts.join(' ')).toBe('Credit A · Credit B');
    const drawnCount = texts.length;
    expect(frame.credits).toEqual([]);
    frame.drawCredits();
    expect(calls.filter((call) => call.name === 'fillText')).toHaveLength(drawnCount);
  });

  test('placeLabel accepts a string label', () => {
    const { frame, calls } = makeFrame();
    frame.placeLabel([50, 50], 'Inline label');
    expect(calls.some((call) => call.name === 'fillText' && call.args[0] === 'Inline label')).toBe(
      true,
    );
  });
});
