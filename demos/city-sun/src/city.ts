/** @layout Fast material-aware city renderer: flat lit solids, varied facades, cast shadows, tower clutter */

import {
  clamp01,
  createOffscreenSurface,
  type Frame,
  lonLatToWorld,
  type OffscreenSurface,
  worldUnitsPerMetre,
} from '@video/renderer';

import { hash2, mixRgb, type Rgb } from './color.ts';
import {
  type Building,
  type CityModel,
  type ClutterBox,
  type HeightGrid,
  PATTERN_COLS,
  PATTERN_ROWS,
} from './model.ts';
import type { Look } from './sky.ts';

const DETAIL_RADIUS = 850;
const DETAIL_MIN_PX = 26;
const MULLION_MIN_PX = 120;
const CELL_MIN_PX = 14;
const MAX_ROWS = 80;
const MAX_COLS = 32;
const FINE_H_PX = 180;
const CELL_FINE_PX = 10;
const FACADE_OFFSET_M = 1.4;
const SHADOW_SCALE = 5;
const SHADOW_ALPHA = 0.5;
const SHADOW_STRETCH_MAX = 8;
const FOG_NEAR = 180;
const FOG_FAR = 1500;
const FOG_STRENGTH = 0.85;
const WARM_LIT = '#ffcf86';
const WARM_ALT = '#ffa55a';
const WARM_DIM = '#d9a463';

interface Projector {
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
  camX: number;
  camY: number;
}

interface Point {
  x: number;
  y: number;
  depth: number;
  visible: boolean;
}

interface Light {
  sun: Rgb;
  sky: Rgb;
  bounce: Rgb;
  haze: Rgb;
  ambient: number;
  bounceAmount: number;
  gain: number;
  roof: number;
  lx: number;
  ly: number;
}

interface Shade {
  lit: Rgb;
  shade: Rgb;
}

interface FaceMap {
  x0: number;
  y0: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  cx: number;
  cy: number;
}

interface WallFrame {
  quad: [number, number, number, number, number, number, number, number];
  nx: number;
  ny: number;
  lenM: number;
  hpx: number;
  wpx: number;
  lambert: number;
  shadowTop: number;
  rows: number;
  cols: number;
  detailed: boolean;
  map: FaceMap;
  fog: number;
}

interface RoofFrame {
  pts: number[];
  fog: number;
  lit: boolean;
}

interface ClutterFrame {
  walls: {
    quad: [number, number, number, number, number, number, number, number];
    nx: number;
    ny: number;
  }[];
  roof: number[] | null;
  wall: Rgb;
  roofColour: Rgb;
}

interface BuildingFrame {
  building: Building;
  depth: number;
  fog: number;
  roof: RoofFrame | null;
  walls: WallFrame[];
  clutter: ClutterFrame[];
}

interface BuildInput {
  proj: Projector;
  field: { shadowed(x: number, y: number, z: number): boolean };
  light: Light;
  unit: number;
}

interface WallColours {
  litWall: Rgb;
  shadeWall: Rgb;
  litGlass: Rgb;
  shadeGlass: Rgb;
}

interface ShadowField {
  shadowed(x: number, y: number, z: number): boolean;
}

const point: Point = { x: 0, y: 0, depth: 0, visible: false };

function rollVectors(
  roll: number,
  base: [number, number, number, number, number, number],
): {
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
} {
  const [rx0, ry0, rz0, ux0, uy0, uz0] = base;
  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);
  return {
    rx: rx0 * cosR + ux0 * sinR,
    ry: ry0 * cosR + uy0 * sinR,
    rz: rz0 * cosR + uz0 * sinR,
    ux: rx0 * sinR - ux0 * cosR,
    uy: ry0 * sinR - uy0 * cosR,
    uz: rz0 * sinR - uz0 * cosR,
  };
}

function createProjector(frame: Frame, roll: number): Projector {
  const camera = frame.camera3d;
  const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
  const heading = (camera.heading * Math.PI) / 180;
  const pitch = (Math.max(0, Math.min(89, camera.pitch)) * Math.PI) / 180;
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const fx = sinH * sinP;
  const fy = -cosH * sinP;
  const fz = -cosP;
  const rx0 = cosH;
  const ry0 = sinH;
  const ux0 = -fz * ry0;
  const uy0 = fz * rx0;
  const uz0 = fx * ry0 - fy * rx0;
  const rolled = rollVectors(roll, [rx0, ry0, 0, ux0, uy0, uz0]);
  const focal =
    frame.height / 2 / Math.tan((Math.max(1, Math.min(170, camera.fov)) * Math.PI) / 360);
  const distance = focal / Math.max(1e-9, camera.zoom);
  return {
    ...rolled,
    tx,
    ty,
    fx,
    fy,
    fz,
    distance,
    focal,
    halfW: frame.width / 2,
    halfH: frame.height / 2,
    camX: tx - fx * distance,
    camY: ty - fy * distance,
  };
}

