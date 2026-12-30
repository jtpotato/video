/** @layout Terrain hillshade rasterisation and world-space terrain layer */

import type { Camera, Size, Vec2 } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface } from '../core/platform.ts';
import {
  attachSources,
  type AttributedSource,
  type AttributionItem,
  isAttributed,
  type SourcedDraw,
} from '../draw/attribution.ts';
import { type BBox, lonLatToWorld } from './projection.ts';

export interface TerrainGrid {
  bbox: BBox;
  cols: number;
  rows: number;
  heights: number[];
  min: number;
  max: number;
}

export type TerrainRgb = readonly [number, number, number];

export interface TerrainLight {
  x: number;
  y: number;
  z: number;
}

export interface HillshadeRaster {
  image: CanvasImageSource;
  at: Vec2;
  size: Size;
}

export interface HillshadeOptions {
  light?: TerrainLight;
  exaggeration?: number;
  smoothPasses?: number;
  seaLevel?: number;
  paper?: TerrainRgb;
  shadow?: TerrainRgb;
  highlight?: TerrainRgb;
  shadowRange?: number;
  highlightRange?: number;
  oversample?: number;
  missingPlatform?: 'warn' | 'silent' | 'throw';
  attribution?: AttributionItem | readonly AttributionItem[];
}

export interface TerrainLayerOptions extends HillshadeOptions {
  alpha?: number | ((frame: Frame) => number);
}

export interface Hillshade extends SourcedDraw {
  readonly baked: boolean;
  get(): HillshadeRaster | undefined;
  draw(frame: Frame, camera?: Camera, alpha?: number): boolean;
  (frame: Frame): void;
  readonly sources: readonly AttributedSource[];
}

interface ResolvedHillshade {
  light: TerrainLight;
  lightLength: number;
  exaggeration: number;
  smoothPasses: number;
  seaLevel: number;
  paper: TerrainRgb;
  shadow: TerrainRgb;
  highlight: TerrainRgb;
  shadowRange: number;
  highlightRange: number;
  oversample: number;
}

interface HillshadeInput {
  grid: TerrainGrid;
  heights: Float64Array;
  cellX: number;
  cellY: number;
  options: ResolvedHillshade;
}

const DEFAULT_LIGHT: TerrainLight = { x: -0.55, y: -0.55, z: 0.63 };
const DEFAULT_PAPER: TerrainRgb = [244, 242, 236];
const DEFAULT_SHADOW: TerrainRgb = [178, 171, 156];
const DEFAULT_HIGHLIGHT: TerrainRgb = [255, 255, 255];
const DEFAULT_EXAGGERATION = 4;
const DEFAULT_SMOOTH_PASSES = 4;
const DEFAULT_SEA_LEVEL = 2;
const DEFAULT_SHADOW_RANGE = 0.5;
const DEFAULT_HIGHLIGHT_RANGE = 0.35;
const METRES_PER_DEGREE_LAT = 110.574;
const KM_PER_DEGREE_LON = 111.32;
const RASTER_ALPHA = 255;
const MISSING_PLATFORM_MESSAGE =
  'Terrain hillshade needs an offscreen canvas: register a canvas platform (registerCanvasPlatform()) in headless hosts';

function withDefault<T>(value: T | undefined, fallback: T): T {
  return value ?? fallback;
}

function resolveHillshade(options: HillshadeOptions): ResolvedHillshade {
  const light = withDefault(options.light, DEFAULT_LIGHT);
  return {
    light,
    lightLength: Math.hypot(light.x, light.y, light.z),
    exaggeration: withDefault(options.exaggeration, DEFAULT_EXAGGERATION),
    smoothPasses: withDefault(options.smoothPasses, DEFAULT_SMOOTH_PASSES),
    seaLevel: withDefault(options.seaLevel, DEFAULT_SEA_LEVEL),
    paper: withDefault(options.paper, DEFAULT_PAPER),
    shadow: withDefault(options.shadow, DEFAULT_SHADOW),
    highlight: withDefault(options.highlight, DEFAULT_HIGHLIGHT),
    shadowRange: withDefault(options.shadowRange, DEFAULT_SHADOW_RANGE),
    highlightRange: withDefault(options.highlightRange, DEFAULT_HIGHLIGHT_RANGE),
    oversample: withDefault(options.oversample, 1),
  };
}

function rasterSize(grid: TerrainGrid, oversample: number): Size {
  return {
    width: Math.max(1, Math.round(grid.cols * oversample)),
    height: Math.max(1, Math.round(grid.rows * oversample)),
  };
}

