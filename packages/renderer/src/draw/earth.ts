/** @layout Textured perspective Earth: day/night rasters on the real terminator with a sunlit atmosphere limb */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import type { LoadedRaster, RasterPixels } from '../core/raster.ts';
import type { LonLat } from '../map/projection.ts';
import {
  drawEarthWebgl,
  EARTH_DEFAULT_GLINT,
  EARTH_DEFAULT_SOFTNESS,
  type EarthGpuScene,
  type EarthGpuStyle,
  earthLonLatToNormal,
} from './earth-webgl.ts';
import { type GlobeViewOptions, viewVector } from './globe.ts';
import { parseRgb, type Rgb } from './raster.ts';
import { subsolarPoint, terminatorDate } from './terminator.ts';

const DEG = Math.PI / 180;
const BLOOM_STEP = 8;
const BLOOM_SHIFT = 2;
const BLOOM_CELLS = 1 << BLOOM_SHIFT;
const TEX_WIDTH = 2048;
const RENDER_SCALE = 0.5;
const CELL = 16;
const INV_CELL = 1 / CELL;
const LUT_SIZE = 4096;
const LUT_HALF = LUT_SIZE / 2;
const INV255 = 1 / 255;
const INV256 = 1 / 256;
const EDGE_SOFT = 0.5 * RENDER_SCALE;
const SLOT_STEP = 64;
const MAX_SLOTS = 4;
const MAX_LUTS = 8;
const DAY_EDGE = 0;
const DEFAULT_SOFTNESS = EARTH_DEFAULT_SOFTNESS;
const DEFAULT_AMBIENT = 0;
const DEFAULT_LIMB = 0.3;
const DEFAULT_BLOOM = 0.3;
const DEFAULT_BLOOM_RADIUS = 16;
const DEFAULT_HALO = 0.045;
const SUN: Rgb = [1.3, 1.27, 1.22];
const AIR: Rgb = [0.36, 0.56, 0.95];
const DEFAULT_TINT: Rgb = [255, 244, 230];
const DEFAULT_SUN: EarthSunClock = { at: '2026-06-21T12:00:00Z' };

export interface EarthSunClock {
  at: string;
  speed?: number;
  softness?: number;
}

export type EarthSun = EarthSunClock | LonLat;
export type EarthSunSource = EarthSun | ((frame: Frame) => EarthSun);
export type EarthSource = RasterPixels | LoadedRaster;

export interface EarthViewOptions extends GlobeViewOptions {
  distance?: number;
  fov?: number;
  zoom?: number;
}

export interface EarthView {
  position: [number, number];
  radius: number;
  distance: number;
  focal: number;
  fov: number;
  center: LonLat;
  cosTilt: number;
  sinTilt: number;
  cosLat0: number;
  sinLat0: number;
  silhouette: number;
}

export interface EarthDrawOptions extends EarthViewOptions {
  day?: EarthSource;
  night?: EarthSource;
  sun?: EarthSunSource;
  dayGain?: number;
  nightGain?: number;
  nightTint?: Rgb | string;
  ambient?: number;
  atmosphere?: number;
  limb?: number;
  halo?: number;
  bloom?: number;
  bloomRadius?: number;
  glint?: number;
}

