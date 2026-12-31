/** @layout Film-stock pass: optics, depth of field, shutter, glow, weave, grade, grain */

import type { Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import {
  type CoCModel,
  cocModel,
  type DepthField,
  type MapShutter,
  type PhotoLens,
  projectSceneBasis,
  type SceneSample,
  type SceneShutter,
  sceneWorldPoint,
  type ShutterField,
  type ShutterTaps,
  shutterTaps,
  signedCoC,
} from '../core/photo.ts';
import { createOffscreenSurface, platformEpoch } from '../core/platform.ts';

export interface FilmLook {
  bloomThreshold: number;
  bloomRadius: number;
  bloomIntensity: number;
  halationThreshold: number;
  halationIntensity: number;
  halationSpread: number;
  diffusion: number;
  chromaticAberration: number;
  vignette: number;
  grain: number;
  grainSize: number;
  grainChroma: number;
  mtfSoftness: number;
  cornerSoftness: number;
  distortion: number;
  toeLift: number;
  toeWarmth: number;
  subtractiveSat: number;
  printWarmth: number;
  gateWeave: number;
  exposureFlicker: number;
  logContrast: number;
  shutterAngle: number;
  lens?: PhotoLens;
}

export interface FilmFrame {
  look: FilmLook;
  seed: number;
  fps: number;
  depth?: DepthField;
  motion?: Vec2;
  shutter?: ShutterField;
  targetDepth?: number;
}

const KODAK_5219_2383: FilmLook = {
  bloomThreshold: 0.82,
  bloomRadius: 14,
  bloomIntensity: 0.018,
  halationThreshold: 0.78,
  halationIntensity: 0.032,
  halationSpread: 0.28,
  diffusion: 0.04,
  chromaticAberration: 0.2,
  vignette: 0.12,
  grain: 0.02,
  grainSize: 1.8,
  grainChroma: 0.28,
  mtfSoftness: 0.45,
  cornerSoftness: 0.35,
  distortion: -0.005,
  toeLift: 0.018,
  toeWarmth: 0.16,
  subtractiveSat: 0.2,
  printWarmth: 0.1,
  gateWeave: 0.2,
  exposureFlicker: 0.004,
  logContrast: 1.07,
  shutterAngle: 180,
  lens: { focal: 90, sensorHeight: 24, stop: 4 },
};

export function filmLook(overrides: Partial<FilmLook> = {}): FilmLook {
  return { ...KODAK_5219_2383, ...overrides };
}

const MAX_TABLES = 4;
const MAX_BUFFERS = 4;
const GRAIN_GAIN = 2.6;
const BLOOM_GAIN = 9;
const HALATION_GAIN = 7;
const GLOW_DIVISOR = 8;
const GLOW_MIN = 8;
const GLOW_MID_MIN = 4;
const WEIGHT_UNIT = 256;
const WEIGHT_ROUND = 32768;

interface Size {
  width: number;
  height: number;
}

const tablesCache = new Map<string, GradeTables>();
const buffersCache = new Map<string, SizeBuffers>();

function evict<K, V>(map: Map<K, V>, limit: number): void {
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) {
      break;
    }
    map.delete(oldest);
  }
}

function reset(ctx: CanvasRenderingContext2D): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;
  ctx.setLineDash([]);
}

