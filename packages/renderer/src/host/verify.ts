/** @layout Frame verification and labeled contact-sheet generation */

import './font-env.ts';

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { type Canvas, createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

import type { Camera } from '../core/camera.ts';
import {
  type Diagnostic,
  type LabelRecord,
  type TimeRefUse,
  validateVideo,
} from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import { walkSceneTree } from '../core/scene.ts';
import { markerEntries, type MarkerSource } from '../core/timeline.ts';
import { cameraAt, renderFrame, type VideoSpec } from '../core/video.ts';
import {
  type AttributedSource,
  type AttributionItem,
  collectAttribution,
} from '../draw/attribution.ts';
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

interface RuntimeState {
  timeUses: Map<string, TimeRefUse>;
  credits: Set<string>;
  sources: AttributedSource[];
  labelIssues: Map<string, VerifyIssue>;
  cameraReported: boolean;
}

interface VerifyContext {
  video: VideoSpec;
  canvasA: Canvas;
  ctxA: CanvasRenderingContext2D;
  canvasB: Canvas;
  ctxB: CanvasRenderingContext2D;
  onFrame?: FrameObserver;
  record: boolean;
  labels: boolean;
  runtime: RuntimeState;
}

function formatSeconds(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(2).replace(/\.?0+$/, '');
}

function collectLayerSources(video: VideoSpec): AttributedSource[] {
  const sources: AttributedSource[] = [];
  walkSceneTree(video.render, (entry) => {
    const list = (entry.draw as { sources?: readonly AttributedSource[] }).sources;
    if (!Array.isArray(list)) {
      return;
    }
    for (const source of list) {
      if (!sources.includes(source)) {
        sources.push(source);
      }
    }
  });
  return sources;
}

function createRuntimeState(video: VideoSpec): RuntimeState {
  return {
    timeUses: new Map(),
    credits: new Set(),
    sources: collectLayerSources(video),
    labelIssues: new Map(),
    cameraReported: false,
  };
}

function cameraIsNonFinite(camera: Camera): boolean {
  return [camera.x, camera.y, camera.zoom, camera.rotation].some(
    (value) => !Number.isFinite(value),
  );
}

function cameraFields(camera: Camera): string {
  return `x=${String(camera.x)}, y=${String(camera.y)}, zoom=${String(camera.zoom)}, rotation=${String(camera.rotation)}`;
}

function resolveFrameCamera(video: VideoSpec, time: number, frame: Frame): Camera | undefined {
  if (typeof video.camera === 'function') {
    return frame.camera;
  }
  if (Array.isArray(video.camera)) {
    try {
      return cameraAt(video, time);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function checkRuntimeCamera(
  state: VerifyContext,
  time: number,
  frame: Frame,
  issues: VerifyIssue[],
): void {
  const { video, runtime } = state;
  if (runtime.cameraReported) {
    return;
  }
  const camera = resolveFrameCamera(video, time, frame);
  if (!camera || !cameraIsNonFinite(camera)) {
    return;
  }
  runtime.cameraReported = true;
  issues.push({
    severity: 'error',
    kind: 'camera-non-finite',
    video: video.name,
    subject: 'camera',
    time,
    message: `Camera is non-finite at t=${formatSeconds(time)}s (${cameraFields(camera)}); check camera keys or the follow-camera function.`,
    hint: 'Check camera keys or the follow-camera function for divisions by zero or unresolved markers.',
  });
}

function timeUseKey(use: TimeRefUse): string {
  return `${use.kind}\u0000${JSON.stringify(use.ref)}\u0000${use.end ?? ''}`;
}

function collectTimeUses(runtime: RuntimeState, uses: readonly TimeRefUse[]): void {
  for (const use of uses) {
    const key = timeUseKey(use);
    if (!runtime.timeUses.has(key)) {
      runtime.timeUses.set(key, use);
    }
  }
}

function timeUseIssue(video: VideoSpec, use: TimeRefUse): VerifyIssue | undefined {
  const duration = video.duration;
  if (use.end !== undefined && use.end > duration + 1e-6) {
    return {
      severity: 'warning',
      kind: 'tween-out-of-range',
      video: video.name,
      time: use.end,
      message: `f.${use.kind} from ${JSON.stringify(use.ref)} ends at ${use.end.toFixed(2)}s, after the video duration (${duration}s); the animation never finishes.`,
      hint: `Shorten the duration or raise duration to ≥ ${use.end.toFixed(2)}s.`,
    };
  }
  if (use.start > duration + 1e-6) {
    return {
      severity: 'warning',
      kind: 'tween-out-of-range',
      video: video.name,
      time: use.start,
      message: `f.${use.kind} from ${JSON.stringify(use.ref)} starts at ${use.start.toFixed(2)}s, after the video duration (${duration}s); it never runs.`,
      hint: `Move it earlier or raise duration to ≥ ${use.start.toFixed(2)}s.`,
    };
  }
  return undefined;
}

function timeUseIssues(video: VideoSpec, runtime: RuntimeState): VerifyIssue[] {
  const issues: VerifyIssue[] = [];
  for (const use of runtime.timeUses.values()) {
    const issue = timeUseIssue(video, use);
    if (issue) {
      issues.push(issue);
    }
  }
  return issues;
}

function labelRectText(rect: LabelRecord['rect']): string {
  return `${formatSeconds(rect.x)},${formatSeconds(rect.y)} ${formatSeconds(rect.width)}×${formatSeconds(rect.height)}`;
}

function isOffscreenLabel(rect: LabelRecord['rect'], width: number, height: number): boolean {
  return (
    rect.x + rect.width <= 0 || rect.x >= width || rect.y + rect.height <= 0 || rect.y >= height
  );
}

interface EdgeOverflow {
  edge: string;
  px: number;
}

function clippedLabelEdge(
  rect: LabelRecord['rect'],
  width: number,
  height: number,
): EdgeOverflow | undefined {
  const overflows: [string, number][] = [
    ['left', -rect.x],
    ['right', rect.x + rect.width - width],
    ['top', -rect.y],
    ['bottom', rect.y + rect.height - height],
  ];
  let worst: EdgeOverflow | undefined;
  for (const [edge, px] of overflows) {
    if (px > 0 && (worst === undefined || px > worst.px)) {
      worst = { edge, px };
    }
  }
  return worst;
}

interface SafeHit {
  side: string;
  inset: number;
}

function safeLabelHit(
  rect: LabelRecord['rect'],
  safe: Frame['safe'],
  width: number,
  height: number,
): SafeHit | undefined {
  const hits: SafeHit[] = [];
  if (rect.x < safe.left) {
    hits.push({ side: 'left', inset: safe.left });
  }
  if (rect.y < safe.top) {
    hits.push({ side: 'top', inset: safe.top });
  }
  if (rect.x + rect.width > width - safe.right) {
    hits.push({ side: 'right', inset: safe.right });
  }
  if (rect.y + rect.height > height - safe.bottom) {
    hits.push({ side: 'bottom', inset: safe.bottom });
  }
  return hits.find((hit) => hit.side === 'bottom') ?? hits[0];
}

function pushLabelIssue(runtime: RuntimeState, key: string, issue: VerifyIssue): void {
  if (!runtime.labelIssues.has(key)) {
    runtime.labelIssues.set(key, issue);
  }
}

function safeAreaIssue(video: VideoSpec, label: LabelRecord, hit: SafeHit): VerifyIssue {
  const time = formatSeconds(label.time);
  const strip = hit.side === 'bottom' && video.attribution !== false;
  const message = strip
    ? `Label "${label.text}" overlaps the bottom safe area / attribution strip (${hit.inset}px) at t=${time}s.`
    : `Label "${label.text}" overlaps the ${hit.side} safe area (${hit.inset}px) at t=${time}s.`;
  const hint = strip
    ? 'Move the label above the strip or use f.attribution with a different position.'
    : 'Keep the label inside frame.safe or reduce labelOffset.';
  return {
    severity: 'warning',
    kind: 'label-safe-area',
    video: video.name,
    subject: label.text,
    time: label.time,
    message,
    hint,
  };
}

function checkSingleLabel(
  runtime: RuntimeState,
  video: VideoSpec,
  frame: Frame,
  label: LabelRecord,
): void {
  const { rect } = label;
  const time = formatSeconds(label.time);
  if (isOffscreenLabel(rect, frame.width, frame.height)) {
    pushLabelIssue(runtime, `label-offscreen\u0000${label.text}`, {
      severity: 'warning',
      kind: 'label-offscreen',
      video: video.name,
      subject: label.text,
      time: label.time,
      message: `Label "${label.text}" is off-screen at t=${time}s (rect ${labelRectText(rect)}).`,
      hint: 'Check labelOffset or the camera framing.',
    });
  } else {
    const clip = clippedLabelEdge(rect, frame.width, frame.height);
    if (clip) {
      pushLabelIssue(runtime, `label-clipped\u0000${label.text}`, {
        severity: 'warning',
        kind: 'label-clipped',
        video: video.name,
        subject: label.text,
        time: label.time,
        message: `Label "${label.text}" is clipped by the ${clip.edge} canvas edge at t=${time}s (${formatSeconds(clip.px)}px beyond).`,
        hint: 'Reduce labelOffset or adjust camera padding.',
      });
    }
  }
  const hit = safeLabelHit(rect, frame.safe, frame.width, frame.height);
  if (hit) {
    pushLabelIssue(runtime, `label-safe-area\u0000${label.text}`, safeAreaIssue(video, label, hit));
  }
}

function rectArea(rect: LabelRecord['rect']): number {
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

function intersectionArea(a: LabelRecord['rect'], b: LabelRecord['rect']): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

function checkPairOverlap(
  runtime: RuntimeState,
  video: VideoSpec,
  a: LabelRecord,
  b: LabelRecord,
): void {
  const smaller = Math.min(rectArea(a.rect), rectArea(b.rect));
  if (smaller <= 0) {
    return;
  }
  const area = intersectionArea(a.rect, b.rect);
  if (area / smaller <= 0.25) {
    return;
  }
  const texts = [a.text, b.text].sort();
  const key = `label-overlap\u0000${texts[0]}\u0000${texts[1]}`;
  if (runtime.labelIssues.has(key)) {
    return;
  }
  const percent = Math.round((area / smaller) * 100);
  pushLabelIssue(runtime, key, {
    severity: 'warning',
    kind: 'label-overlap',
    video: video.name,
    subject: `${texts[0]} / ${texts[1]}`,
    time: a.time,
    message: `Labels "${texts[0]}" and "${texts[1]}" overlap at t=${formatSeconds(a.time)}s (${percent}% of the smaller plate).`,
    hint: 'Adjust labelOffset/labelSpace or labelReveal/labelFade timing.',
  });
}

function overlapEligible(label: LabelRecord): boolean {
  return label.kind === 'plate' || label.kind === 'station';
}

function checkLabelOverlaps(
  runtime: RuntimeState,
  video: VideoSpec,
  labels: readonly LabelRecord[],
): void {
  const eligible = labels.filter(overlapEligible);
  for (let i = 0; i < eligible.length; i++) {
    for (let j = i + 1; j < eligible.length; j++) {
      checkPairOverlap(runtime, video, eligible[i]!, eligible[j]!);
    }
  }
}

function collectLabelChecks(state: VerifyContext, frame: Frame): void {
  for (const label of frame.labels) {
    checkSingleLabel(state.runtime, state.video, frame, label);
  }
  checkLabelOverlaps(state.runtime, state.video, frame.labels);
}

function collectRuntime(
  state: VerifyContext,
  time: number,
  frame: Frame,
  issues: VerifyIssue[],
): void {
  checkRuntimeCamera(state, time, frame, issues);
  collectTimeUses(state.runtime, frame.timeUses);
  if (state.labels) {
    collectLabelChecks(state, frame);
  }
  for (const credit of frame.credits) {
    state.runtime.credits.add(credit.text);
  }
}

function manualCreditTexts(video: VideoSpec): Set<string> {
  const texts = new Set<string>();
  if (video.attribution === undefined || video.attribution === false) {
    return texts;
  }
  const items = (
    Array.isArray(video.attribution) ? video.attribution : [video.attribution]
  ) as AttributionItem[];
  for (const entry of collectAttribution(items)) {
    texts.add(entry.text);
  }
  return texts;
}

function attributionIssues(video: VideoSpec, runtime: RuntimeState): VerifyIssue[] {
  if (video.attribution === false) {
    return [];
  }
  const credited = new Set(runtime.credits);
  for (const text of manualCreditTexts(video)) {
    credited.add(text);
  }
  const issues: VerifyIssue[] = [];
  for (const source of runtime.sources) {
    for (const entry of source.attribution) {
      if (credited.has(entry.text)) {
        continue;
      }
      credited.add(entry.text);
      issues.push({
        severity: 'warning',
        kind: 'attribution-missing',
        video: video.name,
        subject: entry.text,
        time: 0,
        message: `Data source "${entry.text}" is drawn but not credited.`,
        hint: 'Draw it through a primitive that auto-credits (f.osm/f.geo/f.geology/worldLayer/basemapLayer/createBakedBasemap), call f.credit(data), or add it to video.attribution.',
      });
    }
  }
  return issues;
}

function runtimeIssues(video: VideoSpec, runtime: RuntimeState): VerifyIssue[] {
  return [
    ...timeUseIssues(video, runtime),
    ...attributionIssues(video, runtime),
    ...runtime.labelIssues.values(),
  ];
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
  let frame: Frame;
  let dataA: Buffer;
  try {
    frame = renderFrame(state.video, checked, time, { record: state.record });
    dataA = state.canvasA.data();
  } catch (error) {
    issues.push(renderIssue(time, error));
    return;
  }
  pushNonFiniteIssues(time, nonFinite, issues);
  if (state.record) {
    collectRuntime(state, time, frame, issues);
  }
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
  options: VerifyOptions,
  runtime: RuntimeState,
  onFrame?: FrameObserver,
): VerifyContext {
  const scale = options.scale ?? 1;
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
    record: options.diagnostics !== false,
    labels: options.labels !== false,
    runtime,
  };
}

function runVerification(
  video: VideoSpec,
  options: VerifyOptions,
  onFrame?: FrameObserver,
): VerifyRun {
  registerBundledFonts();
  registerHostPlatform();
  const runtime = createRuntimeState(video);
  const state = createVerifyContext(video, options, runtime, onFrame);
  const times = sampleTimes(video, options);
  const issues: VerifyIssue[] =
    options.diagnostics === false ? [] : diagnosticsToIssues(validateVideo(video));
  for (const time of times) {
    verifyFrame(state, time, issues);
  }
  if (state.record) {
    issues.push(...runtimeIssues(video, runtime));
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
