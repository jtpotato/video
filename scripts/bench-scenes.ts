#!/usr/bin/env node
/**
 * @layout Repeatable benchmark for the active video scenes
 *
 * Renders evenly spaced frames of every scene in the active video projects (or
 * a `--scenes` selection) and reports frame-time statistics. Pass `--flush` to
 * include the Skia `canvas.data()` readback the export pipeline performs, and
 * `--save`/`--baseline` for before/after comparison.
 *
 * ```bash
 * bun scripts/bench-scenes.ts --scenes south-korea/ktx --save bench-scenes.json
 * bun scripts/bench-scenes.ts --baseline bench-scenes.json --max-regression 10
 * ```
 */

import '../packages/renderer/src/host/font-env.ts';

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

import { createCanvas } from '@napi-rs/canvas';
import type { VideoSpec } from '@video/renderer';
import {
  type BenchmarkOptions,
  type BenchmarkReport,
  compareReports,
  formatComparison,
  formatReport,
  summarize,
} from '@video/renderer/benchmark';

import { renderFrame } from '../packages/renderer/src/core/video.ts';
import { registerBundledFonts } from '../packages/renderer/src/host/fonts.ts';
import { registerHostPlatform } from '../packages/renderer/src/host/platform.ts';

interface SceneArgs {
  options: BenchmarkOptions;
  scenes?: string[];
  flush: boolean;
  save?: string;
  baseline?: string;
  maxRegression?: number;
  json: boolean;
}

const USAGE =
  'Usage: bun scripts/bench-scenes.ts [--scenes project/scene,project/scene] [--samples n] [--iterations n] [--warmup n] [--scale n] [--flush] [--save path] [--baseline path] [--max-regression pct] [--json]';

const FLUSH_ARGS = new Set(['--flush']);
const STRING_FLAGS: Record<string, (args: SceneArgs, value: string) => void> = {
  '--save': (args, value) => {
    args.save = value;
  },
  '--baseline': (args, value) => {
    args.baseline = value;
  },
};

