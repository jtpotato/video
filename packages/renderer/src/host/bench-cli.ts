#!/usr/bin/env node
/** @layout CLI wrapper for renderer benchmarks and baseline comparison */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import type { VideoSpec } from '../core/video.ts';
import {
  type BenchmarkCase,
  type BenchmarkOptions,
  type BenchmarkReport,
  benchmarkVideo,
  compareReports,
  type ComparisonReport,
  defaultBenchmarks,
  formatComparison,
  formatReport,
  runBenchmarks,
  withBenchLock,
} from './benchmark.ts';
import { BENCH_CLI_USAGE } from './cli-flags.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';
import { renderVideo } from './render.ts';
import { importSceneEntry } from './scenes.ts';
import type { WebRenderStats } from './web-render.ts';

interface BenchArgs {
  options: BenchmarkOptions;
  save?: string;
  baseline?: string;
  maxRegression?: number;
  minFps?: number;
  filter?: string[];
  videos: string[];
  json: boolean;
  lock: boolean;
}

function numberArg(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number for ${flag}, got "${value}"`);
  }
  return parsed;
}

type FlagHandler = (args: BenchArgs, value: string) => void;

const numFlag =
  (flag: string, set: (args: BenchArgs, value: number) => void): FlagHandler =>
  (args, value) =>
    set(args, numberArg(value, flag));

const FLAG_HANDLERS: Record<string, FlagHandler> = {
  '--save': (args, value) => {
    args.save = value;
  },
  '--baseline': (args, value) => {
    args.baseline = value;
  },
  '--max-regression': numFlag('--max-regression', (args, value) => {
    args.maxRegression = value;
  }),
  '--filter': (args, value) => {
    args.filter = value
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
  },
  '--min-fps': numFlag('--min-fps', (args, value) => {
    args.minFps = value;
  }),
  '--video': (args, value) => {
    args.videos.push(value);
  },
  '--iterations': numFlag('--iterations', (args, value) => {
    args.options.iterations = value;
  }),
  '--warmup': numFlag('--warmup', (args, value) => {
    args.options.warmup = value;
  }),
  '--samples': numFlag('--samples', (args, value) => {
    args.options.samples = value;
  }),
  '--scale': numFlag('--scale', (args, value) => {
    args.options.scale = value;
  }),
  '--no-lock': (args) => {
    args.lock = false;
  },
};

function parseArgs(argv: string[]): BenchArgs {
  const args: BenchArgs = { options: {}, videos: [], json: false, lock: true };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (flag === '--help' || flag === '-h') {
      console.log(BENCH_CLI_USAGE);
      process.exit(0);
    }
    if (flag === '--json') {
      args.json = true;
      continue;
    }
    const handler = FLAG_HANDLERS[flag];
    if (!handler) {
      throw new Error(`Unknown flag: ${flag}\n${BENCH_CLI_USAGE}`);
    }
    const value = argv[++i];
    if (value === undefined) {
      throw new Error(`Missing value for ${flag}`);
    }
    handler(args, value);
  }
  return args;
}

function loadBaseline(path: string): BenchmarkReport {
  const data = JSON.parse(readFileSync(path, 'utf8')) as Partial<BenchmarkReport>;
  if (!Array.isArray(data.results)) {
    throw new Error(`Invalid baseline report (missing results): ${path}`);
  }
  return data as BenchmarkReport;
}

function findProjectDir(entryPath: string): string {
  let dir = dirname(entryPath);
  while (true) {
    if (existsSync(resolve(dir, 'package.json'))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      return dirname(entryPath);
    }
    dir = parent;
  }
}

async function loadVideo(
  entry: string,
): Promise<{ entryPath: string; video: VideoSpec; projectDir: string }> {
  const entryPath = resolve(entry);
  return {
    entryPath,
    projectDir: findProjectDir(entryPath),
    video: await importSceneEntry(entryPath, { context: entryPath }),
  };
}

const PIPELINE_FRAMES = 180;

function formatWebStats(name: string, stats: WebRenderStats): string {
  const phases = (['render', 'grade', 'encode', 'wait', 'transfer'] as const)
    .map((key) => `${key} ${stats.phases[key].median.toFixed(2)}`)
    .join(' · ');
  const loopFps = 1000 / stats.msPerFrame;
  const startup = stats.launchMs + stats.buildMs + stats.pageReadyMs;
  return [
    `web:${name}  pages ${stats.pages} · loop+scene-load ${stats.msPerFrame.toFixed(2)}ms/frame ${loopFps.toFixed(0)}fps · startup ${startup.toFixed(0)}ms (launch ${stats.launchMs.toFixed(0)} build ${stats.buildMs.toFixed(0)} pages ${stats.pageReadyMs.toFixed(0)}) · mux ${stats.muxMs.toFixed(0)}ms`,
    `web:${name}  phases median ms ${phases} (grade+encode async land in wait) · ${(stats.bytes / 1e6).toFixed(1)}MB h264`,
  ].join('\n');
}

interface PipelineResult {
  name: string;
  fps: number;
  text: string;
}

async function measurePipeline(
  entryPath: string,
  video: VideoSpec,
  projectDir: string,
): Promise<PipelineResult> {
  const out = join(tmpdir(), `video-bench-${process.pid}-${video.name}.mp4`);
  const duration = Math.min(video.duration, PIPELINE_FRAMES / video.fps);
  const frames = Math.round(duration * video.fps);
  let web: WebRenderStats | undefined;
  const started = performance.now();
  try {
    await renderVideo(video, projectDir, {
      entry: entryPath,
      out,
      duration,
      onProgress: () => {},
      onStats: (stats) => {
        web = stats;
      },
    });
  } finally {
    rmSync(out, { force: true });
  }
  const ms = performance.now() - started;
  const msPerFrame = ms / frames;
  const fps = 1000 / msPerFrame;
  const line = `pipeline:${video.name}  ${msPerFrame.toFixed(2)}ms/frame ${fps.toFixed(0)}fps (${frames} exported frames)`;
  return {
    name: video.name,
    fps,
    text: web ? `${line}\n${formatWebStats(video.name, web)}` : line,
  };
}

function selectCases(all: BenchmarkCase[], filter?: string[]): BenchmarkCase[] {
  const matched = all.filter(
    (caseItem) => !filter || filter.some((name) => caseItem.name.includes(name)),
  );
  if (matched.length === 0) {
    throw new Error(`No benchmark cases matched: ${filter?.join(', ')}`);
  }
  return matched;
}

function saveReport(report: BenchmarkReport, path: string): void {
  const outPath = resolve(path);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Wrote ${outPath}`);
}

