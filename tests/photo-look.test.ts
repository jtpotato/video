import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  circleOfConfusion,
  drawFilmLook,
  drawFilmOptics,
  type FilmFrame,
  filmLook,
  filmOpticsNeeded,
  filmRequest,
  Frame,
  gradeFilmPixelsTo,
  lonLatToWorld,
  photoCamera3D,
  photograph,
  photoMapCamera,
  prepareFilmFrame,
  project3D,
  renderFrame,
  video,
  type VideoSpec,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';
import { depthScene, functionCameraScene, movingScene, stillScene } from './fixtures/photo-look.ts';

registerHostPlatform();

const VIEW = { width: 640, height: 360 };

const ZERO_LOOK = filmLook({
  bloomIntensity: 0,
  halationIntensity: 0,
  diffusion: 0,
  chromaticAberration: 0,
  vignette: 0,
  grain: 0,
  mtfSoftness: 0,
  cornerSoftness: 0,
  distortion: 0,
  toeLift: 0,
  subtractiveSat: 0,
  printWarmth: 0,
  gateWeave: 0,
  exposureFlicker: 0,
  logContrast: 1,
  shutterAngle: 0,
  lens: undefined,
});

function renderBytes(video: VideoSpec, time: number): Uint8ClampedArray {
  const canvas = createCanvas(video.width, video.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  renderFrame(video, ctx, time);
  return ctx.getImageData(0, 0, video.width, video.height).data;
}

function deferredBytes(video: VideoSpec, time: number): Uint8ClampedArray {
  const { width, height } = video;
  const render = createCanvas(width, height);
  const renderCtx = render.getContext('2d') as unknown as CanvasRenderingContext2D;
  renderFrame(video, renderCtx, time, { look: false });
  const bytes = render.data() as unknown as Uint8Array;
  const probe = createCanvas(1, 1);
  const probeCtx = probe.getContext('2d') as unknown as CanvasRenderingContext2D;
  const request = prepareFilmFrame(video, probeCtx, time);
  if (!request) {
    return new Uint8ClampedArray(bytes);
  }
  let source: Uint8Array | Uint8ClampedArray = bytes;
  if (filmOpticsNeeded(request, height / 1080)) {
    const work = createCanvas(width, height);
    const workCtx = work.getContext('2d') as unknown as CanvasRenderingContext2D;
    const image = workCtx.createImageData(width, height);
    image.data.set(bytes);
    workCtx.putImageData(image, 0, 0);
    drawFilmOptics(new Frame(workCtx, { width, height, time }), request);
    source = workCtx.getImageData(0, 0, width, height).data;
  }
  const out = new Uint8ClampedArray(width * height * 4);
  gradeFilmPixelsTo({ request, source, target: out, width, height });
  return out;
}

function changedPixels(a: ArrayLike<number>, b: ArrayLike<number>, threshold = 4): number {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (
      Math.abs(a[i]! - b[i]!) > threshold ||
      Math.abs(a[i + 1]! - b[i + 1]!) > threshold ||
      Math.abs(a[i + 2]! - b[i + 2]!) > threshold
    ) {
      count++;
    }
  }
  return count;
}

function expectSameBytes(a: ArrayLike<number>, b: ArrayLike<number>): void {
  expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
}

