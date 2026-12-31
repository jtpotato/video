/** @layout Extruded 3D building and prism solids with sun lighting, facades, shadows, and fog */

import type { Vec2 } from '../core/camera.ts';
import type { Camera3D } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import {
  createOffscreenSurface,
  createPath2D,
  type OffscreenSurface,
  platformEpoch,
} from '../core/platform.ts';
import { cameraBasis } from '../core/projector3d.ts';
import type { GeoJSON, GeoJSONFeature, GeoJSONGeometry, Position } from '../map/geojson.ts';
import { type LonLat, lonLatToWorld, worldUnitsPerMetre } from '../map/projection.ts';

export type Footprint = LonLat[] | LonLat[][];

export interface ExtrudeShadowOptions {
  azimuth: number;
  elevation: number;
  color?: string;
  alpha?: number;
  blur?: number;
}

export interface ExtrudeFogOptions {
  color: string;
  near: number;
  far: number;
  strength?: number;
}

export interface ExtrudeLightingOptions {
  sunHeading: number;
  sunElevation: number;
  sun?: string;
  sky?: string;
  bounce?: string;
  ambient?: number;
  bounceAmount?: number;
  sunGain?: number;
  ao?: number;
}

export interface ExtrudeFacadeOptions {
  floorHeight?: number;
  bayWidth?: number;
  glass?: string;
  lit?: string;
  litAlt?: string;
  litAmount?: number | ((frame: Frame) => number);
  seed?: number;
  pane?: readonly [number, number, number, number];
  minPixels?: number;
}

export interface ExtrudeOcclusion {
  shadowed(x: number, y: number, z: number): boolean;
}

export type ExtrudeCamera = Camera3D | ((frame: Frame) => Camera3D);

export interface ExtrudeOptions {
  height?: number | ((feature: GeoJSONFeature) => number);
  base?: number | ((feature: GeoJSONFeature) => number);
  roof?: string | ((feature: GeoJSONFeature) => string);
  wall?: string | ((feature: GeoJSONFeature) => string);
  wallAlpha?: number;
  stroke?: string;
  lineWidth?: number;
  roll?: number;
  shadows?: ExtrudeShadowOptions | false;
  fog?: ExtrudeFogOptions;
  lighting?: ExtrudeLightingOptions;
  facade?: ExtrudeFacadeOptions;
  occlusion?: ExtrudeOcclusion;
  camera3d?: ExtrudeCamera;
}

export interface PrismOptions {
  base: Footprint;
  height: number;
  roof?: string;
  wall?: string;
  wallAlpha?: number;
  stroke?: string;
  lineWidth?: number;
  roll?: number;
  shadows?: ExtrudeShadowOptions | false;
  fog?: ExtrudeFogOptions;
  camera3d?: ExtrudeCamera;
}

type Rgb = [number, number, number];

interface RingGeom {
  points: Float64Array;
  count: number;
  normals: Float64Array;
  mids: Float64Array;
  unit: number;
  toMetres: number;
  cx: number;
  cy: number;
}

interface FacadeState {
  seed: number;
  rows: number;
  cols: number;
  paneKey: string;
  sorted: Float32Array;
  order: Uint16Array;
}

interface WallCache {
  states: FacadeState[];
}

interface RingCache {
  walls: (WallCache | undefined)[];
}

interface Sun {
  light: Vec2;
  shadow: Vec2;
  stretch: number;
  color: string;
  alpha: number;
  blur: number;
}

interface Lighting {
  light: Vec2;
  sun: Rgb;
  sky: Rgb;
  bounce: Rgb;
  ambient: number;
  bounceAmount: number;
  gain: number;
  ao: number;
  roof: number;
}

interface Facade {
  floorHeight: number;
  bayWidth: number;
  glass: Rgb;
  lit: Rgb;
  litAlt: Rgb;
  amount: number;
  seed: number;
  pane: readonly [number, number, number, number];
  paneKey: string;
  minPixels: number;
}

interface SolidStyle {
  roof: Rgb;
  wall: Rgb | undefined;
  wallAlpha: number;
  stroke: Rgb | undefined;
  lineWidth: number;
}

interface Fog {
  color: string;
  rgb: Rgb;
  near: number;
  far: number;
  strength: number;
}

interface ShadeSet {
  lit: Rgb;
  shade: Rgb;
  warm: Rgb;
}

interface DetailRec {
  start: number;
  rows: number;
  cols: number;
  pane: readonly [number, number, number, number];
  litCount: number;
  totalCount: number;
  order: Uint16Array;
  affine: boolean;
  x0: number;
  y0: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  g: number;
  h: number;
  a: number;
  b: number;
  d: number;
  e: number;
  unlitTop: Rgb;
  unlitBottom: Rgb;
  lit: Rgb;
  litAlt: Rgb;
  stripFill: Rgb;
  stripAlpha: number;
  runs: number[];
  glassGradient: CanvasGradient | undefined;
  mullion: Rgb;
}

interface FaceRec {
  start: number;
  count: number;
  depth: number;
  fill: Rgb;
  fillEnd: Rgb | null;
  stroke: Rgb | null;
  lineWidth: number;
  alpha: number;
  detail: DetailRec | null;
}

interface ShadowRec {
  start: number;
  count: number;
}

interface Projected {
  x: number;
  y: number;
  depth: number;
}

interface BuildState {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  tx: number;
  ty: number;
  fx: number;
  fy: number;
  fz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  distance: number;
  focal: number;
  halfW: number;
  halfH: number;
  rollCos: number;
  rollSin: number;
  rcx: number;
  rcy: number;
  cameraX: number;
  cameraY: number;
  sun: Sun | undefined;
  fog: Fog | undefined;
  lighting: Lighting | undefined;
  facade: Facade | undefined;
  occlusion: ExtrudeOcclusion | undefined;
  variant: number;
  points: Float64Array;
  pointCount: number;
  faces: FaceRec[];
  faceCount: number;
  shadows: ShadowRec[];
  shadowCount: number;
  shadowPoints: Float64Array;
  shadowPointCount: number;
  detailPool: DetailRec[];
  detailCount: number;
  order: FaceRec[];
  depthAcc: number;
}

interface Span {
  zBase: number;
  zTop: number;
}

interface WallInput {
  state: BuildState;
  ring: RingGeom;
  style: SolidStyle;
  edge: number;
  zBase: number;
  zTop: number;
}

interface DetailInput {
  state: BuildState;
  face: FaceRec;
  ring: RingGeom;
  edge: number;
  zBase: number;
  zTop: number;
  normalX: number;
  normalY: number;
  midX: number;
  midY: number;
  colours: ShadeSet;
  topColour: Rgb;
  lambert: number;
  fog: number;
}

interface FacePush {
  state: BuildState;
  start: number;
  count: number;
  depth: number;
  fill: Rgb;
  fillEnd: Rgb | null;
  stroke: Rgb | null;
  lineWidth: number;
  alpha: number;
}

const DEFAULT_HEIGHT = 12;
const DEFAULT_STOREY_METRES = 3.2;
const DEFAULT_SHADOWS: ExtrudeShadowOptions = { azimuth: 315, elevation: 45 };
const MIN_SUN_ELEVATION = 5;
const MAX_SUN_ELEVATION = 85;
const CELL_PIXELS = 3;
const FACADE_OFFSET_M = 1.4;
const MAX_FACADE_STATES = 3;
const FMT_MAX = 40000;
const EMPTY_ORDER = new Uint16Array(0);

