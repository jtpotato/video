/** @layout Scene windows, sequence composition, and reveal helpers */

import { type Easing, fadeWindow } from './animation.ts';
import type { Frame } from './frame.ts';
import { resolveMarkerTime } from './timeline.ts';

/** A time in seconds, or the name of a timeline marker resolved via `frame.at()`. */
export type TimeRef = number | string;

/** Options for `reveal()` and `scene()` fade windows. */
export interface RevealOptions {
  /** Time when the fade-in starts (seconds or marker name, default 0). */
  in?: TimeRef;
  /** Time when the fade-out starts; omit to stay visible to the end. */
  out?: TimeRef;
  /** Fade-in duration in seconds (default 0.5). */
  fadeIn?: number;
  /** Fade-out duration in seconds (default 0.5). */
  fadeOut?: number;
  /** Easing function for fades (default `easeOutCubic`). */
  ease?: Easing;
}

/** A named, time-windowed draw layer. */
export interface Scene extends RevealOptions {
  /** Optional scene name for debugging. */
  name?: string;
  /** Draw function called while the scene is visible. */
  draw: (frame: Frame) => void;
}

/** A draw function taking the current frame. */
export type Draw = (frame: Frame) => void;

/**
 * Compact scene window for `render`: `[in, draw]`, `[in, out, draw]`, or
 * `[in, out, draw, [fadeIn, fadeOut]]` (times are seconds or marker names).
 */
export type SceneWindow =
  | [inAt: TimeRef, draw: Draw]
  | [inAt: TimeRef, outAt: TimeRef, draw: Draw]
  | [inAt: TimeRef, outAt: TimeRef, draw: Draw, fade: [fadeIn: number, fadeOut: number]];

/** A continuous layer, a time-windowed scene, or a compact window tuple. */
export type SceneLayer = Scene | Draw | SceneWindow | SceneLayer[];

function resolveTime(frame: Frame, ref: TimeRef): number {
  return resolveMarkerTime(ref, frame.markers);
}

function isTimeRef(value: unknown): value is TimeRef {
  return typeof value === 'number' || typeof value === 'string';
}

function isWindow(value: unknown): value is SceneWindow {
  if (!Array.isArray(value) || !isTimeRef(value[0]) || value.length < 2 || value.length > 4) {
    return false;
  }
  return typeof (value.length === 4 ? value[2] : value[value.length - 1]) === 'function';
}

function windowToScene(window: SceneWindow): Scene {
  if (window.length === 2) {
    return { in: window[0], draw: window[1] };
  }
  if (window.length === 3) {
    return { in: window[0], out: window[1], draw: window[2] };
  }
  return {
    in: window[0],
    out: window[1],
    draw: window[2],
    fadeIn: window[3][0],
    fadeOut: window[3][1],
  };
}

/**
 * Opacity of a reveal window at the current frame time.
 *
 * @param frame Current frame.
 * @param options Fade window options.
 */
export function revealAlpha(frame: Frame, options: RevealOptions): number {
  const inAt = resolveTime(frame, options.in ?? 0);
  const outAt = options.out === undefined ? Infinity : resolveTime(frame, options.out);
  return fadeWindow(frame.time, {
    inAt,
    inDuration: options.fadeIn ?? 0.5,
    outAt,
    outDuration: options.fadeOut ?? 0.5,
    ease: options.ease,
  });
}

/**
 * Draw inside a timed fade window, skipping draw calls entirely when invisible.
 * This is the building block for elements that enter and leave on narration cues.
 *
 * @param frame Current frame.
 * @param options Fade window options.
 * @param draw Callback that draws the element.
 */
export function reveal(frame: Frame, options: RevealOptions, draw: () => void): void {
  const alpha = revealAlpha(frame, options);
  if (alpha <= 0) {
    return;
  }
  frame.withAlpha(alpha, draw);
}

/**
 * Declare a time-windowed scene; accepts options or compact `(in, out?, draw)` arguments.
 *
 * @param inAt Start time in seconds or a timeline marker name, or a `RevealOptions` object.
 * @param outAt End time in seconds or a timeline marker name, or the draw function for the 2-argument form.
 * @param draw Draw function for the scene.
 */
export function scene(inAt: TimeRef, draw: Draw): Scene;
export function scene(inAt: TimeRef, outAt: TimeRef, draw: Draw): Scene;
export function scene(options: RevealOptions & { name?: string }, draw: Draw): Scene;
export function scene(a: TimeRef | RevealOptions, b: TimeRef | Draw, c?: Draw): Scene {
  if (typeof a === 'object') {
    return { ...a, draw: b as Draw };
  }
  if (typeof b === 'function') {
    return { in: a, draw: b };
  }
  return { in: a, out: b, draw: c! };
}

function flatten(layers: SceneLayer[]): (Scene | Draw)[] {
  const result: (Scene | Draw)[] = [];
  for (const layer of layers) {
    if (isWindow(layer)) {
      result.push(windowToScene(layer));
    } else if (Array.isArray(layer)) {
      result.push(...flatten(layer));
    } else {
      result.push(layer);
    }
  }
  return result;
}

/**
 * Compose layers in draw order. Plain functions draw every frame; `scene()` layers
 * are faded in/out automatically and skipped outside their window.
 *
 * ```ts
 * export const video: VideoSpec = {
 *   ...,
 *   render: sequence(
 *     drawBackground,
 *     scene({ in: 0.2, out: 'zoomEurope' }, drawTitle),
 *     scene({ in: 'drawRoute', out: 'outro' }, drawRouteLayer),
 *   ),
 * };
 * ```
 *
 * @param layers Continuous draw functions, `scene()` layers, compact window tuples, or nested arrays.
 */
export function sequence(...layers: SceneLayer[]): (frame: Frame) => void {
  const ordered = flatten(layers);
  return (frame) => {
    for (const layer of ordered) {
      if (typeof layer === 'function') {
        layer(frame);
      } else {
        reveal(frame, layer, () => layer.draw(frame));
      }
    }
  };
}
