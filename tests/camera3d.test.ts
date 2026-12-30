import { describe, expect, test } from 'bun:test';

import {
  type Camera3D,
  camera3DKeyframes,
  createCamera3D,
  fitCamera3DBounds,
  Frame,
  identityCamera3D,
  lerpCamera3D,
  locationScale3D,
  lonLatToWorld,
  project3D,
  projectLocation3D,
  projectScale3D,
  renderFrame,
  resolveCamera3DTimedKeys,
  video,
  worldToLonLat,
} from '@video/renderer';

import { createMockCtx } from './helpers/mock-ctx.ts';

const viewport = { width: 1920, height: 1080 };
const seoul: [number, number] = [126.98, 37.55];
const base: Camera3D = createCamera3D({
  lon: seoul[0],
  lat: seoul[1],
  zoom: 2,
  pitch: 0,
  heading: 0,
  fov: 45,
});

describe('project3D target and scale', () => {
  test('target projects to the viewport center', () => {
    const projected = projectLocation3D(seoul, 0, base, viewport);
    expect(projected.visible).toBe(true);
    expect(projected.x).toBeCloseTo(viewport.width / 2, 6);
    expect(projected.y).toBeCloseTo(viewport.height / 2, 6);
  });

  test('top-down scale equals zoom at the target plane', () => {
    const [tx, ty] = lonLatToWorld(seoul);
    const east = project3D([tx + 50, ty, 0], base, viewport);
    expect(east.x - viewport.width / 2).toBeCloseTo(50 * base.zoom, 6);
    expect(east.y).toBeCloseTo(viewport.height / 2, 6);
    const north = project3D([tx, ty - 50, 0], base, viewport);
    expect(north.y - viewport.height / 2).toBeCloseTo(-50 * base.zoom, 6);
  });
});

describe('project3D orientation', () => {
  test('heading rotates the view clockwise', () => {
    const camera = { ...base, heading: 90 };
    const [tx, ty] = lonLatToWorld(seoul);
    const north = project3D([tx, ty - 80, 0], camera, viewport);
    expect(north.x).toBeLessThan(viewport.width / 2);
    const east = project3D([tx + 80, ty, 0], camera, viewport);
    expect(east.y).toBeLessThan(viewport.height / 2);
  });

  test('pitch compresses the ground and raises elevated points', () => {
    const tilted = { ...base, pitch: 60 };
    const [tx, ty] = lonLatToWorld(seoul);
    const flatNorth = project3D([tx, ty - 80, 0], base, viewport);
    const tiltNorth = project3D([tx, ty - 80, 0], tilted, viewport);
    expect(tiltNorth.y).toBeLessThan(viewport.height / 2);
    expect(viewport.height / 2 - tiltNorth.y).toBeLessThan(viewport.height / 2 - flatNorth.y);
    const ground = projectLocation3D(seoul, 0, tilted, viewport);
    const raised = projectLocation3D(seoul, 1500, tilted, viewport);
    expect(raised.y).toBeLessThan(ground.y);
  });
});

describe('project3D depth', () => {
  test('depth increases with distance and points behind the camera are hidden', () => {
    const [tx, ty] = lonLatToWorld(seoul);
    const tilted = { ...base, pitch: 60 };
    const near = project3D([tx, ty, 0], tilted, viewport);
    const far = project3D([tx, ty - 200, 0], tilted, viewport);
    expect(far.depth).toBeGreaterThan(near.depth);
    const steep = { ...base, pitch: 85, zoom: 1 };
    const behind = project3D([tx, ty + 3000, 0], steep, viewport);
    expect(behind.visible).toBe(false);
    expect(Number.isNaN(behind.x)).toBe(true);
  });
});