const featureGeoms = new WeakMap<GeoJSONFeature, RingGeom[][]>();
const footprintGeoms = new WeakMap<object, RingGeom[][]>();
const ringCaches = new WeakMap<RingGeom, RingCache>();
const out: Projected = { x: 0, y: 0, depth: 0 };
const hullPoints: number[] = [];
const hullSorted: number[] = [];
const hullLower: number[] = [];
const hullUpper: number[] = [];
let fmtTable: string[] | undefined;
let pathCtor: (new (svg: string) => Path2D) | undefined;
let pathEpoch = -1;

function pathCtorOf(): (new (svg: string) => Path2D) | undefined {
  const epoch = platformEpoch();
  if (pathEpoch === epoch) {
    return pathCtor;
  }
  pathEpoch = epoch;
  const probe = createPath2D();
  pathCtor = probe === undefined ? undefined : (probe.constructor as new (svg: string) => Path2D);
  return pathCtor;
}

function fmt(v: number): string {
  const a = v < 0 ? -v : v;
  if (a < 4000) {
    let table = fmtTable;
    if (table === undefined) {
      table = buildFmtTable();
      fmtTable = table;
    }
    const i = (a * 10 + 0.5) | 0;
    return v < 0 ? `-${table[i]}` : table[i]!;
  }
  return String(Math.round(v * 10) / 10);
}

function buildFmtTable(): string[] {
  const table = new Array<string>(FMT_MAX + 1);
  for (let i = 0; i <= FMT_MAX; i++) {
    table[i] = i % 10 === 0 ? String(i / 10) : `${(i / 10) | 0}.${i % 10}`;
  }
  return table;
}

function isLonLat(value: unknown): value is LonLat {
  return Array.isArray(value) && typeof value[0] === 'number';
}

function closeRing(ring: LonLat[]): LonLat[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (ring.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) {
    return ring.slice(0, -1);
  }
  return ring;
}

export function footprintRings(footprint: Footprint): LonLat[][] {
  const first = footprint[0];
  if (first === undefined) {
    return [];
  }
  const raw = isLonLat(first) ? [footprint as LonLat[]] : (footprint as LonLat[][]);
  return raw.map(closeRing).filter((ring) => ring.length >= 3);
}

function parseMetres(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const match = /-?\d+(?:\.\d+)?/.exec(value);
  const parsed = match ? Number(match[0]) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function propertyValue(properties: Record<string, unknown>, key: string): unknown {
  if (properties[key] !== undefined) {
    return properties[key];
  }
  const tags = properties.tags;
  if (typeof tags === 'object' && tags !== null) {
    return (tags as Record<string, unknown>)[key];
  }
  return undefined;
}

function featureHeight(feature: GeoJSONFeature): number {
  const properties = (feature.properties ?? {}) as Record<string, unknown>;
  const height = parseMetres(propertyValue(properties, 'height'));
  if (height !== undefined) {
    return height;
  }
  const levels = parseMetres(propertyValue(properties, 'building:levels'));
  return levels === undefined ? DEFAULT_HEIGHT : levels * DEFAULT_STOREY_METRES;
}

function resolveHeight(feature: GeoJSONFeature, height: ExtrudeOptions['height']): number {
  if (typeof height === 'function') {
    return height(feature);
  }
  return height ?? featureHeight(feature);
}

function resolveBase(feature: GeoJSONFeature, base: ExtrudeOptions['base']): number {
  if (typeof base === 'function') {
    return base(feature);
  }
  return base ?? 0;
}

function resolveRoof(frame: Frame, feature: GeoJSONFeature, roof: ExtrudeOptions['roof']): string {
  if (typeof roof === 'function') {
    return roof(feature);
  }
  return roof ?? frame.theme.accent;
}

function resolveWall(feature: GeoJSONFeature, wall: ExtrudeOptions['wall']): string | undefined {
  return typeof wall === 'function' ? wall(feature) : wall;
}

function parseColor(color: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex !== undefined) {
    const full = hex.length === 3 ? [...hex].map((char) => char + char).join('') : hex;
    const channels = [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16));
    return [channels[0]!, channels[1]!, channels[2]!];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
  return rgb === null ? null : [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
}

function rgbOf(color: string): Rgb {
  return parseColor(color) ?? [128, 128, 128];
}

function channel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function rgbString(rgb: Rgb): string {
  return `rgb(${channel(rgb[0])}, ${channel(rgb[1])}, ${channel(rgb[2])})`;
}

function mixRgbArr(from: Rgb, to: Rgb, t: number): Rgb {
  const k = Math.max(0, Math.min(1, t));
  return [
    from[0] + (to[0] - from[0]) * k,
    from[1] + (to[1] - from[1]) * k,
    from[2] + (to[2] - from[2]) * k,
  ];
}

function rounded(rgb: Rgb): Rgb {
  return [channel(rgb[0]), channel(rgb[1]), channel(rgb[2])];
}

function fogged(rgb: Rgb, fog: Fog | undefined, amount: number): Rgb {
  const base = rounded(rgb);
  if (fog === undefined || amount <= 0) {
    return base;
  }
  if (amount >= 1) {
    return fog.rgb;
  }
  return rounded(mixRgbArr(base, fog.rgb, amount));
}

function shadeRgb(rgb: Rgb, factor: number): Rgb {
  return rounded([rgb[0] * factor, rgb[1] * factor, rgb[2] * factor]);
}

function ringArea(points: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area;
}

function buildRingGeom(ring: LonLat[]): RingGeom {
  const count = ring.length;
  const points = new Float64Array(count * 2);
  const world: Vec2[] = new Array(count);
  let latSum = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < count; i++) {
    const point = ring[i]!;
    const w = lonLatToWorld(point);
    world[i] = w;
    points[i * 2] = w[0];
    points[i * 2 + 1] = w[1];
    latSum += point[1];
    cx += w[0];
    cy += w[1];
  }
  const unit = worldUnitsPerMetre(latSum / count);
  const normals = new Float64Array(count * 2);
  const mids = new Float64Array(count * 2);
  fillEdges(world, ringArea(world) >= 0, normals, mids);
  return {
    points,
    count,
    normals,
    mids,
    unit,
    toMetres: 1 / unit,
    cx: cx / count,
    cy: cy / count,
  };
}

function fillEdges(
  world: Vec2[],
  clockwise: boolean,
  normals: Float64Array,
  mids: Float64Array,
): void {
  for (let i = 0; i < world.length; i++) {
    const a = world[i]!;
    const b = world[(i + 1) % world.length]!;
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const length = Math.hypot(ex, ey);
    normals[i * 2] = length < 1e-9 ? 0 : (clockwise ? ey : -ey) / length;
    normals[i * 2 + 1] = length < 1e-9 ? 0 : (clockwise ? -ex : ex) / length;
    mids[i * 2] = (a[0] + b[0]) / 2;
    mids[i * 2 + 1] = (a[1] + b[1]) / 2;
  }
}

function toLonLatRing(ring: Position[]): LonLat[] {
  return ring.map((position): LonLat => [position[0], position[1]]);
}

function polygonRings(rings: Position[][]): LonLat[][] {
  return rings.flatMap((ring) => footprintRings(toLonLatRing(ring)));
}

function featurePolygons(feature: GeoJSONFeature): LonLat[][][] {
  const geometry: GeoJSONGeometry | null = feature.geometry;
  if (geometry === null) {
    return [];
  }
  if (geometry.type === 'Polygon') {
    return [polygonRings(geometry.coordinates)];
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.map(polygonRings);
  }
  return [];
}