export interface EarthProjection {
  x: number;
  y: number;
  visible: boolean;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface EarthGrid {
  gw: number;
  gh: number;
  fx: Float32Array;
  fy: Float32Array;
  cs: Float32Array;
  lr: Float32Array;
  lg: Float32Array;
  lb: Float32Array;
  dk: Float32Array;
  fxA: Float32Array;
  fxS: Float32Array;
  fyA: Float32Array;
  fyS: Float32Array;
  csA: Float32Array;
  csS: Float32Array;
  lrA: Float32Array;
  lrS: Float32Array;
  lgA: Float32Array;
  lgS: Float32Array;
  lbA: Float32Array;
  lbS: Float32Array;
  dkA: Float32Array;
  dkS: Float32Array;
}

interface PackedTex {
  tex: Uint32Array;
  w: number;
  h: number;
  stride: number;
  mask: number;
}

interface TexView {
  tex: Uint32Array;
  lut: Float32Array;
  w: number;
  h2: number;
  stride: number;
  mask: number;
  sx: number;
  sy: number;
}

interface Cell {
  ro: number;
  br: number;
  gi: number;
  start: number;
  off: number;
  fx: number;
  sfx: number;
  fy: number;
  sfy: number;
  cs: number;
  scs: number;
  lr: number;
  lg: number;
  lb: number;
  slr: number;
  slg: number;
  slb: number;
  dk: number;
  sdk: number;
}

interface Span {
  row: number;
  dy: number;
  h0: number;
  h1: number;
  c0: number;
  c1: number;
  i0: number;
  i1: number;
}

interface EarthLuts {
  day: Float32Array;
  night: Float32Array;
}

interface PresentSlot {
  surface: OffscreenSurface;
  image: ImageData;
  out: Uint32Array;
  stride: number;
}

interface EarthSlot {
  surface: OffscreenSurface;
  image: ImageData;
  out: Uint32Array;
  stride: number;
  grid: EarthGrid;
  emitter: Float32Array[];
  temp: Float32Array[];
  blurred: Float32Array[];
  rowStart: Int32Array;
  rowEnd: Int32Array;
  bloomRow: BloomRow;
  bloomW: number;
  bloomH: number;
}

interface EarthGeom {
  dcx: number;
  dcy: number;
  radius: number;
  invRadius: number;
  discR: number;
  innerR: number;
  haloR: number;
  invScale: number;
  halo: number;
}

interface EarthScene extends EarthGeom {
  frame: Frame;
  view: EarthView;
  sun: Vec3;
  soft: number;
  box: Box;
  rw: number;
  rh: number;
  stride: number;
  ambient: number;
  limb: number;
  atmosphere: number;
  nightEdge: number;
  out: Uint32Array;
  grid: EarthGrid;
  cell: Cell;
  span: Span;
  day?: TexView;
  night?: TexView;
  emitter: Float32Array[];
  bloomW: number;
  bloomGain: number;
  bloomKernel: number;
  gridW: number;
  gridH: number;
  plan: CellPlan;
  dayRange: Range;
  nightRange: Range;
}

interface CellPlan {
  gi: number;
  start: number;
  len: number;
  cs0: number;
  scs: number;
  day: boolean;
  night: boolean;
}

interface SceneParts {
  frame: Frame;
  options: EarthDrawOptions;
  view: EarthView;
  box: Box;
  slot: EarthSlot;
  rw: number;
  rh: number;
  halo: number;
}

interface Range {
  a: number;
  b: number;
}

interface LutInput {
  dayGain: number;
  nightGain: number;
  ambient: number;
  soft: number;
  bias: Rgb;
}

interface EarthStyle {
  ambient: number;
  limb: number;
  atmosphere: number;
  dayGain: number;
  nightGain: number;
  bloom: number;
  bloomRadius: number;
  halo: number;
  bias: Rgb;
}

interface BlurSpec {
  w: number;
  h: number;
  r: number;
}

interface BloomRow {
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

const slots = new Map<string, EarthSlot>();
const presents = new Map<string, PresentSlot>();
let presentScratch = new Uint32Array(0);
const lutCache = new Map<string, EarthLuts>();
const packedDay = new WeakMap<RasterPixels, PackedTex>();
const packedNight = new WeakMap<RasterPixels, PackedTex>();
const airLut = new Float32Array(1025);
for (let i = 0; i <= 1024; i++) {
  airLut[i] = Math.pow(i / 1024, 4);
}
let blurSums = new Float32Array(1024);

function viewOrigin(
  frame: Frame,
  options: EarthViewOptions,
): { position: [number, number]; radius: number; distance: number } {
  return {
    position: [options.x ?? frame.width / 2, options.y ?? frame.height / 2],
    radius: options.radius ?? Math.min(frame.width, frame.height) * 0.4,
    distance: Math.max(1.06, options.distance ?? 6),
  };
}

function earthFocal(
  frame: Frame,
  options: EarthViewOptions,
  origin: { radius: number; distance: number },
): number {
  const zoom = options.zoom ?? 1;
  if (options.fov !== undefined) {
    const fov = Math.min(175, Math.max(1, options.fov)) * DEG;
    return (frame.height / 2 / Math.tan(fov / 2)) * zoom;
  }
  return origin.radius * origin.distance * zoom;
}

export function resolveEarthView(frame: Frame, options: EarthViewOptions = {}): EarthView {
  const base = options.center ?? ([0, 0] as LonLat);
  const tilt = (options.tilt ?? 0) * DEG;
  const lat0 = base[1] * DEG;
  const origin = viewOrigin(frame, options);
  const focal = earthFocal(frame, options, origin);
  return {
    position: origin.position,
    radius: focal / origin.distance,
    distance: origin.distance,
    focal,
    fov: (2 * Math.atan(frame.height / 2 / focal)) / DEG,
    center: [base[0] + (options.rotation ?? 0), base[1]],
    cosTilt: Math.cos(tilt),
    sinTilt: Math.sin(tilt),
    cosLat0: Math.cos(lat0),
    sinLat0: Math.sin(lat0),
    silhouette: origin.distance / Math.sqrt(origin.distance * origin.distance - 1),
  };
}

export function projectEarth(lonLat: LonLat, view: EarthView): EarthProjection {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  const x = vector[0] * view.cosTilt - vector[1] * view.sinTilt;
  const y = vector[0] * view.sinTilt + vector[1] * view.cosTilt;
  const z = vector[2];
  const focal = view.focal ?? view.radius * view.distance;
  const scale = focal / (view.distance - z);
  return {
    x: view.position[0] + x * scale,
    y: view.position[1] - y * scale,
    visible: z > 1 / view.distance,
  };
}

function resolveSun(source: EarthSunSource, frame: Frame): EarthSun {
  return typeof source === 'function' ? source(frame) : source;
}

function sunVector(sun: EarthSun, frame: Frame, view: EarthView): Vec3 {
  const point: LonLat = Array.isArray(sun)
    ? sun
    : subsolarPoint(terminatorDate(sun.at, frame.time, sun.speed ?? 3600));
  const vector = earthLonLatToNormal(view, point);
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

export function resolveEarthSun(sun: EarthSunSource, frame: Frame, view: EarthView): Vec3 {
  return sunVector(resolveSun(sun, frame), frame, view);
}

export function sunFacing(lonLat: LonLat, view: EarthView, sun: Vec3): number {
  const normal = earthLonLatToNormal(view, lonLat);
  return normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2];
}

function sunSoftness(sun: EarthSun): number {
  const degrees = Array.isArray(sun) ? DEFAULT_SOFTNESS : (sun.softness ?? DEFAULT_SOFTNESS);
  return Math.max(0.0005, Math.sin(degrees * DEG));
}

function smooth(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function pixelsOf(source: EarthSource | undefined): RasterPixels | undefined {
  if (source === undefined) {
    return undefined;
  }
  return 'data' in source ? source : source.pixels();
}

function fastAtan2(y: number, x: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const swap = ay > ax;
  const r = swap ? ax / (ay || 1e-30) : ay / (ax || 1e-30);
  const r2 = r * r;
  let a =
    r *
    (0.99997726 +
      r2 *
        (-0.33262347 +
          r2 * (0.19354346 + r2 * (-0.11643287 + r2 * (0.05265332 - r2 * 0.0117212)))));
  if (swap) {
    a = Math.PI / 2 - a;
  }
  if (x < 0) {
    a = Math.PI - a;
  }
  return y < 0 ? -a : a;
}

function nextPow2(value: number): number {
  let size = 1;
  while (size < value) {
    size *= 2;
  }
  return size;
}

function nightGlow(peak: number): number {
  return Math.pow(Math.max(0, peak / 765 - 0.2) / 0.8, 1.4);
}

function packRow(raster: RasterPixels, row: number, dest: PackedTex, night: boolean): void {
  const { data, width, height } = raster;
  const sy0 = Math.floor((row * height) / dest.h);
  const sy1 = Math.max(sy0 + 1, Math.floor(((row + 1) * height) / dest.h));
  const out = row * dest.stride;
  for (let x = 0; x < dest.w; x++) {
    const sx0 = Math.floor((x * width) / dest.w);
    const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * width) / dest.w));
    let r = 0;
    let g = 0;
    let b = 0;
    let peak = 0;
    for (let y = sy0; y < sy1; y++) {
      let offset = (y * width + sx0) * 4;
      for (let px = sx0; px < sx1; px++) {
        const cr = data[offset]!;
        const cg = data[offset + 1]!;
        const cb = data[offset + 2]!;
        r += cr;
        g += cg;
        b += cb;
        if (night && cr + cg + cb > peak) {
          peak = cr + cg + cb;
        }
        offset += 4;
      }
    }
    const inv = 1 / ((sx1 - sx0) * (sy1 - sy0));
    let texel = (r * inv + 0.5) | 0 | (((g * inv + 0.5) | 0) << 8) | (((b * inv + 0.5) | 0) << 16);
    if (night) {
      texel |= Math.min(255, (nightGlow(peak) * 255 + 0.5) | 0) << 24;
    }
    dest.tex[out + x] = texel;
  }
}

function packWrap(dest: PackedTex): void {
  if (dest.stride === dest.w) {
    return;
  }
  for (let y = 0; y < dest.h; y++) {
    const row = y * dest.stride;
    for (let x = dest.w; x < dest.stride; x++) {
      dest.tex[row + x] = dest.tex[row + (x - dest.w)]!;
    }
  }
}

function packRaster(raster: RasterPixels, night: boolean): PackedTex {
  const cache = night ? packedNight : packedDay;
  const hit = cache.get(raster);
  if (hit) {
    return hit;
  }
  const w = Math.min(TEX_WIDTH, raster.width);
  const h = Math.max(1, Math.round((raster.height * w) / raster.width));
  const stride = nextPow2(w);
  const packed: PackedTex = {
    tex: new Uint32Array(stride * h),
    w,
    h,
    stride,
    mask: stride - 1,
  };
  for (let row = 0; row < h; row++) {
    packRow(raster, row, packed, night);
  }
  packWrap(packed);
  cache.set(raster, packed);
  return packed;
}

let lastLut: number[] | undefined;
let lastLuts: EarthLuts | undefined;