function boxAverage(heights: Float64Array, grid: TerrainGrid, x: number, y: number): number {
  let sum = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const xx = Math.min(grid.cols - 1, Math.max(0, x + dx));
      const yy = Math.min(grid.rows - 1, Math.max(0, y + dy));
      sum += heights[yy * grid.cols + xx]!;
      count++;
    }
  }
  return sum / count;
}

function smoothedHeights(grid: TerrainGrid, passes: number): Float64Array {
  let heights = Float64Array.from(grid.heights);
  for (let pass = 0; pass < passes; pass++) {
    const next = new Float64Array(heights.length);
    for (let y = 0; y < grid.rows; y++) {
      for (let x = 0; x < grid.cols; x++) {
        next[y * grid.cols + x] = boxAverage(heights, grid, x, y);
      }
    }
    heights = next;
  }
  return heights;
}

function buildInput(grid: TerrainGrid, options: ResolvedHillshade): HillshadeInput {
  const heights = smoothedHeights(grid, options.smoothPasses);
  const midLat = (((grid.bbox[1] + grid.bbox[3]) / 2) * Math.PI) / 180;
  const cellX = ((grid.bbox[2] - grid.bbox[0]) * KM_PER_DEGREE_LON * Math.cos(midLat)) / grid.cols;
  const cellY = ((grid.bbox[3] - grid.bbox[1]) * METRES_PER_DEGREE_LAT) / grid.rows;
  return { grid, heights, cellX, cellY, options };
}

function sampleHeight(input: HillshadeInput, x: number, y: number): number {
  const { grid, heights } = input;
  const cx = Math.min(grid.cols - 1, Math.max(0, x));
  const cy = Math.min(grid.rows - 1, Math.max(0, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, grid.cols - 1);
  const y1 = Math.min(y0 + 1, grid.rows - 1);
  const tx = cx - x0;
  const ty = cy - y0;
  const top = heights[y0 * grid.cols + x0]! * (1 - tx) + heights[y0 * grid.cols + x1]! * tx;
  const bottom = heights[y1 * grid.cols + x0]! * (1 - tx) + heights[y1 * grid.cols + x1]! * tx;
  return top * (1 - ty) + bottom * ty;
}

function hillshadeValue(input: HillshadeInput, x: number, y: number): number {
  const { light, exaggeration, lightLength } = input.options;
  const dzdx = (sampleHeight(input, x + 1, y) - sampleHeight(input, x - 1, y)) / (2 * input.cellX);
  const dzdy = (sampleHeight(input, x, y - 1) - sampleHeight(input, x, y + 1)) / (2 * input.cellY);
  const nx = -dzdx * exaggeration;
  const ny = -dzdy * exaggeration;
  const length = Math.hypot(nx, ny, 1);
  return (nx * light.x + ny * light.y + light.z) / (length * lightLength);
}

function mixChannel(from: number, to: number, t: number): number {
  return Math.round(from + (to - from) * t);
}

function shadeColor(input: HillshadeInput, x: number, y: number): TerrainRgb {
  const { light, lightLength, paper, shadow, highlight, shadowRange, highlightRange } =
    input.options;
  const flat = light.z / lightLength;
  const shade = hillshadeValue(input, x, y);
  const shadowed = shade < flat;
  const range = shadowed ? shadowRange : highlightRange;
  const t = Math.min(1, Math.abs(shade - flat) / range);
  const target = shadowed ? shadow : highlight;
  return [
    mixChannel(paper[0], target[0], t),
    mixChannel(paper[1], target[1], t),
    mixChannel(paper[2], target[2], t),
  ];
}

function hillshadeRgba(
  input: HillshadeInput,
  x: number,
  y: number,
): [number, number, number, number] {
  if (sampleHeight(input, x, y) <= input.options.seaLevel) {
    return [0, 0, 0, 0];
  }
  const [r, g, b] = shadeColor(input, x, y);
  return [r, g, b, RASTER_ALPHA];
}

function fillHillshade(data: Uint8ClampedArray, input: HillshadeInput, size: Size): void {
  const { grid } = input;
  const scaleX = size.width > 1 ? (grid.cols - 1) / (size.width - 1) : 0;
  const scaleY = size.height > 1 ? (grid.rows - 1) / (size.height - 1) : 0;
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const [r, g, b, a] = hillshadeRgba(input, x * scaleX, y * scaleY);
      const index = (y * size.width + x) * 4;
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = a;
    }
  }
}