describe('project3D scale by depth', () => {
  test('scale is relative to the target plane and grows nearer the camera', () => {
    const [tx, ty] = lonLatToWorld(seoul);
    expect(projectScale3D([tx, ty, 0], base, viewport)).toBeCloseTo(base.zoom, 6);
    expect(locationScale3D(seoul, 0, base, viewport)).toBeCloseTo(1, 6);
    const tilted = { ...base, pitch: 60 };
    const south = locationScale3D([126.98, 37.45], 0, tilted, viewport);
    const north = locationScale3D([126.98, 37.65], 0, tilted, viewport);
    expect(south).toBeGreaterThan(1);
    expect(north).toBeLessThan(1);
    expect(locationScale3D(seoul, 1500, tilted, viewport)).toBeGreaterThan(1);
  });

  test('scale is zero behind the camera', () => {
    const [tx, ty] = lonLatToWorld(seoul);
    const steep = { ...base, pitch: 85, zoom: 1 };
    expect(project3D([tx, ty + 3000, 0], steep, viewport).visible).toBe(false);
    expect(projectScale3D([tx, ty + 3000, 0], steep, viewport)).toBe(0);
  });
});

describe('camera3DKeyframes interpolation', () => {
  test('interpolates partial keys, zoom geometrically, and clamps endpoints', () => {
    const frames = [
      [0, { lon: 127, lat: 37.5, zoom: 4 }] as [number, Partial<Camera3D>],
      [2, { pitch: 60, zoom: 16 }, (t: number) => t] as [
        number,
        Partial<Camera3D>,
        (t: number) => number,
      ],
    ];
    const start = camera3DKeyframes(-3, frames);
    expect(start).toMatchObject({ lon: 127, lat: 37.5, zoom: 4, pitch: 0, heading: 0 });
    const end = camera3DKeyframes(9, frames);
    expect(end.zoom).toBeCloseTo(16, 8);
    expect(end.pitch).toBeCloseTo(60, 8);
    expect(end.lon).toBeCloseTo(127, 8);
    const mid = camera3DKeyframes(1, frames);
    expect(mid.zoom).toBeCloseTo(8, 8);
    expect(mid.pitch).toBeCloseTo(30, 8);
  });

  test('lerpCamera3D interpolates zoom geometrically', () => {
    const mid = lerpCamera3D(
      { ...identityCamera3D, zoom: 1 },
      { ...identityCamera3D, zoom: 9 },
      0.5,
    );
    expect(mid.zoom).toBeCloseTo(3, 10);
  });
});

describe('camera3DKeyframes bounds and markers', () => {
  test('fits a bounds keyframe and resolves marker names', () => {
    const keys = resolveCamera3DTimedKeys(
      [
        ['start', { west: 126.9, south: 37.5, east: 127.05, north: 37.6, padding: 0.1 }],
        ['tilt', { pitch: 55 }],
      ],
      { start: 0, tilt: 3 },
    );
    const start = camera3DKeyframes(0, keys, undefined, viewport);
    expect(start.pitch).toBe(0);
    const tilted = camera3DKeyframes(3, keys, undefined, viewport);
    expect(tilted.pitch).toBeCloseTo(55, 6);
    expect(() => resolveCamera3DTimedKeys([['missing', { pitch: 1 }]], {})).toThrow(
      /Timeline marker "missing"/,
    );
  });

  test('resolves relative refs and names the video context in errors', () => {
    const keys = resolveCamera3DTimedKeys(
      [[['start', 1], { pitch: 10 }], { at: ['tilt', -0.5], value: { pitch: 60 } }],
      { start: 0, tilt: 3 },
      'demo-3d',
    );
    expect(camera3DKeyframes(1, keys, undefined, viewport).pitch).toBeCloseTo(10, 6);
    expect(camera3DKeyframes(2.5, keys, undefined, viewport).pitch).toBeCloseTo(60, 6);
    expect(() =>
      resolveCamera3DTimedKeys([['missing', { pitch: 1 }]], { start: 0 }, 'demo-3d'),
    ).toThrow('Timeline marker "missing" is not defined in demo-3d (available: start)');
  });
});

