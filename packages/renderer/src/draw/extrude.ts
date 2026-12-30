/** @layout Extruded 3D building and prism solids with sun lighting, facades, shadows, and fog */

import type { Vec2 } from '../core/camera.ts';
import type { Camera3D } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import {
  cameraBasis,
  createProjector3D,
  type ProjectedPoint3D,
  type Projector3D,
} from '../core/projector3d.ts';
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
  shadows?: ExtrudeShadowOptions | false;
  fog?: ExtrudeFogOptions;
  camera3d?: ExtrudeCamera;
}

type Rgb = [number, number, number];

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
  minPixels: number;
}

interface SolidStyle {
  roof: string;
  wall?: string;
  wallAlpha: number;
  stroke?: string;
  lineWidth: number;
}

interface Fog {
  color: string;
  near: number;
  far: number;
  strength: number;
}

interface WallDetail {
  strips: number[][];
  unlit: number[][];
  lit: number[][];
  litAlt: number[][];
  unlitTop: Rgb;
  unlitBottom: Rgb;
  litFill: Rgb;
  litAltFill: Rgb;
  stripFill: Rgb;
  stripAlpha: number;
  top: Vec2;
  bottom: Vec2;
}

interface ExtrudeFace {
  points: number[];
  depth: number;
  fill: string;
  fillEnd?: string;
  stroke?: string;
  lineWidth: number;
  alpha: number;
  fog: number;
  detail?: WallDetail;
}

interface ExtrudeContext {
  frame: Frame;
  projector: Projector3D;
  point: ProjectedPoint3D;
  faces: ExtrudeFace[];
  shadows: ExtrudeFace[];
  cameraPos: Vec2;
  sun?: Sun;
  fog?: Fog;
  lighting?: Lighting;
  facade?: Facade;
  occlusion?: ExtrudeOcclusion;
  variant: number;
}

interface WorldRing {
  points: Vec2[];
  clockwise: boolean;
}

interface Point3 {
  x: number;
  y: number;
  z: number;
}

interface PushSolidInput {
  context: ExtrudeContext;
  rings: LonLat[][];
  style: SolidStyle;
  base: number;
  height: number;
}

interface SolidInput {
  context: ExtrudeContext;
  style: SolidStyle;
  zBase: number;
  zTop: number;
  toMetres: number;
}

interface WallInput {
  a: Vec2;
  b: Vec2;
  clockwise: boolean;
}

interface WallPaint {
  solid: SolidInput;
  wall: WallInput;
  normal: Vec2;
  mid: Vec2;
  projected: { points: number[]; depth: number };
  albedo: Rgb;
}

interface WallDetailInput {
  context: ExtrudeContext;
  wall: WallInput;
  normal: Vec2;
  mid: Vec2;
  solid: SolidInput;
  points: number[];
  colours: ShadeSet;
  top: Rgb;
  lambert: number;
}

const DEFAULT_HEIGHT = 12;
const DEFAULT_STOREY_METRES = 3.2;
const DEFAULT_SHADOWS: ExtrudeShadowOptions = { azimuth: 315, elevation: 45 };
const MIN_SUN_ELEVATION = 5;
const MAX_SUN_ELEVATION = 85;
const CELL_PIXELS = 3;
const FACADE_OFFSET_M = 1.4;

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

function mixRgb(from: string, to: string, t: number): string {
  if (t <= 0) {
    return from;
  }
  if (t >= 1) {
    return to;
  }
  return rgbString(mixRgbArr(rgbOf(from), rgbOf(to), t));
}

