/** @layout Fast depth-of-field bokeh compositing for the 3D camera */

import {
  type Camera3D,
  cameraTargetDepth,
  depthToLocation,
  groundDepthField,
} from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import type { LonLat, LonLatBounds } from '../map/projection.ts';

export interface BokehFocusLocation {
  lon: number;
  lat: number;
  elevation?: number;
}

export interface BokehFocusBounds {
  bounds: LonLatBounds;
  margin?: number;
}

export type BokehFocus = number | LonLat | BokehFocusLocation | BokehFocusBounds | LonLatBounds;

export interface DepthBand {
  focus: number;
  near: number;
  far: number;
}

export interface BokehOptions {
  camera?: Camera3D;
  focus?: BokehFocus;
  range?: number | [near: number, far: number];
  falloff?: number;
  maxBlur?: number;
  levels?: number;
  maskScale?: number;
  alpha?: number;
}

export interface DepthBlurSettings {
  focus: number;
  nearRange: number;
  farRange: number;
  falloff: number;
}

interface BokehScratch {
  width: number;
  height: number;
  maskWidth: number;
  maskHeight: number;
  scene: OffscreenSurface;
  composite: OffscreenSurface;
  mask: OffscreenSurface;
  maskImage: ImageData;
  levels: Map<string, OffscreenSurface>;
}

interface SurfaceSize {
  width: number;
  height: number;
}

interface Plan {
  levels: number;
  amounts: Float32Array;
  maxAmount: number;
}

const MAX_LEVELS = 5;

let scratch: BokehScratch | undefined;

function dims(width: number, height: number, maskScale: number) {
  return {
    maskWidth: Math.max(1, Math.round(width * maskScale)),
    maskHeight: Math.max(1, Math.round(height * maskScale)),
  };
}

function createScratch(
  width: number,
  height: number,
  maskWidth: number,
  maskHeight: number,
): BokehScratch | undefined {
  const scene = createOffscreenSurface(width, height);
  const composite = createOffscreenSurface(Math.ceil(width / 4), Math.ceil(height / 4));
  const mask = createOffscreenSurface(maskWidth, maskHeight);
  if (!scene || !composite || !mask) {
    return undefined;
  }
  return {
    width,
    height,
    maskWidth,
    maskHeight,
    scene,
    composite,
    mask,
    maskImage: mask.ctx.createImageData(maskWidth, maskHeight),
    levels: new Map(),
  };
}

function getScratch(
  width: number,
  height: number,
  maskWidth: number,
  maskHeight: number,
): BokehScratch | undefined {
  if (
    scratch &&
    scratch.width === width &&
    scratch.height === height &&
    scratch.maskWidth === maskWidth &&
    scratch.maskHeight === maskHeight
  ) {
    return scratch;
  }
  scratch = createScratch(width, height, maskWidth, maskHeight);
  return scratch;
}

function getBlurSurface(
  target: BokehScratch,
  width: number,
  height: number,
): OffscreenSurface | undefined {
  const key = `${width}x${height}`;
  const cached = target.levels.get(key);
  if (cached) {
    return cached;
  }
  const created = createOffscreenSurface(width, height);
  if (!created) {
    return undefined;
  }
  if (target.levels.size >= MAX_LEVELS * 2) {
    target.levels.clear();
  }
  target.levels.set(key, created);
  return created;
}

export function boundsDepthBand(
  bounds: LonLatBounds,
  camera: Camera3D,
  viewport: SurfaceSize,
  margin = 0.1,
): DepthBand | undefined {
  const center: LonLat = [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2];
  const focus = depthToLocation(center, camera, viewport, 0);
  if (!Number.isFinite(focus)) {
    return undefined;
  }
  const corners: LonLat[] = [
    [bounds.west, bounds.south],
    [bounds.east, bounds.south],
    [bounds.east, bounds.north],
    [bounds.west, bounds.north],
  ];
  const depths = corners.map((corner) => depthToLocation(corner, camera, viewport, 0));
  if (depths.some((depth) => !Number.isFinite(depth))) {
    return undefined;
  }
  const pad = Math.max(0, margin) * focus;
  return {
    focus,
    near: Math.min(focus, ...depths) - pad,
    far: Math.max(focus, ...depths) + pad,
  };
}

interface ResolvedFocus {
  focus: number;
  range?: [number, number];
}

function boundsFocus(
  bounds: LonLatBounds,
  margin: number | undefined,
  camera: Camera3D,
  viewport: SurfaceSize,
): ResolvedFocus {
  const band = boundsDepthBand(bounds, camera, viewport, margin);
  if (!band) {
    return { focus: cameraTargetDepth(camera, viewport) };
  }
  return { focus: band.focus, range: [band.focus - band.near, band.far - band.focus] };
}