function project(proj: Projector, x: number, y: number, z: number): Point {
  const rx = x - proj.tx;
  const ry = y - proj.ty;
  const depth = rx * proj.fx + ry * proj.fy + z * proj.fz + proj.distance;
  if (!(depth > 1e-4)) {
    point.visible = false;
    return point;
  }
  const cx = rx * proj.rx + ry * proj.ry + z * proj.rz;
  const cy = rx * proj.ux + ry * proj.uy + z * proj.uz;
  const scale = proj.focal / depth;
  point.x = proj.halfW + cx * scale;
  point.y = proj.halfH + cy * scale;
  point.depth = depth;
  point.visible = true;
  return point;
}

function hex(color: string): Rgb {
  const raw = color.startsWith('#') ? color.slice(1) : color;
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

function createLight(look: Look): Light {
  const pal = look.palette;
  const heading = (look.sunHeading * Math.PI) / 180;
  const elevation = (Math.max(0, look.sunElevation) * Math.PI) / 180;
  return {
    sun: hex(pal.lightSun),
    sky: hex(pal.lightSky),
    bounce: hex(pal.haze),
    haze: hex(pal.haze),
    ambient: 0.6,
    bounceAmount: 0.28,
    gain: 0.45,
    roof: 0.3 + 0.7 * Math.sin(elevation),
    lx: Math.sin(heading),
    ly: -Math.cos(heading),
  };
}

function litShade(albedo: Rgb, light: Light, lambert: number): Shade {
  const direct = light.gain * Math.max(0, lambert);
  const amb = light.ambient;
  const warm = light.bounceAmount;
  const lit: Rgb = [0, 0, 0];
  const shade: Rgb = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const base = light.sky[i]! * amb + light.bounce[i]! * warm;
    lit[i] = albedo[i]! * ((base + light.sun[i]! * direct) / 255);
    shade[i] = albedo[i]! * ((light.sky[i]! * amb + light.bounce[i]! * warm * 0.6) / 255);
  }
  return { lit, shade };
}

function fogMix(rgb: Rgb, haze: Rgb, fog: number): Rgb {
  return fog <= 0.001 ? rgb : mixRgb(rgb, haze, fog);
}

function css(rgb: Rgb): string {
  return `rgb(${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])})`;
}

function fogAt(distanceM: number): number {
  return clamp01((distanceM - FOG_NEAR) / (FOG_FAR - FOG_NEAR)) * FOG_STRENGTH;
}

function shadowFraction(field: ShadowField, x: number, y: number, zTop: number): number {
  const samples = 4;
  let low = 0;
  let high = 1;
  let found = false;
  for (let i = 1; i <= samples; i++) {
    const f = i / (samples + 1);
    if (!field.shadowed(x, y, zTop * f)) {
      high = f;
      found = true;
      break;
    }
    low = f;
  }
  if (!found) {
    return field.shadowed(x, y, zTop) ? 1 : low;
  }
  for (let i = 0; i < 2; i++) {
    const mid = (low + high) / 2;
    if (field.shadowed(x, y, zTop * mid)) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return (low + high) / 2;
}

function faceMapOf(quad: number[]): FaceMap {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = quad as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  return {
    x0,
    y0,
    ax: x1 - x0,
    ay: y1 - y0,
    bx: x3 - x0,
    by: y3 - y0,
    cx: x0 - x1 + x2 - x3,
    cy: y0 - y1 + y2 - y3,
  };
}

function mapX(map: FaceMap, u: number, v: number): number {
  return map.x0 + map.ax * u + map.bx * v + map.cx * u * v;
}

function mapY(map: FaceMap, u: number, v: number): number {
  return map.y0 + map.ay * u + map.by * v + map.cy * u * v;
}

function inflatePolygon(pts: number[], pad: number): void {
  const n = pts.length / 2;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i += 2) {
    cx += pts[i]!;
    cy += pts[i + 1]!;
  }
  cx /= n;
  cy /= n;
  for (let i = 0; i < pts.length; i += 2) {
    const dx = pts[i]! - cx;
    const dy = pts[i + 1]! - cy;
    const len = Math.hypot(dx, dy);
    if (len > 0.001) {
      pts[i] = pts[i]! + (dx / len) * pad;
      pts[i + 1] = pts[i + 1]! + (dy / len) * pad;
    }
  }
}

