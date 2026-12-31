/** @layout Pixel-domain QA: WCAG flash, frozen spans, shimmer, and luma/clip probes */

import './font-env.ts';

import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Canvas, createCanvas } from '@napi-rs/canvas';

import { formatDiagnostic, type IssueBBox } from '../core/diagnostics.ts';
import { renderFrame, type VideoSpec } from '../core/video.ts';
import { registerBundledFonts } from './fonts.ts';
import { registerHostPlatform } from './platform.ts';
import { importSceneEntry, loadSceneRegistry } from './scenes.ts';
import type { VerifyIssue } from './verify.ts';

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

function buildSrgbLut(): Float32Array {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
}

const SRGB_LUT = buildSrgbLut();
const LUM_R = SRGB_LUT.map((value) => value * 0.2126);
const LUM_G = SRGB_LUT.map((value) => value * 0.7152);
const LUM_B = SRGB_LUT.map((value) => value * 0.0722);

export function linearChannel(value: number): number {
  return SRGB_LUT[Math.max(0, Math.min(255, Math.round(value)))]!;
}

export function srgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

export function wcagContrast(a: number, b: number): number {
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return (high + 0.05) / (low + 0.05);
}

const NAMED_COLORS: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  transparent: 'rgba(0,0,0,0)',
};

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function parseHexColor(value: string): RgbaColor | undefined {
  const digits = value.slice(1);
  if (!/^([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(digits)) {
    return undefined;
  }
  const hexByte = (text: string): number => Number.parseInt(text, 16);
  if (digits.length === 3 || digits.length === 4) {
    const [r, g, b, a] = digits.split('');
    const channel = (digit: string): number => hexByte(digit + digit);
    return {
      r: channel(r!),
      g: channel(g!),
      b: channel(b!),
      a: a === undefined ? 1 : channel(a) / 255,
    };
  }
  const number = Number.parseInt(digits, 16);
  if (digits.length === 6) {
    return { r: (number >> 16) & 255, g: (number >> 8) & 255, b: number & 255, a: 1 };
  }
  return {
    r: (number >>> 24) & 255,
    g: (number >>> 16) & 255,
    b: (number >>> 8) & 255,
    a: (number & 255) / 255,
  };
}

function parseAlphaToken(token: string | undefined): number {
  if (token === undefined) {
    return 1;
  }
  const value = token.endsWith('%') ? Number.parseFloat(token) / 100 : Number.parseFloat(token);
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1;
}

function parseRgbChannel(token: string): number {
  return token.endsWith('%') ? (Number.parseFloat(token) * 255) / 100 : Number.parseFloat(token);
}

function parseRgbFunction(value: string): RgbaColor | undefined {
  const match =
    /^rgba?\(\s*([\d.]+%?)[,\s]+([\d.]+%?)[,\s]+([\d.]+%?)(?:[,\s/]+([\d.]+%?))?\s*\)$/i.exec(
      value,
    );
  if (!match) {
    return undefined;
  }
  return {
    r: clampChannel(parseRgbChannel(match[1]!)),
    g: clampChannel(parseRgbChannel(match[2]!)),
    b: clampChannel(parseRgbChannel(match[3]!)),
    a: parseAlphaToken(match[4]),
  };
}

export function parseCssColor(value: string): RgbaColor | undefined {
  const trimmed = value.trim();
  const named = NAMED_COLORS[trimmed.toLowerCase()];
  if (named !== undefined) {
    return parseCssColor(named);
  }
  if (trimmed.startsWith('#')) {
    return parseHexColor(trimmed);
  }
  return parseRgbFunction(trimmed);
}

const QA = {
  gridW: 32,
  gridH: 24,
  freezeMadMax: 0.0005,
  freezeCellMax: 0.01,
  minFreezeFrames: 30,
  blackLumaMax: 0.002,
  blackPeakLumaMax: 0.02,
  maxBlackFrames: 15,
  lowLumaMax: 0.015,
  lowLumaPeakMax: 0.1,
  minLowLumaFrames: 10,
  maxFlashesPerSecond: 3,
  generalDeltaL: 0.1,
  generalDarkMax: 0.8,
  redRatioMin: 0.8,
  redDeltaMin: 20,
  flashAreaFraction: 0.25,
  smallPatchFraction: 0.02,
  shimmerMinDelta: 0.02,
  shimmerCellFraction: 0.05,
  shimmerMinFrames: 3,
  shimmerGapFrames: 15,
  clipHighPct: 5,
  analysisWidth: 240,
} as const;

interface FrameStats {
  meanLuma: number;
  maxLuma: number;
  p10: number;
  p50: number;
  p90: number;
  p99: number;
  clippedHighPct: number;
  clippedLowPct: number;
}

interface FrameSample {
  frame: number;
  time: number;
  luma: Float32Array;
  rgb: Float32Array;
  stats: FrameStats;
}

export interface QaSpan {
  startFrame: number;
  endFrame: number;
  start: number;
  end: number;
  frames: number;
  metric: number;
}

export interface QaFlashHit {
  time: number;
  kind: 'general' | 'saturated-red';
  scope: 'full-frame' | 'local-window' | 'small-patch';
  peakRate: number;
  bbox: IssueBBox;
}

export interface QaFrameMetric {
  time: number;
  meanLuma: number;
  maxLuma: number;
  p10: number;
  p50: number;
  p90: number;
  p99: number;
  clippedHighPct: number;
  clippedLowPct: number;
  mad: number;
  shimmer: number;
}

export interface QaReport {
  ok: boolean;
  video: string;
  frames: number;
  stride: number;
  issues: VerifyIssue[];
  frozen: QaSpan[];
  lowLuma: QaSpan[];
  shimmer: QaSpan[];
  flash: QaFlashHit[];
  luma: {
    p10: number;
    p50: number;
    p90: number;
    p99: number;
    clippedHighPct: number;
    clippedLowPct: number;
    meanLuma: number;
  };
  perFrame: QaFrameMetric[];
}

export interface QaOptions {
  from?: number;
  to?: number;
  sampleEvery?: number;
}

function cellBounds(index: number, cells: number, extent: number): [number, number] {
  const start = Math.floor((index * extent) / cells);
  const end = Math.max(start + 1, Math.floor(((index + 1) * extent) / cells));
  return [start, Math.min(extent, end)];
}

interface FrameSize {
  width: number;
  height: number;
}

interface GridSize {
  gw: number;
  gh: number;
}

function cellLuma(data: Uint8Array, size: FrameSize, grid: GridSize): Float32Array {
  const out = new Float32Array(grid.gw * grid.gh);
  for (let gy = 0; gy < grid.gh; gy++) {
    const [y0, y1] = cellBounds(gy, grid.gh, size.height);
    for (let gx = 0; gx < grid.gw; gx++) {
      const [x0, x1] = cellBounds(gx, grid.gw, size.width);
      let sum = 0;
      for (let y = y0; y < y1; y++) {
        let p = (y * size.width + x0) * 4;
        for (let x = x0; x < x1; x++, p += 4) {
          sum += LUM_R[data[p]!]! + LUM_G[data[p + 1]!]! + LUM_B[data[p + 2]!]!;
        }
      }
      out[gy * grid.gw + gx] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

function cellRgb(data: Uint8Array, size: FrameSize, grid: GridSize): Float32Array {
  const out = new Float32Array(grid.gw * grid.gh * 3);
  for (let gy = 0; gy < grid.gh; gy++) {
    const [y0, y1] = cellBounds(gy, grid.gh, size.height);
    for (let gx = 0; gx < grid.gw; gx++) {
      const [x0, x1] = cellBounds(gx, grid.gw, size.width);
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        let p = (y * size.width + x0) * 4;
        for (let x = x0; x < x1; x++, p += 4) {
          sr += SRGB_LUT[data[p]!]!;
          sg += SRGB_LUT[data[p + 1]!]!;
          sb += SRGB_LUT[data[p + 2]!]!;
          count++;
        }
      }
      const offset = (gy * grid.gw + gx) * 3;
      out[offset] = sr / count;
      out[offset + 1] = sg / count;
      out[offset + 2] = sb / count;
    }
  }
  return out;
}

function percentileFromHist(hist: Float64Array, count: number, quantile: number): number {
  const target = quantile * count;
  let seen = 0;
  for (let bin = 0; bin < hist.length; bin++) {
    seen += hist[bin]!;
    if (seen >= target) {
      return bin / 255;
    }
  }
  return 1;
}

function isHighClip(r: number, g: number, b: number): boolean {
  return r >= 252 && g >= 252 && b >= 252;
}

function isLowClip(r: number, g: number, b: number): boolean {
  return r <= 2 && g <= 2 && b <= 2;
}

function frameStats(data: Uint8Array, size: FrameSize): FrameStats {
  const hist = new Float64Array(256);
  let sum = 0;
  let max = 0;
  let count = 0;
  let clipHigh = 0;
  let clipLow = 0;
  for (let y = 0; y < size.height; y += 8) {
    for (let x = 0; x < size.width; x += 8) {
      const p = (y * size.width + x) * 4;
      const r = data[p]!;
      const g = data[p + 1]!;
      const b = data[p + 2]!;
      clipHigh += isHighClip(r, g, b) ? 1 : 0;
      clipLow += isLowClip(r, g, b) ? 1 : 0;
      const lum = LUM_R[r]! + LUM_G[g]! + LUM_B[b]!;
      hist[Math.min(255, (lum * 255) | 0)]!++;
      sum += lum;
      max = Math.max(max, lum);
      count++;
    }
  }
  return {
    meanLuma: sum / count,
    maxLuma: max,
    p10: percentileFromHist(hist, count, 0.1),
    p50: percentileFromHist(hist, count, 0.5),
    p90: percentileFromHist(hist, count, 0.9),
    p99: percentileFromHist(hist, count, 0.99),
    clippedHighPct: (100 * clipHigh) / count,
    clippedLowPct: (100 * clipLow) / count,
  };
}

function scanSample(data: Uint8Array, size: FrameSize, time: number): Omit<FrameSample, 'frame'> {
  const grid = { gw: QA.gridW, gh: QA.gridH };
  return {
    time,
    luma: cellLuma(data, size, grid),
    rgb: cellRgb(data, size, grid),
    stats: frameStats(data, size),
  };
}

interface MadResult {
  mean: number;
  max: number;
}

function frameMad(a: Float32Array, b: Float32Array): MadResult {
  let sum = 0;
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = Math.abs(a[i]! - b[i]!);
    sum += diff;
    max = Math.max(max, diff);
  }
  return { mean: sum / a.length, max };
}

function inHold(time: number, holds: readonly { start: number; end: number }[]): boolean {
  return holds.some((hold) => time >= hold.start && time < hold.end);
}

interface QaTiming {
  fps: number;
  stride: number;
}

function pushSpan(spans: QaSpan[], frames: number[], metric: number, timing: QaTiming): void {
  if (frames.length === 0) {
    return;
  }
  const startFrame = frames[0]!;
  const endFrame = frames[frames.length - 1]!;
  const covered = endFrame - startFrame + timing.stride;
  spans.push({
    startFrame,
    endFrame,
    start: startFrame / timing.fps,
    end: (endFrame + timing.stride) / timing.fps,
    frames: covered,
    metric,
  });
}

interface FreezeRun {
  frames: number[];
  maxMad: number;
}

function flushFreeze(
  run: FreezeRun | undefined,
  holds: readonly { start: number; end: number }[],
  timing: QaTiming,
  spans: QaSpan[],
): void {
  if (run === undefined) {
    return;
  }
  const covered = run.frames[run.frames.length - 1]! - run.frames[0]! + timing.stride;
  if (covered < QA.minFreezeFrames) {
    return;
  }
  if (holds.length === 0) {
    pushSpan(spans, run.frames, run.maxMad, timing);
    return;
  }
  let segment: number[] = [];
  for (const frame of run.frames) {
    if (inHold(frame / timing.fps, holds)) {
      pushSpan(spans, segment, run.maxMad, timing);
      segment = [];
    } else {
      segment.push(frame);
    }
  }
  pushSpan(spans, segment, run.maxMad, timing);
}

function evaluateFrozen(
  samples: readonly FrameSample[],
  holds: readonly { start: number; end: number }[],
  mads: number[],
  timing: QaTiming,
): QaSpan[] {
  const spans: QaSpan[] = [];
  let run: FreezeRun | undefined;
  for (let i = 1; i < samples.length; i++) {
    const mad = frameMad(samples[i]!.luma, samples[i - 1]!.luma);
    mads.push(mad.mean);
    if (mad.mean <= QA.freezeMadMax && mad.max <= QA.freezeCellMax) {
      run = run ?? { frames: [samples[i - 1]!.frame], maxMad: mad.mean };
      run.frames.push(samples[i]!.frame);
      run.maxMad = Math.max(run.maxMad, mad.mean);
    } else {
      flushFreeze(run, holds, timing, spans);
      run = undefined;
    }
  }
  flushFreeze(run, holds, timing, spans);
  return spans;
}

function isLowLumaSample(sample: FrameSample): boolean {
  return sample.stats.meanLuma <= QA.lowLumaMax && sample.stats.maxLuma <= QA.lowLumaPeakMax;
}

function isBlackSample(sample: FrameSample): boolean {
  return sample.stats.meanLuma <= QA.blackLumaMax && sample.stats.maxLuma <= QA.blackPeakLumaMax;
}

function lowLumaSpans(samples: readonly FrameSample[], timing: QaTiming): QaSpan[] {
  const spans: QaSpan[] = [];
  let run: number[] = [];
  const flush = (): void => {
    if (run.length > 0 && run[run.length - 1]! - run[0]! + timing.stride >= QA.minLowLumaFrames) {
      pushSpan(spans, run, 0, timing);
    }
    run = [];
  };
  samples.forEach((sample) => {
    if (isLowLumaSample(sample)) {
      run.push(sample.frame);
    } else {
      flush();
    }
  });
  flush();
  return spans;
}

function blackEdgeCount(samples: readonly FrameSample[]): { head: number; tail: number } {
  let head = 0;
  while (head < samples.length && isBlackSample(samples[head]!)) {
    head++;
  }
  let tail = 0;
  while (tail < samples.length && isBlackSample(samples[samples.length - 1 - tail]!)) {
    tail++;
  }
  return { head, tail };
}

function lowLumaIssue(
  video: VideoSpec,
  spec: { time: number; message: string; hint: string },
): VerifyIssue {
  return {
    severity: 'warning',
    kind: 'low-luma',
    rule: 'low-luma',
    video: video.name,
    time: spec.time,
    bbox: { x: 0, y: 0, width: video.width, height: video.height },
    message: spec.message,
    hint: spec.hint,
  };
}

function blackEdgeIssues(
  samples: readonly FrameSample[],
  timing: QaTiming,
  issues: VerifyIssue[],
  video: VideoSpec,
): { blackHead: number; blackTail: number } {
  const { head, tail } = blackEdgeCount(samples);
  const headFrames = head * timing.stride;
  const tailFrames = tail * timing.stride;
  const first = samples[0];
  if (first !== undefined && headFrames >= QA.maxBlackFrames) {
    issues.push(
      lowLumaIssue(video, {
        time: first.time,
        message: `Black head: ${headFrames} leading frames (${(headFrames / timing.fps).toFixed(2)}s).`,
        hint: 'Trim leading black frames.',
      }),
    );
  }
  const tailStart = samples[samples.length - tail];
  if (tailFrames >= QA.maxBlackFrames && tailStart !== undefined) {
    issues.push(
      lowLumaIssue(video, {
        time: tailStart.time,
        message: `Black tail: ${tailFrames} trailing frames (${(tailFrames / timing.fps).toFixed(2)}s).`,
        hint: 'Trim trailing black frames.',
      }),
    );
  }
  return { blackHead: headFrames, blackTail: tailFrames };
}

function evaluateLowLuma(
  samples: readonly FrameSample[],
  timing: QaTiming,
  issues: VerifyIssue[],
  video: VideoSpec,
): { spans: QaSpan[]; blackHead: number; blackTail: number } {
  const spans = lowLumaSpans(samples, timing);
  for (const span of spans) {
    issues.push(
      lowLumaIssue(video, {
        time: span.start,
        message: `Crushed low-luma span ${span.start.toFixed(2)}s–${span.end.toFixed(2)}s (${span.frames} frames).`,
        hint: 'Lift exposure or shorten the dark passage.',
      }),
    );
  }
  return { spans, ...blackEdgeIssues(samples, timing, issues, video) };
}

interface FlashEvent {
  time: number;
  direction: number;
}

interface FlashCell {
  lMin: number;
  lMax: number;
  lDir: number;
  rMin: number;
  rMax: number;
  rDir: number;
  rMinSat: boolean;
  rMaxSat: boolean;
  general: FlashEvent[];
  red: FlashEvent[];
}

function countFlashes(events: FlashEvent[], time: number): number {
  const windowStart = time - 1;
  let up = 0;
  let down = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.time < windowStart) {
      break;
    }
    if (event.direction > 0) {
      up++;
    } else {
      down++;
    }
  }
  return Math.min(up, down);
}

function pushFlashEvent(events: FlashEvent[], time: number, direction: number): void {
  events.push({ time, direction });
  while (events.length > 0 && events[0]!.time < time - 1) {
    events.shift();
  }
}

function lumaStartDir(cell: FlashCell, lum: number): number {
  if (lum < cell.lMin) {
    cell.lMin = lum;
  }
  if (lum > cell.lMax) {
    cell.lMax = lum;
  }
  if (lum - cell.lMin >= QA.generalDeltaL && cell.lMin < QA.generalDarkMax) {
    return 1;
  }
  if (cell.lMax - lum >= QA.generalDeltaL && lum < QA.generalDarkMax) {
    return -1;
  }
  return 0;
}

function lumaRiseDir(cell: FlashCell, lum: number): number {
  if (lum > cell.lMax) {
    cell.lMax = lum;
    return 0;
  }
  if (cell.lMax - lum >= QA.generalDeltaL && lum < QA.generalDarkMax) {
    return -1;
  }
  return 0;
}

function lumaFallDir(cell: FlashCell, lum: number): number {
  if (lum < cell.lMin) {
    cell.lMin = lum;
    return 0;
  }
  if (lum - cell.lMin >= QA.generalDeltaL && cell.lMin < QA.generalDarkMax) {
    return 1;
  }
  return 0;
}

function stepLumaHyst(cell: FlashCell, lum: number): number {
  const dir =
    cell.lDir === 0
      ? lumaStartDir(cell, lum)
      : cell.lDir > 0
        ? lumaRiseDir(cell, lum)
        : lumaFallDir(cell, lum);
  if (dir === 0) {
    return 0;
  }
  cell.lDir = dir;
  cell.lMin = lum;
  cell.lMax = lum;
  return dir;
}

function trackRedMin(cell: FlashCell, rv: number, sat: boolean): void {
  if (rv < cell.rMin) {
    cell.rMin = rv;
    cell.rMinSat = sat;
  }
}

function trackRedMax(cell: FlashCell, rv: number, sat: boolean): void {
  if (rv > cell.rMax) {
    cell.rMax = rv;
    cell.rMaxSat = sat;
  }
}

function redStartDir(cell: FlashCell, rv: number, sat: boolean): number {
  trackRedMin(cell, rv, sat);
  trackRedMax(cell, rv, sat);
  if (rv - cell.rMin >= QA.redDeltaMin && (sat || cell.rMinSat)) {
    return 1;
  }
  if (cell.rMax - rv >= QA.redDeltaMin && (sat || cell.rMaxSat)) {
    return -1;
  }
  return 0;
}

function redRiseDir(cell: FlashCell, rv: number, sat: boolean): number {
  if (rv > cell.rMax) {
    cell.rMax = rv;
    cell.rMaxSat = sat;
    return 0;
  }
  if (cell.rMax - rv >= QA.redDeltaMin && (sat || cell.rMaxSat)) {
    return -1;
  }
  return 0;
}

function redFallDir(cell: FlashCell, rv: number, sat: boolean): number {
  if (rv < cell.rMin) {
    cell.rMin = rv;
    cell.rMinSat = sat;
    return 0;
  }
  if (rv - cell.rMin >= QA.redDeltaMin && (sat || cell.rMinSat)) {
    return 1;
  }
  return 0;
}

function stepRedHyst(cell: FlashCell, rv: number, sat: boolean): number {
  const dir =
    cell.rDir === 0
      ? redStartDir(cell, rv, sat)
      : cell.rDir > 0
        ? redRiseDir(cell, rv, sat)
        : redFallDir(cell, rv, sat);
  if (dir === 0) {
    return 0;
  }
  cell.rDir = dir;
  cell.rMin = rv;
  cell.rMax = rv;
  cell.rMinSat = sat;
  cell.rMaxSat = sat;
  return dir;
}

interface FlashSample {
  time: number;
  luma: number;
  redValue: number;
  saturated: boolean;
}

function initFlashCell(cell: FlashCell, sample: FlashSample): void {
  cell.lMin = sample.luma;
  cell.lMax = sample.luma;
  cell.lDir = 0;
  cell.rMin = sample.redValue;
  cell.rMax = sample.redValue;
  cell.rDir = 0;
  cell.rMinSat = sample.saturated;
  cell.rMaxSat = sample.saturated;
}

function updateFlashCell(
  cell: FlashCell,
  sample: FlashSample,
  first: boolean,
): { general: number; red: number } {
  if (first) {
    initFlashCell(cell, sample);
    return { general: 0, red: 0 };
  }
  const dl = stepLumaHyst(cell, sample.luma);
  if (dl !== 0) {
    pushFlashEvent(cell.general, sample.time, dl);
  }
  const dr = stepRedHyst(cell, sample.redValue, sample.saturated);
  if (dr !== 0) {
    pushFlashEvent(cell.red, sample.time, dr);
  }
  return {
    general: countFlashes(cell.general, sample.time),
    red: countFlashes(cell.red, sample.time),
  };
}

interface MaskView {
  mask: Uint8Array;
  gw: number;
  gh: number;
  width: number;
  height: number;
}

function bboxFromMask(view: MaskView, rect?: MaskRect): IssueBBox {
  const area = rect ?? { x: 0, y: 0, w: view.gw, h: view.gh };
  let minX = area.x + area.w;
  let minY = area.y + area.h;
  let maxX = -1;
  let maxY = -1;
  for (let gy = area.y; gy < area.y + area.h; gy++) {
    for (let gx = area.x; gx < area.x + area.w; gx++) {
      if (view.mask[gy * view.gw + gx] === 0) {
        continue;
      }
      minX = Math.min(minX, gx);
      maxX = Math.max(maxX, gx);
      minY = Math.min(minY, gy);
      maxY = Math.max(maxY, gy);
    }
  }
  if (maxX < minX) {
    return { x: 0, y: 0, width: view.width, height: view.height };
  }
  const left = (minX * view.width) / view.gw;
  const top = (minY * view.height) / view.gh;
  return {
    x: left,
    y: top,
    width: ((maxX + 1) * view.width) / view.gw - left,
    height: ((maxY + 1) * view.height) / view.gh - top,
  };
}

interface MaskRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function maskCount(view: MaskView, rect: MaskRect): number {
  let count = 0;
  for (let gy = rect.y; gy < rect.y + rect.h; gy++) {
    for (let gx = rect.x; gx < rect.x + rect.w; gx++) {
      count += view.mask[gy * view.gw + gx]!;
    }
  }
  return count;
}

function maxRateInRect(view: MaskView, rates: Uint8Array, rect: MaskRect): number {
  let rate = 0;
  for (let gy = rect.y; gy < rect.y + rect.h; gy++) {
    for (let gx = rect.x; gx < rect.x + rect.w; gx++) {
      const index = gy * view.gw + gx;
      if (view.mask[index] !== 0) {
        rate = Math.max(rate, rates[index]!);
      }
    }
  }
  return rate;
}

interface WindowScore {
  fraction: number;
  rect: MaskRect;
}

function bestWindow(view: MaskView): WindowScore {
  const ww = Math.max(1, Math.round((view.gw * 341) / 1024));
  const wh = Math.max(1, Math.round((view.gh * 256) / 768));
  let best: WindowScore = { fraction: 0, rect: { x: 0, y: 0, w: ww, h: wh } };
  for (let y = 0; y + wh <= view.gh; y++) {
    for (let x = 0; x + ww <= view.gw; x++) {
      const rect = { x, y, w: ww, h: wh };
      const fraction = maskCount(view, rect) / (ww * wh);
      if (fraction > best.fraction) {
        best = { fraction, rect };
      }
    }
  }
  return best;
}

interface FlashHit {
  kind: 'general' | 'saturated-red';
  scope: 'full-frame' | 'local-window' | 'small-patch';
  rate: number;
  bbox: IssueBBox;
}

function flashHitForMask(
  view: MaskView,
  rates: Uint8Array,
  kind: FlashHit['kind'],
): FlashHit | undefined {
  const full: MaskRect = { x: 0, y: 0, w: view.gw, h: view.gh };
  const total = maskCount(view, full);
  if (total === 0) {
    return undefined;
  }
  if (total / (view.gw * view.gh) >= QA.flashAreaFraction) {
    return {
      kind,
      scope: 'full-frame',
      rate: maxRateInRect(view, rates, full),
      bbox: bboxFromMask(view),
    };
  }
  const window = bestWindow(view);
  if (window.fraction >= QA.flashAreaFraction) {
    return {
      kind,
      scope: 'local-window',
      rate: maxRateInRect(view, rates, window.rect),
      bbox: bboxFromMask(view, window.rect),
    };
  }
  if (window.fraction >= QA.smallPatchFraction) {
    return {
      kind,
      scope: 'small-patch',
      rate: maxRateInRect(view, rates, window.rect),
      bbox: bboxFromMask(view, window.rect),
    };
  }
  return undefined;
}

interface FlashMasks {
  general: Uint8Array;
  red: Uint8Array;
  generalRates: Uint8Array;
  redRates: Uint8Array;
}

interface FlashFrameHits {
  frame: number;
  hits: FlashHit[];
}

interface FlashAccumulator {
  cells: FlashCell[];
  hits: QaFlashHit[];
  frameHits: FlashFrameHits[];
}

function updateFlashMasks(acc: FlashAccumulator, sample: FrameSample, first: boolean): FlashMasks {
  const cells = QA.gridW * QA.gridH;
  const masks: FlashMasks = {
    general: new Uint8Array(cells),
    red: new Uint8Array(cells),
    generalRates: new Uint8Array(cells),
    redRates: new Uint8Array(cells),
  };
  for (let c = 0; c < acc.cells.length; c++) {
    const o = c * 3;
    const r = sample.rgb[o]!;
    const g = sample.rgb[o + 1]!;
    const b = sample.rgb[o + 2]!;
    const sum = r + g + b;
    const counts = updateFlashCell(
      acc.cells[c]!,
      {
        time: sample.time,
        luma: 0.2126 * r + 0.7152 * g + 0.0722 * b,
        redValue: Math.max(0, (r - g - b) * 320),
        saturated: sum > 0 && r / sum >= QA.redRatioMin,
      },
      first,
    );
    masks.general[c] = counts.general > QA.maxFlashesPerSecond ? 1 : 0;
    masks.red[c] = counts.red > QA.maxFlashesPerSecond ? 1 : 0;
    masks.generalRates[c] = Math.min(255, counts.general);
    masks.redRates[c] = Math.min(255, counts.red);
  }
  return masks;
}

function flashHitsForSample(
  acc: FlashAccumulator,
  sample: FrameSample,
  index: number,
  view: MaskView,
): void {
  const masks = updateFlashMasks(acc, sample, index === 0);
  const hits = [
    flashHitForMask({ ...view, mask: masks.general }, masks.generalRates, 'general'),
    flashHitForMask({ ...view, mask: masks.red }, masks.redRates, 'saturated-red'),
  ].filter((hit): hit is FlashHit => hit !== undefined);
  acc.frameHits.push({ frame: sample.frame, hits });
  for (const hit of hits) {
    acc.hits.push({
      time: sample.time,
      kind: hit.kind,
      scope: hit.scope,
      peakRate: hit.rate,
      bbox: hit.bbox,
    });
  }
}

function evaluateFlash(
  samples: readonly FrameSample[],
  timing: QaTiming,
  video: VideoSpec,
  issues: VerifyIssue[],
): { hits: QaFlashHit[]; frameHits: FlashFrameHits[] } {
  const gw = QA.gridW;
  const gh = QA.gridH;
  const acc: FlashAccumulator = {
    cells: Array.from({ length: gw * gh }, () => ({
      lMin: 0,
      lMax: 0,
      lDir: 0,
      rMin: 0,
      rMax: 0,
      rDir: 0,
      rMinSat: false,
      rMaxSat: false,
      general: [],
      red: [],
    })),
    hits: [],
    frameHits: [],
  };
  const view = { gw, gh, width: video.width, height: video.height, mask: new Uint8Array(0) };
  samples.forEach((sample, index) => flashHitsForSample(acc, sample, index, view));
  reportFlashSpans(acc, timing, video, issues);
  return { hits: acc.hits, frameHits: acc.frameHits };
}

interface OpenFlashSpan {
  key: string;
  hit: FlashHit;
  startFrame: number;
  endFrame: number;
  frames: number;
}

function reportFlashSpans(
  acc: FlashAccumulator,
  timing: QaTiming,
  video: VideoSpec,
  issues: VerifyIssue[],
): void {
  const open = new Map<string, OpenFlashSpan>();
  acc.frameHits.forEach(({ frame, hits }) => {
    const seen = new Set<string>();
    for (const hit of hits) {
      const key = `${hit.kind}:${hit.scope}`;
      seen.add(key);
      const existing = open.get(key);
      if (existing !== undefined) {
        existing.endFrame = frame;
        existing.frames++;
        if (hit.rate > existing.hit.rate) {
          existing.hit = hit;
        }
      } else {
        open.set(key, { key, hit, startFrame: frame, endFrame: frame, frames: 1 });
      }
    }
    for (const [key, span] of open) {
      if (!seen.has(key)) {
        flushFlashSpan(span, timing, video, issues);
        open.delete(key);
      }
    }
  });
  for (const span of open.values()) {
    flushFlashSpan(span, timing, video, issues);
  }
}

function flushFlashSpan(
  span: OpenFlashSpan,
  timing: QaTiming,
  video: VideoSpec,
  issues: VerifyIssue[],
): void {
  const severity = span.hit.scope === 'small-patch' ? 'warning' : 'error';
  const covered = span.endFrame - span.startFrame + timing.stride;
  issues.push({
    severity,
    kind: 'flash',
    rule: 'flash',
    video: video.name,
    time: span.startFrame / timing.fps,
    bbox: span.hit.bbox,
    message: `${span.hit.kind} flash (${span.hit.scope}) at t=${(span.startFrame / timing.fps).toFixed(2)}s across ${covered} frame(s) (${(covered / timing.fps).toFixed(2)}s); peak ${span.hit.rate}/s exceeds ${QA.maxFlashesPerSecond}/s.`,
    hint: 'Slow or soften the luminance transition to stay under 3 flashes per second.',
  });
}

interface ShimmerOptions {
  samples: readonly FrameSample[];
  fps: number;
  stride: number;
  video: VideoSpec;
  issues: VerifyIssue[];
  fractions: number[];
}

interface ShimmerMask {
  mask: Uint8Array;
  fraction: number;
}

function shimmerMask(
  a: Float32Array,
  b: Float32Array,
  c: Float32Array,
  d: Float32Array,
): ShimmerMask {
  const mask = new Uint8Array(b.length);
  let count = 0;
  for (let i = 0; i < b.length; i++) {
    const d0 = b[i]! - a[i]!;
    const d1 = c[i]! - b[i]!;
    const d2 = d[i]! - c[i]!;
    const smallest = Math.min(Math.abs(d0), Math.abs(d1), Math.abs(d2));
    if (d0 * d1 < 0 && d1 * d2 < 0 && smallest >= QA.shimmerMinDelta) {
      mask[i] = 1;
      count++;
    }
  }
  return { mask, fraction: count / b.length };
}

function shimmerIssue(
  video: VideoSpec,
  spec: { time: number; frames: number; peak: number; bbox: IssueBBox },
): VerifyIssue {
  return {
    severity: 'warning',
    kind: 'shimmer',
    rule: 'shimmer',
    video: video.name,
    time: spec.time,
    bbox: spec.bbox,
    message: `Shimmer: ${(spec.peak * 100).toFixed(1)}% of cells oscillating in luminance across ${spec.frames} frame(s) from ${spec.time.toFixed(2)}s.`,
    hint: 'Check for frame-varying texture, flicker, or oscillating overlay alpha.',
  };
}

interface ShimmerEpisode {
  startFrame: number;
  endFrame: number;
  frames: number;
  peak: number;
  peakMask: Uint8Array;
}

function flushShimmer(
  options: ShimmerOptions,
  spans: QaSpan[],
  episode: ShimmerEpisode | undefined,
): void {
  if (episode === undefined || episode.frames < QA.shimmerMinFrames) {
    return;
  }
  const { fps, video, issues, stride } = options;
  spans.push({
    startFrame: episode.startFrame,
    endFrame: episode.endFrame,
    start: episode.startFrame / fps,
    end: (episode.endFrame + stride) / fps,
    frames: episode.frames,
    metric: episode.peak,
  });
  const view: MaskView = {
    mask: episode.peakMask,
    gw: QA.gridW,
    gh: QA.gridH,
    width: video.width,
    height: video.height,
  };
  issues.push(
    shimmerIssue(video, {
      time: episode.startFrame / fps,
      frames: episode.frames,
      peak: episode.peak,
      bbox: bboxFromMask(view),
    }),
  );
}

function shimmerEpisodeFor(
  episode: ShimmerEpisode | undefined,
  frame: number,
  result: ShimmerMask,
): ShimmerEpisode {
  if (episode === undefined || frame - episode.endFrame > QA.shimmerGapFrames) {
    return {
      startFrame: frame,
      endFrame: frame,
      frames: 1,
      peak: result.fraction,
      peakMask: result.mask,
    };
  }
  episode.endFrame = frame;
  episode.frames++;
  if (result.fraction > episode.peak) {
    episode.peak = result.fraction;
    episode.peakMask = result.mask;
  }
  return episode;
}

function evaluateShimmer(options: ShimmerOptions): QaSpan[] {
  const { samples, fractions } = options;
  const spans: QaSpan[] = [];
  let episode: ShimmerEpisode | undefined;
  for (let i = 1; i + 2 < samples.length; i++) {
    const result = shimmerMask(
      samples[i - 1]!.luma,
      samples[i]!.luma,
      samples[i + 1]!.luma,
      samples[i + 2]!.luma,
    );
    fractions[i] = result.fraction;
    if (result.fraction < QA.shimmerCellFraction) {
      continue;
    }
    const frame = samples[i]!.frame;
    const next = shimmerEpisodeFor(episode, frame, result);
    if (next !== episode) {
      flushShimmer(options, spans, episode);
    }
    episode = next;
  }
  flushShimmer(options, spans, episode);
  return spans;
}

function averageLuma(samples: readonly FrameSample[]): QaReport['luma'] {
  const count = Math.max(1, samples.length);
  const sum = samples.reduce(
    (acc, sample) => ({
      p10: acc.p10 + sample.stats.p10,
      p50: acc.p50 + sample.stats.p50,
      p90: acc.p90 + sample.stats.p90,
      p99: acc.p99 + sample.stats.p99,
      clippedHighPct: acc.clippedHighPct + sample.stats.clippedHighPct,
      clippedLowPct: acc.clippedLowPct + sample.stats.clippedLowPct,
      meanLuma: acc.meanLuma + sample.stats.meanLuma,
    }),
    {
      p10: 0,
      p50: 0,
      p90: 0,
      p99: 0,
      clippedHighPct: 0,
      clippedLowPct: 0,
      meanLuma: 0,
    },
  );
  return {
    p10: sum.p10 / count,
    p50: sum.p50 / count,
    p90: sum.p90 / count,
    p99: sum.p99 / count,
    clippedHighPct: sum.clippedHighPct / count,
    clippedLowPct: sum.clippedLowPct / count,
    meanLuma: sum.meanLuma / count,
  };
}

function clippedIssues(
  samples: readonly FrameSample[],
  video: VideoSpec,
  issues: VerifyIssue[],
): void {
  const first = samples.find((sample) => sample.stats.clippedHighPct > QA.clipHighPct);
  if (first === undefined) {
    return;
  }
  issues.push({
    severity: 'warning',
    kind: 'clipped',
    rule: 'clipped',
    video: video.name,
    time: first.time,
    bbox: { x: 0, y: 0, width: video.width, height: video.height },
    message: `Highlight clipping: ${first.stats.clippedHighPct.toFixed(1)}% of sampled pixels hit 250+ at t=${first.time.toFixed(2)}s.`,
    hint: 'Lower exposure, bloom, or specular intensity to recover highlight detail.',
  });
}

function frozenIssues(spans: readonly QaSpan[], video: VideoSpec, issues: VerifyIssue[]): void {
  for (const span of spans) {
    const seconds = span.frames / video.fps;
    issues.push({
      severity: 'warning',
      kind: 'frozen-span',
      rule: 'frozen-span',
      video: video.name,
      time: span.start,
      bbox: { x: 0, y: 0, width: video.width, height: video.height },
      message: `Frozen span ${span.start.toFixed(2)}s–${span.end.toFixed(2)}s (${seconds.toFixed(2)}s static, MAD ${span.metric.toFixed(5)}).`,
      hint: `Declare video({ holds: [[${span.start.toFixed(2)}, ${span.end.toFixed(2)}]] }) if this hold is intentional; otherwise keep motion alive.`,
    });
  }
}

interface AnalysisSurface {
  full: Canvas;
  ctx: CanvasRenderingContext2D;
  small: Canvas;
  smallCtx: CanvasRenderingContext2D;
  size: FrameSize;
}

function analysisSize(video: VideoSpec): FrameSize {
  const scale = Math.min(1, QA.analysisWidth / video.width);
  return {
    width: Math.max(1, Math.round(video.width * scale)),
    height: Math.max(1, Math.round(video.height * scale)),
  };
}

function createAnalysisSurface(video: VideoSpec): AnalysisSurface {
  const full = createCanvas(video.width, video.height);
  const ctx = full.getContext('2d') as unknown as CanvasRenderingContext2D;
  const size = analysisSize(video);
  const small = createCanvas(size.width, size.height);
  const smallCtx = small.getContext('2d') as unknown as CanvasRenderingContext2D;
  return { full, ctx, small, smallCtx, size };
}

function sampleFrames(from: number, to: number, stride: number): number[] {
  const frames: number[] = [];
  for (let frame = from; frame < to; frame += stride) {
    frames.push(frame);
  }
  return frames;
}

function collectSamples(video: VideoSpec, frames: readonly number[]): FrameSample[] {
  const surface = createAnalysisSurface(video);
  const samples: FrameSample[] = [];
  for (const frame of frames) {
    const time = frame / video.fps;
    renderFrame(video, surface.ctx, time);
    surface.smallCtx.clearRect(0, 0, surface.size.width, surface.size.height);
    surface.smallCtx.drawImage(
      surface.full as unknown as CanvasImageSource,
      0,
      0,
      surface.size.width,
      surface.size.height,
    );
    samples.push({ frame, ...scanSample(surface.small.data(), surface.size, time) });
  }
  return samples;
}

function perFrameMetrics(
  samples: readonly FrameSample[],
  mads: readonly number[],
  shimmerFractions: readonly number[],
): QaFrameMetric[] {
  return samples.map((sample, index) => ({
    time: sample.time,
    ...sample.stats,
    mad: index === 0 ? 0 : (mads[index - 1] ?? 0),
    shimmer: shimmerFractions[index] ?? 0,
  }));
}

function qaRange(video: VideoSpec, options: QaOptions): { from: number; to: number } {
  const total = Math.max(1, Math.round(video.duration * video.fps));
  const from = Math.max(0, Math.floor((options.from ?? 0) * video.fps));
  const to = Math.min(total, Math.ceil((options.to ?? video.duration) * video.fps));
  if (to <= from) {
    throw new Error(
      `Empty QA range for "${video.name}": ${options.from ?? 0}s–${options.to ?? video.duration}s`,
    );
  }
  return { from, to };
}

export function qaVideo(video: VideoSpec, options: QaOptions = {}): QaReport {
  registerBundledFonts();
  registerHostPlatform();
  const { from, to } = qaRange(video, options);
  const stride = Math.max(1, Math.floor(options.sampleEvery ?? 1));
  const timing: QaTiming = { fps: video.fps, stride };
  const samples = collectSamples(video, sampleFrames(from, to, stride));
  const issues: VerifyIssue[] = [];
  const mads: number[] = [];
  const frozen = evaluateFrozen(samples, video.holds ?? [], mads, timing);
  frozenIssues(frozen, video, issues);
  const low = evaluateLowLuma(samples, timing, issues, video);
  const flash = evaluateFlash(samples, timing, video, issues);
  const shimmerFractions: number[] = [];
  const shimmer = evaluateShimmer({
    samples,
    fps: video.fps,
    stride,
    video,
    issues,
    fractions: shimmerFractions,
  });
  clippedIssues(samples, video, issues);
  return {
    ok: !issues.some((issue) => issue.severity === 'error'),
    video: video.name,
    frames: samples.length,
    stride,
    issues,
    frozen,
    lowLuma: low.spans,
    shimmer,
    flash: flash.hits,
    luma: averageLuma(samples),
    perFrame: perFrameMetrics(samples, mads, shimmerFractions),
  };
}

interface QaCliArgs {
  targets: string[];
  json: boolean;
  full: boolean;
  from?: number;
  to?: number;
  help: boolean;
}

function defaultSampleEvery(fps: number): number {
  return Math.max(1, Math.round(fps / 8));
}

function secondsArg(flag: string, raw: string | undefined): number {
  const value = Number(raw);
  if (raw === undefined || !Number.isFinite(value) || value < 0) {
    throw new Error(`${flag} expects a non-negative number of seconds`);
  }
  return value;
}

function parseQaArgs(argv: string[]): QaCliArgs {
  const args: QaCliArgs = { targets: [], json: false, full: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--json') {
      args.json = true;
    } else if (arg === '--full') {
      args.full = true;
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--from') {
      args.from = secondsArg(arg, argv[++i]);
    } else if (arg === '--to') {
      args.to = secondsArg(arg, argv[++i]);
    } else {
      args.targets.push(arg);
    }
  }
  return args;
}