function shade(color: string, factor: number): string {
  const rgb = rgbOf(color);
  return rgbString([rgb[0] * factor, rgb[1] * factor, rgb[2] * factor]);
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

function averageLat(ring: LonLat[]): number {
  let sum = 0;
  for (const point of ring) {
    sum += point[1];
  }
  return sum / ring.length;
}

function toWorldRing(ring: LonLat[]): WorldRing {
  const points = ring.map(lonLatToWorld);
  return { points, clockwise: ringArea(points) >= 0 };
}

function edgeNormal(edge: Vec2, clockwise: boolean): Vec2 {
  const length = Math.hypot(edge[0], edge[1]);
  if (length < 1e-9) {
    return [0, 0];
  }
  return clockwise ? [edge[1] / length, -edge[0] / length] : [-edge[1] / length, edge[0] / length];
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

function pick<T>(value: T | undefined, fallback: T): T {
  return value ?? fallback;
}

function resolveLitAmount(frame: Frame, amount: ExtrudeFacadeOptions['litAmount']): number {
  const value = typeof amount === 'function' ? amount(frame) : (amount ?? 0);
  return Math.max(0, Math.min(1, value));
}

function createFacade(frame: Frame, options: ExtrudeFacadeOptions | undefined): Facade | undefined {
  if (options === undefined) {
    return undefined;
  }
  return {
    floorHeight: pick(options.floorHeight, 3.5),
    bayWidth: pick(options.bayWidth, 3.4),
    glass: rgbOf(pick(options.glass, '#243244')),
    lit: rgbOf(pick(options.lit, '#ffd08a')),
    litAlt: rgbOf(pick(options.litAlt, '#ffb45e')),
    amount: resolveLitAmount(frame, options.litAmount),
    seed: pick(options.seed, 7),
    pane: pick(options.pane, [0.18, 0.82, 0.22, 0.78]),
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
    near: options.near,
    far: options.far,
    strength: Math.max(0, Math.min(1, options.strength ?? 1)),
  };
}

function fogAt(context: ExtrudeContext, at: Vec2, toMetres: number): number {
  const { fog, cameraPos } = context;
  if (fog === undefined) {
    return 0;
  }
  const distance = Math.hypot(at[0] - cameraPos[0], at[1] - cameraPos[1]) * toMetres;
  const t = (distance - fog.near) / (fog.far - fog.near);
  return Math.max(0, Math.min(1, t)) * fog.strength;
}

function createContext(options: {
  frame: Frame;
  camera: Camera3D;
  sun: Sun | undefined;
  fog: Fog | undefined;
  lighting: Lighting | undefined;
  facade: Facade | undefined;
  occlusion: ExtrudeOcclusion | undefined;
}): ExtrudeContext {
  const viewport = options.frame.size;
  const basis = cameraBasis(options.camera, viewport);
  return {
    frame: options.frame,
    projector: createProjector3D(options.camera, viewport),
    point: { x: 0, y: 0, depth: 0 },
    faces: [],
    shadows: [],
    cameraPos: [
      basis.target[0] - basis.forward[0] * basis.distance,
      basis.target[1] - basis.forward[1] * basis.distance,
    ],
    sun: options.sun,
    fog: options.fog,
    lighting: options.lighting,
    facade: options.facade,
    occlusion: options.occlusion,
    variant: 0,
  };
}

function projectFace(
  corners: readonly Point3[],
  context: ExtrudeContext,
): { points: number[]; depth: number } | null {
  const points: number[] = [];
  let depthSum = 0;
  for (const corner of corners) {
    if (!context.projector.project(corner.x, corner.y, corner.z, context.point)) {
      return null;
    }
    points.push(context.point.x, context.point.y);
    depthSum += context.point.depth;
  }
  return { points, depth: depthSum / corners.length };
}

function styleFor(
  options: ExtrudeOptions | PrismOptions,
  roof: string,
  wall: string | undefined,
): SolidStyle {
  return {
    roof,
    wall,
    wallAlpha: options.wallAlpha ?? 1,
    stroke: options.stroke ?? shade(roof, 0.45),
    lineWidth: options.lineWidth ?? 1,
  };
}

function wallFactor(sun: Sun, normal: Vec2): number {
  const dot = normal[0] * sun.light[0] + normal[1] * sun.light[1];
  return 0.58 + 0.42 * Math.max(0, dot);
}

function wallFill(style: SolidStyle, sun: Sun | undefined, normal: Vec2): string {
  const base = style.wall ?? style.roof;
  if (sun === undefined) {
    return style.wall === undefined ? shade(base, 0.78) : base;
  }
  return shade(base, wallFactor(sun, normal));
}

interface ShadeSet {
  lit: Rgb;
  shade: Rgb;
  warm: Rgb;
}

function mixAt(albedo: Rgb, lighting: Lighting, index: number, terms: [number, number]): number {
  const skyK = terms[0];
  const bounceK = terms[1];
  return albedo[index]! * ((lighting.sky[index]! * skyK + lighting.bounce[index]! * bounceK) / 255);
}

function litShade(albedo: Rgb, lighting: Lighting, lambert: number): ShadeSet {
  const term = lighting.gain * Math.max(0, lambert);
  const sunK = lighting.ambient + term;
  const amb = lighting.ambient;
  const warmK = lighting.bounceAmount;
  return {
    lit: [
      mixAt(albedo, lighting, 0, [sunK, warmK * 0.3]),
      mixAt(albedo, lighting, 1, [sunK, warmK * 0.3]),
      mixAt(albedo, lighting, 2, [sunK, warmK * 0.3]),
    ],
    shade: [
      mixAt(albedo, lighting, 0, [amb, 0]),
      mixAt(albedo, lighting, 1, [amb, 0]),
      mixAt(albedo, lighting, 2, [amb, 0]),
    ],
    warm: [
      mixAt(albedo, lighting, 0, [amb * 0.55, warmK]),
      mixAt(albedo, lighting, 1, [amb * 0.55, warmK]),
      mixAt(albedo, lighting, 2, [amb * 0.55, warmK]),
    ],
  };
}

function lambertOf(lighting: Lighting, normal: Vec2): number {
  return Math.max(0, normal[0] * lighting.light[0] + normal[1] * lighting.light[1]);
}

function ringCentre(points: readonly Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point[0];
    y += point[1];
  }
  return [x / points.length, y / points.length];
}

function isShaded(context: ExtrudeContext, at: Vec2, z: number): boolean {
  return context.occlusion !== undefined && context.occlusion.shadowed(at[0], at[1], z);
}

function pushRoof(solid: SolidInput, ring: WorldRing): void {
  const corners = ring.points.map((point): Point3 => ({ x: point[0], y: point[1], z: solid.zTop }));
  const projected = projectFace(corners, solid.context);
  if (projected === null) {
    return;
  }
  const { style, context } = solid;
  const centre = ringCentre(ring.points);
  const fog = fogAt(context, centre, solid.toMetres);
  const fill = roofFill(solid, centre);
  context.faces.push({
    ...projected,
    fill,
    stroke: style.stroke,
    lineWidth: style.lineWidth,
    alpha: 1,
    fog,
  });
}

function roofFill(solid: SolidInput, centre: Vec2): string {
  const { style, context } = solid;
  const lighting = context.lighting;
  if (lighting === undefined) {
    return style.roof;
  }
  const { lit, shade } = litShade(rgbOf(style.roof), lighting, lighting.roof);
  const shaded = isShaded(context, centre, solid.zTop);
  return rgbString(shaded ? shade : lit);
}

function pushLegacyWall(solid: SolidInput, paint: WallPaint): void {
  const { style, context } = solid;
  const fill = wallFill(style, context.sun, paint.normal);
  context.faces.push({
    ...paint.projected,
    fill,
    stroke: style.lineWidth > 0 ? fill : undefined,
    lineWidth: Math.min(style.lineWidth, 1),
    alpha: style.wallAlpha,
    fog: fogAt(context, paint.mid, solid.toMetres),
  });
}

function pushWall(solid: SolidInput, wall: WallInput): void {
  const edge: Vec2 = [wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]];
  const normal = edgeNormal(edge, wall.clockwise);
  const mid: Vec2 = [(wall.a[0] + wall.b[0]) / 2, (wall.a[1] + wall.b[1]) / 2];
  const { cameraPos } = solid.context;
  if ((cameraPos[0] - mid[0]) * normal[0] + (cameraPos[1] - mid[1]) * normal[1] <= 0) {
    return;
  }
  const { a, b } = wall;
  const { zBase, zTop } = solid;
  const projected = projectFace(
    [
      { x: a[0], y: a[1], z: zBase },
      { x: b[0], y: b[1], z: zBase },
      { x: b[0], y: b[1], z: zTop },
      { x: a[0], y: a[1], z: zTop },
    ],
    solid.context,
  );
  if (projected === null) {
    return;
  }
  const albedo = rgbOf(solid.style.wall ?? solid.style.roof);
  const paint: WallPaint = { solid, wall, normal, mid, projected, albedo };
  if (solid.context.lighting === undefined) {
    pushLegacyWall(solid, paint);
    return;
  }
  pushLitWall(paint);
}