function featureGeomsOf(feature: GeoJSONFeature): RingGeom[][] {
  const hit = featureGeoms.get(feature);
  if (hit !== undefined) {
    return hit;
  }
  const built = featurePolygons(feature).map((rings) => rings.map(buildRingGeom));
  featureGeoms.set(feature, built);
  return built;
}

function footprintGeomsOf(footprint: Footprint): RingGeom[][] {
  if (typeof footprint !== 'object' || footprint === null) {
    return [footprintRings(footprint).map(buildRingGeom)];
  }
  const hit = footprintGeoms.get(footprint);
  if (hit !== undefined) {
    return hit;
  }
  const built = [footprintRings(footprint).map(buildRingGeom)];
  footprintGeoms.set(footprint, built);
  return built;
}

function pick<T>(value: T | undefined, fallback: T): T {
  return value ?? fallback;
}

function createSun(options: ExtrudeShadowOptions | false | undefined): Sun | undefined {
  if (options === false) {
    return undefined;
  }
  const config = options ?? DEFAULT_SHADOWS;
  const azimuth = (config.azimuth * Math.PI) / 180;
  const degrees = Math.min(MAX_SUN_ELEVATION, Math.max(MIN_SUN_ELEVATION, config.elevation));
  const light: Vec2 = [Math.sin(azimuth), -Math.cos(azimuth)];
  return {
    light,
    shadow: [-light[0], -light[1]],
    stretch: 1 / Math.tan((degrees * Math.PI) / 180),
    color: config.color ?? '#000000',
    alpha: config.alpha ?? 0.3,
    blur: config.blur ?? 0,
  };
}

function createLighting(options: ExtrudeLightingOptions | undefined): Lighting | undefined {
  if (options === undefined) {
    return undefined;
  }
  const rad = (options.sunHeading * Math.PI) / 180;
  const elevation = (Math.max(0, options.sunElevation) * Math.PI) / 180;
  return {
    light: [Math.sin(rad), -Math.cos(rad)],
    sun: rgbOf(pick(options.sun, '#fff2dd')),
    sky: rgbOf(pick(options.sky, '#6f8fc0')),
    bounce: rgbOf(pick(options.bounce, '#c08a5a')),
    ambient: pick(options.ambient, 0.45),
    bounceAmount: pick(options.bounceAmount, 0.18),
    gain: pick(options.sunGain, 1.2),
    ao: pick(options.ao, 0.35),
    roof: Math.sin(elevation),
  };
}

function resolveLitAmount(frame: Frame, amount: ExtrudeFacadeOptions['litAmount']): number {
  const value = typeof amount === 'function' ? amount(frame) : (amount ?? 0);
  return Math.max(0, Math.min(1, value));
}

function paneFor(
  base: readonly [number, number, number, number],
  variant: number,
): readonly [number, number, number, number] {
  const style = variant % 4;
  if (style === 1) {
    return [0.05, 0.95, 0.34, 0.88];
  }
  if (style === 2) {
    return [0.22, 0.78, 0.18, 0.8];
  }
  return base;
}

function createFacade(frame: Frame, options: ExtrudeFacadeOptions | undefined): Facade | undefined {
  if (options === undefined) {
    return undefined;
  }
  const pane = pick(options.pane, [0.18, 0.82, 0.22, 0.78]);
  return {
    floorHeight: pick(options.floorHeight, 3.5),
    bayWidth: pick(options.bayWidth, 3.4),
    glass: rgbOf(pick(options.glass, '#243244')),
    lit: rgbOf(pick(options.lit, '#ffd08a')),
    litAlt: rgbOf(pick(options.litAlt, '#ffb45e')),
    amount: resolveLitAmount(frame, options.litAmount),
    seed: pick(options.seed, 7),
    pane,
    paneKey: pane.join(','),
    minPixels: pick(options.minPixels, 18),
  };
}

function resolveCamera(frame: Frame, camera: ExtrudeCamera | undefined): Camera3D {
  if (typeof camera === 'function') {
    return camera(frame);
  }
  return camera ?? frame.camera3d;
}

function createFog(options: ExtrudeFogOptions | undefined): Fog | undefined {
  if (options === undefined || !(options.far > options.near)) {
    return undefined;
  }
  return {
    color: options.color,
    rgb: rgbOf(options.color),
    near: options.near,
    far: options.far,
    strength: Math.max(0, Math.min(1, options.strength ?? 1)),
  };
}

function styleFor(
  options: ExtrudeOptions | PrismOptions,
  roofText: string,
  wallText: string | undefined,
): SolidStyle {
  const roof = rgbOf(roofText);
  return {
    roof,
    wall: wallText === undefined ? undefined : rgbOf(wallText),
    wallAlpha: options.wallAlpha ?? 1,
    stroke: options.stroke === undefined ? shadeRgb(roof, 0.45) : rgbOf(options.stroke),
    lineWidth: options.lineWidth ?? 1,
  };
}

function wallFactor(sun: Sun, nx: number, ny: number): number {
  const dot = nx * sun.light[0] + ny * sun.light[1];
  return 0.58 + 0.42 * Math.max(0, dot);
}

function wallFillLegacy(style: SolidStyle, sun: Sun | undefined, nx: number, ny: number): Rgb {
  if (sun === undefined) {
    return style.wall === undefined ? shadeRgb(style.roof, 0.78) : style.wall;
  }
  return shadeRgb(style.wall ?? style.roof, wallFactor(sun, nx, ny));
}

function shadeTriple(albedo: Rgb, lighting: Lighting, skyK: number, bounceK: number): Rgb {
  const out: Rgb = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    out[i] = albedo[i]! * ((lighting.sky[i]! * skyK + lighting.bounce[i]! * bounceK) / 255);
  }
  return out;
}

function litShade(albedo: Rgb, lighting: Lighting, lambert: number): ShadeSet {
  const sunK = lighting.ambient + lighting.gain * Math.max(0, lambert);
  const amb = lighting.ambient;
  const warmK = lighting.bounceAmount;
  return {
    lit: shadeTriple(albedo, lighting, sunK, warmK * 0.3),
    shade: shadeTriple(albedo, lighting, amb, 0),
    warm: shadeTriple(albedo, lighting, amb * 0.55, warmK),
  };
}

function fogAt(state: BuildState, x: number, y: number, toMetres: number): number {
  const fog = state.fog;
  if (fog === undefined) {
    return 0;
  }
  const distance = Math.hypot(x - state.cameraX, y - state.cameraY) * toMetres;
  const t = (distance - fog.near) / (fog.far - fog.near);
  return Math.max(0, Math.min(1, t)) * fog.strength;
}

function isShaded(state: BuildState, x: number, y: number, z: number): boolean {
  return state.occlusion !== undefined && state.occlusion.shadowed(x, y, z);
}

function projectPoint(state: BuildState, x: number, y: number, z: number): boolean {
  const dx = x - state.tx;
  const dy = y - state.ty;
  const depth = dx * state.fx + dy * state.fy + z * state.fz + state.distance;
  if (!(depth > 1e-4)) {
    out.depth = depth;
    return false;
  }
  const cx = dx * state.rx + dy * state.ry + z * state.rz;
  const cy = dx * state.ux + dy * state.uy + z * state.uz;
  const scale = state.focal / depth;
  const ox = state.halfW + cx * scale - state.rcx;
  const oy = state.halfH - cy * scale - state.rcy;
  out.x = state.rcx + ox * state.rollCos - oy * state.rollSin;
  out.y = state.rcy + ox * state.rollSin + oy * state.rollCos;
  out.depth = depth;
  return true;
}

