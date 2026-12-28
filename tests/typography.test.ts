import { describe, expect, test } from 'bun:test';

import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import {
  clearMeasureCache,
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

const TEXT_STATE_PROPS = [
  'fontVariationSettings',
  'fontFeatureSettings',
  'wordSpacing',
  'textRendering',
  'lang',
] as const;

function defineTextStateProps(ctx: CanvasRenderingContext2D): void {
  for (const prop of TEXT_STATE_PROPS) {
    Object.defineProperty(ctx, prop, { value: '', writable: true, configurable: true });
  }
}

function createCountingCtx() {
  const mock = createMockCtx();
  let measures = 0;
  const ctx = new Proxy(mock.ctx, {
    get(target, prop) {
      if (prop === 'measureText') {
        return (text: string) => {
          measures++;
          return { width: text.length * 10 };
        };
      }
      return Reflect.get(target, prop, target);
    },
    set(target, prop, value) {
      return Reflect.set(target, prop, value, target);
    },
  });
  return { ctx, calls: mock.calls, writes: mock.writes, measures: () => measures };
}

describe('text state options', () => {
  test('applies font variation, feature, word spacing, text rendering, and lang', () => {
    const { ctx, writes } = createMockCtx();
    defineTextStateProps(ctx);
    drawText(ctx, 'Hi', [10, 20], {
      fontSize: 20,
      fontVariationSettings: "'wght' 700",
      fontFeatureSettings: "'liga' 0",
      wordSpacing: 4,
      textRendering: 'geometricPrecision',
      lang: 'ko',
    });
    expect(writes).toContainEqual({ name: 'fontVariationSettings', value: "'wght' 700" });
    expect(writes).toContainEqual({ name: 'fontFeatureSettings', value: "'liga' 0" });
    expect(writes).toContainEqual({ name: 'wordSpacing', value: '4px' });
    expect(writes).toContainEqual({ name: 'textRendering', value: 'geometricPrecision' });
    expect(writes).toContainEqual({ name: 'lang', value: 'ko' });
  });

  test('resets text state options to defaults and accepts CSS wordSpacing strings', () => {
    const { ctx, writes } = createMockCtx();
    defineTextStateProps(ctx);
    drawText(ctx, 'Hi', [10, 20], { fontSize: 20, wordSpacing: '6px' });
    expect(writes).toContainEqual({ name: 'fontVariationSettings', value: 'normal' });
    expect(writes).toContainEqual({ name: 'fontFeatureSettings', value: 'normal' });
    expect(writes).toContainEqual({ name: 'wordSpacing', value: '6px' });
    expect(writes).toContainEqual({ name: 'textRendering', value: 'auto' });
    expect(writes).toContainEqual({ name: 'lang', value: 'inherit' });
  });
});

describe('text state option support', () => {
  test('skips text state properties when the context does not expose them', () => {
    const { ctx, writes } = createMockCtx();
    drawText(ctx, 'Hi', [10, 20], {
      fontSize: 20,
      fontVariationSettings: "'wght' 700",
      wordSpacing: 4,
      lang: 'ko',
    });
    for (const prop of TEXT_STATE_PROPS) {
      expect(writes.some((write) => write.name === prop)).toBe(false);
    }
  });
});

describe('text state options in Skia', () => {
  test('fontVariationSettings and wordSpacing change measured width in Skia', () => {
    registerBundledFonts();
    const canvas = createCanvas(400, 80);
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const base = measureText(ctx, 'Byeollae', {
      fontFamily: '"Noto Sans"',
      fontSize: 32,
      fontWeight: 400,
    });
    const heavy = measureText(ctx, 'Byeollae', {
      fontFamily: '"Noto Sans"',
      fontSize: 32,
      fontWeight: 400,
      fontVariationSettings: "'wght' 800",
    });
    expect(heavy).toBeGreaterThan(base);
    const spacedBase = measureText(ctx, 'Bye ollae', {
      fontFamily: '"Noto Sans"',
      fontSize: 32,
      fontWeight: 400,
    });
    const spaced = measureText(ctx, 'Bye ollae', {
      fontFamily: '"Noto Sans"',
      fontSize: 32,
      fontWeight: 400,
      wordSpacing: 10,
    });
    expect(spaced - spacedBase).toBeCloseTo(10, 1);
  });
});

describe('measureText cache', () => {
  test('caches widths by text and text state and can be cleared', () => {
    clearMeasureCache();
    const { ctx, measures } = createCountingCtx();
    expect(measureText(ctx, 'Hello', { fontSize: 20 })).toBe(50);
    expect(measureText(ctx, 'Hello', { fontSize: 20 })).toBe(50);
    expect(measures()).toBe(1);
    expect(measureText(ctx, 'World', { fontSize: 20 })).toBe(50);
    expect(measures()).toBe(2);
    expect(measureText(ctx, 'Hello', { fontSize: 24 })).toBe(50);
    expect(measures()).toBe(3);
    expect(measureText(ctx, 'Hello', { fontSize: 20, wordSpacing: 4 })).toBe(50);
    expect(measures()).toBe(4);
    expect(measureText(ctx, 'Hello', { fontSize: 20, fontVariationSettings: "'wght' 700" })).toBe(
      50,
    );
    expect(measures()).toBe(5);
    clearMeasureCache();
    expect(measureText(ctx, 'Hello', { fontSize: 20 })).toBe(50);
    expect(measures()).toBe(6);
  });

  test('reuses cached widths while wrapping and drawing spaced text', () => {
    clearMeasureCache();
    const { ctx, measures } = createCountingCtx();
    drawText(ctx, 'hello world', [50, 50], { fontSize: 20, maxWidth: 60 });
    const afterFirst = measures();
    expect(afterFirst).toBeGreaterThan(0);
    drawText(ctx, 'hello world', [50, 50], { fontSize: 20, maxWidth: 60 });
    expect(measures()).toBe(afterFirst);
    drawText(ctx, 'AB', [50, 50], { fontSize: 20, letterSpacing: 4 });
    const afterSpaced = measures();
    drawText(ctx, 'AB', [50, 50], { fontSize: 20, letterSpacing: 4 });
    expect(measures()).toBe(afterSpaced);
  });
});