function pushLitWall(paint: WallPaint): void {
  const { solid, normal, mid, projected, albedo } = paint;
  const { context, style } = solid;
  const lighting = context.lighting!;
  const lambert = lambertOf(lighting, normal);
  const colours = litShade(albedo, lighting, lambert);
  const offset = FACADE_OFFSET_M / solid.toMetres;
  const shaded = isShaded(
    context,
    [mid[0] + normal[0] * offset, mid[1] + normal[1] * offset],
    (solid.zBase + solid.zTop) / 2,
  );
  const top = shaded ? colours.shade : colours.lit;
  const bottom = shaded ? colours.warm : mixRgbArr(top, colours.shade, lighting.ao);
  const fog = fogAt(context, mid, solid.toMetres);
  const detail = buildWallDetail({
    context,
    wall: paint.wall,
    normal,
    mid,
    solid,
    points: projected.points,
    colours,
    top,
    lambert,
  });
  const fill = rgbString(top);
  context.faces.push({
    ...projected,
    fill,
    fillEnd: rgbString(bottom),
    stroke: style.lineWidth > 0 ? fill : undefined,
    lineWidth: Math.min(style.lineWidth, 1),
    alpha: style.wallAlpha,
    fog,
    detail,
  });
}

function pushWalls(solid: SolidInput, ring: WorldRing): void {
  const { points, clockwise } = ring;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    pushWall(solid, { a, b, clockwise });
  }
}