function pushPoint(state: BuildState, x: number, y: number): void {
  if (state.pointCount + 2 > state.points.length) {
    const grown = new Float64Array(state.points.length * 2);
    grown.set(state.points);
    state.points = grown;
  }
  state.points[state.pointCount++] = x;
  state.points[state.pointCount++] = y;
}

function pushShadowPoint(state: BuildState, x: number, y: number): void {
  if (state.shadowPointCount + 2 > state.shadowPoints.length) {
    const grown = new Float64Array(state.shadowPoints.length * 2);
    grown.set(state.shadowPoints);
    state.shadowPoints = grown;
  }
  state.shadowPoints[state.shadowPointCount++] = x;
  state.shadowPoints[state.shadowPointCount++] = y;
}

function allocFace(state: BuildState): FaceRec {
  if (state.faceCount < state.faces.length) {
    return state.faces[state.faceCount++]!;
  }
  const face: FaceRec = {
    start: 0,
    count: 0,
    depth: 0,
    fill: [0, 0, 0],
    fillEnd: null,
    stroke: null,
    lineWidth: 0,
    alpha: 1,
    detail: null,
  };
  state.faces.push(face);
  state.faceCount++;
  return face;
}

function allocDetail(state: BuildState): DetailRec {
  if (state.detailCount < state.detailPool.length) {
    return state.detailPool[state.detailCount++]!;
  }
  const detail: DetailRec = {
    start: 0,
    rows: 1,
    cols: 1,
    pane: [0.18, 0.82, 0.22, 0.78],
    litCount: 0,
    totalCount: 0,
    order: EMPTY_ORDER,
    affine: true,
    x0: 0,
    y0: 0,
    ax: 0,
    ay: 0,
    bx: 0,
    by: 0,
    g: 0,
    h: 0,
    a: 0,
    b: 0,
    d: 0,
    e: 0,
    unlitTop: [0, 0, 0],
    unlitBottom: [0, 0, 0],
    lit: [0, 0, 0],
    litAlt: [0, 0, 0],
    stripFill: [0, 0, 0],
    stripAlpha: 0,
    runs: [],
    glassGradient: undefined,
    mullion: [0, 0, 0],
  };
  state.detailPool.push(detail);
  state.detailCount++;
  return detail;
}

function pushFace(input: FacePush): FaceRec | undefined {
  const { state, start, count } = input;
  const pts = state.points;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = pts[start + i * 2]!;
    const y = pts[start + i * 2 + 1]!;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  if (maxX < -1 || minX > state.width + 1 || maxY < -1 || minY > state.height + 1) {
    state.pointCount = start;
    return undefined;
  }
  const face = allocFace(state);
  face.start = start;
  face.count = count;
  face.depth = input.depth;
  face.fill = input.fill;
  face.fillEnd = input.fillEnd;
  face.stroke = input.stroke;
  face.lineWidth = input.lineWidth;
  face.alpha = input.alpha;
  face.detail = null;
  return face;
}

function facadeHash(seed: number, row: number, col: number): number {
  const raw = Math.sin(seed * 12.9898 + row * 78.233 + col * 37.719) * 43758.5453;
  return raw - Math.floor(raw);
}

function lowerBound(sorted: Float32Array, value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid]! < value) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

interface FacadeKey {
  seed: number;
  rows: number;
  cols: number;
  paneKey: string;
}

function matchesState(state: FacadeState, key: FacadeKey): boolean {
  return (
    state.seed === key.seed &&
    state.rows === key.rows &&
    state.cols === key.cols &&
    state.paneKey === key.paneKey
  );
}

function buildFacadeState(seed: number, rows: number, cols: number, paneKey: string): FacadeState {
  const total = rows * cols;
  const hashes = new Float32Array(total);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      hashes[row * cols + col] = facadeHash(seed, row, col);
    }
  }
  const indices: number[] = new Array(total);
  for (let i = 0; i < total; i++) {
    indices[i] = i;
  }
  indices.sort((a, b) => hashes[a]! - hashes[b]!);
  const sorted = new Float32Array(total);
  const order = new Uint16Array(total);
  for (let i = 0; i < total; i++) {
    const idx = indices[i]!;
    sorted[i] = hashes[idx]!;
    order[i] = idx;
  }
  return { seed, rows, cols, paneKey, sorted, order };
}

function wallCacheFor(ring: RingGeom, edge: number): WallCache {
  let cache = ringCaches.get(ring);
  if (cache === undefined) {
    cache = { walls: new Array<WallCache | undefined>(ring.count) };
    ringCaches.set(ring, cache);
  }
  let wall = cache.walls[edge];
  if (wall === undefined) {
    wall = { states: [] };
    cache.walls[edge] = wall;
  }
  return wall;
}

function facadeStateFor(ring: RingGeom, edge: number, key: FacadeKey): FacadeState {
  const wall = wallCacheFor(ring, edge);
  for (const state of wall.states) {
    if (matchesState(state, key)) {
      return state;
    }
  }
  const state = buildFacadeState(key.seed, key.rows, key.cols, key.paneKey);
  wall.states.push(state);
  if (wall.states.length > MAX_FACADE_STATES) {
    wall.states.shift();
  }
  return state;
}

function setupDetailMap(detail: DetailRec, pts: Float64Array, start: number): void {
  const x0 = pts[start]!;
  const y0 = pts[start + 1]!;
  const x1 = pts[start + 2]!;
  const y1 = pts[start + 3]!;
  const x2 = pts[start + 4]!;
  const y2 = pts[start + 5]!;
  const x3 = pts[start + 6]!;
  const y3 = pts[start + 7]!;
  detail.x0 = x0;
  detail.y0 = y0;
  detail.ax = x1 - x0;
  detail.ay = y1 - y0;
  detail.bx = x3 - x0;
  detail.by = y3 - y0;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  if ((Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) || Math.abs(den) < 1e-9) {
    detail.affine = true;
    return;
  }
  detail.affine = false;
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  detail.g = g;
  detail.h = h;
  detail.a = x1 - x0 + g * x1;
  detail.b = x3 - x0 + h * x3;
  detail.d = y1 - y0 + g * y1;
  detail.e = y3 - y0 + h * y3;
}

function mapX(detail: DetailRec, u: number, v: number): number {
  if (detail.affine) {
    return detail.x0 + detail.ax * u + detail.bx * v;
  }
  const w = detail.g * u + detail.h * v + 1;
  return (detail.a * u + detail.b * v + detail.x0) / w;
}

function mapY(detail: DetailRec, u: number, v: number): number {
  if (detail.affine) {
    return detail.y0 + detail.ay * u + detail.by * v;
  }
  const w = detail.g * u + detail.h * v + 1;
  return (detail.d * u + detail.e * v + detail.y0) / w;
}

function appendQuad(
  d: string,
  detail: DetailRec,
  box: readonly [number, number, number, number],
): string {
  const [u0, u1, v0, v1] = box;
  const ax = mapX(detail, u0, v1);
  const ay = mapY(detail, u0, v1);
  const bx = mapX(detail, u1, v1);
  const by = mapY(detail, u1, v1);
  const cx = mapX(detail, u1, v0);
  const cy = mapY(detail, u1, v0);
  const dx = mapX(detail, u0, v0);
  const dy = mapY(detail, u0, v0);
  return `${d}M${fmt(ax)} ${fmt(ay)}L${fmt(bx)} ${fmt(by)}L${fmt(cx)} ${fmt(cy)}L${fmt(dx)} ${fmt(dy)}z`;
}

