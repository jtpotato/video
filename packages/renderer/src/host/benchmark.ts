/** @layout Benchmark runner, statistics, and baseline reports */

import './font-env.ts';

import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';

import { createCanvas } from '@napi-rs/canvas';

import { renderFrame, type VideoSpec } from '../core/video.ts';
import { createDefaultCases } from './benchmark-cases.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';

/** A named video workload to benchmark. */
export interface BenchmarkCase {
  /** Case name shown in reports. */
  name: string;
  /** Video to render. */
  video: VideoSpec;
  /** Explicit sample times in seconds; otherwise evenly spaced across the video. */
  times?: number[];
}

/** Options for `runBenchmarks()`. */
export interface BenchmarkOptions {
  /** Untimed passes over the sample times before measuring (default 2). */
  warmup?: number;
  /** Measured passes over the sample times (default 5). */
  iterations?: number;
  /** Number of evenly spaced sample frames per pass (default 12). */
  samples?: number;
  /** Canvas and Frame size multiplier (default 1). */
  scale?: number;
}

/** Summary statistics for frame durations in milliseconds. */
export interface BenchmarkStats {
  /** Minimum frame time in ms. */
  minMs: number;
  /** Median frame time in ms. */
  medianMs: number;
  /** Mean frame time in ms. */
  meanMs: number;
  /** 95th percentile frame time in ms. */
  p95Ms: number;
  /** Maximum frame time in ms. */
  maxMs: number;
  /** Median throughput in frames per second (1000 / medianMs). */
  fps: number;
  /** Number of timed frames. */
  samples: number;
}

/** Benchmark result for one case. */
export interface BenchmarkResult {
  /** Case name. */
  name: string;
  /** Rendered width in pixels. */
  width: number;
  /** Rendered height in pixels. */
  height: number;
  /** Number of sample frames per pass. */
  frames: number;
  /** Sample times in seconds. */
  times: number[];
  /** Timing statistics. */
  stats: BenchmarkStats;
}

/** Complete benchmark report. */
export interface BenchmarkReport {
  /** ISO timestamp when the report was created. */
  createdAt: string;
  /** Runtime and CPU information. */
  environment: { bun: string; platform: string; arch: string; cpu: string };
  /** Resolved benchmark options. */
  options: Required<BenchmarkOptions>;
  /** Per-case results. */
  results: BenchmarkResult[];
}

/** Comparison of one case against a baseline. */
export interface ComparisonEntry {
  /** Case name. */
  name: string;
  /** Baseline median frame time in ms. */
  baselineMs: number;
  /** Current median frame time in ms. */
  currentMs: number;
  /** Current minus baseline in ms. */
  deltaMs: number;
  /** Percent change in median frame time; positive means slower. */
  changePct: number;
}

/** Comparison of a current report against a saved baseline. */
export interface ComparisonReport {
  /** Cases present in both reports. */
  entries: ComparisonEntry[];
  /** Case names only in the current report. */
  added: string[];
  /** Case names only in the baseline. */
  removed: string[];
  /** Largest positive regression percentage, or 0 when there is none. */
  worstRegressionPct: number;
}

/** Benchmark options with defaults applied. */
export interface ResolvedOptions extends Required<BenchmarkOptions> {
  /** Canvas and Frame size multiplier. */
  scale: number;
}

function resolveOptions(options: BenchmarkOptions): ResolvedOptions {
  const warmup = Math.max(0, Math.floor(options.warmup ?? 2));
  const iterations = Math.max(1, Math.floor(options.iterations ?? 5));
  const samples = Math.max(1, Math.floor(options.samples ?? 12));
  const scale = options.scale ?? 1;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error(`Benchmark scale must be positive, got ${scale}`);
  }
  return { warmup, iterations, samples, scale };
}

function percentile(sorted: number[], p: number): number {
  const rank = Math.max(1, Math.ceil(p * sorted.length)) - 1;
  return sorted[Math.min(sorted.length - 1, rank)]!;
}

/**
 * Summary statistics for a set of frame durations in milliseconds.
 *
 * @param values Frame durations in ms; must be non-empty.
 */
