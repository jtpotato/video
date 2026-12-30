/** @layout Orthographic globe projection, great-circle arcs, and sphere rendering */

import type { Vec2 } from '../core/camera.ts';
import type { Vec3 } from '../core/camera3d.ts';
import type { Frame } from '../core/frame.ts';
import type { GeoJSON, GeoJSONFeatureCollection, Position } from '../map/geojson.ts';
import type { WorldMapData } from '../map/layers.ts';
import type { LonLat } from '../map/projection.ts';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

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

export interface GlobePoint {
  at: LonLat;
  label?: string;
  color?: string;
  radius?: number;
  weight?: number;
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

function drawGlow(frame: Frame, view: GlobeView, color: string): void {
  const { ctx } = frame;
  const [cx, cy] = view.position;
  const outer = view.radius * 1.24;
  ctx.save();
  ctx.globalAlpha = 0.16;
  const gradient = ctx.createRadialGradient(cx, cy, view.radius * 0.9, cx, cy, outer);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0)');
  gradient.addColorStop(0.45, color);
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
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

function drawPoint(frame: Frame, view: GlobeView, point: GlobePoint, labels: boolean): void {
  const { ctx } = frame;
  const vector = viewVector(point.at[0], point.at[1], view.center);
  const z = vector[2];
  if (z <= 0.02) {
    return;
  }
  const [x, y] = viewToScreen(vector, view);
  const color = point.color ?? frame.theme.accent;
  const size = pointRadius(point) * (0.55 + 0.45 * z);
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, size * 2.2, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(x, y, size, 0, TAU);
  ctx.fill();
  if (labels && point.label !== undefined && z > 0.3) {
    frame.text(point.label, x + size + 8, y, {
      size: Math.round(frame.theme.fontSize.label * 0.72),
      color: frame.theme.foreground,
      baseline: 'middle',
      alpha: Math.min(1, z * 1.4),
    });
  }
}

function drawPoints(
  frame: Frame,
  view: GlobeView,
  points: readonly GlobePoint[],
  labels: boolean,
): void {
  const { ctx } = frame;
  ctx.save();
  const ordered = points
    .map((point) => ({ point, z: viewVector(point.at[0], point.at[1], view.center)[2] }))
    .sort((a, b) => a.z - b.z);
  for (const { point } of ordered) {
    drawPoint(frame, view, point, labels);
  }
  ctx.restore();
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
    drawPoints(frame, view, options.points, options.labels === true);
  }
}
