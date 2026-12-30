import { describe, expect, test } from 'bun:test';

import {
  applyCamera,
  type Camera,
  cameraKeyframes,
  fitBounds,
  identityCamera,
  lerpCamera,
  linear,
  renderFrame,
  resolveCameraTimedKeys,
  screenToWorld,
  timeline,
  video,
  worldToScreen,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const camera: Camera = { x: 120, y: -40, zoom: 2.5, rotation: 0.7 };

describe('camera transforms', () => {
  test('worldToScreen and screenToWorld are inverses', () => {
    for (const point of [
      [0, 0],
      [120, -40],
      [-500, 900],
    ] as [number, number][]) {
      const screen = worldToScreen(point, camera, viewport);
      const world = screenToWorld(screen, camera, viewport);
      expect(world[0]).toBeCloseTo(point[0], 8);
      expect(world[1]).toBeCloseTo(point[1], 8);
    }
  });

  test('identity camera centers world origin', () => {
    expect(worldToScreen([0, 0], identityCamera, viewport)).toEqual([960, 540]);
  });

  test('applyCamera emits translate/rotate/scale/translate in order', () => {
    const { ctx, calls } = createMockCtx();
    applyCamera(ctx, camera, viewport);
    expect(calls.map((c) => c.name)).toEqual(['translate', 'rotate', 'scale', 'translate']);
    expect(calls[0]?.args).toEqual([960, 540]);
    expect(calls[2]?.args).toEqual([2.5, 2.5]);
    expect(calls[3]?.args).toEqual([-120, 40]);
  });
});

describe('lerpCamera and cameraKeyframes', () => {
  test('zoom interpolates geometrically', () => {
    const mid = lerpCamera({ ...identityCamera, zoom: 1 }, { ...identityCamera, zoom: 16 }, 0.5);
    expect(mid.zoom).toBeCloseTo(4, 10);
  });

  test('returns identity for empty track and clamps endpoints', () => {
    expect(cameraKeyframes(0, [])).toEqual(identityCamera);
    const frames = [
      { at: 2, value: { zoom: 4 }, ease: (t: number) => t },
      { at: 0, value: { x: 0, y: 0, zoom: 1 } },
    ];
    expect(cameraKeyframes(-5, frames)).toEqual({ x: 0, y: 0, zoom: 1, rotation: 0 });
    expect(cameraKeyframes(5, frames)).toEqual({ x: 0, y: 0, zoom: 4, rotation: 0 });
    expect(cameraKeyframes(1, frames).zoom).toBeCloseTo(2, 10);
  });

  test('partial keyframe values accumulate from previous frames', () => {
    const cameraTrack = cameraKeyframes(2, [
      { at: 0, value: { x: 10, y: 20, zoom: 2, rotation: 0.5 } },
      { at: 1, value: { x: 30 } },
      { at: 2, value: { zoom: 8 } },
    ]);
    expect(cameraTrack.x).toBe(30);
    expect(cameraTrack.y).toBe(20);
    expect(cameraTrack.zoom).toBeCloseTo(8, 10);
    expect(cameraTrack.rotation).toBe(0.5);
  });
});

describe('resolveCameraTimedKeys', () => {
  test('resolves marker names and rejects unknown markers', () => {
    const keys = resolveCameraTimedKeys(
      [
        ['start', { x: 0, y: 0, zoom: 1 }],
        { at: 'zoomed', value: { x: 100, zoom: 4 }, ease: linear },
      ],
      { start: 1, zoomed: 3 },
      'demo',
    );
    expect(cameraKeyframes(1, keys)).toEqual({ x: 0, y: 0, zoom: 1, rotation: 0 });
    expect(cameraKeyframes(3, keys)).toEqual({ x: 100, y: 0, zoom: 4, rotation: 0 });
    expect(() => resolveCameraTimedKeys([['missing', { x: 1 }]], { start: 0 }, 'demo')).toThrow(
      'Timeline marker "missing" is not defined in demo (available: start)',
    );
  });
});

describe('video camera marker keys', () => {
  test('accepts marker names from video.markers', () => {
    const cues = timeline({ start: 1, zoomed: 3 });
    const seen: Camera[] = [];
    const spec = video({
      name: 'camera-markers',
      duration: 5,
      markers: cues,
      camera: [
        ['start', { x: 0, y: 0, zoom: 1 }],
        ['zoomed', { x: 100, y: 20, zoom: 4 }],
      ],
      render: (f) => {
        seen.push({ ...f.camera });
      },
    });
    const { ctx } = createMockCtx();
    renderFrame(spec, ctx, 1);
    renderFrame(spec, ctx, 2);
    renderFrame(spec, ctx, 3);
    expect(seen[0]).toEqual({ x: 0, y: 0, zoom: 1, rotation: 0 });
    expect(seen[1]!.x).toBeCloseTo(50, 10);
    expect(seen[1]!.zoom).toBeCloseTo(2, 10);
    expect(seen[2]).toEqual({ x: 100, y: 20, zoom: 4, rotation: 0 });
  });
});

describe('video camera marker errors', () => {
  test('throws a clear error for an unknown marker at construction', () => {
    expect(() =>
      video({
        name: 'broken-camera',
        duration: 2,
        markers: { start: 0 } as Record<string, number>,
        camera: [['missing', { x: 0 }]],
        render: () => {},
      }),
    ).toThrow('Timeline marker "missing" is not defined in broken-camera (available: start)');
  });

  test('resolves relative camera keys and normalises them to numeric times', () => {
    const cues = timeline({ start: 1, zoomed: 3 });
    const spec = video({
      name: 'relative-camera',
      duration: 5,
      markers: cues,
      camera: [
        [['start', 0.5], { x: 0, y: 0, zoom: 1 }],
        { at: ['zoomed', -0.5], value: { zoom: 4 }, ease: linear },
      ],
      render: () => {},
    });
    expect(spec.camera).toEqual([
      [1.5, { x: 0, y: 0, zoom: 1 }, undefined],
      [2.5, { zoom: 4 }, linear],
    ]);
    expect(cameraKeyframes(1.5, spec.camera as Parameters<typeof cameraKeyframes>[1])).toEqual({
      x: 0,
      y: 0,
      zoom: 1,
      rotation: 0,
    });
  });
});

describe('fitBounds', () => {
  test('centers and fits with padding', () => {
    const fitted = fitBounds({ minX: 0, minY: 0, maxX: 100, maxY: 200 }, viewport, 0.1);
    expect(fitted.x).toBe(50);
    expect(fitted.y).toBe(100);
    expect(fitted.rotation).toBe(0);
    expect(fitted.zoom).toBeCloseTo((1080 * 0.8) / 200, 10);
  });
});
