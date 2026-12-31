/** @layout City-sun 3D geometry: origin-relative meshes, perspective camera, sun light matrix, world-space window grid */

import {
  type Camera3D,
  lonLatToWorld,
  type Mat4,
  mat4LookAt,
  mat4Multiply,
  mat4Ortho,
  perspectiveView,
  type Size,
  type Vec3,
  worldUnitsPerMetre,
} from '@video/renderer';

import { hash2, type Rgb } from './color.ts';
import type { Building, CityModel, ClutterBox } from './model.ts';
import type { CityInput } from './shaders/contracts.ts';

export const CITY_STRIDE = 27;

interface CityAttribute {
  name: CityInput;
  size: number;
  offset: number;
}

export const CITY_ATTRIBUTES = [
  { name: 'aPosition', size: 3, offset: 0 },
  { name: 'aNormal', size: 3, offset: 3 },
  { name: 'aFacade', size: 2, offset: 6 },
  { name: 'aParams', size: 4, offset: 8 },
  { name: 'aGrid', size: 2, offset: 12 },
  { name: 'aPane', size: 4, offset: 14 },
  { name: 'aWall', size: 3, offset: 18 },
  { name: 'aGlass', size: 3, offset: 21 },
  { name: 'aRoof', size: 3, offset: 24 },
] as const satisfies readonly CityAttribute[];

export interface Bounds3 {
  min: Vec3;
  max: Vec3;
}

export interface CityGeometry {
  data: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  indexCount: number;
  bounds: Bounds3;
  walls: number;
  roofs: number;
  clutter: number;
}

interface FacadeStyle {
  seed: number;
  floorHeight: number;
  bayWidth: number;
  pane: readonly [number, number, number, number];
  wall: Rgb;
  glass: Rgb;
  roof: Rgb;
  litRatio: number;
  roughness: number;
  windows: boolean;
}

interface VertexSpec {
  position: Vec3;
  normal: Vec3;
  along: number;
  style: FacadeStyle;
}

interface WallSpec {
  builder: GeometryBuilder;
  a: [number, number];
  b: [number, number];
  base: number;
  top: number;
  normal: [number, number];
  style: FacadeStyle;
}

interface WallCorner {
  position: Vec3;
  along: number;
}

interface ClutterSpec {
  builder: GeometryBuilder;
  box: ClutterBox;
  base: number;
  style: FacadeStyle;
  origin: [number, number];
  unit: number;
}

function rgbUnit(color: Rgb): Vec3 {
  return [color[0] / 255, color[1] / 255, color[2] / 255];
}

class GeometryBuilder {
  data: number[] = [];
  indices: number[] = [];
  min: Vec3 = [Infinity, Infinity, Infinity];
  max: Vec3 = [-Infinity, -Infinity, -Infinity];
  walls = 0;
  roofs = 0;
  clutter = 0;

  vertexCount(): number {
    return this.data.length / CITY_STRIDE;
  }

  growBounds(position: Vec3): void {
    for (let i = 0; i < 3; i++) {
      this.min[i] = Math.min(this.min[i]!, position[i]!);
      this.max[i] = Math.max(this.max[i]!, position[i]!);
    }
  }

  pushVertex(spec: VertexSpec): void {
    const { position, normal, along, style } = spec;
    const wall = rgbUnit(style.wall);
    const glass = rgbUnit(style.glass);
    const roof = rgbUnit(style.roof);
    this.data.push(
      position[0],
      position[1],
      position[2],
      normal[0],
      normal[1],
      normal[2],
      along,
      0,
      style.litRatio,
      style.roughness,
      style.seed,
      style.windows ? 1 : 0,
      style.floorHeight,
      style.bayWidth,
      style.pane[0],
      style.pane[1],
      style.pane[2],
      style.pane[3],
      wall[0],
      wall[1],
      wall[2],
      glass[0],
      glass[1],
      glass[2],
      roof[0],
      roof[1],
      roof[2],
    );
    this.growBounds(position);
  }

