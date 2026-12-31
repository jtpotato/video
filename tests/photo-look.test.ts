import { describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  circleOfConfusion,
  drawFilmOptics,
  type FilmLook,
  filmLook,
  filmOpticsNeeded,
  filmRequest,
  Frame,
  gradeFilmPixelsTo,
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

function flatScene(look: FilmLook) {
  return video({
    name: 'flat',
    width: 64,
    height: 32,
    duration: 2,
    look,
    render: [
      (f) => {
        f.clear('#323232');
        f.rect([32, 0, 32, 32], { fill: '#d0d0d0' });
      },
    ],
  });
}

function halfMean(bytes: Uint8ClampedArray, x0: number): number {
  let total = 0;
  let count = 0;
  for (let y = 0; y < 32; y++) {
    for (let x = x0; x < x0 + 32; x++) {
      total += bytes[(y * 64 + x) * 4]!;
      count++;
    }
  }
  return total / count;
}

function expectFlickerGain(): void {
  const base = renderBytes(flatScene(ZERO_LOOK), 0.5);
  const flickered = flatScene({ ...ZERO_LOOK, exposureFlicker: 0.004 });
  const dark = halfMean(base, 0);
  const bright = halfMean(base, 32);
  let maxSwing = 0;
  for (let frame = 0; frame < 16; frame++) {
    const bytes = renderBytes(flickered, frame / 30);
    expect(Math.abs(halfMean(bytes, 0) - dark)).toBeLessThan(0.1);
    const ratio = halfMean(bytes, 32) / bright;
    expect(Math.abs(ratio - 1)).toBeLessThan(0.006);
    maxSwing = Math.max(maxSwing, Math.abs(ratio - 1));
  }
  expect(maxSwing).toBeGreaterThan(0.003);
}

describe('exposure flicker', () => {
  test('is a multiplicative gain', expectFlickerGain);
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