function hullCross(o: number, a: number, b: number): number {
  return (
    (hullPoints[a * 2]! - hullPoints[o * 2]!) * (hullPoints[b * 2 + 1]! - hullPoints[o * 2 + 1]!) -
    (hullPoints[a * 2 + 1]! - hullPoints[o * 2 + 1]!) * (hullPoints[b * 2]! - hullPoints[o * 2]!)
  );
}

function hullPush(stack: number[], point: number): void {
  while (
    stack.length >= 2 &&
    hullCross(stack[stack.length - 2]!, stack[stack.length - 1]!, point) <= 0
  ) {
    stack.pop();
  }
  stack.push(point);
}

function buildHull(ring: RingGeom, sun: Sun, zBase: number, zTop: number): number {
  const offset = (zTop - zBase) * sun.stretch;
  const ox = sun.shadow[0] * offset;
  const oy = sun.shadow[1] * offset;
  const count = ring.count;
  const pts = ring.points;
  hullPoints.length = 0;
  for (let i = 0; i < count; i++) {
    hullPoints.push(pts[i * 2]!, pts[i * 2 + 1]!);
  }
  for (let i = 0; i < count; i++) {
    hullPoints.push(pts[i * 2]! + ox, pts[i * 2 + 1]! + oy);
  }
  const total = count * 2;
  hullSorted.length = 0;
  for (let i = 0; i < total; i++) {
    hullSorted.push(i);
  }
  hullSorted.sort(
    (a, b) =>
      hullPoints[a * 2]! - hullPoints[b * 2]! || hullPoints[a * 2 + 1]! - hullPoints[b * 2 + 1]!,
  );
  hullLower.length = 0;
  for (let i = 0; i < total; i++) {
    hullPush(hullLower, hullSorted[i]!);
  }
  hullUpper.length = 0;
  for (let i = total - 2; i >= 0; i--) {
    hullPush(hullUpper, hullSorted[i]!);
  }
  hullLower.pop();
  hullUpper.pop();
  return hullLower.length + hullUpper.length;
}

function pushHullStack(state: BuildState, stack: number[], zBase: number): boolean {
  for (const idx of stack) {
    if (!projectPoint(state, hullPoints[idx * 2]!, hullPoints[idx * 2 + 1]!, zBase)) {
      return false;
    }
    pushShadowPoint(state, out.x, out.y);
  }
  return true;
}

function shadowInView(state: BuildState, start: number, count: number): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = state.shadowPoints[start + i * 2]!;
    const y = state.shadowPoints[start + i * 2 + 1]!;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return maxX >= -2 && minX <= state.width + 2 && maxY >= -2 && minY <= state.height + 2;
}

function pushShadow(state: BuildState, ring: RingGeom, sun: Sun, span: Span): void {
  if (buildHull(ring, sun, span.zBase, span.zTop) < 3) {
    return;
  }
  const start = state.shadowPointCount;
  const stacked =
    pushHullStack(state, hullLower, span.zBase) && pushHullStack(state, hullUpper, span.zBase);
  const count = state.shadowPointCount - start;
  if (!stacked || !shadowInView(state, start, count)) {
    state.shadowPointCount = start;
    return;
  }
  const shadow = state.shadows[state.shadowCount] ?? { start: 0, count: 0 };
  shadow.start = start;
  shadow.count = count / 2;
  if (state.shadowCount === state.shadows.length) {
    state.shadows.push(shadow);
  }
  state.shadowCount++;
}

function pushRoof(state: BuildState, ring: RingGeom, style: SolidStyle, zTop: number): void {
  const start = state.pointCount;
  let depth = 0;
  for (let i = 0; i < ring.count; i++) {
    if (!projectPoint(state, ring.points[i * 2]!, ring.points[i * 2 + 1]!, zTop)) {
      state.pointCount = start;
      return;
    }
    pushPoint(state, out.x, out.y);
    depth += out.depth;
  }
  depth /= ring.count;
  const fog = fogAt(state, ring.cx, ring.cy, ring.toMetres);
  let fill = style.roof;
  const lighting = state.lighting;
  if (lighting !== undefined) {
    const shades = litShade(style.roof, lighting, lighting.roof);
    fill = rounded(isShaded(state, ring.cx, ring.cy, zTop) ? shades.shade : shades.lit);
  }
  pushFace({
    state,
    start,
    count: ring.count,
    depth,
    fill: fogged(fill, state.fog, fog),
    fillEnd: null,
    stroke: style.stroke === undefined ? null : fogged(style.stroke, state.fog, fog),
    lineWidth: style.lineWidth,
    alpha: 1,
  });
}

function projectWall(state: BuildState, ring: RingGeom, edge: number, span: Span): number {
  const { zBase, zTop } = span;
  const a = edge;
  const b = (edge + 1) % ring.count;
  const pts = ring.points;
  const ax = pts[a * 2]!;
  const ay = pts[a * 2 + 1]!;
  const bx = pts[b * 2]!;
  const by = pts[b * 2 + 1]!;
  state.depthAcc = 0;
  const corners: [number, number, number][] = [
    [ax, ay, zBase],
    [bx, by, zBase],
    [bx, by, zTop],
    [ax, ay, zTop],
  ];
  for (const corner of corners) {
    if (!projectPoint(state, corner[0], corner[1], corner[2])) {
      return 0;
    }
    pushPoint(state, out.x, out.y);
    state.depthAcc += out.depth;
  }
  return state.depthAcc / 4;
}

function wallVisible(state: BuildState, ring: RingGeom, edge: number): boolean {
  const nx = ring.normals[edge * 2]!;
  const ny = ring.normals[edge * 2 + 1]!;
  const mx = ring.mids[edge * 2]!;
  const my = ring.mids[edge * 2 + 1]!;
  return (state.cameraX - mx) * nx + (state.cameraY - my) * ny > 0;
}

function pushLegacyWall(input: WallInput): void {
  const { state, ring, style, edge, zBase, zTop } = input;
  if (!wallVisible(state, ring, edge)) {
    return;
  }
  const start = state.pointCount;
  const depth = projectWall(state, ring, edge, { zBase, zTop });
  if (depth === 0) {
    state.pointCount = start;
    return;
  }
  const mx = ring.mids[edge * 2]!;
  const my = ring.mids[edge * 2 + 1]!;
  const fog = fogAt(state, mx, my, ring.toMetres);
  const fill = fogged(
    wallFillLegacy(style, state.sun, ring.normals[edge * 2]!, ring.normals[edge * 2 + 1]!),
    state.fog,
    fog,
  );
  pushFace({
    state,
    start,
    count: 4,
    depth,
    fill,
    fillEnd: null,
    stroke: style.lineWidth > 0 ? fill : null,
    lineWidth: Math.min(style.lineWidth, 1),
    alpha: style.wallAlpha,
  });
}

interface GridInput {
  face: FaceRec;
  ring: RingGeom;
  edge: number;
  span: Span;
  facade: Facade;
  pts: Float64Array;
}

