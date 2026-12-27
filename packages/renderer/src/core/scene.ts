import { type Easing, fadeWindow } from './animation.ts';
import type { Frame } from './frame.ts';

/** A time in seconds, or the name of a timeline marker resolved via `frame.at()`. */
export type TimeRef = number | string;

export interface RevealOptions {
  /** Time when the fade-in starts (seconds or marker name, default 0). */
  in?: TimeRef;
  /** Time when the fade-out starts; omit to stay visible to the end. */
  out?: TimeRef;
  /** Fade-in duration in seconds (default 0.5). */
  fadeIn?: number;
  /** Fade-out duration in seconds (default 0.5). */
  fadeOut?: number;
  ease?: Easing;
}

export interface Scene extends RevealOptions {
  name?: string;
  draw: (frame: Frame) => void;
}

/** A continuous layer (plain function) or a time-windowed scene. */
export type SceneLayer = Scene | ((frame: Frame) => void) | SceneLayer[];

function resolveTime(frame: Frame, ref: TimeRef): number {
  return typeof ref === 'string' ? frame.at(ref) : ref;
}

/** Opacity of a reveal window at the current frame time. */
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
 */
export function reveal(frame: Frame, options: RevealOptions, draw: () => void): void {
  const alpha = revealAlpha(frame, options);
  if (alpha <= 0) {
    return;
  }
  frame.withAlpha(alpha, draw);
}

/** Declare a named, time-windowed scene for use with `sequence()`. */
export function scene(
  options: RevealOptions & { name?: string },
  draw: (frame: Frame) => void,
): Scene {
  return { ...options, draw };
}

function flatten(layers: SceneLayer[]): (Scene | ((frame: Frame) => void))[] {
  const result: (Scene | ((frame: Frame) => void))[] = [];
  for (const layer of layers) {
    if (Array.isArray(layer)) {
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
