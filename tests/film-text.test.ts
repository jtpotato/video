import { expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import {
  type FilmLook,
  filmLook,
  filmRequest,
  type Frame,
  gradeFilmPixelsTo,
  renderFrame,
  video,
} from '@video/renderer';

import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';

registerHostPlatform();

const VIEW = { width: 320, height: 180 };

const HEAVY_LOOK = {
  grain: 0.08,
  vignette: 0.9,
  mtfSoftness: 2,
  diffusion: 0.3,
  bloomIntensity: 0.2,
  halationIntensity: 0.2,
  chromaticAberration: 0.6,
  toeLift: 0.2,
  logContrast: 1.4,
};

const CLEAN_LOOK = filmLook({ ...HEAVY_LOOK, text: 'clean' });

interface SceneOptions {
  look?: FilmLook | Partial<FilmLook>;
  extra?: (f: Frame) => void;
  label?: boolean;
}

function textScene(options: SceneOptions = {}) {
  const layers: unknown[] = [
    (f: Frame) => f.clear('#101820'),
    (f: Frame) => f.circle([250, 90], 30, { fill: '#fff3d8' }),
  ];
  if (options.label !== false) {
    layers.push((f: Frame) =>
      f.text('CRISP', 22, 118, { size: 64, weight: 700, color: '#ffffff' }),
    );
  }
  if (options.extra) {
    layers.push(options.extra);
  }
  return video({
    name: 'film-text',
    width: VIEW.width,
    height: VIEW.height,
    duration: 1,
    ...(options.look === undefined ? {} : { look: options.look }),
    render: layers as never,
  });
}

function readBytes(ctx: CanvasRenderingContext2D): Uint8ClampedArray {
  return ctx.getImageData(0, 0, VIEW.width, VIEW.height).data;
}

function renderBytes(scene: ReturnType<typeof textScene>, time = 0.5): Uint8ClampedArray {
  const canvas = createCanvas(VIEW.width, VIEW.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  renderFrame(scene, ctx, time);
  return readBytes(ctx);
}

function deferredBytes(scene: ReturnType<typeof textScene>, time = 0.5): Uint8ClampedArray {
  const canvas = createCanvas(VIEW.width, VIEW.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const frame = renderFrame(scene, ctx, time, { look: false });
  const request = filmRequest(scene, time, frame);
  if (!request) {
    return readBytes(ctx);
  }
  const image = ctx.getImageData(0, 0, VIEW.width, VIEW.height);
  gradeFilmPixelsTo({
    request,
    source: image.data,
    target: image.data,
    width: VIEW.width,
    height: VIEW.height,
  });
  ctx.putImageData(image, 0, 0);
  compositeOverlay(ctx, frame);
  return readBytes(ctx);
}

function compositeOverlay(ctx: CanvasRenderingContext2D, frame: Frame): void {
  if (!frame.typeOverlay) {
    return;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(frame.typeOverlay.canvas, 0, 0, VIEW.width, VIEW.height);
  ctx.restore();
}

function sameBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  return Buffer.from(a).equals(Buffer.from(b));
}

function isWhite(data: ArrayLike<number>, index: number): boolean {
  return data[index * 4] === 255 && data[index * 4 + 1] === 255 && data[index * 4 + 2] === 255;
}

function differs(a: ArrayLike<number>, b: ArrayLike<number>, index: number): boolean {
  const offset = index * 4;
  return (
    Math.abs(a[offset]! - b[offset]!) > 2 ||
    Math.abs(a[offset + 1]! - b[offset + 1]!) > 2 ||
    Math.abs(a[offset + 2]! - b[offset + 2]!) > 2
  );
}

function frameHash(bytes: Uint8ClampedArray): string {
  return new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
}

test('text option defaults to clean and graded stays byte-identical', () => {
  const scene = textScene({ look: filmLook(HEAVY_LOOK) });
  const explicit = textScene({ look: filmLook({ ...HEAVY_LOOK, text: 'clean' }) });
  expect(sameBytes(renderBytes(scene), renderBytes(explicit))).toBe(true);
  expect(filmLook().text).toBe('clean');
  const graded = textScene({ look: filmLook({ ...HEAVY_LOOK, text: 'graded' }) });
  expect(frameHash(renderBytes(graded))).toBe(
    '3f368df0bd2e0e916a57cda060eba75ca4c0f027d0c43daeb12eea027a4d4a1a',
  );
  expect(() => filmLook({ text: 'bright' as never })).toThrow('text must be');
});

test('clean skips the type overlay when a scene draws no type', () => {
  const scene = textScene({ look: CLEAN_LOOK, label: false });
  const canvas = createCanvas(VIEW.width, VIEW.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const frame = renderFrame(scene, ctx, 0.5);
  expect(frame.typeOverlay).toBeDefined();
  expect(frame.hasType).toBe(false);
  const typed = renderFrame(textScene({ look: CLEAN_LOOK }), ctx, 0.5);
  expect(typed.hasType).toBe(true);
});

test('clean keeps type ungraded while the scene is graded', () => {
  const plain = renderBytes(textScene());
  const graded = renderBytes(textScene({ look: filmLook({ ...HEAVY_LOOK, text: 'graded' }) }));
  const clean = renderBytes(textScene({ look: CLEAN_LOOK }));
  let textPixels = 0;
  let crisp = 0;
  let gradedDiffers = 0;
  let moved = 0;
  for (let i = 0; i < plain.length / 4; i++) {
    if (!isWhite(plain, i)) {
      continue;
    }
    textPixels++;
    crisp += isWhite(clean, i) ? 1 : 0;
    gradedDiffers += isWhite(graded, i) ? 0 : 1;
    moved += differs(clean, graded, i) ? 1 : 0;
  }
  expect(textPixels).toBeGreaterThan(300);
  expect(crisp).toBeGreaterThan(textPixels * 0.9);
  expect(gradedDiffers).toBeGreaterThan(textPixels * 0.2);
  expect(moved).toBeGreaterThan(textPixels * 0.2);
  const sceneIndex = 90 * VIEW.width + 250;
  expect(clean[sceneIndex * 4]).toBe(graded[sceneIndex * 4]);
});

test('clean preserves animated type alpha', () => {
  const label = (alpha: number) => (f: Frame) =>
    f.text('ALPHA', 22, 118, { size: 64, weight: 700, color: '#ffffff', alpha });
  const full = renderBytes(textScene({ look: CLEAN_LOOK, label: false, extra: label(1) }));
  const half = renderBytes(textScene({ look: CLEAN_LOOK, label: false, extra: label(0.5) }));
  const background = renderBytes(textScene({ look: CLEAN_LOOK, label: false }));
  let checked = 0;
  for (let i = 0; i < background.length / 4; i++) {
    if (!isWhite(full, i)) {
      continue;
    }
    const expected = Math.round(0.5 * 255 + 0.5 * background[i * 4]!);
    expect(Math.abs(half[i * 4]! - expected)).toBeLessThanOrEqual(2);
    checked++;
  }
  expect(checked).toBeGreaterThan(50);
});

test('later scene draws occlude clean type in painter order', () => {
  const fade = (f: Frame) => f.rect([0, 0, VIEW.width, VIEW.height], { fill: '#000000', alpha: 1 });
  const hidden = renderBytes(textScene({ look: CLEAN_LOOK, extra: fade }));
  const hiddenPlain = renderBytes(textScene({ look: CLEAN_LOOK, label: false, extra: fade }));
  expect(sameBytes(hidden, hiddenPlain)).toBe(true);
  const visible = renderBytes(textScene({ look: CLEAN_LOOK }));
  expect(sameBytes(hidden, visible)).toBe(false);
});

test('inline and deferred clean grading are byte-identical', () => {
  const scene = textScene({ look: CLEAN_LOOK });
  expect(sameBytes(renderBytes(scene), deferredBytes(scene))).toBe(true);
});