function matchesLastLut(input: LutInput): boolean {
  const last = lastLut;
  if (last === undefined) {
    return false;
  }
  const bias = input.bias;
  return (
    last[0] === input.dayGain &&
    last[1] === input.nightGain &&
    last[2] === input.ambient &&
    last[3] === input.soft &&
    last[4] === bias[0] &&
    last[5] === bias[1] &&
    last[6] === bias[2]
  );
}

function rememberLut(input: LutInput, luts: EarthLuts): EarthLuts {
  const bias = input.bias;
  lastLut = [input.dayGain, input.nightGain, input.ambient, input.soft, bias[0], bias[1], bias[2]];
  lastLuts = luts;
  return luts;
}

function buildLuts(input: LutInput): EarthLuts {
  const { dayGain, nightGain, ambient, soft, bias } = input;
  const day = new Float32Array((LUT_SIZE + 1) * 4);
  const night = new Float32Array((LUT_SIZE + 1) * 4);
  for (let i = 0; i <= LUT_SIZE; i++) {
    const c = -1 + (2 * i) / LUT_SIZE;
    const mix = smooth(-soft, soft * 1.8, c);
    const direct = Math.pow(Math.max(0, c), 0.78);
    const light = (ambient + mix * (1 - ambient) * direct) * dayGain;
    day[i * 4] = light * SUN[0];
    day[i * 4 + 1] = light * SUN[1] * INV256;
    day[i * 4 + 2] = light * SUN[2];
    const nightAt = (1 - smooth(-soft * 2.2, soft * 0.4, c)) * nightGain;
    night[i * 4] = nightAt * bias[0];
    night[i * 4 + 1] = nightAt * bias[1] * INV256;
    night[i * 4 + 2] = nightAt * bias[2];
  }
  return { day, night };
}

function lightingLuts(input: LutInput): EarthLuts {
  if (matchesLastLut(input)) {
    return lastLuts!;
  }
  const { dayGain, nightGain, ambient, soft, bias } = input;
  const key = `${dayGain}|${nightGain}|${ambient}|${soft}|${bias.join(',')}`;
  const hit = lutCache.get(key);
  if (hit) {
    return rememberLut(input, hit);
  }
  const luts = buildLuts(input);
  if (lutCache.size >= MAX_LUTS) {
    const oldest = lutCache.keys().next().value;
    if (oldest !== undefined) {
      lutCache.delete(oldest);
    }
  }
  lutCache.set(key, luts);
  return rememberLut(input, luts);
}

function createGrid(gw: number, gh: number): EarthGrid {
  const size = gw * gh;
  return {
    gw,
    gh,
    fx: new Float32Array(size),
    fy: new Float32Array(size),
    cs: new Float32Array(size),
    lr: new Float32Array(size),
    lg: new Float32Array(size),
    lb: new Float32Array(size),
    dk: new Float32Array(size),
    fxA: new Float32Array(gw),
    fxS: new Float32Array(gw),
    fyA: new Float32Array(gw),
    fyS: new Float32Array(gw),
    csA: new Float32Array(gw),
    csS: new Float32Array(gw),
    lrA: new Float32Array(gw),
    lrS: new Float32Array(gw),
    lgA: new Float32Array(gw),
    lgS: new Float32Array(gw),
    lbA: new Float32Array(gw),
    lbS: new Float32Array(gw),
    dkA: new Float32Array(gw),
    dkS: new Float32Array(gw),
  };
}