function detailGridFor(input: GridInput): { rows: number; cols: number } | undefined {
  const { face, ring, edge, span, facade, pts } = input;
  const heightSpan = span.zTop - span.zBase;
  const heightM = heightSpan * ring.toMetres;
  const next = (edge + 1) % ring.count;
  const lengthM =
    Math.hypot(
      ring.points[next * 2]! - ring.points[edge * 2]!,
      ring.points[next * 2 + 1]! - ring.points[edge * 2 + 1]!,
    ) * ring.toMetres;
  if (heightM <= 0 || lengthM <= 0) {
    return undefined;
  }
  const s = face.start;
  const height = Math.max(Math.abs(pts[s + 7]! - pts[s + 1]!), Math.abs(pts[s + 5]! - pts[s + 3]!));
  const width = Math.max(Math.abs(pts[s + 2]! - pts[s]!), Math.abs(pts[s + 4]! - pts[s + 6]!));
  if (height < facade.minPixels || width < 2) {
    return undefined;
  }
  const rows = Math.min(
    Math.max(1, Math.round(heightM / facade.floorHeight)),
    Math.floor(height / CELL_PIXELS),
  );
  const cols = Math.min(
    Math.max(1, Math.round(lengthM / facade.bayWidth)),
    Math.floor(width / CELL_PIXELS),
  );
  return rows < 1 ? undefined : { rows, cols: Math.max(1, cols) };
}

function stripsEnabled(state: BuildState, lambert: number): boolean {
  return state.occlusion !== undefined && state.lighting !== undefined && lambert > 0;
}

function recordRun(runs: number[], runStart: number, row: number, shadowed: boolean): number {
  if (shadowed) {
    return runStart < 0 ? row : runStart;
  }
  if (runStart < 0) {
    return runStart;
  }
  runs.push(runStart, row);
  return -1;
}

function detailStrips(detail: DetailRec, input: DetailInput): void {
  const { state, ring, zBase, zTop, normalX, normalY, midX, midY, lambert } = input;
  detail.runs.length = 0;
  if (!stripsEnabled(state, lambert)) {
    return;
  }
  const offset = FACADE_OFFSET_M / ring.toMetres;
  const mx = midX + normalX * offset;
  const my = midY + normalY * offset;
  const span = zTop - zBase;
  const rows = detail.rows;
  const occlusion = state.occlusion!;
  let runStart = -1;
  for (let row = 0; row < rows; row++) {
    const z = zBase + span * ((row + 0.5) / rows);
    runStart = recordRun(detail.runs, runStart, row, occlusion.shadowed(mx, my, z));
  }
  if (runStart >= 0) {
    detail.runs.push(runStart, rows);
  }
}

function detailColours(detail: DetailRec, input: DetailInput): void {
  const { state, colours, topColour, fog } = input;
  const facade = state.facade!;
  const fogRgb = state.fog === undefined ? undefined : state.fog.rgb;
  const blend = (c: Rgb): Rgb => (fogRgb === undefined ? c : mixRgbArr(c, fogRgb, fog));
  detail.unlitTop = rounded(blend(mixRgbArr(facade.glass, topColour, 0.1)));
  detail.unlitBottom = rounded(blend(mixRgbArr(facade.glass, colours.shade, 0.26)));
  detail.lit = rounded(blend(facade.lit));
  detail.litAlt = rounded(blend(facade.litAlt));
  detail.stripFill = rounded(blend(mixRgbArr(colours.shade, [8, 12, 22], 0.35)));
  detail.stripAlpha = 0.72 * (1 - fog * 0.85);
}

function detailLitState(detail: DetailRec, input: DetailInput): void {
  const { state, ring, edge } = input;
  const facade = state.facade!;
  const seed = facade.seed + state.variant * 17.31;
  const amount = Math.min(1, facade.amount * (0.3 + 1.1 * facadeHash(seed, 0.5, 0.5)));
  if (amount <= 0) {
    detail.order = EMPTY_ORDER;
    detail.litCount = 0;
    detail.totalCount = 0;
    return;
  }
  const facadeState = facadeStateFor(ring, edge, {
    seed,
    rows: detail.rows,
    cols: detail.cols,
    paneKey: facade.paneKey,
  });
  detail.order = facadeState.order;
  detail.litCount = lowerBound(facadeState.sorted, amount * 0.62);
  detail.totalCount = lowerBound(facadeState.sorted, amount);
}

function detailGradients(detail: DetailRec, face: FaceRec, input: DetailInput): void {
  const pts = input.state.points;
  const s = face.start;
  const topX = (pts[s + 6]! + pts[s + 4]!) / 2;
  const topY = (pts[s + 7]! + pts[s + 5]!) / 2;
  const bottomX = (pts[s]! + pts[s + 2]!) / 2;
  const bottomY = (pts[s + 1]! + pts[s + 3]!) / 2;
  const ctx = input.state.ctx;
  const glass = ctx.createLinearGradient(topX, topY, bottomX, bottomY);
  glass.addColorStop(0, rgbString(detail.unlitTop));
  glass.addColorStop(1, rgbString(detail.unlitBottom));
  detail.glassGradient = glass;
  const end = face.fillEnd ?? face.fill;
  detail.mullion = rounded([
    (face.fill[0] + end[0]) / 2,
    (face.fill[1] + end[1]) / 2,
    (face.fill[2] + end[2]) / 2,
  ]);
}

function buildDetail(face: FaceRec, input: DetailInput): DetailRec | undefined {
  const { state, ring, edge, zBase, zTop } = input;
  const facade = state.facade;
  if (facade === undefined) {
    return undefined;
  }
  const geometry = detailGridFor({
    face,
    ring,
    edge,
    span: { zBase, zTop },
    facade,
    pts: state.points,
  });
  if (geometry === undefined) {
    return undefined;
  }
  const detail = allocDetail(state);
  detail.start = face.start;
  detail.rows = geometry.rows;
  detail.cols = geometry.cols;
  detail.pane = paneFor(facade.pane, state.variant);
  setupDetailMap(detail, state.points, face.start);
  detailColours(detail, input);
  detailStrips(detail, input);
  detailLitState(detail, input);
  detailGradients(detail, face, input);
  return detail;
}

interface WallPaint {
  nx: number;
  ny: number;
  mx: number;
  my: number;
  colours: ShadeSet;
  top: Rgb;
  bottom: Rgb;
  lambert: number;
  fog: number;
}

function litWallPaint(input: WallInput): WallPaint {
  const { state, ring, style, edge, zBase, zTop } = input;
  const nx = ring.normals[edge * 2]!;
  const ny = ring.normals[edge * 2 + 1]!;
  const mx = ring.mids[edge * 2]!;
  const my = ring.mids[edge * 2 + 1]!;
  const lighting = state.lighting!;
  const lambert = Math.max(0, nx * lighting.light[0] + ny * lighting.light[1]);
  const colours = litShade(style.wall ?? style.roof, lighting, lambert);
  const offset = FACADE_OFFSET_M / ring.toMetres;
  const shaded = isShaded(state, mx + nx * offset, my + ny * offset, (zBase + zTop) / 2);
  const top = shaded ? colours.shade : colours.lit;
  const bottom = shaded ? colours.warm : mixRgbArr(top, colours.shade, lighting.ao);
  const fog = fogAt(state, mx, my, ring.toMetres);
  return { nx, ny, mx, my, colours, top, bottom, lambert, fog };
}