function cross(o: Vec2, a: Vec2, b: Vec2): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function keepTurn(stack: Vec2[], point: Vec2): void {
  while (
    stack.length >= 2 &&
    cross(stack[stack.length - 2]!, stack[stack.length - 1]!, point) <= 0
  ) {
    stack.pop();
  }
  stack.push(point);
}

function convexHull(points: Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length <= 2) {
    return sorted;
  }
  const lower: Vec2[] = [];
  for (const point of sorted) {
    keepTurn(lower, point);
  }
  const upper: Vec2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    keepTurn(upper, sorted[i]!);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function pushShadow(solid: SolidInput, ring: WorldRing, sun: Sun): void {
  const offset = (solid.zTop - solid.zBase) * sun.stretch;
  const shifted = ring.points.map((point): Vec2 => [
    point[0] + sun.shadow[0] * offset,
    point[1] + sun.shadow[1] * offset,
  ]);
  const hull = convexHull([...ring.points, ...shifted]);
  if (hull.length < 3) {
    return;
  }
  const corners = hull.map((point): Point3 => ({ x: point[0], y: point[1], z: solid.zBase }));
  const projected = projectFace(corners, solid.context);
  if (projected === null) {
    return;
  }
  solid.context.shadows.push({
    ...projected,
    fill: sun.color,
    lineWidth: 0,
    alpha: sun.alpha,
    fog: fogAt(solid.context, ringCentre(hull), solid.toMetres),
  });
}

function pushRing(solid: SolidInput, ring: WorldRing): void {
  pushRoof(solid, ring);
  pushWalls(solid, ring);
  const { sun } = solid.context;
  if (sun !== undefined && solid.zTop > solid.zBase) {
    pushShadow(solid, ring, sun);
  }
}

function pushSolid(input: PushSolidInput): void {
  if (input.rings.length === 0 || input.height <= 1e-6) {
    return;
  }
  const unit = worldUnitsPerMetre(averageLat(input.rings[0]!));
  const solid: SolidInput = {
    context: input.context,
    style: input.style,
    zBase: input.base * unit,
    zTop: (input.base + input.height) * unit,
    toMetres: 1 / unit,
  };
  for (const ring of input.rings) {
    pushRing(solid, toWorldRing(ring));
  }
}

function traceFace(canvas: CanvasRenderingContext2D, points: number[]): void {
  canvas.beginPath();
  canvas.moveTo(points[0]!, points[1]!);
  for (let i = 2; i < points.length; i += 2) {
    canvas.lineTo(points[i]!, points[i + 1]!);
  }
  canvas.closePath();
}

function paintFace(
  canvas: CanvasRenderingContext2D,
  face: ExtrudeFace,
  baseAlpha: number,
  fog: Fog | undefined,
): void {
  traceFace(canvas, face.points);
  canvas.globalAlpha = baseAlpha * face.alpha;
  canvas.fillStyle = faceFill(canvas, face, fog);
  canvas.fill();
  if (face.stroke !== undefined && face.lineWidth > 0) {
    canvas.strokeStyle = fog === undefined ? face.stroke : mixRgb(face.stroke, fog.color, face.fog);
    canvas.lineWidth = face.lineWidth;
    canvas.stroke();
  }
  if (face.detail !== undefined) {
    canvas.save();
    traceFace(canvas, face.points);
    canvas.clip();
    paintWallDetail(canvas, face.detail);
    canvas.restore();
  }
}

