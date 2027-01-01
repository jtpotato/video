/** @layout Browser frame runtime: Canvas2D scene, WebGL film grade, and pixel transport to the host */

import type { Camera } from '../core/camera.ts';
import {
  createTextRecorder,
  instrument,
  resetRecorder,
  type TextRunRecord,
} from '../core/canvas-probe.ts';
import type { Frame } from '../core/frame.ts';
import { resolveScene } from '../core/scene-definition.ts';
import { filmRequest, renderFrame, type VideoSpec } from '../core/video.ts';
import { createFilmGrader, type FilmGrader } from '../draw/film-webgl.ts';
import type { FilmLook } from '../draw/film.ts';
import { clearMeasureCache } from '../draw/text.ts';
import type {
  FrameProbeMeta,
  FrameProbeRequest,
  SheetRequest,
  StillRequest,
} from './browser-frames.ts';

type SceneInput = Parameters<typeof resolveScene>[0];

interface Surface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

interface GradeState {
  canvas: HTMLCanvasElement;
  grader: FilmGrader;
  look: FilmLook;
}

interface Pipeline {
  scene: HTMLCanvasElement;
  sceneCtx: CanvasRenderingContext2D;
  grade?: GradeState;
}

interface RuntimeState {
  pipeline: Pipeline;
  second?: Pipeline;
  surfaces: Map<string, Surface>;
}

interface PostedFrame {
  meta: FrameProbeMeta & { png?: boolean };
  pixels: Uint8Array;
  tile?: Uint8Array;
}

const FONTS = ['Instrument Serif', 'Noto Sans', 'Noto Sans KR', 'Noto Sans Mono'];

declare global {
  interface Window {
    __videoFrames?: {
      probe(token: string, request: FrameProbeRequest): Promise<{ error?: string } | null>;
      still(token: string, request: StillRequest): Promise<{ error?: string } | null>;
      sheet(token: string, request: SheetRequest): Promise<{ error?: string } | null>;
    };
  }
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No 2D canvas context for browser frames');
  }
  return ctx;
}