const QA_USAGE =
  'Usage: bun packages/renderer/src/host/qa.ts [demo|entry...] [--from s] [--to s] [--full] [--json]\n' +
  '       With no targets, runs every active demo in demos.json.\n' +
  '       Default samples every 4th frame (~8 fps); --full checks every frame for flash/shimmer accuracy.';

const REPO_ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

function activeDemos(): string[] {
  const path = resolve(REPO_ROOT, 'demos.json');
  if (!existsSync(path)) {
    return [];
  }
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { active?: string[] };
  return parsed.active ?? [];
}

function demoEntries(name: string): { scene: string; path: string }[] {
  const dir = resolve(REPO_ROOT, 'demos', name);
  const registry = loadSceneRegistry(dir);
  return registry.scenes.map((scene) => ({ scene: scene.name, path: resolve(dir, scene.entry) }));
}

function resolveQaTargets(targets: string[]): { scene: string; path: string }[] {
  const names = targets.length > 0 ? targets : activeDemos();
  const entries: { scene: string; path: string }[] = [];
  for (const target of names) {
    if (existsSync(target) && target.endsWith('.ts')) {
      entries.push({ scene: basename(target, extname(target)), path: resolve(target) });
    } else {
      entries.push(...demoEntries(target));
    }
  }
  return entries;
}

