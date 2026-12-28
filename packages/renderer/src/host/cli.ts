#!/usr/bin/env node
/**
 * @layout CLI entry point: still PNG, checks, contact sheets, MP4 export, and OSM fetch
 *
 * Render a video project from the command line: still PNGs, frame verification,
 * contact sheets, full MP4 export, and OSM basemap/route fetching.
 *
 * ```bash
 * bun packages/renderer/src/host/cli.ts src/video.ts --still 8
 * bun packages/renderer/src/host/cli.ts src/video.ts --check --sheet
 * bun packages/renderer/src/host/cli.ts src/video.ts --duration 2 --scale 0.5 --out output/draft.mp4
 * bun packages/renderer/src/host/cli.ts osm --bbox 127.05,37.64,127.14,37.71 --out src/data/basemap.json
 * ```
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createCanvas } from '@napi-rs/canvas';

import { renderFrame, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { runOsmCli } from './osm.ts';
import { registerHostPlatform } from './platform.ts';
import { type RenderOptions, renderVideo } from './render.ts';
import {
  resolveCliScenes,
  type ResolvedScene,
  type SceneOutputPaths,
  sceneOutputPaths,
} from './scenes.ts';
import {
  contactSheet,
  type ContactSheetOptions,
  type VerifyOptions,
  verifyVideo,
} from './verify.ts';

interface Args {
  entries: string[];
  options: RenderOptions;
  still?: number;
  png?: string;
  sheet: boolean;
  check: boolean;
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
  'Usage: bun packages/renderer/src/host/cli.ts [video.ts ...] [--out path] [--start s] [--duration s] [--fps n] [--scale n] [--crf n] [--workers n] [--audio path] [--still s --png path] [--sheet] [--sheet-out path] [--check] [--cols n] [--tile n] [--samples n] [--times a,b,c]\n' +
  '       With no entry, runs every scene in the project scenes.json (or src/video.ts).\n' +
  '       bun packages/renderer/src/host/cli.ts osm --bbox w,s,e,n --out src/data/basemap.json [--layers green,water,...] [--endpoint url]\n' +
  '       bun packages/renderer/src/host/cli.ts osm --route <relationId> --out src/data/line4.json [--endpoint url]';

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
    sheetOptions: {},
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--sheet' || arg === '--check') {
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

async function loadSceneVideo(scene: ResolvedScene): Promise<VideoSpec> {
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

function runCheck(video: VideoSpec, options: VerifyOptions, prefix: string): void {
  const report = verifyVideo(video, options);
  for (const issue of report.issues) {
    console.log(
      `${prefix}[${issue.severity}] t=${issue.time.toFixed(3)}s ${issue.kind}: ${issue.message}`,
    );
  }
  console.log(`${prefix}Checked ${report.frames} frames: ${report.issues.length} issue(s)`);
  if (!report.ok) {
    process.exitCode = 1;
  }
}

interface SceneContext {
  video: VideoSpec;
  projectDir: string;
  args: Args;
  paths: SceneOutputPaths;
  prefix: string;
  entry: string;
}

function runStill(context: SceneContext): void {
  const { video, projectDir, args, paths } = context;
  if (args.still === undefined) {
    return;
  }
  writeStill(video, projectDir, args.png ?? paths.still, args.still);
}

function runVerify(context: SceneContext): void {
  const { video, args, prefix } = context;
  if (!args.check) {
    return;
  }
  runCheck(video, { ...args.sheetOptions, scale: args.verifyScale }, prefix);
}

function runSheet(context: SceneContext): void {
  const { video, projectDir, args, paths, prefix } = context;
  if (!args.sheet) {
    return;
  }
  const sheetOptions = { ...args.sheetOptions, out: args.sheetOptions.out ?? paths.sheet };
  const { path, times } = contactSheet(video, projectDir, sheetOptions);
  console.log(`${prefix}Wrote ${path} (${times.length} frames)`);
}

async function runRender(context: SceneContext): Promise<void> {
  const { video, projectDir, args, paths, entry } = context;
  if (args.still !== undefined || args.check || args.sheet) {
    return;
  }
  const options = { ...args.options, out: args.options.out ?? paths.render, entry };
  await renderVideo(video, projectDir, options);
}

async function runScene(scene: ResolvedScene, args: Args, multi: boolean): Promise<void> {
  const video = await loadSceneVideo(scene);
  const projectDir = findProjectDir(scene.path);
  const prefix = multi ? `[${scene.name}] ` : '';
  const paths = sceneOutputPaths(scene.name, multi, video.name, args.still ?? 0);
  const context: SceneContext = { video, projectDir, args, paths, prefix, entry: scene.path };
  runStill(context);
  runVerify(context);
  runSheet(context);
  await runRender(context);
}

if (process.argv[2] === 'osm') {
  await runOsmCli(process.argv.slice(3));
} else if (process.argv[2] === '--help' || process.argv[2] === '-h') {
  console.log(USAGE);
} else {
  const args = parseArgs(process.argv.slice(2));
  const scenes = resolveCliScenes(process.cwd(), args.entries);
  const multi = scenes.length > 1;
  assertSingleScenePaths(args, multi);
  registerBundledFonts();
  registerHostPlatform();
  for (const scene of scenes) {
    await runScene(scene, args, multi);
  }
}