describe('photographic camera', () => {
  test('focal length and sensor height derive fov and frame both camera models', () => {
    const lens = photograph({
      eye: [0, 400, 300],
      target: [0, 0, 0],
      focal: 85,
      sensorHeight: 24,
      stop: 4,
    });
    const expectedFov = (2 * Math.atan(24 / (2 * 85)) * 180) / Math.PI;
    expect(lens.fov).toBeCloseTo(expectedFov, 6);
    expect(lens.lensRadius).toBeCloseTo(85 / 8, 6);
    expect(lens.focus).toBeCloseTo(500, 6);

    const map = photoMapCamera(lens, VIEW);
    const coverage = 2 * lens.focus * Math.tan((lens.fov * Math.PI) / 180 / 2);
    expect(map.zoom).toBeCloseTo(VIEW.height / coverage, 6);
    expect(map.x).toBeCloseTo(0, 6);
    expect(map.y).toBeCloseTo(0, 6);
    const subject = photoMapCamera(lens, VIEW, { subjectHeight: 2, fill: 0.8 });
    expect(subject.zoom).toBeCloseTo((VIEW.height * 0.8) / 2, 6);

    const camera3d = photoCamera3D(lens, VIEW);
    expect(camera3d.fov).toBeCloseTo(expectedFov, 6);
    const aimed = project3D([0, 0, 0], camera3d, VIEW);
    expect(aimed.visible).toBe(true);
    expect(aimed.x).toBeCloseTo(VIEW.width / 2, 2);
    expect(aimed.y).toBeCloseTo(VIEW.height / 2, 2);
  });

  test('depth of field grows away from focus and stops at a pinhole', () => {
    const lens = { focal: 90, sensorHeight: 24, stop: 2.8 };
    expect(circleOfConfusion(lens, 10, 10, 12)).toBeCloseTo(0, 6);
    expect(circleOfConfusion(lens, 20, 10, 12)).toBeGreaterThan(0.2);
    expect(circleOfConfusion(lens, 5, 10, 12)).toBeGreaterThan(0.2);
    expect(circleOfConfusion(lens, Number.POSITIVE_INFINITY, 10, 12)).toBeGreaterThan(0.2);
    expect(circleOfConfusion({ ...lens, stop: 0 }, 20, 10, 12)).toBe(0);
  });
});

describe('film look', () => {
  test('bites, stays deterministic and responds to frame time', () => {
    const plain = renderBytes(stillScene(), 0.5);
    const first = renderBytes(stillScene({}), 0.5);
    const second = renderBytes(stillScene({}), 0.5);
    expect(changedPixels(plain, first)).toBeGreaterThan(plain.length / 4 / 20);
    expectSameBytes(first, second);
    const later = renderBytes(stillScene({}), 0.5 + 1 / 30);
    expect(changedPixels(first, later)).toBeGreaterThan(0);
  });

  test('is a no-op when every effect is zero', () => {
    const plain = renderBytes(stillScene(), 0.5);
    const zeroed = renderBytes(stillScene(ZERO_LOOK), 0.5);
    expectSameBytes(plain, zeroed);
  });

  test('inline and deferred grading are byte-identical', () => {
    const cases = [
      [stillScene({}), 0.5],
      [movingScene({ shutterAngle: 180 }), 1.2],
      [depthScene(2.8), 0.5],
    ] as const;
    for (const [video, time] of cases) {
      expectSameBytes(renderBytes(video, time), deferredBytes(video, time));
    }
  });

  test('depth of field needs a 3D camera and shutter blur needs camera motion', () => {
    const open = renderBytes(depthScene(2.8), 0.5);
    const pinhole = renderBytes(depthScene(0), 0.5);
    expect(changedPixels(open, pinhole)).toBeGreaterThan(20);

    const sharpMove = renderBytes(movingScene({ shutterAngle: 0 }), 1.2);
    const blurredMove = renderBytes(movingScene({ shutterAngle: 180 }), 1.2);
    expect(changedPixels(sharpMove, blurredMove)).toBeGreaterThan(100);
    const stillA = renderBytes(stillScene({ shutterAngle: 180 }), 1.2);
    const stillB = renderBytes(stillScene({ shutterAngle: 0 }), 1.2);
    expectSameBytes(stillA, stillB);
  });
});

function motionLength(motion: [number, number] | undefined): number {
  return motion === undefined ? 0 : Math.hypot(motion[0], motion[1]);
}

describe('function camera motion', () => {
  const pan = (time: number) => ({ x: time * 640, y: time * 120, zoom: 1.4, rotation: 0 });
  const still = () => ({ x: 0, y: 0, zoom: 1.4, rotation: 0 });

  test('filmRequest samples the camera at time ± half', () => {
    const canvas = createCanvas(VIEW.width, VIEW.height);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const moving = functionCameraScene(pan, {});
    const movingFrame = renderFrame(moving, ctx, 1.2, { look: false });
    expect(motionLength(filmRequest(moving, 1.2, movingFrame)?.motion)).toBeGreaterThan(1);
    const stillVideo = functionCameraScene(still, {});
    const stillFrame = renderFrame(stillVideo, ctx, 1.2, { look: false });
    expect(motionLength(filmRequest(stillVideo, 1.2, stillFrame)?.motion)).toBe(0);
    expect(filmRequest(stillScene(), 1.2)).toBeUndefined();
    expect(motionLength(filmRequest(movingScene({}), 1.2)?.motion)).toBeGreaterThan(1);
  });

  test('shutter blur engages on a function camera that pans', () => {
    const sharp = renderBytes(functionCameraScene(pan, { shutterAngle: 0 }), 0.05);
    const blurred = renderBytes(functionCameraScene(pan, { shutterAngle: 180 }), 0.05);
    expect(changedPixels(sharp, blurred)).toBeGreaterThan(100);
    const stillA = renderBytes(functionCameraScene(still, { shutterAngle: 180 }), 0.05);
    const stillB = renderBytes(functionCameraScene(still, { shutterAngle: 0 }), 0.05);
    expectSameBytes(stillA, stillB);
  });
});