function noise(seed: number, salt: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(salt + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967295;
}

function softOffset(look: FilmLook, scale: number): number {
  const requested = look.mtfSoftness * scale;
  return requested > 0.05 ? Math.max(1, Math.round(requested)) : 0;
}

export const DOF_SAMPLE_COUNT = 25;

interface PixelImage {
  data: Uint32Array;
  width: number;
  height: number;
}

interface DepthSampler {
  depth: DepthField;
  cols: number;
  rows: number;
  width: number;
  height: number;
}

interface OpticsBuffers {
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
  work: Uint32Array;
  out: Uint32Array;
  bokeh: Uint32Array;
}

export interface DofPlan {
  model: CoCModel;
  depth: DepthField;
  radius: number;
}

export type ShutterPlan =
  { kind: 'field'; shutter: ShutterField } | { kind: 'motion'; motion: Vec2; taps: ShutterTaps };

const opticsCache = new Map<string, OpticsBuffers>();

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

function packPixel(r: number, g: number, b: number, a: number): number {
  return ((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
}

function opticsFor(width: number, height: number): OpticsBuffers {
  const key = `${platformEpoch()}:${width}x${height}`;
  const hit = opticsCache.get(key);
  if (hit) {
    return hit;
  }
  const halfWidth = Math.max(1, Math.ceil(width / 2));
  const halfHeight = Math.max(1, Math.ceil(height / 2));
  const created: OpticsBuffers = {
    width,
    height,
    halfWidth,
    halfHeight,
    work: new Uint32Array(width * height),
    out: new Uint32Array(width * height),
    bokeh: new Uint32Array(halfWidth * halfHeight),
  };
  opticsCache.set(key, created);
  evict(opticsCache, MAX_BUFFERS);
  return created;
}

function sampleRGBA(image: PixelImage, x: number, y: number, out: Float32Array): void {
  const { data, width, height } = image;
  const fx = clamp(x - 0.5, 0, width - 1);
  const fy = clamp(y - 0.5, 0, height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = x0 + 1 < width ? x0 + 1 : x0;
  const y1 = y0 + 1 < height ? y0 + 1 : y0;
  const tx = fx - x0;
  const ty = fy - y0;
  const p00 = data[y0 * width + x0]!;
  const p10 = data[y0 * width + x1]!;
  const p01 = data[y1 * width + x0]!;
  const p11 = data[y1 * width + x1]!;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  for (let c = 0; c < 4; c++) {
    const shift = c * 8;
    out[c] =
      ((p00 >>> shift) & 255) * w00 +
      ((p10 >>> shift) & 255) * w10 +
      ((p01 >>> shift) & 255) * w01 +
      ((p11 >>> shift) & 255) * w11;
  }
}

function depthSampler(depth: DepthField, width: number, height: number): DepthSampler {
  return {
    depth,
    cols: Math.max(1, Math.floor(depth.cols)),
    rows: Math.max(1, Math.floor(depth.rows)),
    width,
    height,
  };
}

function sanitizeDepth(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return 1e9;
  }
  return clamp(value, 1e-6, 1e9);
}

function sampleDepth(sampler: DepthSampler, x: number, y: number): number {
  const { depth, cols, rows, width, height } = sampler;
  const tx = clamp((x / width) * cols - 0.5, 0, cols - 1);
  const ty = clamp((y / height) * rows - 0.5, 0, rows - 1);
  const x0 = Math.floor(tx);
  const y0 = Math.floor(ty);
  const x1 = x0 + 1 < cols ? x0 + 1 : x0;
  const y1 = y0 + 1 < rows ? y0 + 1 : y0;
  const fx = tx - x0;
  const fy = ty - y0;
  const field = depth.field;
  const d00 = sanitizeDepth(field[y0 * cols + x0]);
  const d10 = sanitizeDepth(field[y0 * cols + x1]);
  const d01 = sanitizeDepth(field[y1 * cols + x0]);
  const d11 = sanitizeDepth(field[y1 * cols + x1]);
  const top = d00 + (d10 - d00) * fx;
  const bottom = d01 + (d11 - d01) * fx;
  return top + (bottom - top) * fy;
}

let cachedPattern: Float32Array | undefined;

export function bokehPattern(count = DOF_SAMPLE_COUNT): Float32Array {
  if (count === DOF_SAMPLE_COUNT && cachedPattern !== undefined) {
    return cachedPattern;
  }
  const pattern = new Float32Array(count * 2);
  const spokes = Math.max(1, count - 1);
  for (let i = 0; i < spokes; i++) {
    const radius = Math.sqrt((i + 0.5) / spokes);
    const angle = (i + 1) * 2.399963229728653;
    pattern[(i + 1) * 2] = radius * Math.cos(angle);
    pattern[(i + 1) * 2 + 1] = radius * Math.sin(angle);
  }
  if (count === DOF_SAMPLE_COUNT) {
    cachedPattern = pattern;
  }
  return pattern;
}

let cachedDirs: Float32Array | undefined;

export function dofLocalDirs(): Float32Array {
  if (cachedDirs !== undefined) {
    return cachedDirs;
  }
  const dirs = new Float32Array(16);
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4;
    dirs[i * 2] = Math.cos(angle);
    dirs[i * 2 + 1] = Math.sin(angle);
  }
  cachedDirs = dirs;
  return dirs;
}

function planForModel(model: CoCModel, depth: DepthField, maxBlur: number): DofPlan | undefined {
  let maxCoc = 0;
  const field = depth.field;
  for (let i = 0; i < field.length; i++) {
    const magnitude = Math.abs(signedCoC(model, field[i]!));
    if (magnitude > maxCoc) {
      maxCoc = magnitude;
    }
  }
  if (!(maxCoc > 0.35)) {
    return undefined;
  }
  return { model, depth, radius: Math.min(maxBlur, maxCoc) };
}

interface DofInputs {
  lens: PhotoLens;
  focus: number;
  maxBlur: number;
  height: number;
}

function validFocus(focus: number | undefined): focus is number {
  return focus !== undefined && focus > 0 && Number.isFinite(focus);
}

function dofInputs(
  look: FilmLook,
  depth: DepthField | undefined,
  targetDepth: number | undefined,
  scale: number,
): DofInputs | undefined {
  const lens = look.lens;
  if (!lens || !depth || !(lens.stop > 0)) {
    return undefined;
  }
  const focus = lens.focus ?? targetDepth;
  if (!validFocus(focus)) {
    return undefined;
  }
  const maxBlur = (lens.maxBlur ?? 10) * scale;
  if (!(maxBlur > 0.2)) {
    return undefined;
  }
  return { lens, focus, maxBlur, height: 1080 * scale };
}

export function dofPlanFor(
  look: FilmLook,
  depth: DepthField | undefined,
  targetDepth: number | undefined,
  scale: number,
): DofPlan | undefined {
  const inputs = dofInputs(look, depth, targetDepth, scale);
  if (!inputs || !depth) {
    return undefined;
  }
  const metric = cocModel(inputs.lens, inputs.focus, inputs.maxBlur, { heightPx: inputs.height });
  const planned = metric ? planForModel(metric, depth, inputs.maxBlur) : undefined;
  if (planned || !depth.relative) {
    return planned;
  }
  const relative = cocModel(inputs.lens, inputs.focus, inputs.maxBlur, {
    heightPx: inputs.height,
    relative: true,
  });
  return relative ? planForModel(relative, depth, inputs.maxBlur) : undefined;
}

export function dofPlanOf(request: FilmFrame, scale: number): DofPlan | undefined {
  return dofPlanFor(request.look, request.depth, request.targetDepth, scale);
}

export function shutterPlanFor(
  shutter: ShutterField | undefined,
  motion: Vec2 | undefined,
): ShutterPlan | undefined {
  if (shutter !== undefined) {
    return { kind: 'field', shutter };
  }
  if (motion === undefined || !Number.isFinite(motion[0]) || !Number.isFinite(motion[1])) {
    return undefined;
  }
  if (!(Math.hypot(motion[0], motion[1]) >= 0.5)) {
    return undefined;
  }
  return { kind: 'motion', motion, taps: shutterTaps() };
}

interface AffineRun {
  shutter: MapShutter;
  src: PixelImage;
  rgb: Float32Array;
}

interface SceneRun {
  shutter: SceneShutter;
  src: PixelImage;
  sampler?: DepthSampler;
  rgb: Float32Array;
  viewport: Size;
  sample: SceneSample;
}

interface MotionRun {
  motion: Vec2;
  taps: ShutterTaps;
  src: PixelImage;
  rgb: Float32Array;
}

interface GatherRun {
  src: PixelImage;
  bokeh: PixelImage;
  sampler: DepthSampler;
  model: CoCModel;
  radius: number;
  pattern: Float32Array;
  dirs: Float32Array;
  rgb: Float32Array;
  p: Vec2;
  d0: number;
  maxAbs: number;
  minNear: number;
}

interface CompositeRun {
  src: PixelImage;
  bokeh: PixelImage;
  sharp: Float32Array;
  soft: Float32Array;
}

function affinePixel(run: AffineRun, x: number, y: number): number {
  const qx = x + 0.5;
  const qy = y + 0.5;
  const { shutter, src, rgb } = run;
  let r = 0;
  let g = 0;
  let b = 0;
  let wsum = 0;
  for (let i = 0; i < shutter.count; i++) {
    const px = shutter.a[i * 4]! * qx + shutter.a[i * 4 + 1]! * qy + shutter.b[i * 3]!;
    const py = shutter.a[i * 4 + 2]! * qx + shutter.a[i * 4 + 3]! * qy + shutter.b[i * 3 + 1]!;
    const w = shutter.b[i * 3 + 2]!;
    sampleRGBA(src, px, py, rgb);
    r += rgb[0]! * w;
    g += rgb[1]! * w;
    b += rgb[2]! * w;
    wsum += w;
  }
  const inv = 1 / Math.max(wsum, 1e-4);
  return packPixel(
    clampByte(Math.round(r * inv)),
    clampByte(Math.round(g * inv)),
    clampByte(Math.round(b * inv)),
    255,
  );
}

function scenePixel(run: SceneRun, x: number, y: number): number {
  const { shutter, src, sampler, rgb, viewport, sample } = run;
  sample.x = x + 0.5;
  sample.y = y + 0.5;
  sample.depth = sampler ? sampleDepth(sampler, sample.x, sample.y) : 1e9;
  const point = sceneWorldPoint(shutter.center, viewport, sample);
  let r = 0;
  let g = 0;
  let b = 0;
  let wsum = 0;
  for (let i = 0; i < shutter.samples.length; i++) {
    const projected = projectSceneBasis(shutter.samples[i]!, viewport, point);
    const w = shutter.weights[i]!;
    if (!projected || !(w > 0)) {
      continue;
    }
    sampleRGBA(src, projected[0], projected[1], rgb);
    r += rgb[0]! * w;
    g += rgb[1]! * w;
    b += rgb[2]! * w;
    wsum += w;
  }
  const inv = 1 / Math.max(wsum, 1e-4);
  return packPixel(
    clampByte(Math.round(r * inv)),
    clampByte(Math.round(g * inv)),
    clampByte(Math.round(b * inv)),
    255,
  );
}

function motionPixel(run: MotionRun, x: number, y: number): number {
  const qx = x + 0.5;
  const qy = y + 0.5;
  const { motion, taps, src, rgb } = run;
  let r = 0;
  let g = 0;
  let b = 0;
  let wsum = 0;
  for (let i = 0; i < taps.u.length; i++) {
    const w = taps.weights[i]!;
    sampleRGBA(src, qx + taps.u[i]! * motion[0] * 0.5, qy + taps.u[i]! * motion[1] * 0.5, rgb);
    r += rgb[0]! * w;
    g += rgb[1]! * w;
    b += rgb[2]! * w;
    wsum += w;
  }
  const inv = 1 / Math.max(wsum, 1e-4);
  return packPixel(
    clampByte(Math.round(r * inv)),
    clampByte(Math.round(g * inv)),
    clampByte(Math.round(b * inv)),
    255,
  );
}

function runAffine(shutter: MapShutter, src: PixelImage, dst: Uint32Array): void {
  const run: AffineRun = { shutter, src, rgb: new Float32Array(4) };
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      dst[y * src.width + x] = affinePixel(run, x, y);
    }
  }
}