function faceFill(
  canvas: CanvasRenderingContext2D,
  face: ExtrudeFace,
  fog: Fog | undefined,
): string | CanvasGradient {
  const first = fog === undefined ? face.fill : mixRgb(face.fill, fog.color, face.fog);
  if (face.fillEnd === undefined) {
    return first;
  }
  const p = face.points;
  const topMid: Vec2 = [(p[6]! + p[4]!) / 2, (p[7]! + p[5]!) / 2];
  const bottomMid: Vec2 = [(p[0]! + p[2]!) / 2, (p[1]! + p[3]!) / 2];
  const gradient = canvas.createLinearGradient(topMid[0], topMid[1], bottomMid[0], bottomMid[1]);
  const second = fog === undefined ? face.fillEnd : mixRgb(face.fillEnd, fog.color, face.fog);
  gradient.addColorStop(0, first);
  gradient.addColorStop(1, second);
  return gradient;
}

function paintPass(
  canvas: CanvasRenderingContext2D,
  faces: ExtrudeFace[],
  baseAlpha: number,
  fog: Fog | undefined,
): void {
  if (faces.length === 0) {
    return;
  }
  faces.sort((a, b) => b.depth - a.depth);
  for (const face of faces) {
    paintFace(canvas, face, baseAlpha, fog);
  }
}

function paintShadows(context: ExtrudeContext, baseAlpha: number): void {
  const shadows = context.shadows;
  const sun = context.sun;
  if (shadows.length === 0 || sun === undefined) {
    return;
  }
  const canvas = context.frame.ctx;
  canvas.save();
  if (sun.blur > 0) {
    canvas.filter = `blur(${sun.blur}px)`;
  }
  canvas.globalAlpha = baseAlpha * sun.alpha;
  canvas.fillStyle = sun.color;
  canvas.beginPath();
  for (const face of shadows) {
    canvas.moveTo(face.points[0]!, face.points[1]!);
    for (let i = 2; i < face.points.length; i += 2) {
      canvas.lineTo(face.points[i]!, face.points[i + 1]!);
    }
    canvas.closePath();
  }
  canvas.fill();
  canvas.restore();
}

function paint(context: ExtrudeContext): void {
  const canvas = context.frame.ctx;
  const baseAlpha = canvas.globalAlpha;
  paintShadows(context, baseAlpha);
  paintPass(canvas, context.faces, baseAlpha, context.fog);
}

interface QuadRange {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

function quadOf(map: (u: number, v: number) => Vec2, range: QuadRange): number[] {
  const a = map(range.u0, range.v1);
  const b = map(range.u1, range.v1);
  const c = map(range.u1, range.v0);
  const d = map(range.u0, range.v0);
  return [a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]];
}

function wallMap(points: number[]): (u: number, v: number) => Vec2 {
  const x0 = points[0]!;
  const y0 = points[1]!;
  const x1 = points[2]!;
  const y1 = points[3]!;
  const x2 = points[4]!;
  const y2 = points[5]!;
  const x3 = points[6]!;
  const y3 = points[7]!;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) {
    return (u, v) => [x0 + (x1 - x0) * u + (x3 - x0) * v, y0 + (y1 - y0) * u + (y3 - y0) * v];
  }
  if (Math.abs(den) < 1e-9) {
    return (u, v) => [x0 + (x1 - x0) * u + (x3 - x0) * v, y0 + (y1 - y0) * u + (y3 - y0) * v];
  }
  const g = (dx3 * dy2 - dx2 * dy3) / den;
  const h = (dx1 * dy3 - dx3 * dy1) / den;
  const a = x1 - x0 + g * x1;
  const b = x3 - x0 + h * x3;
  const d = y1 - y0 + g * y1;
  const e = y3 - y0 + h * y3;
  return (u, v) => {
    const w = g * u + h * v + 1;
    return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w];
  };
}

