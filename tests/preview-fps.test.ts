import { describe, expect, test } from 'bun:test';

import { formatFpsReadout, FpsMeter } from '../packages/renderer/src/host/preview.ts';

function feedFrameRate(meter: FpsMeter, fps: number, drawMs: number, windowMs: number) {
  const step = 1000 / fps;
  const frames = Math.floor((windowMs / 1000) * fps);
  let sample;
  for (let frame = 1; frame <= frames; frame += 1) {
    sample = meter.record(frame * step, drawMs);
  }
  return sample;
}

describe('FpsMeter', () => {
  test('reports rendered fps and average frame time once per window', () => {
    const meter = new FpsMeter(500);
    expect(meter.record(0, 10)).toBeUndefined();
    const sample = feedFrameRate(meter, 60, 10, 500);
    expect(sample?.fps).toBeCloseTo(60, 5);
    expect(sample?.frameMs).toBeCloseTo(10, 5);
  });

  test('does not emit samples more often than the window', () => {
    const meter = new FpsMeter(500);
    const samples = [];
    for (let frame = 0; frame < 120; frame += 1) {
      const sample = meter.record(frame * (1000 / 60), 4);
      if (sample) {
        samples.push(sample);
      }
    }
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.length).toBeLessThan(5);
    for (const sample of samples) {
      expect(sample.fps).toBeCloseTo(60, 5);
    }
  });

  test('reset discards the in-progress window', () => {
    const meter = new FpsMeter(500);
    meter.record(0, 10);
    meter.record(100, 10);
    meter.reset();
    expect(meter.record(200, 10)).toBeUndefined();
    expect(meter.record(700, 10)).toEqual({ fps: 2, frameMs: 10 });
  });
});

describe('formatFpsReadout', () => {
  test('formats rounded fps and one-decimal frame time', () => {
    expect(formatFpsReadout({ fps: 59.94, frameMs: 16.34 })).toBe('60 fps · 16.3 ms');
    expect(formatFpsReadout({ fps: 8.75, frameMs: 114.25 })).toBe('8.8 fps · 114.3 ms');
  });

  test('shows a placeholder before the first sample', () => {
    expect(formatFpsReadout(undefined)).toBe('…');
  });
});
