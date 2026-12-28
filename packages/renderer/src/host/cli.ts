#!/usr/bin/env node
/** @layout CLI entry point: still PNG, checks, contact sheets, MP4 export, and OSM fetch */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { createCanvas } from '@napi-rs/canvas';

import { renderFrame, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { runOsmCli } from './osm.ts';
import { type RenderOptions, renderVideo } from './render.ts';
import { contactSheet, type ContactSheetOptions, verifyVideo } from './verify.ts';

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
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected a number for ${flag}, got "${value}"`);
  }
  return parsed;
}

const USAGE =
  'Usage: bun packages/renderer/src/host/cli.ts <video.ts> [--out path] [--start s] [--duration s] [--fps n] [--scale n] [--crf n] [--audio path] [--still s --png path] [--sheet] [--sheet-out path] [--check] [--cols n] [--tile n] [--samples n] [--times a,b,c]\n' +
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
  const [entry, ...rest] = argv;
  if (!entry) {
    throw new Error(USAGE);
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
    if (flag === '--sheet' || flag === '--check') {
      applyFlag(args, flag);
    } else {
      applyFlag(args, flag, rest[++i]);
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

if (process.argv[2] === 'osm') {
  await runOsmCli(process.argv.slice(3));
} else {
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
  registerBundledFonts();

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
      console.log(
        `[${issue.severity}] t=${issue.time.toFixed(3)}s ${issue.kind}: ${issue.message}`,
      );
    }
    console.log(`Checked ${report.frames} frames: ${report.issues.length} issue(s)`);
    if (!report.ok) {
      process.exitCode = 1;
    }
  }

  if (sheet) {
    const { path, times } = contactSheet(video, projectDir, sheetOptions);
    console.log(`Wrote ${path} (${times.length} frames)`);
  }

  if (still === undefined && !check && !sheet) {
    await renderVideo(video, projectDir, options);
  }
}
