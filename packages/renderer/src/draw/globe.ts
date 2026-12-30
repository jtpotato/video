/** @layout Orthographic globe projection, great-circle arcs, and sphere rendering */

import { clamp01 } from '../core/animation.ts';
import type { Vec2 } from '../core/camera.ts';
import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import type { GeoJSON, GeoJSONFeatureCollection, Position } from '../map/geojson.ts';
import type { WorldMapData } from '../map/layers.ts';
import type { LonLat } from '../map/projection.ts';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const MS_PER_DAY = 86400000;

export type GlobeWorld = WorldMapData | GeoJSONFeatureCollection;

export function isFeatureCollection(world: GlobeWorld): world is GeoJSONFeatureCollection {
  return (world as { type?: string }).type === 'FeatureCollection';
}

export interface GlobeArc {
  from: LonLat;
  to: LonLat;
  color?: string;
  width?: number;
  progress?: number;
}

export interface GlobePointGlow {
  radius?: number;
  intensity?: number;
  color?: string;
  additive?: boolean;
}

export interface GlobePoint {
  at: LonLat;
  label?: string;
  color?: string;
  radius?: number;
  weight?: number;
  glow?: boolean | GlobePointGlow;
}

export interface GlobeDayNight {
  at: string;
  speed?: number;
  dayAlpha?: number;
  nightAlpha?: number;
  softness?: number;
}

export interface GlobeViewOptions {
  center?: LonLat;
  rotation?: number;
  tilt?: number;
  radius?: number;
  x?: number;
  y?: number;
}

export interface GlobeView {
  position: Vec2;
  radius: number;
  center: LonLat;
  cosTilt: number;
  sinTilt: number;
}

export function resolveGlobeView(frame: Frame, options: GlobeViewOptions = {}): GlobeView {
  const base = options.center ?? [0, 0];
  const tilt = (options.tilt ?? 0) * DEG;
  return {
    position: [options.x ?? frame.width / 2, options.y ?? frame.height / 2],
    radius: options.radius ?? Math.min(frame.width, frame.height) * 0.4,
    center: [base[0] + (options.rotation ?? 0), base[1]],
    cosTilt: Math.cos(tilt),
    sinTilt: Math.sin(tilt),
  };
}

export function viewVector(lon: number, lat: number, center: LonLat): Vec3 {
  const lat0 = center[1] * DEG;
  const delta = (lon - center[0]) * DEG;
  const phi = lat * DEG;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const cosLat0 = Math.cos(lat0);
  const sinLat0 = Math.sin(lat0);
  const cosDelta = Math.cos(delta);
  return [
    cosPhi * Math.sin(delta),
    cosLat0 * sinPhi - sinLat0 * cosPhi * cosDelta,
    sinLat0 * sinPhi + cosLat0 * cosPhi * cosDelta,
  ];
}

export function viewToScreen(point: Vec3, view: GlobeView): Vec2 {
  const x = point[0] * view.cosTilt - point[1] * view.sinTilt;
  const y = point[0] * view.sinTilt + point[1] * view.cosTilt;
  return [view.position[0] + view.radius * x, view.position[1] - view.radius * y];
}

export function projectGlobe(lonLat: LonLat, view: GlobeView): Vec3 {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  const [x, y] = viewToScreen(vector, view);
  return [x, y, vector[2]];
}

export interface CapBand {
  altitude: number;
  alpha: number;
  color: string;
}

function discPath(ctx: CanvasRenderingContext2D, view: GlobeView): void {
  ctx.beginPath();
  ctx.arc(view.position[0], view.position[1], view.radius, 0, TAU);
}

