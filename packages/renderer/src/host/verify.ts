/** @layout Frame verification and labeled contact-sheet generation */

import './font-env.ts';

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { type Canvas, createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

import { type Diagnostic, validateVideo } from '../core/diagnostics.ts';
import { markerEntries, type MarkerSource } from '../core/timeline.ts';
import { renderFrame, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';

/** Options for choosing sample times. */
export interface SampleOptions {
  /** Explicit times in seconds; overrides automatic sampling. */
  times?: number[];
  /** Number of evenly spaced samples (default 8; 0 disables). */
  samples?: number;
  /** Include `video.markers` in the samples (default true). */
  includeMarkers?: boolean;
}

/** One problem found while verifying a frame or validating the video spec. */
export interface VerifyIssue extends Diagnostic {
  /** Frame time in seconds (0 when not time-localized). */
  time: number;
}

/** Result of `verifyVideo()`. */
export interface VerifyReport {
  /** True when no errors were found (warnings do not fail verification). */
  ok: boolean;
  /** Number of frames checked. */
  frames: number;
  /** Sample times checked in seconds. */
  times: number[];
  /** Issues found across all sampled frames. */
  issues: VerifyIssue[];
}

/** Options for `verifyVideo()`. */
export interface VerifyOptions extends SampleOptions {
  /** Resolution multiplier for verification renders (default 1). */
  scale?: number;
  /** Seconds of the opening checked for motion (default 0.5; 0 disables the check). */
  startMotionWindow?: number;
  /** Number of frames sampled across the opening window (default 6). */
  startMotionSamples?: number;
  /** Run static authoring diagnostics from `validateVideo()` (default true). */
  diagnostics?: boolean;
  /** Check recorded map labels for off-screen, safe-area, and overlap issues (default true). */
  labels?: boolean;
}

/** Options for `contactSheet()`. */
export interface ContactSheetOptions extends SampleOptions {
  /** Output PNG path relative to `projectDir` (default `output/contact-sheet.png`). */
  out?: string;
  /** Number of columns in the grid (default 3). */
  columns?: number;
  /** Tile width in pixels (default 480). */
  tileWidth?: number;
}

/** Options for `verifyWithSheet()`: verification and contact-sheet settings in one pass. */
export interface VerifySheetOptions extends VerifyOptions, ContactSheetOptions {}

/** Result of `verifyWithSheet()`. */
export interface VerifySheetResult {
  /** Verification report for the sampled frames. */
  report: VerifyReport;
  /** Contact sheet PNG path. */
  path: string;
  /** Sample times drawn into the sheet. */
  times: number[];
}

/**
 * Evenly spaced samples plus timeline markers, deduplicated and in ascending order.
 *
 * @param video Video whose duration, fps, and markers are sampled.
 * @param options Explicit times, sample count, and marker inclusion.
 */
export function sampleTimes(video: VideoSpec, options: SampleOptions = {}): number[] {
  const last = Math.max(0, video.duration - 1 / video.fps);
  const raw: number[] = [];
  if (options.times) {
    raw.push(...options.times);
  } else {
    const count = Math.max(0, options.samples ?? 8);
    for (let i = 0; i <= count; i++) {
      raw.push((last * i) / Math.max(1, count));
    }
    if (options.includeMarkers !== false) {
      raw.push(...markerEntries(video.markers).map(([, at]) => at));
    }
  }
  const clamped = raw
    .filter(Number.isFinite)
    .map((t) => Math.round(Math.max(0, Math.min(last, t)) * 1000) / 1000);
  return [...new Set(clamped)].sort((a, b) => a - b);
}

/** Wrap a Skia context to report non-finite numbers passed to Canvas2D. */
function instrument(
  ctx: CanvasRenderingContext2D,
  onNonFinite: (where: string) => void,
): CanvasRenderingContext2D {
  return new Proxy(ctx, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') {
        return value;
      }
      return (...args: unknown[]) => {
        args.forEach((arg, index) => {
          if (typeof arg === 'number' && !Number.isFinite(arg)) {
            onNonFinite(`${String(prop)}(arg ${index})`);
          }
        });
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
    set(target, prop, value) {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        onNonFinite(`set ${String(prop)}`);
      }
      return Reflect.set(target, prop, value, target);
    },
  }) as CanvasRenderingContext2D;
}

function isUniform(data: Buffer): boolean {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    min = Math.min(min, data[i]!, data[i + 1]!, data[i + 2]!);
    max = Math.max(max, data[i]!, data[i + 1]!, data[i + 2]!);
  }
  return max - min <= 2;
}

/** Bitmap layer-cache blits can differ by rounding (up to a few color levels) from direct draws. */
const RENDER_TOLERANCE = 4;

function framesMatch(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i]! - b[i]!) > RENDER_TOLERANCE) {
      return false;
    }
  }
  return true;
}

function renderIssue(time: number, error: unknown): VerifyIssue {
  return {
    severity: 'error',
    time,
    kind: 'render-error',
    message: error instanceof Error ? error.message : String(error),
  };
}

type FrameObserver = (time: number, canvas: Canvas) => void;

interface VerifyRun {
  report: VerifyReport;
  times: number[];
}