interface LoadedVideo {
  entryPath: string;
  video: VideoSpec;
  projectDir: string;
}

async function loadVideos(entries: readonly string[]): Promise<LoadedVideo[]> {
  const loaded: LoadedVideo[] = [];
  for (const entry of entries) {
    loaded.push(await loadVideo(entry));
  }
  return loaded;
}

async function measureAll(
  cases: BenchmarkCase[],
  videos: readonly LoadedVideo[],
  args: BenchArgs,
): Promise<{ report: BenchmarkReport; pipelines: PipelineResult[] }> {
  const report = runBenchmarks(cases, args.options);
  const pipelines: PipelineResult[] = [];
  if (!args.json || args.minFps !== undefined) {
    for (const item of videos) {
      if (item.video.look !== undefined) {
        pipelines.push(await measurePipeline(item.entryPath, item.video, item.projectDir));
      }
    }
  }
  return { report, pipelines };
}

function printReport(
  report: BenchmarkReport,
  pipelines: readonly PipelineResult[],
  comparison?: ComparisonReport,
): void {
  console.log(formatReport(report));
  for (const pipeline of pipelines) {
    console.log(pipeline.text);
  }
  if (comparison) {
    console.log(`\n${formatComparison(comparison)}`);
  }
}

function reportFpsFloor(pipelines: readonly PipelineResult[], minFps: number): boolean {
  let ok = true;
  for (const pipeline of pipelines) {
    if (pipeline.fps < minFps) {
      console.error(
        `Pipeline ${pipeline.name} at ${pipeline.fps.toFixed(0)}fps is below ${minFps}fps`,
      );
      ok = false;
    }
  }
  return ok;
}

registerBundledFonts();
registerHostPlatform();
const args = parseArgs(process.argv.slice(2));
const available = defaultBenchmarks();
const loadedVideos = await loadVideos(args.videos);
for (const item of loadedVideos) {
  available.push(benchmarkVideo(item.video));
}
const cases = selectCases(available, args.filter);
const measure = (): Promise<{ report: BenchmarkReport; pipelines: PipelineResult[] }> =>
  measureAll(cases, loadedVideos, args);
const { report, pipelines } = args.lock
  ? await withBenchLock(measure, { onWait: () => console.log('waiting for bench slot') })
  : await measure();
const baseline = args.baseline ? loadBaseline(resolve(args.baseline)) : undefined;
const comparison = baseline ? compareReports(report, baseline) : undefined;
if (args.save) {
  saveReport(report, args.save);
}
if (args.json) {
  console.log(JSON.stringify({ report, comparison, pipelines }, null, 2));
} else {
  printReport(report, pipelines, comparison);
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
if (args.minFps !== undefined) {
  if (pipelines.length === 0) {
    console.error('No browser pipeline measured for --min-fps');
    process.exitCode = 1;
  } else if (!reportFpsFloor(pipelines, args.minFps)) {
    process.exitCode = 1;
  }
}
