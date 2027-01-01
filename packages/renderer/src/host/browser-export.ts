/** @layout Browser export runtime: Canvas2D scene, WebGL film grade, WebCodecs H.264 streamed to the host */

import type { Frame } from '../core/frame.ts';
import { resolveScene } from '../core/scene-definition.ts';
import { filmRequest, renderFrame, type VideoSpec } from '../core/video.ts';
import { createFilmGrader, type FilmGrader } from '../draw/film-webgl.ts';
import type { FilmLook } from '../draw/film.ts';
import { clearMeasureCache } from '../draw/text.ts';

export interface ExportRequest {
  segment: number;
  start: number;
  frameCount: number;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
}

export interface ExportTimes {
  render: number[];
  grade: number[];
  encode: number[];
  wait: number[];
  transfer: number[];
}

export interface ExportResult {
  frames: number;
  chunks: number;
  bytes: number;
  times: ExportTimes;
}

interface GradeState {
  canvas: HTMLCanvasElement;
  grader: FilmGrader;
  look: FilmLook;
}

interface Runtime {
  video: VideoSpec;
  sceneCanvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  grade?: GradeState;
}

interface SinkState {
  bytes: number;
  chunks: number;
  error?: unknown;
  failure: Promise<never>;
  fail(error: unknown): void;
  push(chunk: EncodedVideoChunk): void;
  flush(force: boolean): Promise<number>;
}

interface ExportContext {
  request: ExportRequest;
  runtime: Runtime;
  encoder: VideoEncoder;
  sink: SinkState;
  keyInterval: number;
}

type SceneInput = Parameters<typeof resolveScene>[0];

const FONTS = ['Instrument Serif', 'Noto Sans', 'Noto Sans KR', 'Noto Sans Mono'];
const CODECS = ['avc1.640033', 'avc1.4d0033', 'avc1.42e033'];
const CHUNK_BATCH_BYTES = 512 * 1024;
const QUEUE_LIMIT = 4;
const KEYFRAME_SECONDS = 2;
const PROGRESS_FRAMES = 30;

declare global {
  interface Window {
    __videoExport?: (request: ExportRequest) => Promise<ExportResult>;
  }
}

async function flushParts(segment: number, parts: Uint8Array[], force: boolean): Promise<number> {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  if (parts.length === 0 || (!force && size < CHUNK_BATCH_BYTES)) {
    return 0;
  }
  const batch = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    batch.set(part, offset);
    offset += part.length;
  }
  parts.length = 0;
  const started = performance.now();
  const response = await fetch(`/__export/chunk?segment=${segment}`, {
    method: 'POST',
    body: batch,
  });
  if (!response.ok) {
    throw new Error(`Chunk upload failed: ${response.status}`);
  }
  return performance.now() - started;
}

function createSink(segment: number): SinkState {
  const parts: Uint8Array[] = [];
  let rejectFailure: (error: unknown) => void = () => {};
  const failure = new Promise<never>((_, reject) => {
    rejectFailure = reject;
  });
  void failure.catch(() => {});
  const state: SinkState = {
    bytes: 0,
    chunks: 0,
    failure,
    fail(error: unknown): void {
      state.error = error;
      rejectFailure(error);
    },
    push(chunk: EncodedVideoChunk): void {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      parts.push(bytes);
      state.bytes += bytes.length;
      state.chunks += 1;
    },
    flush(force: boolean): Promise<number> {
      return flushParts(segment, parts, force);
    },
  };
  return state;
}