function runScene(
  shutter: SceneShutter,
  src: PixelImage,
  dst: Uint32Array,
  depth: DepthField | undefined,
): void {
  const run: SceneRun = {
    shutter,
    src,
    sampler: depth ? depthSampler(depth, src.width, src.height) : undefined,
    rgb: new Float32Array(4),
    viewport: { width: src.width, height: src.height },
    sample: { x: 0, y: 0, depth: 1e9, upm: shutter.upm },
  };
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      dst[y * src.width + x] = scenePixel(run, x, y);
    }
  }
}

function runMotion(motion: Vec2, taps: ShutterTaps, src: PixelImage, dst: Uint32Array): void {
  const run: MotionRun = { motion, taps, src, rgb: new Float32Array(4) };
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      dst[y * src.width + x] = motionPixel(run, x, y);
    }
  }
}

function runShutter(
  plan: ShutterPlan,
  src: PixelImage,
  dst: Uint32Array,
  depth: DepthField | undefined,
): void {
  if (plan.kind === 'motion') {
    runMotion(plan.motion, plan.taps, src, dst);
    return;
  }
  if (plan.shutter.kind === 'map') {
    runAffine(plan.shutter, src, dst);
    return;
  }
  runScene(plan.shutter, src, dst, depth);
}

function gatherLocals(run: GatherRun, c0: number): void {
  const { sampler, model, radius, dirs, p } = run;
  let maxAbs = Math.abs(c0);
  let minNear = c0 < 0 ? c0 : 0;
  for (let i = 0; i < 8; i++) {
    const qx = p[0] + dirs[i * 2]! * radius;
    const qy = p[1] + dirs[i * 2 + 1]! * radius;
    const c = signedCoC(model, sampleDepth(sampler, qx, qy));
    maxAbs = Math.max(maxAbs, Math.abs(c));
    minNear = Math.min(minNear, c);
  }
  run.maxAbs = maxAbs;
  run.minNear = minNear;
}

function gatherColor(run: GatherRun, c0: number, radius: number): void {
  const { src, sampler, model, pattern, p, rgb } = run;
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sw = 0;
  const limit = Math.abs(c0) + 0.5;
  for (let i = 0; i < DOF_SAMPLE_COUNT; i++) {
    const ox = pattern[i * 2]! * radius;
    const oy = pattern[i * 2 + 1]! * radius;
    const qx = p[0] + ox;
    const qy = p[1] + oy;
    const distance = Math.hypot(ox, oy);
    const ds = sampleDepth(sampler, qx, qy);
    const cs = signedCoC(model, ds);
    let weight = clamp(Math.abs(cs) + 0.5 - distance, 0, 1);
    if (ds > run.d0 && distance > limit) {
      weight = 0;
    }
    if (weight <= 0) {
      continue;
    }
    sampleRGBA(src, qx, qy, rgb);
    sr += rgb[0]! * weight;
    sg += rgb[1]! * weight;
    sb += rgb[2]! * weight;
    sw += weight;
  }
  if (sw > 1e-5) {
    rgb[0] = sr / sw;
    rgb[1] = sg / sw;
    rgb[2] = sb / sw;
    return;
  }
  sampleRGBA(src, p[0], p[1], rgb);
}

function gatherPixel(run: GatherRun, hx: number, hy: number): void {
  const { src, bokeh, sampler, model, rgb, p } = run;
  p[0] = clamp((hx + 0.5) * 2, 0.5, src.width - 0.5);
  p[1] = clamp((hy + 0.5) * 2, 0.5, src.height - 0.5);
  run.d0 = sampleDepth(sampler, p[0], p[1]);
  const c0 = signedCoC(model, run.d0);
  gatherLocals(run, c0);
  const radius = Math.min(run.radius, run.maxAbs);
  const blend = clamp(Math.max(Math.abs(c0), -run.minNear), 0, 1);
  if (radius < 0.5) {
    sampleRGBA(src, p[0], p[1], rgb);
  } else {
    gatherColor(run, c0, radius);
  }
  bokeh.data[hy * bokeh.width + hx] = packPixel(
    clampByte(Math.round(rgb[0]!)),
    clampByte(Math.round(rgb[1]!)),
    clampByte(Math.round(rgb[2]!)),
    clampByte(Math.round(blend * 255)),
  );
}

