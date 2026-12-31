/** @layout Column-major 4x4 matrices: perspective, view/lookAt, and point projection */

import type { Size } from './camera.ts';
import type { Vec3 } from './camera3d.ts';

export type Mat4 = Float64Array;

export interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
  visible: boolean;
}

const DEG = Math.PI / 180;

export function mat4Identity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

export function mat4Perspective(
  fovYDegrees: number,
  aspect: number,
  near: number,
  far: number,
): Mat4 {
  const f = 1 / Math.tan((fovYDegrees * DEG) / 2);
  const m = new Float64Array(16);
  m[0] = f / Math.max(1e-9, aspect);
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export interface OrthoOptions {
  left: number;
  right: number;
  bottom: number;
  top: number;
  near: number;
  far: number;
}

export function mat4Ortho(options: OrthoOptions): Mat4 {
  const { left, right, bottom, top, near, far } = options;
  const m = new Float64Array(16);
  m[0] = 2 / (right - left);
  m[5] = 2 / (top - bottom);
  m[10] = -2 / (far - near);
  m[12] = -(right + left) / (right - left);
  m[13] = -(top + bottom) / (top - bottom);
  m[14] = -(far + near) / (far - near);
  m[15] = 1;
  return m;
}

export function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const m = new Float64Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += a[k * 4 + row]! * b[col * 4 + k]!;
      }
      m[col * 4 + row] = sum;
    }
  }
  return m;
}

export function mat4View(eye: Vec3, right: Vec3, up: Vec3, forward: Vec3): Mat4 {
  const m = new Float64Array(16);
  m[0] = right[0];
  m[1] = up[0];
  m[2] = -forward[0];
  m[4] = right[1];
  m[5] = up[1];
  m[6] = -forward[1];
  m[8] = right[2];
  m[9] = up[2];
  m[10] = -forward[2];
  m[12] = -(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2]);
  m[13] = -(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2]);
  m[14] = forward[0] * eye[0] + forward[1] * eye[1] + forward[2] * eye[2];
  m[15] = 1;
  return m;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 1e-12 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 0];
}

export function mat4LookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const forward = normalize([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
  const right = normalize(cross(forward, up));
  const cameraUp = cross(right, forward);
  return mat4View(eye, right, cameraUp, forward);
}

export interface MatrixBundle {
  view: Mat4;
  projection: Mat4;
  viewProjection: Mat4;
}

export interface PerspectiveViewOptions {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  fov: number;
  viewport: Size;
  near: number;
  far: number;
}

export function perspectiveView(options: PerspectiveViewOptions): MatrixBundle {
  const { eye, right, up, forward, fov, viewport, near, far } = options;
  const view = mat4View(eye, right, up, forward);
  const aspect = viewport.width / Math.max(1e-9, viewport.height);
  const projection = mat4Perspective(fov, aspect, near, far);
  return { view, projection, viewProjection: mat4Multiply(projection, view) };
}

export function mat4TransformPoint(m: Mat4, point: Vec3): [number, number, number, number] {
  const [x, y, z] = point;
  return [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
    m[3]! * x + m[7]! * y + m[11]! * z + m[15]!,
  ];
}

export function mat4ProjectPoint(m: Mat4, point: Vec3, viewport: Size): ProjectedPoint {
  const clip = mat4TransformPoint(m, point);
  const w = clip[3];
  if (!(w > 1e-4)) {
    return { x: Number.NaN, y: Number.NaN, depth: w, visible: false };
  }
  const ndcX = clip[0] / w;
  const ndcY = clip[1] / w;
  return {
    x: (ndcX * 0.5 + 0.5) * viewport.width,
    y: (0.5 - ndcY * 0.5) * viewport.height,
    depth: w,
    visible: true,
  };
}

export function mat4ToFloat32(m: Mat4): Float32Array {
  return new Float32Array(m);
}