function facadeGrid(
  input: WallDetailInput,
  facade: Facade,
  size: { width: number; height: number },
): { rows: number; cols: number } | undefined {
  const span = input.solid.zTop - input.solid.zBase;
  const heightM = span * input.solid.toMetres;
  const lengthM =
    Math.hypot(input.wall.b[0] - input.wall.a[0], input.wall.b[1] - input.wall.a[1]) *
    input.solid.toMetres;
  if (heightM <= 0 || lengthM <= 0) {
    return undefined;
  }
  const rows = Math.min(
    Math.max(1, Math.round(heightM / facade.floorHeight)),
    Math.floor(size.height / CELL_PIXELS),
  );
  const cols = Math.min(
    Math.max(1, Math.round(lengthM / facade.bayWidth)),
    Math.floor(size.width / CELL_PIXELS),
  );
  return rows < 1 ? undefined : { rows, cols: Math.max(1, cols) };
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

function facadeHash(seed: number, row: number, col: number): number {
  const raw = Math.sin(seed * 12.9898 + row * 78.233 + col * 37.719) * 43758.5453;
  return raw - Math.floor(raw);
}

function rowStrips(
  map: (u: number, v: number) => Vec2,
  input: WallDetailInput,
  rows: number,
  facade: Facade,
): { strips: number[][]; alpha: number } {
  const { occlusion, lighting } = input.context;
  const strips: number[][] = [];
  if (occlusion === undefined || lighting === undefined || input.lambert <= 0) {
    return { strips, alpha: 0 };
  }
  const span = input.solid.zTop - input.solid.zBase;
  const offset = FACADE_OFFSET_M / input.solid.toMetres;
  const nx = input.normal[0] * offset;
  const ny = input.normal[1] * offset;
  for (let row = 0; row < rows; row++) {
    const v = (row + 0.5) / rows;
    const mx = (input.wall.a[0] + input.wall.b[0]) / 2 + nx;
    const my = (input.wall.a[1] + input.wall.b[1]) / 2 + ny;
    if (occlusion.shadowed(mx, my, input.solid.zBase + span * v)) {
      strips.push(quadOf(map, { u0: 0, u1: 1, v0: row / rows, v1: (row + 1) / rows }));
    }
  }
  void facade;
  return { strips, alpha: 0.72 };
}

function buildWallDetail(input: WallDetailInput): WallDetail | undefined {
  const { context } = input;
  const facade = context.facade;
  if (facade === undefined) {
    return undefined;
  }
  const p = input.points;
  const height = Math.max(Math.abs(p[7]! - p[1]!), Math.abs(p[5]! - p[3]!));
  const width = Math.max(Math.abs(p[2]! - p[0]!), Math.abs(p[4]! - p[6]!));
  if (height < facade.minPixels || width < 2) {
    return undefined;
  }
  const grid = facadeGrid(input, facade, { width, height });
  if (grid === undefined) {
    return undefined;
  }
  const map = wallMap(p);
  const pane = paneFor(facade.pane, context.variant);
  const unlit: number[][] = [];
  const lit: number[][] = [];
  const litAlt: number[][] = [];
  const seed = facade.seed + context.variant * 17.31;
  const amount = Math.min(1, facade.amount * (0.3 + 1.1 * facadeHash(seed, 0.5, 0.5)));
  for (let row = 0; row < grid.rows; row++) {
    assignRow({ input, facade, grid, row, pane, map, unlit, lit, litAlt, seed, amount });
  }
  const bands = rowStrips(map, input, grid.rows, facade);
  return assembleDetail(input, {
    unlit,
    lit,
    litAlt,
    strips: bands.strips,
    stripAlpha: bands.alpha,
  });
}

interface RowInput {
  input: WallDetailInput;
  facade: Facade;
  grid: { rows: number; cols: number };
  row: number;
  pane: readonly [number, number, number, number];
  map: (u: number, v: number) => Vec2;
  unlit: number[][];
  lit: number[][];
  litAlt: number[][];
  seed: number;
  amount: number;
}

function assignRow(row: RowInput): void {
  const { grid, row: rowIndex, pane, map, seed, amount } = row;
  const v0 = (rowIndex + pane[2]) / grid.rows;
  const v1 = (rowIndex + pane[3]) / grid.rows;
  for (let col = 0; col < grid.cols; col++) {
    const u0 = (col + pane[0]) / grid.cols;
    const u1 = (col + pane[1]) / grid.cols;
    const quad = quadOf(map, { u0, u1, v0, v1 });
    const pick = facadeHash(seed, rowIndex, col);
    if (pick < amount) {
      (pick < amount * 0.62 ? row.lit : row.litAlt).push(quad);
    } else {
      row.unlit.push(quad);
    }
  }
}

function assembleDetail(
  input: WallDetailInput,
  parts: {
    unlit: number[][];
    lit: number[][];
    litAlt: number[][];
    strips: number[][];
    stripAlpha: number;
  },
): WallDetail {
  const { context, colours, points, top: topColour } = input;
  const facade = context.facade!;
  const fog = fogAt(context, input.mid, input.solid.toMetres);
  const fogRgb = context.fog === undefined ? undefined : rgbOf(context.fog.color);
  const blend = (c: Rgb): Rgb => (fogRgb === undefined ? c : mixRgbArr(c, fogRgb, fog));
  const top: Vec2 = [(points[6]! + points[4]!) / 2, (points[7]! + points[5]!) / 2];
  const bottom: Vec2 = [(points[0]! + points[2]!) / 2, (points[1]! + points[3]!) / 2];
  const unlitTop = mixRgbArr(facade.glass, topColour, 0.1);
  const unlitBottom = mixRgbArr(facade.glass, colours.shade, 0.26);
  return {
    strips: parts.strips,
    unlit: parts.unlit,
    lit: parts.lit,
    litAlt: parts.litAlt,
    unlitTop: blend(unlitTop),
    unlitBottom: blend(unlitBottom),
    litFill: blend(facade.lit),
    litAltFill: blend(facade.litAlt),
    stripFill: blend(mixRgbArr(colours.shade, [8, 12, 22], 0.35)),
    stripAlpha: parts.stripAlpha * (1 - fog * 0.85),
    top,
    bottom,
  };
}

function fillQuads(
  canvas: CanvasRenderingContext2D,
  quads: number[][],
  fill: string | CanvasGradient,
  alpha: number,
): void {
  if (quads.length === 0) {
    return;
  }
  canvas.beginPath();
  for (const q of quads) {
    canvas.moveTo(q[0]!, q[1]!);
    canvas.lineTo(q[2]!, q[3]!);
    canvas.lineTo(q[4]!, q[5]!);
    canvas.lineTo(q[6]!, q[7]!);
    canvas.closePath();
  }
  canvas.save();
  canvas.globalAlpha *= alpha;
  canvas.fillStyle = fill;
  canvas.fill();
  canvas.restore();
}

function paintWallDetail(canvas: CanvasRenderingContext2D, detail: WallDetail): void {
  fillQuads(canvas, detail.strips, rgbString(detail.stripFill), detail.stripAlpha);
  const gradient = canvas.createLinearGradient(
    detail.top[0],
    detail.top[1],
    detail.bottom[0],
    detail.bottom[1],
  );
  gradient.addColorStop(0, rgbString(detail.unlitTop));
  gradient.addColorStop(1, rgbString(detail.unlitBottom));
  fillQuads(canvas, detail.unlit, gradient, 1);
  fillQuads(canvas, detail.lit, rgbString(detail.litFill), 1);
  fillQuads(canvas, detail.litAlt, rgbString(detail.litAltFill), 1);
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
  const context = createContext({
    frame,
    camera,
    sun: createSun(options.shadows),
    fog: createFog(options.fog),
    lighting: undefined,
    facade: undefined,
    occlusion: undefined,
  });
  pushSolid({
    context,
    rings: footprintRings(options.base),
    style: styleFor(options, options.roof ?? frame.theme.accent, options.wall),
    base: 0,
    height: options.height,
  });
  paint(context);
}

export function drawExtrude(frame: Frame, data: GeoJSON, options: ExtrudeOptions = {}): void {
  const camera = resolveCamera(frame, options.camera3d);
  const context = createContext({
    frame,
    camera,
    sun: createSun(options.shadows),
    fog: createFog(options.fog),
    lighting: createLighting(options.lighting),
    facade: createFacade(frame, options.facade),
    occlusion: options.occlusion,
  });
  let index = 0;
  for (const feature of toFeatures(data)) {
    index++;
    context.variant = index;
    const height = resolveHeight(feature, options.height);
    const base = resolveBase(feature, options.base);
    const style = styleFor(
      options,
      resolveRoof(frame, feature, options.roof),
      resolveWall(feature, options.wall),
    );
    for (const rings of featurePolygons(feature)) {
      pushSolid({ context, rings, style, base, height });
    }
  }
  paint(context);
}