function compositePixel(run: CompositeRun, x: number, y: number): number {
  const qx = x + 0.5;
  const qy = y + 0.5;
  const { src, bokeh, sharp, soft } = run;
  sampleRGBA(src, qx, qy, sharp);
  sampleRGBA(bokeh, (qx * bokeh.width) / src.width, (qy * bokeh.height) / src.height, soft);
  const alpha = soft[3]! / 255;
  return packPixel(
    clampByte(Math.round(sharp[0]! + (soft[0]! - sharp[0]!) * alpha)),
    clampByte(Math.round(sharp[1]! + (soft[1]! - sharp[1]!) * alpha)),
    clampByte(Math.round(sharp[2]! + (soft[2]! - sharp[2]!) * alpha)),
    255,
  );
}

function runDof(dof: DofPlan, src: PixelImage, bokeh: PixelImage, dst: Uint32Array): void {
  const sampler = depthSampler(dof.depth, src.width, src.height);
  const run: GatherRun = {
    src,
    bokeh,
    sampler,
    model: dof.model,
    radius: dof.radius,
    pattern: bokehPattern(),
    dirs: dofLocalDirs(),
    rgb: new Float32Array(4),
    p: [0, 0],
    d0: 0,
    maxAbs: 0,
    minNear: 0,
  };
  for (let hy = 0; hy < bokeh.height; hy++) {
    for (let hx = 0; hx < bokeh.width; hx++) {
      gatherPixel(run, hx, hy);
    }
  }
  const composite: CompositeRun = {
    src,
    bokeh,
    sharp: new Float32Array(4),
    soft: new Float32Array(4),
  };
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      dst[y * src.width + x] = compositePixel(composite, x, y);
    }
  }
}

function alignedPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Uint32Array | undefined {
  const count = width * height;
  if (data.byteOffset % 4 === 0 && data.byteLength >= count * 4) {
    return new Uint32Array(data.buffer, data.byteOffset, count);
  }
  return undefined;
}

function canvasCovers(frame: Frame): boolean {
  const canvas = frame.ctx.canvas as { width?: number; height?: number };
  return (canvas.width ?? 0) >= frame.width && (canvas.height ?? 0) >= frame.height;
}

export function filmOpticsNeeded(request: FilmFrame, scale: number): boolean {
  return (
    dofPlanOf(request, scale) !== undefined ||
    shutterPlanFor(request.shutter, request.motion) !== undefined
  );
}

interface OpticsJob {
  frame: Frame;
  request: FilmFrame;
  dof?: DofPlan;
  shutter?: ShutterPlan;
}

function opticsJob(frame: Frame, request: FilmFrame): OpticsJob | undefined {
  if (!canvasCovers(frame)) {
    return undefined;
  }
  reset(frame.ctx);
  const dof = dofPlanOf(request, frame.height / 1080);
  const shutter = shutterPlanFor(request.shutter, request.motion);
  if (!dof && !shutter) {
    return undefined;
  }
  return { frame, request, dof, shutter };
}

function opticsResult(job: OpticsJob, data: Uint8ClampedArray): Uint32Array | undefined {
  const { frame, request, dof, shutter } = job;
  const pixels = alignedPixels(data, frame.width, frame.height);
  if (!pixels) {
    return undefined;
  }
  const buffers = opticsFor(frame.width, frame.height);
  let result: Uint32Array = pixels;
  if (shutter) {
    const source: PixelImage = { data: pixels, width: frame.width, height: frame.height };
    runShutter(shutter, source, buffers.work, request.depth);
    result = buffers.work;
  }
  if (dof) {
    const source: PixelImage = { data: result, width: frame.width, height: frame.height };
    const bokeh: PixelImage = {
      data: buffers.bokeh,
      width: buffers.halfWidth,
      height: buffers.halfHeight,
    };
    runDof(dof, source, bokeh, buffers.out);
    result = buffers.out;
  }
  return result;
}

export function drawFilmOptics(frame: Frame, request: FilmFrame): void {
  const job = opticsJob(frame, request);
  if (!job) {
    return;
  }
  const ctx = frame.ctx;
  if (typeof ctx.getImageData !== 'function' || typeof ctx.putImageData !== 'function') {
    return;
  }
  const image = ctx.getImageData(0, 0, frame.width, frame.height);
  if (!image || !image.data) {
    return;
  }
  const result = opticsResult(job, image.data);
  if (!result) {
    return;
  }
  const bytes = new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
  image.data.set(bytes);
  ctx.putImageData(image, 0, 0);
}

function glowActive(look: FilmLook): boolean {
  return look.bloomIntensity > 0 || look.halationIntensity > 0 || look.diffusion > 0.0005;
}

function glowWeight(value: number, threshold: number): number {
  if (!(value > threshold)) {
    return 0;
  }
  const t = (value - threshold) / Math.max(1e-6, 1 - threshold);
  return t * t;
}

function paintGlow(source: Uint8ClampedArray, target: Uint8ClampedArray, look: FilmLook): void {
  const bloom = look.bloomIntensity * BLOOM_GAIN;
  const halo = look.halationIntensity * HALATION_GAIN;
  const diffuse = look.diffusion;
  for (let i = 0; i < source.length; i += 4) {
    const r = source[i]!;
    const g = source[i + 1]!;
    const b = source[i + 2]!;
    const peak = Math.max(r, g, b) / 255;
    const bloomW = glowWeight(peak, look.bloomThreshold) * bloom;
    const haloW = glowWeight(peak, look.halationThreshold) * halo;
    target[i] = Math.min(255, r * (bloomW + diffuse) + 255 * haloW);
    target[i + 1] = Math.min(255, g * (bloomW + diffuse) + 104 * haloW);
    target[i + 2] = Math.min(255, b * (bloomW + diffuse) + 52 * haloW);
    target[i + 3] = 255;
  }
}

interface AxisWeights {
  low: Int16Array;
  high: Int16Array;
  weight: Uint16Array;
}

function axisWeights(dstSize: number, srcSize: number): AxisWeights {
  const low = new Int16Array(dstSize);
  const high = new Int16Array(dstSize);
  const weight = new Uint16Array(dstSize);
  for (let d = 0; d < dstSize; d++) {
    const f = ((d + 0.5) * srcSize) / dstSize - 0.5;
    let a = Math.floor(f);
    let frac = f - a;
    if (a < 0) {
      a = 0;
      frac = 0;
    } else if (a >= srcSize - 1) {
      a = srcSize - 1;
      frac = 0;
    }
    low[d] = a;
    high[d] = a + 1 < srcSize ? a + 1 : a;
    weight[d] = Math.round(frac * WEIGHT_UNIT);
  }
  return { low, high, weight };
}

