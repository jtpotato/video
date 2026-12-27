import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { renderFrame, type VideoSpec } from '../core/video.ts';
import { renderVideo, type RenderOptions } from './render.ts';

interface Args {
  entry: string;
  options: RenderOptions;
  still?: number;
  png?: string;
}

function parseArgs(argv: string[]): Args {
  const [entry, ...rest] = argv;
  if (!entry) {
    throw new Error(
      'Usage: bun packages/renderer/src/host/cli.ts <video.ts> [--out path] [--start s] [--duration s] [--fps n] [--scale n] [--crf n] [--audio path] [--still s --png path]',
    );
  }
  const options: RenderOptions = {};
  let still: number | undefined;
  let png: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!;
    const value = rest[++i];
    if (value === undefined) throw new Error(`Missing value for ${flag}`);
    switch (flag) {
      case '--out': options.out = value; break;
      case '--start': options.start = Number(value); break;
      case '--duration': options.duration = Number(value); break;
      case '--fps': options.fps = Number(value); break;
      case '--scale': options.scale = Number(value); break;
      case '--crf': options.crf = Number(value); break;
      case '--audio': options.audio = value; break;
      case '--still': still = Number(value); break;
      case '--png': png = value; break;
      default: throw new Error(`Unknown flag: ${flag}`);
    }
  }
  return { entry, options, still, png };
}

const { entry, options, still, png } = parseArgs(process.argv.slice(2));
const entryPath = resolve(entry);
const module = (await import(pathToFileURL(entryPath).href)) as { default?: VideoSpec };
const video = module.default;
if (!video || typeof video.render !== 'function') {
  throw new Error(`${entryPath} must export a default VideoSpec with a render(frame) function`);
}
const projectDir = dirname(dirname(entryPath)); // videos/<name>/src/video.ts -> videos/<name>

if (still !== undefined) {
  const canvas = createCanvas(video.width, video.height);
  renderFrame(video, canvas.getContext('2d') as unknown as CanvasRenderingContext2D, still);
  const outPath = resolve(projectDir, png ?? `output/still-${still}.png`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, canvas.toBuffer('image/png'));
  console.log(`Wrote ${outPath}`);
} else {
  await renderVideo(video, projectDir, options);
}
