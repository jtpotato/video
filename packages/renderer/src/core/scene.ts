/** @layout Scene windows, sequence composition, reveal helpers, and scene-tree walking */

import { type Easing, fadeWindow } from './animation.ts';
import type { Frame } from './frame.ts';
import type { Layer } from './layer.ts';
import { type MarkerSource, resolveMarkerTime, type TimeRef } from './timeline.ts';

export type { RelativeTime, TimeRef } from './timeline.ts';

/** Options for `reveal()` and `scene()` fade windows. */
export interface RevealOptions {
  /** Start time: seconds, marker name, or `[name, offset]` (default 0). */
  in?: TimeRef;
  /** Fade-out start; omit to stay visible. */
  out?: TimeRef;
  /** Fade-in duration in seconds (default 0.5). */
  fadeIn?: number;
  /** Fade-out duration in seconds (default 0.5). */
  fadeOut?: number;
  /** Easing for fades (default `FADE_EASE` = `easeOutCubic`). */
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
 * `[in, out, draw, [fadeIn, fadeOut]]` (times are seconds, marker names, or
 * `[name, offset]` relative references).
 */
export type SceneWindow<K extends string = string> =
  | [inAt: TimeRef<K>, draw: Draw]
  | [inAt: TimeRef<K>, outAt: TimeRef<K>, draw: Draw]
  | [inAt: TimeRef<K>, outAt: TimeRef<K>, draw: Draw, fade: [fadeIn: number, fadeOut: number]];

/** A declarative layer, a legacy scene/draw/window, or a nested array of layers. */
export type SceneLayer<K extends string = string> = Layer<K> | SceneLayer<K>[];

/** Symbol key under which `sequence()` exposes its flattened `(Scene | Draw)[]` list. */
export const SEQUENCE_LAYERS: unique symbol = Symbol('video.sequenceLayers');

/** Draw function returned by `sequence()`, carrying its flattened layers for validation/audits. */
export type SequencedDraw = Draw & {
  readonly [SEQUENCE_LAYERS]?: readonly (Scene | Draw)[];
};

/** One entry in the flattened render tree. */
export interface SceneTreeEntry {
  /** Scene/window metadata when this entry came from a `Scene`/window; undefined for plain Draw. */
  scene?: Scene;
  /** Draw function to call; for a Scene this is `scene.draw`. */
  draw: Draw;
  /** Path indices into the render tree, e.g. `[2, 0]`. */
  path: number[];
}

/** One time reference found in the render tree (used by D5 `validateVideo`). */
export interface SceneTimeRef {
  /** The marker name / relative tuple as written (numbers are skipped by validation). */
  ref: TimeRef;
  /** Which Scene field the ref belongs to. */
  field: 'in' | 'out';
  /** Path indices into the render tree, e.g. `[2, 0]`. */
  path: number[];
  /** Scene/window metadata when available. */
  scene?: Scene;
}

function resolveTime(frame: Frame, ref: TimeRef): number {
  return resolveMarkerTime(ref, frame.markers);
}

function isTimeRef(value: unknown): value is TimeRef {
  if (typeof value === 'number' || typeof value === 'string') {
    return true;
  }
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    typeof value[1] === 'number'
  );
}

function isWindow(value: unknown): value is SceneWindow {
  if (!Array.isArray(value) || !isTimeRef(value[0]) || value.length < 2 || value.length > 4) {
    return false;
  }
  return typeof (value.length === 4 ? value[2] : value[value.length - 1]) === 'function';
}

function isScene(value: unknown): value is Scene {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Scene).draw === 'function'
  );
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