function quadInView(quad: number[], proj: Projector): boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < 8; i += 2) {
    minX = Math.min(minX, quad[i]!);
    maxX = Math.max(maxX, quad[i]!);
    minY = Math.min(minY, quad[i + 1]!);
    maxY = Math.max(maxY, quad[i + 1]!);
  }
  return maxX >= 0 && minX <= proj.halfW * 2 && maxY >= 0 && minY <= proj.halfH * 2;
}

interface WallGeom {
  quad: WallFrame['quad'];
  nx: number;
  ny: number;
  mx: number;
  my: number;
  len: number;
  hpx: number;
  wpx: number;
}

function wallQuad(
  a: [number, number],
  b: [number, number],
  zTop: number,
  proj: Projector,
): WallFrame['quad'] | undefined {
  const p0 = project(proj, a[0], a[1], 0);
  if (!p0.visible) {
    return undefined;
  }
  const x0 = p0.x;
  const y0 = p0.y;
  const p1 = project(proj, b[0], b[1], 0);
  if (!p1.visible) {
    return undefined;
  }
  const x1 = p1.x;
  const y1 = p1.y;
  const p2 = project(proj, b[0], b[1], zTop);
  if (!p2.visible) {
    return undefined;
  }
  const x2 = p2.x;
  const y2 = p2.y;
  const p3 = project(proj, a[0], a[1], zTop);
  if (!p3.visible) {
    return undefined;
  }
  const quad: WallFrame['quad'] = [x0, y0, x1, y1, x2, y2, p3.x, p3.y];
  if (!quadInView(quad, proj)) {
    return undefined;
  }
  inflatePolygon(quad, 0.7);
  return quad;
}

function wallGeometry(
  building: Building,
  edge: number,
  proj: Projector,
  unit: number,
): WallGeom | undefined {
  const a = building.world[edge]!;
  const b = building.world[(edge + 1) % building.world.length]!;
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const len = Math.hypot(ex, ey);
  if (len < 1e-9) {
    return undefined;
  }
  const nx = building.clockwise ? ey / len : -ey / len;
  const ny = building.clockwise ? -ex / len : ex / len;
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  if ((proj.camX - mx) * nx + (proj.camY - my) * ny <= 0) {
    return undefined;
  }
  const quad = wallQuad(a, b, building.height * unit, proj);
  if (quad === undefined) {
    return undefined;
  }
  return {
    quad,
    nx,
    ny,
    mx,
    my,
    len,
    hpx: Math.max(Math.abs(quad[7] - quad[1]), Math.abs(quad[5] - quad[3])),
    wpx: Math.max(Math.abs(quad[2] - quad[0]), Math.abs(quad[4] - quad[6])),
  };
}

function wallFrameOf(
  building: Building,
  edge: number,
  input: BuildInput,
  fog: number,
): WallFrame | undefined {
  const { proj, field, light, unit } = input;
  const geom = wallGeometry(building, edge, proj, unit);
  if (geom === undefined) {
    return undefined;
  }
  const offset = FACADE_OFFSET_M * unit;
  const zTop = building.height * unit;
  const shadowTop = shadowFraction(
    field,
    geom.mx + geom.nx * offset,
    geom.my + geom.ny * offset,
    zTop,
  );
  return {
    quad: geom.quad,
    nx: geom.nx,
    ny: geom.ny,
    lenM: geom.len / unit,
    hpx: geom.hpx,
    wpx: geom.wpx,
    lambert: Math.max(0, geom.nx * light.lx + geom.ny * light.ly),
    shadowTop,
    rows: 1,
    cols: 1,
    detailed: false,
    map: faceMapOf(geom.quad),
    fog,
  };
}

function detailGrid(wall: WallFrame, building: Building): void {
  if (wall.hpx < DETAIL_MIN_PX || wall.wpx < 2) {
    return;
  }
  const cell = wall.hpx >= FINE_H_PX ? CELL_FINE_PX : CELL_MIN_PX;
  const rows = Math.min(
    MAX_ROWS,
    Math.max(1, Math.round(building.height / building.floorHeight)),
    Math.floor(wall.hpx / cell),
  );
  const cols = Math.min(
    MAX_COLS,
    Math.max(1, Math.round(wall.lenM / building.bayWidth)),
    Math.floor(wall.wpx / cell),
  );
  if (rows < 1 || cols < 1) {
    return;
  }
  wall.rows = rows;
  wall.cols = cols;
  wall.detailed = true;
}

