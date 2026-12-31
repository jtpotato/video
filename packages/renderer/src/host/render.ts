/** @layout Headless Skia rendering piped as RGBA into ffmpeg (H.264 + AAC) */

import './font-env.ts';

import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { type Canvas, createCanvas } from '@napi-rs/canvas';

import { renderFrame, totalFrames, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';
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

export interface FrameChunk {
  startFrame: number;
  frameCount: number;
}

export interface EncodePlan {
  width: number;
  height: number;
  fps: number;
  crf: number;
  preset: string;
  ffmpeg: string;
}

export interface OutputPlan extends EncodePlan {
  out: string;
  audioPath?: string;
}

export interface RenderJob extends EncodePlan {
  entry: string;
  out: string;
  start: number;
  frameCount: number;
}

interface RenderPlan extends OutputPlan {
  video: VideoSpec;
  projectDir: string;
  start: number;
  frameCount: number;
  scale: number;
  workers: number;
  pageWorkers?: number;
  entry?: string;
  onProgress?: (progress: RenderProgress) => void;
  onStats?: (stats: WebRenderStats) => void;
}

interface FrameRange {
  video: VideoSpec;
  fps: number;
  start: number;
  frameCount: number;
}

export const MIN_PARALLEL_FRAMES = 48;
const MAX_AUTO_WORKERS = 6;
const BT709_FILTER =
  'scale=out_color_matrix=bt709:out_range=tv,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv';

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

export function autoWorkerCount(cpus: number = availableParallelism(), stages = 1): number {
  if (stages > 1) {
    return Math.max(1, Math.min(Math.round(cpus / 2), MAX_AUTO_WORKERS));
  }
  return Math.max(1, Math.min(Math.round(cpus / 3), MAX_AUTO_WORKERS));
}

export function resolveWorkerCount(requested: number, frameCount: number): number {
  if (!Number.isInteger(requested) || requested < 0) {
    throw new Error(`workers must be a non-negative integer, got ${requested}`);
  }
  const workers = requested === 0 ? autoWorkerCount() : requested;
  return Math.max(1, Math.min(workers, frameCount));
}

export function splitFrames(frameCount: number, workers: number): FrameChunk[] {
  if (!Number.isInteger(frameCount) || frameCount < 1) {
    throw new Error(`frameCount must be a positive integer, got ${frameCount}`);
  }
  if (!Number.isInteger(workers) || workers < 1) {
    throw new Error(`workers must be a positive integer, got ${workers}`);
  }
  const count = Math.min(workers, frameCount);
  const base = Math.floor(frameCount / count);
  const extra = frameCount % count;
  const chunks: FrameChunk[] = [];
  let startFrame = 0;
  for (let i = 0; i < count; i++) {
    const size = base + (i < extra ? 1 : 0);
    chunks.push({ startFrame, frameCount: size });
    startFrame += size;
  }
  return chunks;
}

export function shouldRenderParallel(
  plan: Pick<RenderPlan, 'workers' | 'frameCount' | 'entry'>,
): boolean {
  return plan.workers > 1 && plan.frameCount >= MIN_PARALLEL_FRAMES && Boolean(plan.entry);
}

export function buildConcatList(paths: string[]): string {
  const lines = paths.map((path) => "file '" + path.replaceAll("'", "'\\''") + "'");
  return lines.join('\n') + '\n';
}

function rawInputArgs(plan: EncodePlan): string[] {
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
  ];
}

function videoEncodeArgs(plan: EncodePlan): string[] {
  return [
    '-c:v',
    'libx264',
    '-preset',
    plan.preset,
    '-crf',
    String(plan.crf),
    '-tune',
    'animation',
    '-pix_fmt',
    'yuv420p',
    '-vf',
    BT709_FILTER,
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
  ];
}

export function buildFFmpegArgs(plan: OutputPlan): string[] {
  const args = [...rawInputArgs(plan)];
  if (plan.audioPath) {
    args.push('-i', plan.audioPath);
  }
  args.push('-map', '0:v:0');
  if (plan.audioPath) {
    args.push('-map', '1:a:0');
  }
  args.push(...videoEncodeArgs(plan));
  if (plan.audioPath) {
    args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  }
  args.push('-movflags', '+faststart', plan.out);
  return args;
}

export function buildSegmentArgs(plan: EncodePlan, out: string): string[] {
  return [...rawInputArgs(plan), '-map', '0:v:0', ...videoEncodeArgs(plan), '-an', out];
}

export function buildConcatArgs(plan: OutputPlan, listPath: string): string[] {
  const args = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listPath];
  if (plan.audioPath) {
    args.push('-i', plan.audioPath);
  }
  args.push('-map', '0:v:0');
  if (plan.audioPath) {
    args.push('-map', '1:a:0');
  }
  args.push('-c:v', 'copy');
  if (plan.audioPath) {
    args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  }
  args.push('-movflags', '+faststart', plan.out);
  return args;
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
  const { fps, start, scale, frameCount } = resolveTiming(video, options);
  const requested =
    options.workers ?? (video.look !== undefined ? autoWorkerCount(undefined, 2) : 0);
  const workers = resolveWorkerCount(requested, frameCount);
  return {
    video,
    projectDir,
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
    scale,
    workers,
    pageWorkers: options.workers,
    entry: options.entry ? resolve(projectDir, options.entry) : undefined,
    onProgress: options.onProgress,
    onStats: options.onStats,
  };
}

async function renderBrowser(plan: RenderPlan): Promise<void> {
  if (!plan.entry) {
    throw new Error(
      'Browser export needs the scene entry path (pass options.entry or run the CLI)',
    );
  }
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
}

type PipedChild = ChildProcessByStdio<Writable, null, Readable>;

