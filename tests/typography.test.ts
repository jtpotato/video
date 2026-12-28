import { describe, expect, test } from 'bun:test';

import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import {
  defaultTheme,
  drawText,
  fontString,
  Frame,
  measureText,
  resolveTextStyle,
} from '@video/renderer';

import { bundledFonts, registerBundledFonts } from '../packages/renderer/src/host/fonts.ts';
import { createMockCtx } from './helpers/mock-ctx.ts';

describe('fontString quoting', () => {
  test('quotes multi-word families and preserves quoted and generic entries', () => {
    expect(fontString({ fontWeight: 700, fontSize: 32, fontFamily: 'Noto Sans KR' })).toBe(
      '700 32px "Noto Sans KR"',
    );
    expect(fontString({ fontFamily: 'Noto Sans, Noto Sans KR, sans-serif' })).toBe(
      '500 48px "Noto Sans", "Noto Sans KR", sans-serif',
    );
    expect(fontString({ fontFamily: '"Inter", "Helvetica Neue", Arial, sans-serif' })).toBe(
      '500 48px "Inter", "Helvetica Neue", Arial, sans-serif',
    );
    expect(fontString({ fontFamily: 'monospace' })).toBe('500 48px monospace');
    expect(fontString({ fontFamily: 'Noto Sans Mono, monospace' })).toBe(
      '500 48px "Noto Sans Mono", monospace',
    );
  });

  test('theme defaults use the bundled Noto stacks', () => {
    expect(defaultTheme.fontSans).toBe('"Noto Sans", "Noto Sans KR", sans-serif');
    expect(defaultTheme.fontMono).toBe('"Noto Sans Mono", monospace');
    expect(fontString({ fontFamily: defaultTheme.fontSans })).toBe(
      '500 48px "Noto Sans", "Noto Sans KR", sans-serif',
    );
  });
});

describe('theme font inheritance', () => {
  test('style objects without fontFamily keep the theme font stack', () => {
    const { ctx } = createMockCtx();
    const frame = new Frame(ctx, { width: 100, height: 100, time: 0 });
    frame.text('Label', 10, 20, { fontSize: 22, color: '#fff' });
    expect(frame.ctx.font).toBe('500 22px "Noto Sans", "Noto Sans KR", sans-serif');
    expect(resolveTextStyle({ fontSize: 22 })).toEqual({ fontSize: 22 });
  });
});

describe('letterSpacing', () => {
  test('manual fallback draws glyphs one by one and advances by spacing', () => {
    const { ctx, calls, writes } = createMockCtx();
    drawText(ctx, 'AB', [100, 50], { fontSize: 20, letterSpacing: 4, align: 'left' });
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills.map((call) => call.args[0])).toEqual(['A', 'B']);
    expect(fills[0]!.args.slice(1)).toEqual([100, 50]);
    expect(fills[1]!.args.slice(1)).toEqual([114, 50]);
    expect(writes.some((write) => write.name === 'letterSpacing')).toBe(false);
  });

  test('manual fallback centers the spaced run and measureText includes spacing', () => {
    const { ctx, calls } = createMockCtx();
    drawText(ctx, 'AB', [100, 50], { fontSize: 20, letterSpacing: 4 });
    const fills = calls.filter((call) => call.name === 'fillText');
    expect(fills[0]!.args.slice(1)).toEqual([86, 50]);
    expect(fills[1]!.args.slice(1)).toEqual([100, 50]);
    expect(measureText(ctx, 'AB', { fontSize: 20, letterSpacing: 4 })).toBe(28);
    expect(measureText(ctx, 'AB', { fontSize: 20 })).toBe(20);
  });

  test('uses native ctx.letterSpacing when the context exposes it', () => {
    const { ctx, calls, writes } = createMockCtx();
    Object.defineProperty(ctx, 'letterSpacing', { value: '0px', writable: true });
    drawText(ctx, 'AB', [100, 50], { fontSize: 20, letterSpacing: 4 });
    expect(writes.some((write) => write.name === 'letterSpacing' && write.value === '4px')).toBe(
      true,
    );
    expect(calls.filter((call) => call.name === 'fillText')).toHaveLength(1);
  });
});

describe('bundled font registration', () => {
  test('registers Noto Sans, Noto Sans KR and Noto Sans Mono with weight ranges', () => {
    registerBundledFonts();
    for (const font of bundledFonts) {
      expect(GlobalFonts.has(font.family)).toBe(true);
    }
    const canvas = createCanvas(400, 100);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    ctx.font = '400 32px "Noto Sans"';
    const regular = ctx.measureText('Byeollae').width;
    ctx.font = '800 32px "Noto Sans"';
    const bold = ctx.measureText('Byeollae').width;
    expect(bold).toBeGreaterThan(regular);
    ctx.font = '400 32px "Noto Sans KR"';
    expect(ctx.measureText('별내별가람').width).toBeGreaterThan(0);
    ctx.font = '700 15px "Noto Sans Mono"';
    expect(ctx.measureText('408').width).toBeGreaterThan(0);
  });
});

describe('letterSpacing in Skia', () => {
  test('widens measured text and is restored after drawing', () => {
    registerBundledFonts();
    const canvas = createCanvas(300, 80);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const plain = measureText(ctx, 'Byeollae', { fontFamily: '"Noto Sans"', fontSize: 24 });
    const spaced = measureText(ctx, 'Byeollae', {
      fontFamily: '"Noto Sans"',
      fontSize: 24,
      letterSpacing: 3,
    });
    expect(spaced - plain).toBeCloseTo(24, 0);
    drawText(ctx, 'Byeollae', [10, 40], {
      fontFamily: '"Noto Sans"',
      fontSize: 24,
      letterSpacing: 3,
    });
    expect((ctx as unknown as { letterSpacing: string }).letterSpacing).toBe('0px');
  });
});