function buildRoof(building: Building, input: BuildInput, fog: number): RoofFrame | null {
  const { proj, field, unit } = input;
  const pts: number[] = [];
  for (const w of building.world) {
    const s = project(proj, w[0], w[1], building.height * unit);
    if (!s.visible) {
      return null;
    }
    pts.push(s.x, s.y);
  }
  if (!quadInView(pts, proj)) {
    return null;
  }
  inflatePolygon(pts, 1.4);
  const centre = building.centreWorld;
  const lit = !field.shadowed(centre[0], centre[1], building.height * unit);
  return { pts, fog, lit };
}

function clutterWallNormal(input: {
  centre: [number, number];
  mx: number;
  my: number;
  ex: number;
  ey: number;
  len: number;
}): [number, number] {
  let nx = input.ey / input.len;
  let ny = -input.ex / input.len;
  if ((input.mx - input.centre[0]) * nx + (input.my - input.centre[1]) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  return [nx, ny];
}

interface ClutterWallInput {
  box: ClutterBox;
  a: [number, number];
  b: [number, number];
  proj: Projector;
  baseZ: number;
  topZ: number;
}

function clutterQuad(
  input: Omit<ClutterWallInput, 'box'>,
): ClutterFrame['walls'][number]['quad'] | undefined {
  const { a, b, proj, baseZ, topZ } = input;
  const p0 = project(proj, a[0], a[1], baseZ);
  if (!p0.visible) {
    return undefined;
  }
  const x0 = p0.x;
  const y0 = p0.y;
  const p1 = project(proj, b[0], b[1], baseZ);
  if (!p1.visible) {
    return undefined;
  }
  const x1 = p1.x;
  const y1 = p1.y;
  const p2 = project(proj, b[0], b[1], topZ);
  if (!p2.visible) {
    return undefined;
  }
  const x2 = p2.x;
  const y2 = p2.y;
  const p3 = project(proj, a[0], a[1], topZ);
  if (!p3.visible) {
    return undefined;
  }
  return [x0, y0, x1, y1, x2, y2, p3.x, p3.y];
}

function clutterWall(input: ClutterWallInput): ClutterFrame['walls'][number] | undefined {
  const { box, a, b, proj } = input;
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const len = Math.hypot(ex, ey);
  if (len < 1e-9) {
    return undefined;
  }
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const [nx, ny] = clutterWallNormal({ centre: box.centre, mx, my, ex, ey, len });
  if ((proj.camX - mx) * nx + (proj.camY - my) * ny <= 0) {
    return undefined;
  }
  const quad = clutterQuad({ a, b, proj, baseZ: input.baseZ, topZ: input.topZ });
  return quad === undefined ? undefined : { quad, nx, ny };
}

function projectClutter(
  box: ClutterBox,
  proj: Projector,
  base: number,
  unit: number,
): ClutterFrame {
  const walls: ClutterFrame['walls'] = [];
  const baseZ = base * unit;
  const topZ = (base + box.height) * unit;
  for (let i = 0; i < box.world.length; i++) {
    const wall = clutterWall({
      box,
      a: box.world[i]!,
      b: box.world[(i + 1) % box.world.length]!,
      proj,
      baseZ,
      topZ,
    });
    if (wall !== undefined) {
      walls.push(wall);
    }
  }
  const roof: number[] = [];
  for (const w of box.world) {
    const s = project(proj, w[0], w[1], topZ);
    if (!s.visible) {
      return { walls, roof: null, wall: box.wall, roofColour: box.roof };
    }
    roof.push(s.x, s.y);
  }
  return { walls, roof, wall: box.wall, roofColour: box.roof };
}

interface CullInput {
  grid: HeightGrid;
  camX: number;
  camY: number;
  alt: number;
  origin: [number, number];
  unit: number;
}

function gridHeight(grid: HeightGrid, x: number, y: number): number {
  const gx = Math.floor((x - grid.minX) / grid.cell);
  const gy = Math.floor((y - grid.minY) / grid.cell);
  if (gx < 0 || gy < 0 || gx >= grid.width || gy >= grid.height) {
    return 0;
  }
  return grid.data[gy * grid.width + gx]!;
}

function pointSees(input: CullInput, x: number, y: number, h: number): boolean {
  const dx = x - input.camX;
  const dy = y - input.camY;
  const steps = Math.max(2, Math.ceil(Math.hypot(dx, dy) / 6));
  const limit = Math.max(1, Math.floor(steps * 0.97));
  for (let i = 1; i < limit; i++) {
    const t = i / steps;
    const px = input.camX + dx * t;
    const py = input.camY + dy * t;
    if (gridHeight(input.grid, px, py) > input.alt * (1 - t) + h * t + 3) {
      return false;
    }
  }
  return true;
}

function buildingVisible(building: Building, input: CullInput): boolean {
  if (building.height >= input.alt - 5) {
    return true;
  }
  const centre = building.centreWorld;
  const cx = (centre[0] - input.origin[0]) / input.unit;
  const cy = (centre[1] - input.origin[1]) / input.unit;
  if (pointSees(input, cx, cy, building.height)) {
    return true;
  }
  for (const w of building.world) {
    const x = (w[0] - input.origin[0]) / input.unit;
    const y = (w[1] - input.origin[1]) / input.unit;
    if (pointSees(input, x, y, building.height)) {
      return true;
    }
  }
  return false;
}

function buildBuildingFrame(building: Building, input: BuildInput): BuildingFrame | undefined {
  const { proj, unit } = input;
  const centre = building.centreWorld;
  const depth = (centre[0] - proj.tx) * proj.fx + (centre[1] - proj.ty) * proj.fy + proj.distance;
  if (depth <= 1e-4) {
    return undefined;
  }
  const fog = fogAt(Math.hypot(proj.camX - centre[0], proj.camY - centre[1]) / unit);
  const roof = buildRoof(building, input, fog);
  const walls: WallFrame[] = [];
  const camDist = Math.hypot(proj.camX - centre[0], proj.camY - centre[1]) / unit;
  for (let edge = 0; edge < building.world.length; edge++) {
    const wall = wallFrameOf(building, edge, input, fog);
    if (wall === undefined) {
      continue;
    }
    if (camDist <= DETAIL_RADIUS) {
      detailGrid(wall, building);
    }
    walls.push(wall);
  }
  if (roof === null && walls.length === 0) {
    return undefined;
  }
  const clutter: ClutterFrame[] = [];
  for (const box of building.clutter) {
    clutter.push(projectClutter(box, proj, building.height, unit));
  }
  return { building, depth, fog, roof, walls, clutter };
}

function fillQuad(ctx: CanvasRenderingContext2D, q: number[], colour: string): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(q[0]!, q[1]!);
  ctx.lineTo(q[2]!, q[3]!);
  ctx.lineTo(q[4]!, q[5]!);
  ctx.lineTo(q[6]!, q[7]!);
  ctx.closePath();
  ctx.fill();
}