interface GlowGeometry {
  sw: number;
  sh: number;
  mw: number;
  mh: number;
  downX: AxisWeights;
  downY: AxisWeights;
  upX: AxisWeights;
  upY: AxisWeights;
}

interface SizeBuffers {
  tmp: Uint32Array;
  tmp2: Uint32Array;
  mid: Uint32Array;
  zeroMid: Uint32Array;
  glowSource: Uint8ClampedArray;
  glowPainted: Uint8ClampedArray;
  geometry: GlowGeometry;
}

function glowGeometry(width: number, height: number): GlowGeometry {
  const sw = Math.max(GLOW_MIN, Math.ceil(width / GLOW_DIVISOR));
  const sh = Math.max(GLOW_MIN, Math.ceil(height / GLOW_DIVISOR));
  const mw = Math.max(GLOW_MID_MIN, Math.ceil(width / 2));
  const mh = Math.max(GLOW_MID_MIN, Math.ceil(height / 2));
  return {
    sw,
    sh,
    mw,
    mh,
    downX: axisWeights(sw, width),
    downY: axisWeights(sh, height),
    upX: axisWeights(mw, sw),
    upY: axisWeights(mh, sh),
  };
}

function buffersFor(width: number, height: number): SizeBuffers {
  const key = `${platformEpoch()}:${width}x${height}`;
  const hit = buffersCache.get(key);
  if (hit) {
    return hit;
  }
  const geometry = glowGeometry(width, height);
  const midSize = geometry.mw * geometry.mh;
  const smallSize = geometry.sw * geometry.sh * 4;
  const created: SizeBuffers = {
    tmp: new Uint32Array(width * height),
    tmp2: new Uint32Array(width * height),
    mid: new Uint32Array(midSize),
    zeroMid: new Uint32Array(midSize),
    glowSource: new Uint8ClampedArray(smallSize),
    glowPainted: new Uint8ClampedArray(smallSize),
    geometry,
  };
  buffersCache.set(key, created);
  evict(buffersCache, MAX_BUFFERS);
  return created;
}

interface GlowDownOptions {
  source: Uint32Array;
  target: Uint8ClampedArray;
  width: number;
  geometry: GlowGeometry;
}

function downscaleGlow(options: GlowDownOptions): void {
  const { source, target, width, geometry } = options;
  const { sw, sh, downX, downY } = geometry;
  for (let y = 0; y < sh; y++) {
    const row0 = downY.low[y]! * width;
    const row1 = downY.high[y]! * width;
    const wy = downY.weight[y]!;
    const wy0 = WEIGHT_UNIT - wy;
    for (let x = 0; x < sw; x++) {
      const x0 = downX.low[x]!;
      const x1 = downX.high[x]!;
      const wx = downX.weight[x]!;
      const wx0 = WEIGHT_UNIT - wx;
      const w00 = wx0 * wy0;
      const w10 = wx * wy0;
      const w01 = wx0 * wy;
      const w11 = wx * wy;
      const p00 = source[row0 + x0]!;
      const p10 = source[row0 + x1]!;
      const p01 = source[row1 + x0]!;
      const p11 = source[row1 + x1]!;
      const o = (y * sw + x) * 4;
      for (let c = 0; c < 3; c++) {
        const shift = c * 8;
        const sum =
          ((p00 >> shift) & 255) * w00 +
          ((p10 >> shift) & 255) * w10 +
          ((p01 >> shift) & 255) * w01 +
          ((p11 >> shift) & 255) * w11;
        target[o + c] = sum >> 16;
      }
      target[o + 3] = 255;
    }
  }
}

interface GlowUpOptions {
  source: Uint8ClampedArray;
  target: Uint32Array;
  geometry: GlowGeometry;
}

function upsampleGlow(options: GlowUpOptions): void {
  const { source, target, geometry } = options;
  const { sw, mw, mh, upX, upY } = geometry;
  for (let y = 0; y < mh; y++) {
    const row0 = upY.low[y]! * sw;
    const row1 = upY.high[y]! * sw;
    const wy = upY.weight[y]!;
    const wy0 = WEIGHT_UNIT - wy;
    for (let x = 0; x < mw; x++) {
      const x0 = upX.low[x]!;
      const x1 = upX.high[x]!;
      const wx = upX.weight[x]!;
      const wx0 = WEIGHT_UNIT - wx;
      const w00 = wx0 * wy0;
      const w10 = wx * wy0;
      const w01 = wx0 * wy;
      const w11 = wx * wy;
      const i00 = (row0 + x0) * 4;
      const i10 = (row0 + x1) * 4;
      const i01 = (row1 + x0) * 4;
      const i11 = (row1 + x1) * 4;
      const r =
        (source[i00]! * w00 + source[i10]! * w10 + source[i01]! * w01 + source[i11]! * w11) >> 16;
      const g =
        (source[i00 + 1]! * w00 +
          source[i10 + 1]! * w10 +
          source[i01 + 1]! * w01 +
          source[i11 + 1]! * w11) >>
        16;
      const b =
        (source[i00 + 2]! * w00 +
          source[i10 + 2]! * w10 +
          source[i01 + 2]! * w01 +
          source[i11 + 2]! * w11) >>
        16;
      target[y * mw + x] = 0xff000000 | (b << 16) | (g << 8) | r;
    }
  }
}

function renderGlow(
  source: Uint32Array,
  width: number,
  look: FilmLook,
  buffers: SizeBuffers,
): void {
  const geometry = buffers.geometry;
  downscaleGlow({ source, target: buffers.glowSource, width, geometry });
  paintGlow(buffers.glowSource, buffers.glowPainted, look);
  upsampleGlow({ source: buffers.glowPainted, target: buffers.mid, geometry });
}