function renderFrameBytes(video: VideoSpec, time: number, look: boolean): Uint8ClampedArray {
  const canvas = createCanvas(video.width, video.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  renderFrame(video, ctx, time, { look });
  return ctx.getImageData(0, 0, video.width, video.height).data;
}

function renderOptics(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
  request: FilmFrame,
): Uint8ClampedArray {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  draw(ctx);
  drawFilmLook(new Frame(ctx, { width, height, time: 0 }), request);
  return ctx.getImageData(0, 0, width, height).data;
}

function expectCoCScaling(): void {
  const lens = { focal: 90, sensorHeight: 24, stop: 2.8 };
  const infinity = circleOfConfusion(lens, Number.POSITIVE_INFINITY, 10, 100);
  const far = circleOfConfusion(lens, 20, 10, 100);
  const middle = circleOfConfusion(lens, 15, 10, 100);
  const near = circleOfConfusion(lens, 5, 10, 100);
  expect(far / infinity).toBeCloseTo(0.5, 6);
  expect(middle / infinity).toBeCloseTo(1 / 3, 6);
  expect(near).toBeCloseTo(infinity, 6);
  expect(near).toBeGreaterThan(far * 1.9);
  expect(circleOfConfusion(lens, 20, 10, 1)).toBeCloseTo(1, 6);
}

const BOKEH_VIEW = { width: 320, height: 180 };

function drawPoint(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, BOKEH_VIEW.width, BOKEH_VIEW.height);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function expectBokehDisc(): void {
  const { width, height } = BOKEH_VIEW;
  const lens = { focal: 90, sensorHeight: 24, stop: 1.4, focus: 5, maxBlur: 60 };
  const look = filmLook({ ...ZERO_LOOK, lens, shutterAngle: 0 });
  const depth = { cols: 1, rows: 1, field: Float32Array.of(50) };
  const request: FilmFrame = { look, seed: 1, fps: 30, depth, targetDepth: 50 };
  const bytes = renderOptics(width, height, (ctx) => drawPoint(ctx, 160, 90, 1.5), request);
  const radius = circleOfConfusion(lens, 50, 5, 60) * (height / 1080);
  const at = (x: number, y: number) => bytes[(Math.round(y) * width + Math.round(x)) * 4]!;
  const centre = at(160, 90);
  expect(radius).toBeGreaterThan(2.5);
  expect(centre).toBeGreaterThan(25);
  for (const [dx, dy] of [
    [radius * 0.6, 0],
    [-radius * 0.6, 0],
    [0, radius * 0.6],
    [0, -radius * 0.6],
    [radius * 0.42, radius * 0.42],
    [-radius * 0.42, radius * 0.42],
  ]) {
    expect(at(160 + dx!, 90 + dy!)).toBeGreaterThan(centre * 0.4);
  }
  expect(at(160 + radius * 1.8, 90)).toBeLessThan(6);
  expect(at(160, 90 + radius * 1.8)).toBeLessThan(6);
}

function expectForegroundBleed(): void {
  const { width, height } = BOKEH_VIEW;
  const lens = { focal: 90, sensorHeight: 24, stop: 1.4, focus: 5, maxBlur: 120 };
  const look = filmLook({ ...ZERO_LOOK, lens, shutterAngle: 0 });
  const field = new Float32Array(16);
  field.fill(1, 0, 8);
  field.fill(5, 8, 16);
  const depth = { cols: 16, rows: 1, field };
  const request: FilmFrame = { look, seed: 1, fps: 30, depth, targetDepth: 5 };
  const bytes = renderOptics(width, height, (ctx) => drawPoint(ctx, 140, 90, 10), request);
  const at = (x: number, y: number) => bytes[(y * width + x) * 4]!;
  expect(at(140, 90)).toBeGreaterThan(80);
  expect(at(160, 90)).toBeGreaterThan(15);
  expect(at(220, 90)).toBeLessThan(6);
}

describe('thin-lens CoC', () => {
  test('radius scales with optical power difference and near/far asymmetry', expectCoCScaling);
});

describe('bokeh gather', () => {
  test('a bright point blooms into a disc at the thin-lens CoC radius', expectBokehDisc);
  test('foreground CoC bleeds over a sharp background', expectForegroundBleed);
});

function brightExtent(data: Uint8ClampedArray, width: number, y: number): number {
  let first = -1;
  let last = -1;
  for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4]! > 0) {
      if (first < 0) {
        first = x;
      }
      last = x;
    }
  }
  return first < 0 ? 0 : last - first + 1;
}