describe('fitCamera3DBounds oblique', () => {
  test('keeps every corner inside the viewport at an oblique tilt', () => {
    const bounds = { west: 126.8, south: 37.45, east: 127.1, north: 37.65 };
    const camera = fitCamera3DBounds(bounds, viewport, { pitch: 55, heading: 25, padding: 0.08 });
    const corners = [
      [bounds.west, bounds.south],
      [bounds.east, bounds.south],
      [bounds.east, bounds.north],
      [bounds.west, bounds.north],
    ] as [number, number][];
    for (const corner of corners) {
      const projected = projectLocation3D(corner, 0, camera, viewport);
      expect(projected.visible).toBe(true);
      expect(projected.x).toBeGreaterThan(0);
      expect(projected.x).toBeLessThan(viewport.width);
      expect(projected.y).toBeGreaterThan(0);
      expect(projected.y).toBeLessThan(viewport.height);
    }
    expect(camera.pitch).toBe(55);
    expect(camera.heading).toBe(25);
  });
});

describe('fitCamera3DBounds top-down', () => {
  test('matches the 2D camera extent', () => {
    const bounds = { west: 126.9, south: 37.5, east: 127.0, north: 37.6 };
    const camera = fitCamera3DBounds(
      bounds,
      { width: 800, height: 600 },
      {
        pitch: 0,
        padding: 0,
      },
    );
    const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
    const offset = worldToLonLat([tx, ty]);
    const sw = lonLatToWorld([bounds.west, bounds.south]);
    const ne = lonLatToWorld([bounds.east, bounds.north]);
    const center = worldToLonLat([(sw[0] + ne[0]) / 2, (sw[1] + ne[1]) / 2]);
    expect(offset[0]).toBeCloseTo(center[0], 6);
    expect(offset[1]).toBeCloseTo(center[1], 6);
    const corner = projectLocation3D([bounds.west, bounds.south], 0, camera, {
      width: 800,
      height: 600,
    });
    expect(corner.x).toBeGreaterThan(0);
    expect(corner.x).toBeLessThan(800);
    expect(corner.y).toBeCloseTo(600, 0);
  });
});

describe('VideoSpec camera3d', () => {
  test('resolves camera3d keyframes with marker names', () => {
    const seen: Camera3D[] = [];
    const spec = video({
      duration: 4,
      markers: { tilt: 2 },
      camera3d: [
        [0, { lon: 126.98, lat: 37.55, zoom: 1, pitch: 0 }],
        ['tilt', { pitch: 60, zoom: 2 }],
      ],
      render: (f) => {
        seen.push({ ...f.camera3d });
      },
    });
    const { ctx } = createMockCtx();
    renderFrame(spec, ctx, 0);
    renderFrame(spec, ctx, 2);
    expect(seen[0]!.pitch).toBe(0);
    expect(seen[1]!.pitch).toBeCloseTo(60, 6);
    expect(seen[1]!.zoom).toBeCloseTo(2, 6);
  });
});

describe('Frame 3D camera methods', () => {
  test('camera3dAt, screen3d, toScreen3d, and withCamera3d work on Frame', () => {
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, {
      width: 1920,
      height: 1080,
      time: 1.5,
      markers: { tilt: 1 },
      camera3d: { ...base },
    });
    frame.camera3dAt([
      ['tilt', { pitch: 0 }],
      [2.5, { pitch: 50 }],
    ]);
    const camera = frame.camera3dAt([['tilt', { pitch: 50 }]]);
    expect(camera.pitch).toBeGreaterThan(0);
    const screen = frame.screen3d(seoul, 0);
    expect(screen.x).toBeCloseTo(960, 6);
    const world = lonLatToWorld(seoul);
    const projected = frame.toScreen3d([world[0], world[1], 0]);
    expect(projected.x).toBeCloseTo(960, 6);
    frame.withCamera3d({ ...base, heading: 45 }, () => {
      expect(frame.camera3d.heading).toBe(45);
      expect(frame.screen3d(seoul, 0).x).toBeCloseTo(960, 6);
    });
    expect(frame.camera3d.heading).toBe(0);
  });

  test('scale3d and toScale3d report the projected scale at an anchor', () => {
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 1920, height: 1080, time: 0, camera3d: { ...base } });
    const [wx, wy] = lonLatToWorld(seoul);
    expect(frame.scale3d(seoul, 0)).toBeCloseTo(1, 6);
    expect(frame.toScale3d([wx, wy, 0])).toBeCloseTo(base.zoom, 6);
  });
});
