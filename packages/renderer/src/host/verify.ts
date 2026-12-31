/** @layout Frame verification and labeled contact-sheet generation */

import './font-env.ts';

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { type Canvas, createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

import type { Camera } from '../core/camera.ts';
import {
  createTextRecorder,
  instrument,
  resetRecorder,
  type TextRecorder,
  type TextRunRecord,
} from '../core/canvas-probe.ts';
import { srgbLuminance, wcagContrast } from '../core/color.ts';
import {
  type Diagnostic,
  type DiagnosticKind,
  type IssueBBox,
  type LabelRecord,
  type TimeRefUse,
  validateVideo,
} from '../core/diagnostics.ts';
import type { Frame } from '../core/frame.ts';
import { walkSceneTree } from '../core/scene.ts';
import { markerEntries, type MarkerSource } from '../core/timeline.ts';
import { cameraAt, type HoldSpan, renderFrame, type VideoSpec } from '../core/video.ts';
import {
  type AttributedSource,
  type AttributionItem,
  collectAttribution,
} from '../draw/attribution.ts';
import type { BrowserFrameHost, FrameProbeResult } from './browser-frames.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';

export interface SampleOptions {
  times?: number[];
  samples?: number;
  includeMarkers?: boolean;
}

export interface VerifyIssue extends Diagnostic {
  time: number;
}

export interface VerifyReport {
  ok: boolean;
  frames: number;
  times: number[];
  issues: VerifyIssue[];
  sweptFrames?: number;
}

export interface VerifyOptions extends SampleOptions {
  scale?: number;
  startMotionWindow?: number;
  startMotionSamples?: number;
  diagnostics?: boolean;
  labels?: boolean;
  sweep?: boolean | 'samples';
  from?: number;
  to?: number;
  temporal?: boolean;
  contrast?: boolean;
}

export interface ContactSheetOptions extends SampleOptions {
  out?: string;
  columns?: number;
  tileWidth?: number;
}

export interface VerifySheetOptions extends VerifyOptions, ContactSheetOptions {}

export interface VerifySheetResult {
  report: VerifyReport;
  path: string;
  times: number[];
}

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

function isUniform(data: Uint8Array): boolean {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      const value = data[i + channel]!;
      if (value < min) {
        min = value;
      }
      if (value > max) {
        max = value;
      }
    }
    if (max - min > 2) {
      return false;
    }
  }
  return true;
}

const RENDER_TOLERANCE = 4;

