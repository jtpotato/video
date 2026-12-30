/** @layout Extruded 3D prisms and buildings projected through the perspective camera */

import { clamp01, type Easing, MOTION_EASE, tween } from '../core/animation.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Camera3D } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import {
  cameraBasis,
  createProjector3D,
  type ProjectedPoint3D,
  type Projector3D,
} from '../core/projector3d.ts';
import { resolveMarkerTime, type TimeRef } from '../core/timeline.ts';
import { type LonLat, lonLatToWorld, worldUnitsPerMetre } from './projection.ts';

export type Footprint = LonLat[] | LonLat[][];

export interface PrismOptions {
  height: number;
  base?: number;
  fill?: string;
  stroke?: string;
  lineWidth?: number;
  alpha?: number;
  walls?: boolean;
  lighting?: number;
  light?: Vec2;
  progress?: number;
  camera?: Camera3D;
}

export interface RiseOptions {
  at?: TimeRef;
  duration?: number;
  stagger?: number;
  ease?: Easing;
}

export interface ExtrudeBuilding {
  footprint: Footprint;
  height: number;
  base?: number;
  fill?: string;
}

export interface ExtrudeOptions extends Omit<
  PrismOptions,
  'height' | 'base' | 'fill' | 'progress'
> {
  height?: number | ((building: ExtrudeBuilding, index: number) => number);
  base?: number | ((building: ExtrudeBuilding, index: number) => number);
  fill?: string | ((building: ExtrudeBuilding, index: number) => string | undefined);
  progress?: number;
  rise?: RiseOptions;
}

interface PrismStyle {
  fill: string;
  stroke: string;
  lineWidth: number;
  alpha: number;
  walls: boolean;
  lighting: number;
  light: Vec2;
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
  cameraPos: Vec2;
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

interface PushPrismInput {
  context: ExtrudeContext;
  footprint: Footprint;
  style: PrismStyle;
  base: number;
  height: number;
}

interface WallInput {
  a: Vec2;
  b: Vec2;
  clockwise: boolean;
  zBase: number;
  zTop: number;
}

const DEFAULT_LIGHT: Vec2 = [-0.6, -0.8];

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

function createContext(frame: Frame, camera: Camera3D): ExtrudeContext {
  const viewport = frame.size;
  const basis = cameraBasis(camera, viewport);
  return {
    frame,
    projector: createProjector3D(camera, viewport),
    point: { x: 0, y: 0, depth: 0 },
    faces: [],
    cameraPos: [
      basis.target[0] - basis.forward[0] * basis.distance,
      basis.target[1] - basis.forward[1] * basis.distance,
    ],
  };
}

function projectFace(
  corners: readonly Point3[],
  context: ExtrudeContext,
): { points: number[]; depth: number } | null {
  const points: number[] = [];
  let depthSum = 0;
  for (const corner of corners) {
    const { x, y, z } = corner;
    if (!context.projector.project(x, y, z, context.point)) {
      return null;
    }
    points.push(context.point.x, context.point.y);
    depthSum += context.point.depth;
  }
  return { points, depth: depthSum / corners.length };
}

type StyleOptions = Pick<
  PrismOptions,
  'stroke' | 'lineWidth' | 'alpha' | 'walls' | 'lighting' | 'light'
>;

function styleFor(options: StyleOptions, fill: string): PrismStyle {
  return {
    fill,
    stroke: options.stroke ?? shade(fill, 0.45),
    lineWidth: options.lineWidth ?? 1,
    alpha: options.alpha ?? 1,
    walls: options.walls ?? true,
    lighting: options.lighting ?? 0.4,
    light: options.light ?? DEFAULT_LIGHT,
  };
}

function pushRoof(input: PushPrismInput, ring: WorldRing, zTop: number): void {
  const corners = ring.points.map((point): Point3 => ({ x: point[0], y: point[1], z: zTop }));
  const projected = projectFace(corners, input.context);
  if (projected === null) {
    return;
  }
  const { style } = input;
  input.context.faces.push({
    ...projected,
    fill: style.fill,
    stroke: style.stroke,
    lineWidth: style.lineWidth,
    alpha: style.alpha,
  });
}

function wallFactor(style: PrismStyle, normal: Vec2): number {
  const dot = normal[0] * style.light[0] + normal[1] * style.light[1];
  const lit = 0.55 + 0.45 * Math.max(0, dot);
  return 1 - style.lighting * (1 - lit);
}

function pushWall(input: PushPrismInput, wall: WallInput): void {
  const edge: Vec2 = [wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]];
  const normal = edgeNormal(edge, wall.clockwise);
  const mid: Vec2 = [(wall.a[0] + wall.b[0]) / 2, (wall.a[1] + wall.b[1]) / 2];
  const { cameraPos, faces } = input.context;
  const facing = (cameraPos[0] - mid[0]) * normal[0] + (cameraPos[1] - mid[1]) * normal[1];
  if (facing <= 0) {
    return;
  }
  const { a, b, zBase, zTop } = wall;
  const projected = projectFace(
    [
      { x: a[0], y: a[1], z: zBase },
      { x: b[0], y: b[1], z: zBase },
      { x: b[0], y: b[1], z: zTop },
      { x: a[0], y: a[1], z: zTop },
    ],
    input.context,
  );
  if (projected === null) {
    return;
  }
  const fill = shade(input.style.fill, wallFactor(input.style, normal));
  faces.push({
    ...projected,
    fill,
    stroke: fill,
    lineWidth: Math.min(input.style.lineWidth, 1),
    alpha: input.style.alpha,
  });
}