function clampInt(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

interface MapOptions {
  size: Size;
  distortion: number;
  safe: boolean;
}

function barrelIndex(x: number, y: number, size: Size, k1: number): number {
  const u = (x / size.width) * 2 - 1;
  const v = (y / size.height) * 2 - 1;
  const factor = 1 + k1 * (u * u + v * v);
  const sx = Math.max(0, Math.min(size.width - 1, Math.floor(((u * factor + 1) / 2) * size.width)));
  const sy = Math.max(
    0,
    Math.min(size.height - 1, Math.floor(((v * factor + 1) / 2) * size.height)),
  );
  return sy * size.width + sx;
}

function buildMap(options: MapOptions): Int32Array {
  const { size, distortion, safe } = options;
  const map = new Int32Array(size.width * size.height);
  const maxX = safe ? Math.max(0, size.width - 3) : size.width - 1;
  const minX = safe ? Math.min(1, maxX) : 0;
  const maxY = safe ? Math.max(0, size.height - 2) : size.height - 1;
  const minY = safe ? Math.min(1, maxY) : 0;
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const source = distortion === 0 ? y * size.width + x : barrelIndex(x, y, size, distortion);
      const sy = clampInt(Math.floor(source / size.width), minY, maxY);
      const sx = clampInt(source - Math.floor(source / size.width) * size.width, minX, maxX);
      map[y * size.width + x] = sy * size.width + sx;
    }
  }
  return map;
}

function cornerWeight(r2: number): number {
  return r2 > 0.3 ? Math.round(Math.min(1, (r2 - 0.3) * 2.4) * 255) : 0;
}

function effectiveWeight(blend: number, shift: number): number {
  return clampInt(blend + (((256 - blend) * shift) >> 8), 0, 255);
}

interface WeightsOptions {
  size: Size;
  look: FilmLook;
  scale: number;
}

interface Weights {
  wR: Uint8Array;
  wG: Uint8Array;
  wB: Uint8Array;
}

function chromaticShifts(size: Size, look: FilmLook, scale: number): Int16Array | undefined {
  if (!(look.chromaticAberration * scale > 0.01)) {
    return undefined;
  }
  const halfDiag = Math.hypot(size.width / 2, size.height / 2);
  const shifts = new Int16Array(size.width);
  for (let x = 0; x < size.width; x++) {
    const u = (x - size.width / 2) / halfDiag;
    shifts[x] = Math.round(look.chromaticAberration * scale * u * 256);
  }
  return shifts;
}

interface FillWeightsOptions {
  size: Size;
  weights: Weights;
  soft: number;
  corner: boolean;
  shifts?: Int16Array;
}

function fillWeights(options: FillWeightsOptions): void {
  const { size, weights, soft, corner, shifts } = options;
  const { wR, wG, wB } = weights;
  const halfDiag = Math.hypot(size.width / 2, size.height / 2);
  for (let y = 0; y < size.height; y++) {
    const dy = (y - size.height / 2) / halfDiag;
    for (let x = 0; x < size.width; x++) {
      const dx = (x - size.width / 2) / halfDiag;
      const edge = corner ? cornerWeight(dx * dx + dy * dy) : 0;
      const blend = edge > soft ? edge : soft;
      const shift = shifts ? shifts[x]! : 0;
      const index = y * size.width + x;
      wG[index] = blend;
      wR[index] = effectiveWeight(blend, shift);
      wB[index] = effectiveWeight(blend, -shift);
    }
  }
}

function buildWeights(options: WeightsOptions): Weights | undefined {
  const { size, look, scale } = options;
  const soft = softOffset(look, scale) > 0 ? 128 : 0;
  const corner = look.cornerSoftness * scale > 0.01;
  const shifts = chromaticShifts(size, look, scale);
  if (!corner && soft === 0 && shifts === undefined) {
    return undefined;
  }
  const length = size.width * size.height;
  const weights = {
    wR: new Uint8Array(length),
    wG: new Uint8Array(length),
    wB: new Uint8Array(length),
  };
  fillWeights({ size, weights, soft, corner, shifts });
  return weights;
}

interface SpatialTables {
  keep257: Uint16Array;
  add: Uint32Array;
}

function buildSpatial(size: Size, look: FilmLook): SpatialTables {
  const length = size.width * size.height;
  const keep257 = new Uint16Array(length);
  const add = new Uint32Array(length);
  const lift = Math.max(0, look.toeLift);
  if (!(look.vignette > 0) && !(lift > 0)) {
    keep257.fill(65535);
    return { keep257, add };
  }
  const wr = 1;
  const wg = Math.max(0, 1 - 0.28 * look.toeWarmth - 0.25 * look.printWarmth);
  const wb = Math.max(0, 1 - 0.55 * look.toeWarmth - 0.7 * look.printWarmth);
  const halfW = size.width / 2;
  const halfH = size.height / 2;
  const diagonal = halfW * halfW + halfH * halfH;
  for (let y = 0; y < size.height; y++) {
    const dy = (y - halfH) * (y - halfH);
    for (let x = 0; x < size.width; x++) {
      const dx = (x - halfW) * (x - halfW);
      const falloff = Math.min(1, (dx + dy) / diagonal);
      const vignette = Math.max(0, Math.min(1, look.vignette * falloff * falloff));
      const alpha = Math.min(1, vignette + lift);
      const ratio = alpha > 1e-5 ? Math.min(1, lift / alpha) : 0;
      const a8 = Math.round(alpha * 255);
      const addR = Math.round((Math.round(255 * wr * ratio) * a8) / 255);
      const addG = Math.round((Math.round(255 * wg * ratio) * a8) / 255);
      const addB = Math.round((Math.round(255 * wb * ratio) * a8) / 255);
      const index = y * size.width + x;
      keep257[index] = (255 - a8) * 257;
      add[index] = (addB << 16) | (addG << 8) | addR;
    }
  }
  return { keep257, add };
}

function analyticContrast(amount: number): Uint8Array {
  const lut = new Uint8Array(512);
  const alpha = Math.min(1, amount);
  const a8 = Math.round(alpha * 255);
  for (let d = 0; d < 256; d++) {
    const dn = d / 255;
    const ov = dn < 0.5 ? 2 * dn * dn : 1 - 2 * (1 - dn) * (1 - dn);
    lut[d] = Math.round((d * (255 - a8) + Math.round(ov * 255) * a8) / 255);
  }
  return lut;
}

function identityContrast(): Uint8Array {
  const lut = new Uint8Array(512);
  for (let i = 0; i < 256; i++) {
    lut[i] = i;
  }
  return lut;
}