  addQuadIndices(base: number): void {
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  finish(): CityGeometry {
    return {
      data: new Float32Array(this.data),
      indices: new Uint32Array(this.indices),
      vertexCount: this.vertexCount(),
      indexCount: this.indices.length,
      bounds: { min: [...this.min] as Vec3, max: [...this.max] as Vec3 },
      walls: this.walls,
      roofs: this.roofs,
      clutter: this.clutter,
    };
  }
}

function localRing(
  world: [number, number][],
  origin: [number, number],
  unit: number,
): [number, number][] {
  const ring: [number, number][] = [];
  for (const point of world) {
    const x = (point[0] - origin[0]) / unit;
    const y = (point[1] - origin[1]) / unit;
    const prev = ring[ring.length - 1];
    if (prev !== undefined && Math.hypot(x - prev[0], y - prev[1]) <= 1e-4) {
      continue;
    }
    ring.push([x, y]);
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (ring.length > 1 && first !== undefined && last !== undefined) {
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-4) {
      ring.pop();
    }
  }
  return ring;
}

function polygonArea(ring: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

function cross2(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointInTriangle(
  p: [number, number],
  a: [number, number],
  b: [number, number],
  c: [number, number],
): boolean {
  const d1 = cross2(a, b, p);
  const d2 = cross2(b, c, p);
  const d3 = cross2(c, a, p);
  const negative = d1 < 0 || d2 < 0 || d3 < 0;
  const positive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(negative && positive);
}

function earAt(ring: [number, number][], order: number[], index: number): boolean {
  const n = order.length;
  const prev = ring[order[(index + n - 1) % n]!]!;
  const cur = ring[order[index]!]!;
  const next = ring[order[(index + 1) % n]!]!;
  if (cross2(prev, cur, next) >= -1e-9) {
    return false;
  }
  for (let j = 0; j < n; j++) {
    if (j === index || j === (index + 1) % n || j === (index + n - 1) % n) {
      continue;
    }
    if (pointInTriangle(ring[order[j]!]!, prev, cur, next)) {
      return false;
    }
  }
  return true;
}

function findEar(ring: [number, number][], order: number[]): number {
  for (let i = 0; i < order.length; i++) {
    if (earAt(ring, order, i)) {
      return i;
    }
  }
  return -1;
}

function earClip(ring: [number, number][]): number[] {
  const order = ring.map((_, i) => i);
  const triangles: number[] = [];
  while (order.length > 3) {
    const ear = findEar(ring, order);
    if (ear < 0) {
      break;
    }
    const n = order.length;
    triangles.push(order[(ear + n - 1) % n]!, order[ear]!, order[(ear + 1) % n]!);
    order.splice(ear, 1);
  }
  if (order.length === 3) {
    triangles.push(order[0]!, order[1]!, order[2]!);
  } else if (order.length > 3) {
    for (let i = 1; i < order.length - 1; i++) {
      triangles.push(order[0]!, order[i]!, order[i + 1]!);
    }
  }
  return triangles;
}

function wallStyle(style: FacadeStyle, length: number): FacadeStyle {
  const cols = Math.max(1, Math.round(length / style.bayWidth));
  return { ...style, bayWidth: length / cols };
}

function addWall(spec: WallSpec): boolean {
  const { builder, a, b, base, top, normal, style } = spec;
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const length = Math.hypot(ex, ey);
  if (length < 0.05) {
    return false;
  }
  const styled = wallStyle(style, length);
  const normal3: Vec3 = [normal[0], normal[1], 0];
  const a0: WallCorner = { position: [a[0], a[1], base], along: 0 };
  const a1: WallCorner = { position: [a[0], a[1], top], along: 0 };
  const b0: WallCorner = { position: [b[0], b[1], base], along: length };
  const b1: WallCorner = { position: [b[0], b[1], top], along: length };
  const reversed = ey * normal[0] - ex * normal[1] > 0;
  const order = reversed ? [a0, a1, b1, b0] : [a0, b0, b1, a1];
  const baseIndex = builder.vertexCount();
  for (const corner of order) {
    builder.pushVertex({
      position: corner.position,
      normal: normal3,
      along: corner.along,
      style: styled,
    });
  }
  builder.addQuadIndices(baseIndex);
  builder.walls += 1;
  return true;
}

function roofStyle(style: FacadeStyle): FacadeStyle {
  return {
    ...style,
    windows: false,
    litRatio: 0,
    pane: [0, 0, 0, 0],
    floorHeight: 1,
    bayWidth: 1,
  };
}

function addRoof(
  builder: GeometryBuilder,
  ring: [number, number][],
  z: number,
  style: FacadeStyle,
): void {
  if (ring.length < 3) {
    return;
  }
  const oriented = polygonArea(ring) > 0 ? [...ring].reverse() : ring;
  const styled = roofStyle(style);
  const base = builder.vertexCount();
  for (const point of oriented) {
    builder.pushVertex({
      position: [point[0], point[1], z],
      normal: [0, 0, 1],
      along: 0,
      style: styled,
    });
  }
  for (const index of earClip(oriented)) {
    builder.indices.push(base + index);
  }
  builder.roofs += 1;
}

function buildingStyle(building: Building): FacadeStyle {
  const rows = Math.max(1, Math.round(building.height / building.floorHeight));
  return {
    seed: building.seed,
    floorHeight: building.height / rows,
    bayWidth: building.bayWidth,
    pane: building.pane,
    wall: building.wall,
    glass: building.glass,
    roof: building.roof,
    litRatio: building.litRatio,
    roughness: building.roughness,
    windows: true,
  };
}

interface BuildingWallSpec {
  builder: GeometryBuilder;
  ring: [number, number][];
  height: number;
  clockwise: boolean;
  style: FacadeStyle;
}

function addBuildingWalls(spec: BuildingWallSpec): void {
  const { builder, ring, height, clockwise, style } = spec;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const length = Math.hypot(ex, ey);
    if (length < 0.05) {
      continue;
    }
    const normal: [number, number] = clockwise
      ? [ey / length, -ex / length]
      : [-ey / length, ex / length];
    addWall({ builder, a, b, base: 0, top: height, normal, style });
  }
}

function clutterStyle(style: FacadeStyle, box: ClutterBox): FacadeStyle {
  return {
    ...style,
    seed: 0,
    floorHeight: 1,
    bayWidth: 1,
    pane: [0, 0, 0, 0],
    wall: box.wall,
    glass: box.wall,
    roof: box.roof,
    litRatio: 0,
    windows: false,
  };
}

function clutterNormal(
  a: [number, number],
  b: [number, number],
  centre: [number, number],
): [number, number] | undefined {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const length = Math.hypot(ex, ey);
  if (length < 0.05) {
    return undefined;
  }
  let nx = ey / length;
  let ny = -ex / length;
  const mx = (a[0] + b[0]) / 2 - centre[0];
  const my = (a[1] + b[1]) / 2 - centre[1];
  if (mx * nx + my * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  return [nx, ny];
}

function addClutter(spec: ClutterSpec): void {
  const { builder, box, base, style, origin, unit } = spec;
  const ring = localRing(box.world, origin, unit);
  if (ring.length < 3) {
    return;
  }
  const centre: [number, number] = [
    (box.centre[0] - origin[0]) / unit,
    (box.centre[1] - origin[1]) / unit,
  ];
  const styled = clutterStyle(style, box);
  const top = base + box.height;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const normal = clutterNormal(a, b, centre);
    if (normal !== undefined) {
      addWall({ builder, a, b, base, top, normal, style: styled });
    }
  }
  addRoof(builder, ring, top, styled);
  builder.clutter += 1;
}

function addBuilding(
  builder: GeometryBuilder,
  building: Building,
  origin: [number, number],
  unit: number,
): void {
  const ring = localRing(building.world, origin, unit);
  if (ring.length < 3) {
    return;
  }
  const style = buildingStyle(building);
  addBuildingWalls({
    builder,
    ring,
    height: building.height,
    clockwise: building.clockwise,
    style,
  });
  addRoof(builder, ring, building.height, style);
  for (const box of building.clutter) {
    addClutter({ builder, box, base: building.height, style, origin, unit });
  }
}

export function cityOrigin(model: CityModel): { centre: [number, number]; unit: number } {
  return { centre: lonLatToWorld(model.centre), unit: worldUnitsPerMetre(model.centre[1]) };
}

export function buildCityGeometry(model: CityModel): CityGeometry {
  const builder = new GeometryBuilder();
  const { centre, unit } = cityOrigin(model);
  for (const building of model.buildings) {
    addBuilding(builder, building, centre, unit);
  }
  return builder.finish();
}

export interface CityCameraInput {
  camera: Camera3D;
  viewport: Size;
  roll: number;
  centre: [number, number];
  unit: number;
  near?: number;
  far?: number;
}

export interface CityCamera {
  eye: Vec3;
  target: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  fov: number;
  focal: number;
  near: number;
  far: number;
  origin: Vec3;
  view: Mat4;
  projection: Mat4;
  viewProjection: Mat4;
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function cameraBasisOf(camera: Camera3D): { forward: Vec3; right: Vec3; up: Vec3 } {
  const heading = (camera.heading * Math.PI) / 180;
  const pitch = (Math.max(0, Math.min(89, camera.pitch)) * Math.PI) / 180;
  const forward: Vec3 = [
    Math.sin(heading) * Math.sin(pitch),
    -Math.cos(heading) * Math.sin(pitch),
    -Math.cos(pitch),
  ];
  const right: Vec3 = [Math.cos(heading), Math.sin(heading), 0];
  return { forward, right, up: cross3(forward, right) };
}

function rolledBasis(
  basis: { forward: Vec3; right: Vec3; up: Vec3 },
  roll: number,
): { right: Vec3; up: Vec3 } {
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  const right: Vec3 = [
    basis.right[0] * cos + basis.up[0] * sin,
    basis.right[1] * cos + basis.up[1] * sin,
    basis.right[2] * cos + basis.up[2] * sin,
  ];
  const up: Vec3 = [
    basis.up[0] * cos - basis.right[0] * sin,
    basis.up[1] * cos - basis.right[1] * sin,
    basis.up[2] * cos - basis.right[2] * sin,
  ];
  return { right, up };
}

function eyeBehind(target: Vec3, forward: Vec3, distance: number): Vec3 {
  return [
    target[0] - forward[0] * distance,
    target[1] - forward[1] * distance,
    target[2] - forward[2] * distance,
  ];
}

export function cityCamera(input: CityCameraInput): CityCamera {
  const { camera, viewport, roll, centre, unit } = input;
  const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
  const target: Vec3 = [(tx - centre[0]) / unit, (ty - centre[1]) / unit, 0];
  const fov = Math.max(1, Math.min(170, camera.fov));
  const focal = viewport.height / 2 / Math.tan((fov * Math.PI) / 360);
  const distance = focal / Math.max(1e-9, camera.zoom) / unit;
  const basis = cameraBasisOf(camera);
  const { right, up } = rolledBasis(basis, roll);
  const eye = eyeBehind(target, basis.forward, distance);
  const origin: Vec3 = [target[0], target[1], 0];
  const near = input.near ?? 2;
  const far = input.far ?? 8000;
  const eyeLocal: Vec3 = [eye[0] - origin[0], eye[1] - origin[1], eye[2] - origin[2]];
  const matrices = perspectiveView({
    eye: eyeLocal,
    right,
    up,
    forward: basis.forward,
    fov,
    viewport,
    near,
    far,
  });
  return {
    eye,
    target,
    right,
    up,
    forward: basis.forward,
    fov,
    focal,
    near,
    far,
    origin,
    ...matrices,
  };
}

export function sunDirection(look: { sunHeading: number; sunElevation: number }): Vec3 {
  const heading = (look.sunHeading * Math.PI) / 180;
  const elevation = (Math.max(0.5, look.sunElevation) * Math.PI) / 180;
  const cosE = Math.cos(elevation);
  return [Math.sin(heading) * cosE, -Math.cos(heading) * cosE, Math.sin(elevation)];
}

export interface SunLight {
  viewProjection: Mat4;
  centre: Vec3;
  radius: number;
}

export function sunLightMatrix(bounds: Bounds3, sun: Vec3): SunLight {
  const centre: Vec3 = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const span = Math.hypot(
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  );
  const radius = span / 2 + 4;
  const distance = radius * 2 + 10;
  const eye: Vec3 = [
    centre[0] + sun[0] * distance,
    centre[1] + sun[1] * distance,
    centre[2] + sun[2] * distance,
  ];
  const view = mat4LookAt(eye, centre, [0, 0, 1]);
  const projection = mat4Ortho({
    left: -radius,
    right: radius,
    bottom: -radius,
    top: radius,
    near: distance - radius,
    far: distance + radius,
  });
  return { viewProjection: mat4Multiply(projection, view), centre, radius };
}

export interface WindowGrid {
  floorHeight: number;
  bayWidth: number;
  pane: readonly [number, number, number, number];
  litRatio: number;
  seed: number;
}

export interface FacadeSample {
  row: number;
  col: number;
  cellU: number;
  cellV: number;
  pane: boolean;
  lit: boolean;
  warm: boolean;
}

export function windowGridFor(building: Building, wallLength: number): WindowGrid {
  const rows = Math.max(1, Math.round(building.height / building.floorHeight));
  const cols = Math.max(1, Math.round(wallLength / building.bayWidth));
  return {
    floorHeight: building.height / rows,
    bayWidth: wallLength / cols,
    pane: building.pane,
    litRatio: building.litRatio,
    seed: building.seed,
  };
}

export function facadeSample(along: number, height: number, grid: WindowGrid): FacadeSample {
  const col = Math.floor(along / grid.bayWidth);
  const row = Math.floor(height / grid.floorHeight);
  const cellU = along / grid.bayWidth - col;
  const cellV = height / grid.floorHeight - row;
  const pane =
    cellU >= grid.pane[0] &&
    cellU <= grid.pane[1] &&
    cellV >= grid.pane[2] &&
    cellV <= grid.pane[3];
  return {
    row,
    col,
    cellU,
    cellV,
    pane,
    lit: hash2(grid.seed, row, col) < grid.litRatio,
    warm: hash2(grid.seed, row + 1024, col + 1024) < 0.62,
  };
}