function makePlanes(size: number): Float32Array[] {
  return [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
}

function makeSlot(capW: number, capH: number): EarthSlot | undefined {
  const surface = createOffscreenSurface(capW, capH);
  if (!surface) {
    return undefined;
  }
  const image = surface.ctx.createImageData(capW, capH);
  const bloomW = Math.ceil((capW * 2) / BLOOM_STEP);
  const bloomH = Math.ceil((capH * 2) / BLOOM_STEP);
  const bloomSize = bloomW * bloomH;
  return {
    surface,
    image,
    out: new Uint32Array(image.data.buffer),
    stride: capW,
    grid: createGrid(Math.ceil(capW / CELL) + 2, Math.ceil(capH / CELL) + 2),
    emitter: makePlanes(bloomSize),
    temp: makePlanes(bloomSize),
    blurred: makePlanes(bloomSize),
    rowStart: new Int32Array(capH),
    rowEnd: new Int32Array(capH),
    bloomRow: makeBloomRow(bloomW),
    bloomW,
    bloomH,
  };
}

function slotFor(rw: number, rh: number): EarthSlot | undefined {
  if (rw <= 0 || rh <= 0) {
    return undefined;
  }
  const capW = Math.ceil(rw / SLOT_STEP) * SLOT_STEP;
  const capH = Math.ceil(rh / SLOT_STEP) * SLOT_STEP;
  const key = `${capW}x${capH}`;
  const hit = slots.get(key);
  if (hit) {
    slots.delete(key);
    slots.set(key, hit);
    return hit;
  }
  const slot = makeSlot(capW, capH);
  if (!slot) {
    return undefined;
  }
  slots.set(key, slot);
  if (slots.size > MAX_SLOTS) {
    const oldest = slots.keys().next().value;
    if (oldest !== undefined) {
      slots.delete(oldest);
    }
  }
  return slot;
}

function presentFor(capW: number, capH: number): PresentSlot | undefined {
  const key = `${capW}x${capH}`;
  const hit = presents.get(key);
  if (hit) {
    presents.delete(key);
    presents.set(key, hit);
    return hit;
  }
  const width = capW * 2;
  const height = capH * 2;
  const surface = createOffscreenSurface(width, height);
  if (!surface) {
    return undefined;
  }
  const image = surface.ctx.createImageData(width, height);
  const present: PresentSlot = {
    surface,
    image,
    out: new Uint32Array(image.data.buffer),
    stride: width,
  };
  presents.set(key, present);
  if (presents.size > MAX_SLOTS) {
    const oldest = presents.keys().next().value;
    if (oldest !== undefined) {
      presents.delete(oldest);
    }
  }
  return present;
}

function blendQuarter(a: number, b: number): number {
  return ((a & 0xfefefefe) >>> 1) + ((a & 0xfcfcfcfc) >>> 2) + ((b & 0xfcfcfcfc) >>> 2);
}

function upscaleTwice(slot: EarthSlot, present: PresentSlot, rw: number, rh: number): void {
  const src = slot.out;
  const srcStride = slot.stride;
  const dst = present.out;
  const dstStride = present.stride;
  const width = rw * 2;
  if (presentScratch.length < dstStride * rh) {
    presentScratch = new Uint32Array(dstStride * rh);
  }
  const mid = presentScratch;
  for (let y = 0; y < rh; y++) {
    const srcRow = y * srcStride;
    const midRow = y * dstStride;
    let previous = src[srcRow]!;
    for (let x = 0; x < rw; x++) {
      const centre = src[srcRow + x]!;
      const next = x + 1 < rw ? src[srcRow + x + 1]! : centre;
      mid[midRow + (x << 1)] = blendQuarter(centre, previous);
      mid[midRow + (x << 1) + 1] = blendQuarter(centre, next);
      previous = centre;
    }
  }
  blendRows(present, mid, rh, width);
}

function blendRows(present: PresentSlot, mid: Uint32Array, rh: number, width: number): void {
  const dst = present.out;
  const stride = present.stride;
  for (let y = 0; y < rh; y++) {
    const midRow = y * stride;
    const upRow = (y > 0 ? y - 1 : y) * stride;
    const downRow = (y + 1 < rh ? y + 1 : y) * stride;
    const outRow = (y << 1) * stride;
    const nextRow = outRow + stride;
    for (let x = 0; x < width; x++) {
      const centre = mid[midRow + x]!;
      dst[outRow + x] = blendQuarter(centre, mid[upRow + x]!);
      dst[nextRow + x] = blendQuarter(centre, mid[downRow + x]!);
    }
  }
}

function gridPoint(scene: EarthScene, index: number, sx: number, sy: number): void {
  const { view, sun, grid } = scene;
  const d = view.distance;
  const sil = view.silhouette;
  const rho2 = sx * sx + sy * sy;
  let px = sx;
  let py = sy;
  if (rho2 >= sil * sil) {
    const k = (sil * 0.999) / Math.sqrt(rho2 || 1e-12);
    px = sx * k;
    py = sy * k;
  }
  const len2 = px * px + py * py + d * d;
  const invLen = 1 / Math.sqrt(len2);
  const dx = px * invLen;
  const dy = py * invLen;
  const dz = -d * invLen;
  const b = d * dz;
  const disc = Math.max(1e-6, b * b - (d * d - 1));
  const t = -b - Math.sqrt(disc);
  const nx = t * dx;
  const ny = t * dy;
  const nz = d + t * dz;
  const cosSun = nx * sun[0] + ny * sun[1] + nz * sun[2];
  grid.cs[index] = cosSun;
  const wX = view.cosTilt * nx + view.sinTilt * ny;
  const wY = -view.sinTilt * nx + view.cosTilt * ny;
  const sinPhi = view.cosLat0 * wY + view.sinLat0 * nz;
  const cosDelta = -view.sinLat0 * wY + view.cosLat0 * nz;
  const lon = view.center[0] * DEG + fastAtan2(wX, cosDelta);
  const lat = fastAtan2(sinPhi, Math.sqrt(Math.max(0, 1 - sinPhi * sinPhi)));
  grid.fx[index] = ((lon / DEG + 180) / 360) * scene.gridW;
  grid.fy[index] = ((90 - lat / DEG) / 180) * scene.gridH;
  writeLimb(scene, index, cosSun, nz);
}

function writeLimb(scene: EarthScene, index: number, cosSun: number, nz: number): void {
  const airIndex = Math.min(1024, Math.max(0, ((1 - nz) * 1024 + 0.5) | 0));
  const rim = airLut[airIndex]! * scene.atmosphere * 0.5 * smooth(-0.06, 0.3, cosSun);
  const grid = scene.grid;
  grid.lr[index] = 255 * AIR[0] * rim;
  grid.lg[index] = 255 * AIR[1] * rim;
  grid.lb[index] = 255 * AIR[2] * rim;
  const rimWidth = 1 - nz;
  grid.dk[index] = 1 - scene.limb * rimWidth * rimWidth;
}

function fillGrid(scene: EarthScene): void {
  const { grid, dcx, dcy, invRadius, radius } = scene;
  const outer = scene.haloR * invRadius + 1.5 * INV_CELL;
  const outer2 = outer * outer;
  for (let gj = 0; gj < grid.gh; gj++) {
    const sy = (dcy - (gj * CELL - CELL / 2 + 0.5)) * invRadius;
    const rem = outer2 - sy * sy;
    if (rem <= 0) {
      continue;
    }
    const span = Math.sqrt(rem) * radius + 1;
    const gi0 = Math.max(0, Math.floor((dcx - span) * INV_CELL));
    const gi1 = Math.min(grid.gw - 1, Math.ceil((dcx + span) * INV_CELL) + 1);
    for (let gi = gi0; gi <= gi1; gi++) {
      const sx = (gi * CELL - CELL / 2 + 0.5 - dcx) * invRadius;
      gridPoint(scene, gj * grid.gw + gi, sx, sy);
    }
  }
}

function prepRow(scene: EarthScene, row: number, gi0: number, gi1: number): void {
  const { grid } = scene;
  const gj = ((row + CELL / 2) * INV_CELL) | 0;
  const ty = (row - (gj * CELL - CELL / 2)) * INV_CELL;
  const ty0 = 1 - ty;
  const g0 = gj * grid.gw;
  const g1 = g0 + grid.gw;
  for (let gi = gi0; gi <= gi1; gi++) {
    const a = g0 + gi;
    const b = g1 + gi;
    grid.fxA[gi] = grid.fx[a]! * ty0 + grid.fx[b]! * ty;
    grid.fxS[gi] =
      ((grid.fx[a + 1]! - grid.fx[a]!) * ty0 + (grid.fx[b + 1]! - grid.fx[b]!) * ty) * INV_CELL;
    grid.fyA[gi] = grid.fy[a]! * ty0 + grid.fy[b]! * ty;
    grid.fyS[gi] =
      ((grid.fy[a + 1]! - grid.fy[a]!) * ty0 + (grid.fy[b + 1]! - grid.fy[b]!) * ty) * INV_CELL;
    grid.csA[gi] = grid.cs[a]! * ty0 + grid.cs[b]! * ty;
    grid.csS[gi] =
      ((grid.cs[a + 1]! - grid.cs[a]!) * ty0 + (grid.cs[b + 1]! - grid.cs[b]!) * ty) * INV_CELL;
    grid.lrA[gi] = grid.lr[a]! * ty0 + grid.lr[b]! * ty;
    grid.lrS[gi] =
      ((grid.lr[a + 1]! - grid.lr[a]!) * ty0 + (grid.lr[b + 1]! - grid.lr[b]!) * ty) * INV_CELL;
    grid.lgA[gi] = grid.lg[a]! * ty0 + grid.lg[b]! * ty;
    grid.lgS[gi] =
      ((grid.lg[a + 1]! - grid.lg[a]!) * ty0 + (grid.lg[b + 1]! - grid.lg[b]!) * ty) * INV_CELL;
    grid.lbA[gi] = grid.lb[a]! * ty0 + grid.lb[b]! * ty;
    grid.lbS[gi] =
      ((grid.lb[a + 1]! - grid.lb[a]!) * ty0 + (grid.lb[b + 1]! - grid.lb[b]!) * ty) * INV_CELL;
    grid.dkA[gi] = grid.dk[a]! * ty0 + grid.dk[b]! * ty;
    grid.dkS[gi] =
      ((grid.dk[a + 1]! - grid.dk[a]!) * ty0 + (grid.dk[b + 1]! - grid.dk[b]!) * ty) * INV_CELL;
  }
}

function cellIndex(col: number): number {
  return ((col + CELL / 2) * INV_CELL) | 0;
}

function lutIndex(cosSun: number): number {
  const index = ((cosSun + 1) * LUT_HALF + 0.5) | 0;
  if (index < 0) {
    return 0;
  }
  return index > LUT_SIZE ? LUT_SIZE : index;
}

function clampByte(value: number): number {
  return value > 255 ? 255 : value | 0;
}

function loadCell(scene: EarthScene, view: TexView, col: number): void {
  const cell = scene.cell;
  const grid = scene.grid;
  const gi = cell.gi;
  const off = cell.off + (col - cell.start);
  const fx = (grid.fxA[gi]! + grid.fxS[gi]! * off) * view.sx;
  cell.fx = fx - Math.floor(fx / view.w) * view.w;
  cell.fy = (grid.fyA[gi]! + grid.fyS[gi]! * off) * view.sy;
  cell.cs = grid.csA[gi]! + grid.csS[gi]! * off;
  cell.sfx = grid.fxS[gi]! * view.sx;
  cell.sfy = grid.fyS[gi]! * view.sy;
  cell.scs = grid.csS[gi]!;
  cell.dk = grid.dkA[gi]! + grid.dkS[gi]! * off;
  cell.sdk = grid.dkS[gi]!;
}

function loadLimb(scene: EarthScene, col: number): void {
  const cell = scene.cell;
  const grid = scene.grid;
  const gi = cell.gi;
  const off = cell.off + (col - cell.start);
  cell.lr = grid.lrA[gi]! + grid.lrS[gi]! * off;
  cell.lg = grid.lgA[gi]! + grid.lgS[gi]! * off;
  cell.lb = grid.lbA[gi]! + grid.lbS[gi]! * off;
  cell.slr = grid.lrS[gi]!;
  cell.slg = grid.lgS[gi]!;
  cell.slb = grid.lbS[gi]!;
}

function zeroLimb(scene: EarthScene): void {
  const cell = scene.cell;
  cell.lr = 0;
  cell.lg = 0;
  cell.lb = 0;
  cell.slr = 0;
  cell.slg = 0;
  cell.slb = 0;
}

function blue(v: number): number {
  return (v >>> 16) & 255;
}

function shadeDay(scene: EarthScene, view: TexView, start: number, end: number): void {
  const { ro, sfx, sfy, scs, slr, slg, slb, sdk } = scene.cell;
  let { fx, fy, cs, lr, lg, lb, dk } = scene.cell;
  const { tex, lut, mask, stride, h2 } = view;
  const { out } = scene;
  for (
    let col = start;
    col < end;
    col++, fx += sfx, fy += sfy, cs += scs, lr += slr, lg += slg, lb += slb, dk += sdk
  ) {
    const k = lutIndex(cs) * 4,
      ix = fx | 0,
      tx = fx - ix;
    const ix0 = ix & mask,
      ix1 = (ix + 1) & mask;
    const iy = fy < 0 ? 0 : fy >= h2 ? h2 : fy | 0;
    const r0 = iy * stride;
    const a = tex[r0 + ix0]!,
      b = tex[r0 + ix1]!;
    const c = tex[r0 + stride + ix0]!,
      d = tex[r0 + stride + ix1]!;
    const fy0 = fy - iy;
    const u = (1 - tx) * (1 - fy0),
      v = tx * (1 - fy0);
    const s = (1 - tx) * fy0,
      t = tx * fy0;
    const sr = (a & 255) * u + (b & 255) * v + (c & 255) * s + (d & 255) * t;
    const sg = (a & 0xff00) * u + (b & 0xff00) * v + (c & 0xff00) * s + (d & 0xff00) * t;
    const sb = blue(a) * u + blue(b) * v + blue(c) * s + blue(d) * t;
    out[ro + col] =
      0xff000000 |
      clampByte(lr + sr * lut[k]! * dk) |
      (clampByte(lg + sg * lut[k + 1]! * dk) << 8) |
      (clampByte(lb + sb * lut[k + 2]! * dk) << 16);
  }
}

function shadeNight(scene: EarthScene, view: TexView, start: number, end: number): void {
  const { ro, br, sfx, sfy, scs, slr, slg, slb } = scene.cell;
  let { fx, fy, cs, lr, lg, lb } = scene.cell;
  const { tex, lut, mask, stride, h2 } = view;
  const { out, emitter } = scene;
  for (let col = start; col < end; col++, fx += sfx, fy += sfy, cs += scs) {
    lr += slr;
    lg += slg;
    lb += slb;
    const k = lutIndex(cs) * 4,
      ix = fx | 0,
      tx = fx - ix;
    const ix0 = ix & mask,
      ix1 = (ix + 1) & mask;
    const iy = fy < 0 ? 0 : fy >= h2 ? h2 : fy | 0;
    const a = tex[iy * stride + ix0]!,
      b = tex[iy * stride + ix1]!;
    const c = tex[(iy + 1) * stride + ix0]!,
      d = tex[(iy + 1) * stride + ix1]!;
    const u = (1 - tx) * (1 - fy + iy),
      v = tx * (1 - fy + iy);
    const s = (1 - tx) * (fy - iy),
      t = tx * (fy - iy);
    const p = out[ro + col]!;
    const sr = (a & 255) * u + (b & 255) * v + (c & 255) * s + (d & 255) * t;
    const sg = (a & 0xff00) * u + (b & 0xff00) * v + (c & 0xff00) * s + (d & 0xff00) * t;
    const sb = blue(a) * u + blue(b) * v + blue(c) * s + blue(d) * t;
    const gl = ((a >>> 24) * u + (b >>> 24) * v + (c >>> 24) * s + (d >>> 24) * t) * INV255;
    out[ro + col] =
      0xff000000 |
      clampByte((p & 255) + lr + sr * lut[k]!) |
      (clampByte(((p >> 8) & 255) + lg + sg * lut[k + 1]!) << 8) |
      (clampByte(((p >> 16) & 255) + lb + sb * lut[k + 2]!) << 16);
    const e = br + (col >> BLOOM_SHIFT);
    emitter[0]![e] = Math.max(emitter[0]![e]!, sr * gl * lut[k]!);
    emitter[1]![e] = Math.max(emitter[1]![e]!, sg * gl * lut[k + 1]!);
    emitter[2]![e] = Math.max(emitter[2]![e]!, sb * gl * lut[k + 2]!);
  }
}

function edgeSpan(out: Range, plan: CellPlan, above: boolean, edge: number): void {
  const { cs0, scs, len } = plan;
  if (scs === 0) {
    out.a = 0;
    out.b = (above ? cs0 > edge : cs0 < edge) ? len : 0;
    return;
  }
  const x = scs > 0 ? (edge - cs0) / scs : (cs0 - edge) / -scs;
  if (above === scs > 0) {
    out.a = Math.min(len, Math.max(0, Math.floor(x)));
    out.b = len;
    return;
  }
  out.a = 0;
  out.b = Math.min(len, Math.max(0, Math.ceil(x) + 1));
}

function planCell(scene: EarthScene, gi: number): boolean {
  const plan = scene.plan;
  const cellStart = gi * CELL - CELL / 2;
  const start = Math.max(scene.span.c0, cellStart);
  const end = Math.min(scene.span.c1, cellStart + CELL);
  const len = end - start;
  if (len <= 0) {
    return false;
  }
  const off = start - cellStart;
  const cs0 = scene.grid.csA[gi]! + scene.grid.csS[gi]! * off;
  const scs = scene.grid.csS[gi]!;
  const csEnd = cs0 + scs * (len - 1);
  plan.gi = gi;
  plan.start = start;
  plan.len = len;
  plan.cs0 = cs0;
  plan.scs = scs;
  plan.day = scene.day !== undefined && (scene.ambient > 0 || Math.max(cs0, csEnd) > DAY_EDGE);
  plan.night = scene.night !== undefined && Math.min(cs0, csEnd) < scene.nightEdge;
  return true;
}

function shadeDayPlan(scene: EarthScene): void {
  const plan = scene.plan;
  const range = scene.dayRange;
  if (scene.night === undefined || scene.ambient > 0) {
    range.a = 0;
    range.b = plan.len;
  } else {
    edgeSpan(range, plan, true, DAY_EDGE);
  }
  if (range.b <= range.a) {
    return;
  }
  const view = scene.day!;
  const from = plan.start + range.a;
  loadCell(scene, view, from);
  loadLimb(scene, from);
  shadeDay(scene, view, from, plan.start + range.b);
}

function shadeNightPiece(scene: EarthScene, from: number, to: number, limb: boolean): void {
  if (to <= from) {
    return;
  }
  const view = scene.night!;
  loadCell(scene, view, from);
  if (limb) {
    loadLimb(scene, from);
  } else {
    zeroLimb(scene);
  }
  shadeNight(scene, view, from, to);
}

function shadeNightPlan(scene: EarthScene): void {
  const plan = scene.plan;
  const nr = scene.nightRange;
  if (plan.day) {
    edgeSpan(nr, plan, false, scene.nightEdge);
  } else {
    nr.a = 0;
    nr.b = plan.len;
  }
  const dr = scene.dayRange;
  const overlapA = plan.day ? Math.max(nr.a, dr.a) : 0;
  const overlapB = plan.day ? Math.min(nr.b, dr.b) : 0;
  const start = plan.start;
  shadeNightPiece(scene, start + nr.a, start + Math.min(nr.b, overlapA), true);
  shadeNightPiece(scene, start + overlapA, start + overlapB, false);
  shadeNightPiece(scene, start + Math.max(nr.a, overlapB), start + nr.b, true);
}

function shadeCell(scene: EarthScene, gi: number): void {
  if (!planCell(scene, gi)) {
    return;
  }
  const plan = scene.plan;
  const cell = scene.cell;
  cell.gi = plan.gi;
  cell.start = plan.start;
  cell.off = plan.start - (plan.gi * CELL - CELL / 2);
  scene.dayRange.a = 0;
  scene.dayRange.b = 0;
  if (plan.day) {
    shadeDayPlan(scene);
  }
  if (plan.night) {
    shadeNightPlan(scene);
  }
}

function drawCells(scene: EarthScene): void {
  const span = scene.span;
  const gi0 = cellIndex(span.c0);
  const gi1 = cellIndex(span.c1 - 1);
  for (let gi = gi0; gi <= gi1; gi++) {
    shadeCell(scene, gi);
  }
}

function rowSpan(scene: EarthScene, row: number): boolean {
  const span = scene.span;
  const dy = row + 0.5 - scene.dcy;
  const outer2 = scene.haloR * scene.haloR - dy * dy;
  if (outer2 <= 0) {
    return false;
  }
  const cx = scene.dcx;
  const rw = scene.rw;
  span.row = row;
  span.dy = dy;
  const outerW = Math.sqrt(outer2);
  span.h0 = Math.max(0, Math.floor(cx - outerW - 0.5) + 1);
  span.h1 = Math.min(rw, Math.ceil(cx + outerW - 0.5));
  const disc2 = scene.discR * scene.discR - dy * dy;
  const discW = disc2 > 0 ? Math.sqrt(disc2) : 0;
  span.c0 = Math.min(rw, Math.max(0, Math.floor(cx - discW - 0.5) + 1));
  span.c1 = Math.min(rw, Math.max(span.c0, Math.ceil(cx + discW - 0.5)));
  const inner2 = scene.innerR * scene.innerR - dy * dy;
  const innerW = inner2 > 0 ? Math.sqrt(inner2) : 0;
  span.i0 = Math.min(span.c1, Math.max(span.c0, Math.floor(cx - innerW - 0.5) + 1));
  span.i1 = Math.min(span.c1, Math.max(span.i0, Math.ceil(cx + innerW - 0.5)));
  return true;
}

function patchRimSpan(scene: EarthScene, from: number, to: number): void {
  const span = scene.span;
  const invScale = scene.invScale;
  const rowOffset = span.row * scene.stride;
  const dy2 = span.dy * span.dy;
  for (let col = from; col < to; col++) {
    const dx = col + 0.5 - scene.dcx;
    const alpha = Math.min(
      1,
      Math.max(0, (scene.discR - Math.sqrt(dx * dx + dy2)) * invScale + 0.5),
    );
    const o = rowOffset + col;
    scene.out[o] = (scene.out[o]! & 0xffffff) | (((alpha * 255) | 0) << 24);
  }
}

function patchRim(scene: EarthScene): void {
  const span = scene.span;
  patchRimSpan(scene, span.c0, span.i0);
  patchRimSpan(scene, span.i1, span.c1);
}

function renderRingSpan(scene: EarthScene, from: number, to: number): void {
  const span = scene.span;
  const invScale = scene.invScale;
  const base = scene.discR * invScale;
  const width = base * scene.halo;
  const rowOffset = span.row * scene.stride;
  const dy = span.dy;
  const dy2 = dy * dy;
  const sun = scene.sun;
  for (let col = from; col < to; col++) {
    const dx = col + 0.5 - scene.dcx;
    const rho = Math.sqrt(dx * dx + dy2);
    const distance = rho * invScale - base;
    if (distance <= 0 || distance >= width) {
      continue;
    }
    const facing = (dx * sun[0] - dy * sun[1]) / (rho || 1);
    const gate = smooth(-0.2, 0.35, facing);
    const falloff = 1 - distance / width;
    const alpha = Math.min(1, falloff * falloff * 0.1 * gate * scene.atmosphere);
    scene.out[rowOffset + col] = 110 | (165 << 8) | (235 << 16) | (((alpha * 255) | 0) << 24);
  }
}

function renderRing(scene: EarthScene): void {
  if (scene.atmosphere <= 0) {
    return;
  }
  const span = scene.span;
  renderRingSpan(scene, span.h0, span.c0);
  renderRingSpan(scene, span.c1, span.h1);
}

function renderRow(scene: EarthScene, row: number): boolean {
  if (!rowSpan(scene, row)) {
    return false;
  }
  const span = scene.span;
  scene.cell.ro = row * scene.stride;
  scene.cell.br = (row >> BLOOM_SHIFT) * scene.bloomW;
  if (span.c1 > span.c0) {
    prepRow(scene, row, cellIndex(span.c0), cellIndex(span.c1 - 1));
    drawCells(scene);
    patchRim(scene);
  }
  renderRing(scene);
  return true;
}

function clampIndex(value: number, max: number): number {
  if (value < 0) {
    return 0;
  }
  return value >= max ? max - 1 : value;
}

function blurH(source: Float32Array, target: Float32Array, spec: BlurSpec): void {
  const { w, h, r } = spec;
  const inv = 1 / (r * 2 + 1);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      sum += source[base + clampIndex(k, w)]!;
    }
    for (let x = 0; x < w; x++) {
      target[base + x] = sum * inv;
      const add = clampIndex(x + r + 1, w);
      const sub = clampIndex(x - r, w);
      sum += source[base + add]! - source[base + sub]!;
    }
  }
}

