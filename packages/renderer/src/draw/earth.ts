/** @layout Textured perspective Earth: day/night rasters on the real terminator with limb glow */

import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import { createOffscreenSurface, type OffscreenSurface } from '../core/platform.ts';
import type { RasterPixels } from '../core/raster.ts';
import type { LonLat } from '../map/projection.ts';
import { type GlobeViewOptions, viewVector } from './globe.ts';
import { subsolarPoint, terminatorDate } from './terminator.ts';

const DEG = Math.PI / 180;
const BLOOM_STEP = 4;
const BLOOM_RADIUS = 3;
const TEX_WIDTH = 2048;
const RENDER_SCALE = 0.5;
const CELL = 16;
const INV_CELL = 1 / CELL;
const LUT_SIZE = 4096;
const LUT_HALF = LUT_SIZE / 2;
const GLOW_FLOOR = 0.16;
const GLOW_SCALE = 0.8;
const INV255 = 1 / 255;
const INV256 = 1 / 256;
const EDGE_SOFT = 0.5 * RENDER_SCALE;
const SLOT_STEP = 64;
const MAX_SLOTS = 4;
const MAX_LUTS = 8;

export interface EarthSunClock {
  at: string;
  speed?: number;
}

export type EarthSun = EarthSunClock | LonLat;

export interface EarthViewOptions extends GlobeViewOptions {
  distance?: number;
}

export interface EarthView {
  position: [number, number];
  radius: number;
  distance: number;
  center: LonLat;
  cosTilt: number;
  sinTilt: number;
  cosLat0: number;
  sinLat0: number;
  silhouette: number;
}

export interface EarthDrawOptions extends EarthViewOptions {
  day?: RasterPixels;
  night?: RasterPixels;
  sun?: EarthSun;
  dayGain?: number;
  nightGain?: number;
  atmosphere?: number;
  bloom?: number;
  exposure?: number;
  halo?: number;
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
}

interface PackedTex {
  tex: Uint32Array;
  glow: Uint8Array;
  w: number;
  h: number;
  stride: number;
  mask: number;
}

interface TexView {
  tex: Uint32Array;
  glow: Uint8Array;
  lut: Float32Array;
  w: number;
  h2: number;
  stride: number;
  mask: number;
  sx: number;
  sy: number;
}

