/** @layout Headless Skia rendering piped as RGBA into ffmpeg (H.264 + AAC) */

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Writable } from 'node:stream';

import { type Canvas, createCanvas } from '@napi-rs/canvas';

import { renderFrame, totalFrames, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';

/** Options for `renderVideo()`. */
export interface RenderOptions {
  /** Output .mp4 path (default `<projectDir>/output/<video.name>.mp4`). */
  out?: string;
  /** Start time in seconds (default 0). */
  start?: number;
  /** Override video duration in seconds. */
  duration?: number;
  /** Override frames per second. */
  fps?: number;
  /** Resolution multiplier, e.g. 0.5 for a quick draft (default 1). */
  scale?: number;
  /** Override audio file (relative to `projectDir` or absolute). */
  audio?: string;
  /** ffmpeg executable (default `ffmpeg`). */
  ffmpeg?: string;
  /** H.264 CRF quality, lower is better (default 18). */
  crf?: number;
}

interface RenderPlan {
  video: VideoSpec;
  fps: number;
  start: number;
  frameCount: number;
  width: number;
  height: number;
  out: string;
  audioPath?: string;
  ffmpeg: string;
  crf: number;
}

function resolveAudio(
  video: VideoSpec,
  projectDir: string,
  options: RenderOptions,
): string | undefined {
  const audioOption = options.audio ?? video.audio;
  if (!audioOption) {
    return undefined;
  }
  const audioPath = resolve(projectDir, audioOption);
  if (!existsSync(audioPath)) {
    console.warn(`Audio not found, rendering without sound: ${audioPath}`);
    return undefined;
  }
  return audioPath;
}

function buildPlan(video: VideoSpec, projectDir: string, options: RenderOptions): RenderPlan {
  const fps = options.fps ?? video.fps;
  const start = options.start ?? 0;
  const duration = options.duration ?? video.duration;
  const scale = options.scale ?? 1;
  return {
    video,
    fps,
    start,
    frameCount: Math.max(1, Math.round(duration * fps)),
    width: Math.round(video.width * scale),
    height: Math.round(video.height * scale),
    out: resolve(projectDir, options.out ?? `output/${video.name}.mp4`),
    audioPath: resolveAudio(video, projectDir, options),
    ffmpeg: options.ffmpeg ?? 'ffmpeg',
    crf: options.crf ?? 18,
  };
}

function buildFFmpegArgs(plan: RenderPlan): string[] {
  const args = [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgba',
    '-video_size',
    `${plan.width}x${plan.height}`,
    '-framerate',
    String(plan.fps),
    '-i',
    'pipe:0',
  ];
  if (plan.audioPath) {
    args.push('-i', plan.audioPath);
  }
  args.push(
    '-map',
    '0:v:0',
    ...(plan.audioPath ? ['-map', '1:a:0'] : []),
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    String(plan.crf),
    '-pix_fmt',
    'yuv420p',
  );
  if (plan.audioPath) {
    args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  }
  args.push('-movflags', '+faststart', plan.out);
  return args;
}

function spawnFFmpeg(plan: RenderPlan) {
  const child = spawn(plan.ffmpeg, buildFFmpegArgs(plan), {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const finished = new Promise<void>((ok, fail) => {
    child.on('error', fail);
    child.on('close', (code) => {
      if (code === 0) {
        ok();
      } else {
        fail(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`));
      }
    });
  });
  return { child, finished };
}

async function streamFrames(params: {
  plan: RenderPlan;
  canvas: Canvas;
  ctx: CanvasRenderingContext2D;
  stdin: Writable;
}): Promise<void> {
  const { plan, canvas, ctx, stdin } = params;
  try {
    for (let i = 0; i < plan.frameCount; i++) {
      renderFrame(plan.video, ctx, plan.start + i / plan.fps);
      if (!stdin.write(canvas.data())) {
        await once(stdin, 'drain');
      }
      if ((i + 1) % Math.max(1, Math.round(plan.fps * 2)) === 0) {
        console.log(`Rendered ${i + 1}/${plan.frameCount} frames`);
      }
    }
  } finally {
    stdin.end();
  }
}

/**
 * Render a video deterministically with Skia and encode it with ffmpeg.
 *
 * Muxes `video.audio` (or `options.audio`) when the file exists; otherwise renders
 * silent video with a warning. Returns the absolute output path.
 *
 * @param video Video to render.
 * @param projectDir Video project directory used to resolve relative paths.
 * @param options Output path, time range, fps, scale, audio, ffmpeg, and CRF options.
 */
export async function renderVideo(
  video: VideoSpec,
  projectDir: string,
  options: RenderOptions = {},
): Promise<string> {
  registerBundledFonts();
  const plan = buildPlan(video, projectDir, options);
  mkdirSync(dirname(plan.out), { recursive: true });
  const { child, finished } = spawnFFmpeg(plan);
  const canvas = createCanvas(plan.width, plan.height);
  // Skia's 2D context implements the Canvas2D API used by Frame.
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  await streamFrames({ plan, canvas, ctx, stdin: child.stdin });
  await finished;
  console.log(`Wrote ${plan.out} (${plan.frameCount} frames @ ${plan.fps}fps)`);
  return plan.out;
}

export { totalFrames };