function printQa(report: QaReport): void {
  for (const issue of report.issues) {
    console.log(formatDiagnostic(issue));
  }
  const luma = report.luma;
  const strideNote = report.stride > 1 ? ` (every ${report.stride})` : '';
  console.log(
    `${report.video}: ${report.frames} frames${strideNote} · luma p10=${luma.p10.toFixed(3)} p50=${luma.p50.toFixed(3)} p90=${luma.p90.toFixed(3)} p99=${luma.p99.toFixed(3)} · clip high=${luma.clippedHighPct.toFixed(2)}% low=${luma.clippedLowPct.toFixed(2)}% · ${report.issues.length} finding(s)`,
  );
}

async function main(): Promise<number> {
  const args = parseQaArgs(process.argv.slice(2));
  if (args.help) {
    console.log(QA_USAGE);
    return 0;
  }
  const entries = resolveQaTargets(args.targets);
  if (entries.length === 0) {
    throw new Error('No scenes matched; pass a demo name or entry path');
  }
  registerBundledFonts();
  registerHostPlatform();
  const scenes: { scene: string; report: QaReport }[] = [];
  for (const entry of entries) {
    const video = await importSceneEntry(entry.path);
    const sampleEvery = args.full ? 1 : defaultSampleEvery(video.fps);
    const report = qaVideo(video, { from: args.from, to: args.to, sampleEvery });
    scenes.push({ scene: entry.scene, report });
    if (!args.json) {
      printQa(report);
    }
  }
  if (args.json) {
    console.log(JSON.stringify({ ok: scenes.every((scene) => scene.report.ok), scenes }));
  }
  return scenes.every((scene) => scene.report.ok) ? 0 : 1;
}

if (import.meta.main) {
  process.exit(await main());
}
