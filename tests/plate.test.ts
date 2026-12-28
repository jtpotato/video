import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createCanvas } from '@napi-rs/canvas';
import { Frame, resetCanvasPlatform } from '@video/renderer';

import { registerBundledFonts } from '../packages/renderer/src/host/fonts.ts';
import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';
import { createMockCtx } from './helpers/mock-ctx.ts';

beforeAll(() => {
  registerHostPlatform();
});

afterAll(() => {
  resetCanvasPlatform();
});

function renderPlate(blur: number): Uint8ClampedArray {
  registerBundledFonts();
  const canvas = createCanvas(300, 200);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 300, 200);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(150, 0, 150, 200);
  const frame = new Frame(ctx, { width: 300, height: 200, time: 0 });
  frame.plate([60, 50, 180, 100], { radius: 12, blur, shadowBlur: 0, borderWidth: 0 }, () => {
    frame.text('별내별가람', 150, 100, {
      fontSize: 32,
      weight: 800,
      fontFamily: '"Noto Sans KR"',
    });
  });
  return ctx.getImageData(0, 0, 300, 200).data;
}

describe('frosted plate fallback', () => {
  test('falls back to a translucent fill when ctx.filter is unavailable', () => {
    const { ctx, calls, writes } = createMockCtx();
    const frame = new Frame(ctx, { width: 400, height: 300, time: 0 });
    let drew = false;
    frame.plate([50, 40, 200, 80], { radius: 12, alpha: 0.8 }, () => {
      drew = true;
      frame.text('Label', 150, 80, 24);
    });
    expect(drew).toBe(true);
    expect(calls.some((call) => call.name === 'drawImage')).toBe(false);
    const shadowFill = calls.findIndex((call) => call.name === 'fill');
    const fillIndex = calls.findIndex((call) => call.name === 'fillRect');
    const strokeIndex = calls.findIndex((call) => call.name === 'stroke');
    const textIndex = calls.findIndex((call) => call.name === 'fillText');
    expect(shadowFill).toBeGreaterThanOrEqual(0);
    expect(fillIndex).toBeGreaterThan(shadowFill);
    expect(strokeIndex).toBeGreaterThan(fillIndex);
    expect(textIndex).toBeGreaterThan(strokeIndex);
    expect(
      writes.some(
        (write) => write.name === 'globalCompositeOperation' && write.value === 'source-over',
      ),
    ).toBe(true);
    expect(
      writes.some(
        (write) => write.name === 'globalCompositeOperation' && write.value === 'destination-over',
      ),
    ).toBe(false);
    expect(
      writes.some((write) => write.name === 'fillStyle' && write.value === frame.theme.plate),
    ).toBe(true);
  });
});

describe('frosted plate theming', () => {
  test('uses theme plate colors and skips the border when transparent', () => {
    const { ctx, calls, writes } = createMockCtx();
    const frame = new Frame(ctx, {
      width: 400,
      height: 300,
      time: 0,
      theme: { plate: '#ffffff', plateBorder: 'transparent' },
    });
    frame.plate([50, 40, 200, 80], { shadowBlur: 0 });
    expect(writes.some((write) => write.name === 'fillStyle' && write.value === '#ffffff')).toBe(
      true,
    );
    expect(calls.some((call) => call.name === 'stroke')).toBe(false);
  });
});

describe('frosted plate in Skia', () => {
  test('blurs the backdrop behind the plate and leaves the map outside intact', () => {
    const blurred = renderPlate(12);
    const sharp = renderPlate(0);
    const edge = (70 * 300 + 150) * 4;
    expect(blurred[edge]).not.toBe(sharp[edge]);
    const outside = (10 * 300 + 10) * 4;
    expect(Array.from(blurred.slice(outside, outside + 4))).toEqual([0, 0, 0, 255]);
    const inside = (100 * 300 + 100) * 4;
    expect(Array.from(blurred.slice(inside, inside + 4))).not.toEqual([0, 0, 0, 255]);
  });

  test('draws the shadow before the backdrop with source-over so it is visible', () => {
    registerBundledFonts();
    const render = (shadowBlur: number) => {
      const canvas = createCanvas(300, 200);
      const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 300, 200);
      const frame = new Frame(ctx, { width: 300, height: 200, time: 0 });
      frame.plate([80, 60, 140, 80], {
        radius: 12,
        blur: 0,
        shadowBlur,
        shadowOffsetY: 6,
        borderWidth: 0,
      });
      return ctx.getImageData(0, 0, 300, 200).data;
    };
    const withShadow = render(16);
    const withoutShadow = render(0);
    const below = (150 * 300 + 150) * 4;
    expect(withShadow[below]).toBeLessThan(withoutShadow[below]!);
    const farOutside = (10 * 300 + 10) * 4;
    expect(Array.from(withShadow.slice(farOutside, farOutside + 4))).toEqual([255, 255, 255, 255]);
  });
});

describe('frosted plate determinism', () => {
  test('reuses the blur scratch canvas deterministically across renders', () => {
    const first = renderPlate(12);
    const second = renderPlate(12);
    expect(Buffer.compare(Buffer.from(first), Buffer.from(second))).toBe(0);
  });
});
