/** @layout Camera track and framing helpers (stubs for the Wave 2 motion thread) */

import type { Easing } from '../core/animation.ts';
import type { Camera, CameraTimedKey, CameraValue } from '../core/camera.ts';
import type { Frame } from '../core/frame.ts';
import type { TimeRef } from '../core/timeline.ts';
import type { GeoBounds, LonLat } from '../map/projection.ts';

/** One camera track key: object or compact tuple form with marker-aware `at`. */
export type CameraTrackKey<K extends string = string> =
  | {
      /** Time: seconds, marker name, or `[name, offset]`. */
      at: TimeRef<K>;
      /** Camera value, bounds, or per-frame camera function. */
      view: CameraValue | Camera | ((frame: Frame) => Camera);
      /** Easing used to travel into this key. */
      ease?: Easing;
    }
  | readonly [
      at: TimeRef<K>,
      view: CameraValue | Camera | ((frame: Frame) => Camera),
      ease?: Easing,
    ];

/**
 * Build marker-aware 2D camera keys from a key list.
 * Placeholder — implemented by the Wave 2 motion thread.
 *
 * @param keys Camera keys with `at`, `view`, and optional `ease`.
 */
export function cameraTrack<K extends string = string>(
  keys: readonly CameraTrackKey<K>[],
): CameraTimedKey<K>[] {
  throw new Error('cameraTrack is not implemented yet');
}

/**
 * Fit geographic bounds with padding for `camera` keys.
 * Placeholder — implemented by the Wave 2 motion thread.
 *
 * @param bounds Geographic bounds `[west, south, east, north, padding?]` or object.
 * @param padding Fraction of the viewport kept as margin.
 */
export function fit(
  bounds: GeoBounds,
  padding?: number,
): { west: number; south: number; east: number; north: number; padding: number } {
  throw new Error('fit is not implemented yet');
}

/**
 * Center a camera on a lon/lat location with a geographic span.
 * Placeholder — implemented by the Wave 2 motion thread.
 *
 * @param center Center location `[lon, lat]`.
 * @param span Longitude span or `[lonSpan, latSpan]`.
 * @param options Extra framing options.
 */
export function focus(
  center: LonLat,
  span: number | [number, number],
  options: Record<string, unknown> = {},
): Camera {
  throw new Error('focus is not implemented yet');
}

/**
 * Follow a moving target with a camera function.
 * Placeholder — implemented by the Wave 2 motion thread.
 *
 * @param target Target location, journey, or resolver.
 * @param options Follow distance, easing, and framing options.
 */
export function follow(
  target: unknown,
  options: Record<string, unknown> = {},
): (frame: Frame) => Camera {
  throw new Error('follow is not implemented yet');
}
