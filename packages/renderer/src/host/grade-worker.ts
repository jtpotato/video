/** @layout Child-process grader: applies the film look to raw frames and encodes an H.264 segment */

import './font-env.ts';

import { once } from 'node:events';

import { type Canvas, createCanvas } from '@napi-rs/canvas';

import { Frame } from '../core/frame.ts';
import { prepareFilmFrame, type VideoSpec } from '../core/video.ts';
import { drawFilmOptics, filmOpticsNeeded, gradeFilmPixelsTo } from '../draw/film.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';
import { buildSegmentArgs, type RenderJob, spawnFFmpeg } from './render.ts';
import { importSceneEntry } from './scenes.ts';

function parseJob(argv: string[]): RenderJob {
  const raw = argv[2];
  if (!raw) {
    throw new Error('Missing grade job JSON argument');
  }
  return JSON.parse(raw) as RenderJob;
}

async function loadVideo(entry: string): Promise<VideoSpec> {
  return importSceneEntry(entry);
}

interface GradeContext {
  video: VideoSpec;
  canvas: Canvas;
  ctx: CanvasRenderingContext2D;
  probeCtx: CanvasRenderingContext2D;
  image: ImageData;
  out: Uint8ClampedArray;
  frameBytes: number;
  stdin: NodeJS.WritableStream;
  pending?: Promise<unknown>;
  job: RenderJob;
}

function writeFrame(context: GradeContext, pixels: Uint8Array): void {
  if (!context.stdin.write(pixels)) {
    context.pending = once(context.stdin, 'drain');
  }
}

function gradedPixels(context: GradeContext, bytes: Uint8Array, time: number): Uint8Array {
  const { video, ctx, probeCtx, image, out, job } = context;
  const request = prepareFilmFrame(video, probeCtx, time);
  if (!request) {
    return bytes;
  }
  let source: Uint8Array | Uint8ClampedArray = bytes;
  if (filmOpticsNeeded(request, job.height / 1080)) {
    image.data.set(bytes);
    ctx.putImageData(image, 0, 0);
    drawFilmOptics(new Frame(ctx, { width: job.width, height: job.height, time }), request);
    source = ctx.getImageData(0, 0, job.width, job.height).data;
  }
  gradeFilmPixelsTo({ request, source, target: out, width: job.width, height: job.height });
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}

async function gradeFrame(context: GradeContext, bytes: Uint8Array, index: number): Promise<void> {
  if (context.pending) {
    await context.pending;
    context.pending = undefined;
  }
  const time = context.job.start + index / context.job.fps;
  writeFrame(context, gradedPixels(context, bytes, time));
}

async function pumpFrames(context: GradeContext, stdin: NodeJS.ReadableStream): Promise<void> {
  const frame = Buffer.allocUnsafe(context.frameBytes);
  let filled = 0;
  let index = 0;
  for await (const chunk of stdin) {
    const incoming = chunk as Buffer;
    let offset = 0;
    while (offset < incoming.length) {
      const take = Math.min(context.frameBytes - filled, incoming.length - offset);
      incoming.copy(frame, filled, offset, offset + take);
      filled += take;
      offset += take;
      if (filled === context.frameBytes) {
        await gradeFrame(context, frame, index);
        filled = 0;
        index += 1;
      }
    }
  }
}

async function runJob(job: RenderJob): Promise<void> {
  registerBundledFonts();
  registerHostPlatform();
  const video = await loadVideo(job.entry);
  const { child, finished } = spawnFFmpeg(job.ffmpeg, buildSegmentArgs(job, job.out));
  const canvas = createCanvas(job.width, job.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const probe = createCanvas(1, 1);
  const probeCtx = probe.getContext('2d') as unknown as CanvasRenderingContext2D;
  const context: GradeContext = {
    video,
    canvas,
    ctx,
    probeCtx,
    image: ctx.createImageData(job.width, job.height),
    out: new Uint8ClampedArray(job.width * job.height * 4),
    frameBytes: job.width * job.height * 4,
    stdin: child.stdin,
    job,
  };
  try {
    await pumpFrames(context, process.stdin);
    if (context.pending) {
      await context.pending;
    }
    child.stdin.end();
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