function panBarScene(angle: number) {
  const speed = 320;
  const look = filmLook({ ...ZERO_LOOK, shutterAngle: angle, lens: undefined });
  return video({
    name: 'pan-bar',
    width: 640,
    height: 360,
    duration: 2,
    fps: 30,
    camera: (f) => ({ x: f.time * speed, y: 0, zoom: 1.4, rotation: 0 }),
    look,
    render: [
      (f) => f.clear('#000000'),
      (f) =>
        f.withCamera(f.camera, () => {
          f.rect([-10 / 7, -160, 20 / 7, 320], { fill: '#ffffff' });
        }),
    ],
  });
}

function expectShutterSmear(): void {
  const sharp = brightExtent(renderBytes(panBarScene(0), 0.5), 640, 180);
  const half = brightExtent(renderBytes(panBarScene(180), 0.5), 640, 180);
  const full = brightExtent(renderBytes(panBarScene(360), 0.5), 640, 180);
  const expected = (320 * 1.4) / 30;
  expect(sharp).toBeGreaterThan(2);
  expect(sharp).toBeLessThan(8);
  expect(Math.abs(half - sharp - expected * 0.5)).toBeLessThan(1.5);
  expect(Math.abs(full - sharp - expected)).toBeLessThan(1.5);
  expect(full - sharp).toBeGreaterThan((half - sharp) * 1.8);
  expect(full - sharp).toBeLessThan((half - sharp) * 2.2);
}

function zoomRollScene(angle: number) {
  const look = filmLook({ ...ZERO_LOOK, shutterAngle: angle, lens: undefined });
  return video({
    name: 'zoom-roll',
    width: 640,
    height: 360,
    duration: 2,
    fps: 30,
    camera: (f) => ({
      x: 0,
      y: 0,
      zoom: 1.1 * Math.exp(f.time * 0.9),
      rotation: f.time * 0.8,
    }),
    look,
    render: [
      (f) => f.clear('#000000'),
      (f) =>
        f.withCamera(f.camera, () => {
          for (let i = -18; i <= 18; i++) {
            f.rect([i * 12, -220, 3, 440], { fill: '#ffffff' });
            f.rect([-220, i * 12, 440, 3], { fill: '#ffffff' });
          }
        }),
    ],
  });
}

function changedBox(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  box: readonly [number, number, number, number],
): number {
  const [x0, y0, x1, y1] = box;
  let total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * 640 + x) * 4;
      if (
        Math.abs(a[i]! - b[i]!) > 6 ||
        Math.abs(a[i + 1]! - b[i + 1]!) > 6 ||
        Math.abs(a[i + 2]! - b[i + 2]!) > 6
      ) {
        total++;
      }
    }
  }
  return total;
}

function expectSpatiallyVaryingBlur(): void {
  const sharp = renderBytes(zoomRollScene(0), 0.5);
  const blurred = renderBytes(zoomRollScene(180), 0.5);
  const centre = changedBox(sharp, blurred, [290, 150, 350, 210]);
  const corner = changedBox(sharp, blurred, [0, 0, 60, 60]);
  expect(corner).toBeGreaterThan(centre * 2);
  expect(corner).toBeGreaterThan(200);
}