function sequenceLayersOf(layer: unknown): readonly (Scene | Draw)[] | undefined {
  if (typeof layer !== 'function') {
    return undefined;
  }
  return (layer as SequencedDraw)[SEQUENCE_LAYERS];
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

function isRevealOptions(value: TimeRef | RevealOptions): value is RevealOptions {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Declare a time-windowed scene; accepts options or compact `(in, out?, draw)` arguments.
 *
 * @param inAt Start time (seconds, marker name, or `[name, offset]`), or a `RevealOptions` object.
 * @param outAt End time, or the draw function for the 2-argument form.
 * @param draw Draw function for the scene.
 */
export function scene(inAt: TimeRef, draw: Draw): Scene;
export function scene(inAt: TimeRef, outAt: TimeRef, draw: Draw): Scene;
export function scene(options: RevealOptions & { name?: string }, draw: Draw): Scene;
export function scene(a: TimeRef | RevealOptions, b: TimeRef | Draw, c?: Draw): Scene {
  if (isRevealOptions(a)) {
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
    } else if (typeof layer === 'function' && sequenceLayersOf(layer) !== undefined) {
      result.push(...sequenceLayersOf(layer)!);
    } else {
      result.push(layer as Scene | Draw);
    }
  }
  return result;
}

/**
 * Compose layers in draw order. Plain functions draw every frame; `scene()` layers
 * are faded in/out automatically and skipped outside their window.
 *
 * The returned draw function exposes its flattened layers under `SEQUENCE_LAYERS`
 * (non-enumerably) so validation and audits can walk through it.
 *
 * @param layers Continuous draw functions, `scene()` layers, compact window tuples, or nested arrays.
 */
export function sequence(...layers: SceneLayer[]): SequencedDraw {
  const ordered = flatten(layers);
  const draw: Draw = (frame) => {
    for (const layer of ordered) {
      if (typeof layer === 'function') {
        layer(frame);
      } else {
        reveal(frame, layer, () => layer.draw(frame));
      }
    }
  };
  Object.defineProperty(draw, SEQUENCE_LAYERS, { value: ordered, enumerable: false });
  return draw as SequencedDraw;
}

function walkAt(layer: SceneLayer, path: number[], visit: (entry: SceneTreeEntry) => void): void {
  if (Array.isArray(layer)) {
    if (isWindow(layer)) {
      const sceneValue = windowToScene(layer);
      visit({ scene: sceneValue, draw: sceneValue.draw, path });
      return;
    }
    layer.forEach((child, index) => walkAt(child, [...path, index], visit));
    return;
  }
  if (typeof layer === 'function') {
    const nested = sequenceLayersOf(layer);
    if (nested !== undefined) {
      nested.forEach((child, index) => walkAt(child, [...path, index], visit));
      return;
    }
    visit({ draw: layer, path });
    return;
  }
  if (isScene(layer)) {
    visit({ scene: layer, draw: layer.draw, path });
  }
}

/**
 * Walk the render tree in draw order: nested arrays, scene windows, Scene objects,
 * and `SEQUENCE_LAYERS`-tagged `sequence()` results. Plain opaque functions are
 * leaves with `scene: undefined`. `path` indices refer to the original tree.
 *
 * @param layer Render layer to walk.
 * @param visit Callback invoked for each draw entry in draw order.
 */
export function walkSceneTree(layer: SceneLayer, visit: (entry: SceneTreeEntry) => void): void {
  walkAt(layer, [], visit);
}

/**
 * Thin wrapper over `walkSceneTree` visiting only draw functions.
 *
 * @param layer Render layer to walk.
 * @param visit Callback invoked for each draw function in draw order.
 */
export function walkLayers(layer: SceneLayer, visit: (draw: Draw) => void): void {
  walkSceneTree(layer, (entry) => visit(entry.draw));
}

/**
 * Collect every marker-name/relative time reference from Scene/window entries (numbers skipped).
 *
 * @param layer Render layer to inspect.
 */
export function sceneTimeRefs(layer: SceneLayer): SceneTimeRef[] {
  const refs: SceneTimeRef[] = [];
  walkSceneTree(layer, (entry) => {
    if (entry.scene === undefined) {
      return;
    }
    for (const field of ['in', 'out'] as const) {
      const ref = entry.scene[field];
      if (ref !== undefined && typeof ref !== 'number') {
        refs.push({ ref, field, path: entry.path, scene: entry.scene });
      }
    }
  });
  return refs;
}

/**
 * Resolve every marker/relative time reference in scene windows and scene objects
 * at construction; throws the standard unknown-marker error with `context`.
 * Walks through `sequence()` results via `SEQUENCE_LAYERS`; opaque functions are leaves.
 *
 * @param layer Render layer to validate.
 * @param markers Marker source (`timeline()` result or plain map).
 * @param context Optional owner name shown in error messages (e.g. the video name).
 */
export function validateSceneTimes(
  layer: SceneLayer,
  markers: MarkerSource,
  context?: string,
): void {
  for (const ref of sceneTimeRefs(layer)) {
    resolveMarkerTime(ref.ref, markers, context);
  }
}
