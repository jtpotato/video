/** @layout Browser-host video and GIF export entry points */

import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';

import { totalFrames, type VideoSpec } from '../core/video.ts';
import { openBrowserFrames } from './browser-frames.ts';
import { renderWebVideo, type WebRenderStats } from './web-render.ts';

export interface RenderProgress {
  rendered: number;
  total: number;
}

export interface RenderOptions {
  out?: string;
  start?: number;
  duration?: number;
  fps?: number;
  scale?: number;
  audio?: string;
  ffmpeg?: string;
  crf?: number;
  preset?: string;
  workers?: number;
  entry?: string;
  onProgress?: (progress: RenderProgress) => void;
  onStats?: (stats: WebRenderStats) => void;
}

interface RenderPlan {
  video: VideoSpec;
  projectDir: string;
  entry: string;
  out: string;
  width: number;
  height: number;
  fps: number;
  start: number;
  frameCount: number;
  audioPath?: string;
  ffmpeg: string;
  crf: number;
  preset: string;
  pageWorkers?: number;
  onProgress?: (progress: RenderProgress) => void;
  onStats?: (stats: WebRenderStats) => void;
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

function resolveTiming(
  video: VideoSpec,
  options: RenderOptions,
): { fps: number; start: number; scale: number; frameCount: number } {
  const fps = options.fps ?? video.fps;
  const start = options.start ?? 0;
  const duration = options.duration ?? video.duration;
  const scale = options.scale ?? 1;
  return { fps, start, scale, frameCount: Math.max(1, Math.round(duration * fps)) };
}

function buildPlan(video: VideoSpec, projectDir: string, options: RenderOptions): RenderPlan {
  if (!options.entry) {
    throw new Error(
      'Browser export needs the scene entry path (pass options.entry or run the CLI)',
    );
  }
  const { fps, start, scale, frameCount } = resolveTiming(video, options);
  return {
    video,
    projectDir,
    entry: resolve(projectDir, options.entry),
    fps,
    start,
    frameCount,
    width: Math.round(video.width * scale),
    height: Math.round(video.height * scale),
    out: resolve(projectDir, options.out ?? `output/${video.name}.mp4`),
    audioPath: resolveAudio(video, projectDir, options),
    ffmpeg: options.ffmpeg ?? 'ffmpeg',
    crf: options.crf ?? 18,
    preset: options.preset ?? 'fast',
    pageWorkers: options.workers,
    onProgress: options.onProgress,
    onStats: options.onStats,
  };
}

export async function renderVideo(
  video: VideoSpec,
  projectDir: string,
  options: RenderOptions = {},
): Promise<string> {
  const plan = buildPlan(video, projectDir, options);
  mkdirSync(dirname(plan.out), { recursive: true });
  plan.onProgress?.({ rendered: 0, total: plan.frameCount });
  if (plan.preset !== 'fast') {
    console.warn(
      `--preset ${plan.preset} is ignored by the browser host (hardware H.264 rate control)`,
    );
  }
  console.log(`Rendering ${plan.frameCount} frames in the browser host`);
  const stats = await renderWebVideo({
    entry: plan.entry,
    projectDir: plan.projectDir,
    out: plan.out,
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    start: plan.start,
    frameCount: plan.frameCount,
    audioPath: plan.audioPath,
    ffmpeg: plan.ffmpeg,
    workers: plan.pageWorkers,
    crf: plan.crf,
    onProgress: plan.onProgress,
    onStats: plan.onStats,
  });
  console.log(
    `Wrote ${plan.out} (${plan.frameCount} frames @ ${plan.fps}fps, ${stats.pages} browser pages)`,
  );
  return plan.out;
}

export interface GifOptions {
  out?: string;
  start?: number;
  end?: number;
  duration?: number;
  fps?: number;
  scale?: number;
  ffmpeg?: string;
  entry?: string;
  onProgress?: (progress: RenderProgress) => void;
}

interface GifPlan {
  width: number;
  height: number;
  fps: number;
  ffmpeg: string;
  out: string;
  entry: string;
  start: number;
  frameCount: number;
  onProgress?: (progress: RenderProgress) => void;
}

const DEFAULT_GIF_FPS = 24;
const GIF_FILTER =
  'split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5';

function gifDuration(video: VideoSpec, options: GifOptions, start: number): number {
  if (options.duration !== undefined && options.end !== undefined) {
    throw new Error('Use duration or end, not both');
  }
  if (options.duration !== undefined) {
    return options.duration;
  }
  if (options.end !== undefined) {
    return options.end - start;
  }
  return video.duration - start;
}

function positiveNumber(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} must be a positive number, got ${value}`);
  }
  return value;
}

function buildGifArgs(plan: GifPlan): string[] {
  return [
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
    '-vf',
    GIF_FILTER,
    '-loop',
    '0',
    '-f',
    'gif',
    plan.out,
  ];
}

function ensureFfmpeg(ffmpeg: string): void {
  const available = ffmpeg.includes('/') ? existsSync(ffmpeg) : Bun.which(ffmpeg) !== null;
  if (!available) {
    throw new Error(`ffmpeg not found: "${ffmpeg}". Install ffmpeg and ensure it is on PATH.`);
  }
}

function spawnFfmpeg(
  ffmpeg: string,
  args: string[],
): ChildProcessByStdio<Writable, null, Readable> {
  return spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
}

function gifPlan(video: VideoSpec, projectDir: string, options: GifOptions): GifPlan {
  if (!options.entry) {
    throw new Error('GIF export needs the scene entry path (pass options.entry or run the CLI)');
  }
  const fps = positiveNumber(options.fps ?? DEFAULT_GIF_FPS, 'GIF fps');
  const start = options.start ?? 0;
  const duration = positiveNumber(gifDuration(video, options, start), 'GIF duration');
  const scale = options.scale ?? 1;
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  ensureFfmpeg(ffmpeg);
  return {
    width: Math.round(video.width * scale),
    height: Math.round(video.height * scale),
    fps,
    ffmpeg,
    out: resolve(projectDir, options.out ?? `output/${video.name}.gif`),
    entry: resolve(projectDir, options.entry),
    start,
    frameCount: Math.max(1, Math.round(duration * fps)),
    onProgress: options.onProgress,
  };
}

function reportGifProgress(plan: GifPlan, rendered: number): void {
  if (plan.onProgress) {
    plan.onProgress({ rendered, total: plan.frameCount });
    return;
  }
  console.log(`Rendered ${rendered}/${plan.frameCount} frames`);
}

async function writeFrame(stdin: Writable, pixels: Uint8Array): Promise<void> {
  if (!stdin.write(pixels)) {
    await once(stdin, 'drain');
  }
}

async function encodeGif(plan: GifPlan, projectDir: string): Promise<void> {
  const child = spawnFfmpeg(plan.ffmpeg, buildGifArgs(plan));
  const stderr: Buffer[] = [];
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
  const finished = new Promise<void>((ok, fail) => {
    child.on('error', fail);
    child.on('close', (code) => {
      if (code === 0) {
        ok();
        return;
      }
      fail(
        new Error(`ffmpeg exited with code ${code}: ${Buffer.concat(stderr).toString().trim()}`),
      );
    });
  });
  const host = await openBrowserFrames(plan.entry, projectDir);
  try {
    for (let index = 0; index < plan.frameCount; index++) {
      const time = plan.start + index / plan.fps;
      const result = await host.probe({ time, out: { width: plan.width, height: plan.height } });
      await writeFrame(child.stdin, result.pixels);
      reportGifProgress(plan, index + 1);
    }
    child.stdin.end();
    await finished;
  } catch (error) {
    child.kill();
    await Promise.allSettled([finished]);
    throw error;
  } finally {
    await host.close();
  }
}

export async function renderGif(
  video: VideoSpec,
  projectDir: string,
  options: GifOptions = {},
): Promise<string> {
  const plan = gifPlan(video, projectDir, options);
  mkdirSync(dirname(plan.out), { recursive: true });
  plan.onProgress?.({ rendered: 0, total: plan.frameCount });
  await encodeGif(plan, projectDir);
  console.log(`Wrote ${plan.out} (${plan.frameCount} frames @ ${plan.fps}fps)`);
  return plan.out;
}

export { totalFrames };