function fillPolygon(ctx: CanvasRenderingContext2D, pts: number[], colour: string): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < pts.length; i += 2) {
    ctx.lineTo(pts[i]!, pts[i + 1]!);
  }
  ctx.closePath();
  ctx.fill();
}

function lerpPoint(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function splitQuad(q: number[], t: number): { lower: number[]; upper: number[] } {
  const mx0 = lerpPoint(q[0]!, q[6]!, t);
  const my0 = lerpPoint(q[1]!, q[7]!, t);
  const mx1 = lerpPoint(q[2]!, q[4]!, t);
  const my1 = lerpPoint(q[3]!, q[5]!, t);
  return {
    lower: [q[0]!, q[1]!, q[2]!, q[3]!, mx1, my1, mx0, my0],
    upper: [mx0, my0, mx1, my1, q[4]!, q[5]!, q[6]!, q[7]!],
  };
}

function wallColours(wall: WallFrame, building: Building, light: Light): WallColours {
  const shades = litShade(building.wall, light, wall.lambert);
  const glassAlbedo = mixRgb(building.glass, building.wall, 0.32);
  const glass = litShade(glassAlbedo, light, wall.lambert * 0.5);
  return {
    litWall: fogMix(shades.lit, light.haze, wall.fog),
    shadeWall: fogMix(shades.shade, light.haze, wall.fog),
    litGlass: fogMix(glass.lit, light.haze, wall.fog),
    shadeGlass: fogMix(glass.shade, light.haze, wall.fog),
  };
}

interface SplitQuadInput {
  ctx: CanvasRenderingContext2D;
  quad: number[];
  shadowTop: number;
  lit: Rgb;
  shade: Rgb;
}

function drawSplitQuad(input: SplitQuadInput): void {
  const { ctx, quad, shadowTop, lit, shade } = input;
  if (shadowTop <= 0.02) {
    fillQuad(ctx, quad, css(lit));
    return;
  }
  if (shadowTop >= 0.98) {
    fillQuad(ctx, quad, css(shade));
    return;
  }
  const split = splitQuad(quad, shadowTop);
  fillQuad(ctx, split.lower, css(shade));
  fillQuad(ctx, split.upper, css(lit));
}

function glassQuad(wall: WallFrame, building: Building): number[] {
  const { map, rows, cols } = wall;
  const pane = building.pane;
  const u0 = pane[0] / cols;
  const u1 = (cols - 1 + pane[1]) / cols;
  const v0 = pane[2] / rows;
  const v1 = (rows - 1 + pane[3]) / rows;
  return [
    mapX(map, u0, v1),
    mapY(map, u0, v1),
    mapX(map, u1, v1),
    mapY(map, u1, v1),
    mapX(map, u1, v0),
    mapY(map, u1, v0),
    mapX(map, u0, v0),
    mapY(map, u0, v0),
  ];
}

function mullionColour(wall: WallFrame, building: Building, light: Light): Rgb {
  const shades = litShade(building.wall, light, wall.lambert);
  return fogMix(wall.shadowTop >= 0.5 ? shades.shade : shades.lit, light.haze, wall.fog);
}

interface MullionInput {
  ctx: CanvasRenderingContext2D;
  wall: WallFrame;
  pane: readonly [number, number, number, number];
  colour: Rgb;
}

function drawMullions(input: MullionInput): void {
  const { ctx, wall, pane, colour } = input;
  const u0 = pane[0] / wall.cols;
  const u1 = (wall.cols - 1 + pane[1]) / wall.cols;
  const v0 = pane[2] / wall.rows;
  const v1 = (wall.rows - 1 + pane[3]) / wall.rows;
  ctx.strokeStyle = css(colour);
  ctx.lineCap = 'butt';
  drawMullionRows({ ctx, wall, pane, u0, u1 });
  drawMullionCols({ ctx, wall, pane, v0, v1 });
}

interface MullionAxisInput {
  ctx: CanvasRenderingContext2D;
  wall: WallFrame;
  pane: readonly [number, number, number, number];
  u0?: number;
  u1?: number;
  v0?: number;
  v1?: number;
}

function drawMullionRows(input: MullionAxisInput): void {
  const { ctx, wall, pane, u0, u1 } = input;
  if (wall.rows < 2 || u0 === undefined || u1 === undefined) {
    return;
  }
  const step = (1 - (pane[3] - pane[2])) / wall.rows;
  ctx.lineWidth = Math.max(0.5, step * wall.hpx);
  ctx.beginPath();
  for (let r = 1; r < wall.rows; r++) {
    const v = (r - 0.5 + (pane[2] + pane[3]) / 2) / wall.rows;
    ctx.moveTo(mapX(wall.map, u0, v), mapY(wall.map, u0, v));
    ctx.lineTo(mapX(wall.map, u1, v), mapY(wall.map, u1, v));
  }
  ctx.stroke();
}

function drawMullionCols(input: MullionAxisInput): void {
  const { ctx, wall, pane, v0, v1 } = input;
  if (wall.cols < 2 || v0 === undefined || v1 === undefined) {
    return;
  }
  const step = (1 - (pane[1] - pane[0])) / wall.cols;
  ctx.lineWidth = Math.max(0.5, step * wall.wpx);
  ctx.beginPath();
  for (let c = 1; c < wall.cols; c++) {
    const u = (c - 0.5 + (pane[0] + pane[1]) / 2) / wall.cols;
    ctx.moveTo(mapX(wall.map, u, v0), mapY(wall.map, u, v0));
    ctx.lineTo(mapX(wall.map, u, v1), mapY(wall.map, u, v1));
  }
  ctx.stroke();
}

interface LitColours {
  warm: string;
  alt: string;
  dim: string;
}

function litColours(wall: WallFrame, light: Light): LitColours {
  return {
    warm: css(fogMix(hex(WARM_LIT), light.haze, wall.fog)),
    alt: css(fogMix(hex(WARM_ALT), light.haze, wall.fog)),
    dim: css(fogMix(hex(WARM_DIM), light.haze, wall.fog)),
  };
}

interface LitInput {
  ctx: CanvasRenderingContext2D;
  wall: WallFrame;
  building: Building;
  lit: LitColours;
}

function drawLitWindows(input: LitInput): void {
  const { ctx, wall, building, lit } = input;
  const { map, rows, cols } = wall;
  const pane = building.pane;
  const pattern = building.pattern;
  for (let row = 0; row < rows; row++) {
    const patternRow = (row % PATTERN_ROWS) * PATTERN_COLS;
    const vTop = (row + pane[3]) / rows;
    const vBottom = (row + pane[2]) / rows;
    for (let col = 0; col < cols; col++) {
      if (pattern[patternRow + (col % PATTERN_COLS)] === 0) {
        continue;
      }
      const xa = mapX(map, (col + pane[0]) / cols, vTop);
      const xb = mapX(map, (col + pane[1]) / cols, vTop);
      const ya = mapY(map, (col + pane[0]) / cols, vTop);
      const yb = mapY(map, (col + pane[0]) / cols, vBottom);
      const warm = hash2(building.seed, row, col) < 0.62 ? lit.warm : lit.alt;
      ctx.fillStyle = wall.shadowTop >= 0.7 ? lit.dim : warm;
      ctx.fillRect(
        Math.min(xa, xb),
        Math.min(ya, yb),
        Math.max(1, Math.abs(xb - xa)),
        Math.max(1, Math.abs(yb - ya)),
      );
    }
  }
}

function drawRoof(ctx: CanvasRenderingContext2D, frame: BuildingFrame, light: Light): void {
  if (frame.roof === null) {
    return;
  }
  const shades = litShade(frame.building.roof, light, light.roof);
  const base = frame.roof.lit ? shades.lit : mixRgb(shades.shade, shades.lit, 0.34);
  const colour = fogMix(base, light.haze, frame.roof.fog);
  fillPolygon(ctx, frame.roof.pts, css(colour));
}

function drawClutter(ctx: CanvasRenderingContext2D, frame: BuildingFrame, light: Light): void {
  for (const box of frame.clutter) {
    for (const wall of box.walls) {
      const lambert = Math.max(0, wall.nx * light.lx + wall.ny * light.ly);
      const tone = litShade(box.wall, light, lambert);
      fillQuad(ctx, wall.quad, css(fogMix(tone.lit, light.haze, frame.fog)));
    }
    if (box.roof !== null) {
      const roofShade = litShade(box.roofColour, light, light.roof);
      fillPolygon(ctx, box.roof, css(fogMix(roofShade.lit, light.haze, frame.fog)));
    }
  }
}

function drawWall(
  ctx: CanvasRenderingContext2D,
  wall: WallFrame,
  building: Building,
  light: Light,
): void {
  const colours = wallColours(wall, building, light);
  drawSplitQuad({
    ctx,
    quad: wall.quad,
    shadowTop: wall.shadowTop,
    lit: colours.litWall,
    shade: colours.shadeWall,
  });
  if (!wall.detailed) {
    return;
  }
  drawSplitQuad({
    ctx,
    quad: glassQuad(wall, building),
    shadowTop: wall.shadowTop,
    lit: colours.litGlass,
    shade: colours.shadeGlass,
  });
  if (wall.hpx >= MULLION_MIN_PX) {
    drawMullions({ ctx, wall, pane: building.pane, colour: mullionColour(wall, building, light) });
  }
  drawLitWindows({ ctx, wall, building, lit: litColours(wall, light) });
}

function drawBuilding(ctx: CanvasRenderingContext2D, frame: BuildingFrame, light: Light): void {
  for (const wall of frame.walls) {
    drawWall(ctx, wall, frame.building, light);
  }
  drawRoof(ctx, frame, light);
  drawClutter(ctx, frame, light);
}

function convexHull(points: number[]): number[] {
  const order: number[] = [];
  for (let i = 0; i < points.length / 2; i++) {
    order.push(i);
  }
  order.sort((a, b) => points[a * 2]! - points[b * 2]! || points[a * 2 + 1]! - points[b * 2 + 1]!);
  const lower: number[] = [];
  for (const idx of order) {
    pushHull(lower, points, idx);
  }
  const upper: number[] = [];
  for (let i = order.length - 2; i >= 0; i--) {
    pushHull(upper, points, order[i]!);
  }
  lower.pop();
  upper.pop();
  const out: number[] = [];
  for (const idx of [...lower, ...upper]) {
    out.push(points[idx * 2]!, points[idx * 2 + 1]!);
  }
  return out;
}

function pushHull(stack: number[], points: number[], idx: number): void {
  while (
    stack.length >= 2 &&
    hullCross(points, stack[stack.length - 2]!, stack[stack.length - 1]!, idx) <= 0
  ) {
    stack.pop();
  }
  stack.push(idx);
}

function hullCross(points: number[], o: number, a: number, b: number): number {
  return (
    (points[a * 2]! - points[o * 2]!) * (points[b * 2 + 1]! - points[o * 2 + 1]!) -
    (points[a * 2 + 1]! - points[o * 2 + 1]!) * (points[b * 2]! - points[o * 2]!)
  );
}

let shadowSurface: OffscreenSurface | undefined;
let shadowSize: [number, number] = [0, 0];

function shadowMask(frame: Frame): OffscreenSurface | undefined {
  const width = Math.max(1, Math.ceil(frame.width / SHADOW_SCALE));
  const height = Math.max(1, Math.ceil(frame.height / SHADOW_SCALE));
  if (shadowSurface !== undefined && shadowSize[0] === width && shadowSize[1] === height) {
    return shadowSurface;
  }
  const surface = createOffscreenSurface(width, height);
  if (surface === undefined) {
    return undefined;
  }
  shadowSurface = surface;
  shadowSize = [width, height];
  return surface;
}

interface ShadowInput {
  frame: Frame;
  model: CityModel;
  look: Look;
  roll: number;
}

interface HullInput {
  building: Building;
  proj: Projector;
  unit: number;
  stretch: number;
  sx: number;
  sy: number;
}

function buildingShadowHull(input: HullInput): number[] | undefined {
  const { building, proj, unit, stretch, sx, sy } = input;
  const offsetX = sx * building.height * unit * stretch;
  const offsetY = sy * building.height * unit * stretch;
  const pts: number[] = [];
  for (const w of building.world) {
    const base = project(proj, w[0], w[1], 0);
    if (!base.visible) {
      return undefined;
    }
    const p0x = base.x;
    const p0y = base.y;
    const tip = project(proj, w[0] + offsetX, w[1] + offsetY, 0);
    if (!tip.visible) {
      return undefined;
    }
    pts.push(p0x, p0y, tip.x, tip.y);
  }
  return convexHull(pts);
}

function drawGroundShadows(input: ShadowInput): void {
  const { frame, model, look, roll } = input;
  const surface = shadowMask(frame);
  if (surface === undefined) {
    return;
  }
  const ctx = surface.ctx;
  const size = shadowSize;
  ctx.clearRect(0, 0, size[0], size[1]);
  const proj = createProjector(frame, roll);
  const rad = (look.sunHeading * Math.PI) / 180;
  const elevation = (Math.max(0.5, look.sunElevation) * Math.PI) / 180;
  const stretch = Math.min(SHADOW_STRETCH_MAX, 1 / Math.tan(elevation));
  const sx = -Math.sin(rad);
  const sy = Math.cos(rad);
  const unit = worldUnitsPerMetre(model.centre[1]);
  const scale = 1 / SHADOW_SCALE;
  ctx.fillStyle = look.palette.shadow;
  ctx.globalAlpha = SHADOW_ALPHA;
  ctx.beginPath();
  for (const building of model.buildings) {
    const hull = buildingShadowHull({ building, proj, unit, stretch, sx, sy });
    if (hull === undefined || hull.length < 6) {
      continue;
    }
    ctx.moveTo(hull[0]! * scale, hull[1]! * scale);
    for (let i = 2; i < hull.length; i += 2) {
      ctx.lineTo(hull[i]! * scale, hull[i + 1]! * scale);
    }
    ctx.closePath();
  }
  ctx.fill();
  ctx.globalAlpha = 1;
  frame.ctx.drawImage(surface.canvas, 0, 0, size[0], size[1], 0, 0, frame.width, frame.height);
}

interface CityInput {
  frame: Frame;
  model: CityModel;
  look: Look;
  roll: number;
}

function setAntialias(ctx: CanvasRenderingContext2D, value: string): void {
  (ctx as CanvasRenderingContext2D & { antialias?: string }).antialias = value;
}

function drawCity(input: CityInput): void {
  const { frame, model, look, roll } = input;
  const ctx = frame.ctx;
  const proj = createProjector(frame, roll);
  const field = model.field.shadow({ heading: look.sunHeading, elevation: look.sunElevation });
  const light = createLight(look);
  const unit = worldUnitsPerMetre(model.centre[1]);
  const build: BuildInput = { proj, field, light, unit };
  const frames: BuildingFrame[] = [];
  const origin = lonLatToWorld(model.centre);
  const cull: CullInput = {
    grid: model.grid,
    camX: (proj.camX - origin[0]) / unit,
    camY: (proj.camY - origin[1]) / unit,
    alt: (-proj.fz * proj.distance) / unit,
    origin,
    unit,
  };
  for (const building of model.buildings) {
    if (!buildingVisible(building, cull)) {
      continue;
    }
    const built = buildBuildingFrame(building, build);
    if (built !== undefined) {
      frames.push(built);
    }
  }
  frames.sort((a, b) => b.depth - a.depth);
  setAntialias(ctx, 'none');
  for (const built of frames) {
    drawBuilding(ctx, built, light);
  }
  setAntialias(ctx, 'default');
}

export { drawCity, drawGroundShadows };