function resolveFocus(
  focus: BokehFocus | undefined,
  camera: Camera3D,
  viewport: SurfaceSize,
): ResolvedFocus {
  if (focus === undefined) {
    return { focus: cameraTargetDepth(camera, viewport) };
  }
  if (typeof focus === 'number') {
    return { focus: Math.max(1e-6, focus) };
  }
  if (Array.isArray(focus)) {
    return { focus: depthToLocation(focus, camera, viewport, 0) };
  }
  if ('bounds' in focus) {
    return boundsFocus(focus.bounds, focus.margin, camera, viewport);
  }
  if ('west' in focus) {
    return boundsFocus(focus, undefined, camera, viewport);
  }
  return { focus: depthToLocation([focus.lon, focus.lat], camera, viewport, focus.elevation ?? 0) };
}

export function resolveDepthBlurSettings(
  focus: number,
  range?: number | [number, number],
  falloff?: number,
): DepthBlurSettings {
  const symmetric = typeof range === 'number' ? range : undefined;
  const nearRange = Array.isArray(range) ? range[0] : (symmetric ?? focus * 0.15);
  const farRange = Array.isArray(range) ? range[1] : (symmetric ?? focus * 0.25);
  return {
    focus,
    nearRange: Math.max(0, nearRange),
    farRange: Math.max(0, farRange),
    falloff: falloff ?? Math.max(1e-6, focus * 0.6),
  };
}

export function depthBlurAmount(depthMetres: number, settings: DepthBlurSettings): number {
  if (Number.isNaN(depthMetres)) {
    return 0;
  }
  if (!Number.isFinite(depthMetres)) {
    return depthMetres > 0 ? 1 : 0;
  }
  const { focus, nearRange, farRange, falloff } = settings;
  const nearEdge = focus - nearRange;
  const farEdge = focus + farRange;
  let excess = 0;
  if (depthMetres < nearEdge) {
    excess = nearEdge - depthMetres;
  } else if (depthMetres > farEdge) {
    excess = depthMetres - farEdge;
  }
  if (excess <= 0) {
    return 0;
  }
  return falloff > 0 ? Math.min(1, excess / falloff) : 1;
}

export function depthBlurWeight(amount: number, level: number, levels: number): number {
  if (level <= 0 || levels <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, amount * levels - (level - 1)));
}

function resolveLevels(options: BokehOptions): number {
  const maxBlur = options.maxBlur ?? 16;
  if (maxBlur <= 0) {
    return 0;
  }
  const derived = Math.ceil(Math.log2(Math.max(2, maxBlur)));
  const requested = options.levels ?? derived;
  return Math.max(1, Math.min(MAX_LEVELS, Math.floor(requested)));
}

function levelSize(width: number, height: number, level: number): SurfaceSize {
  const factor = 2 ** level;
  return {
    width: Math.max(1, Math.ceil(width / factor)),
    height: Math.max(1, Math.ceil(height / factor)),
  };
}

function computeBlurAmounts(
  camera: Camera3D,
  frame: Frame,
  settings: DepthBlurSettings,
  mask: SurfaceSize,
): { amounts: Float32Array; maxAmount: number } {
  const field = groundDepthField(camera, frame.size, mask.width, mask.height);
  const amounts = new Float32Array(field.length);
  let maxAmount = 0;
  for (let i = 0; i < field.length; i++) {
    const amount = depthBlurAmount(field[i]!, settings);
    amounts[i] = amount;
    if (amount > maxAmount) {
      maxAmount = amount;
    }
  }
  return { amounts, maxAmount };
}

function writeAmountMask(target: BokehScratch, amounts: Float32Array): void {
  const data = target.maskImage.data;
  for (let i = 0; i < amounts.length; i++) {
    data[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, amounts[i]!)) * 255);
  }
  target.mask.ctx.putImageData(target.maskImage, 0, 0);
}

function resetCanvas(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.clearRect(0, 0, width, height);
  ctx.restore();
}

function renderScene(
  frame: Frame,
  target: BokehScratch,
  camera: Camera3D,
  draw: (scene: Frame) => void,
): void {
  const { ctx } = target.scene;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, frame.width, frame.height);
  const scene = frame.child(target.scene.ctx);
  scene.camera3d = camera;
  draw(scene);
  ctx.restore();
}

interface LevelDraw {
  ctx: CanvasRenderingContext2D;
  source: CanvasImageSource;
  sourceWidth: number;
  sourceHeight: number;
  width: number;
  height: number;
}

function drawDownscaled(level: LevelDraw): void {
  const { ctx, source, sourceWidth, sourceHeight, width, height } = level;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = true;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height);
  ctx.restore();
}

function buildCleanLevels(frame: Frame, target: BokehScratch, levels: number): OffscreenSurface[] {
  const surfaces: OffscreenSurface[] = [];
  let source: CanvasImageSource = target.scene.canvas;
  let sourceWidth = frame.width;
  let sourceHeight = frame.height;
  for (let level = 1; level <= levels; level++) {
    const size = levelSize(frame.width, frame.height, level);
    const surface = getBlurSurface(target, size.width, size.height);
    if (!surface) {
      break;
    }
    drawDownscaled({
      ctx: surface.ctx,
      source,
      sourceWidth,
      sourceHeight,
      width: size.width,
      height: size.height,
    });
    surfaces.push(surface);
    source = surface.canvas;
    sourceWidth = size.width;
    sourceHeight = size.height;
  }
  return surfaces;
}

