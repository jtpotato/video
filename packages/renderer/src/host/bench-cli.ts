#!/usr/bin/env node
/**
 * @layout CLI wrapper for renderer benchmarks and baseline comparison
 *
 * Run the built-in synthetic renderer benchmarks (or a real video) and compare
 * median frame times against a saved baseline.
 *
 * ```bash
 * bun packages/renderer/src/host/bench-cli.ts --save bench.json
 * bun packages/renderer/src/host/bench-cli.ts --baseline bench.json --max-regression 10
 * ```
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { VideoSpec } from '../core/video.ts';
import {
  type BenchmarkCase,
  type BenchmarkOptions,
  type BenchmarkReport,
  benchmarkVideo,
  compareReports,
  defaultBenchmarks,
  formatComparison,
  formatReport,
  runBenchmarks,
} from './benchmark.ts';

interface BenchArgs {
  options: BenchmarkOptions;
  save?: string;
  baseline?: string;
  maxRegression?: number;
  filter?: string[];
  video?: string;
  json: boolean;
}

const USAGE =
  'Usage: bun packages/renderer/src/host/bench-cli.ts [--save path] [--baseline path] [--max-regression pct] [--filter name,name] [--video video.ts] [--iterations n] [--warmup n] [--samples n] [--scale n] [--json]';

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
  '--video': (args, value) => {
    args.video = value;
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
};

function parseArgs(argv: string[]): BenchArgs {
  const args: BenchArgs = { options: {}, json: false };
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

async function loadVideoCase(entry: string): Promise<BenchmarkCase> {
  const entryPath = resolve(entry);
  const module = (await import(pathToFileURL(entryPath).href)) as { default?: VideoSpec };
  if (!module.default) {
    throw new Error(`${entryPath} must export a default VideoSpec`);
  }
  return benchmarkVideo(module.default);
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

const args = parseArgs(process.argv.slice(2));
const available = defaultBenchmarks();
if (args.video) {
  available.push(await loadVideoCase(args.video));
}
const cases = selectCases(available, args.filter);
const report = runBenchmarks(cases, args.options);
const baseline = args.baseline ? loadBaseline(resolve(args.baseline)) : undefined;
const comparison = baseline ? compareReports(report, baseline) : undefined;
if (args.save) {
  saveReport(report, args.save);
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