interface VerifyContext {
  video: VideoSpec;
  canvasA: Canvas;
  ctxA: CanvasRenderingContext2D;
  canvasB: Canvas;
  ctxB: CanvasRenderingContext2D;
  onFrame?: FrameObserver;
}

function pushNonFiniteIssues(time: number, where: Set<string>, issues: VerifyIssue[]): void {
  for (const name of where) {
    issues.push({
      severity: 'error',
      time,
      kind: 'non-finite',
      message: `Non-finite number passed to ${name}`,
    });
  }
}

function verifyFrame(state: VerifyContext, time: number, issues: VerifyIssue[]): void {
  const nonFinite = new Set<string>();
  const checked = instrument(state.ctxA, (where) => nonFinite.add(where));
  let dataA: Buffer;
  try {
    renderFrame(state.video, checked, time);
    dataA = state.canvasA.data();
  } catch (error) {
    issues.push(renderIssue(time, error));
    return;
  }
  pushNonFiniteIssues(time, nonFinite, issues);
  try {
    renderFrame(state.video, state.ctxB, time);
    if (!framesMatch(dataA, state.canvasB.data())) {
      issues.push({
        severity: 'error',
        time,
        kind: 'nondeterministic',
        message: 'Frame differed between two identical renders',
      });
    }
  } catch (error) {
    issues.push(renderIssue(time, error));
  }
  if (isUniform(dataA)) {
    issues.push({
      severity: 'warning',
      time,
      kind: 'blank',
      message: 'Frame is a single uniform color',
    });
  }
  state.onFrame?.(time, state.canvasA);
}

const DEFAULT_START_MOTION_WINDOW = 0.5;
const DEFAULT_START_MOTION_SAMPLES = 6;

function startMotionTimes(video: VideoSpec, window: number, samples: number): number[] {
  const last = Math.max(0, video.duration - 1 / video.fps);
  const end = Math.min(window, last);
  const count = Math.max(2, Math.round(samples));
  return Array.from({ length: count }, (_, index) => (end * index) / (count - 1));
}

/**
 * Fail when every sampled frame across the opening window is identical, i.e. the
 * video starts frozen with no motion at t=0.
 */
function checkStartMotion(
  video: VideoSpec,
  window: number,
  samples: number,
  issues: VerifyIssue[],
): void {
  const canvas = createCanvas(video.width, video.height);
  const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
  const times = startMotionTimes(video, window, samples);
  let previous: Buffer | undefined;
  let moved = false;
  for (const time of times) {
    try {
      renderFrame(video, ctx, time);
    } catch (error) {
      issues.push(renderIssue(time, error));
      return;
    }
    const data = canvas.data();
    if (previous && !framesMatch(previous, data)) {
      moved = true;
    }
    previous = data;
  }
  if (!moved) {
    issues.push({
      severity: 'error',
      time: 0,
      kind: 'no-motion-start',
      message: `No motion at the start: frames from 0.00s to ${times.at(-1)!.toFixed(2)}s are identical`,
    });
  }
}

function diagnosticsToIssues(diagnostics: readonly Diagnostic[]): VerifyIssue[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    time: Math.max(0, diagnostic.time ?? 0),
  }));
}

function createVerifyContext(
  video: VideoSpec,
  scale: number,
  onFrame?: FrameObserver,
): VerifyContext {
  const width = Math.max(1, Math.round(video.width * scale));
  const height = Math.max(1, Math.round(video.height * scale));
  const canvasA = createCanvas(width, height);
  const canvasB = createCanvas(width, height);
  return {
    video,
    canvasA,
    ctxA: canvasA.getContext('2d') as unknown as CanvasRenderingContext2D,
    canvasB,
    ctxB: canvasB.getContext('2d') as unknown as CanvasRenderingContext2D,
    onFrame,
  };
}

function runVerification(
  video: VideoSpec,
  options: VerifyOptions,
  onFrame?: FrameObserver,
): VerifyRun {
  registerBundledFonts();
  registerHostPlatform();
  const state = createVerifyContext(video, options.scale ?? 1, onFrame);
  const times = sampleTimes(video, options);
  const issues: VerifyIssue[] =
    options.diagnostics === false ? [] : diagnosticsToIssues(validateVideo(video));
  for (const time of times) {
    verifyFrame(state, time, issues);
  }
  const window = options.startMotionWindow ?? DEFAULT_START_MOTION_WINDOW;
  if (window > 0) {
    checkStartMotion(
      video,
      window,
      options.startMotionSamples ?? DEFAULT_START_MOTION_SAMPLES,
      issues,
    );
  }
  const report: VerifyReport = {
    ok: !issues.some((issue) => issue.severity === 'error'),
    frames: times.length,
    times,
    issues,
  };
  return { report, times };
}

/**
 * Verify sampled frames and static authoring diagnostics: render errors, non-finite
 * coordinates/styles, non-determinism, uniform (accidentally blank) frames, static
 * `validateVideo()` diagnostics (markers, camera keys, scene windows, audits), and no
 * motion at the start of the video. Warnings are reported without failing verification.
 *
 * @param video Video to verify.
 * @param options Sample times, render scale, start-motion window, and diagnostics toggles.
 */
