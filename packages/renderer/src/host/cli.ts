import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { renderFrame, type VideoSpec } from '../core/video.ts';
import { type RenderOptions, renderVideo } from './render.ts';
import { type ContactSheetOptions, contactSheet, verifyVideo } from './verify.ts';

interface Args {
  entry: string;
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
  if (!Number.isFinite(parsed)) throw new Error(`Expected a number for ${flag}, got "${value}"`);
  return parsed;
}

function parseArgs(argv: string[]): Args {
  const [entry, ...rest] = argv;
  if (!entry) {
    throw new Error(
      'Usage: bun packages/renderer/src/host/cli.ts <video.ts> [--out path] [--start s] [--duration s] [--fps n] [--scale n] [--crf n] [--audio path] [--still s --png path] [--sheet] [--check] [--cols n] [--tile n] [--samples n] [--times a,b,c]',
    );
  }
  const args: Args = {
    entry,
    options: {},
    sheet: false,
    check: false,
    sheetOptions: {},
  };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!;
    if (flag === '--sheet') {
      args.sheet = true;
      continue;
    }
    if (flag === '--check') {
      args.check = true;
      continue;
    }
    const value = rest[++i];
    if (value === undefined) throw new Error(`Missing value for ${flag}`);
    switch (flag) {
      case '--out':
        args.options.out = value;
        break;
      case '--start':
        args.options.start = numberArg(value, flag);
        break;
      case '--duration':
        args.options.duration = numberArg(value, flag);
        break;
      case '--fps':
        args.options.fps = numberArg(value, flag);
        break;
      case '--scale':
        args.options.scale = numberArg(value, flag);
        break;
      case '--crf':
        args.options.crf = numberArg(value, flag);
        break;
      case '--audio':
        args.options.audio = value;
        break;
      case '--still':
        args.still = numberArg(value, flag);
        break;
      case '--png':
        args.png = value;
        break;
      case '--cols':
        args.sheetOptions.columns = numberArg(value, flag);
        break;
      case '--tile':
        args.sheetOptions.tileWidth = numberArg(value, flag);
        break;
      case '--samples':
        args.sheetOptions.samples = numberArg(value, flag);
        break;
      case '--times':
        args.sheetOptions.times = value.split(',').map((v) => numberArg(v, flag));
        break;
      case '--verify-scale':
        args.verifyScale = numberArg(value, flag);
        break;
      default:
        throw new Error(`Unknown flag: ${flag}`);
    }
  }
  return args;
}

function findProjectDir(entryPath: string): string {
  let dir = dirname(entryPath);
  while (true) {
    if (existsSync(resolve(dir, 'package.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return dirname(entryPath);
    dir = parent;
  }
}

const { entry, options, still, png, sheet, check, sheetOptions, verifyScale } = parseArgs(
  process.argv.slice(2),
);
const entryPath = resolve(entry);
const module = (await import(pathToFileURL(entryPath).href)) as { default?: VideoSpec };
const video = module.default;
if (!video || video.render === undefined) {
  throw new Error(
    `${entryPath} must export a default VideoSpec with a render function or layer list`,
  );
}
const projectDir = findProjectDir(entryPath);

if (still !== undefined) {
  const canvas = createCanvas(video.width, video.height);
  renderFrame(video, canvas.getContext('2d') as unknown as CanvasRenderingContext2D, still);
  const outPath = resolve(projectDir, png ?? `output/still-${still}.png`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, canvas.toBuffer('image/png'));
  console.log(`Wrote ${outPath}`);
}

if (check) {
  const report = verifyVideo(video, { ...sheetOptions, scale: verifyScale });
  for (const issue of report.issues) {
    console.log(`[${issue.severity}] t=${issue.time.toFixed(3)}s ${issue.kind}: ${issue.message}`);
  }
  console.log(`Checked ${report.frames} frames: ${report.issues.length} issue(s)`);
  if (!report.ok) process.exitCode = 1;
}

if (sheet) {
  const { path, times } = contactSheet(video, projectDir, sheetOptions);
  console.log(`Wrote ${path} (${times.length} frames)`);
}

if (still === undefined && !check && !sheet) {
  await renderVideo(video, projectDir, options);
}