function buildHillshade(
  grid: TerrainGrid,
  options: ResolvedHillshade,
): HillshadeRaster | undefined {
  const size = rasterSize(grid, options.oversample);
  const surface = createOffscreenSurface(size.width, size.height);
  if (!surface || typeof surface.ctx.putImageData !== 'function') {
    return undefined;
  }
  const image = surface.ctx.createImageData(size.width, size.height);
  if (!image?.data) {
    return undefined;
  }
  fillHillshade(image.data, buildInput(grid, options), size);
  surface.ctx.putImageData(image, 0, 0);
  const [left, top] = lonLatToWorld([grid.bbox[0], grid.bbox[3]]);
  const [right, bottom] = lonLatToWorld([grid.bbox[2], grid.bbox[1]]);
  return {
    image: surface.canvas,
    at: [left, top],
    size: { width: right - left, height: bottom - top },
  };
}

interface MissingState {
  warned: boolean;
}

function reportMissingPlatform(
  mode: HillshadeOptions['missingPlatform'],
  state: MissingState,
): void {
  if (mode === 'throw') {
    throw new Error(MISSING_PLATFORM_MESSAGE);
  }
  if (mode === 'silent' || state.warned) {
    return;
  }
  state.warned = true;
  console.warn(MISSING_PLATFORM_MESSAGE);
}

interface HillshadeContext {
  grid: TerrainGrid;
  attribution: HillshadeOptions['attribution'];
  get: () => HillshadeRaster | undefined;
}

interface HillshadeDraw {
  camera?: Camera;
  alpha?: number;
}

function creditHillshade(
  frame: Frame,
  grid: TerrainGrid,
  attribution: HillshadeOptions['attribution'],
): void {
  if (isAttributed(grid)) {
    frame.credit(grid);
  }
  if (attribution !== undefined) {
    frame.credit(attribution as AttributionItem);
  }
}

function drawHillshadeRaster(frame: Frame, raster: HillshadeRaster, request: HillshadeDraw): void {
  const draw = (): void => frame.worldImage(raster.image, raster.at, raster.size, request.camera);
  const alpha = request.alpha;
  if (alpha !== undefined && alpha < 1) {
    frame.withAlpha(alpha, draw);
  } else {
    draw();
  }
}

function drawHillshade(
  frame: Frame,
  context: HillshadeContext,
  request: HillshadeDraw = {},
): boolean {
  const alpha = request.alpha ?? 1;
  if (alpha <= 0) {
    return false;
  }
  const raster = context.get();
  if (!raster) {
    return false;
  }
  creditHillshade(frame, context.grid, context.attribution);
  drawHillshadeRaster(frame, raster, { ...request, alpha });
  return true;
}

export function createHillshade(grid: TerrainGrid, options: HillshadeOptions = {}): Hillshade {
  const resolved = resolveHillshade(options);
  let cached: HillshadeRaster | undefined;
  const state: MissingState = { warned: false };
  const get = (): HillshadeRaster | undefined => {
    if (cached) {
      return cached;
    }
    cached = buildHillshade(grid, resolved);
    if (!cached) {
      reportMissingPlatform(options.missingPlatform, state);
    }
    return cached;
  };
  const context: HillshadeContext = { grid, attribution: options.attribution, get };
  const draw = (frame: Frame, camera?: Camera, alpha?: number): boolean =>
    drawHillshade(frame, context, { camera, alpha });
  const layer = ((frame: Frame): void => {
    draw(frame);
  }) as Hillshade;
  Object.assign(layer, { get, draw });
  Object.defineProperty(layer, 'baked', {
    get: () => cached !== undefined,
    enumerable: false,
  });
  return attachSources(layer, [grid, options.attribution]);
}

function resolveAlpha(alpha: TerrainLayerOptions['alpha'], frame: Frame): number {
  if (typeof alpha === 'function') {
    return alpha(frame);
  }
  return alpha ?? 1;
}

export function terrainLayer(
  grid: TerrainGrid | undefined,
  options: TerrainLayerOptions = {},
): SourcedDraw {
  const { alpha, ...hillshadeOptions } = options;
  const hillshade = grid ? createHillshade(grid, hillshadeOptions) : undefined;
  function layer(frame: Frame): void {
    const opacity = resolveAlpha(alpha, frame);
    if (opacity <= 0 || !hillshade) {
      return;
    }
    hillshade.draw(frame, undefined, opacity);
  }
  return attachSources(layer, [grid, options.attribution]);
}