async function encoderConfig(request: ExportRequest): Promise<VideoEncoderConfig> {
  for (const codec of CODECS) {
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference'] as const) {
      const config = {
        codec,
        width: request.width,
        height: request.height,
        bitrate: request.bitrate,
        framerate: request.fps,
        hardwareAcceleration,
        avc: { format: 'annexb' as const },
      };
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) {
        return config;
      }
    }
  }
  throw new Error('No supported H.264 VideoEncoder config');
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function createRuntime(video: VideoSpec, request: ExportRequest): Runtime {
  const sceneCanvas = createCanvas(request.width, request.height);
  const ctx = sceneCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('No 2D canvas context for export');
  }
  if (video.look === undefined) {
    return { video, sceneCanvas, ctx };
  }
  const glCanvas = createCanvas(request.width, request.height);
  let grader: FilmGrader;
  try {
    grader = createFilmGrader(glCanvas, video.look);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Browser export needs a GPU-backed WebGL2 context for the film look: ${reason}`,
      { cause: error },
    );
  }
  return { video, sceneCanvas, ctx, grade: { canvas: glCanvas, grader, look: video.look } };
}

async function fontsReady(): Promise<void> {
  if (!document.fonts) {
    return;
  }
  document.fonts.addEventListener('loadingdone', clearMeasureCache);
  await Promise.all(FONTS.map((family) => document.fonts.load(`400 16px "${family}"`)));
  await document.fonts.ready;
  clearMeasureCache();
}

function waitForDequeue(encoder: VideoEncoder): Promise<void> {
  return new Promise((resolve) => {
    encoder.addEventListener('dequeue', () => resolve(), { once: true });
  });
}

async function submitFrame(
  encoder: VideoEncoder,
  sink: SinkState,
  frame: VideoFrame,
  keyFrame: boolean,
): Promise<number> {
  encoder.encode(frame, { keyFrame });
  frame.close();
  if (encoder.encodeQueueSize <= QUEUE_LIMIT) {
    return 0;
  }
  const started = performance.now();
  await Promise.race([waitForDequeue(encoder), sink.failure]);
  return performance.now() - started;
}

function graderFor(grade: GradeState, look: FilmLook): FilmGrader {
  if (grade.look !== look) {
    const canvas = createCanvas(grade.canvas.width, grade.canvas.height);
    const grader = createFilmGrader(canvas, look);
    grade.grader.dispose();
    grade.canvas = canvas;
    grade.grader = grader;
    grade.look = look;
  }
  return grade.grader;
}

function frameSource(runtime: Runtime, frameTime: number, frame: Frame): CanvasImageSource {
  const grade = runtime.grade;
  if (!grade) {
    return runtime.sceneCanvas;
  }
  const request = filmRequest(runtime.video, frameTime, frame);
  if (!request) {
    return runtime.sceneCanvas;
  }
  const overlay = frame.hasOverlay
    ? (frame.typeOverlay?.canvas as TexImageSource | undefined)
    : undefined;
  graderFor(grade, request.look).grade(runtime.sceneCanvas, request.seed, request, overlay);
  return grade.canvas;
}

function frameVideoFrame(
  source: CanvasImageSource,
  request: ExportRequest,
  index: number,
): VideoFrame {
  const duration = Math.round(1_000_000 / request.fps);
  return new VideoFrame(source, {
    timestamp: Math.round((index * 1_000_000) / request.fps),
    duration,
  });
}

async function exportFrame(
  context: ExportContext,
  index: number,
  times: ExportTimes,
): Promise<void> {
  const { request, runtime, encoder, sink, keyInterval } = context;
  const frameTime = request.start + index / request.fps;
  const mark = performance.now();
  const rendered = renderFrame(runtime.video, runtime.ctx, frameTime);
  const afterRender = performance.now();
  const frame = frameVideoFrame(frameSource(runtime, frameTime, rendered), request, index);
  const afterGrade = performance.now();
  const wait = await submitFrame(encoder, sink, frame, index % keyInterval === 0);
  const afterEncode = performance.now();
  const transfer = await sink.flush(false);
  const after = performance.now();
  times.render.push(afterRender - mark);
  times.grade.push(afterGrade - afterRender);
  times.encode.push(afterEncode - afterGrade - wait);
  times.wait.push(wait);
  times.transfer.push(transfer + (after - afterEncode - transfer));
  if ((index + 1) % PROGRESS_FRAMES === 0) {
    void fetch(`/__export/progress?segment=${request.segment}&rendered=${index + 1}`);
  }
}

async function exportFrames(context: ExportContext): Promise<ExportResult> {
  const { request, runtime, encoder, sink } = context;
  const times: ExportTimes = { render: [], grade: [], encode: [], wait: [], transfer: [] };
  try {
    for (let index = 0; index < request.frameCount; index++) {
      await exportFrame(context, index, times);
    }
    await encoder.flush();
    times.transfer.push(await sink.flush(true));
  } finally {
    encoder.close();
    runtime.grade?.grader.dispose();
  }
  return { frames: request.frameCount, chunks: sink.chunks, bytes: sink.bytes, times };
}

async function startExport(
  scene: SceneInput,
  cache: { video?: Promise<VideoSpec> },
  request: ExportRequest,
): Promise<ExportResult> {
  if (!(globalThis as { VideoEncoder?: unknown }).VideoEncoder) {
    throw new Error(
      'Browser export needs WebCodecs VideoEncoder (Chrome/Chromium served over localhost)',
    );
  }
  await fontsReady();
  cache.video ??= resolveScene(scene);
  const video = await cache.video;
  const runtime = createRuntime(video, request);
  const sink = createSink(request.segment);
  const encoder = new VideoEncoder({
    output: (chunk) => sink.push(chunk),
    error: (error) => sink.fail(error),
  });
  encoder.configure(await encoderConfig(request));
  const keyInterval = Math.max(1, Math.round(request.fps * KEYFRAME_SECONDS));
  const result = await exportFrames({ request, runtime, encoder, sink, keyInterval });
  if (sink.error) {
    throw sink.error;
  }
  return result;
}

export function installExportRuntime(scene: SceneInput): void {
  const cache: { video?: Promise<VideoSpec> } = {};
  window.__videoExport = (request) => startExport(scene, cache, request);
}