function watchChild(child: PipedChild, label: string) {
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
        fail(new Error(`${label} exited with code ${code}: ${stderr.trim()}`));
      }
    });
  });
  return { child, finished };
}

export function spawnFFmpeg(ffmpeg: string, args: string[]) {
  return watchChild(spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] }), 'ffmpeg');
}

function progressInterval(range: FrameRange, override?: number): number {
  if (override !== undefined) {
    return Math.max(1, override);
  }
  return Math.max(1, Math.min(Math.round(range.fps * 2), Math.ceil(range.frameCount / 4)));
}

export async function streamFrames(params: {
  range: FrameRange;
  canvas: Canvas;
  ctx: CanvasRenderingContext2D;
  stdin: Writable;
  onProgress?: (rendered: number, total: number) => void;
  progressEvery?: number;
  look?: boolean;
}): Promise<void> {
  const { range, canvas, ctx, stdin, onProgress, progressEvery, look } = params;
  const every = progressInterval(range, progressEvery);
  try {
    let pendingDrain: Promise<unknown> | undefined;
    for (let i = 0; i < range.frameCount; i++) {
      renderFrame(range.video, ctx, range.start + i / range.fps, { look });
      const pixels = canvas.data();
      if (pendingDrain) {
        await pendingDrain;
        pendingDrain = undefined;
      }
      if (!stdin.write(pixels)) {
        pendingDrain = once(stdin, 'drain');
      }
      const rendered = i + 1;
      if (rendered % every === 0 || rendered === range.frameCount) {
        onProgress?.(rendered, range.frameCount);
      }
    }
    if (pendingDrain) {
      await pendingDrain;
    }
  } finally {
    stdin.end();
  }
}

function graderScriptPath(): string {
  const tsPath = fileURLToPath(new URL('./grade-worker.ts', import.meta.url));
  if (existsSync(tsPath)) {
    return tsPath;
  }
  return fileURLToPath(new URL('./grade-worker.js', import.meta.url));
}

export function spawnGrader(job: RenderJob) {
  const child = spawn(process.execPath, [graderScriptPath(), JSON.stringify(job)], {
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  return watchChild(child, 'Grade worker');
}

export interface GifOptions {
  out?: string;
  start?: number;
  end?: number;
  duration?: number;
  fps?: number;
  scale?: number;
  ffmpeg?: string;
  onProgress?: (progress: RenderProgress) => void;
}

export interface GifTiming {
  fps: number;
  start: number;
  frameCount: number;
  scale: number;
}

export interface GifPlan {
  width: number;
  height: number;
  fps: number;
  ffmpeg: string;
  out: string;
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

export function resolveGifTiming(video: VideoSpec, options: GifOptions = {}): GifTiming {
  const fps = positiveNumber(options.fps ?? DEFAULT_GIF_FPS, 'GIF fps');
  const start = options.start ?? 0;
  const duration = positiveNumber(gifDuration(video, options, start), 'GIF duration');
  return {
    fps,
    start,
    frameCount: Math.max(1, Math.round(duration * fps)),
    scale: options.scale ?? 1,
  };
}

export function buildGifArgs(plan: GifPlan): string[] {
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

function reportGifProgress(
  onProgress: ((progress: RenderProgress) => void) | undefined,
  rendered: number,
  total: number,
): void {
  if (onProgress) {
    onProgress({ rendered, total });
    return;
  }
  console.log(`Rendered ${rendered}/${total} frames`);
}

async function encodeGif(params: {
  plan: GifPlan;
  video: VideoSpec;
  timing: GifTiming;
  onProgress?: (progress: RenderProgress) => void;
}): Promise<void> {
  const { plan, video, timing, onProgress } = params;
  const { child, finished } = spawnFFmpeg(plan.ffmpeg, buildGifArgs(plan));
  const canvas = createCanvas(plan.width, plan.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  try {
    await streamFrames({
      range: { video, fps: timing.fps, start: timing.start, frameCount: timing.frameCount },
      canvas,
      ctx,
      stdin: child.stdin,
      progressEvery: onProgress ? Math.max(1, Math.round(timing.fps / 4)) : undefined,
      onProgress: (rendered, total) => reportGifProgress(onProgress, rendered, total),
    });
    await finished;
  } catch (error) {
    child.kill();
    await Promise.allSettled([finished]);
    throw error;
  }
}

export async function renderGif(
  video: VideoSpec,
  projectDir: string,
  options: GifOptions = {},
): Promise<string> {
  registerBundledFonts();
  registerHostPlatform();
  const timing = resolveGifTiming(video, options);
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  ensureFfmpeg(ffmpeg);
  const out = resolve(projectDir, options.out ?? `output/${video.name}.gif`);
  mkdirSync(dirname(out), { recursive: true });
  const plan: GifPlan = {
    width: Math.round(video.width * timing.scale),
    height: Math.round(video.height * timing.scale),
    fps: timing.fps,
    ffmpeg,
    out,
  };
  options.onProgress?.({ rendered: 0, total: timing.frameCount });
  await encodeGif({ plan, video, timing, onProgress: options.onProgress });
  console.log(`Wrote ${out} (${timing.frameCount} frames @ ${timing.fps}fps)`);
  return out;
}

export async function renderVideo(
  video: VideoSpec,
  projectDir: string,
  options: RenderOptions = {},
): Promise<string> {
  registerBundledFonts();
  registerHostPlatform();
  const plan = buildPlan(video, projectDir, options);
  mkdirSync(dirname(plan.out), { recursive: true });
  plan.onProgress?.({ rendered: 0, total: plan.frameCount });
  await renderBrowser(plan);
  return plan.out;
}

export { totalFrames };