function blurV(source: Float32Array, target: Float32Array, spec: BlurSpec): void {
  const { w, h, r } = spec;
  const inv = 1 / (r * 2 + 1);
  if (blurSums.length < w) {
    blurSums = new Float32Array(w * 2);
  }
  const sums = blurSums;
  for (let x = 0; x < w; x++) {
    sums[x] = 0;
  }
  for (let k = -r; k <= r; k++) {
    const row = clampIndex(k, h) * w;
    for (let x = 0; x < w; x++) {
      sums[x]! += source[row + x]!;
    }
  }
  for (let y = 0; y < h; y++) {
    const outRow = y * w;
    for (let x = 0; x < w; x++) {
      target[outRow + x] = sums[x]! * inv;
    }
    const addRow = clampIndex(y + r + 1, h) * w;
    const subRow = clampIndex(y - r, h) * w;
    for (let x = 0; x < w; x++) {
      sums[x]! += source[addRow + x]! - source[subRow + x]!;
    }
  }
}

function addBloom(p: number, r: number, g: number, b: number): number {
  return (
    (p & 0xff000000) |
    clampByte((p & 255) + r) |
    (clampByte(((p >> 8) & 255) + g) << 8) |
    (clampByte(((p >> 16) & 255) + b) << 16)
  );
}

