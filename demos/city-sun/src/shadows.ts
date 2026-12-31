/** @layout Ground shadow hulls cast by city-sun buildings onto the ground plane */

import {
  createOffscreenSurface,
  type Frame,
  lonLatToWorld,
  type OffscreenSurface,
  worldUnitsPerMetre,
} from '@video/renderer';

import type { Building, CityModel } from './model.ts';
import type { Look } from './sky.ts';

const SHADOW_SCALE = 5;
const SHADOW_ALPHA = 0.5;
const SHADOW_STRETCH_MAX = 8;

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

export interface ShadowInput {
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

export function drawGroundShadows(input: ShadowInput): void {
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