function fadeColor(color: string, alpha: number): string {
  const text = color.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) {
    const raw = hex[1]!;
    const full = raw.length === 3 ? [...raw].map((char) => char + char).join('') : raw;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(text);
  if (rgb) {
    const [r, g, b] = rgb[1]!.split(',').map((part) => part.trim());
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return alpha <= 0 ? 'transparent' : color;
}

function drawGlow(frame: Frame, view: GlobeView, color: string): void {
  const { ctx } = frame;
  const [cx, cy] = view.position;
  const outer = view.radius * 1.42;
  const gradient = ctx.createRadialGradient(cx, cy, view.radius * 0.86, cx, cy, outer);
  gradient.addColorStop(0, fadeColor(color, 0));
  gradient.addColorStop(0.16, fadeColor(color, 0.55));
  gradient.addColorStop(0.42, fadeColor(color, 0.18));
  gradient.addColorStop(1, fadeColor(color, 0));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(cx, cy, outer, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawSphere(frame: Frame, view: GlobeView, color: string): void {
  const { ctx } = frame;
  ctx.save();
  ctx.fillStyle = color;
  discPath(ctx, view);
  ctx.fill();
  ctx.restore();
}

function strokeRuns(ctx: CanvasRenderingContext2D, points: readonly Vec2[]): void {
  ctx.beginPath();
  let penDown = false;
  for (const point of points) {
    if (Number.isNaN(point[0])) {
      penDown = false;
      continue;
    }
    if (penDown) {
      ctx.lineTo(point[0], point[1]);
    } else {
      ctx.moveTo(point[0], point[1]);
      penDown = true;
    }
  }
  ctx.stroke();
}

function visibleScreenPoint(lonLat: LonLat, view: GlobeView): Vec2 {
  const vector = viewVector(lonLat[0], lonLat[1], view.center);
  if (vector[2] <= 0) {
    return [Number.NaN, Number.NaN];
  }
  return viewToScreen(vector, view);
}

function drawGraticule(frame: Frame, view: GlobeView, color: string, step: number): void {
  const { ctx } = frame;
  ctx.save();
  discPath(ctx, view);
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.55;
  for (let lat = -90 + step; lat < 90; lat += step) {
    const line: Vec2[] = [];
    for (let lon = -180; lon <= 180; lon += 4) {
      line.push(visibleScreenPoint([lon, lat], view));
    }
    strokeRuns(ctx, line);
  }
  for (let lon = -180; lon < 180; lon += step) {
    const line: Vec2[] = [];
    for (let lat = -90; lat <= 90; lat += 4) {
      line.push(visibleScreenPoint([lon, lat], view));
    }
    strokeRuns(ctx, line);
  }
  ctx.restore();
}

function collectPolygons(data: GeoJSON, out: Position[][][]): void {
  if (data.type === 'FeatureCollection') {
    data.features.forEach((feature) => collectPolygons(feature, out));
    return;
  }
  if (data.type === 'Feature') {
    if (data.geometry !== null) {
      collectPolygons(data.geometry, out);
    }
    return;
  }
  if (data.type === 'Polygon') {
    out.push(data.coordinates);
    return;
  }
  if (data.type === 'MultiPolygon') {
    out.push(...data.coordinates);
    return;
  }
  if (data.type === 'GeometryCollection') {
    data.geometries.forEach((geometry) => collectPolygons(geometry, out));
  }
}

function limbScreenPoint(vector: Vec3, view: GlobeView): Vec2 {
  const length = Math.hypot(vector[0], vector[1]);
  if (length < 1e-6) {
    return viewToScreen([0, 1, 0], view);
  }
  return viewToScreen([vector[0] / length, vector[1] / length, 0], view);
}

function traceRing(
  ctx: CanvasRenderingContext2D,
  ring: readonly Position[],
  view: GlobeView,
): boolean {
  let visible = false;
  let first = true;
  for (const vertex of ring) {
    const vector = viewVector(vertex[0], vertex[1], view.center);
    if (vector[2] > 0) {
      visible = true;
    }
    const [x, y] = vector[2] >= 0 ? viewToScreen(vector, view) : limbScreenPoint(vector, view);
    if (first) {
      ctx.moveTo(x, y);
      first = false;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
  return visible;
}

function strokeRing(
  ctx: CanvasRenderingContext2D,
  ring: readonly Position[],
  view: GlobeView,
): void {
  const line: Vec2[] = ring.map((vertex) => visibleScreenPoint([vertex[0], vertex[1]], view));
  strokeRuns(ctx, line);
}

interface LandStyle {
  fill: string;
  border?: string;
}

function drawLand(frame: Frame, view: GlobeView, data: GeoJSON, style: LandStyle): void {
  const polygons: Position[][][] = [];
  collectPolygons(data, polygons);
  const { ctx } = frame;
  ctx.save();
  discPath(ctx, view);
  ctx.clip();
  ctx.fillStyle = style.fill;
  for (const polygon of polygons) {
    ctx.beginPath();
    let visible = false;
    for (const ring of polygon) {
      visible = traceRing(ctx, ring, view) || visible;
    }
    if (visible) {
      ctx.fill('evenodd');
    }
  }
  if (style.border !== undefined) {
    ctx.strokeStyle = style.border;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.65;
    for (const polygon of polygons) {
      for (const ring of polygon) {
        strokeRing(ctx, ring, view);
      }
    }
  }
  ctx.restore();
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length < 1e-9 ? [1, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

function capBasis(dir: Vec3): [Vec3, Vec3] {
  const axis: Vec3 = Math.abs(dir[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = normalize(cross(dir, axis));
  return [u, cross(dir, u)];
}

function capBoundary(dir: Vec3, c: number): Vec3[] {
  const r = Math.sqrt(Math.max(0, 1 - c * c));
  const [u, v] = capBasis(dir);
  const points: Vec3[] = [];
  const steps = 96;
  for (let index = 0; index < steps; index++) {
    const angle = (index / steps) * TAU;
    const cosA = Math.cos(angle) * r;
    const sinA = Math.sin(angle) * r;
    points.push([
      c * dir[0] + u[0] * cosA + v[0] * sinA,
      c * dir[1] + u[1] * cosA + v[1] * sinA,
      c * dir[2] + u[2] * cosA + v[2] * sinA,
    ]);
  }
  return points;
}

export function visibleRuns(points: readonly Vec3[]): number[][] {
  const start = points.findIndex((point) => point[2] <= 0);
  if (start === -1) {
    return [points.map((_, index) => index)];
  }
  const runs: number[][] = [];
  let current: number[] | null = null;
  for (let offset = 0; offset < points.length; offset++) {
    const index = (start + offset) % points.length;
    if (points[index]![2] > 0) {
      if (current === null) {
        current = [];
        runs.push(current);
      }
      current.push(index);
      continue;
    }
    current = null;
  }
  return runs;
}

function limbArc(from: number, to: number, dir: Vec3, c: number): Vec2[] {
  let delta = to - from;
  while (delta > Math.PI) {
    delta -= TAU;
  }
  while (delta < -Math.PI) {
    delta += TAU;
  }
  const mid = from + delta / 2;
  const inside = Math.cos(mid) * dir[0] + Math.sin(mid) * dir[1] <= c;
  const sweep = inside ? delta : delta > 0 ? delta - TAU : delta + TAU;
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) * 16));
  const arc: Vec2[] = [];
  for (let index = 1; index < steps; index++) {
    const angle = from + (sweep * index) / steps;
    arc.push([Math.cos(angle), Math.sin(angle)]);
  }
  return arc;
}

function capRunView(
  boundary: readonly Vec3[],
  run: readonly number[],
  dir: Vec3,
  c: number,
): Vec2[] {
  const points: Vec2[] = run.map((index) => [boundary[index]![0], boundary[index]![1]]);
  const last = boundary[run[run.length - 1]!]!;
  const first = boundary[run[0]!]!;
  const from = Math.atan2(last[1], last[0]);
  const to = Math.atan2(first[1], first[0]);
  points.push(...limbArc(from, to, dir, c));
  return points;
}

function fillScreenPolygon(
  ctx: CanvasRenderingContext2D,
  points: readonly Vec2[],
  view: GlobeView,
): void {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.closePath();
  ctx.fill();
}

export function fillCap(frame: Frame, view: GlobeView, dir: Vec3, band: CapBand): void {
  const c = Math.sin(band.altitude * DEG);
  const { ctx } = frame;
  const boundary = capBoundary(dir, c);
  const runs = visibleRuns(boundary);
  ctx.save();
  ctx.globalAlpha = band.alpha;
  ctx.fillStyle = band.color;
  if (runs.length === 1 && runs[0]!.length === boundary.length) {
    fillScreenPolygon(
      ctx,
      boundary.map((point) => viewToScreen(point, view)),
      view,
    );
  } else if (runs.length === 0) {
    if (dir[2] <= c) {
      discPath(ctx, view);
      ctx.fill();
    }
  } else {
    for (const run of runs) {
      const viewPoints = capRunView(boundary, run, dir, c);
      const screen = viewPoints.map(([x, y]) => viewToScreen([x, y, 0], view));
      fillScreenPolygon(ctx, screen, view);
    }
  }
  ctx.restore();
}

function arcPoints(from: Vec3, to: Vec3, view: GlobeView, progress: number): Vec2[] {
  const dot = Math.max(-1, Math.min(1, from[0] * to[0] + from[1] * to[1] + from[2] * to[2]));
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);
  if (sinOmega < 1e-6) {
    return [];
  }
  const steps = Math.max(8, Math.min(160, Math.ceil((omega * view.radius) / 8)));
  const points: Vec2[] = [];
  for (let index = 0; index <= steps; index++) {
    const t = (Math.min(1, progress) * index) / steps;
    const wa = Math.sin((1 - t) * omega) / sinOmega;
    const wb = Math.sin(t * omega) / sinOmega;
    const point: Vec3 = [
      from[0] * wa + to[0] * wb,
      from[1] * wa + to[1] * wb,
      from[2] * wa + to[2] * wb,
    ];
    points.push(point[2] > 0 ? viewToScreen(point, view) : [Number.NaN, Number.NaN]);
  }
  return points;
}

function drawArcs(frame: Frame, view: GlobeView, arcs: readonly GlobeArc[]): void {
  const { ctx } = frame;
  ctx.save();
  ctx.lineCap = 'round';
  for (const arc of arcs) {
    const progress = arc.progress ?? 1;
    if (progress <= 0) {
      continue;
    }
    const from = viewVector(arc.from[0], arc.from[1], view.center);
    const to = viewVector(arc.to[0], arc.to[1], view.center);
    ctx.strokeStyle = arc.color ?? frame.theme.accent;
    ctx.lineWidth = arc.width ?? 2.5;
    ctx.globalAlpha = 0.9;
    strokeRuns(ctx, arcPoints(from, to, view, progress));
  }
  ctx.restore();
}

function pointRadius(point: GlobePoint): number {
  const base = point.radius ?? 6;
  const weight = Math.sqrt(Math.max(0.01, point.weight ?? 1));
  return base * weight;
}

interface SunState {
  direction: Vec3;
  soft: number;
  dayAlpha: number;
  nightAlpha: number;
}

function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

function sunVector(date: Date, center: LonLat): Vec3 {
  const day = 1 + (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 1)) / MS_PER_DAY;
  const declination = -23.44 * Math.cos(DEG * (360 / 365) * (day + 10));
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const b = DEG * (360 / 365) * (day - 81);
  const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  return viewVector(wrapLon(15 * (12 - hours - eot / 60)), declination, center);
}

function resolveSun(
  dayNight: GlobeDayNight | undefined,
  view: GlobeView,
  time: number,
): SunState | undefined {
  if (dayNight === undefined) {
    return undefined;
  }
  const date = new Date(Date.parse(dayNight.at) + time * 1000 * (dayNight.speed ?? 3600));
  return {
    direction: sunVector(date, view.center),
    soft: Math.max(0.001, Math.sin((dayNight.softness ?? 8) * DEG)),
    dayAlpha: clamp01(dayNight.dayAlpha ?? 0.06),
    nightAlpha: clamp01(dayNight.nightAlpha ?? 1),
  };
}

function pointAlpha(lonLat: LonLat, view: GlobeView, sun: SunState | undefined): number {
  if (sun === undefined) {
    return 1;
  }
  const normal = viewVector(lonLat[0], lonLat[1], view.center);
  const dot =
    normal[0] * sun.direction[0] + normal[1] * sun.direction[1] + normal[2] * sun.direction[2];
  const daylight = clamp01((dot + sun.soft) / (2 * sun.soft));
  return sun.nightAlpha + (sun.dayAlpha - sun.nightAlpha) * daylight;
}

interface Sprite {
  radius: number;
  intensity: number;
  color: string;
  additive: boolean;
}

function spriteFor(point: GlobePoint, size: number, fallback: string): Sprite | undefined {
  if (!point.glow) {
    return undefined;
  }
  const options: GlobePointGlow = point.glow === true ? {} : point.glow;
  const radius = options.radius ?? size * 6;
  const intensity = clamp01(options.intensity ?? 0.85);
  const color = options.color ?? point.color ?? fallback;
  const additive = options.additive ?? true;
  return { radius, intensity, color, additive };
}

function drawSprite(ctx: CanvasRenderingContext2D, at: Vec2, sprite: Sprite, alpha: number): void {
  const [x, y] = at;
  ctx.save();
  if (sprite.additive) {
    ctx.globalCompositeOperation = 'lighter';
  }
  ctx.globalAlpha = alpha * sprite.intensity;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, sprite.radius);
  gradient.addColorStop(0, fadeColor(sprite.color, 1));
  gradient.addColorStop(0.26, fadeColor(sprite.color, 0.5));
  gradient.addColorStop(1, fadeColor(sprite.color, 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, sprite.radius, 0, TAU);
  ctx.fill();
  if (sprite.additive) {
    const core = ctx.createRadialGradient(x, y, 0, x, y, sprite.radius * 0.2);
    core.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    core.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(x, y, sprite.radius * 0.2, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

interface PointContext {
  labels: boolean;
  sun?: SunState;
  alpha?: number;
}

interface DotPaint {
  at: Vec2;
  size: number;
  color: string;
  visibility: number;
  sprite?: Sprite;
}

function paintDot(frame: Frame, paint: DotPaint): void {
  const { ctx } = frame;
  const { at, size, color, visibility, sprite } = paint;
  if (sprite !== undefined) {
    drawSprite(ctx, at, sprite, visibility);
  }
  ctx.globalAlpha = 0.22 * visibility;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(at[0], at[1], size * 2.2, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = visibility;
  ctx.beginPath();
  ctx.arc(at[0], at[1], size, 0, TAU);
  ctx.fill();
}

interface LabelPaint {
  point: GlobePoint;
  at: Vec2;
  size: number;
  visibility: number;
}

function drawPointLabel(frame: Frame, paint: LabelPaint): void {
  const { point, at, size, visibility } = paint;
  frame.text(point.label ?? '', at[0] + size + 8, at[1], {
    size: Math.round(frame.theme.fontSize.label * 0.72),
    color: frame.theme.foreground,
    baseline: 'middle',
    alpha: visibility,
  });
}

function showsLabel(
  point: GlobePoint,
  context: PointContext,
  z: number,
  visibility: number,
): boolean {
  return context.labels && point.label !== undefined && z > 0.3 && visibility > 0.05;
}

function drawPoint(frame: Frame, view: GlobeView, point: GlobePoint, context: PointContext): void {
  const vector = viewVector(point.at[0], point.at[1], view.center);
  const z = vector[2];
  if (z <= 0.02) {
    return;
  }
  const alpha = pointAlpha(point.at, view, context.sun);
  if (alpha <= 0.01) {
    return;
  }
  const at = viewToScreen(vector, view);
  const color = point.color ?? frame.theme.accent;
  const size = pointRadius(point) * (0.55 + 0.45 * z);
  const inherited = context.alpha ?? 1;
  const visibility = inherited * alpha * Math.min(1, z * 1.6);
  paintDot(frame, { at, size, color, visibility, sprite: spriteFor(point, size, color) });
  frame.ctx.globalAlpha = inherited;
  if (showsLabel(point, context, z, visibility)) {
    drawPointLabel(frame, { point, at, size, visibility });
  }
}

interface PointDrawOptions {
  labels: boolean;
  dayNight?: GlobeDayNight;
}

function drawPoints(
  frame: Frame,
  view: GlobeView,
  points: readonly GlobePoint[],
  options: PointDrawOptions,
): void {
  const { ctx } = frame;
  const sun = resolveSun(options.dayNight, view, frame.time);
  const ordered = points
    .map((point) => ({ point, z: viewVector(point.at[0], point.at[1], view.center)[2] }))
    .sort((a, b) => a.z - b.z);
  ctx.save();
  const inherited = ctx.globalAlpha;
  for (const { point } of ordered) {
    drawPoint(frame, view, point, { labels: options.labels, sun, alpha: inherited });
  }
  ctx.restore();
}

export interface GlobeLightsOptions extends GlobeViewOptions {
  points: readonly GlobePoint[];
  dayNight?: GlobeDayNight;
  labels?: boolean;
}

export function drawGlobeLights(frame: Frame, options: GlobeLightsOptions): void {
  const view = resolveGlobeView(frame, options);
  drawPoints(frame, view, options.points, {
    labels: options.labels === true,
    dayNight: options.dayNight,
  });
}

function worldParts(world: GlobeWorld): { land: GeoJSON; borders: GeoJSON } {
  if (isFeatureCollection(world)) {
    return { land: world, borders: world };
  }
  return { land: world.land ?? world.countries, borders: world.borders };
}

function colorOption(value: string | false | undefined, fallback: string): string | undefined {
  return value === false ? undefined : (value ?? fallback);
}

export interface GlobeDrawOptions extends GlobeViewOptions {
  sphere?: string | false;
  land?: string;
  borders?: string | false;
  grid?: string | false;
  gridStep?: number;
  glow?: string | false;
  arcs?: readonly GlobeArc[];
  points?: readonly GlobePoint[];
  labels?: boolean;
  dayNight?: GlobeDayNight;
}

function drawBackdrop(frame: Frame, view: GlobeView, options: GlobeDrawOptions): void {
  const theme = frame.theme;
  const glow = colorOption(options.glow, theme.accent);
  if (glow !== undefined) {
    drawGlow(frame, view, glow);
  }
  const sphere = options.sphere === false ? undefined : (options.sphere ?? theme.water);
  if (sphere !== undefined) {
    drawSphere(frame, view, sphere);
  }
  const grid = colorOption(options.grid, theme.grid);
  if (grid !== undefined) {
    drawGraticule(frame, view, grid, options.gridStep ?? 15);
  }
}

export function drawGlobe(frame: Frame, world: GlobeWorld, options: GlobeDrawOptions = {}): void {
  const view = resolveGlobeView(frame, options);
  const theme = frame.theme;
  drawBackdrop(frame, view, options);
  const parts = worldParts(world);
  drawLand(frame, view, parts.land, {
    fill: options.land ?? theme.land,
    border: colorOption(options.borders, theme.border),
  });
  if (options.arcs !== undefined) {
    drawArcs(frame, view, options.arcs);
  }
  if (options.points !== undefined) {
    drawPoints(frame, view, options.points, {
      labels: options.labels === true,
      dayNight: options.dayNight,
    });
  }
}
