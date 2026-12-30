import { describe, expect, test } from 'bun:test';

import {
  animate,
  clamp01,
  easeInCubic,
  easeInOutCubic,
  easeInOutQuad,
  easeInOutQuint,
  easeInQuad,
  easeOutBack,
  easeOutCubic,
  easeOutQuad,
  easeOutQuart,
  type Easing,
  FADE_EASE,
  fadeWindow,
  keyframes,
  lerp,
  linear,
  MOTION_EASE,
  pulse,
  smoothstep,
  stagger,
  tween,
} from '@video/renderer';

const easings: [string, Easing][] = [
  ['linear', linear],
  ['easeInQuad', easeInQuad],
  ['easeOutQuad', easeOutQuad],
  ['easeInOutQuad', easeInOutQuad],
  ['easeInCubic', easeInCubic],
  ['easeOutCubic', easeOutCubic],
  ['easeInOutCubic', easeInOutCubic],
  ['easeOutQuart', easeOutQuart],
  ['easeInOutQuint', easeInOutQuint],
  ['smoothstep', smoothstep],
];

describe('easings', () => {
  test('all map 0 to 0 and 1 to 1', () => {
    for (const [name, ease] of easings) {
      expect(ease(0), name).toBe(0);
      expect(ease(1), name).toBe(1);
    }
    expect(easeOutBack(0)).toBeCloseTo(0, 10);
    expect(easeOutBack(1)).toBeCloseTo(1, 10);
  });

  test('standard easings are monotonically increasing on 0..1', () => {
    for (const [name, ease] of easings) {
      for (let t = 0; t < 1; t += 0.05) {
        expect(ease(t + 0.05), name).toBeGreaterThanOrEqual(ease(t));
      }
    }
  });

  test('easeOutBack overshoots near the end', () => {
    expect(easeOutBack(0.8)).toBeGreaterThan(1);
  });
});

describe('tween and animate', () => {
  test('clamps before and after the window', () => {
    expect(tween(-1, 2, 4, linear)).toBe(0);
    expect(tween(2, 2, 4, linear)).toBe(0);
    expect(tween(6, 2, 4, linear)).toBe(1);
    expect(tween(100, 2, 4, linear)).toBe(1);
  });

  test('interpolates linearly with custom easing', () => {
    expect(tween(3, 2, 4, linear)).toBe(0.25);
    expect(tween(3, 2, 4, easeInQuad)).toBe(0.0625);
    expect(animate(3, { from: 10, to: 20, start: 2, duration: 4, ease: linear })).toBe(12.5);
  });

  test('handles zero duration as a step', () => {
    expect(tween(1.9, 2, 0)).toBe(0);
    expect(tween(2, 2, 0)).toBe(1);
  });
});

describe('keyframes', () => {
  test('returns 0 for empty track and clamps to endpoints', () => {
    expect(keyframes(5, [])).toBe(0);
    const frames = [
      { at: 4, value: 40 },
      { at: 0, value: 10, ease: linear },
      { at: 2, value: 20, ease: linear },
    ];
    expect(keyframes(-1, frames)).toBe(10);
    expect(keyframes(10, frames)).toBe(40);
    expect(keyframes(1, frames)).toBe(15);
    expect(keyframes(3, frames)).toBe(30);
  });
});

describe('fadeWindow, stagger and pulse', () => {
  test('fades in, holds, and fades out', () => {
    const fade = { inAt: 1, inDuration: 1, outAt: 4, outDuration: 1, ease: linear };
    expect(fadeWindow(0, fade)).toBe(0);
    expect(fadeWindow(1.5, fade)).toBe(0.5);
    expect(fadeWindow(3, fade)).toBe(1);
    expect(fadeWindow(4.5, fade)).toBe(0.5);
    expect(fadeWindow(6, fade)).toBe(0);
  });

  test('staggers items by index and repeats pulse', () => {
    expect(stagger(1, { index: 0, start: 1, step: 0.5, duration: 1, ease: linear })).toBe(0);
    expect(stagger(1.5, { index: 1, start: 1, step: 0.5, duration: 1, ease: linear })).toBe(0);
    expect(stagger(3, { index: 2, start: 1, step: 0.5, duration: 1, ease: linear })).toBe(1);
    expect(pulse(0, 2)).toBe(0);
    expect(pulse(1, 2)).toBe(0.5);
    expect(pulse(2, 2)).toBe(0);
  });

  test('clamp01 and lerp', () => {
    expect(clamp01(-3)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(3)).toBe(1);
    expect(lerp(2, 10, 0.25)).toBe(4);
  });
});

describe('easing defaults', () => {
  test('MOTION_EASE and FADE_EASE match the documented curves', () => {
    expect(MOTION_EASE).toBe(easeInOutCubic);
    expect(FADE_EASE).toBe(easeOutCubic);
    expect(tween(0.5, 0, 1)).toBeCloseTo(easeInOutCubic(0.5));
    expect(fadeWindow(0.5, { inAt: 0, inDuration: 1, outAt: 2, outDuration: 1 })).toBeCloseTo(
      easeOutCubic(0.5),
    );
    expect(stagger(0.5, { index: 0, start: 0, step: 1, duration: 1 })).toBeCloseTo(
      easeOutCubic(0.5),
    );
  });
});