function pushWalls(input: PushPrismInput, ring: WorldRing, zBase: number, zTop: number): void {
  const { points, clockwise } = ring;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    pushWall(input, { a, b, clockwise, zBase, zTop });
  }
}

function pushRing(input: PushPrismInput, ring: WorldRing, zBase: number, zTop: number): void {
  pushRoof(input, ring, zTop);
  if (input.style.walls) {
    pushWalls(input, ring, zBase, zTop);
  }
}

function pushPrism(input: PushPrismInput): void {
  const rings = footprintRings(input.footprint);
  if (rings.length === 0 || input.height <= 1e-6) {
    return;
  }
  const unit = worldUnitsPerMetre(averageLat(rings[0]!));
  const zBase = input.base * unit;
  const zTop = (input.base + input.height) * unit;
  for (const ring of rings) {
    pushRing(input, toWorldRing(ring), zBase, zTop);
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

function paintFaces(context: ExtrudeContext): void {
  if (context.faces.length === 0) {
    return;
  }
  context.faces.sort((a, b) => b.depth - a.depth);
  const canvas = context.frame.ctx;
  const baseAlpha = canvas.globalAlpha;
  canvas.save();
  for (const face of context.faces) {
    paintFace(canvas, face, baseAlpha);
  }
  canvas.restore();
}

export function drawPrism(frame: Frame, footprint: Footprint, options: PrismOptions): void {
  const context = createContext(frame, options.camera ?? frame.camera3d);
  const fill = options.fill ?? frame.theme.accent;
  pushPrism({
    context,
    footprint,
    style: styleFor(options, fill),
    base: options.base ?? 0,
    height: options.height * clamp01(options.progress ?? 1),
  });
  paintFaces(context);
}

function resolveNumber(
  value: number | ((building: ExtrudeBuilding, index: number) => number) | undefined,
  building: ExtrudeBuilding,
  index: number,
  fallback: number,
): number {
  if (typeof value === 'function') {
    return value(building, index);
  }
  return value ?? fallback;
}

function resolveFill(
  value: ExtrudeOptions['fill'],
  building: ExtrudeBuilding,
  index: number,
  fallback: string,
): string {
  const chosen = typeof value === 'function' ? value(building, index) : value;
  return chosen ?? building.fill ?? fallback;
}

function riseProgress(frame: Frame, rise: RiseOptions | undefined, index: number): number {
  if (rise === undefined) {
    return 1;
  }
  const at = resolveMarkerTime(rise.at ?? 0, frame.markers);
  const start = at + index * (rise.stagger ?? 0);
  const duration = rise.duration ?? 0.8;
  frame.recordTimeUse({ kind: 'tween', ref: rise.at ?? 0, start, end: start + duration });
  return tween(frame.time, start, duration, rise.ease ?? MOTION_EASE);
}

export function drawExtrude(
  frame: Frame,
  buildings: readonly ExtrudeBuilding[],
  options: ExtrudeOptions = {},
): void {
  const context = createContext(frame, options.camera ?? frame.camera3d);
  const globalProgress = clamp01(options.progress ?? 1);
  buildings.forEach((building, index) => {
    const fill = resolveFill(options.fill, building, index, frame.theme.accent);
    const progress = globalProgress * riseProgress(frame, options.rise, index);
    pushPrism({
      context,
      footprint: building.footprint,
      style: styleFor(options, fill),
      base: resolveNumber(options.base, building, index, building.base ?? 0),
      height: resolveNumber(options.height, building, index, building.height) * progress,
    });
  });
  paintFaces(context);
}