function attachDetail(face: FaceRec, input: WallInput, paint: WallPaint): void {
  const { state, ring, edge, zBase, zTop } = input;
  face.detail =
    buildDetail(face, {
      state,
      face,
      ring,
      edge,
      zBase,
      zTop,
      normalX: paint.nx,
      normalY: paint.ny,
      midX: paint.mx,
      midY: paint.my,
      colours: paint.colours,
      topColour: paint.top,
      lambert: paint.lambert,
      fog: paint.fog,
    }) ?? null;
}

function pushLitWall(input: WallInput): void {
  const { state, ring, style, edge, zBase, zTop } = input;
  if (!wallVisible(state, ring, edge)) {
    return;
  }
  const start = state.pointCount;
  const depth = projectWall(state, ring, edge, { zBase, zTop });
  if (depth === 0) {
    state.pointCount = start;
    return;
  }
  const paint = litWallPaint(input);
  const fill = fogged(paint.top, state.fog, paint.fog);
  const face = pushFace({
    state,
    start,
    count: 4,
    depth,
    fill,
    fillEnd: fogged(paint.bottom, state.fog, paint.fog),
    stroke: style.lineWidth > 0 ? fill : null,
    lineWidth: Math.min(style.lineWidth, 1),
    alpha: style.wallAlpha,
  });
  if (face !== undefined) {
    attachDetail(face, input, paint);
  }
}

interface SolidPush {
  state: BuildState;
  rings: RingGeom[];
  style: SolidStyle;
  base: number;
  height: number;
}

function pushSolid(input: SolidPush): void {
  const { state, rings, style, base, height } = input;
  if (rings.length === 0 || height <= 1e-6) {
    return;
  }
  for (const ring of rings) {
    const span: Span = { zBase: base * ring.unit, zTop: (base + height) * ring.unit };
    pushRoof(state, ring, style, span.zTop);
    for (let edge = 0; edge < ring.count; edge++) {
      const wall: WallInput = { state, ring, style, edge, zBase: span.zBase, zTop: span.zTop };
      if (state.lighting === undefined) {
        pushLegacyWall(wall);
      } else {
        pushLitWall(wall);
      }
    }
    if (state.sun !== undefined && span.zTop > span.zBase) {
      pushShadow(state, ring, state.sun, span);
    }
  }
}

function faceSvg(state: BuildState, face: FaceRec): string {
  const pts = state.points;
  const s = face.start;
  let d = `M${fmt(pts[s]!)} ${fmt(pts[s + 1]!)}`;
  for (let i = 1; i < face.count; i++) {
    d += `L${fmt(pts[s + i * 2]!)} ${fmt(pts[s + i * 2 + 1]!)}`;
  }
  return `${d}z`;
}

function glassSvg(detail: DetailRec): string {
  const { rows, cols, pane } = detail;
  const u0 = pane[0] / cols;
  const u1 = (cols - 1 + pane[1]) / cols;
  let d = '';
  for (let row = 0; row < rows; row++) {
    d = appendQuad(d, detail, [u0, u1, (row + pane[2]) / rows, (row + pane[3]) / rows]);
  }
  return d;
}

function mullionSvg(detail: DetailRec): string {
  const { rows, cols, pane } = detail;
  if (cols < 2) {
    return '';
  }
  const v0 = pane[2] / rows;
  const v1 = (rows - 1 + pane[3]) / rows;
  let d = '';
  for (let col = 1; col < cols; col++) {
    d = appendQuad(d, detail, [(col - 1 + pane[1]) / cols, (col + pane[0]) / cols, v0, v1]);
  }
  return d;
}

function stripGaps(d: string, detail: DetailRec, r0: number, r1: number): string {
  const { rows, pane } = detail;
  d = appendQuad(d, detail, [0, 1, r0 / rows, (r0 + pane[2]) / rows]);
  for (let row = r0; row < r1 - 1; row++) {
    d = appendQuad(d, detail, [0, 1, (row + pane[3]) / rows, (row + 1 + pane[2]) / rows]);
  }
  return appendQuad(d, detail, [0, 1, (r1 - 1 + pane[3]) / rows, r1 / rows]);
}

function stripColumns(d: string, detail: DetailRec, r0: number, r1: number): string {
  const { rows, cols, pane } = detail;
  const v0 = r0 / rows;
  const v1 = r1 / rows;
  d = appendQuad(d, detail, [0, pane[0] / cols, v0, v1]);
  for (let col = 1; col < cols; col++) {
    d = appendQuad(d, detail, [(col - 1 + pane[1]) / cols, (col + pane[0]) / cols, v0, v1]);
  }
  return appendQuad(d, detail, [(cols - 1 + pane[1]) / cols, 1, v0, v1]);
}

function stripsSvg(detail: DetailRec): string {
  let d = '';
  for (let r = 0; r < detail.runs.length; r += 2) {
    const r0 = detail.runs[r]!;
    const r1 = detail.runs[r + 1]!;
    d = stripGaps(d, detail, r0, r1);
    d = stripColumns(d, detail, r0, r1);
  }
  return d;
}

function litSvg(detail: DetailRec, from: number, to: number): string {
  const { rows, cols, pane } = detail;
  let d = '';
  for (let i = from; i < to; i++) {
    const idx = detail.order[i]!;
    const row = (idx / cols) | 0;
    const col = idx - row * cols;
    d = appendQuad(d, detail, [
      (col + pane[0]) / cols,
      (col + pane[1]) / cols,
      (row + pane[2]) / rows,
      (row + pane[3]) / rows,
    ]);
  }
  return d;
}

function fillSvg(ctx: CanvasRenderingContext2D, svg: string, fill: string | CanvasGradient): void {
  if (svg.length === 0) {
    return;
  }
  const Ctor = pathCtorOf();
  if (Ctor === undefined) {
    return;
  }
  ctx.fillStyle = fill;
  ctx.fill(new Ctor(svg));
}

function paintDetail(state: BuildState, face: FaceRec, detail: DetailRec, baseAlpha: number): void {
  const ctx = state.ctx;
  fillSvg(ctx, glassSvg(detail), detail.glassGradient!);
  fillSvg(ctx, mullionSvg(detail), rgbString(detail.mullion));
  if (detail.runs.length > 0) {
    ctx.globalAlpha = baseAlpha * face.alpha * detail.stripAlpha;
    fillSvg(ctx, stripsSvg(detail), rgbString(detail.stripFill));
    ctx.globalAlpha = baseAlpha * face.alpha;
  }
  if (detail.litCount > 0) {
    fillSvg(ctx, litSvg(detail, 0, detail.litCount), rgbString(detail.lit));
  }
  if (detail.totalCount > detail.litCount) {
    fillSvg(ctx, litSvg(detail, detail.litCount, detail.totalCount), rgbString(detail.litAlt));
  }
}

function faceFill(
  ctx: CanvasRenderingContext2D,
  state: BuildState,
  face: FaceRec,
): string | CanvasGradient {
  if (face.fillEnd === null) {
    return rgbString(face.fill);
  }
  const pts = state.points;
  const s = face.start;
  const gradient = ctx.createLinearGradient(
    (pts[s + 6]! + pts[s + 4]!) / 2,
    (pts[s + 7]! + pts[s + 5]!) / 2,
    (pts[s]! + pts[s + 2]!) / 2,
    (pts[s + 1]! + pts[s + 3]!) / 2,
  );
  gradient.addColorStop(0, rgbString(face.fill));
  gradient.addColorStop(1, rgbString(face.fillEnd));
  return gradient;
}