export function verifyVideo(video: VideoSpec, options: VerifyOptions = {}): VerifyReport {
  return runVerification(video, options).report;
}

interface SheetLayout {
  tileWidth: number;
  tileHeight: number;
  columns: number;
  cellWidth: number;
  cellHeight: number;
  gutter: number;
  labelHeight: number;
}

interface SheetState {
  sheet: SKRSContext2D;
  canvas: Canvas;
  markers: MarkerSource;
  times: number[];
  layout: SheetLayout;
}

function cueAt(markers: MarkerSource, time: number): string {
  return markerEntries(markers)
    .filter(([, at]) => Math.abs(at - time) < 0.08)
    .map(([name]) => name)
    .join(', ');
}

function createSheetLayout(video: VideoSpec, options: ContactSheetOptions): SheetLayout {
  const tileWidth = options.tileWidth ?? 480;
  const tileHeight = Math.max(1, Math.round((tileWidth * video.height) / video.width));
  const columns = Math.max(1, options.columns ?? 3);
  const gutter = 12;
  const labelHeight = 28;
  return {
    tileWidth,
    tileHeight,
    columns,
    gutter,
    labelHeight,
    cellWidth: tileWidth + gutter,
    cellHeight: tileHeight + labelHeight + gutter,
  };
}

function createSheet(video: VideoSpec, options: ContactSheetOptions): SheetState {
  const times = sampleTimes(video, options);
  const layout = createSheetLayout(video, options);
  const rows = Math.max(1, Math.ceil(times.length / layout.columns));
  const gutter = layout.gutter;
  const canvas = createCanvas(
    layout.columns * layout.cellWidth + gutter,
    rows * layout.cellHeight + gutter,
  );
  const sheet = canvas.getContext('2d');
  sheet.fillStyle = '#0b0f19';
  sheet.fillRect(0, 0, canvas.width, canvas.height);
  return { sheet, canvas, markers: video.markers ?? {}, times, layout };
}

function drawTile(state: SheetState, frameCanvas: Canvas, time: number, index: number): void {
  const { sheet, layout, markers } = state;
  const { gutter, labelHeight, tileWidth, tileHeight, cellWidth, cellHeight, columns } = layout;
  const x = gutter + (index % columns) * cellWidth;
  const y = gutter + Math.floor(index / columns) * cellHeight;
  sheet.drawImage(frameCanvas, x, y + labelHeight, tileWidth, tileHeight);
  sheet.fillStyle = '#1e293b';
  sheet.fillRect(x, y, tileWidth, labelHeight);
  const cue = cueAt(markers, time);
  sheet.fillStyle = '#e2e8f0';
  sheet.font = '600 14px system-ui, sans-serif';
  sheet.textBaseline = 'middle';
  sheet.fillText(`${time.toFixed(2)}s${cue ? `  ·  ${cue}` : ''}`, x + 8, y + labelHeight / 2);
  sheet.strokeStyle = '#334155';
  sheet.lineWidth = 1;
  sheet.strokeRect(x + 0.5, y + labelHeight + 0.5, tileWidth - 1, tileHeight - 1);
}

function writeSheet(state: SheetState, projectDir: string, out?: string): string {
  const path = resolve(projectDir, out ?? 'output/contact-sheet.png');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, state.canvas.toBuffer('image/png'));
  return path;
}

/**
 * Render sampled frames into a labeled PNG grid for fast visual inspection.
 * Intended as the primary way to check a whole timeline in one image.
 *
 * @param video Video to sample.
 * @param projectDir Video project directory used to resolve `options.out`.
 * @param options Sample times, output path, columns, and tile width.
 */
export function contactSheet(
  video: VideoSpec,
  projectDir: string,
  options: ContactSheetOptions = {},
): { path: string; times: number[] } {
  registerBundledFonts();
  registerHostPlatform();
  const state = createSheet(video, options);
  const scratch = createCanvas(video.width, video.height);
  const scratchCtx = scratch.getContext('2d') as unknown as CanvasRenderingContext2D;
  state.times.forEach((time, index) => {
    renderFrame(video, scratchCtx, time);
    drawTile(state, scratch, time, index);
  });
  return { path: writeSheet(state, projectDir, options.out), times: state.times };
}

/**
 * Verify sampled frames and draw the contact sheet from the same renders,
 * avoiding a second render pass for every sampled frame.
 *
 * @param video Video to verify and sample.
 * @param projectDir Video project directory used to resolve `options.out`.
 * @param options Verification plus contact-sheet settings in one object.
 */
export function verifyWithSheet(
  video: VideoSpec,
  projectDir: string,
  options: VerifySheetOptions = {},
): VerifySheetResult {
  registerBundledFonts();
  registerHostPlatform();
  const state = createSheet(video, options);
  const draw = (time: number, canvas: Canvas): void => {
    const index = state.times.indexOf(time);
    if (index >= 0) {
      drawTile(state, canvas, time, index);
    }
  };
  const { report, times } = runVerification(video, options, draw);
  return { report, path: writeSheet(state, projectDir, options.out), times };
}
