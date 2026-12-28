/** @layout Internal perspective projection helpers for many points sharing one camera */

import { lonLatToWorld } from '../map/projection.ts';
import type { Size } from './camera.ts';
import { type Camera3D, type Vec3 } from './camera3d.ts';

const MAX_PITCH = 89;
const DEG = Math.PI / 180;

interface CameraBasis {
  target: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  distance: number;
  focal: number;
}

function clampPitch(pitch: number): number {
  return Math.max(0, Math.min(MAX_PITCH, pitch));
}

export function cameraBasis(camera: Camera3D, viewport: Size): CameraBasis {
  const [tx, ty] = lonLatToWorld([camera.lon, camera.lat]);
  const heading = camera.heading * DEG;
  const pitch = clampPitch(camera.pitch) * DEG;
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);
  const forward: Vec3 = [sinH * sinP, -cosH * sinP, -cosP];
  const right: Vec3 = [cosH, sinH, 0];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  const fov = Math.max(1, Math.min(170, camera.fov)) * DEG;
  const focal = viewport.height / 2 / Math.tan(fov / 2);
  const distance = focal / Math.max(1e-9, camera.zoom);
  return { target: [tx, ty, 0], forward, right, up, distance, focal };
}

/** A projected 3D point filled in place by `Projector3D.project()`. */
export interface ProjectedPoint3D {
  /** Screen x in pixels (NaN when not visible). */
  x: number;
  /** Screen y in pixels (NaN when not visible). */
  y: number;
  /** Depth in front of the camera in world units (larger = farther). */
  depth: number;
}

/** Reusable perspective projector bound to one camera and viewport. */
export interface Projector3D {
  /**
   * Project a world point onto screen pixels into `out`.
   *
   * @param x World x in Web Mercator pixels.
   * @param y World y in Web Mercator pixels.
   * @param z World z (elevation) in Web Mercator pixels.
   * @param out Target receiving screen position and depth.
   * @returns `true` when the point is in front of the camera.
   */
  project(x: number, y: number, z: number, out: ProjectedPoint3D): boolean;
}

/**
 * Create a reusable perspective projector for many points sharing a camera and viewport.
 *
 * Computes the camera basis once instead of per point, and writes into a caller-owned
 * `out` object so projecting thousands of vertices allocates nothing.
 *
 * @param camera Perspective camera.
 * @param viewport Viewport size in pixels.
 */
export function createProjector3D(camera: Camera3D, viewport: Size): Projector3D {
  const basis = cameraBasis(camera, viewport);
  const { target, forward, right, up, distance, focal } = basis;
  const halfWidth = viewport.width / 2;
  const halfHeight = viewport.height / 2;
  return {
    project(x: number, y: number, z: number, out: ProjectedPoint3D): boolean {
      const rx = x - target[0];
      const ry = y - target[1];
      const rz = z - target[2];
      const depth = rx * forward[0] + ry * forward[1] + rz * forward[2] + distance;
      if (!(depth > 1e-4)) {
        out.x = Number.NaN;
        out.y = Number.NaN;
        out.depth = depth;
        return false;
      }
      const cx = rx * right[0] + ry * right[1] + rz * right[2];
      const cy = rx * up[0] + ry * up[1] + rz * up[2];
      const scale = focal / depth;
      out.x = halfWidth + cx * scale;
      out.y = halfHeight - cy * scale;
      out.depth = depth;
      return true;
    },
  };
}