function applyMaskToSurface(
  target: BokehScratch,
  surface: OffscreenSurface,
  width: number,
  height: number,
): void {
  const { ctx } = surface;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(target.mask.canvas, 0, 0, target.maskWidth, target.maskHeight, 0, 0, width, height);
  ctx.restore();
}

function crossfadeWeight(amount: number, level: number, levels: number): number {
  const span = Math.max(1, levels - 1);
  return Math.max(0, Math.min(1, amount * span - (level - 2)));
}

function writeCrossfadeMask(
  target: BokehScratch,
  amounts: Float32Array,
  level: number,
  levels: number,
): boolean {
  const data = target.maskImage.data;
  let any = false;
  for (let i = 0; i < amounts.length; i++) {
    const weight = crossfadeWeight(amounts[i]!, level, levels);
    if (weight > 0) {
      any = true;
    }
    data[i * 4 + 3] = Math.round(weight * 255);
  }
  if (any) {
    target.mask.ctx.putImageData(target.maskImage, 0, 0);
  }
  return any;
}

function blendLevels(target: BokehScratch, plan: Plan, clean: OffscreenSurface[]): void {
  const composite = target.composite;
  const { ctx } = composite;
  resetCanvas(ctx, ctx.canvas.width, ctx.canvas.height);
  const base = clean[Math.min(1, clean.length - 1)]!;
  ctx.drawImage(base.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
  for (let level = 3; level <= plan.levels && level <= clean.length; level++) {
    if (crossfadeWeight(plan.maxAmount, level, plan.levels) <= 0) {
      continue;
    }
    if (!writeCrossfadeMask(target, plan.amounts, level, plan.levels)) {
      continue;
    }
    const surface = clean[level - 1]!;
    const size = levelSize(target.width, target.height, level);
    applyMaskToSurface(target, surface, size.width, size.height);
    ctx.drawImage(
      surface.canvas,
      0,
      0,
      size.width,
      size.height,
      0,
      0,
      ctx.canvas.width,
      ctx.canvas.height,
    );
  }
}

function applyFinalMask(target: BokehScratch, amounts: Float32Array): void {
  writeAmountMask(target, amounts);
  const composite = target.composite;
  const { ctx } = composite;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    target.mask.canvas,
    0,
    0,
    target.maskWidth,
    target.maskHeight,
    0,
    0,
    ctx.canvas.width,
    ctx.canvas.height,
  );
  ctx.restore();
}

function planBokeh(
  frame: Frame,
  camera: Camera3D,
  options: BokehOptions,
  target: BokehScratch,
): Plan {
  const levels = resolveLevels(options);
  if (levels <= 0) {
    return { levels: 0, amounts: new Float32Array(0), maxAmount: 0 };
  }
  const resolved = resolveFocus(options.focus, camera, frame.size);
  const settings = resolveDepthBlurSettings(
    resolved.focus,
    options.range ?? resolved.range,
    options.falloff,
  );
  const blur = computeBlurAmounts(camera, frame, settings, {
    width: target.maskWidth,
    height: target.maskHeight,
  });
  return { levels, amounts: blur.amounts, maxAmount: blur.maxAmount };
}

function compositeBokeh(frame: Frame, target: BokehScratch, plan: Plan): void {
  const clean = buildCleanLevels(frame, target, plan.levels);
  if (clean.length === 0) {
    return;
  }
  blendLevels(target, plan, clean);
  applyFinalMask(target, plan.amounts);
  const { ctx } = frame;
  const composite = target.composite;
  ctx.drawImage(
    composite.canvas,
    0,
    0,
    composite.ctx.canvas.width,
    composite.ctx.canvas.height,
    0,
    0,
    frame.width,
    frame.height,
  );
}

export function drawBokeh(frame: Frame, options: BokehOptions, draw: (scene: Frame) => void): void {
  const camera = options.camera ?? frame.camera3d;
  const scale = options.maskScale ?? 0.125;
  const maskSize = dims(frame.width, frame.height, scale);
  const target = getScratch(frame.width, frame.height, maskSize.maskWidth, maskSize.maskHeight);
  const plan = target ? planBokeh(frame, camera, options, target) : undefined;
  if (!target || !plan || plan.maxAmount <= 0) {
    drawWithAlpha(frame, options.alpha, draw);
    return;
  }
  renderScene(frame, target, camera, draw);
  const { ctx } = frame;
  ctx.save();
  ctx.globalAlpha *= options.alpha ?? 1;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(target.scene.canvas, 0, 0, frame.width, frame.height);
  compositeBokeh(frame, target, plan);
  ctx.restore();
}

function drawWithAlpha(
  frame: Frame,
  alpha: number | undefined,
  draw: (scene: Frame) => void,
): void {
  const { ctx } = frame;
  ctx.save();
  ctx.globalAlpha *= alpha ?? 1;
  try {
    draw(frame);
  } finally {
    ctx.restore();
  }
}