function framesMatch(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const wordsA = new Uint32Array(a.buffer, a.byteOffset, a.length >> 2);
  const wordsB = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2);
  for (let i = 0; i < wordsA.length; i++) {
    if (wordsA[i] === wordsB[i]) {
      continue;
    }
    const base = i << 2;
    for (let j = 0; j < 4; j++) {
      if (Math.abs(a[base + j]! - b[base + j]!) > RENDER_TOLERANCE) {
        return false;
      }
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

interface SmallTextRecord {
  text: string;
  size: number;
  time: number;
}

interface RuntimeState {
  timeUses: Map<string, TimeRefUse>;
  credits: Set<string>;
  sources: AttributedSource[];
  labelIssues: Map<string, VerifyIssue>;
  smallText: Map<string, SmallTextRecord>;
  cameraReported: boolean;
}

interface FrameObservation {
  time: number;
  width: number;
  height: number;
  pixels: Uint8Array;
  runs: readonly TextRunRecord[];
  nonFinite?: readonly string[];
  smallText?: readonly { text: string; size: number }[];
  labels?: readonly LabelRecord[];
  timeUses?: readonly TimeRefUse[];
  credits?: readonly string[];
  camera?: Camera;
  safe?: Frame['safe'];
  determinism?: boolean;
  tile?: Uint8Array;
}

interface AnalysisState {
  video: VideoSpec;
  options: VerifyOptions;
  issues: VerifyIssue[];
  runtime: RuntimeState;
  contrast: ContrastContext;
  contrastEnabled: boolean;
  recorder: TextRecorder;
  snapshots: RunSnapshot[];
  currentTime: number;
}

export const MIN_TYPE_PX = 24;

export function minTextSize(height: number): number {
  return (MIN_TYPE_PX * height) / 1080;
}

function recordSmallText(state: AnalysisState, text: string, size: number, time: number): void {
  if (size >= minTextSize(state.video.height) - 1e-6 || state.runtime.smallText.size >= 64) {
    return;
  }
  const key = `${size.toFixed(1)}\u0000${text}`;
  if (!state.runtime.smallText.has(key)) {
    state.runtime.smallText.set(key, { text, size, time });
  }
}

function formatSeconds(value: number): string {
  if (Number.isInteger(value)) {
    return String(value);
  }
  return value.toFixed(2).replace(/\.?0+$/, '');
}

interface ContrastContext {
  video: VideoSpec;
  issues: VerifyIssue[];
  seen: Map<string, VerifyIssue>;
  count: number;
}

const MAX_CONTRAST = 6;

interface ContrastFrame {
  time: number;
  pixels: Uint8Array;
  width: number;
  height: number;
}

interface PixelSize {
  width: number;
  height: number;
}

function sampleLumaAt(pixels: Uint8Array, size: PixelSize, x: number, y: number): number {
  const offset = (y * size.width + x) * 4;
  return srgbLuminance(pixels[offset]!, pixels[offset + 1]!, pixels[offset + 2]!);
}

function clampIndex(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function backgroundLuma(pixels: Uint8Array, size: PixelSize, bbox: IssueBBox): number | undefined {
  if (pixels.length < size.width * size.height * 4) {
    return undefined;
  }
  const pad = Math.max(2, Math.min(8, Math.round(Math.min(bbox.width, bbox.height) * 0.2)));
  const x0 = clampIndex(Math.floor(bbox.x - pad), 0, size.width - 1);
  const y0 = clampIndex(Math.floor(bbox.y - pad), 0, size.height - 1);
  const x1 = clampIndex(Math.ceil(bbox.x + bbox.width + pad), 1, size.width);
  const y1 = clampIndex(Math.ceil(bbox.y + bbox.height + pad), 1, size.height);
  if (x1 <= x0 || y1 <= y0) {
    return undefined;
  }
  const cols = Math.max(2, Math.min(32, Math.round((x1 - x0) / 6)));
  const rows = Math.max(2, Math.min(16, Math.round((y1 - y0) / 6)));
  const samples: number[] = [];
  for (let col = 0; col < cols; col++) {
    const px = x0 + Math.floor(((col + 0.5) * (x1 - x0)) / cols);
    samples.push(sampleLumaAt(pixels, size, px, y0));
    samples.push(sampleLumaAt(pixels, size, px, y1 - 1));
  }
  for (let row = 1; row < rows - 1; row++) {
    const py = y0 + Math.floor(((row + 0.5) * (y1 - y0)) / rows);
    samples.push(sampleLumaAt(pixels, size, x0, py));
    samples.push(sampleLumaAt(pixels, size, x1 - 1, py));
  }
  samples.sort((a, b) => a - b);
  return samples[samples.length >> 1];
}

function runBackgroundLuma(frame: ContrastFrame, run: TextRunRecord): number | undefined {
  if (run.stroke !== undefined && run.stroke.a >= 0.85) {
    return srgbLuminance(run.stroke.r, run.stroke.g, run.stroke.b);
  }
  return backgroundLuma(frame.pixels, frame, run);
}

function contrastIssue(
  ctx: ContrastContext,
  run: TextRunRecord,
  spec: { time: number; ratio: number; required: number },
): VerifyIssue {
  return {
    severity: 'warning',
    kind: 'contrast-low',
    rule: 'contrast-low',
    video: ctx.video.name,
    subject: textSample(run.text),
    time: spec.time,
    bbox: { x: run.x, y: run.y, width: run.width, height: run.height },
    message: `Text "${textSample(run.text)}" contrast ${spec.ratio.toFixed(2)}:1 is below ${spec.required}:1 at ${formatSeconds(run.size)}px (t=${formatSeconds(spec.time)}s).`,
    hint: 'Raise text/background contrast, add a scrim or plate, or shrink the bright area behind it.',
  };
}

function checkRunContrast(ctx: ContrastContext, frame: ContrastFrame, run: TextRunRecord): void {
  if (run.alpha < 0.85 || run.color === undefined) {
    return;
  }
  const background = runBackgroundLuma(frame, run);
  if (background === undefined) {
    return;
  }
  const foreground = srgbLuminance(run.color.r, run.color.g, run.color.b);
  const effective = foreground * run.alpha + background * (1 - run.alpha);
  const required = run.size >= (32 * ctx.video.height) / 1080 ? 3 : 4.5;
  const ratio = wcagContrast(effective, background);
  if (ratio + 1e-6 >= required) {
    return;
  }
  const key = `contrast\u0000${run.text}`;
  if (ctx.seen.has(key) || ctx.count >= MAX_CONTRAST) {
    return;
  }
  ctx.count++;
  const issue = contrastIssue(ctx, run, { time: frame.time, ratio, required });
  ctx.seen.set(key, issue);
  ctx.issues.push(issue);
}

function checkContrastRuns(
  ctx: ContrastContext,
  frame: ContrastFrame,
  runs: readonly TextRunRecord[],
): void {
  for (const run of runs) {
    checkRunContrast(ctx, frame, run);
  }
}

const TEMPORAL = {
  stepPx: 14,
  speedPxPerS: 2400,
  teleportPx: 300,
  snapPxPerS: 2800,
  popAlpha: 0.95,
  fadeCutAlpha: 0.001,
  minAlpha: 0.05,
  oscMinPx: 0.5,
  oscMaxPx: 8,
  replaceOverlap: 0.3,
} as const;

interface RunSnapshot {
  time: number;
  runs: TextRunRecord[];
}

interface TemporalContext {
  video: VideoSpec;
  issues: VerifyIssue[];
  seen: Map<string, VerifyIssue>;
  counts: Map<DiagnosticKind, number>;
  cuts: readonly number[];
}

const MAX_TEMPORAL_PER_RULE = 6;

function rectOverlapRatio(a: TextRunRecord, b: TextRunRecord): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) {
    return 0;
  }
  const smaller = Math.min(a.width * a.height, b.width * b.height);
  return smaller <= 0 ? 0 : (width * height) / smaller;
}

function replacedBy(run: TextRunRecord, others: readonly TextRunRecord[]): boolean {
  return others.some(
    (other) => other.id !== run.id && rectOverlapRatio(run, other) > TEMPORAL.replaceOverlap,
  );
}

function pushTemporal(
  ctx: TemporalContext,
  rule: DiagnosticKind,
  run: TextRunRecord,
  spec: { time: number; message: string; hint: string },
): void {
  const key = `${rule}\u0000${run.text}`;
  if (ctx.seen.has(key) || (ctx.counts.get(rule) ?? 0) >= MAX_TEMPORAL_PER_RULE) {
    return;
  }
  ctx.counts.set(rule, (ctx.counts.get(rule) ?? 0) + 1);
  const issue: VerifyIssue = {
    severity: 'warning',
    kind: rule,
    rule,
    video: ctx.video.name,
    subject: textSample(run.text),
    time: spec.time,
    bbox: { x: run.x, y: run.y, width: run.width, height: run.height },
    message: spec.message,
    hint: spec.hint,
  };
  ctx.seen.set(key, issue);
  ctx.issues.push(issue);
}

function cutBetween(cuts: readonly number[], from: number, to: number): boolean {
  return cuts.some((cut) => cut > from + 1e-6 && cut <= to + 1e-6);
}

interface PopInFrame {
  prev: RunSnapshot;
  next?: RunSnapshot;
  time: number;
  prevMap: Map<number, TextRunRecord>;
}

function checkPopIn(ctx: TemporalContext, run: TextRunRecord, frame: PopInFrame): void {
  const before = frame.prevMap.get(run.id);
  if (before !== undefined && before.alpha > 0.004) {
    return;
  }
  if (run.alpha < TEMPORAL.popAlpha || run.clipped || replacedBy(run, frame.prev.runs)) {
    return;
  }
  if (frame.next !== undefined && replacedBy(run, frame.next.runs)) {
    return;
  }
  pushTemporal(ctx, 'pop-in', run, {
    time: frame.time,
    message: `Text "${textSample(run.text)}" pops in at alpha ${run.alpha.toFixed(2)} at t=${formatSeconds(frame.time)}s.`,
    hint: 'Fade the text in over at least 0.2s, or declare a cut.',
  });
}

function checkPopOut(ctx: TemporalContext, run: TextRunRecord, cur: RunSnapshot): void {
  if (run.alpha <= 0.15 || run.clipped || replacedBy(run, cur.runs)) {
    return;
  }
  pushTemporal(ctx, 'pop-out', run, {
    time: cur.time,
    message: `Text "${textSample(run.text)}" disappears at alpha ${run.alpha.toFixed(2)} at t=${formatSeconds(cur.time)}s.`,
    hint: 'Fade the text out, or declare a cut.',
  });
}

function checkRunMotion(
  ctx: TemporalContext,
  before: TextRunRecord,
  after: TextRunRecord,
  step: { dt: number; time: number },
): void {
  if (before.alpha > 0.5 && after.alpha <= TEMPORAL.fadeCutAlpha) {
    pushTemporal(ctx, 'fade-cut', after, {
      time: step.time,
      message: `Text "${textSample(after.text)}" alpha cuts from ${before.alpha.toFixed(2)} to ${after.alpha.toFixed(2)}.`,
      hint: 'Fade the text out smoothly.',
    });
  }
  if (before.alpha <= TEMPORAL.minAlpha || after.alpha <= TEMPORAL.minAlpha) {
    return;
  }
  const dx = after.x - before.x;
  const dy = after.y - before.y;
  const distance = Math.max(Math.abs(dx), Math.abs(dy));
  if (distance > TEMPORAL.teleportPx) {
    pushTemporal(ctx, 'teleport', after, {
      time: step.time,
      message: `Text "${textSample(after.text)}" teleports ${distance.toFixed(1)}px in one frame.`,
      hint: 'Keep the label anchored; avoid layout flips or discontinuous easing.',
    });
    return;
  }
  const allowance = TEMPORAL.stepPx + TEMPORAL.speedPxPerS * step.dt;
  if (distance > allowance) {
    pushTemporal(ctx, 'jump', after, {
      time: step.time,
      message: `Text "${textSample(after.text)}" jumps ${distance.toFixed(1)}px in ${(step.dt * 1000).toFixed(0)}ms (limit ${allowance.toFixed(1)}px).`,
      hint: 'Check for an un-eased position change or a camera key snap.',
    });
  }
}

function checkTransitions(
  ctx: TemporalContext,
  ring: { prev: RunSnapshot; cur: RunSnapshot; next?: RunSnapshot },
): void {
  const { prev, cur, next } = ring;
  const dt = cur.time - prev.time;
  if (dt <= 0 || cutBetween(ctx.cuts, prev.time, cur.time)) {
    return;
  }
  const prevMap = new Map(prev.runs.map((run) => [run.id, run]));
  const curMap = new Map(cur.runs.map((run) => [run.id, run]));
  for (const run of cur.runs) {
    checkPopIn(ctx, run, { prev, next, time: cur.time, prevMap });
    const before = prevMap.get(run.id);
    if (before !== undefined) {
      checkRunMotion(ctx, before, run, { dt, time: cur.time });
    }
  }
  for (const run of prev.runs) {
    if (!curMap.has(run.id)) {
      checkPopOut(ctx, run, cur);
    }
  }
}

function snapVelocity(
  before: TextRunRecord,
  run: TextRunRecord,
  after: TextRunRecord,
  dt: { dt1: number; dt2: number },
): number {
  const dvx = (after.x - run.x) / dt.dt2 - (run.x - before.x) / dt.dt1;
  const dvy = (after.y - run.y) / dt.dt2 - (run.y - before.y) / dt.dt1;
  return Math.max(Math.abs(dvx), Math.abs(dvy));
}

function checkSnap(
  ctx: TemporalContext,
  ring: { prev: RunSnapshot; cur: RunSnapshot; next: RunSnapshot },
): void {
  const { prev, cur, next } = ring;
  if (cutBetween(ctx.cuts, prev.time, next.time)) {
    return;
  }
  const dt = { dt1: cur.time - prev.time, dt2: next.time - cur.time };
  const prevMap = new Map(prev.runs.map((run) => [run.id, run]));
  const nextMap = new Map(next.runs.map((run) => [run.id, run]));
  for (const run of cur.runs) {
    const before = prevMap.get(run.id);
    const after = nextMap.get(run.id);
    if (!before || !after) {
      continue;
    }
    const faintest = Math.min(before.alpha, run.alpha, after.alpha);
    if (faintest <= TEMPORAL.minAlpha) {
      continue;
    }
    const velocity = snapVelocity(before, run, after, dt);
    if (velocity > TEMPORAL.snapPxPerS) {
      pushTemporal(ctx, 'snap', run, {
        time: cur.time,
        message: `Text "${textSample(run.text)}" snaps velocity (${velocity.toFixed(0)}px/s discontinuity).`,
        hint: 'Check easing continuity or a camera key discontinuity.',
      });
    }
  }
}

interface OscRange {
  min: number;
  max: number;
}

function isOscTriplet(deltas: readonly number[], range: OscRange): boolean {
  const within = deltas.every(
    (delta) => Math.abs(delta) >= range.min && Math.abs(delta) <= range.max,
  );
  return within && deltas[0]! * deltas[1]! < 0 && deltas[1]! * deltas[2]! < 0;
}

interface OscRing {
  r0: TextRunRecord;
  r1: TextRunRecord;
  cur: TextRunRecord;
  r3: TextRunRecord;
}

function oscillationRun(ring: OscRing, range: OscRange): boolean {
  const faintest = Math.min(ring.r0.alpha, ring.r1.alpha, ring.cur.alpha, ring.r3.alpha);
  if (faintest <= 0.15) {
    return false;
  }
  const xs = [ring.r1.x - ring.r0.x, ring.cur.x - ring.r1.x, ring.r3.x - ring.cur.x];
  const ys = [ring.r1.y - ring.r0.y, ring.cur.y - ring.r1.y, ring.r3.y - ring.cur.y];
  return isOscTriplet(xs, range) || isOscTriplet(ys, range);
}

function checkOscillation(
  ctx: TemporalContext,
  ring: { prev2: RunSnapshot; prev: RunSnapshot; cur: RunSnapshot; next: RunSnapshot },
): void {
  const { prev2, prev, cur, next } = ring;
  if (cutBetween(ctx.cuts, prev2.time, next.time)) {
    return;
  }
  const map2 = new Map(prev2.runs.map((run) => [run.id, run]));
  const map1 = new Map(prev.runs.map((run) => [run.id, run]));
  const map3 = new Map(next.runs.map((run) => [run.id, run]));
  const range: OscRange = { min: TEMPORAL.oscMinPx, max: TEMPORAL.oscMaxPx };
  for (const run of cur.runs) {
    const r0 = map2.get(run.id);
    const r1 = map1.get(run.id);
    const r3 = map3.get(run.id);
    if (!r0 || !r1 || !r3) {
      continue;
    }
    if (!oscillationRun({ r0, r1, cur: run, r3 }, range)) {
      continue;
    }
    pushTemporal(ctx, 'oscillation', run, {
      time: cur.time,
      message: `Text "${textSample(run.text)}" oscillates (velocity reverses twice across 4 frames).`,
      hint: 'Remove conflicting animations or seed jitter deterministically.',
    });
  }
}

function evaluateTemporal(ctx: TemporalContext, snapshots: readonly RunSnapshot[]): void {
  for (let i = 0; i < snapshots.length; i++) {
    const cur = snapshots[i]!;
    const prev = snapshots[i - 1];
    const prev2 = snapshots[i - 2];
    const next = snapshots[i + 1];
    if (prev) {
      checkTransitions(ctx, { prev, cur, next });
    }
    if (prev && next) {
      checkSnap(ctx, { prev, cur, next });
    }
    if (prev2 && prev && next) {
      checkOscillation(ctx, { prev2, prev, cur, next });
    }
  }
}

function runDistance(a: TextRunRecord, b: TextRunRecord): number {
  const ax = a.x + a.width / 2;
  const ay = a.y + a.height / 2;
  const bx = b.x + b.width / 2;
  const by = b.y + b.height / 2;
  return Math.hypot(ax - bx, ay - by);
}

function nearestRun(run: TextRunRecord, candidates: readonly TextRunRecord[]): TextRunRecord {
  let best = candidates[0]!;
  let bestDistance = runDistance(run, best);
  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i]!;
    const distance = runDistance(run, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

function groupRunsByText(runs: readonly TextRunRecord[]): Map<string, TextRunRecord[]> {
  const groups = new Map<string, TextRunRecord[]>();
  for (const run of runs) {
    const list = groups.get(run.text);
    if (list === undefined) {
      groups.set(run.text, [run]);
    } else {
      list.push(run);
    }
  }
  return groups;
}

function matchRun(
  prevByText: Map<string, TextRunRecord[]>,
  used: Set<number>,
  run: TextRunRecord,
): TextRunRecord | undefined {
  if (run.text.length < 2) {
    return undefined;
  }
  const candidates = (prevByText.get(run.text) ?? []).filter((c) => !used.has(c.id));
  return candidates.length > 0 ? nearestRun(run, candidates) : undefined;
}

function assignTrackIds(
  prev: RunSnapshot | undefined,
  runs: TextRunRecord[],
  recorder: TextRecorder,
): void {
  const prevByText = groupRunsByText(prev?.runs ?? []);
  const used = new Set<number>();
  for (const run of runs) {
    const match = matchRun(prevByText, used, run);
    if (match !== undefined) {
      used.add(match.id);
    }
    run.id = match === undefined ? recorder.nextId++ : match.id;
  }
}

function applySweepObservation(state: AnalysisState, obs: FrameObservation): void {
  const runs = obs.runs.map((run) => ({ ...run }));
  assignTrackIds(state.snapshots.at(-1), runs, state.recorder);
  if (state.options.contrast !== false) {
    checkContrastRuns(
      state.contrast,
      { time: obs.time, pixels: obs.pixels, width: obs.width, height: obs.height },
      runs,
    );
  }
  state.snapshots.push({ time: obs.time, runs });
}

function sweepRange(video: VideoSpec, options: VerifyOptions): { from: number; to: number } {
  const total = Math.max(1, Math.round(video.duration * video.fps));
  return {
    from: Math.max(0, Math.floor((options.from ?? 0) * video.fps)),
    to: Math.min(total, Math.ceil((options.to ?? video.duration) * video.fps)),
  };
}

function evaluateSweepTemporal(
  video: VideoSpec,
  ctx: ContrastContext,
  snapshots: readonly RunSnapshot[],
): void {
  const temporalCtx: TemporalContext = {
    video,
    issues: ctx.issues,
    seen: ctx.seen,
    counts: new Map(),
    cuts: video.cuts ?? [],
  };
  evaluateTemporal(temporalCtx, snapshots);
}

function sweepFrameNumbers(video: VideoSpec, options: VerifyOptions): number[] {
  if (options.sweep !== 'samples') {
    const range = sweepRange(video, options);
    return Array.from({ length: range.to - range.from }, (_, index) => range.from + index);
  }
  const total = Math.max(1, Math.round(video.duration * video.fps));
  const frames = sampleTimes(video, options).map((time) =>
    Math.max(0, Math.min(total - 1, Math.round(time * video.fps))),
  );
  return [...new Set(frames)].sort((a, b) => a - b);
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
    smallText: new Map(),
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

function resolveFrameCamera(video: VideoSpec, time: number, camera?: Camera): Camera | undefined {
  if (typeof video.camera === 'function') {
    return camera;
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

function checkRuntimeCamera(state: AnalysisState, time: number, camera?: Camera): void {
  const { video, runtime } = state;
  if (runtime.cameraReported) {
    return;
  }
  const resolved = resolveFrameCamera(video, time, camera);
  if (!resolved || !cameraIsNonFinite(resolved)) {
    return;
  }
  runtime.cameraReported = true;
  state.issues.push({
    severity: 'error',
    kind: 'camera-non-finite',
    video: video.name,
    subject: 'camera',
    time,
    message: `Camera is non-finite at t=${formatSeconds(time)}s (${cameraFields(resolved)}); check camera keys or the follow-camera function.`,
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

interface LabelFrameView {
  width: number;
  height: number;
  safe: Frame['safe'];
}

function checkSingleLabel(
  runtime: RuntimeState,
  video: VideoSpec,
  frame: LabelFrameView,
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

function collectLabelChecks(state: AnalysisState, obs: FrameObservation): void {
  const labels = obs.labels ?? [];
  const view: LabelFrameView = {
    width: obs.width,
    height: obs.height,
    safe: obs.safe ?? { left: 0, top: 0, right: 0, bottom: 0 },
  };
  for (const label of labels) {
    checkSingleLabel(state.runtime, state.video, view, label);
  }
  checkLabelOverlaps(state.runtime, state.video, labels);
}

function observeRuntime(state: AnalysisState, obs: FrameObservation): void {
  if (state.options.diagnostics !== false) {
    checkRuntimeCamera(state, obs.time, obs.camera);
    collectTimeUses(state.runtime, obs.timeUses ?? []);
    if (state.options.labels !== false) {
      collectLabelChecks(state, obs);
    }
    for (const credit of obs.credits ?? []) {
      state.runtime.credits.add(credit);
    }
  }
  for (const entry of obs.smallText ?? []) {
    recordSmallText(state, entry.text, entry.size, obs.time);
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

function textSample(text: string): string {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length > 42 ? `${single.slice(0, 41)}…` : single;
}

function minTypeIssues(video: VideoSpec, runtime: RuntimeState): VerifyIssue[] {
  const min = minTextSize(video.height);
  return [...runtime.smallText.values()].map((entry) => ({
    severity: 'warning',
    kind: 'type-too-small',
    video: video.name,
    subject: textSample(entry.text),
    time: entry.time,
    message: `Text "${textSample(entry.text)}" is ${formatSeconds(entry.size)}px at ${video.height}p; the minimum is ${formatSeconds(min)}px (24px at 1080p).`,
    hint: 'Raise the size to demoKit.type.label (28px at 1080p) or back the label with demoKit labelPlate().',
  }));
}

function runtimeIssues(video: VideoSpec, runtime: RuntimeState): VerifyIssue[] {
  return [
    ...timeUseIssues(video, runtime),
    ...attributionIssues(video, runtime),
    ...runtime.labelIssues.values(),
    ...minTypeIssues(video, runtime),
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

const DEFAULT_START_MOTION_WINDOW = 0.5;
const DEFAULT_START_MOTION_SAMPLES = 3;

interface RenderedFrame {
  time: number;
  data: Uint8Array;
}

function startMotionTimes(video: VideoSpec, window: number, samples: number): number[] {
  const last = Math.max(0, video.duration - 1 / video.fps);
  const end = Math.min(window, last);
  const count = Math.max(2, Math.round(samples));
  return Array.from({ length: count }, (_, index) => (end * index) / (count - 1));
}

function findRendered(rendered: readonly RenderedFrame[], time: number): RenderedFrame | undefined {
  return rendered.find((entry) => Math.abs(entry.time - time) < 1e-6);
}

function startWindowHeld(holds: readonly HoldSpan[] | undefined, end: number): boolean {
  return holds?.some((hold) => hold.start <= 0 && hold.end >= end - 1e-6) ?? false;
}

function blankIssue(time: number): VerifyIssue {
  return {
    severity: 'warning',
    time,
    kind: 'blank',
    message: 'Frame is a single uniform color',
  };
}

function diagnosticsToIssues(diagnostics: readonly Diagnostic[]): VerifyIssue[] {
  return diagnostics.map((diagnostic) => ({
    ...diagnostic,
    time: Math.max(0, diagnostic.time ?? 0),
  }));
}

function createAnalysisState(video: VideoSpec, options: VerifyOptions): AnalysisState {
  const issues = options.diagnostics === false ? [] : diagnosticsToIssues(validateVideo(video));
  const sweep = options.sweep ?? true;
  return {
    video,
    options,
    issues,
    runtime: createRuntimeState(video),
    contrast: { video, issues, seen: new Map<string, VerifyIssue>(), count: 0 },
    contrastEnabled: options.contrast !== false && !sweep,
    recorder: createTextRecorder(),
    snapshots: [],
    currentTime: 0,
  };
}

function applyObservation(state: AnalysisState, obs: FrameObservation): void {
  pushNonFiniteIssues(obs.time, new Set(obs.nonFinite ?? []), state.issues);
  observeRuntime(state, obs);
  if (state.contrastEnabled) {
    checkContrastRuns(
      state.contrast,
      { time: obs.time, pixels: obs.pixels, width: obs.width, height: obs.height },
      obs.runs,
    );
  }
  if (obs.determinism === false) {
    state.issues.push({
      severity: 'error',
      time: obs.time,
      kind: 'nondeterministic',
      message: 'Frame differed between two identical renders',
    });
  }
  if (isUniform(obs.pixels)) {
    state.issues.push(blankIssue(obs.time));
  }
}

function pushRuntimeIssues(state: AnalysisState): void {
  if (state.options.diagnostics !== false) {
    state.issues.push(...runtimeIssues(state.video, state.runtime));
  }
}

function finishSweep(state: AnalysisState): number {
  if (state.options.temporal !== false) {
    evaluateSweepTemporal(state.video, state.contrast, state.snapshots);
  }
  return state.snapshots.length;
}

function buildReport(state: AnalysisState, times: number[], sweptFrames: number): VerifyReport {
  return {
    ok: !state.issues.some((issue) => issue.severity === 'error'),
    frames: times.length,
    times,
    issues: state.issues,
    sweptFrames,
  };
}

function motionTimes(
  video: VideoSpec,
  options: VerifyOptions,
  rendered: readonly RenderedFrame[],
): number[] {
  const window = options.startMotionWindow ?? DEFAULT_START_MOTION_WINDOW;
  if (window <= 0) {
    return [];
  }
  const windowFrames = rendered
    .filter((entry) => entry.time <= window + 1e-6)
    .map((entry) => entry.time);
  const samples = startMotionTimes(
    video,
    window,
    options.startMotionSamples ?? DEFAULT_START_MOTION_SAMPLES,
  );
  const times = [...new Set([...windowFrames, ...samples])].sort((a, b) => a - b);
  return startWindowHeld(video.holds, times.at(-1) ?? window) ? [] : times;
}

function pushMotionIssues(
  issues: VerifyIssue[],
  times: readonly number[],
  datas: readonly (Uint8Array | undefined)[],
): void {
  let previous: Uint8Array | undefined;
  let moved = false;
  for (const data of datas) {
    if (previous && data && !framesMatch(previous, data)) {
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

interface BunProbe {
  video: VideoSpec;
  canvas: Canvas;
  canvasB: Canvas;
  onFrame?: FrameObserver;
}

interface ProbeOptions {
  record: boolean;
  smallText: boolean;
  determinism: boolean;
}

function createBunProbe(video: VideoSpec, onFrame?: FrameObserver): BunProbe {
  return {
    video,
    canvas: createCanvas(video.width, video.height),
    canvasB: createCanvas(video.width, video.height),
    onFrame,
  };
}

function plainCtx(canvas: Canvas): CanvasRenderingContext2D {
  return canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
}

function bunDeterminism(
  state: AnalysisState,
  bun: BunProbe,
  time: number,
  pixels: Uint8Array,
): boolean {
  try {
    renderFrame(bun.video, plainCtx(bun.canvasB), time);
    return framesMatch(pixels, bun.canvasB.data());
  } catch (error) {
    state.issues.push(renderIssue(time, error));
    return true;
  }
}

function probeWrap(
  state: AnalysisState,
  time: number,
  opts: ProbeOptions,
  nonFinite: Set<string>,
): (ctx: CanvasRenderingContext2D) => CanvasRenderingContext2D {
  const onText = opts.smallText
    ? (text: string, size: number) => recordSmallText(state, text, size, time)
    : undefined;
  return (ctx) => instrument(ctx, nonFinite, onText, state.recorder);
}

function bunProbe(
  state: AnalysisState,
  bun: BunProbe,
  time: number,
  opts: ProbeOptions,
): FrameObservation | undefined {
  const nonFinite = new Set<string>();
  resetRecorder(state.recorder);
  state.currentTime = time;
  let frame: Frame;
  try {
    frame = renderFrame(bun.video, plainCtx(bun.canvas), time, {
      record: opts.record,
      wrapContext: probeWrap(state, time, opts, nonFinite),
    });
  } catch (error) {
    state.issues.push(renderIssue(time, error));
    return undefined;
  }
  const pixels = bun.canvas.data();
  bun.onFrame?.(time, bun.canvas);
  return {
    time,
    width: bun.video.width,
    height: bun.video.height,
    pixels,
    runs: state.recorder.runs.slice(),
    nonFinite: [...nonFinite],
    labels: frame.labels,
    timeUses: frame.timeUses,
    credits: frame.credits.map((credit) => credit.text),
    camera: frame.camera,
    safe: frame.safe,
    determinism: opts.determinism ? bunDeterminism(state, bun, time, pixels) : undefined,
  };
}

function motionFramesSync(
  state: AnalysisState,
  bun: BunProbe,
  rendered: readonly RenderedFrame[],
): void {
  const times = motionTimes(state.video, state.options, rendered);
  if (times.length === 0) {
    return;
  }
  const scratch = createCanvas(state.video.width, state.video.height);
  const datas: (Uint8Array | undefined)[] = [];
  for (const time of times) {
    const existing = findRendered(rendered, time);
    if (existing) {
      datas.push(existing.data);
      continue;
    }
    try {
      renderFrame(bun.video, plainCtx(scratch), time);
      datas.push(scratch.data());
    } catch (error) {
      state.issues.push(renderIssue(time, error));
      return;
    }
  }
  pushMotionIssues(state.issues, times, datas);
}

function sweepFramesSync(state: AnalysisState, bun: BunProbe): number {
  for (const frame of sweepFrameNumbers(state.video, state.options)) {
    const time = frame / state.video.fps;
    const obs = bunProbe(state, bun, time, {
      record: false,
      smallText: false,
      determinism: false,
    });
    if (!obs) {
      break;
    }
    applySweepObservation(state, obs);
  }
  return finishSweep(state);
}

function runVerification(
  video: VideoSpec,
  options: VerifyOptions,
  onFrame?: FrameObserver,
): VerifyRun {
  registerBundledFonts();
  registerHostPlatform();
  const state = createAnalysisState(video, options);
  const bun = createBunProbe(video, onFrame);
  const times = sampleTimes(video, options);
  const rendered: RenderedFrame[] = [];
  times.forEach((time, index) => {
    const obs = bunProbe(state, bun, time, {
      record: options.diagnostics !== false,
      smallText: true,
      determinism: index === 0,
    });
    if (!obs) {
      return;
    }
    applyObservation(state, obs);
    rendered.push({ time, data: obs.pixels });
  });
  pushRuntimeIssues(state);
  motionFramesSync(state, bun, rendered);
  const sweptFrames = (options.sweep ?? true) ? sweepFramesSync(state, bun) : 0;
  return { report: buildReport(state, times, sweptFrames), times };
}

export function verifyVideo(video: VideoSpec, options: VerifyOptions = {}): VerifyReport {
  return runVerification(video, options).report;
}

interface HostProbeOptions {
  instrument: boolean;
  runtime: boolean;
  determinism: boolean;
  tile?: { width: number; height: number };
}

type HostProber = (time: number, options: HostProbeOptions) => Promise<FrameProbeResult>;

function observationFromProbe(result: FrameProbeResult): FrameObservation {
  const runtime = result.runtime;
  return {
    time: result.time,
    width: result.width,
    height: result.height,
    pixels: result.pixels,
    runs: result.runs ?? [],
    nonFinite: result.nonFinite,
    smallText: result.smallText,
    labels: runtime?.labels,
    timeUses: runtime?.timeUses,
    credits: runtime?.credits,
    camera: runtime?.camera,
    safe: runtime?.safe,
    determinism: result.determinism,
    tile: result.tile,
  };
}

async function motionFramesHost(
  state: AnalysisState,
  probe: HostProber,
  rendered: readonly RenderedFrame[],
): Promise<void> {
  const times = motionTimes(state.video, state.options, rendered);
  if (times.length === 0) {
    return;
  }
  const datas: (Uint8Array | undefined)[] = [];
  for (const time of times) {
    const existing = findRendered(rendered, time);
    if (existing) {
      datas.push(existing.data);
      continue;
    }
    try {
      const result = await probe(time, {
        instrument: false,
        runtime: false,
        determinism: false,
      });
      datas.push(result.pixels);
    } catch (error) {
      state.issues.push(renderIssue(time, error));
      return;
    }
  }
  pushMotionIssues(state.issues, times, datas);
}

async function sweepFramesHost(state: AnalysisState, probe: HostProber): Promise<number> {
  for (const frame of sweepFrameNumbers(state.video, state.options)) {
    const time = frame / state.video.fps;
    let result: FrameProbeResult;
    try {
      result = await probe(time, { instrument: true, runtime: false, determinism: false });
    } catch (error) {
      state.issues.push(renderIssue(time, error));
      break;
    }
    applySweepObservation(state, observationFromProbe(result));
  }
  return finishSweep(state);
}

async function runHostVerification(
  video: VideoSpec,
  options: VerifyOptions,
  probe: HostProber,
  onObservation?: (time: number, obs: FrameObservation) => void,
): Promise<VerifyReport> {
  const state = createAnalysisState(video, options);
  const times = sampleTimes(video, options);
  const rendered: RenderedFrame[] = [];
  for (let index = 0; index < times.length; index++) {
    const time = times[index]!;
    let result: FrameProbeResult;
    try {
      result = await probe(time, {
        instrument: true,
        runtime: options.diagnostics !== false,
        determinism: index === 0,
      });
    } catch (error) {
      state.issues.push(renderIssue(time, error));
      continue;
    }
    const obs = observationFromProbe(result);
    applyObservation(state, obs);
    onObservation?.(time, obs);
    rendered.push({ time, data: obs.pixels });
  }
  pushRuntimeIssues(state);
  await motionFramesHost(state, probe, rendered);
  const sweptFrames = (options.sweep ?? true) ? await sweepFramesHost(state, probe) : 0;
  return buildReport(state, times, sweptFrames);
}

export async function verifyVideoOnHost(
  video: VideoSpec,
  host: BrowserFrameHost,
  options: VerifyOptions = {},
): Promise<VerifyReport> {
  const probe: HostProber = (time, request) => host.probe({ ...request, time });
  return runHostVerification(video, options, probe);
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

function tilePosition(layout: SheetLayout, index: number): { x: number; y: number } {
  return {
    x: layout.gutter + (index % layout.columns) * layout.cellWidth,
    y: layout.gutter + Math.floor(index / layout.columns) * layout.cellHeight,
  };
}

function drawTileLabel(state: SheetState, time: number, index: number): void {
  const { sheet, layout, markers } = state;
  const { labelHeight, tileWidth, tileHeight } = layout;
  const { x, y } = tilePosition(layout, index);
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

function drawTile(state: SheetState, frameCanvas: Canvas, time: number, index: number): void {
  const { sheet, layout } = state;
  const { x, y } = tilePosition(layout, index);
  sheet.drawImage(frameCanvas, x, y + layout.labelHeight, layout.tileWidth, layout.tileHeight);
  drawTileLabel(state, time, index);
}

function drawTilePixels(state: SheetState, pixels: Uint8Array, time: number, index: number): void {
  const { sheet, layout } = state;
  const { x, y } = tilePosition(layout, index);
  const image = sheet.createImageData(layout.tileWidth, layout.tileHeight);
  image.data.set(pixels);
  sheet.putImageData(image, x, y + layout.labelHeight);
  drawTileLabel(state, time, index);
}

function writeSheet(state: SheetState, projectDir: string, out?: string): string {
  const path = resolve(projectDir, out ?? 'output/contact-sheet.png');
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, state.canvas.toBuffer('image/png'));
  return path;
}

export function contactSheet(
  video: VideoSpec,
  projectDir: string,
  options: ContactSheetOptions = {},
): { path: string; times: number[] } {
  registerBundledFonts();
  registerHostPlatform();
  const state = createSheet(video, options);
  const scratch = createCanvas(video.width, video.height);
  const scratchCtx = plainCtx(scratch);
  state.times.forEach((time, index) => {
    renderFrame(video, scratchCtx, time);
    drawTile(state, scratch, time, index);
  });
  return { path: writeSheet(state, projectDir, options.out), times: state.times };
}

export async function contactSheetOnHost(
  video: VideoSpec,
  host: BrowserFrameHost,
  projectDir: string,
  options: ContactSheetOptions = {},
): Promise<{ path: string; times: number[] }> {
  const state = createSheet(video, options);
  const { tileWidth, tileHeight } = state.layout;
  for (let index = 0; index < state.times.length; index++) {
    const time = state.times[index]!;
    const result = await host.probe({
      time,
      pixels: false,
      tile: { width: tileWidth, height: tileHeight },
    });
    if (result.tile) {
      drawTilePixels(state, result.tile, time, index);
    }
  }
  return { path: writeSheet(state, projectDir, options.out), times: state.times };
}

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

export async function verifyWithSheetOnHost(
  video: VideoSpec,
  host: BrowserFrameHost,
  projectDir: string,
  options: VerifySheetOptions = {},
): Promise<VerifySheetResult> {
  const state = createSheet(video, options);
  const { tileWidth, tileHeight } = state.layout;
  const probe: HostProber = (time, request) => {
    const tile = state.times.includes(time) ? { width: tileWidth, height: tileHeight } : undefined;
    return host.probe({ ...request, time, tile });
  };
  const report = await runHostVerification(video, options, probe, (time, obs) => {
    const index = state.times.indexOf(time);
    if (index >= 0 && obs.tile) {
      drawTilePixels(state, obs.tile, time, index);
    }
  });
  return { report, path: writeSheet(state, projectDir, options.out), times: state.times };
}