function probeContrast(amount: number, lut: Uint8Array): boolean {
  const surf = createOffscreenSurface(256, 1);
  if (
    !surf ||
    typeof surf.ctx.createImageData !== 'function' ||
    typeof surf.ctx.getImageData !== 'function'
  ) {
    return false;
  }
  const ctx = surf.ctx;
  reset(ctx);
  const image = ctx.createImageData(256, 1);
  for (let x = 0; x < 256; x++) {
    image.data[x * 4] = x;
    image.data[x * 4 + 1] = x;
    image.data[x * 4 + 2] = x;
    image.data[x * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = Math.min(1, amount);
  ctx.drawImage(surf.canvas, 0, 0);
  reset(ctx);
  const out = ctx.getImageData(0, 0, 256, 1);
  if (!out || !out.data) {
    return false;
  }
  for (let x = 0; x < 256; x++) {
    lut[x] = out.data[x * 4]!;
  }
  return true;
}

function buildContrast(amount: number): Uint8Array {
  const active = amount > 0.004;
  const lut = active ? analyticContrast(amount) : identityContrast();
  if (active) {
    probeContrast(amount, lut);
  }
  for (let i = 256; i < 512; i++) {
    lut[i] = lut[255]!;
  }
  return lut;
}

function zeroWeights(size: Size): Weights {
  const length = size.width * size.height;
  return { wR: new Uint8Array(length), wG: new Uint8Array(length), wB: new Uint8Array(length) };
}

type ResampleMode = 'identity' | 'nearest' | 'bilinear';

interface GradeTables {
  width: number;
  height: number;
  mode: ResampleMode;
  map?: Int32Array;
  weights?: Weights;
  spatial: SpatialTables;
  contrast: Uint8Array;
  glow: boolean;
}

function tableKey(size: Size, look: FilmLook, scale: number): string {
  return [
    platformEpoch(),
    size.width,
    size.height,
    scale,
    look.distortion,
    look.chromaticAberration,
    look.cornerSoftness,
    look.mtfSoftness,
    look.gateWeave,
    look.vignette,
    look.toeLift,
    look.toeWarmth,
    look.printWarmth,
    look.logContrast,
    look.bloomIntensity,
    look.halationIntensity,
    look.diffusion,
  ].join('|');
}

interface ResamplePlan {
  mode: ResampleMode;
  map?: Int32Array;
  weights?: Weights;
}

function resamplePlan(size: Size, look: FilmLook, scale: number): ResamplePlan {
  const weave = look.gateWeave * scale > 0.0001;
  const weights = buildWeights({ size, look, scale });
  const distortion = Math.abs(look.distortion) > 1e-6;
  const bilinear = weave || weights !== undefined;
  if (bilinear) {
    const map = buildMap({ size, distortion: distortion ? look.distortion : 0, safe: true });
    return { mode: 'bilinear', map, weights: weights ?? zeroWeights(size) };
  }
  if (distortion) {
    return { mode: 'nearest', map: buildMap({ size, distortion: look.distortion, safe: false }) };
  }
  return { mode: 'identity' };
}

function gradeTables(size: Size, look: FilmLook, scale: number): GradeTables {
  const key = tableKey(size, look, scale);
  const hit = tablesCache.get(key);
  if (hit) {
    return hit;
  }
  const plan = resamplePlan(size, look, scale);
  const tables: GradeTables = {
    width: size.width,
    height: size.height,
    mode: plan.mode,
    map: plan.map,
    weights: plan.weights,
    spatial: buildSpatial(size, look),
    contrast: buildContrast(look.logContrast - 1),
    glow: glowActive(look),
  };
  tablesCache.set(key, tables);
  evict(tablesCache, MAX_TABLES);
  return tables;
}

interface ResampleOptions {
  source: Uint32Array;
  target: Uint32Array;
  tables: GradeTables;
  width: number;
  height: number;
  weaveX: number;
}

function resampleNearest(source: Uint32Array, target: Uint32Array, map: Int32Array): void {
  for (let i = 0; i < map.length; i++) {
    target[i] = source[map[i]!]!;
  }
}

interface VerticalWeaveOptions {
  source: Uint32Array;
  target: Uint32Array;
  width: number;
  height: number;
  weaveY: number;
}

function verticalWeave(options: VerticalWeaveOptions): void {
  const { source, target, width, height, weaveY } = options;
  const v = -weaveY;
  const vwrap = v >> 8;
  const vw = v & 255;
  for (let y = 0; y < height; y++) {
    let row0 = y + vwrap;
    let row1 = row0 + 1;
    if (row0 < 0) {
      row0 = 0;
      row1 = 0;
    } else if (row1 >= height) {
      row0 = height - 1;
      row1 = height - 1;
    }
    const base0 = row0 * width;
    const base1 = row1 * width;
    const out = y * width;
    for (let x = 0; x < width; x++) {
      const p0 = source[base0 + x]!;
      const p1 = source[base1 + x]!;
      const r = mix(p0 & 255, p1 & 255, vw);
      const g = mix((p0 >> 8) & 255, (p1 >> 8) & 255, vw);
      const b = mix((p0 >> 16) & 255, (p1 >> 16) & 255, vw);
      target[out + x] = 0xff000000 | (b << 16) | (g << 8) | r;
    }
  }
}

function mix(a: number, b: number, weight: number): number {
  return a + (((b - a) * weight) >> 8);
}

function resampleBilinear(options: ResampleOptions): void {
  const { source, target, tables, width, height, weaveX } = options;
  const map = tables.map!;
  const { wR, wG, wB } = tables.weights!;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const index = row + x;
      const base = map[index]!;
      const hG = wG[index]! - weaveX;
      const hR = wR[index]! - weaveX;
      const hB = wB[index]! - weaveX;
      const iG = base + (hG >> 8);
      const iR = base + (hR >> 8);
      const iB = base + (hB >> 8);
      const pG0 = source[iG]!;
      const pG1 = source[iG + 1]!;
      const pR0 = source[iR]!;
      const pR1 = source[iR + 1]!;
      const pB0 = source[iB]!;
      const pB1 = source[iB + 1]!;
      const r = mix(pR0 & 255, pR1 & 255, hR & 255);
      const g = mix((pG0 >> 8) & 255, (pG1 >> 8) & 255, hG & 255);
      const b = mix((pB0 >> 16) & 255, (pB1 >> 16) & 255, hB & 255);
      target[index] = 0xff000000 | (b << 16) | (g << 8) | r;
    }
  }
}

interface PostConfig {
  source: Uint32Array;
  target: Uint8ClampedArray;
  width: number;
  height: number;
  mid: Uint32Array;
  midWidth: number;
  contrast: Uint8Array;
  keep257: Uint16Array;
  add: Uint32Array;
  sat: number;
  grain: number;
  chroma: number;
  flicker: number;
}

function flickerDelta(look: FilmLook, seed: number): number {
  if (!(look.exposureFlicker > 0.0001)) {
    return 0;
  }
  return look.exposureFlicker * (noise(seed, 3) * 2 - 1);
}

