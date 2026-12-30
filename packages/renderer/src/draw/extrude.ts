/** @layout Extruded 3D building and prism solids projected through the perspective camera */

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
}

export type ExtrudeCamera = Camera3D | ((frame: Frame) => Camera3D);

export interface ExtrudeOptions {
  height?: number | ((feature: GeoJSONFeature) => number);
  base?: number;
  roof?: string | ((feature: GeoJSONFeature) => string);
  wall?: string;
  wallAlpha?: number;
  stroke?: string;
  lineWidth?: number;
  shadows?: ExtrudeShadowOptions | false;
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
  camera3d?: ExtrudeCamera;
}

interface Sun {
  light: Vec2;
  shadow: Vec2;
  stretch: number;
  color: string;
  alpha: number;
}

interface SolidStyle {
  roof: string;
  wall?: string;
  wallAlpha: number;
  stroke?: string;
  lineWidth: number;
}

interface ExtrudeFace {
  points: number[];
  depth: number;
  fill: string;
  stroke?: string;
  lineWidth: number;
  alpha: number;
}

interface ExtrudeContext {
  frame: Frame;
  projector: Projector3D;
  point: ProjectedPoint3D;
  faces: ExtrudeFace[];
  shadows: ExtrudeFace[];
  cameraPos: Vec2;
  sun?: Sun;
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
}

interface WallInput {
  a: Vec2;
  b: Vec2;
  clockwise: boolean;
}

const DEFAULT_HEIGHT = 12;
const DEFAULT_STOREY_METRES = 3.2;
const DEFAULT_SHADOWS: ExtrudeShadowOptions = { azimuth: 315, elevation: 45 };
const MIN_SUN_ELEVATION = 5;
const MAX_SUN_ELEVATION = 85;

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

function resolveRoof(frame: Frame, feature: GeoJSONFeature, roof: ExtrudeOptions['roof']): string {
  if (typeof roof === 'function') {
    return roof(feature);
  }
  return roof ?? frame.theme.accent;
}

function parseHex(color: string): [number, number, number] | null {
  const hex = color.startsWith('#') ? color.slice(1) : color;
  if (hex.length !== 3 && hex.length !== 6) {
    return null;
  }
  const full = hex.length === 3 ? [...hex].map((char) => char + char).join('') : hex;
  const channels = [0, 2, 4].map((offset) => Number.parseInt(full.slice(offset, offset + 2), 16));
  return channels.some(Number.isNaN) ? null : [channels[0]!, channels[1]!, channels[2]!];
}

function shade(color: string, factor: number): string {
  const rgb = parseHex(color);
  if (!rgb) {
    return color;
  }
  const channel = (value: number) => Math.max(0, Math.min(255, Math.round(value * factor)));
  return `rgb(${channel(rgb[0])}, ${channel(rgb[1])}, ${channel(rgb[2])})`;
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
  };
}

function resolveCamera(frame: Frame, camera: ExtrudeCamera | undefined): Camera3D {
  if (typeof camera === 'function') {
    return camera(frame);
  }
  return camera ?? frame.camera3d;
}

function createContext(frame: Frame, camera: Camera3D, sun: Sun | undefined): ExtrudeContext {
  const viewport = frame.size;
  const basis = cameraBasis(camera, viewport);
  return {
    frame,
    projector: createProjector3D(camera, viewport),
    point: { x: 0, y: 0, depth: 0 },
    faces: [],
    shadows: [],
    cameraPos: [
      basis.target[0] - basis.forward[0] * basis.distance,
      basis.target[1] - basis.forward[1] * basis.distance,
    ],
    sun,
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

function styleFor(options: ExtrudeOptions | PrismOptions, roof: string): SolidStyle {
  return {
    roof,
    wall: options.wall,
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

function pushRoof(solid: SolidInput, ring: WorldRing): void {
  const corners = ring.points.map((point): Point3 => ({ x: point[0], y: point[1], z: solid.zTop }));
  const projected = projectFace(corners, solid.context);
  if (projected === null) {
    return;
  }
  const { style } = solid;
  solid.context.faces.push({
    ...projected,
    fill: style.roof,
    stroke: style.stroke,
    lineWidth: style.lineWidth,
    alpha: 1,
  });
}

function pushWall(solid: SolidInput, wall: WallInput): void {
  const edge: Vec2 = [wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]];
  const normal = edgeNormal(edge, wall.clockwise);
  const mid: Vec2 = [(wall.a[0] + wall.b[0]) / 2, (wall.a[1] + wall.b[1]) / 2];
  const { cameraPos, sun } = solid.context;
  const facing = (cameraPos[0] - mid[0]) * normal[0] + (cameraPos[1] - mid[1]) * normal[1];
  if (facing <= 0) {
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
  const fill = wallFill(solid.style, sun, normal);
  solid.context.faces.push({
    ...projected,
    fill,
    stroke: solid.style.lineWidth > 0 ? fill : undefined,
    lineWidth: Math.min(solid.style.lineWidth, 1),
    alpha: solid.style.wallAlpha,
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

function paintFace(canvas: CanvasRenderingContext2D, face: ExtrudeFace, baseAlpha: number): void {
  traceFace(canvas, face.points);
  canvas.globalAlpha = baseAlpha * face.alpha;
  canvas.fillStyle = face.fill;
  canvas.fill();
  if (face.stroke !== undefined && face.lineWidth > 0) {
    canvas.strokeStyle = face.stroke;
    canvas.lineWidth = face.lineWidth;
    canvas.stroke();
  }
}

function paintPass(
  canvas: CanvasRenderingContext2D,
  faces: ExtrudeFace[],
  baseAlpha: number,
): void {
  if (faces.length === 0) {
    return;
  }
  faces.sort((a, b) => b.depth - a.depth);
  for (const face of faces) {
    paintFace(canvas, face, baseAlpha);
  }
}

function paint(context: ExtrudeContext): void {
  const canvas = context.frame.ctx;
  const baseAlpha = canvas.globalAlpha;
  canvas.save();
  paintPass(canvas, context.shadows, baseAlpha);
  paintPass(canvas, context.faces, baseAlpha);
  canvas.restore();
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
  const context = createContext(frame, camera, createSun(options.shadows));
  pushSolid({
    context,
    rings: footprintRings(options.base),
    style: styleFor(options, options.roof ?? frame.theme.accent),
    base: 0,
    height: options.height,
  });
  paint(context);
}

export function drawExtrude(frame: Frame, data: GeoJSON, options: ExtrudeOptions = {}): void {
  const camera = resolveCamera(frame, options.camera3d);
  const context = createContext(frame, camera, createSun(options.shadows));
  const base = options.base ?? 0;
  for (const feature of toFeatures(data)) {
    const height = resolveHeight(feature, options.height);
    const style = styleFor(options, resolveRoof(frame, feature, options.roof));
    for (const rings of featurePolygons(feature)) {
      pushSolid({ context, rings, style, base, height });
    }
  }
  paint(context);
}
