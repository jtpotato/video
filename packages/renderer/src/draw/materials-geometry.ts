/** @layout Material primitives (sphere, box, cylinder, plane), transforms, and normal matrices */

import type { Vec3 } from '../core/camera3d.ts';

export interface MaterialGeometryData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

export interface MaterialTransform {
  translate?: Vec3;
  rotate?: Vec3;
  scale?: number | Vec3;
}

export interface BoxOptions {
  width?: number;
  height?: number;
  depth?: number;
  smooth?: boolean;
}

export interface CylinderOptions {
  radiusTop?: number;
  radiusBottom?: number;
  height?: number;
  segments?: number;
  smooth?: boolean;
}

export interface SphereOptions {
  radius?: number;
  widthSegments?: number;
  heightSegments?: number;
}

export interface PlaneOptions {
  width?: number;
  height?: number;
}

interface MeshBuilder {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

function createBuilder(): MeshBuilder {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

function pushVertex(
  mesh: MeshBuilder,
  position: Vec3,
  normal: Vec3,
  uv: readonly [number, number],
): number {
  const index = mesh.positions.length / 3;
  mesh.positions.push(position[0], position[1], position[2]);
  mesh.normals.push(normal[0], normal[1], normal[2]);
  mesh.uvs.push(uv[0], uv[1]);
  return index;
}

function finish(mesh: MeshBuilder): MaterialGeometryData {
  return {
    positions: new Float32Array(mesh.positions),
    normals: new Float32Array(mesh.normals),
    uvs: new Float32Array(mesh.uvs),
    indices: new Uint32Array(mesh.indices),
  };
}

function normalize3(x: number, y: number, z: number): Vec3 {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function addTriangle(mesh: MeshBuilder, a: number, b: number, c: number): void {
  mesh.indices.push(a, b, c);
}

function addQuad(mesh: MeshBuilder, corners: readonly [number, number, number, number]): void {
  addTriangle(mesh, corners[0], corners[1], corners[2]);
  addTriangle(mesh, corners[0], corners[2], corners[3]);
}

function sphereVertex(mesh: MeshBuilder, radius: number, theta: number, phi: number): number {
  const sinPhi = Math.sin(phi);
  const normal: Vec3 = [sinPhi * Math.cos(theta), Math.cos(phi), sinPhi * Math.sin(theta)];
  const position: Vec3 = [normal[0] * radius, normal[1] * radius, normal[2] * radius];
  return pushVertex(mesh, position, normal, [theta / (Math.PI * 2), 1 - phi / Math.PI]);
}

interface SphereSpec {
  radius: number;
  widthSegments: number;
  heightSegments: number;
}

function sphereSpec(options: SphereOptions): SphereSpec {
  return {
    radius: options.radius ?? 1,
    widthSegments: Math.max(3, options.widthSegments ?? 48),
    heightSegments: Math.max(2, options.heightSegments ?? 32),
  };
}

function sphereRows(mesh: MeshBuilder, spec: SphereSpec): void {
  for (let y = 0; y <= spec.heightSegments; y++) {
    const phi = (y / spec.heightSegments) * Math.PI;
    for (let x = 0; x <= spec.widthSegments; x++) {
      sphereVertex(mesh, spec.radius, (x / spec.widthSegments) * Math.PI * 2, phi);
    }
  }
}

export function sphereGeometry(options: SphereOptions = {}): MaterialGeometryData {
  const spec = sphereSpec(options);
  const mesh = createBuilder();
  sphereRows(mesh, spec);
  const row = spec.widthSegments + 1;
  for (let y = 0; y < spec.heightSegments; y++) {
    for (let x = 0; x < spec.widthSegments; x++) {
      const a = y * row + x;
      addQuad(mesh, [a, a + 1, a + row + 1, a + row]);
    }
  }
  return finish(mesh);
}

interface BoxFace {
  normal: Vec3;
  u: Vec3;
  v: Vec3;
}

const BOX_FACES: readonly BoxFace[] = [
  { normal: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { normal: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
  { normal: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { normal: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { normal: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { normal: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
];

function boxCorner(half: Vec3, face: BoxFace, su: number, sv: number): Vec3 {
  return [
    face.normal[0] * half[0] + face.u[0] * su * half[0] + face.v[0] * sv * half[0],
    face.normal[1] * half[1] + face.u[1] * su * half[1] + face.v[1] * sv * half[1],
    face.normal[2] * half[2] + face.u[2] * su * half[2] + face.v[2] * sv * half[2],
  ];
}

function boxNormal(face: BoxFace, corner: Vec3, smooth: boolean): Vec3 {
  if (!smooth) {
    return face.normal;
  }
  return normalize3(corner[0], corner[1], corner[2]);
}

function addBoxFace(mesh: MeshBuilder, half: Vec3, face: BoxFace, smooth: boolean): void {
  const corners: readonly [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const base = mesh.positions.length / 3;
  const spanU =
    Math.abs(face.u[0]) * half[0] + Math.abs(face.u[1]) * half[1] + Math.abs(face.u[2]) * half[2];
  const spanV =
    Math.abs(face.v[0]) * half[0] + Math.abs(face.v[1]) * half[1] + Math.abs(face.v[2]) * half[2];
  for (const [su, sv] of corners) {
    const position = boxCorner(half, face, su, sv);
    const uv: [number, number] = [((su + 1) / 2) * spanU * 2, ((sv + 1) / 2) * spanV * 2];
    pushVertex(mesh, position, boxNormal(face, position, smooth), uv);
  }
  addQuad(mesh, [base, base + 1, base + 2, base + 3]);
}

export function boxGeometry(options: BoxOptions = {}): MaterialGeometryData {
  const half: Vec3 = [
    (options.width ?? 1) / 2,
    (options.height ?? 1) / 2,
    (options.depth ?? 1) / 2,
  ];
  const mesh = createBuilder();
  const smooth = options.smooth ?? false;
  for (const face of BOX_FACES) {
    addBoxFace(mesh, half, face, smooth);
  }
  return finish(mesh);
}

interface CylinderSideSpec {
  radiusTop: number;
  radiusBottom: number;
  height: number;
  segments: number;
}

function cylinderSideRow(
  mesh: MeshBuilder,
  spec: CylinderSideSpec,
  index: number,
  normal: Vec3,
): number {
  const angle = (index / spec.segments) * Math.PI * 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const base = pushVertex(
    mesh,
    [cos * spec.radiusTop, spec.height / 2, sin * spec.radiusTop],
    normal,
    [index / spec.segments, 1],
  );
  pushVertex(mesh, [cos * spec.radiusBottom, -spec.height / 2, sin * spec.radiusBottom], normal, [
    index / spec.segments,
    0,
  ]);
  return base;
}

function smoothCylinderSide(mesh: MeshBuilder, spec: CylinderSideSpec, slope: number): void {
  const base = mesh.positions.length / 3;
  for (let i = 0; i <= spec.segments; i++) {
    const angle = (i / spec.segments) * Math.PI * 2;
    const normal = normalize3(Math.cos(angle), slope, Math.sin(angle));
    cylinderSideRow(mesh, spec, i, normal);
  }
  for (let i = 0; i < spec.segments; i++) {
    const top = base + i * 2;
    addQuad(mesh, [top, top + 1, top + 3, top + 2]);
  }
}

function flatCylinderSide(mesh: MeshBuilder, spec: CylinderSideSpec, slope: number): void {
  for (let i = 0; i < spec.segments; i++) {
    const mid = ((i + 0.5) / spec.segments) * Math.PI * 2;
    const normal = normalize3(Math.cos(mid), slope, Math.sin(mid));
    const base = cylinderSideRow(mesh, spec, i, normal);
    cylinderSideRow(mesh, spec, i + 1, normal);
    addQuad(mesh, [base, base + 1, base + 3, base + 2]);
  }
}

function cylinderSide(mesh: MeshBuilder, spec: CylinderSideSpec, smooth: boolean): void {
  const slope = (spec.radiusBottom - spec.radiusTop) / spec.height;
  if (smooth) {
    smoothCylinderSide(mesh, spec, slope);
    return;
  }
  flatCylinderSide(mesh, spec, slope);
}

interface CylinderCapSpec {
  radius: number;
  y: number;
  segments: number;
  up: boolean;
}

function cylinderCap(mesh: MeshBuilder, spec: CylinderCapSpec): void {
  const { radius, y, segments, up } = spec;
  const normal: Vec3 = [0, up ? 1 : -1, 0];
  const centre = pushVertex(mesh, [0, y, 0], normal, [0.5, 0.5]);
  for (let i = 0; i <= segments; i++) {
    const angle = (i / segments) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    pushVertex(mesh, [cos * radius, y, sin * radius], normal, [cos * 0.5 + 0.5, sin * 0.5 + 0.5]);
  }
  for (let i = 0; i < segments; i++) {
    if (up) {
      addTriangle(mesh, centre, centre + i + 2, centre + i + 1);
    } else {
      addTriangle(mesh, centre, centre + i + 1, centre + i + 2);
    }
  }
}

interface CylinderSpec extends CylinderSideSpec {
  smooth: boolean;
}

function cylinderSpec(options: CylinderOptions): CylinderSpec {
  return {
    radiusTop: options.radiusTop ?? 1,
    radiusBottom: options.radiusBottom ?? 1,
    height: options.height ?? 2,
    segments: Math.max(3, options.segments ?? 48),
    smooth: options.smooth ?? true,
  };
}

export function cylinderGeometry(options: CylinderOptions = {}): MaterialGeometryData {
  const spec = cylinderSpec(options);
  const mesh = createBuilder();
  cylinderSide(mesh, spec, spec.smooth);
  if (spec.radiusTop > 0) {
    cylinderCap(mesh, {
      radius: spec.radiusTop,
      y: spec.height / 2,
      segments: spec.segments,
      up: true,
    });
  }
  if (spec.radiusBottom > 0) {
    cylinderCap(mesh, {
      radius: spec.radiusBottom,
      y: -spec.height / 2,
      segments: spec.segments,
      up: false,
    });
  }
  return finish(mesh);
}

export function planeGeometry(options: PlaneOptions = {}): MaterialGeometryData {
  const halfW = (options.width ?? 1) / 2;
  const halfH = (options.height ?? 1) / 2;
  const mesh = createBuilder();
  const normal: Vec3 = [0, 1, 0];
  const a = pushVertex(mesh, [-halfW, 0, halfH], normal, [0, 1]);
  const b = pushVertex(mesh, [halfW, 0, halfH], normal, [1, 1]);
  const c = pushVertex(mesh, [halfW, 0, -halfH], normal, [1, 0]);
  const d = pushVertex(mesh, [-halfW, 0, -halfH], normal, [0, 0]);
  addQuad(mesh, [a, b, c, d]);
  return finish(mesh);
}

function rotationMatrix(rotate: Vec3): Float64Array {
  const [rx, ry, rz] = rotate;
  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const m = new Float64Array(16);
  m[0] = cy * cz;
  m[1] = sx * sy * cz + cx * sz;
  m[2] = -cx * sy * cz + sx * sz;
  m[4] = -cy * sz;
  m[5] = -sx * sy * sz + cx * cz;
  m[6] = cx * sy * sz + sx * cz;
  m[8] = sy;
  m[9] = -sx * cy;
  m[10] = cx * cy;
  m[15] = 1;
  return m;
}

function scaleOf(scale: number | Vec3 | undefined): Vec3 {
  if (scale === undefined) {
    return [1, 1, 1];
  }
  if (typeof scale === 'number') {
    return [scale, scale, scale];
  }
  return scale;
}

export function modelMatrix(transform: MaterialTransform = {}): Float64Array {
  const rotation = rotationMatrix(transform.rotate ?? [0, 0, 0]);
  const scale = scaleOf(transform.scale);
  const translate = transform.translate ?? [0, 0, 0];
  const m = new Float64Array(16);
  m[0] = rotation[0]! * scale[0];
  m[1] = rotation[1]! * scale[0];
  m[2] = rotation[2]! * scale[0];
  m[4] = rotation[4]! * scale[1];
  m[5] = rotation[5]! * scale[1];
  m[6] = rotation[6]! * scale[1];
  m[8] = rotation[8]! * scale[2];
  m[9] = rotation[9]! * scale[2];
  m[10] = rotation[10]! * scale[2];
  m[12] = translate[0];
  m[13] = translate[1];
  m[14] = translate[2];
  m[15] = 1;
  return m;
}

export function normalMatrix(model: Float64Array): Float32Array {
  const a = model[0]!;
  const b = model[1]!;
  const c = model[2]!;
  const d = model[4]!;
  const e = model[5]!;
  const f = model[6]!;
  const g = model[8]!;
  const h = model[9]!;
  const i = model[10]!;
  const det = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e);
  const inv = det === 0 ? 0 : 1 / det;
  return new Float32Array([
    (e * i - f * h) * inv,
    (f * g - d * i) * inv,
    (d * h - e * g) * inv,
    (c * h - b * i) * inv,
    (a * i - c * g) * inv,
    (b * g - a * h) * inv,
    (b * f - c * e) * inv,
    (c * d - a * f) * inv,
    (a * e - b * d) * inv,
  ]);
}