function postLoop(config: PostConfig, state: { rand: number }): void {
  const { source, target, width, height, mid, midWidth, contrast, keep257, add, sat } = config;
  const { grain, chroma, flicker } = config;
  let rand = state.rand;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const glowRow = (y >> 1) * midWidth;
    for (let x = 0; x < width; x++) {
      const index = row + x;
      const p = source[index]!;
      let r = p & 255,
        g = (p >> 8) & 255,
        b = (p >> 16) & 255;
      const luma = (r * 54 + g * 183 + b * 19) >> 8;
      r += ((luma - r) * sat) >> 8;
      g += ((luma - g) * sat) >> 8;
      b += ((luma - b) * sat) >> 8;
      const glow = mid[glowRow + (x >> 1)]!;
      r = contrast[r + (glow & 255)]!;
      g = contrast[g + ((glow >> 8) & 255)]!;
      b = contrast[b + ((glow >> 16) & 255)]!;
      const keep = keep257[index]!;
      const sp = add[index]!;
      r = ((r * keep + WEIGHT_ROUND) >> 16) + (sp & 255);
      g = ((g * keep + WEIGHT_ROUND) >> 16) + ((sp >> 8) & 255);
      b = ((b * keep + WEIGHT_ROUND) >> 16) + ((sp >> 16) & 255);
      rand = (Math.imul(rand, 1664525) + 1013904223) | 0;
      const n = (((rand >>> 24) - 128) * grain) >> 15;
      const c = ((((rand >>> 16) & 255) - 128) * chroma) >> 15;
      const o = index * 4;
      target[o] = r + n + c + flicker;
      target[o + 1] = g + n - (c >> 1) + flicker;
      target[o + 2] = b + n - c + flicker;
      target[o + 3] = 255;
    }
  }
  state.rand = rand;
}

function lookActive(look: FilmLook): boolean {
  const active =
    look.bloomIntensity +
    look.halationIntensity +
    look.diffusion +
    Math.abs(look.chromaticAberration) +
    look.vignette +
    look.grain +
    look.mtfSoftness +
    look.cornerSoftness +
    Math.abs(look.distortion) * 100 +
    Math.max(0, look.toeLift) +
    Math.max(0, look.subtractiveSat) +
    Math.abs(look.printWarmth) +
    Math.abs(look.toeWarmth) +
    Math.max(0, look.gateWeave) +
    Math.abs(look.exposureFlicker) +
    Math.max(0, look.logContrast - 1);
  return active > 1e-6;
}

type PixelBytes = Uint8Array | Uint8ClampedArray;

function aligned(data: PixelBytes, width: number, height: number): boolean {
  return data.byteOffset % 4 === 0 && data.length >= width * height * 4;
}

interface ResampleFrameOptions {
  src: Uint32Array;
  tables: GradeTables;
  buffers: SizeBuffers;
  width: number;
  height: number;
  weaveX: number;
  weaveY: number;
}

function resampleFrame(options: ResampleFrameOptions): Uint32Array {
  const { src, tables, buffers, width, height, weaveX, weaveY } = options;
  if (tables.mode === 'bilinear') {
    let source = src;
    if (weaveY !== 0) {
      verticalWeave({ source: src, target: buffers.tmp2, width, height, weaveY });
      source = buffers.tmp2;
    }
    resampleBilinear({ source, target: buffers.tmp, tables, width, height, weaveX });
    return buffers.tmp;
  }
  if (tables.mode === 'nearest') {
    resampleNearest(src, buffers.tmp, tables.map!);
    return buffers.tmp;
  }
  return src;
}

interface PostOptions {
  request: FilmFrame;
  look: FilmLook;
  tables: GradeTables;
  buffers: SizeBuffers;
  pixels: Uint32Array;
  target: Uint8ClampedArray;
  width: number;
  height: number;
}

function postConfig(options: PostOptions): PostConfig {
  const { request, look, tables, buffers, pixels, target, width, height } = options;
  const levels = look.grain * GRAIN_GAIN * 128;
  const sat =
    look.subtractiveSat > 0.004 ? Math.min(256, Math.round(look.subtractiveSat * 256)) : 0;
  return {
    source: pixels,
    target,
    width,
    height,
    mid: tables.glow ? buffers.mid : buffers.zeroMid,
    midWidth: buffers.geometry.mw,
    contrast: tables.contrast,
    keep257: tables.spatial.keep257,
    add: tables.spatial.add,
    sat,
    grain: Math.round(levels * 256),
    chroma: Math.round(levels * Math.max(0, look.grainChroma) * 256),
    flicker: Math.round(flickerDelta(look, request.seed) * 255),
  };
}

export interface GradePixelsOptions {
  request: FilmFrame;
  source: PixelBytes;
  target: PixelBytes;
  width: number;
  height: number;
}

export function gradeFilmPixelsTo(options: GradePixelsOptions): void {
  const { request, source, target, width, height } = options;
  const look = request.look;
  if (!lookActive(look) || !aligned(source, width, height) || !aligned(target, width, height)) {
    return;
  }
  const scale = height / 1080;
  const tables = gradeTables({ width, height }, look, scale);
  const buffers = buffersFor(width, height);
  const src = new Uint32Array(source.buffer, source.byteOffset, width * height);
  const dst = new Uint8ClampedArray(target.buffer, target.byteOffset, width * height * 4);
  const weaveX = Math.round((noise(request.seed, 1) * 2 - 1) * look.gateWeave * scale * 256);
  const weaveY = Math.round((noise(request.seed, 2) * 2 - 1) * look.gateWeave * scale * 256);
  if (tables.glow) {
    renderGlow(src, width, look, buffers);
  }
  const pixels = resampleFrame({ src, tables, buffers, width, height, weaveX, weaveY });
  const config = postConfig({ request, look, tables, buffers, pixels, target: dst, width, height });
  postLoop(config, { rand: (request.seed * 2654435761 + 12345) | 0 });
}

export function gradeFilmPixels(
  request: FilmFrame,
  data: Uint8ClampedArray,
  width: number,
  height: number,
): void {
  gradeFilmPixelsTo({ request, source: data, target: data, width, height });
}

export function drawFilmLook(frame: Frame, request: FilmFrame): void {
  drawFilmOptics(frame, request);
  const ctx = frame.ctx;
  if (typeof ctx.getImageData !== 'function' || typeof ctx.putImageData !== 'function') {
    return;
  }
  const image = ctx.getImageData(0, 0, frame.width, frame.height);
  if (!image || !image.data) {
    return;
  }
  gradeFilmPixels(request, image.data, frame.width, frame.height);
  ctx.putImageData(image, 0, 0);
}