function surfaceFor(state: RuntimeState, width: number, height: number): Surface {
  const key = `${width}x${height}`;
  const existing = state.surfaces.get(key);
  if (existing) {
    return existing;
  }
  const canvas = createCanvas(width, height);
  const surface = { canvas, ctx: context2d(canvas), width, height };
  state.surfaces.set(key, surface);
  return surface;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createGrade(video: VideoSpec): GradeState | undefined {
  if (video.look === undefined) {
    return undefined;
  }
  const canvas = createCanvas(video.width, video.height);
  try {
    return { canvas, grader: createFilmGrader(canvas, video.look), look: video.look };
  } catch (error) {
    throw new Error(
      `Browser frames need a GPU-backed WebGL2 context for the film look: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

function createPipeline(video: VideoSpec): Pipeline {
  const scene = createCanvas(video.width, video.height);
  return { scene, sceneCtx: context2d(scene), grade: createGrade(video) };
}

function rebindLook(grade: GradeState, look: FilmLook): FilmGrader {
  if (grade.look === look) {
    return grade.grader;
  }
  const canvas = createCanvas(grade.canvas.width, grade.canvas.height);
  const grader = createFilmGrader(canvas, look);
  grade.grader.dispose();
  grade.canvas = canvas;
  grade.grader = grader;
  grade.look = look;
  return grader;
}

function renderScene(
  pipeline: Pipeline,
  video: VideoSpec,
  time: number,
  options: Parameters<typeof renderFrame>[3],
): Frame {
  return renderFrame(video, pipeline.sceneCtx, time, options);
}

function gradedSource(
  pipeline: Pipeline,
  video: VideoSpec,
  time: number,
  frame: Frame,
): CanvasImageSource {
  const grade = pipeline.grade;
  if (!grade) {
    return pipeline.scene;
  }
  const request = filmRequest(video, time, frame);
  if (!request) {
    return pipeline.scene;
  }
  const grader = rebindLook(grade, request.look);
  grader.grade(
    pipeline.scene,
    request.seed,
    request,
    frame.hasOverlay ? (frame.typeOverlay?.canvas as TexImageSource | undefined) : undefined,
  );
  return grade.canvas;
}

function readPixels(
  state: RuntimeState,
  source: CanvasImageSource,
  width: number,
  height: number,
): Uint8Array {
  const surface = surfaceFor(state, width, height);
  surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
  surface.ctx.globalAlpha = 1;
  surface.ctx.globalCompositeOperation = 'source-over';
  surface.ctx.clearRect(0, 0, width, height);
  surface.ctx.drawImage(source, 0, 0, width, height);
  return new Uint8Array(surface.ctx.getImageData(0, 0, width, height).data.buffer);
}

function pixelsMatch(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      if (Math.abs(a[i + channel]! - b[i + channel]!) > 4) {
        return false;
      }
    }
  }
  return true;
}

interface ProbeInput {
  time: number;
  instrument: boolean;
  record: boolean;
}

function recordProbe(
  state: RuntimeState,
  video: VideoSpec,
  input: ProbeInput,
): {
  frame: Frame;
  runs: TextRunRecord[];
  nonFinite: string[];
  smallText: { text: string; size: number }[];
} {
  const recorder = createTextRecorder();
  const nonFinite = new Set<string>();
  const smallText: { text: string; size: number }[] = [];
  resetRecorder(recorder);
  const wrapContext = input.instrument
    ? (ctx: CanvasRenderingContext2D) =>
        instrument(ctx, nonFinite, (text, size) => smallText.push({ text, size }), recorder)
    : undefined;
  const frame = renderScene(state.pipeline, video, input.time, {
    record: input.record,
    wrapContext,
  });
  return { frame, runs: recorder.runs.slice(), nonFinite: [...nonFinite], smallText };
}

interface DeterminismInput {
  time: number;
  pixels: Uint8Array;
  width: number;
  height: number;
}

function checkDeterminism(state: RuntimeState, video: VideoSpec, input: DeterminismInput): boolean {
  state.second ??= createPipeline(video);
  const frame = renderScene(state.second, video, input.time, {});
  const source = gradedSource(state.second, video, input.time, frame);
  return pixelsMatch(input.pixels, readPixels(state, source, input.width, input.height));
}

function runtimeMeta(
  request: FrameProbeRequest,
  frame: Frame,
  video: VideoSpec,
): FrameProbeMeta['runtime'] {
  if (!request.runtime) {
    return undefined;
  }
  return {
    labels: frame.labels,
    timeUses: frame.timeUses,
    credits: frame.credits.map((credit) => credit.text),
    camera: frame.camera as Camera | undefined,
    safe: frame.safe,
    width: video.width,
    height: video.height,
  };
}

function frameMeta(
  request: FrameProbeRequest,
  frame: Frame,
  recorded: ReturnType<typeof recordProbe>,
  video: VideoSpec,
): FrameProbeMeta {
  return {
    time: request.time,
    width: request.out?.width ?? video.width,
    height: request.out?.height ?? video.height,
    runs: request.instrument ? recorded.runs : undefined,
    nonFinite: request.instrument ? recorded.nonFinite : undefined,
    smallText: request.instrument ? recorded.smallText : undefined,
    runtime: runtimeMeta(request, frame, video),
    layout: frame.layout,
  };
}

function runProbe(state: RuntimeState, video: VideoSpec, request: FrameProbeRequest): PostedFrame {
  const imageSize = request.out ?? { width: video.width, height: video.height };
  const needsSource = request.pixels !== false || request.tile !== undefined;
  const recorded = recordProbe(state, video, {
    time: request.time,
    instrument: request.instrument === true,
    record: request.runtime === true,
  });
  const source = needsSource
    ? gradedSource(state.pipeline, video, request.time, recorded.frame)
    : state.pipeline.scene;
  const pixels =
    request.pixels === false
      ? new Uint8Array(0)
      : readPixels(state, source, imageSize.width, imageSize.height);
  const tile = request.tile
    ? readPixels(state, source, request.tile.width, request.tile.height)
    : undefined;
  const determinism = request.determinism
    ? checkDeterminism(state, video, {
        time: request.time,
        pixels,
        width: imageSize.width,
        height: imageSize.height,
      })
    : undefined;
  const meta = {
    ...frameMeta(request, recorded.frame, recorded, video),
    determinism,
    png: false,
  };
  return { meta, pixels, tile };
}

async function encodePng(surface: Surface): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    surface.canvas.toBlob((value) => {
      if (value) {
        resolve(value);
      } else {
        reject(new Error('PNG encode failed'));
      }
    }, 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

async function runStill(
  state: RuntimeState,
  video: VideoSpec,
  request: StillRequest,
): Promise<PostedFrame> {
  const frame = renderScene(state.pipeline, video, request.time, {});
  const source = gradedSource(state.pipeline, video, request.time, frame);
  const surface = surfaceFor(state, video.width, video.height);
  surface.ctx.setTransform(1, 0, 0, 1, 0, 0);
  surface.ctx.globalAlpha = 1;
  surface.ctx.globalCompositeOperation = 'source-over';
  surface.ctx.clearRect(0, 0, video.width, video.height);
  surface.ctx.drawImage(source, 0, 0);
  const png = await encodePng(surface);
  return {
    meta: { time: request.time, width: video.width, height: video.height, png: true },
    pixels: png,
  };
}

interface SheetCell {
  label: string;
  x: number;
  y: number;
}

function drawSheetLabel(
  ctx: CanvasRenderingContext2D,
  request: SheetRequest,
  cell: SheetCell,
): void {
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(cell.x, cell.y, request.tileWidth, request.labelHeight);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(cell.label, cell.x + 8, cell.y + request.labelHeight / 2);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.strokeRect(
    cell.x + 0.5,
    cell.y + request.labelHeight + 0.5,
    request.tileWidth - 1,
    request.tileHeight - 1,
  );
}

function sheetSize(request: SheetRequest): {
  width: number;
  height: number;
  cellWidth: number;
  cellHeight: number;
} {
  const cellWidth = request.tileWidth + request.gutter;
  const cellHeight = request.tileHeight + request.labelHeight + request.gutter;
  const rows = Math.max(1, Math.ceil(request.times.length / request.columns));
  return {
    width: request.columns * cellWidth + request.gutter,
    height: rows * cellHeight + request.gutter,
    cellWidth,
    cellHeight,
  };
}

async function runSheet(
  state: RuntimeState,
  video: VideoSpec,
  request: SheetRequest,
): Promise<PostedFrame> {
  const size = sheetSize(request);
  const canvas = createCanvas(size.width, size.height);
  const ctx = context2d(canvas);
  ctx.fillStyle = '#0b0f19';
  ctx.fillRect(0, 0, size.width, size.height);
  for (let index = 0; index < request.times.length; index++) {
    const time = request.times[index]!;
    const frame = renderScene(state.pipeline, video, time, {});
    const source = gradedSource(state.pipeline, video, time, frame);
    const x = request.gutter + (index % request.columns) * size.cellWidth;
    const y = request.gutter + Math.floor(index / request.columns) * size.cellHeight;
    ctx.drawImage(source, x, y + request.labelHeight, request.tileWidth, request.tileHeight);
    drawSheetLabel(ctx, request, { label: request.labels[index] ?? `${time.toFixed(2)}s`, x, y });
  }
  const png = await encodePng({ canvas, ctx, width: canvas.width, height: canvas.height });
  return {
    meta: { time: 0, width: canvas.width, height: canvas.height, png: true },
    pixels: png,
  };
}

function framedBody(meta: unknown, pixels: Uint8Array, tile?: Uint8Array): Uint8Array {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const tileLength = tile?.byteLength ?? 0;
  const body = new Uint8Array(13 + metaBytes.length + pixels.byteLength + tileLength);
  const view = new DataView(body.buffer);
  view.setUint8(0, tile ? 1 : 0);
  view.setUint32(1, metaBytes.length, true);
  body.set(metaBytes, 5);
  const afterMeta = 5 + metaBytes.length;
  view.setUint32(afterMeta, pixels.byteLength, true);
  body.set(pixels, afterMeta + 4);
  const afterPixels = afterMeta + 4 + pixels.byteLength;
  view.setUint32(afterPixels, tileLength, true);
  if (tile) {
    body.set(tile, afterPixels + 4);
  }
  return body.subarray(0, afterPixels + 4 + tileLength);
}

async function post(token: string, posted: PostedFrame): Promise<void> {
  const body = framedBody(posted.meta, posted.pixels, posted.tile);
  const response = await fetch(`/__frames/put?token=${encodeURIComponent(token)}`, {
    method: 'POST',
    body: new Blob([body as unknown as BlobPart]),
  });
  if (!response.ok) {
    throw new Error(`Frame upload failed: ${response.status}`);
  }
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

interface LoadedService {
  video: VideoSpec;
  state: RuntimeState;
  fonts: Promise<void>;
}

async function runService(
  loader: () => Promise<LoadedService>,
  handler: (loaded: LoadedService) => Promise<PostedFrame>,
  token: string,
): Promise<{ error?: string } | null> {
  try {
    const loaded = await loader();
    await loaded.fonts;
    await post(token, await handler(loaded));
    return null;
  } catch (error) {
    return { error: errorMessage(error) };
  }
}

function createService(scene: SceneInput) {
  const cache: { video?: Promise<VideoSpec>; state?: RuntimeState } = {};
  const load = async (): Promise<LoadedService> => {
    cache.video ??= resolveScene(scene);
    const video = await cache.video;
    cache.state ??= { pipeline: createPipeline(video), surfaces: new Map() };
    return { video, state: cache.state, fonts: fontsReady() };
  };
  return {
    probe: (token: string, request: FrameProbeRequest) =>
      runService(
        load,
        ({ state, video }) => Promise.resolve(runProbe(state, video, request)),
        token,
      ),
    still: (token: string, request: StillRequest) =>
      runService(load, ({ state, video }) => runStill(state, video, request), token),
    sheet: (token: string, request: SheetRequest) =>
      runService(load, ({ state, video }) => runSheet(state, video, request), token),
  };
}

export function installFrameRuntime(scene: SceneInput): void {
  const service = createService(scene);
  window.__videoFrames = {
    probe: (token, request) => service.probe(token, request),
    still: (token, request) => service.still(token, request),
    sheet: (token, request) => service.sheet(token, request),
  };
}
