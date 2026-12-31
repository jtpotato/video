#!/usr/bin/env node
/** @layout CLI entry point: still PNG, checks, contact sheets, and MP4 export */
import './font-env.ts';

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { formatDiagnostic } from '../core/diagnostics.ts';
import { markerEntries } from '../core/timeline.ts';
import type { VideoSpec } from '../core/video.ts';
import { type BrowserFrameHost, openBrowserFrames } from './browser-frames.ts';
import { VIDEO_CLI_USAGE } from './cli-flags.ts';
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
  contactSheetOnHost,
  type ContactSheetOptions,
  type VerifyIssue,
  type VerifyReport,
  verifyVideoOnHost,
  verifyWithSheetOnHost,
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
  sweep?: boolean | 'samples';
}

function numberArg(value: string, flag: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number for ${flag}, got "${value}"`);
  }
  return parsed;
}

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

const BOOLEAN_FLAGS = new Set([
  '--sheet',
  '--check',
  '--json',
  '--progress',
  '--no-sweep',
  '--sweep-samples',
]);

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
  if (flag === '--no-sweep') {
    args.sweep = false;
    return true;
  }
  if (flag === '--sweep-samples') {
    args.sweep = 'samples';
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

async function writeStill(
  host: BrowserFrameHost,
  projectDir: string,
  out: string,
  time: number,
): Promise<void> {
  const png = await host.still(time);
  const outPath = resolve(projectDir, out);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, png);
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
  const sweptNote = report.sweptFrames ? ` (${report.sweptFrames} swept)` : '';
  console.log(
    `${prefix}Checked ${report.frames} frames${sweptNote}: ${errors} error(s), ${warnings} warning(s)${sheetNote}`,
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

async function runStill(context: SceneContext, host?: BrowserFrameHost): Promise<void> {
  const { projectDir, args, paths } = context;
  if (!host || args.still === undefined) {
    return;
  }
  if (args.poster !== undefined && args.png === undefined) {
    return;
  }
  await writeStill(host, projectDir, args.png ?? paths.still, args.still);
}

async function runPoster(context: SceneContext, host?: BrowserFrameHost): Promise<void> {
  const { projectDir, args } = context;
  if (!host || args.poster === undefined) {
    return;
  }
  await writeStill(host, projectDir, args.poster, args.still ?? 0);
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

async function runVerify(context: SceneContext, host?: BrowserFrameHost): Promise<void> {
  const { video, projectDir, args, prefix, paths } = context;
  if (!host || !args.check) {
    return;
  }
  const options = {
    ...args.sheetOptions,
    scale: args.verifyScale,
    ...(args.sweep === undefined ? {} : { sweep: args.sweep }),
  };
  if (!args.sheet) {
    recordReport(context, await verifyVideoOnHost(video, host, options), paths.sheet);
    return;
  }
  const out = args.sheetOptions.out ?? paths.sheet;
  const { report, path, times } = await verifyWithSheetOnHost(video, host, projectDir, {
    ...options,
    out,
  });
  recordReport(context, report, paths.sheet);
  if (!args.json) {
    console.log(`${prefix}Wrote ${path} (${times.length} frames)`);
  }
}

async function runSheet(context: SceneContext, host?: BrowserFrameHost): Promise<void> {
  const { video, projectDir, args, paths, prefix } = context;
  if (!host || !args.sheet || args.check) {
    return;
  }
  const sheetOptions = { ...args.sheetOptions, out: args.sheetOptions.out ?? paths.sheet };
  const { path, times } = await contactSheetOnHost(video, host, projectDir, sheetOptions);
  if (!args.json) {
    console.log(`${prefix}Wrote ${path} (${times.length} frames)`);
  }
}

function progressPrinter(progress: RenderProgress): void {
  console.log(JSON.stringify({ type: 'progress', ...progress }));
}

function needsBrowserFrames(args: Args): boolean {
  return args.still !== undefined || args.poster !== undefined || args.check || args.sheet;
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
  const host = needsBrowserFrames(args)
    ? await openBrowserFrames(scene.path, projectDir)
    : undefined;
  try {
    await runStill(context, host);
    await runPoster(context, host);
    runMarkers(context);
    await runVerify(context, host);
    await runSheet(context, host);
  } finally {
    await host?.close();
  }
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
  console.log(VIDEO_CLI_USAGE);
} else {
  await main();
}
