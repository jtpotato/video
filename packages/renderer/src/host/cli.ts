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
import { pathToFileURL } from 'node:url';

import { createCanvas } from '@napi-rs/canvas';

import { renderFrame, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { runInitCommand } from './init.ts';
import { registerHostPlatform } from './platform.ts';
import { type RenderOptions, type RenderProgress, renderVideo } from './render.ts';
import {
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
  'Usage: bun packages/renderer/src/host/cli.ts [video.ts ...] [--out path] [--start s] [--duration s] [--fps n] [--scale n] [--crf n] [--preset name] [--workers n] [--audio path] [--progress] [--still s --png path] [--sheet] [--sheet-out path] [--check] [--json] [--cols n] [--tile n] [--samples n] [--times a,b,c]\n' +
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

function applyFlag(args: Args, flag: string, value?: string): void {
  if (flag === '--sheet') {
    args.sheet = true;
    return;
  }
  if (flag === '--check') {
    args.check = true;
    return;
  }
  if (flag === '--json') {
    args.json = true;
    return;
  }
  if (flag === '--progress') {
    args.progress = true;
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
    if (arg === '--sheet' || arg === '--check' || arg === '--json' || arg === '--progress') {
      applyFlag(args, arg);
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
  if (args.sheetOptions.out) {
    throw new Error('--sheet-out cannot be used with multiple scenes');
  }
  if (args.options.out) {
    throw new Error('--out cannot be used with multiple scenes');
  }
}

async function loadSceneVideo(scene: ResolvedSceneEntry): Promise<VideoSpec> {
  const module = (await import(pathToFileURL(scene.path).href)) as { default?: VideoSpec };
  const video = module.default;
  if (!video || video.render === undefined) {
    throw new Error(
      `${scene.path} must export a default VideoSpec with a render function or layer list`,
    );
  }
  return video;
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
    console.log(
      `${prefix}[${issue.severity}] t=${issue.time.toFixed(3)}s ${issue.kind}: ${issue.message}`,
    );
  }
  const sheetNote = sheet ? ` · sheet: ${sheet}` : '';
  console.log(
    `${prefix}Checked ${report.frames} frames: ${report.issues.length} issue(s)${sheetNote}`,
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
  writeStill(video, projectDir, args.png ?? paths.still, args.still);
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

async function runRender(context: SceneContext): Promise<void> {
  const { video, projectDir, args, paths, entry } = context;
  if (args.still !== undefined || args.check || args.sheet) {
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
  runVerify(context);
  runSheet(context);
  await runRender(context);
}

const BOOLEAN_FLAGS = new Set(['--sheet', '--check', '--json', '--progress']);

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
