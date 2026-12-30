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
}

export interface VerifyOptions extends SampleOptions {
  scale?: number;
  startMotionWindow?: number;
  startMotionSamples?: number;
  diagnostics?: boolean;
  labels?: boolean;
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

type TextObserver = (text: string, size: number) => void;

const TEXT_DRAW_CALLS = new Set(['fillText', 'strokeText']);

function parseFontSize(font: string): number | undefined {
  const match = /(\d+(?:\.\d+)?)px/.exec(font);
  return match ? Number(match[1]) : undefined;
}

function observeText(
  target: CanvasRenderingContext2D,
  name: string,
  text: unknown,
  onText: TextObserver | undefined,
): void {
  if (!onText || !TEXT_DRAW_CALLS.has(name) || typeof text !== 'string') {
    return;
  }
  const size = parseFontSize(target.font);
  if (size !== undefined) {
    onText(text, size);
  }
}

interface InstrumentHooks {
  sink: Set<string>;
  onText?: TextObserver;
}

function instrumentMethod(
  target: CanvasRenderingContext2D,
  name: string,
  call: (...args: unknown[]) => unknown,
  hooks: InstrumentHooks,
): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (typeof arg === 'number' && !Number.isFinite(arg)) {
        hooks.sink.add(`${name}(arg ${i})`);
      }
    }
    observeText(target, name, args[0], hooks.onText);
    return call.apply(target, args);
  };
}

function instrument(
  ctx: CanvasRenderingContext2D,
  sink: Set<string>,
  onText?: TextObserver,
): CanvasRenderingContext2D {
  const cache = new Map<string | symbol, unknown>();
  const hooks: InstrumentHooks = { sink, onText };
  return new Proxy(ctx, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') {
        return value;
      }
      const cached = cache.get(prop);
      if (cached) {
        return cached;
      }
      const wrapped = instrumentMethod(
        target,
        String(prop),
        value as (...args: unknown[]) => unknown,
        hooks,
      );
      cache.set(prop, wrapped);
      return wrapped;
    },
    set(target, prop, value) {
      if (typeof value === 'number' && !Number.isFinite(value)) {
        sink.add(`set ${String(prop)}`);
      }
      return Reflect.set(target, prop, value, target);
    },
  }) as CanvasRenderingContext2D;
}

function isUniform(data: Buffer): boolean {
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

function framesMatch(a: Buffer, b: Buffer): boolean {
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

interface VerifyContext {
  video: VideoSpec;
  canvasA: Canvas;
  ctxA: CanvasRenderingContext2D;
  canvasB: Canvas;
  ctxB: CanvasRenderingContext2D;
  nonFinite: Set<string>;
  onFrame?: FrameObserver;
  record: boolean;
  labels: boolean;
  currentTime: number;
  runtime: RuntimeState;
}

export const MIN_TYPE_PX = 24;

export function minTextSize(height: number): number {
  return (MIN_TYPE_PX * height) / 1080;
}

function recordSmallText(state: VerifyContext, text: string, size: number): void {
  if (size >= minTextSize(state.video.height) - 1e-6 || state.runtime.smallText.size >= 64) {
    return;
  }
  const key = `${size.toFixed(1)}\u0000${text}`;
  if (!state.runtime.smallText.has(key)) {
    state.runtime.smallText.set(key, { text, size, time: state.currentTime });
  }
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

function checkDeterminism(
  state: VerifyContext,
  time: number,
  dataA: Buffer,
  issues: VerifyIssue[],
): void {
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
}

function blankIssue(time: number): VerifyIssue {
  return {
    severity: 'warning',
    time,
    kind: 'blank',
    message: 'Frame is a single uniform color',
  };
}

function verifyFrame(
  state: VerifyContext,
  time: number,
  issues: VerifyIssue[],
  determinism: boolean,
): Buffer | undefined {
  state.nonFinite.clear();
  state.currentTime = time;
  let frame: Frame;
  let dataA: Buffer;
  try {
    frame = renderFrame(state.video, state.ctxA, time, { record: state.record });
    dataA = state.canvasA.data();
  } catch (error) {
    issues.push(renderIssue(time, error));
    return undefined;
  }
  pushNonFiniteIssues(time, state.nonFinite, issues);
  if (state.record) {
    collectRuntime(state, time, frame, issues);
  }
  if (determinism) {
    checkDeterminism(state, time, dataA, issues);
  }
  if (isUniform(dataA)) {
    issues.push(blankIssue(time));
  }
  state.onFrame?.(time, state.canvasA);
  return dataA;
}

const DEFAULT_START_MOTION_WINDOW = 0.5;
const DEFAULT_START_MOTION_SAMPLES = 3;

interface RenderedFrame {
  time: number;
  data: Buffer;
}

interface MotionOptions {
  window: number;
  samples: number;
  rendered: readonly RenderedFrame[];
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

function sampleFrameData(
  video: VideoSpec,
  time: number,
  rendered: readonly RenderedFrame[],
  scratch: { canvas: Canvas; ctx: CanvasRenderingContext2D },
): Buffer | undefined {
  const existing = findRendered(rendered, time);
  if (existing) {
    return existing.data;
  }
  renderFrame(video, scratch.ctx, time);
  return scratch.canvas.data();
}

function motionIssues(video: VideoSpec, options: MotionOptions, issues: VerifyIssue[]): void {
  const windowFrames = options.rendered
    .filter((entry) => entry.time <= options.window + 1e-6)
    .map((entry) => entry.time);
  const samples = startMotionTimes(video, options.window, options.samples);
  const times = [...new Set([...windowFrames, ...samples])].sort((a, b) => a - b);
  const scratchCanvas = createCanvas(video.width, video.height);
  const scratch = {
    canvas: scratchCanvas,
    ctx: scratchCanvas.getContext('2d') as unknown as CanvasRenderingContext2D,
  };
  let previous: Buffer | undefined;
  let moved = false;
  for (const time of times) {
    let data: Buffer | undefined;
    try {
      data = sampleFrameData(video, time, options.rendered, scratch);
    } catch (error) {
      issues.push(renderIssue(time, error));
      return;
    }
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
  const nonFinite = new Set<string>();
  const plainA = canvasA.getContext('2d') as unknown as CanvasRenderingContext2D;
  const state: VerifyContext = {
    video,
    canvasA,
    ctxA: plainA,
    canvasB,
    ctxB: canvasB.getContext('2d') as unknown as CanvasRenderingContext2D,
    nonFinite,
    onFrame,
    record: options.diagnostics !== false,
    labels: options.labels !== false,
    currentTime: 0,
    runtime,
  };
  state.ctxA = instrument(plainA, nonFinite, (text, size) => recordSmallText(state, text, size));
  return state;
}

function verifyTimes(
  state: VerifyContext,
  times: readonly number[],
  issues: VerifyIssue[],
): RenderedFrame[] {
  const rendered: RenderedFrame[] = [];
  for (let index = 0; index < times.length; index++) {
    const time = times[index]!;
    const data = verifyFrame(state, time, issues, index === 0);
    if (data) {
      rendered.push({ time, data });
    }
  }
  return rendered;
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
  const rendered = verifyTimes(state, times, issues);
  if (state.record) {
    issues.push(...runtimeIssues(video, runtime));
  }
  const window = options.startMotionWindow ?? DEFAULT_START_MOTION_WINDOW;
  if (window > 0) {
    motionIssues(
      video,
      {
        window,
        samples: options.startMotionSamples ?? DEFAULT_START_MOTION_SAMPLES,
        rendered,
      },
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
