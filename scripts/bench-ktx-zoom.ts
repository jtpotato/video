#!/usr/bin/env node
/**
 * @layout Repeatable benchmark for ktx city-zoom frame time
 *
 * Measures median `renderFrame` time for the ktx scene at the Seoul close-up
 * (t = 0.2–1.2s), the mid-journey wide glide, and the Busan close-up
 * (t = 10.4–11.3s), where the OSM city basemaps are drawn.
 *
 * ```bash
 * bun scripts/bench-ktx-zoom.ts --save bench-ktx.json
 * bun scripts/bench-ktx-zoom.ts --baseline bench-ktx.json --max-regression 10
 * ```
 */

import '../packages/renderer/src/host/font-env.ts';

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { resolveScene } from '@video/renderer';
import {
  type BenchmarkCase,
  type BenchmarkOptions,
  type BenchmarkReport,
  compareReports,
  formatComparison,
  formatReport,
  runBenchmarks,
} from '@video/renderer/benchmark';

import ktxScene from '../videos/south-korea/src/ktx.ts';

interface ZoomArgs {
  options: BenchmarkOptions;
  save?: string;
  baseline?: string;
  maxRegression?: number;
  json: boolean;
}

const USAGE =
  'Usage: bun scripts/bench-ktx-zoom.ts [--save path] [--baseline path] [--max-regression pct] [--iterations n] [--warmup n] [--scale n] [--json]';

const INNER = { width: 1920, height: 1080 };
const ktxVideo = await resolveScene(ktxScene);

function playbackTimes(start: number, end: number, fps = 60): number[] {
  const count = Math.round((end - start) * fps) + 1;
  return Array.from({ length: count }, (_, index) => start + index / fps);
}

function ktxZoomCases(): BenchmarkCase[] {
  const video = { ...ktxVideo, ...INNER };
  return [
    {
      name: 'ktx:seoul-zoom',
      video,
      times: [0.2, 0.4, 0.6, 0.8, 1.0, 1.2],
    },
    {
      name: 'ktx:wide',
      video,
      times: [4.2, 4.8, 5.4, 6.0, 6.6, 7.2],
    },
    {
      name: 'ktx:busan-zoom',
      video,
      times: [10.4, 10.6, 10.75, 10.9, 11.1, 11.3],
    },
    {
      name: 'ktx:seoul-play',
      video,
      times: playbackTimes(0.2, 1.2),
    },
    {
      name: 'ktx:busan-play',
      video,
      times: playbackTimes(10.4, 11.3),
    },
  ];
}

function numberValue(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number for ${flag}, got "${value}"`);
  }
  return parsed;
}

type FlagHandler = (args: ZoomArgs, value: string) => void;

const FLAG_HANDLERS: Record<string, FlagHandler> = {
  '--save': (args, value) => {
    args.save = value;
  },
  '--baseline': (args, value) => {
    args.baseline = value;
  },
  '--max-regression': (args, value) => {
    args.maxRegression = numberValue(value, '--max-regression');
  },
  '--iterations': (args, value) => {
    args.options.iterations = numberValue(value, '--iterations');
  },
  '--warmup': (args, value) => {
    args.options.warmup = numberValue(value, '--warmup');
  },
  '--scale': (args, value) => {
    args.options.scale = numberValue(value, '--scale');
  },
};

function parseArgs(argv: string[]): ZoomArgs {
  const args: ZoomArgs = { options: {}, json: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    if (flag === '--json') {
      args.json = true;
      continue;
    }
    const handler = FLAG_HANDLERS[flag];
    if (!handler) {
      throw new Error(`Unknown flag: ${flag}\n${USAGE}`);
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

const args = parseArgs(process.argv.slice(2));
const report = runBenchmarks(ktxZoomCases(), args.options);
const baseline = args.baseline ? loadBaseline(resolve(args.baseline)) : undefined;
const comparison = baseline ? compareReports(report, baseline) : undefined;

if (args.save) {
  const outPath = resolve(args.save);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Wrote ${outPath}`);
}
if (args.json) {
  console.log(JSON.stringify({ report, comparison }, null, 2));
} else {
  console.log(formatReport(report));
  if (comparison) {
    console.log(`\n${formatComparison(comparison)}`);
  }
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