interface Limb {
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

interface Cell {
  row: number;
  rowOffset: number;
  bloomRow: number;
  gi: number;
  start: number;
  end: number;
  off: number;
  fx: number;
  sfx: number;
  fy: number;
  sfy: number;
  cs: number;
  scs: number;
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

interface EarthSlot {
  surface: OffscreenSurface;
  image: ImageData;
  out: Uint32Array;
  stride: number;
  grid: EarthGrid;
  emitter: Float32Array;
  temp: Float32Array;
  blurred: Float32Array;
  limb: Limb;
  zeroLimb: Limb;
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
  box: Box;
  rw: number;
  rh: number;
  stride: number;
  atmosphere: number;
  out: Uint32Array;
  grid: EarthGrid;
  cell: Cell;
  span: Span;
  limb: Limb;
  zeroLimb: Limb;
  day?: TexView;
  night?: TexView;
  emitter: Float32Array;
  temp: Float32Array;
  blurred: Float32Array;
  bloomW: number;
  bloomH: number;
  bloomGain: number;
  gridW: number;
  gridH: number;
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

const slots = new Map<string, EarthSlot>();
const lutCache = new Map<string, EarthLuts>();
const packedDay = new WeakMap<RasterPixels, PackedTex>();
const packedNight = new WeakMap<RasterPixels, PackedTex>();
const airLut = new Float32Array(1025);
const air2Lut = new Float32Array(1025);
for (let i = 0; i <= 1024; i++) {
  const u = i / 1024;
  airLut[i] = Math.pow(u, 3.1);
  air2Lut[i] = Math.pow(u, 2.2);
}

function fallback<T>(value: T | undefined, base: T): T {
  return value === undefined ? base : value;
}

export function resolveEarthView(frame: Frame, options: EarthViewOptions = {}): EarthView {
  const base = fallback(options.center, [0, 0] as LonLat);
  const tilt = fallback(options.tilt, 0) * DEG;
  const distance = Math.max(1.06, fallback(options.distance, 6));
  const lat0 = base[1] * DEG;
  const cosTilt = Math.cos(tilt);
  const sinTilt = Math.sin(tilt);
  return {
    position: [fallback(options.x, frame.width / 2), fallback(options.y, frame.height / 2)],
    radius: fallback(options.radius, Math.min(frame.width, frame.height) * 0.4),
    distance,
    center: [base[0] + fallback(options.rotation, 0), base[1]],
    cosTilt,
    sinTilt,
    cosLat0: Math.cos(lat0),
    sinLat0: Math.sin(lat0),
    silhouette: distance / Math.sqrt(distance * distance - 1),
  };
}

export function projectEarth(lonLat: LonLat, view: EarthView): EarthProjection {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  const x = vector[0] * view.cosTilt - vector[1] * view.sinTilt;
  const y = vector[0] * view.sinTilt + vector[1] * view.cosTilt;
  const z = vector[2];
  const scale = (view.radius * view.distance) / (view.distance - z);
  return {
    x: view.position[0] + x * scale,
    y: view.position[1] - y * scale,
    visible: z > 1 / view.distance,
  };
}

function sunVector(sun: EarthSun, frame: Frame, view: EarthView): Vec3 {
  const point: LonLat = Array.isArray(sun)
    ? sun
    : subsolarPoint(terminatorDate(sun.at, frame.time, sun.speed ?? 3600));
  const vector = viewVector(point[0], point[1], view.center);
  const x = vector[0] * view.cosTilt - vector[1] * view.sinTilt;
  const y = vector[0] * view.sinTilt + vector[1] * view.cosTilt;
  const z = vector[2];
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function smooth(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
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
    dest.tex[out + x] =
      (r * inv + 0.5) | 0 | (((g * inv + 0.5) | 0) << 8) | (((b * inv + 0.5) | 0) << 16);
    if (night) {
      const glow = Math.max(0, peak / 765 - GLOW_FLOOR) * GLOW_SCALE;
      dest.glow[out + x] = Math.min(255, (glow * 255 + 0.5) | 0);
    }
  }
}

function packWrap(dest: PackedTex): void {
  if (dest.stride === dest.w) {
    return;
  }
  for (let y = 0; y < dest.h; y++) {
    const row = y * dest.stride;
    for (let x = dest.w; x < dest.stride; x++) {
      const from = row + (x - dest.w);
      dest.tex[row + x] = dest.tex[from]!;
      dest.glow[row + x] = dest.glow[from]!;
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
  const size = stride * h;
  const packed: PackedTex = {
    tex: new Uint32Array(size),
    glow: new Uint8Array(size),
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

function lightingLuts(dayGain: number, nightGain: number, exposure: number): EarthLuts {
  const key = `${dayGain}|${nightGain}|${exposure}`;
  const hit = lutCache.get(key);
  if (hit) {
    return hit;
  }
  const day = new Float32Array((LUT_SIZE + 1) * 4);
  const night = new Float32Array((LUT_SIZE + 1) * 4);
  for (let i = 0; i <= LUT_SIZE; i++) {
    const c = -1 + (2 * i) / LUT_SIZE;
    const shade = 0.04 + 0.96 * Math.pow(Math.max(0, c), 0.62);
    const warm = 1 - smooth(0, 0.3, c);
    const gain = shade * smooth(-0.1, 0.12, c) * dayGain * exposure;
    day[i * 4] = gain * (1 + 0.1 * warm);
    day[i * 4 + 1] = gain * (1 - 0.2 * warm) * INV256;
    day[i * 4 + 2] = gain * (1 - 0.46 * warm);
    const nightAt = (1 - smooth(-0.2, 0.06, c)) * nightGain * exposure;
    night[i * 4] = nightAt;
    night[i * 4 + 1] = nightAt * INV256;
    night[i * 4 + 2] = nightAt;
    night[i * 4 + 3] = nightAt * INV255;
  }
  const luts: EarthLuts = { day, night };
  if (lutCache.size >= MAX_LUTS) {
    const oldest = lutCache.keys().next().value;
    if (oldest !== undefined) {
      lutCache.delete(oldest);
    }
  }
  lutCache.set(key, luts);
  return luts;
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
  };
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
    emitter: new Float32Array(bloomSize),
    temp: new Float32Array(bloomSize),
    blurred: new Float32Array(bloomSize),
    limb: { r: new Float32Array(capW), g: new Float32Array(capW), b: new Float32Array(capW) },
    zeroLimb: { r: new Float32Array(capW), g: new Float32Array(capW), b: new Float32Array(capW) },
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
  writeLimb(scene, index, cosSun, (d * nz - 1) / Math.sqrt(1 + d * d - 2 * d * nz));
}

function writeLimb(scene: EarthScene, index: number, cosSun: number, cosView: number): void {
  const airIndex = Math.min(1024, Math.max(0, ((1 - cosView) * 1024 + 0.5) | 0));
  const air = airLut[airIndex]! * scene.atmosphere;
  const lit = smooth(-0.3, 0.3, cosSun);
  const dusk = Math.max(0, 1 - Math.abs(cosSun) / 0.24);
  const duskGlow = dusk * dusk * air2Lut[airIndex]! * scene.atmosphere;
  const grid = scene.grid;
  grid.lr[index] = 255 * (air * (0.2 * lit + 0.03) + duskGlow * 0.25);
  grid.lg[index] = 255 * (air * (0.38 * lit + 0.05) + duskGlow * 0.115);
  grid.lb[index] = 255 * (air * (0.72 * lit + 0.1) + duskGlow * 0.05);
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
  }
}

function cellIndex(col: number): number {
  return ((col + CELL / 2) * INV_CELL) | 0;
}

function fillLimb(scene: EarthScene): void {
  const { grid, limb, span } = scene;
  const gi0 = cellIndex(span.c0);
  const gi1 = cellIndex(span.c1 - 1);
  for (let gi = gi0; gi <= gi1; gi++) {
    const cellStart = gi * CELL - CELL / 2;
    const start = Math.max(span.c0, cellStart);
    const end = Math.min(span.c1, cellStart + CELL);
    const off = start - cellStart;
    let lr = grid.lrA[gi]! + grid.lrS[gi]! * off;
    let lg = grid.lgA[gi]! + grid.lgS[gi]! * off;
    let lb = grid.lbA[gi]! + grid.lbS[gi]! * off;
    const slr = grid.lrS[gi]!;
    const slg = grid.lgS[gi]!;
    const slb = grid.lbS[gi]!;
    for (let col = start; col < end; col++) {
      limb.r[col] = lr;
      limb.g[col] = lg;
      limb.b[col] = lb;
      lr += slr;
      lg += slg;
      lb += slb;
    }
  }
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

function loadCell(scene: EarthScene, view: TexView): void {
  const cell = scene.cell;
  const grid = scene.grid;
  const gi = cell.gi;
  const off = cell.off;
  const fx = (grid.fxA[gi]! + grid.fxS[gi]! * off) * view.sx;
  cell.fx = fx - Math.floor(fx / view.w) * view.w;
  cell.fy = (grid.fyA[gi]! + grid.fyS[gi]! * off) * view.sy;
  cell.sfx = grid.fxS[gi]! * view.sx;
  cell.sfy = grid.fyS[gi]! * view.sy;
  cell.cs = grid.csA[gi]! + grid.csS[gi]! * off;
  cell.scs = grid.csS[gi]!;
}

function shadeSegment(scene: EarthScene, view: TexView, limb: Limb): void {
  const cell = scene.cell;
  const { rowOffset: ro, bloomRow } = cell;
  let { fx, fy, cs } = cell;
  const { tex, glow: gw, lut, mask, stride, h2 } = view;
  const { r: lr, g: lg, b: lb } = limb;
  const { out, emitter: em } = scene;
  for (let col = cell.start; col < cell.end; col++) {
    const k = lutIndex(cs) * 4;
    const ix = fx | 0;
    const tx = fx - ix;
    const ix0 = ix & mask;
    const ix1 = (ix + 1) & mask;
    const iy = fy < 0 ? 0 : fy >= h2 ? h2 : fy | 0;
    const r0 = iy * stride;
    const r1 = r0 + stride;
    const a = tex[r0 + ix0]! & 0xffffff;
    const b = tex[r0 + ix1]! & 0xffffff;
    const c = tex[r1 + ix0]! & 0xffffff;
    const d = tex[r1 + ix1]! & 0xffffff;
    const u = (1 - tx) * (1 - fy + iy);
    const v = tx * (1 - fy + iy);
    const s = (1 - tx) * (fy - iy);
    const t = tx * (fy - iy);
    const p = out[ro + col]!;
    const sr = (a & 255) * u + (b & 255) * v + (c & 255) * s + (d & 255) * t;
    const sg = (a & 0xff00) * u + (b & 0xff00) * v + (c & 0xff00) * s + (d & 0xff00) * t;
    const sb = (a >>> 16) * u + (b >>> 16) * v + (c >>> 16) * s + (d >>> 16) * t;
    const gl = gw[r0 + ix0]! * u + gw[r0 + ix1]! * v + gw[r1 + ix0]! * s + gw[r1 + ix1]! * t;
    const cr = (p & 255) + lr[col]! + sr * lut[k]!;
    const cg = ((p >> 8) & 255) + lg[col]! + sg * lut[k + 1]!;
    const cb = ((p >> 16) & 255) + lb[col]! + sb * lut[k + 2]!;
    out[ro + col] = 0xff000000 | clampByte(cr) | (clampByte(cg) << 8) | (clampByte(cb) << 16);
    em[bloomRow + (col >> 1)] = Math.max(em[bloomRow + (col >> 1)]!, gl * lut[k + 3]!);
    fx += cell.sfx;
    fy += cell.sfy;
    cs += cell.scs;
  }
}

function drawCell(scene: EarthScene, gi: number): void {
  const cell = scene.cell;
  const cellStart = gi * CELL - CELL / 2;
  cell.gi = gi;
  cell.start = Math.max(scene.span.c0, cellStart);
  cell.end = Math.min(scene.span.c1, cellStart + CELL);
  cell.off = cell.start - cellStart;
  const slope = scene.grid.csS[gi]!;
  const cs = scene.grid.csA[gi]! + slope * cell.off;
  const csEnd = cs + slope * (cell.end - cell.start - 1);
  const day = scene.day;
  const night = scene.night;
  const dayOn = day !== undefined && Math.max(cs, csEnd) > -0.1;
  const nightOn = night !== undefined && Math.min(cs, csEnd) < 0.06;
  if (dayOn) {
    loadCell(scene, day);
    shadeSegment(scene, day, scene.limb);
  }
  if (nightOn) {
    loadCell(scene, night);
    shadeSegment(scene, night, dayOn ? scene.zeroLimb : scene.limb);
  }
}

function drawCells(scene: EarthScene): void {
  const span = scene.span;
  const gi0 = cellIndex(span.c0);
  const gi1 = cellIndex(span.c1 - 1);
  for (let gi = gi0; gi <= gi1; gi++) {
    drawCell(scene, gi);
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
  const dy2 = span.dy * span.dy;
  for (let col = from; col < to; col++) {
    const dx = col + 0.5 - scene.dcx;
    const distance = Math.sqrt(dx * dx + dy2) * invScale - base;
    if (distance <= 0 || distance >= width) {
      continue;
    }
    const falloff = 1 - distance / width;
    const alpha = Math.min(1, falloff * falloff * 0.42 * scene.atmosphere);
    scene.out[rowOffset + col] = 32 | (54 << 8) | (96 << 16) | (((alpha * 255) | 0) << 24);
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

function renderRow(scene: EarthScene, row: number): void {
  if (!rowSpan(scene, row)) {
    return;
  }
  const span = scene.span;
  scene.cell.row = row;
  scene.cell.rowOffset = row * scene.stride;
  scene.cell.bloomRow = (row >> 1) * scene.bloomW;
  if (span.c1 > span.c0) {
    prepRow(scene, row, cellIndex(span.c0), cellIndex(span.c1 - 1));
    fillLimb(scene);
    drawCells(scene);
    patchRim(scene);
  }
  renderRing(scene);
}

function clampIndex(value: number, max: number): number {
  if (value < 0) {
    return 0;
  }
  return value >= max ? max - 1 : value;
}

function blurH(source: Float32Array, target: Float32Array, w: number, h: number): void {
  const inv = 1 / (BLOOM_RADIUS * 2 + 1);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    let sum = 0;
    for (let k = -BLOOM_RADIUS; k <= BLOOM_RADIUS; k++) {
      sum += source[base + clampIndex(k, w)]!;
    }
    for (let x = 0; x < w; x++) {
      target[base + x] = sum * inv;
      const add = clampIndex(x + BLOOM_RADIUS + 1, w);
      const sub = clampIndex(x - BLOOM_RADIUS, w);
      sum += source[base + add]! - source[base + sub]!;
    }
  }
}

function blurV(source: Float32Array, target: Float32Array, w: number, h: number): void {
  const inv = 1 / (BLOOM_RADIUS * 2 + 1);
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -BLOOM_RADIUS; k <= BLOOM_RADIUS; k++) {
      sum += source[clampIndex(k, h) * w + x]!;
    }
    for (let y = 0; y < h; y++) {
      target[y * w + x] = sum * inv;
      const add = clampIndex(y + BLOOM_RADIUS + 1, h) * w + x;
      const sub = clampIndex(y - BLOOM_RADIUS, h) * w + x;
      sum += source[add]! - source[sub]!;
    }
  }
}

function applyBloom(scene: EarthScene): void {
  const { out, stride, rw, rh, bloomW, blurred } = scene;
  const gain = scene.bloomGain;
  for (let row = 0; row < rh; row++) {
    const bloomRow = (row >> 1) * bloomW;
    const rowOffset = row * stride;
    for (let col = 0; col < rw; col++) {
      const glow = blurred[bloomRow + (col >> 1)]! * gain;
      if (glow <= 0.002) {
        continue;
      }
      const o = rowOffset + col;
      const p = out[o]!;
      if (p >>> 24 === 0) {
        continue;
      }
      const r = (p & 255) + glow * 255;
      const g = ((p >> 8) & 255) + glow * 158;
      const b = ((p >> 16) & 255) + glow * 76;
      out[o] = (p & 0xff000000) | clampByte(r) | (clampByte(g) << 8) | (clampByte(b) << 16);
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
    glow: packed.glow,
    lut,
    w: packed.w,
    h2: Math.max(0, packed.h - 2),
    stride: packed.stride,
    mask: packed.mask,
    sx: packed.w / gridW,
    sy: packed.h / gridH,
  };
}

const DEFAULT_SUN: EarthSunClock = { at: '2026-06-21T12:00:00Z' };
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
    row: 0,
    rowOffset: 0,
    bloomRow: 0,
    gi: 0,
    start: 0,
    end: 0,
    off: 0,
    fx: 0,
    sfx: 0,
    fy: 0,
    sfy: 0,
    cs: 0,
    scs: 0,
  };
}

function blankSpan(): Span {
  return { row: 0, dy: 0, h0: 0, h1: 0, c0: 0, c1: 0, i0: 0, i1: 0 };
}

function createScene(parts: SceneParts): EarthScene {
  const { frame, options, view, box, slot, rw, rh, halo } = parts;
  const dayTex = options.day ? packRaster(options.day, false) : undefined;
  const nightTex = options.night ? packRaster(options.night, true) : undefined;
  const grid = gridSize(dayTex, nightTex);
  const luts = lightingLuts(
    fallback(options.dayGain, 1),
    fallback(options.nightGain, 1),
    fallback(options.exposure, 1),
  );
  const bloom = fallback(options.bloom, 0);
  return {
    frame,
    view,
    sun: sunVector(options.sun ?? DEFAULT_SUN, frame, view),
    box,
    rw,
    rh,
    stride: slot.stride,
    ...makeGeom(view, box, halo),
    atmosphere: fallback(options.atmosphere, 1),
    out: slot.out,
    grid: slot.grid,
    cell: blankCell(),
    span: blankSpan(),
    limb: slot.limb,
    zeroLimb: slot.zeroLimb,
    day: makeView(dayTex, luts.day, grid.w, grid.h),
    night: makeView(nightTex, luts.night, grid.w, grid.h),
    emitter: options.night && bloom > 0 ? slot.emitter : EMPTY,
    temp: slot.temp,
    blurred: slot.blurred,
    bloomW: slot.bloomW,
    bloomH: slot.bloomH,
    bloomGain: bloom,
    gridW: grid.w,
    gridH: grid.h,
  };
}

function renderEarth(scene: EarthScene): void {
  for (let row = 0; row < scene.rh; row++) {
    renderRow(scene, row);
  }
}

function finishBloom(scene: EarthScene, slot: EarthSlot): void {
  blurH(slot.emitter, slot.temp, slot.bloomW, slot.bloomH);
  blurV(slot.temp, slot.blurred, slot.bloomW, slot.bloomH);
  applyBloom(scene);
}

function composite(scene: EarthScene, slot: EarthSlot): void {
  slot.surface.ctx.putImageData(slot.image, 0, 0, 0, 0, scene.rw, scene.rh);
  const ctx = scene.frame.ctx;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(
    slot.surface.canvas,
    0,
    0,
    scene.rw,
    scene.rh,
    scene.box.x,
    scene.box.y,
    scene.box.width,
    scene.box.height,
  );
  ctx.restore();
}

export function drawEarth(frame: Frame, options: EarthDrawOptions): void {
  if (!options.day && !options.night) {
    return;
  }
  const view = resolveEarthView(frame, options);
  const halo = Math.max(0.001, fallback(options.halo, 0.045));
  const box = sceneBox(view, frame, halo);
  if (!box) {
    return;
  }
  const rw = Math.round(box.width * RENDER_SCALE);
  const rh = Math.round(box.height * RENDER_SCALE);
  const slot = slotFor(rw, rh);
  if (!slot) {
    return;
  }
  const scene = createScene({ frame, options, view, box, slot, rw, rh, halo });
  const bloomOn = scene.emitter.length > 0 && scene.bloomGain > 0;
  if (bloomOn) {
    slot.emitter.fill(0, 0, slot.bloomW * slot.bloomH);
  }
  slot.out.fill(0, 0, rh * slot.stride);
  fillGrid(scene);
  renderEarth(scene);
  if (bloomOn) {
    finishBloom(scene, slot);
  }
  composite(scene, slot);
}
