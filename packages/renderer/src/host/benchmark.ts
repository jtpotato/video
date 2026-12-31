/** @layout Benchmark runner, statistics, and baseline reports */

import './font-env.ts';

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { createCanvas } from '@napi-rs/canvas';

import { renderFrame, type VideoSpec } from '../core/video.ts';
import { createDefaultCases } from './benchmark-cases.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';

export interface BenchLockOptions {
  waitMs?: number;
  onWait?: () => void;
}

const BENCH_LOCK_WAIT_MS = 90_000;
const BENCH_LOCK_POLL_MS = 250;

function benchLockPath(): string {
  return join(tmpdir(), 'video-bench.lock');
}

function acquireBenchLock(): boolean {
  try {
    mkdirSync(benchLockPath());
  } catch {
    return false;
  }
  writeFileSync(join(benchLockPath(), 'pid'), String(process.pid));
  return true;
}

function releaseBenchLock(): void {
  rmSync(benchLockPath(), { recursive: true, force: true });
}

function benchLockIsStale(): boolean {
  try {
    const pid = Number(readFileSync(join(benchLockPath(), 'pid'), 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) {
      return false;
    }
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((settle) => {
    setTimeout(settle, ms);
  });
}

export async function withBenchLock<T>(
  fn: () => Promise<T> | T,
  options: BenchLockOptions = {},
): Promise<T> {
  const deadline = Date.now() + (options.waitMs ?? BENCH_LOCK_WAIT_MS);
  let held = acquireBenchLock();
  let announced = false;
  while (!held) {
    if (!announced) {
      announced = true;
      options.onWait?.();
    }
    if (benchLockIsStale()) {
      releaseBenchLock();
    } else if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for the bench lock: ${benchLockPath()}`);
    } else {
      await sleep(BENCH_LOCK_POLL_MS);
    }
    held = acquireBenchLock();
  }
  const release = () => releaseBenchLock();
  process.once('exit', release);
  try {
    return await fn();
  } finally {
    process.off('exit', release);
    release();
  }
}

export interface BenchmarkCase {
  name: string;
  video: VideoSpec;
  times?: number[];
}

export interface BenchmarkOptions {
  warmup?: number;
  iterations?: number;
  samples?: number;
  scale?: number;
}

export interface BenchmarkStats {
  minMs: number;
  medianMs: number;
  meanMs: number;
  p95Ms: number;
  maxMs: number;
  fps: number;
  samples: number;
}

export interface BenchmarkResult {
  name: string;
  width: number;
  height: number;
  frames: number;
  times: number[];
  stats: BenchmarkStats;
}

export interface BenchmarkReport {
  createdAt: string;
  environment: { bun: string; platform: string; arch: string; cpu: string };
  options: Required<BenchmarkOptions>;
  results: BenchmarkResult[];
}

export interface ComparisonEntry {
  name: string;
  baselineMs: number;
  currentMs: number;
  deltaMs: number;
  changePct: number;
}

export interface ComparisonReport {
  entries: ComparisonEntry[];
  added: string[];
  removed: string[];
  worstRegressionPct: number;
}

export interface ResolvedOptions extends Required<BenchmarkOptions> {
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

export function benchmarkVideo(video: VideoSpec): BenchmarkCase {
  return { name: `video:${video.name}`, video };
}

export function defaultBenchmarks(): BenchmarkCase[] {
  return createDefaultCases();
}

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
