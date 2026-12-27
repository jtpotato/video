import { describe, expect, test } from 'bun:test';

import type { VideoSpec } from '@video/renderer';
import {
  type BenchmarkReport,
  benchmarkVideo,
  compareReports,
  defaultBenchmarks,
  formatComparison,
  formatReport,
  runBenchmarks,
  summarize,
} from '@video/renderer/benchmark';

function report(results: { name: string; medianMs: number }[]): BenchmarkReport {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    environment: { bun: '1.5.0', platform: 'darwin', arch: 'arm64', cpu: 'test' },
    options: { warmup: 1, iterations: 2, samples: 3, scale: 1 },
    results: results.map(({ name, medianMs }) => ({
      name,
      width: 64,
      height: 64,
      frames: 3,
      times: [0, 0.5, 1],
      stats: {
        minMs: medianMs,
        medianMs,
        meanMs: medianMs,
        p95Ms: medianMs,
        maxMs: medianMs,
        fps: 1000 / medianMs,
        samples: 6,
      },
    })),
  };
}

describe('summarize', () => {
  test('computes min, median, mean, p95, max, fps and sample count', () => {
    const stats = summarize([5, 1, 9, 3, 7, 2, 4, 6, 10, 8]);
    expect(stats.minMs).toBe(1);
    expect(stats.medianMs).toBe(5.5);
    expect(stats.meanMs).toBe(5.5);
    expect(stats.p95Ms).toBe(10);
    expect(stats.maxMs).toBe(10);
    expect(stats.fps).toBeCloseTo(1000 / 5.5);
    expect(stats.samples).toBe(10);
  });

  test('rejects empty timings', () => {
    expect(() => summarize([])).toThrow('empty');
  });
});

describe('compareReports', () => {
  test('reports deltas, added/removed cases and worst regression', () => {
    const baseline = report([
      { name: 'shapes', medianMs: 2 },
      { name: 'text', medianMs: 4 },
      { name: 'old', medianMs: 1 },
    ]);
    const current = report([
      { name: 'shapes', medianMs: 2.5 },
      { name: 'text', medianMs: 3 },
      { name: 'new', medianMs: 1 },
    ]);
    const comparison = compareReports(current, baseline);
    expect(comparison.entries).toEqual([
      { name: 'shapes', baselineMs: 2, currentMs: 2.5, deltaMs: 0.5, changePct: 25 },
      { name: 'text', baselineMs: 4, currentMs: 3, deltaMs: -1, changePct: -25 },
    ]);
    expect(comparison.added).toEqual(['new']);
    expect(comparison.removed).toEqual(['old']);
    expect(comparison.worstRegressionPct).toBe(25);
  });

  test('formats comparison and report tables', () => {
    const comparison = compareReports(
      report([{ name: 'shapes', medianMs: 3 }]),
      report([{ name: 'shapes', medianMs: 2 }]),
    );
    expect(formatComparison(comparison)).toContain('+50.0%');
    expect(formatReport(report([{ name: 'shapes', medianMs: 2 }]))).toContain('shapes');
  });
});

describe('runBenchmarks', () => {
  test('warms up, measures every iteration and collects finite timings', () => {
    const video: VideoSpec = {
      name: 'tiny',
      width: 64,
      height: 64,
      fps: 10,
      duration: 1,
      render: (frame) => {
        frame.circle([frame.time * 10, 32], 8, { fill: '#58d5ff' });
      },
    };
    const result = runBenchmarks([benchmarkVideo(video)], {
      warmup: 1,
      iterations: 2,
      samples: 3,
      scale: 0.5,
    });
    expect(result.results).toHaveLength(1);
    const first = result.results[0]!;
    expect(first.name).toBe('video:tiny');
    expect(first.width).toBe(32);
    expect(first.frames).toBe(3);
    expect(first.stats.samples).toBe(6);
    expect(Number.isFinite(first.stats.medianMs)).toBe(true);
    expect(first.stats.medianMs).toBeGreaterThan(0);
  });

  test('rejects invalid scale', () => {
    expect(() => runBenchmarks(defaultBenchmarks(), { scale: 0 })).toThrow('positive');
  });
});

describe('defaultBenchmarks', () => {
  test('built-in workloads all render without errors', () => {
    const cases = defaultBenchmarks();
    expect(cases.length).toBeGreaterThanOrEqual(5);
    const report = runBenchmarks(cases, { warmup: 0, iterations: 1, samples: 1, scale: 0.1 });
    expect(report.results.map((r) => r.name)).toEqual(cases.map((c) => c.name));
    for (const result of report.results) {
      expect(Number.isFinite(result.stats.medianMs)).toBe(true);
    }
  });
});
