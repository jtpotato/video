#!/usr/bin/env node
/**
 * @layout CLI entry point: still PNG, checks, contact sheets, and MP4 export
 *
 * Render a video project from the command line: still PNGs, frame verification,
 * contact sheets, and full MP4 export.
 *
 * ```bash
 * bun packages/renderer/src/host/cli.ts src/video.ts --still 8
 * bun packages/renderer/src/host/cli.ts src/video.ts --check --sheet
 * bun packages/renderer/src/host/cli.ts src/video.ts --duration 2 --scale 0.5 --out output/draft.mp4
 * ```
 */
import './font-env.ts';

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { createCanvas } from '@napi-rs/canvas';

import { formatDiagnostic } from '../core/diagnostics.ts';
import { markerEntries } from '../core/timeline.ts';
import { renderFrame, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { runInitCommand } from './init.ts';
import { registerHostPlatform } from './platform.ts';
import {
  type GifOptions,
  renderGif,
  type RenderOptions,
  type RenderProgress,
  renderVideo,
} from './render.ts';
import {
  importSceneEntry,
  resolveCliScenes,
  type ResolvedSceneEntry,
  type SceneOutputPaths,
  sceneOutputPaths,
} from './scenes.ts';
import {
  contactSheet,
  type ContactSheetOptions,
  type VerifyIssue,
  type VerifyReport,
  verifyVideo,
  verifyWithSheet,
} from './verify.ts';

interface Args {
  entries: string[];
  options: RenderOptions;
  still?: number;
  png?: string;
  poster?: string;
  gif?: string;
  gifFps?: number;
  end?: number;
  markers?: string;
  sheet: boolean;
  check: boolean;
  json: boolean;
  progress: boolean;
  sheetOptions: ContactSheetOptions;
  verifyScale?: number;
}

function numberArg(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number for ${flag}, got "${value}"`);
  }
  return parsed;
}

const USAGE =
  'Usage: bun packages/renderer/src/host/cli.ts [video.ts ...] [--out path] [--start s] [--duration s] [--end s] [--fps n] [--scale n] [--crf n] [--preset name] [--workers n] [--audio path] [--progress] [--still s --png path] [--poster [path]] [--gif path --gif-fps n] [--markers path] [--sheet] [--sheet-out path] [--check] [--json] [--cols n] [--tile n] [--samples n] [--times a,b,c]\n' +
  '       With no entry, runs every scene in the project scenes.json (or src/video.ts).\n' +
  '       bun packages/renderer/src/host/cli.ts init <name> [--port n]   scaffold a new video project';

type FlagHandler = (args: Args, value: string) => void;

function numFlag(flag: string, set: (args: Args, value: number) => void): FlagHandler {
  return (args, value) => set(args, numberArg(value, flag));
}

const FLAG_HANDLERS: Record<string, FlagHandler> = {
  '--out': (args, value) => {
    args.options.out = value;
  },
  '--start': numFlag('--start', (args, value) => {
    args.options.start = value;
  }),
  '--duration': numFlag('--duration', (args, value) => {
    args.options.duration = value;
  }),
  '--fps': numFlag('--fps', (args, value) => {
    args.options.fps = value;
  }),
  '--scale': numFlag('--scale', (args, value) => {
    args.options.scale = value;
  }),
  '--crf': numFlag('--crf', (args, value) => {
    args.options.crf = value;
  }),
  '--preset': (args, value) => {
    args.options.preset = value;
  },
  '--workers': numFlag('--workers', (args, value) => {
    args.options.workers = value;
  }),
  '--audio': (args, value) => {
    args.options.audio = value;
  },
  '--still': numFlag('--still', (args, value) => {
    args.still = value;
  }),
  '--png': (args, value) => {
    args.png = value;
  },
  '--gif': (args, value) => {
    args.gif = value;
  },
  '--gif-fps': numFlag('--gif-fps', (args, value) => {
    args.gifFps = value;
  }),
  '--end': numFlag('--end', (args, value) => {
    args.end = value;
  }),
  '--markers': (args, value) => {
    args.markers = value;
  },
  '--sheet-out': (args, value) => {
    args.sheetOptions.out = value;
  },
  '--cols': numFlag('--cols', (args, value) => {
    args.sheetOptions.columns = value;
  }),
  '--tile': numFlag('--tile', (args, value) => {
    args.sheetOptions.tileWidth = value;
  }),
  '--samples': numFlag('--samples', (args, value) => {
    args.sheetOptions.samples = value;
  }),
  '--times': (args, value) => {
    args.sheetOptions.times = value.split(',').map((v) => numberArg(v, '--times'));
  },
  '--verify-scale': numFlag('--verify-scale', (args, value) => {
    args.verifyScale = value;
  }),
};

const BOOLEAN_FLAGS = new Set(['--sheet', '--check', '--json', '--progress']);

function applyBooleanFlag(args: Args, flag: string): boolean {
  if (flag === '--sheet') {
    args.sheet = true;
    return true;
  }
  if (flag === '--check') {
    args.check = true;
    return true;
  }
  if (flag === '--json') {
    args.json = true;
    return true;
  }
  if (flag === '--progress') {
    args.progress = true;
    return true;
  }
  return false;
}

function applyFlag(args: Args, flag: string, value?: string): void {
  if (applyBooleanFlag(args, flag)) {
    return;
  }
  if (flag === '--poster') {
    args.poster = value ?? 'poster.png';
    return;
  }
  if (value === undefined) {
    throw new Error(`Missing value for ${flag}`);
  }
  const handler = FLAG_HANDLERS[flag];
  if (!handler) {
    throw new Error(`Unknown flag: ${flag}`);
  }
  handler(args, value);
}

function parsePosterArg(args: Args, argv: string[], index: number): number {
  const next = argv[index + 1];
  if (next !== undefined && !next.startsWith('--')) {
    applyFlag(args, '--poster', next);
    return index + 1;
  }
  applyFlag(args, '--poster');
  return index;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    entries: [],
    options: {},
    sheet: false,
    check: false,
    json: false,
    progress: false,
    sheetOptions: {},
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (BOOLEAN_FLAGS.has(arg)) {
      applyFlag(args, arg);
    } else if (arg === '--poster') {
      i = parsePosterArg(args, argv, i);
    } else if (arg.startsWith('--')) {
      applyFlag(args, arg, argv[++i]);
    } else {
      args.entries.push(arg);
    }
  }
  return args;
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

function assertSingleScenePaths(args: Args, multi: boolean): void {
  if (!multi) {
    return;
  }
  if (args.png) {
    throw new Error('--png cannot be used with multiple scenes');
  }
  if (args.poster) {
    throw new Error('--poster cannot be used with multiple scenes');
  }
  if (args.gif) {
    throw new Error('--gif cannot be used with multiple scenes');
  }
  if (args.markers) {
    throw new Error('--markers cannot be used with multiple scenes');
  }
  if (args.sheetOptions.out) {
    throw new Error('--sheet-out cannot be used with multiple scenes');
  }
  if (args.options.out) {
    throw new Error('--out cannot be used with multiple scenes');
  }
}

async function loadSceneVideo(scene: ResolvedSceneEntry): Promise<VideoSpec> {
  return importSceneEntry(scene.path);
}

function writeStill(video: VideoSpec, projectDir: string, out: string, time: number): void {
  const canvas = createCanvas(video.width, video.height);
  renderFrame(video, canvas.getContext('2d') as unknown as CanvasRenderingContext2D, time);
  const outPath = resolve(projectDir, out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, canvas.toBuffer('image/png'));
  console.log(`Wrote ${outPath}`);
}

interface SceneVerifyResult {
  scene: string;
  video: string;
  ok: boolean;
  frames: number;
  issues: VerifyIssue[];
  sheet?: string;
}

function printCheck(report: VerifyReport, prefix: string, sheet?: string): void {
  for (const issue of report.issues) {
    console.log(formatDiagnostic(issue, { prefix }));
  }
  const errors = report.issues.filter((issue) => issue.severity === 'error').length;
  const warnings = report.issues.length - errors;
  const sheetNote = sheet ? ` · sheet: ${sheet}` : '';
  console.log(
    `${prefix}Checked ${report.frames} frames: ${errors} error(s), ${warnings} warning(s)${sheetNote}`,
  );
}

interface SceneContext {
  video: VideoSpec;
  projectDir: string;
  args: Args;
  paths: SceneOutputPaths;
  prefix: string;
  entry: string;
  sceneName: string;
  results: SceneVerifyResult[];
}

function runStill(context: SceneContext): void {
  const { video, projectDir, args, paths } = context;
  if (args.still === undefined) {
    return;
  }
  if (args.poster !== undefined && args.png === undefined) {
    return;
  }
  writeStill(video, projectDir, args.png ?? paths.still, args.still);
}

function runPoster(context: SceneContext): void {
  const { video, projectDir, args } = context;
  if (args.poster === undefined) {
    return;
  }
  writeStill(video, projectDir, args.poster, args.still ?? 0);
}

function markerJson(video: VideoSpec): string {
  const markers = markerEntries(video.markers)
    .map(([name, time]) => ({ name, time }))
    .sort((a, b) => a.time - b.time || a.name.localeCompare(b.name));
  return `${JSON.stringify({ video: video.name, duration: video.duration, markers }, null, 2)}\n`;
}

function runMarkers(context: SceneContext): void {
  const { video, projectDir, args } = context;
  if (args.markers === undefined) {
    return;
  }
  const outPath = resolve(projectDir, args.markers);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, markerJson(video));
  console.log(`Wrote ${outPath}`);
}

function recordReport(context: SceneContext, report: VerifyReport, sheet?: string): void {
  const { video, projectDir, args, prefix, sceneName, results } = context;
  if (!report.ok) {
    process.exitCode = 1;
  }
  if (args.json) {
    const result: SceneVerifyResult = {
      scene: sceneName,
      video: video.name,
      ok: report.ok,
      frames: report.frames,
      issues: report.issues,
    };
    if (sheet) {
      result.sheet = resolve(projectDir, sheet);
    }
    results.push(result);
    return;
  }
  printCheck(report, prefix, sheet);
}

function runVerify(context: SceneContext): void {
  const { video, projectDir, args, prefix, paths } = context;
  if (!args.check) {
    return;
  }
  const options = { ...args.sheetOptions, scale: args.verifyScale };
  if (!args.sheet) {
    recordReport(context, verifyVideo(video, options), paths.sheet);
    return;
  }
  const out = args.sheetOptions.out ?? paths.sheet;
  const { report, path, times } = verifyWithSheet(video, projectDir, { ...options, out });
  recordReport(context, report, paths.sheet);
  if (!args.json) {
    console.log(`${prefix}Wrote ${path} (${times.length} frames)`);
  }
}

function runSheet(context: SceneContext): void {
  const { video, projectDir, args, paths, prefix } = context;
  if (!args.sheet || args.check) {
    return;
  }
  const sheetOptions = { ...args.sheetOptions, out: args.sheetOptions.out ?? paths.sheet };
  const { path, times } = contactSheet(video, projectDir, sheetOptions);
  if (!args.json) {
    console.log(`${prefix}Wrote ${path} (${times.length} frames)`);
  }
}

function progressPrinter(progress: RenderProgress): void {
  console.log(JSON.stringify({ type: 'progress', ...progress }));
}

function hasExtraOutput(args: Args): boolean {
  return args.poster !== undefined || args.gif !== undefined || args.markers !== undefined;
}

async function runGif(context: SceneContext): Promise<void> {
  const { video, projectDir, args } = context;
  if (args.gif === undefined) {
    return;
  }
  const options: GifOptions = {
    out: args.gif,
    start: args.options.start,
    end: args.end,
    duration: args.options.duration,
    fps: args.gifFps,
    scale: args.options.scale,
    ...(args.progress ? { onProgress: progressPrinter } : {}),
  };
  await renderGif(video, projectDir, options);
}

async function runRender(context: SceneContext): Promise<void> {
  const { video, projectDir, args, paths, entry } = context;
  if (args.still !== undefined || args.check || args.sheet || hasExtraOutput(args)) {
    return;
  }
  const options = {
    ...args.options,
    out: args.options.out ?? paths.render,
    entry,
    ...(args.progress ? { onProgress: progressPrinter } : {}),
  };
  await renderVideo(video, projectDir, options);
}

async function runScene(
  scene: ResolvedSceneEntry,
  args: Args,
  multi: boolean,
  results: SceneVerifyResult[],
): Promise<void> {
  const video = await loadSceneVideo(scene);
  const projectDir = findProjectDir(scene.path);
  const prefix = multi ? `[${scene.name}] ` : '';
  const paths = sceneOutputPaths(scene.name, multi, video.name, args.still ?? 0);
  const context: SceneContext = {
    video,
    projectDir,
    args,
    paths,
    prefix,
    entry: scene.path,
    sceneName: scene.name,
    results,
  };
  runStill(context);
  runPoster(context);
  runMarkers(context);
  runVerify(context);
  runSheet(context);
  await runGif(context);
  await runRender(context);
}

function flagTokens(argv: string[]): string[] {
  const tokens: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (BOOLEAN_FLAGS.has(arg)) {
      tokens.push(arg);
    } else if (arg in FLAG_HANDLERS) {
      tokens.push(arg, argv[++i] ?? '');
    }
  }
  return tokens;
}

async function spawnScene(
  entry: string,
  flags: string[],
  capture: boolean,
): Promise<{ code: number; stdout: string }> {
  const child = Bun.spawn([process.execPath, import.meta.path, entry, ...flags], {
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : ['inherit', 'inherit', 'inherit'],
    env: { ...process.env, VIDEO_MULTI_SCENES: '1' },
  });
  const stdout = capture ? await new Response(child.stdout).text() : '';
  return { code: await child.exited, stdout };
}

function mergeSceneReports(runs: { code: number; stdout: string }[]): string | undefined {
  const scenes = runs.flatMap(
    (run) => (JSON.parse(run.stdout) as { scenes: SceneVerifyResult[] }).scenes,
  );
  return JSON.stringify({ ok: scenes.every((scene) => scene.ok), scenes });
}

async function runScenesParallel(
  scenes: ResolvedSceneEntry[],
  argv: string[],
  json: boolean,
): Promise<number> {
  const flags = flagTokens(argv);
  const runs = await Promise.all(scenes.map((scene) => spawnScene(scene.path, flags, json)));
  if (json) {
    console.log(mergeSceneReports(runs));
  }
  return runs.find((run) => run.code !== 0)?.code ?? 0;
}

function parseAndValidate(argv: string[]): Args {
  const args = parseArgs(argv);
  if (args.json && !args.check) {
    throw new Error('--json requires --check');
  }
  if (args.end !== undefined && args.options.duration !== undefined) {
    throw new Error('Use --duration or --end, not both');
  }
  return args;
}

async function runSerial(
  scenes: ResolvedSceneEntry[],
  args: Args,
  multi: boolean,
): Promise<SceneVerifyResult[]> {
  registerBundledFonts();
  registerHostPlatform();
  const results: SceneVerifyResult[] = [];
  for (const scene of scenes) {
    await runScene(scene, args, multi, results);
  }
  return results;
}

function wantsDirectPass(args: Args): boolean {
  return args.check || args.sheet || args.still !== undefined;
}

async function main(): Promise<void> {
  const rawArgv = process.argv.slice(2);
  const args = parseAndValidate(rawArgv);
  const scenes = resolveCliScenes(process.cwd(), args.entries);
  const multi = scenes.length > 1 || process.env.VIDEO_MULTI_SCENES === '1';
  assertSingleScenePaths(args, multi);
  if (scenes.length > 1 && wantsDirectPass(args)) {
    process.exitCode = await runScenesParallel(scenes, rawArgv, args.json);
    return;
  }
  const results = await runSerial(scenes, args, multi);
  if (args.json) {
    console.log(JSON.stringify({ ok: results.every((result) => result.ok), scenes: results }));
  }
}

if (process.argv[2] === 'init') {
  runInitCommand(process.argv.slice(3));
} else if (process.argv[2] === '--help' || process.argv[2] === '-h') {
  console.log(USAGE);
} else {
  await main();
}