function bloomWeights(scene: EarthScene, slot: EarthSlot, er: number, row: BloomRow): void {
  const base = er * slot.bloomW;
  const [br, bg, bb] = slot.blurred as [Float32Array, Float32Array, Float32Array];
  const gain = scene.bloomGain;
  for (let ec = 0; ec < slot.bloomW; ec++) {
    row.r[ec] = Math.max(0, br[base + ec]!) * gain;
    row.g[ec] = Math.max(0, bg[base + ec]!) * gain;
    row.b[ec] = Math.max(0, bb[base + ec]!) * gain;
  }
}

function bloomPixels(scene: EarthScene, slot: EarthSlot, rr: number, row: BloomRow): void {
  const { out, stride } = scene;
  const ro = rr * stride;
  const end = slot.rowEnd[rr]!;
  const { r, g, b } = row;
  for (let cc = slot.rowStart[rr]!; cc < end; cc++) {
    const ec = cc >> BLOOM_SHIFT;
    const add = r[ec]!;
    if (add === 0 && g[ec]! === 0 && b[ec]! === 0) {
      continue;
    }
    out[ro + cc] = addBloom(out[ro + cc]!, add, g[ec]!, b[ec]!);
  }
}

function makeBloomRow(width: number): BloomRow {
  return {
    r: new Float32Array(width),
    g: new Float32Array(width),
    b: new Float32Array(width),
  };
}