function paintFace(state: BuildState, face: FaceRec, baseAlpha: number): void {
  const ctx = state.ctx;
  const Ctor = pathCtorOf();
  if (Ctor === undefined) {
    return;
  }
  const path = new Ctor(faceSvg(state, face));
  ctx.globalAlpha = baseAlpha * face.alpha;
  ctx.fillStyle = faceFill(ctx, state, face);
  ctx.fill(path);
  if (face.stroke !== null && face.lineWidth > 0) {
    ctx.strokeStyle = rgbString(face.stroke);
    ctx.lineWidth = face.lineWidth;
    ctx.stroke(path);
  }
  if (face.detail !== null) {
    paintDetail(state, face, face.detail, baseAlpha);
  }
}

const SHADOW_SCALE = 4;
let shadowMask: { surface: OffscreenSurface; width: number; height: number } | undefined;

function shadowMaskFor(
  width: number,
  height: number,
): { surface: OffscreenSurface; width: number; height: number } | undefined {
  const w = Math.max(1, Math.ceil(width / SHADOW_SCALE));
  const h = Math.max(1, Math.ceil(height / SHADOW_SCALE));
  if (shadowMask !== undefined && shadowMask.width === w && shadowMask.height === h) {
    return shadowMask;
  }
  const surface = createOffscreenSurface(w, h);
  if (surface === undefined) {
    return undefined;
  }
  shadowMask = { surface, width: w, height: h };
  return shadowMask;
}

function shadowSvg(state: BuildState, scale: number): string {
  const pts = state.shadowPoints;
  let d = '';
  for (let k = 0; k < state.shadowCount; k++) {
    const shadow = state.shadows[k]!;
    const s = shadow.start;
    d += `M${fmt(pts[s]! * scale)} ${fmt(pts[s + 1]! * scale)}`;
    for (let i = 1; i < shadow.count; i++) {
      d += `L${fmt(pts[s + i * 2]! * scale)} ${fmt(pts[s + i * 2 + 1]! * scale)}`;
    }
    d += 'z';
  }
  return d;
}

function paintShadows(state: BuildState, baseAlpha: number): void {
  const sun = state.sun;
  const Ctor = pathCtorOf();
  if (state.shadowCount === 0 || sun === undefined || Ctor === undefined) {
    return;
  }
  const scale = 1 / SHADOW_SCALE;
  const path = new Ctor(shadowSvg(state, scale));
  const mask = shadowMaskFor(state.width, state.height);
  if (mask === undefined) {
    return;
  }
  const mctx = mask.surface.ctx;
  mctx.clearRect(0, 0, mask.width, mask.height);
  mctx.save();
  if (sun.blur > 0) {
    mctx.filter = `blur(${sun.blur * scale}px)`;
  }
  mctx.globalAlpha = sun.alpha;
  mctx.fillStyle = sun.color;
  mctx.fill(path);
  mctx.restore();
  const ctx = state.ctx;
  ctx.save();
  ctx.globalAlpha = baseAlpha;
  ctx.drawImage(
    mask.surface.canvas,
    0,
    0,
    mask.width,
    mask.height,
    0,
    0,
    state.width,
    state.height,
  );
  ctx.restore();
}

function paint(state: BuildState, baseAlpha: number): void {
  paintShadows(state, baseAlpha);
  const order = state.order;
  order.length = state.faceCount;
  for (let i = 0; i < state.faceCount; i++) {
    order[i] = state.faces[i]!;
  }
  order.sort((a, b) => b.depth - a.depth);
  for (const face of order) {
    paintFace(state, face, baseAlpha);
  }
  state.ctx.globalAlpha = baseAlpha;
}

interface ViewState {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  tx: number;
  ty: number;
  fx: number;
  fy: number;
  fz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  distance: number;
  focal: number;
  halfW: number;
  halfH: number;
  rollCos: number;
  rollSin: number;
  rcx: number;
  rcy: number;
  cameraX: number;
  cameraY: number;
}

function projectionState(
  frame: Frame,
  basis: ReturnType<typeof cameraBasis>,
  roll: number,
): ViewState {
  return {
    ctx: frame.ctx,
    width: frame.width,
    height: frame.height,
    tx: basis.target[0],
    ty: basis.target[1],
    fx: basis.forward[0],
    fy: basis.forward[1],
    fz: basis.forward[2],
    rx: basis.right[0],
    ry: basis.right[1],
    rz: basis.right[2],
    ux: basis.up[0],
    uy: basis.up[1],
    uz: basis.up[2],
    distance: basis.distance,
    focal: basis.focal,
    halfW: frame.width / 2,
    halfH: frame.height / 2,
    rollCos: Math.cos(roll),
    rollSin: Math.sin(roll),
    rcx: frame.width / 2,
    rcy: frame.height / 2,
    cameraX: basis.target[0] - basis.forward[0] * basis.distance,
    cameraY: basis.target[1] - basis.forward[1] * basis.distance,
  };
}

function viewState(frame: Frame, camera: Camera3D, roll: number): ViewState {
  return projectionState(frame, cameraBasis(camera, frame.size), roll);
}

function createState(
  frame: Frame,
  camera: Camera3D,
  options: ExtrudeOptions | PrismOptions,
): BuildState {
  const roll = 'roll' in options && typeof options.roll === 'number' ? options.roll : 0;
  return {
    ...viewState(frame, camera, roll),
    sun: createSun(options.shadows),
    fog: createFog(options.fog),
    lighting: 'lighting' in options ? createLighting(options.lighting) : undefined,
    facade: 'facade' in options ? createFacade(frame, options.facade) : undefined,
    occlusion: 'occlusion' in options ? options.occlusion : undefined,
    variant: 0,
    points: new Float64Array(4096),
    pointCount: 0,
    faces: [],
    faceCount: 0,
    shadows: [],
    shadowCount: 0,
    shadowPoints: new Float64Array(1024),
    shadowPointCount: 0,
    detailPool: [],
    detailCount: 0,
    order: [],
    depthAcc: 0,
  };
}

function toFeatures(data: GeoJSON): GeoJSONFeature[] {
  if (data.type === 'FeatureCollection') {
    return data.features;
  }
  if (data.type === 'Feature') {
    return [data];
  }
  return [{ type: 'Feature', properties: {}, geometry: data as GeoJSONGeometry }];
}

export function drawPrism(frame: Frame, options: PrismOptions): void {
  const camera = resolveCamera(frame, options.camera3d);
  const state = createState(frame, camera, options);
  const baseAlpha = frame.ctx.globalAlpha;
  const style = styleFor(options, options.roof ?? frame.theme.accent, options.wall);
  for (const rings of footprintGeomsOf(options.base)) {
    pushSolid({ state, rings, style, base: 0, height: options.height });
  }
  paint(state, baseAlpha);
}

export function drawExtrude(frame: Frame, data: GeoJSON, options: ExtrudeOptions = {}): void {
  const camera = resolveCamera(frame, options.camera3d);
  const state = createState(frame, camera, options);
  const baseAlpha = frame.ctx.globalAlpha;
  let index = 0;
  for (const feature of toFeatures(data)) {
    index++;
    state.variant = index;
    const height = resolveHeight(feature, options.height);
    const base = resolveBase(feature, options.base);
    const style = styleFor(
      options,
      resolveRoof(frame, feature, options.roof),
      resolveWall(feature, options.wall),
    );
    for (const rings of featureGeomsOf(feature)) {
      pushSolid({ state, rings, style, base, height });
    }
  }
  paint(state, baseAlpha);
}
