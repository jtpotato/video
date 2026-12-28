/** @layout Child-process worker: renders one frame range and encodes an H.264 segment */

import './font-env.ts';

import { pathToFileURL } from 'node:url';

import { createCanvas } from '@napi-rs/canvas';

import { type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';
import { buildSegmentArgs, type RenderJob, spawnFFmpeg, streamFrames } from './render.ts';

function parseJob(argv: string[]): RenderJob {
  const raw = argv[2];
  if (!raw) {
    throw new Error('Missing render job JSON argument');
  }
  return JSON.parse(raw) as RenderJob;
}

async function loadVideo(entry: string): Promise<VideoSpec> {
  const module = (await import(pathToFileURL(entry).href)) as { default?: VideoSpec };
  const video = module.default;
  if (!video || video.render === undefined) {
    throw new Error(
      `${entry} must export a default VideoSpec with a render function or layer list`,
    );
  }
  return video;
}

async function runJob(job: RenderJob): Promise<void> {
  registerBundledFonts();
  registerHostPlatform();
  const video = await loadVideo(job.entry);
  const { child, finished } = spawnFFmpeg(job.ffmpeg, buildSegmentArgs(job, job.out));
  const canvas = createCanvas(job.width, job.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  try {
    await streamFrames({
      range: { video, fps: job.fps, start: job.start, frameCount: job.frameCount },
      canvas,
      ctx,
      stdin: child.stdin,
      progressEvery: Math.max(1, Math.round(job.fps / 4)),
      onProgress: (rendered, total) => console.log(`progress ${rendered} ${total}`),
    });
    await finished;
  } catch (error) {
    child.kill();
    throw error;
  }
}

try {
  await runJob(parseJob(process.argv));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exit(1);
}