function applyBloom(scene: EarthScene, slot: EarthSlot): void {
  const row = slot.bloomRow;
  for (let er = 0; er < slot.bloomH; er++) {
    const rr = er << BLOOM_SHIFT;
    if (rr >= scene.rh) {
      return;
    }
    bloomWeights(scene, slot, er, row);
    const end = Math.min(scene.rh, rr + BLOOM_CELLS);
    for (let y = rr; y < end; y++) {
      bloomPixels(scene, slot, y, row);
    }
  }
}

function sceneBox(view: EarthView, frame: Frame, halo: number): Box | undefined {
  const silhouette = view.silhouette * view.radius;
  const margin = silhouette * (1 + halo) + 2;
  const x0 = Math.max(0, Math.floor(view.position[0] - margin));
  const y0 = Math.max(0, Math.floor(view.position[1] - margin));
  const x1 = Math.min(frame.width, Math.ceil(view.position[0] + margin));
  const y1 = Math.min(frame.height, Math.ceil(view.position[1] + margin));
  if (x1 <= x0 || y1 <= y0) {
    return undefined;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function makeView(
  packed: PackedTex | undefined,
  lut: Float32Array,
  gridW: number,
  gridH: number,
): TexView | undefined {
  if (!packed) {
    return undefined;
  }
  return {
    tex: packed.tex,
    lut,
    w: packed.w,
    h2: Math.max(0, packed.h - 2),
    stride: packed.stride,
    mask: packed.mask,
    sx: packed.w / gridW,
    sy: packed.h / gridH,
  };
}

const EMPTY = new Float32Array(0);

function gridSize(
  day: PackedTex | undefined,
  night: PackedTex | undefined,
): { w: number; h: number } {
  const primary = day ?? night;
  return primary ? { w: primary.w, h: primary.h } : { w: 1, h: 1 };
}

function makeGeom(view: EarthView, box: Box, halo: number): EarthGeom {
  const radius = view.radius * RENDER_SCALE;
  const discR = view.silhouette * radius;
  return {
    dcx: (view.position[0] - box.x) * RENDER_SCALE,
    dcy: (view.position[1] - box.y) * RENDER_SCALE,
    radius,
    invRadius: 1 / radius,
    discR,
    innerR: discR - EDGE_SOFT,
    haloR: discR * (1 + halo),
    invScale: 1 / RENDER_SCALE,
    halo,
  };
}

function blankCell(): Cell {
  return {
    ro: 0,
    br: 0,
    gi: 0,
    start: 0,
    off: 0,
    fx: 0,
    sfx: 0,
    fy: 0,
    sfy: 0,
    cs: 0,
    scs: 0,
    lr: 0,
    lg: 0,
    lb: 0,
    slr: 0,
    slg: 0,
    slb: 0,
    dk: 1,
    sdk: 0,
  };
}

function blankSpan(): Span {
  return { row: 0, dy: 0, h0: 0, h1: 0, c0: 0, c1: 0, i0: 0, i1: 0 };
}

const biasCache: Rgb = [1, 1, 1];
let biasSource: Rgb | string | undefined;
let biasCached = false;

function tintBias(value: Rgb | string | undefined): Rgb {
  if (biasCached && biasSource === value) {
    return biasCache;
  }
  const raw = Array.isArray(value) ? value : parseRgb(value ?? '');
  const rgb = raw ?? DEFAULT_TINT;
  biasCache[0] = rgb[0] / 255;
  biasCache[1] = rgb[1] / 255;
  biasCache[2] = rgb[2] / 255;
  biasSource = value;
  biasCached = true;
  return biasCache;
}

type LightStyle = Pick<EarthStyle, 'ambient' | 'limb' | 'atmosphere'>;
type GainStyle = Pick<
  EarthStyle,
  'dayGain' | 'nightGain' | 'bloom' | 'bloomRadius' | 'halo' | 'bias'
>;

function lightStyle(options: EarthDrawOptions): LightStyle {
  return {
    ambient: options.ambient ?? DEFAULT_AMBIENT,
    limb: options.limb ?? DEFAULT_LIMB,
    atmosphere: options.atmosphere ?? 1,
  };
}

function gainStyle(options: EarthDrawOptions): GainStyle {
  return {
    dayGain: options.dayGain ?? 1,
    nightGain: options.nightGain ?? 1,
    bloom: options.bloom ?? DEFAULT_BLOOM,
    bloomRadius: options.bloomRadius ?? DEFAULT_BLOOM_RADIUS,
    halo: options.halo ?? DEFAULT_HALO,
    bias: tintBias(options.nightTint),
  };
}

function bloomKernel(radius: number): number {
  return Math.max(1, Math.round((radius * RENDER_SCALE) / BLOOM_CELLS));
}

function sceneLuts(style: EarthStyle, soft: number): EarthLuts {
  return lightingLuts({
    dayGain: style.dayGain,
    nightGain: style.nightGain,
    ambient: style.ambient,
    soft,
    bias: style.bias,
  });
}

function scenePlanes(hasNight: boolean, slot: EarthSlot): Float32Array[] {
  return hasNight ? slot.emitter : [EMPTY, EMPTY, EMPTY];
}

function packRasters(options: EarthDrawOptions): { day?: PackedTex; night?: PackedTex } {
  const day = pixelsOf(options.day);
  const night = pixelsOf(options.night);
  return {
    day: day ? packRaster(day, false) : undefined,
    night: night ? packRaster(night, true) : undefined,
  };
}

function createScene(parts: SceneParts): EarthScene {
  const { frame, options, view, box, slot, rw, rh, halo } = parts;
  const style: EarthStyle = { ...lightStyle(options), ...gainStyle(options) };
  const sun = resolveSun(options.sun ?? DEFAULT_SUN, frame);
  const soft = sunSoftness(sun);
  const packed = packRasters(options);
  const grid = gridSize(packed.day, packed.night);
  const luts = sceneLuts(style, soft);
  return {
    frame,
    view,
    sun: sunVector(sun, frame, view),
    soft,
    box,
    rw,
    rh,
    stride: slot.stride,
    ...makeGeom(view, box, halo),
    ambient: style.ambient,
    limb: style.limb,
    atmosphere: style.atmosphere,
    nightEdge: Math.min(1, soft * 1.8 + 0.002),
    out: slot.out,
    grid: slot.grid,
    cell: blankCell(),
    span: blankSpan(),
    day: makeView(packed.day, luts.day, grid.w, grid.h),
    night: makeView(packed.night, luts.night, grid.w, grid.h),
    emitter: scenePlanes(packed.night !== undefined, slot),
    bloomW: slot.bloomW,
    bloomGain: style.bloom,
    bloomKernel: bloomKernel(style.bloomRadius),
    gridW: grid.w,
    gridH: grid.h,
    plan: { gi: 0, start: 0, len: 0, cs0: 0, scs: 0, day: false, night: false },
    dayRange: { a: 0, b: 0 },
    nightRange: { a: 0, b: 0 },
  };
}

function renderEarth(scene: EarthScene, slot: EarthSlot): void {
  for (let row = 0; row < scene.rh; row++) {
    if (renderRow(scene, row)) {
      slot.rowStart[row] = scene.span.h0;
      slot.rowEnd[row] = scene.span.h1;
    } else {
      slot.rowStart[row] = 0;
      slot.rowEnd[row] = 0;
    }
  }
}

function finishBloom(scene: EarthScene, slot: EarthSlot): void {
  const spec: BlurSpec = { w: slot.bloomW, h: slot.bloomH, r: scene.bloomKernel };
  for (let c = 0; c < 3; c++) {
    blurH(slot.emitter[c]!, slot.temp[c]!, spec);
    blurV(slot.temp[c]!, slot.blurred[c]!, spec);
  }
  applyBloom(scene, slot);
}

function composite(scene: EarthScene, slot: EarthSlot): void {
  const present = presentFor(slot.stride, slot.rowStart.length);
  if (!present) {
    return;
  }
  upscaleTwice(slot, present, scene.rw, scene.rh);
  const width = scene.rw * 2;
  const height = scene.rh * 2;
  present.surface.ctx.putImageData(present.image, 0, 0, 0, 0, width, height);
  const ctx = scene.frame.ctx;
  ctx.save();
  ctx.drawImage(
    present.surface.canvas,
    0,
    0,
    width,
    height,
    scene.box.x,
    scene.box.y,
    width,
    height,
  );
  ctx.restore();
}

function bloomActive(scene: EarthScene): boolean {
  return scene.emitter[0]!.length > 0 && scene.bloomGain > 0;
}

function clearPlanes(slot: EarthSlot): void {
  for (const plane of slot.emitter) {
    plane.fill(0, 0, slot.bloomW * slot.bloomH);
  }
}

function gpuLight(
  options: EarthDrawOptions,
): Pick<EarthGpuStyle, 'ambient' | 'atmosphere' | 'limb'> {
  return {
    ambient: options.ambient ?? DEFAULT_AMBIENT,
    atmosphere: options.atmosphere ?? 1,
    limb: options.limb ?? DEFAULT_LIMB,
  };
}

function gpuGain(
  options: EarthDrawOptions,
  soft: number,
): Pick<
  EarthGpuStyle,
  'dayGain' | 'nightGain' | 'nightTint' | 'halo' | 'bloom' | 'glint' | 'soft'
> {
  const bias = tintBias(options.nightTint);
  return {
    dayGain: options.dayGain ?? 1,
    nightGain: options.nightGain ?? 1,
    nightTint: [bias[0], bias[1], bias[2]],
    halo: Math.max(0.001, options.halo ?? DEFAULT_HALO),
    bloom: options.bloom ?? DEFAULT_BLOOM,
    glint: options.glint ?? EARTH_DEFAULT_GLINT,
    soft,
  };
}

function gpuStyle(options: EarthDrawOptions, soft: number): EarthGpuStyle {
  return { ...gpuLight(options), ...gpuGain(options, soft) };
}

function drawEarthGpu(frame: Frame, options: EarthDrawOptions, view: EarthView, box: Box): boolean {
  const sun = resolveSun(options.sun ?? DEFAULT_SUN, frame);
  const scene: EarthGpuScene = {
    width: frame.width,
    height: frame.height,
    view,
    box,
    sun: sunVector(sun, frame, view),
    day: options.day,
    night: options.night,
    style: gpuStyle(options, sunSoftness(sun)),
  };
  return drawEarthWebgl(frame, scene);
}

function drawEarthRaster(frame: Frame, options: EarthDrawOptions, view: EarthView, box: Box): void {
  const halo = Math.max(0.001, options.halo ?? DEFAULT_HALO);
  const slot = slotFor(Math.round(box.width * RENDER_SCALE), Math.round(box.height * RENDER_SCALE));
  if (!slot) {
    return;
  }
  const scene = createScene({
    frame,
    options,
    view,
    box,
    slot,
    rw: Math.round(box.width * RENDER_SCALE),
    rh: Math.round(box.height * RENDER_SCALE),
    halo,
  });
  const bloom = bloomActive(scene);
  if (bloom) {
    clearPlanes(slot);
  }
  slot.out.fill(0, 0, scene.rh * slot.stride);
  fillGrid(scene);
  renderEarth(scene, slot);
  if (bloom) {
    finishBloom(scene, slot);
  }
  composite(scene, slot);
}

export function drawEarth(frame: Frame, options: EarthDrawOptions): void {
  if (!options.day && !options.night) {
    return;
  }
  const view = resolveEarthView(frame, options);
  const halo = Math.max(0.001, options.halo ?? DEFAULT_HALO);
  const box = sceneBox(view, frame, halo);
  if (!box) {
    return;
  }
  if (drawEarthGpu(frame, options, view, box)) {
    return;
  }
  drawEarthRaster(frame, options, view, box);
}
