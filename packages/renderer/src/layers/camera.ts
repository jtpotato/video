/** @layout Camera track and framing helpers (stubs for the Wave 2 motion thread) */

import type { Easing } from '../core/animation.ts';
import type { Camera, CameraTimedKey, CameraValue } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TimeRef } from '../core/timeline.ts';
import type { GeoBounds, LonLat } from '../map/projection.ts';

export type CameraTrackKey<K extends string = string> =
  | {
      at: TimeRef<K>;
      view: CameraValue | Camera | ((frame: Frame) => Camera);
      ease?: Easing;
    }
  | readonly [
      at: TimeRef<K>,
      view: CameraValue | Camera | ((frame: Frame) => Camera),
      ease?: Easing,
    ];

export function cameraTrack<K extends string = string>(
  keys: readonly CameraTrackKey<K>[],
): CameraTimedKey<K>[] {
  throw new Error('cameraTrack is not implemented yet');
}

export function fit(
  bounds: GeoBounds,
  padding?: number,
): { west: number; south: number; east: number; north: number; padding: number } {
  throw new Error('fit is not implemented yet');
}

export function focus(
  center: LonLat,
  span: number | [number, number],
  options: Record<string, unknown> = {},
): Camera {
  throw new Error('focus is not implemented yet');
}

export function follow(
  target: unknown,
  options: Record<string, unknown> = {},
): (frame: Frame) => Camera {
  throw new Error('follow is not implemented yet');
}