export function summarize(values: number[]): BenchmarkStats {
  if (values.length === 0) {
    throw new Error('Cannot summarize an empty set of timings');
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianMs =
    sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : sorted[mid]!;
  const meanMs = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  return {
    minMs: sorted[0]!,
    medianMs,
    meanMs,
    p95Ms: percentile(sorted, 0.95),
    maxMs: sorted[sorted.length - 1]!,
    fps: medianMs > 0 ? 1000 / medianMs : 0,
    samples: sorted.length,
  };
}

function sampleFrameTimes(video: VideoSpec, count: number): number[] {
  const last = Math.max(0, video.duration - 1 / video.fps);
  if (count === 1) {
    return [0];
  }
  return Array.from({ length: count }, (_, index) => {
    const frame = Math.round(((last * index) / (count - 1)) * video.fps);
    return Math.min(last, frame / video.fps);
  });
}

function scaleVideo(video: VideoSpec, scale: number): VideoSpec {
  return {
    ...video,
    width: Math.max(1, Math.round(video.width * scale)),
    height: Math.max(1, Math.round(video.height * scale)),
  };
}

interface TimingContext {
  video: VideoSpec;
  ctx: CanvasRenderingContext2D;
  times: number[];
}

function createTimingContext(caseItem: BenchmarkCase, options: ResolvedOptions): TimingContext {
  const video = scaleVideo(caseItem.video, options.scale);
  const canvas = createCanvas(video.width, video.height);
  return {
    video,
    ctx: canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
    times: caseItem.times ?? sampleFrameTimes(video, options.samples),
  };
}

function measureCase(caseItem: BenchmarkCase, options: ResolvedOptions): BenchmarkResult {
  const { video, ctx, times } = createTimingContext(caseItem, options);
  for (let pass = 0; pass < options.warmup; pass++) {
    for (const time of times) {
      renderFrame(video, ctx, time);
    }
  }
  const durations: number[] = [];
  for (let pass = 0; pass < options.iterations; pass++) {
    for (const time of times) {
      const start = performance.now();
      renderFrame(video, ctx, time);
      durations.push(performance.now() - start);
    }
  }
  return {
    name: caseItem.name,
    width: video.width,
    height: video.height,
    frames: times.length,
    times,
    stats: summarize(durations),
  };
}

function environmentInfo() {
  return {
    bun: Bun.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model ?? 'unknown',
  };
}

/**
 * Warm up, then repeatedly render every case and collect frame-time statistics.
 *
 * @param cases Benchmark workloads to measure.
 * @param options Warmup, iteration, sample, and scale options.
 */
export function runBenchmarks(
  cases: BenchmarkCase[],
  options: BenchmarkOptions = {},
): BenchmarkReport {
  registerBundledFonts();
  registerHostPlatform();
  const resolved = resolveOptions(options);
  return {
    createdAt: new Date().toISOString(),
    environment: environmentInfo(),
    options: resolved,
    results: cases.map((caseItem) => measureCase(caseItem, resolved)),
  };
}

/** Wrap a `VideoSpec` as a named benchmark case. */
export function benchmarkVideo(video: VideoSpec): BenchmarkCase {
  return { name: `video:${video.name}`, video };
}

/** The built-in synthetic renderer workloads. */
export function defaultBenchmarks(): BenchmarkCase[] {
  return createDefaultCases();
}

/**
 * Compare the median frame times of a current report against a saved baseline.
 *
 * @param current Current benchmark report.
 * @param baseline Saved baseline report.
 */
export function compareReports(
  current: BenchmarkReport,
  baseline: BenchmarkReport,
): ComparisonReport {
  const byName = new Map(baseline.results.map((result) => [result.name, result]));
  const currentNames = new Set(current.results.map((result) => result.name));
  const entries = current.results.flatMap((result): ComparisonEntry[] => {
    const previous = byName.get(result.name);
    if (!previous) {
      return [];
    }
    const baselineMs = previous.stats.medianMs;
    const currentMs = result.stats.medianMs;
    const deltaMs = currentMs - baselineMs;
    return [
      {
        name: result.name,
        baselineMs,
        currentMs,
        deltaMs,
        changePct: baselineMs > 0 ? (deltaMs / baselineMs) * 100 : 0,
      },
    ];
  });
  return {
    entries,
    added: current.results
      .map((r) => r.name)
      .filter((name) => !byName.has(name))
      .sort(),
    removed: [...byName.keys()].filter((name) => !currentNames.has(name)).sort(),
    worstRegressionPct: Math.max(0, ...entries.map((entry) => entry.changePct)),
  };
}

function ms(value: number): string {
  return `${value.toFixed(2)}ms`;
}

function signedPct(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

/** Format a report as a human-readable frame-time table. */
export function formatReport(report: BenchmarkReport): string {
  const { bun, platform, arch } = report.environment;
  const { scale, warmup, iterations } = report.options;
  const header = `Benchmark: Bun ${bun}, ${platform} ${arch}, scale=${scale}, ${warmup} warmup / ${iterations} iterations`;
  const rows = report.results.map((result) =>
    [
      result.name.padEnd(18),
      String(result.frames).padStart(5),
      ms(result.stats.medianMs).padStart(9),
      ms(result.stats.p95Ms).padStart(9),
      ms(result.stats.meanMs).padStart(9),
      `${result.stats.fps.toFixed(0)}fps`.padStart(7),
    ].join('  '),
  );
  return [header, 'case                frames    median       p95      mean     fps', ...rows].join(
    '\n',
  );
}

/** Format a baseline comparison as a human-readable table. */
export function formatComparison(comparison: ComparisonReport): string {
  const rows = comparison.entries.map((entry) =>
    [
      entry.name.padEnd(18),
      ms(entry.baselineMs).padStart(9),
      ms(entry.currentMs).padStart(9),
      `${entry.deltaMs >= 0 ? '+' : ''}${ms(entry.deltaMs)}`.padStart(10),
      signedPct(entry.changePct).padStart(8),
    ].join('  '),
  );
  const lines = ['Comparison vs baseline (median frame time; + = slower)', ...rows];
  if (comparison.added.length > 0) {
    lines.push(`Added: ${comparison.added.join(', ')}`);
  }
  if (comparison.removed.length > 0) {
    lines.push(`Removed: ${comparison.removed.join(', ')}`);
  }
  lines.push(`Worst regression: ${signedPct(comparison.worstRegressionPct)}`);
  return lines.join('\n');
}