function numberValue(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number for ${flag}, got "${value}"`);
  }
  return parsed;
}

function setOption(args: SceneArgs, flag: string, value: string): void {
  if (flag === '--scenes') {
    args.scenes = value
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    return;
  }
  const stringFlag = STRING_FLAGS[flag];
  if (stringFlag) {
    stringFlag(args, value);
    return;
  }
  if (flag === '--max-regression') {
    args.maxRegression = numberValue(value, flag);
    return;
  }
  const key = flag.slice(2) as 'samples' | 'iterations' | 'warmup' | 'scale';
  args.options[key] = numberValue(value, flag);
}

function parseArgs(argv: string[]): SceneArgs {
  const args: SceneArgs = { options: {}, flush: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (flag === '--json') {
      args.json = true;
      continue;
    }
    if (FLUSH_ARGS.has(flag)) {
      args.flush = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined) {
      throw new Error(`Missing value for ${flag}\n${USAGE}`);
    }
    setOption(args, flag, value);
  }
  return args;
}

interface SceneEntry {
  name: string;
  entry: string;
}

function sceneEntries(): SceneEntry[] {
  const root = resolve(import.meta.dir, '..');
  const active = (
    JSON.parse(readFileSync(resolve(root, 'videos.json'), 'utf8')) as {
      active: string[];
    }
  ).active;
  const entries: SceneEntry[] = [];
  for (const project of active) {
    const dir = resolve(root, 'videos', project);
    const scenesPath = resolve(dir, 'scenes.json');
    const map = existsSync(scenesPath)
      ? (JSON.parse(readFileSync(scenesPath, 'utf8')) as { scenes: Record<string, string> }).scenes
      : { default: 'src/video.ts' };
    for (const [scene, file] of Object.entries(map)) {
      entries.push({ name: `${project}/${scene}`, entry: resolve(dir, file) });
    }
  }
  return entries;
}

function sampleTimes(duration: number, fps: number, count: number): number[] {
  const last = Math.max(0, duration - 1 / fps);
  if (count <= 1) {
    return [0];
  }
  return Array.from({ length: count }, (_, index) => {
    const frame = Math.round(((last * index) / (count - 1)) * fps);
    return Math.min(last, frame / fps);
  });
}

interface Measured {
  renderMs: number[];
  flushMs: number[];
}

interface Target {
  video: VideoSpec;
  ctx: CanvasRenderingContext2D;
  canvas: { data: () => Buffer };
  flush: boolean;
}

function timeFrame(target: Target, time: number): { render: number; flush: number } {
  const start = performance.now();
  renderFrame(target.video, target.ctx, time);
  const rendered = performance.now();
  if (!target.flush) {
    return { render: rendered - start, flush: 0 };
  }
  target.canvas.data();
  return { render: rendered - start, flush: performance.now() - rendered };
}

function runPasses(target: Target, times: number[], passes: number, record?: Measured): void {
  for (let pass = 0; pass < passes; pass++) {
    for (const time of times) {
      const sample = timeFrame(target, time);
      if (record) {
        record.renderMs.push(sample.render);
        if (target.flush) {
          record.flushMs.push(sample.render + sample.flush);
        }
      }
    }
  }
}

function measureScene(video: VideoSpec, times: number[], args: SceneArgs): Measured {
  const canvas = createCanvas(video.width, video.height);
  const target: Target = {
    video,
    ctx: canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
    canvas,
    flush: args.flush,
  };
  const warmup = Math.max(0, Math.floor(args.options.warmup ?? 2));
  const iterations = Math.max(1, Math.floor(args.options.iterations ?? 5));
  runPasses(target, times, warmup);
  const measured: Measured = { renderMs: [], flushMs: [] };
  runPasses(target, times, iterations, measured);
  return measured;
}

async function loadScene(entry: SceneEntry, args: SceneArgs) {
  const start = performance.now();
  const module = (await import(pathToFileURL(entry.entry).href)) as { default?: VideoSpec };
  const loadMs = performance.now() - start;
  if (!module.default) {
    throw new Error(`${entry.entry} must export a default VideoSpec`);
  }
  const video = module.default;
  const samples = Math.max(1, Math.floor(args.options.samples ?? 12));
  const times = sampleTimes(video.duration, video.fps, samples);
  const measured = measureScene(video, times, args);
  const display = args.flush ? measured.flushMs : measured.renderMs;
  const result = {
    name: entry.name,
    width: video.width,
    height: video.height,
    frames: times.length,
    times,
    stats: summarize(display),
  };
  console.log(
    `Loaded ${entry.name} in ${loadMs.toFixed(0)}ms (${video.duration}s, ${video.width}×${video.height})`,
  );
  return result;
}

function selectScenes(args: SceneArgs): SceneEntry[] {
  const all = sceneEntries();
  const selected = args.scenes
    ? all.filter((entry) => args.scenes!.some((name) => entry.name.includes(name)))
    : all;
  if (selected.length === 0) {
    throw new Error(`No scenes matched: ${args.scenes?.join(', ')}`);
  }
  return selected;
}

function buildReport(results: BenchmarkReport['results'], args: SceneArgs): BenchmarkReport {
  return {
    createdAt: new Date().toISOString(),
    environment: { bun: Bun.version, platform: process.platform, arch: process.arch, cpu: 'local' },
    options: {
      warmup: args.options.warmup ?? 2,
      iterations: args.options.iterations ?? 5,
      samples: args.options.samples ?? 12,
      scale: args.options.scale ?? 1,
    },
    results,
  };
}

function writeReport(args: SceneArgs, report: BenchmarkReport): void {
  if (!args.save) {
    return;
  }
  const outPath = resolve(args.save);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Wrote ${outPath}`);
}

function printReport(
  args: SceneArgs,
  report: BenchmarkReport,
  comparison: ReturnType<typeof compareReports> | undefined,
): void {
  if (args.json) {
    console.log(JSON.stringify({ report, comparison }, null, 2));
    return;
  }
  console.log(formatReport(report));
  if (comparison) {
    console.log(`\n${formatComparison(comparison)}`);
  }
  if (
    comparison &&
    args.maxRegression !== undefined &&
    comparison.worstRegressionPct > args.maxRegression
  ) {
    console.error(
      `Regression ${comparison.worstRegressionPct.toFixed(1)}% exceeds --max-regression ${args.maxRegression}%`,
    );
    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  registerBundledFonts();
  registerHostPlatform();
  const args = parseArgs(process.argv.slice(2));
  const selected = selectScenes(args);
  const results = [];
  for (const entry of selected) {
    results.push(await loadScene(entry, args));
  }
  const report = buildReport(results, args);
  const baseline = args.baseline
    ? (JSON.parse(readFileSync(resolve(args.baseline), 'utf8')) as BenchmarkReport)
    : undefined;
  const comparison = baseline ? compareReports(report, baseline) : undefined;
  writeReport(args, report);
  printReport(args, report, comparison);
}

await main();