function expectShutterNoOps(): void {
  const plain = renderFrameBytes(movingScene(), 1.2, false);
  const zero = renderBytes(movingScene({ ...ZERO_LOOK, shutterAngle: 0 }), 1.2);
  expectSameBytes(plain, zero);
  const depth = depthScene(2.8);
  const noLens = { ...depth, look: { ...depth.look!, lens: undefined } };
  expectSameBytes(renderBytes(noLens, 0.5), renderBytes(depthScene(0), 0.5));
  const pan = functionCameraScene((t) => ({ x: t * 200, y: 0, zoom: 1.2, rotation: 0 }), {
    ...ZERO_LOOK,
    shutterAngle: 0,
  });
  expectSameBytes(renderFrameBytes(pan, 0.5, false), renderBytes(pan, 0.5));
}

describe('shutter integration', () => {
  test('a moving element smears by speed times shutterAngle over 360', expectShutterSmear);
  test('a static camera with an open shutter is byte-identical to no shutter', () => {
    const still = () => ({ x: 0, y: 0, zoom: 1.4, rotation: 0 });
    const open = functionCameraScene(still, { ...ZERO_LOOK, shutterAngle: 360 });
    const closed = functionCameraScene(still, { ...ZERO_LOOK, shutterAngle: 0 });
    expectSameBytes(renderBytes(open, 0.5), renderBytes(closed, 0.5));
    const plain = renderFrameBytes(functionCameraScene(still), 0.5, false);
    expectSameBytes(renderBytes(closed, 0.5), plain);
  });
});

describe('2D camera motion', () => {
  test('zoom and roll blur corners more than the centre', expectSpatiallyVaryingBlur);
  test('shutterAngle 0 and a missing lens are byte-identical no-ops', expectShutterNoOps);
});

const [SCENE_OX, SCENE_OY] = lonLatToWorld([0, 0]);
const SCENE_FRAMING = photograph({
  eye: [SCENE_OX, SCENE_OY + 160, 110],
  target: [SCENE_OX, SCENE_OY, 0],
  focal: 70,
  sensorHeight: 24,
  stop: 4,
});
const SCENE_START = photoCamera3D(SCENE_FRAMING, VIEW);
const SCENE_END = { ...SCENE_START, lon: SCENE_START.lon + 0.8, lat: SCENE_START.lat + 0.25 };

function sceneShutterVideo(angle: number, moving: boolean) {
  return video({
    name: 'scene-shutter',
    width: VIEW.width,
    height: VIEW.height,
    duration: 2,
    fps: 30,
    camera3d: [
      [0, SCENE_START],
      [2, moving ? SCENE_END : SCENE_START],
    ],
    look: filmLook({ ...ZERO_LOOK, shutterAngle: angle, lens: undefined }),
    render: [
      (f) => f.clear('#000000'),
      (f) => {
        for (let i = -3; i <= 3; i++) {
          for (let j = -2; j <= 2; j++) {
            const p = f.screen3d([i * 1.5, j * 1.5], 0);
            f.circle([p.x, p.y], 10, { fill: '#fff3d8' });
          }
        }
      },
    ],
  });
}

function expectSceneShutter(): void {
  const sharp = renderBytes(sceneShutterVideo(0, true), 1);
  const blurred = renderBytes(sceneShutterVideo(180, true), 1);
  expect(changedPixels(sharp, blurred)).toBeGreaterThan(100);
  const canvas = createCanvas(VIEW.width, VIEW.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const moving = sceneShutterVideo(180, true);
  const frame = renderFrame(moving, ctx, 1, { look: false });
  const request = filmRequest(moving, 1, frame);
  expect(request?.shutter?.kind).toBe('scene');
  expect(motionLength(request?.motion)).toBeGreaterThan(1);
  expect(filmRequest(sceneShutterVideo(180, false), 1, frame)?.shutter).toBeUndefined();
}

describe('scene shutter reprojection', () => {
  test('a moving Camera3D reprojects the depth field into shutter blur', expectSceneShutter);
  test('a static Camera3D shutter is a byte-identical no-op', () => {
    expectSameBytes(
      renderBytes(sceneShutterVideo(180, false), 1),
      renderBytes(sceneShutterVideo(0, false), 1),
    );
  });
});
